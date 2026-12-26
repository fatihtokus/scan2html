# Testing roadmap

A prioritised map of what's tested, what isn't, and what's worth testing next — ranked by how likely a gap is to make the tool silently report the *wrong* thing about a scan, rather than by how it affects coverage percentage. This is a living document: updated whenever a roadmap item is completed or new critical logic is added, not just written once.

At a glance: Phase 0 is complete (2 bugs found and fixed, 41 new frontend tests, 2 new E2E scenarios). 2 P0 risks remain **open by design** — real product-behaviour questions, not bugs, now pinned by regression tests rather than fixed silently. 3 P1 gaps and 3 P2 gaps remain.

## 1. Existing coverage

The Go backend is reasonably tested at the unit level. The frontend has none. That asymmetry is the single biggest fact in this report.

| Package / area | Test file | What it actually covers |
|---|---|---|
| `internal/common` | `flags_test.go` | 14-case table test of `RetrievePluginFlagsAndCommand` — flag parsing, deprecated usage, SPDX rewrite, download-all shortcut. |
| `internal/common` | `common_test.go` | One path-construction function only. |
| `internal/report` | `generator_test.go` | `replaceTextByFile` XSS-escaping; `replaceQuotedLiteral` across backtick/double/single quotes + not-found error; `replaceTextByText` trailing-newline edge cases. |
| `internal/report` | `sanitize_test.go` | `escapeForInlineScript` — the #214 script-breakout fix. |
| `internal/trivy` | `runner_test.go` | `GenerateJsonReport` against a mock `trivy` binary — exit codes, missing output. |
| `internal/epss` | *none* | Download, decompress, backtick-wrap — all untested. |
| `internal/exploit` | *none* | CISA KEV download — untested. |
| `src/frontend-app` | `utils/index.test.ts`, `types/index.test.ts`, `components/shared/SeverityTag.test.ts` | Vitest, added this round. 41 tests covering format dispatch (all 6 input shapes), CVSS max-picking, EPSS/exploit enrichment, dedup collision behaviour, `SummaryByCriticalities` severity bucketing, `isRBACAssessment`, `isASeverity`/`isNegligible`. |
| `test/e2e` | `run.mjs` | 8 scenarios (was 6), real browser, CI-gated on every PR and release. Added the EPSS/exploit-correlation and multi-file `--from` scenarios this round. |

## 2. Critical business logic

Ranked by what the code *decides*, not by file size. These are the functions that determine whether a CVE shows up, what severity it's tagged, whether it's flagged as exploited, and whether a duplicate row quietly disappears.

**Go — `internal/report/generator.go`**
- `extractCVEsFromJSON` (:239) — byte-pattern CVE extraction. Both EPSS and exploit enrichment are downstream of this.
- `CombineReports` (:537) — joins every `--from` file into the one blob the whole report is built from.
- `filterEPSS` (:148) / `filterExploit` (:326) — cross-reference EPSS scores and CISA KEV entries against the extracted CVE set.

**TypeScript — `src/frontend-app/src/utils/index.tsx`**
- `getVulnerabilitiesFromAReport` (:66) — the format dispatcher. Decides, per input file, which of six shapes (default scan, k8s default, k8s cluster, k8s cluster summary, Operator CRD list, single Operator CRD object) it's looking at.
- `mapVulnerabilityResults` (:371) — picks the *maximum* CVSS v2/v3 score across every scoring source (nvd, redhat, ghsa, …) and stores it under a field named `NVD_V2Score`/`NVD_V3Score`, even though it isn't NVD-specific.
- `enrichWithEPSSCores` (:42) / `enrichWithExploits` (:54) — exact-string join on CVE ID.
- `removeDuplicateResults` (:6) — dedup, keyed on `ID` alone. Wired on **by default** via the "Enable Deduplication" checkbox in `Vulnerabilities.tsx`.
- `vulnerabilitiesForOperatorReports` / `isOperatorVulnerabilityReport` (:106–171) — the newest data path in the codebase (this release cycle), parsing Trivy Operator CRD dumps.
- `mapK8sClusterFindings` (:631) — aggregates per-target severity counts for the K8s Cluster Summary view.

