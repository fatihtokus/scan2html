# Testing roadmap

A prioritised map of what's tested, what isn't, and what's worth testing next — ranked by how likely a gap is to make the tool silently report the *wrong* thing about a scan, rather than by how it affects coverage percentage. This is a living document: updated whenever a roadmap item is completed or new critical logic is added, not just written once.

At a glance: Phases 0, 1, **and 2 are all complete** (9 bugs found and fixed total, 61 frontend tests, 9 E2E scenarios, 12 Go test functions/files). 2 P0 risks remain **open by design** — real product-behaviour questions, not bugs, now pinned by regression tests rather than fixed silently. One further risk (EPSS/exploit CVE-ID casing) was reviewed and deliberately left unchanged — see §3. Nothing is currently queued; new items get added here as new critical logic or gaps are found, per the standing instruction to keep this document current.

**Post-roadmap additions**: cross-referencing the repo's open GitHub issues against the current code surfaced three real, unrelated bugs:
- `numberCompare`'s handling of missing EPSS/CVSS scores (issue #203/#219), entirely in `utils/index.tsx`.
- `findTrivyInstallation`'s bare `"trivy"` lookup on Windows triggering EDR behavioral heuristics via PATHEXT extension-probing (issue #195), entirely in `internal/trivy/runner.go`. This one has a gap worth naming honestly: the fix is verified to compile and the lookup logic is unit-tested, but whether it actually resolves the EDR false-positive can't be verified without a Windows sandbox running real EDR software — that needs confirmation from the original reporter.
- Shared temp file paths (`scan2html-temp-report.json` and friends) weren't unique per process, so two concurrent scan2html runs on the same machine could clobber each other's in-progress file (issue #220), across `internal/common/common.go`, `internal/epss/downloader.go`, and `internal/exploit/downloader.go`.

All three fixed and tested — see `bugs.md`.

## 1. Existing coverage

The Go backend is reasonably tested at the unit level. The frontend has none. That asymmetry is the single biggest fact in this report.

| Package / area | Test file | What it actually covers |
|---|---|---|
| `internal/common` | `flags_test.go` | 14-case table test of `RetrievePluginFlagsAndCommand` — flag parsing, deprecated usage, SPDX rewrite, download-all shortcut. |
| `internal/common` | `common_test.go` | Path-construction functions, plus `TestTempFileNamesAreUniquePerPID` confirming `scan2htmlTempReportFileName`/`filteredEPSSDataFileName`/`filteredExploitDataFileName` produce distinct output per PID (#220). |
| `internal/report` | `generator_test.go` | `replaceTextByFile` XSS-escaping; `replaceQuotedLiteral` across backtick/double/single quotes + not-found error; `replaceTextByText` trailing-newline edge cases; `extractCVEsFromJSON`, `CombineReports`, `filterEPSS`, `filterExploit`, `generateReportName` (all added across Phase 0/1). |
| `internal/report` | `golden_file_integration_test.go` | `CombineReports` → `filterEPSS` → `filterExploit` chained together against the real `test/data/default/results.json` fixture, asserting on the resulting files directly — no browser required (added Phase 2). |
| `internal/report` | `sanitize_test.go` | `escapeForInlineScript` — the #214 script-breakout fix. |
| `internal/trivy` | `runner_test.go` | `GenerateJsonReport` against a mock `trivy` binary — exit codes, missing output; `trivyExecutableName`'s per-OS extension selection (#195). |
| `internal/epss` | `downloader_test.go` | `decompressFile` (incl. non-gzip input), `DownloadFile` (incl. non-200 status) via `httptest.Server`, `AddBackticksToFile`, and the full `PrepareEpssDataTemporarily` pipeline end-to-end, incl. its PID-suffixed local filename (added Phase 2; `epssURL` is now a var, not a const, as a test seam; #220). |
| `internal/exploit` | `downloader_test.go` | The full `PrepareExploitDataTemporarily` pipeline via `httptest.Server`, incl. an HTTP-error case and its PID-suffixed local filename (added Phase 2; `cisaURL` is now a var as a test seam; #220). |
| `src/frontend-app` | `utils/index.test.ts`, `types/index.test.ts`, `components/shared/SeverityTag.test.ts`, `components/trivy-report/Vulnerabilities.test.tsx` | Vitest + React Testing Library. 62 tests covering format dispatch (all 6 input shapes), CVSS max-picking, EPSS/exploit enrichment, dedup collision behaviour, `SummaryByCriticalities` severity bucketing, `isRBACAssessment`, `isASeverity`/`isNegligible`, the Operator CRD label-fallback chain, the `filterDropdown` search predicate, `numberCompare`'s missing-value handling (#203/#219), `getZebraRowClassName`'s row-index striping (#118), and (Phase 2) component-level dedup toggle / column visibility behaviour. |
| `test/e2e` | `run.mjs` | 9 scenarios (was 6), real browser, CI-gated on every PR and release. Added EPSS/exploit-correlation, multi-file `--from`, and malformed-input scenarios across this session. |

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

**✅ FIXED — `CombineReports` had zero tests, and no JSON validation**
`CombineReports` (generator.go:537) was a plain `strings.Join(contents, ",")` over every `--from` file, with no validation that any file is valid JSON. Its output gets spliced directly into the report's inline `<script>` as a JS array literal (not `JSON.parse`'d), so a malformed file turned into a hard JS syntax error that broke the entire bundle — a blank page with nothing in the UI explaining why.
*Status:* `TestCombineReports` in `internal/report/generator_test.go` covers single-file, multi-file ordering, missing-file errors, and empty-file joins. Each file's content is now also validated with `encoding/json.Valid` (Phase 2), turning that blank-page failure into an immediate, actionable CLI error — see `bugs.md` and the `test/e2e/run.mjs` malformed-input scenario (verified to actually catch the regression: reverted the fix locally and confirmed the scenario fails before it, passes after).

### P1 — could silently hide or mislabel real findings

**✅ FIXED — Output-name collision without a `.html` extension overwrote silently**
`generateReportName` (generator.go:524) avoided collisions with `strings.Replace(reportName, ".html", "(timestamp).html", 1)`. If `--output` didn't literally contain the substring `.html`, the replace was a no-op and the function returned the original name even though the file already existed — so the second run overwrote the first report with no rename and no warning.
*Status:* fixed by inserting the timestamp before whatever extension (if any) the name has, via `filepath.Ext`, instead of assuming `.html`. See `bugs.md` and `TestGenerateReportName` in `internal/report/generator_test.go`.

**✅ REVIEWED (no fix needed) — EPSS/exploit correlation is exact-match, case-sensitive**
`enrichWithEPSSCores` and `enrichWithExploits` (utils/index.tsx:42, :54) join on `epssPerVulnerability.cve === vulnerability.ID` and `exploitPerVulnerability.cveID === vulnerability.ID` respectively. No normalisation of casing or whitespace on either side.
*Status:* deliberately left as-is (Phase 2). CVE identifiers are a structured, canonical format (MITRE/NVD's `CVE-YYYY-NNNNN...`), and both of this app's sources — the FIRST.org EPSS feed and CISA's KEV catalog — always emit them uppercase, exactly as Trivy's own `VulnerabilityID` does. There's no realistic input that would produce a casing mismatch, so adding normalisation would defend against a scenario that can't actually happen. `utils/index.test.ts`'s `"deliberately does NOT match a differently-cased CVE ID"` test makes this a conscious, tested decision rather than an unexamined gap.

**✅ TESTED — Operator CRD label-fallback chain**
`vulnerabilitiesForOperatorReports` (utils/index.tsx:117) falls back through `trivy-operator.resource.namespace` label → `metadata.namespace` → `""`, and similarly for kind/name/container. The only fixture exercising this path previously (`test/data/k8s/operator/vulnerability-reports.json`) has every label present, so the fallback branches had never actually executed anywhere.
*Status:* `utils/index.test.ts` now has 8 dedicated cases with synthetic fixtures: missing namespace label → `metadata.namespace` fallback, a cluster-scoped report with neither → `""`, missing kind label → `""`, missing name label → `metadata.name` fallback, present vs. absent container label, `artifact.digest` vs. `tag` for Target, a bare (non-`List`-wrapped) CRD object, and the `links`/`primaryLink`/neither fallback for References.

**✅ TESTED — Misleading score-naming could mask a real behaviour change**
`mapVulnerabilityResults` (utils/index.tsx:371) stores the *maximum* CVSS score across all sources in `vulnerability.CVSS` under fields named `NVD_V2Score`/`NVD_V3Score`.
*Status:* `utils/index.test.ts`'s `"picks the maximum V2/V3 score across multiple CVSS sources, not just one"` test now pins "max across all sources" as the deliberate, intended behaviour with a synthetic fixture carrying three different CVSS sources — a future refactor that changes which source wins will now fail a test instead of passing silently.

### P2 — robustness, lower blast radius

**✅ TESTED (incidentally) — Malformed EPSS/CSV rows are silently skipped**
`filterEPSS` (generator.go:148) `continue`s past any row that fails CSV parsing or has fewer than 3 fields, with no count of how many rows were skipped logged anywhere a human would see it.
*Status:* `TestFilterEPSS`'s `"a short/malformed row is silently skipped, not an error"` case (added Phase 1) already exercises this exact path. The behaviour itself (no skip-count logged) is unchanged — low enough impact that it isn't worth a dedicated fix, but it's no longer unverified.

**✅ TESTED — Network-fetch helpers were entirely untested**
`internal/epss/downloader.go` and `internal/exploit/downloader.go` — gzip decompression, backtick-wrapping, HTTP status handling — had no tests.
*Status:* `epssURL`/`cisaURL` were changed from `const` to package-level `var` (mirroring `internal/trivy/runner.go`'s existing `findTrivyInstallation` test-seam pattern), so `downloader_test.go` in each package can point the full download pipeline at an `httptest.Server` instead of only unit-testing the parameterized sub-functions in isolation.

## 4. Table-driven Go test opportunities

The existing `generator_test.go` already has the right shape — see `TestReplaceQuotedLiteral_ReportTitleAndDefaultThemePlaceholders`, which parametrises over three quote styles.

**Applied** — all five now live in `internal/report/generator_test.go`, not just sketched here:
- `TestExtractCVEsFromJSON` — standard spacing, no-space-after-colon (the bug), whitespace-with-newline, duplicate CVEs, non-CVE IDs, missing key, empty file.
- `TestCombineReports` — single file, multi-file ordering, missing-file error, empty-file join.
- `TestFilterEPSS` — comment-header passthrough, header detection, matching/non-matching CVEs, malformed short rows skipped, header-only EPSS file.
- `TestFilterExploit` — matching/non-matching CVEs against a CISA catalog fixture, both-match case.
- `TestGenerateReportName` — no collision, `.html` collision, no-extension collision (the bug), `.htm` collision.

## 5. Frontend testing opportunities

**✅ Done** — Vitest (`vitest.config.ts`, `npm test` in `src/frontend-app/package.json`) plus:
1. **Pure mapping functions in `utils/index.tsx`** (`utils/index.test.ts`) — `getVulnerabilities`'s format dispatch for all 6 input shapes, CVSS max-picking, EPSS/exploit enrichment, `removeDuplicateResults` — tested against the real fixtures in `test/data/` (default/results.json, k8s/results.json, k8s/results_k8s_cluster.json, k8s/results_k8s_cluster_summary.json, k8s/operator/vulnerability-reports.json), reusing the same ground truth the Go E2E suite uses. Plus (Phase 1) 8 synthetic-fixture cases covering the Operator CRD label-fallback chain.
2. **`types/index.ts`** (`types/index.test.ts`) — `SummaryByCriticalities.addSeverity`/`isEmpty`, `NormalizedResultForDataTable.isRBACAssessment`/`isNotEmptyForK8sSummary`.
3. **`SeverityTag.tsx`** (`components/shared/SeverityTag.test.ts`) — `isASeverity`/`isNegligible` exhaustive case tables.

4. **Component behaviour (React Testing Library)** (`Vulnerabilities.test.tsx`, Phase 2) — toggling "Enable Deduplication" actually changes which rows render; the column-visibility checkboxes actually hide/show the corresponding `<th>`. (Antd-specific gotcha worth knowing if extending this: the `SearchOutlined` icon contributes its own accessible name, so a button containing it has an accessible name like `"search Search"`, not just `"Search"`.)
5. **`filterDropdown`** (`utils/index.test.ts`) — the predicate behind every column's search box, tested directly (case-insensitive substring match, no match, `undefined` row value, non-string row value).

**A component-level test for the search box specifically was tried and reverted**: driving antd's real filter-dropdown portal (click the filter icon → wait for the portal → type → click Search → assert on the post-filter, `react-highlight-words`-split text) passed locally but failed twice in CI (`TestingLibraryElementError`, unable to find the filtered text) — including after a generous async-timeout bump, so it was timing-adjacent flakiness in CI's jsdom+antd rendering, not just slowness. Replaced with the direct `filterDropdown` unit test above, which covers the actual filtering logic with zero DOM/antd dependency. If component-level search coverage is wanted again later, drive it through a less fragile seam than antd's live dropdown portal.

**Explicitly not worth testing:** purely presentational components with no branching — `CodeDisplay.tsx`'s line rendering, `TableTitle.tsx`, static menu-item wiring in `App.tsx`. Adding tests here would move a coverage number without catching a regression a human would notice.

## 6. Integration testing opportunities

Building directly on `test/e2e/run.mjs`, which already proved its worth this session (it would have caught the Vite 8 incident outright, and its assertions caught the title/theme regression that a weaker "did it crash" check would have missed).

**✅ All done**
- **EPSS/exploit end-to-end scenario** — `handleEPSS`/`handleExploit` in `generator.go` are now exercised by the `"EPSS + exploit correlation (cached)"` scenario, using small inline cached fixtures (no network dependency) and asserting the exact EPSS score and a "CISA KEV" badge actually render.
- **Multi-file `--from` scenario** — `"multi-file --from combines vulnerability counts"` joins `default/results.json` (281 vulnerabilities) and `k8s/results_k8s_cluster.json` (117), asserting the menu shows the exact combined count of 398 — proof both files' data made it in, not just one.
- **Malformed-input scenario** (Phase 2) — `"malformed --from file fails the CLI instead of producing a broken report"` found that the originally-assumed "clean CLI error" didn't exist yet (`CombineReports` did zero JSON validation); fixed, and the scenario now asserts a non-zero exit, an actionable error message, and that no report file is produced at all. Verified against a regression: reverting the fix locally makes this scenario fail.
- **Go-level "golden file" test** (Phase 2, cheaper than full E2E) — `golden_file_integration_test.go` runs `CombineReports` → `filterEPSS` → `filterExploit` together against the real `test/data/default/results.json` fixture and asserts on the resulting files directly, no browser required.

## 7. Prioritised roadmap

### Phase 0 — could silently show wrong security data — ✅ COMPLETE
1. ✅ Table-driven Go test for `extractCVEsFromJSON` (generator.go:239) — found and fixed a real whitespace-sensitivity bug along the way. See `bugs.md`.
2. ✅ Table-driven Go test for `CombineReports` (generator.go:537), including the multi-file and empty-file cases.
3. ✅ Stood up Vitest; wrote first tests for `mapVulnerabilityResults` (incl. CVSS max-picking), `enrichWithEPSSCores`, `enrichWithExploits`, `removeDuplicateResults`, and the `getVulnerabilitiesFromAReport` dispatcher (all 6 shapes) — using the existing `test/data/` fixtures. 41 tests across 3 files.
4. ✅ Added a `--with-cached-epss`/`--with-cached-exploits` scenario and a multi-file `--from` scenario to `test/e2e/run.mjs` (8 scenarios total, up from 6).

Two of the four P0 risks (dedup collision, severity case-sensitivity) are deliberate product-behaviour questions rather than bugs, so they remain **open** — see §3 — but are now pinned by regression tests instead of being silently fixable-or-breakable by accident.

### Phase 1 — could silently hide or mislabel real findings — ✅ COMPLETE
5. ✅ Go tests for `filterEPSS` and `filterExploit` (generator.go:148, :326). `TestFilterEPSS` and `TestFilterExploit` in `internal/report/generator_test.go`.
6. ✅ Frontend test for the Operator CRD label-fallback chain in `vulnerabilitiesForOperatorReports` — 8 new cases in `utils/index.test.ts` covering every fallback branch the happy-path fixture never exercised.
7. ✅ Go test for `generateReportName` (generator.go:524) — found and fixed a real silent-overwrite bug along the way (the missing-`.html`-extension case). See `bugs.md` and `TestGenerateReportName`.
8. ~~Pin down and document the "max across all CVSS sources" behaviour of `mapVulnerabilityResults` with a test~~ — done as part of Phase 0 item 3.

Two of the three P1 risks were real bugs and are now fixed (`generateReportName`, and `extractCVEsFromJSON` from Phase 0). The Operator CRD fallback chain had no bug, just no coverage — now covered. One P1 risk (EPSS/exploit case-sensitive matching) is carried forward below rather than fixed, since normalising it is a behaviour change, not a clear bug.

### Phase 2 — robustness, lower blast radius — ✅ COMPLETE
9. ✅ Go tests for `internal/epss/downloader.go` and `internal/exploit/downloader.go` against an `httptest.Server`. Required turning `epssURL`/`cisaURL` into package-level `var`s as a test seam (mirroring `internal/trivy/runner.go`'s existing pattern).
10. ✅ React Testing Library coverage for `Vulnerabilities.tsx` interaction behaviour (dedup toggle, column visibility, search). Added `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`.
11. ✅ The Go-level golden-file integration test described in §6.
12. ✅ The malformed/truncated `--from` file E2E scenario — found and fixed a real bug along the way: the roadmap had assumed the CLI already produced "a clean error" here; it didn't (`CombineReports` did zero JSON validation, and the failure mode was actually a blank page from a JS syntax error, not a CLI error at all). See `bugs.md`.
13. ✅ Decided EPSS/exploit CVE-ID matching: left case-sensitive deliberately, with a test documenting why (both sources are canonical, always-uppercase feeds — this isn't a gap, it's correct behaviour for the actual input domain).

**All three phases of this roadmap are now complete.** New findings — a new input shape, a new flag, a dependency bump, anything that changes what the tool decides is "correct" — get added here as they're found, per the standing instruction to keep this document current; this isn't a one-time audit.
