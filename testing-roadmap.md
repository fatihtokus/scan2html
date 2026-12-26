# Testing roadmap

A prioritised map of what's tested, what isn't, and what's worth testing next — ranked by how likely a gap is to make the tool silently report the *wrong* thing about a scan, rather than by how it affects coverage percentage.

At a glance: 4 P0 gaps (could silently show wrong security data), 4 P1 gaps (could silently hide or mislabel real findings), 3 P2 gaps (robustness, lower blast radius), 0 frontend tests today.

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
| `src/frontend-app` | *none at all* | No test script in `package.json`, no Vitest/Jest config, no `*.test.*` file anywhere. `tsc` catches type errors, not logic errors. |
| `test/e2e` | `run.mjs` | 6 scenarios, real browser, CI-gated on every PR and release. Added this session after the Vite 8 incident. |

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

**Same CVE on two packages collapses to one row**
`removeDuplicateResults` (utils/index.tsx:6) dedupes purely on `ID`. A CVE like Log4Shell that hits two different jars in the same scan is not a duplicate — it's two separate findings with two separate `Library`/`Target` values. Today one of them silently vanishes.
*Why it matters:* deduplication is **on by default** (`Vulnerabilities.tsx`, `useState(true)`). A viewer reading the default report view can have a real, remediable vulnerability instance hidden from them with no indication anything was dropped.

**Hardcoded JSON byte-pattern for CVE extraction**
`extractCVEsFromJSON` (generator.go:239) scans for the literal byte sequence `"VulnerabilityID": "`. Any change to key spacing, casing, or ordering in the input JSON — a Trivy version bump, a hand-edited `--from` file, a different scanner's output — makes the pattern match nothing. The function returns an empty set with no error.
*Why it matters:* this is the exact failure class already found and fixed twice this session (the hardcoded backtick-quote assumption in the report-title/theme placeholders). `filterEPSS` and `filterExploit` both silently apply to zero CVEs if this ever drifts — the report would log `"EPSS data imported!"` and ship with no scores attached, and nobody would notice until a user asks why a known-critical CVE has no EPSS score.

**Severity case-mismatch silently empties a K8s summary row**
`SummaryByCriticalities.addSeverity` (types/index.ts:115) only increments on an exact `"CRITICAL"`/`"HIGH"`/`"MEDIUM"`/`"LOW"` match. `mapK8sClusterFindings` then calls `isNotEmptyForK8sSummary()` to decide whether a target even appears in the K8s Cluster Summary table. If a severity string ever arrives in any other case, the counts stay at zero and the entire target row disappears from the summary — not just miscounted, gone.
*Why it matters:* other parts of the same codebase (`SeverityToolbar.tsx`, `SeverityTag.tsx`) already `.toLowerCase()` before comparing severity. This one path doesn't, which is exactly the kind of inconsistency that survives until a differently-cased upstream payload exposes it.

**`CombineReports` has zero tests**
`CombineReports` (generator.go:537) is a plain `strings.Join(contents, ",")` over every `--from` file, with no validation that any file is valid JSON, no handling of an empty file, and no normalisation of whether a file holds a JSON object or a JSON array. Every downstream shape check in `utils/index.tsx` assumes a specific result of this join.
*Why it matters:* this function builds the literal data blob the entire report renders from, for the single most common invocation (`generate --from a.json,b.json,c.json`), and none of the 6 current E2E scenarios exercise more than one `--from` file at a time.

### P1 — could silently hide or mislabel real findings

**Output-name collision without a `.html` extension overwrites silently**
`generateReportName` (generator.go:524) avoids collisions with `strings.Replace(reportName, ".html", "(timestamp).html", 1)`. If `--output` doesn't literally contain the substring `.html`, the replace is a no-op and the function returns the original name even though the file already exists — so the second run overwrites the first report with no rename and no warning.
*Why it matters:* low-frequency trigger, but the failure mode is silent data loss of a prior report, which is worse than an error.