**TypeScript — `src/frontend-app/src/types/index.ts`**
- `SummaryByCriticalities.addSeverity` (:115) — exact-match, uppercase-only severity bucketing (`Severity === "CRITICAL"`, no `.toLowerCase()`).

## 3. Findings — gaps that can produce an incorrect report

### P0 — could silently show wrong security data

**🟡 OPEN (now tested) — Same CVE on two packages collapses to one row**
`removeDuplicateResults` (utils/index.tsx:6) dedupes purely on `ID`. A CVE like Log4Shell that hits two different jars in the same scan is not a duplicate — it's two separate findings with two separate `Library`/`Target` values. Today one of them silently vanishes.
*Why it matters:* deduplication is **on by default** (`Vulnerabilities.tsx`, `useState(true)`). A viewer reading the default report view can have a real, remediable vulnerability instance hidden from them with no indication anything was dropped.
*Status:* this is a product-behaviour decision, not an obvious bug, so the dedup logic itself hasn't been changed. `removeDuplicateResults` in `src/frontend-app/src/utils/index.test.ts` now pins the current collapsing behaviour explicitly (with a comment explaining the risk), so changing it stops being silent — any future fix (e.g. dedupe on `ID + Library + Target`) will have to consciously update this test rather than pass by accident.

**✅ FIXED — Hardcoded JSON byte-pattern for CVE extraction**
`extractCVEsFromJSON` (generator.go:239) scanned for the literal byte sequence `"VulnerabilityID": "`. Compact/minified JSON (no space after the colon — what `json.Marshal` or `jq -c` produce) matched nothing, silently returning an empty CVE set with no error.
*Why it matters:* this was the exact failure class already found and fixed twice this session (the hardcoded backtick-quote assumption in the report-title/theme placeholders). `filterEPSS` and `filterExploit` both depend on this set.
*Status:* fixed by replacing the single hardcoded pattern with a whitespace-tolerant scan. See `bugs.md` and `TestExtractCVEsFromJSON` in `internal/report/generator_test.go`.

**🟡 OPEN (now tested) — Severity case-mismatch silently empties a K8s summary row**
`SummaryByCriticalities.addSeverity` (types/index.ts:115) only increments on an exact `"CRITICAL"`/`"HIGH"`/`"MEDIUM"`/`"LOW"` match. `mapK8sClusterFindings` then calls `isNotEmptyForK8sSummary()` to decide whether a target even appears in the K8s Cluster Summary table. If a severity string ever arrives in any other case, the counts stay at zero and the entire target row disappears from the summary — not just miscounted, gone.
*Why it matters:* other parts of the same codebase (`SeverityToolbar.tsx`, `SeverityTag.tsx`) already `.toLowerCase()` before comparing severity. This one path doesn't.
*Status:* not fixed yet (normalising this changes real counting behaviour, left for Phase 1 rather than bundled silently into test-writing). `types/index.test.ts`'s `"does NOT count lower- or mixed-case severity strings"` test now pins the current gap explicitly so it can't regress further or get "fixed" accidentally-inconsistently elsewhere.

**✅ TESTED — `CombineReports` had zero tests**
`CombineReports` (generator.go:537) is a plain `strings.Join(contents, ",")` over every `--from` file, with no validation that any file is valid JSON and no normalisation of object-vs-array shape.
*Status:* `TestCombineReports` in `internal/report/generator_test.go` now covers single-file, multi-file ordering, missing-file errors, and empty-file joins. The underlying lack of JSON validation is unchanged — the test suite now just makes any regression in the join behaviour itself visible immediately.

### P1 — could silently hide or mislabel real findings

**Output-name collision without a `.html` extension overwrites silently**
`generateReportName` (generator.go:524) avoids collisions with `strings.Replace(reportName, ".html", "(timestamp).html", 1)`. If `--output` doesn't literally contain the substring `.html`, the replace is a no-op and the function returns the original name even though the file already exists — so the second run overwrites the first report with no rename and no warning.
*Why it matters:* low-frequency trigger, but the failure mode is silent data loss of a prior report, which is worse than an error. *Not yet addressed — Phase 1.*

**EPSS/exploit correlation is exact-match, case-sensitive**
`enrichWithEPSSCores` and `enrichWithExploits` (utils/index.tsx:42, :54) join on `epssPerVulnerability.cve === vulnerability.ID` and `exploitPerVulnerability.cveID === vulnerability.ID` respectively. No normalisation of casing or whitespace on either side.
*Why it matters:* failure mode here is a missing score/flag rather than a wrong one — lower severity than the P0s above, but same root cause pattern. *Not yet addressed — Phase 1. (The new E2E EPSS/exploit scenario and the Vitest enrichment tests both use exact-case CVE IDs, so they don't yet exercise the case-mismatch edge itself.)*

**Operator CRD label-fallback chain is untested**
`vulnerabilitiesForOperatorReports` (utils/index.tsx:117) falls back through `trivy-operator.resource.namespace` label → `metadata.namespace` → `""`, and similarly for kind/name/container. The only fixtures exercising this path (`test/data/k8s/operator/vulnerability-reports.json`, used in both `test/e2e/run.mjs` and the new `utils/index.test.ts`) happen to have every label present, so the fallback branches still haven't actually executed anywhere. *Not yet addressed — Phase 1.*

**✅ TESTED — Misleading score-naming could mask a real behaviour change**
`mapVulnerabilityResults` (utils/index.tsx:371) stores the *maximum* CVSS score across all sources in `vulnerability.CVSS` under fields named `NVD_V2Score`/`NVD_V3Score`.
*Status:* `utils/index.test.ts`'s `"picks the maximum V2/V3 score across multiple CVSS sources, not just one"` test now pins "max across all sources" as the deliberate, intended behaviour with a synthetic fixture carrying three different CVSS sources — a future refactor that changes which source wins will now fail a test instead of passing silently.

### P2 — robustness, lower blast radius

**Malformed EPSS/CSV rows are silently skipped**
`filterEPSS` (generator.go:148) `continue`s past any row that fails CSV parsing or has fewer than 3 fields, with no count of how many rows were skipped logged anywhere a human would see it.

**Network-fetch helpers are entirely untested**
`internal/epss/downloader.go` and `internal/exploit/downloader.go` — gzip decompression, backtick-wrapping, HTTP status handling — have no tests. Lower priority because failures here are typically loud (download errors), not silent.

## 4. Table-driven Go test opportunities

The existing `generator_test.go` already has the right shape — see `TestReplaceQuotedLiteral_ReportTitleAndDefaultThemePlaceholders`, which parametrises over three quote styles.

**Applied this round** — both now live in `internal/report/generator_test.go`, not just sketched here:
- `TestExtractCVEsFromJSON` — standard spacing, no-space-after-colon (the bug), whitespace-with-newline, duplicate CVEs, non-CVE IDs, missing key, empty file.
- `TestCombineReports` — single file, multi-file ordering, missing-file error, empty-file join.

**Still a sketch — Phase 1**

```go
// internal/report/generator_test.go — sketch, not applied
func TestGenerateReportName(t *testing.T) {
	tests := []struct {
		name          string
		existingFile  string // "" = none created
		requestedName string
		wantUnchanged bool
	}{
		{"no collision", "", "report.html", true},
		{"collision, .html extension", "report.html", "report.html", false},
		{"collision, NO .html extension — current bug", "report", "report", true}, // documents the silent-overwrite gap
	}
	// ...
}
```

## 5. Frontend testing opportunities

**✅ Done this round** — Vitest (`vitest.config.ts`, `npm test` in `src/frontend-app/package.json`) plus:
1. **Pure mapping functions in `utils/index.tsx`** (`utils/index.test.ts`) — `getVulnerabilities`'s format dispatch for all 6 input shapes, CVSS max-picking, EPSS/exploit enrichment, `removeDuplicateResults` — tested against the real fixtures in `test/data/` (default/results.json, k8s/results.json, k8s/results_k8s_cluster.json, k8s/results_k8s_cluster_summary.json, k8s/operator/vulnerability-reports.json), reusing the same ground truth the Go E2E suite uses.
2. **`types/index.ts`** (`types/index.test.ts`) — `SummaryByCriticalities.addSeverity`/`isEmpty`, `NormalizedResultForDataTable.isRBACAssessment`/`isNotEmptyForK8sSummary`.
3. **`SeverityTag.tsx`** (`components/shared/SeverityTag.test.ts`) — `isASeverity`/`isNegligible` exhaustive case tables.

**Still open — Phase 2**

4. **Component behaviour (React Testing Library)** — in `Vulnerabilities.tsx`: toggling "Enable Deduplication" actually changes row count; the column-visibility checkboxes actually hide/show columns; `getColumnSearchProps`'s search box actually filters. (RTL itself isn't installed yet — this needs `@testing-library/react` added alongside the Vitest setup above.)