**EPSS/exploit correlation is exact-match, case-sensitive**
`enrichWithEPSSCores` and `enrichWithExploits` (utils/index.tsx:42, :54) join on `epssPerVulnerability.cve === vulnerability.ID` and `exploitPerVulnerability.cveID === vulnerability.ID` respectively. No normalisation of casing or whitespace on either side.
*Why it matters:* failure mode here is a missing score/flag rather than a wrong one — lower severity than the P0s above, but same root cause pattern.

**Operator CRD label-fallback chain is untested**
`vulnerabilitiesForOperatorReports` (utils/index.tsx:117) falls back through `trivy-operator.resource.namespace` label → `metadata.namespace` → `""`, and similarly for kind/name/container. This is the newest data path added this release; the only fixture exercising it (`test/data/k8s/operator/vulnerability-reports.json`, used in `test/e2e/run.mjs`) happens to have every label present, so the fallback branches have never actually executed in CI.

**Misleading score-naming could mask a real behaviour change**
`mapVulnerabilityResults` (utils/index.tsx:371) stores the *maximum* CVSS score across all sources in `vulnerability.CVSS` under fields named `NVD_V2Score`/`NVD_V3Score`. There's no test pinning "max across all sources" as the intended behaviour versus "NVD's score specifically" — so a future refactor could change which source wins without anything noticing.

### P2 — robustness, lower blast radius

**Malformed EPSS/CSV rows are silently skipped**
`filterEPSS` (generator.go:148) `continue`s past any row that fails CSV parsing or has fewer than 3 fields, with no count of how many rows were skipped logged anywhere a human would see it.

**Network-fetch helpers are entirely untested**
`internal/epss/downloader.go` and `internal/exploit/downloader.go` — gzip decompression, backtick-wrapping, HTTP status handling — have no tests. Lower priority because failures here are typically loud (download errors), not silent.

## 4. Table-driven Go test opportunities

The existing `generator_test.go` already has the right shape — see `TestReplaceQuotedLiteral_ReportTitleAndDefaultThemePlaceholders`, which parametrises over three quote styles. The same pattern applies directly to the untested functions above.

```go
// internal/report/generator_test.go — sketch, not applied
func TestExtractCVEsFromJSON(t *testing.T) {
	tests := []struct {
		name    string
		content string
		want    map[string]bool
	}{
		{"standard spacing", `{"VulnerabilityID": "CVE-2021-44228"}`,
			map[string]bool{"CVE-2021-44228": true}},
		{"no space after colon", `{"VulnerabilityID":"CVE-2021-44228"}`,
			map[string]bool{}}, // documents today's actual (likely unintended) behaviour
		{"multiple matches, one duplicate", `[{"VulnerabilityID": "CVE-1"},{"VulnerabilityID": "CVE-2"},{"VulnerabilityID": "CVE-1"}]`,
			map[string]bool{"CVE-1": true, "CVE-2": true}},
		{"non-CVE id is ignored", `{"VulnerabilityID": "GHSA-xxxx"}`,
			map[string]bool{}},
		{"empty file", ``, map[string]bool{}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) { /* write tt.content, call extractCVEsFromJSON, assert */ })
	}
}
```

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

```go
// internal/report/generator_test.go — sketch, not applied
func TestCombineReports(t *testing.T) {
	tests := []struct {
		name     string
		files    map[string]string // filename -> content
		fromFlag string
		wantErr  bool
		wantBody string
	}{
		{"single object file", map[string]string{"a.json": `{"Results":[]}`}, "a.json", false, `{"Results":[]}`},
		{"two files joined", map[string]string{"a.json": `{"a":1}`, "b.json": `{"b":2}`}, "a.json,b.json", false, `{"a":1},{"b":2}`},
		{"missing file errors", map[string]string{}, "missing.json", true, ""},
		{"empty file joined as empty string", map[string]string{"a.json": `{"a":1}`, "empty.json": ""}, "a.json,empty.json", false, `{"a":1},`},
	}
	// ...
}
```

## 5. Frontend testing opportunities

The prerequisite is infrastructure: `src/frontend-app/package.json` has no test runner at all. Vitest is the natural choice — it shares Vite's config and transform pipeline, so it won't fight the existing `vite.config.ts`.

Priority order once a runner exists:

1. **Pure mapping functions in `utils/index.tsx`** — every function listed in §2, tested against the real fixtures already sitting in `test/data/` (default/results.json, k8s/results_k8s_all.json, k8s/operator/vulnerability-reports.json, sbom/alpine-spdx.json, default/image-license.json). Reusing these fixtures means a Go-side regression in what a file contains and a TS-side regression in how it's parsed get caught by the same ground truth.
2. **`types/index.ts`** — `SummaryByCriticalities.addSeverity`/`isEmpty`, `NormalizedResultForDataTable.isRBACAssessment`. Plain classes, no DOM, no React — trivial to test, currently zero coverage.
3. **`SeverityTag.tsx`** — `isASeverity`/`isNegligible` exhaustive case tables (critical/high/medium/low/unknown/negligible/garbage-input).
4. **Component behaviour (React Testing Library)** — in `Vulnerabilities.tsx`: toggling "Enable Deduplication" actually changes row count; the column-visibility checkboxes actually hide/show columns; `getColumnSearchProps`'s search box actually filters.

**Explicitly not worth testing:** purely presentational components with no branching — `CodeDisplay.tsx`'s line rendering, `TableTitle.tsx`, static menu-item wiring in `App.tsx`. Adding tests here would move a coverage number without catching a regression a human would notice.

## 6. Integration testing opportunities

Building directly on `test/e2e/run.mjs`, which already proved its worth this session (it would have caught the Vite 8 incident outright, and its assertions caught the title/theme regression that a weaker "did it crash" check would have missed).

- **EPSS/exploit end-to-end scenario** — none of the current 6 scenarios pass `--with-cached-epss` or `--with-cached-exploits`. The entire `handleEPSS`/`handleExploit` pipeline in `generator.go` is exercised by zero E2E runs today.
- **Multi-file `--from` scenario** — exercise `CombineReports`'s actual comma-join path (e.g. `results.json,results_k8s_all.json`) and assert the rendered report shows data from both sources, not just that it doesn't crash.
- **Malformed-input scenario** — a deliberately truncated/invalid `--from` file should produce a clear CLI error, not a silently broken or half-rendered report; worth a negative-path test.
- **Go-level "golden file" test** (cheaper than full E2E) — run `CombineReports` + `filterEPSS` + `filterExploit` together against the real `test/data/` fixtures and assert on the resulting temp JSON directly, no browser required. Pins exact data-shape regressions at a fraction of the E2E suite's runtime.

## 7. Prioritised roadmap

### Phase 0 — could silently show wrong security data (do first)
1. Table-driven Go test for `extractCVEsFromJSON` (generator.go:239) — the single function EPSS and exploit correlation both depend on.
2. Table-driven Go test for `CombineReports` (generator.go:537), including the multi-file and empty-file cases.
3. Stand up Vitest, then write first tests for `mapVulnerabilityResults`, `enrichWithEPSSCores`, `enrichWithExploits`, `removeDuplicateResults`, and the `getVulnerabilitiesFromAReport` dispatcher — using the existing `test/data/` fixtures.
4. Add a `--with-cached-epss`/`--with-cached-exploits` scenario and a multi-file `--from` scenario to `test/e2e/run.mjs`.

### Phase 1 — could silently hide or mislabel real findings (do next)
5. Go tests for `filterEPSS` and `filterExploit` (generator.go:148, :326).
6. Frontend test for `SummaryByCriticalities.addSeverity` case-sensitivity, and for the Operator CRD label-fallback chain in `vulnerabilitiesForOperatorReports`.
7. Go test for `generateReportName` (generator.go:524), explicitly covering the missing-`.html`-extension overwrite case.
8. Pin down and document the "max across all CVSS sources" behaviour of `mapVulnerabilityResults` with a test, independent of any naming cleanup.

### Phase 2 — robustness, lower blast radius (then)
9. Go tests for `internal/epss/downloader.go` and `internal/exploit/downloader.go` against an `httptest.Server`.
10. React Testing Library coverage for `Vulnerabilities.tsx` interaction behaviour (dedup toggle, column visibility, search).
11. The Go-level golden-file integration test described in §6.