**Explicitly not worth testing:** purely presentational components with no branching — `CodeDisplay.tsx`'s line rendering, `TableTitle.tsx`, static menu-item wiring in `App.tsx`. Adding tests here would move a coverage number without catching a regression a human would notice.

## 6. Integration testing opportunities

Building directly on `test/e2e/run.mjs`, which already proved its worth this session (it would have caught the Vite 8 incident outright, and its assertions caught the title/theme regression that a weaker "did it crash" check would have missed).

**✅ Done this round**
- **EPSS/exploit end-to-end scenario** — `handleEPSS`/`handleExploit` in `generator.go` are now exercised by the `"EPSS + exploit correlation (cached)"` scenario, using small inline cached fixtures (no network dependency) and asserting the exact EPSS score and a "CISA KEV" badge actually render.
- **Multi-file `--from` scenario** — `"multi-file --from combines vulnerability counts"` joins `default/results.json` (281 vulnerabilities) and `k8s/results_k8s_cluster.json` (117), asserting the menu shows the exact combined count of 398 — proof both files' data made it in, not just one.

**Still open — Phase 2**
- **Malformed-input scenario** — a deliberately truncated/invalid `--from` file should produce a clear CLI error, not a silently broken or half-rendered report; worth a negative-path test.
- **Go-level "golden file" test** (cheaper than full E2E) — run `CombineReports` + `filterEPSS` + `filterExploit` together against the real `test/data/` fixtures and assert on the resulting temp JSON directly, no browser required. Pins exact data-shape regressions at a fraction of the E2E suite's runtime.

## 7. Prioritised roadmap

### Phase 0 — could silently show wrong security data — ✅ COMPLETE
1. ✅ Table-driven Go test for `extractCVEsFromJSON` (generator.go:239) — found and fixed a real whitespace-sensitivity bug along the way. See `bugs.md`.
2. ✅ Table-driven Go test for `CombineReports` (generator.go:537), including the multi-file and empty-file cases.
3. ✅ Stood up Vitest; wrote first tests for `mapVulnerabilityResults` (incl. CVSS max-picking), `enrichWithEPSSCores`, `enrichWithExploits`, `removeDuplicateResults`, and the `getVulnerabilitiesFromAReport` dispatcher (all 6 shapes) — using the existing `test/data/` fixtures. 41 tests across 3 files.
4. ✅ Added a `--with-cached-epss`/`--with-cached-exploits` scenario and a multi-file `--from` scenario to `test/e2e/run.mjs` (8 scenarios total, up from 6).

Two of the four P0 risks (dedup collision, severity case-sensitivity) are deliberate product-behaviour questions rather than bugs, so they remain **open** — see §3 — but are now pinned by regression tests instead of being silently fixable-or-breakable by accident.

### Phase 1 — could silently hide or mislabel real findings (do next)
5. Go tests for `filterEPSS` and `filterExploit` (generator.go:148, :326).
6. Frontend test for the Operator CRD label-fallback chain in `vulnerabilitiesForOperatorReports` (missing-label cases specifically — the happy-path fixture is now covered).
7. Go test for `generateReportName` (generator.go:524), explicitly covering the missing-`.html`-extension overwrite case.
8. ~~Pin down and document the "max across all CVSS sources" behaviour of `mapVulnerabilityResults` with a test~~ — done as part of Phase 0 item 3.

### Phase 2 — robustness, lower blast radius (then)
9. Go tests for `internal/epss/downloader.go` and `internal/exploit/downloader.go` against an `httptest.Server`.
10. React Testing Library coverage for `Vulnerabilities.tsx` interaction behaviour (dedup toggle, column visibility, search). Requires adding `@testing-library/react`.
11. The Go-level golden-file integration test described in §6.
12. A deliberately malformed/truncated `--from` file E2E scenario, asserting a clean CLI error rather than a broken report.
