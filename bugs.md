# Known bugs

## Fixed

- **Stored XSS via unsanitized advisory text in generated report** ([#214](https://github.com/fatihtokus/scan2html/issues/214))
  CVE/advisory `Description`/`Title` fields from Trivy's scan JSON were spliced verbatim into the report's inline `<script>` block. A field containing a literal `</script` sequence (e.g. `<svg><script>alert(1)</script></svg>`) closed the real `<script>` element early, letting any tag-like text later in the JSON be parsed as live HTML/JS. The `--report-title` flag had a second, independent breakout via unescaped single quotes.
  Fixed in `internal/report/generator.go` / `internal/report/sanitize.go`: all content spliced into the inline `<script>` block is now run through `escapeForInlineScript` (escapes `</script` and `<!--`), and the report title is now JSON-encoded via `json.Marshal` instead of hand-built with `fmt.Sprintf`.
  Covered by `internal/report/sanitize_test.go` and `internal/report/generator_test.go`.

- **`replaceTextByText` silently drops the last line of a file with no trailing newline** (`internal/report/generator.go`, function `replaceTextByText`)
  The read loop called `reader.ReadString('\n')`; when it hit EOF it `break`ed immediately on `err == io.EOF` without processing the partial final line that `ReadString` still returns alongside the EOF error. If a placeholder ever ended up on a template's last line, or a caller passed a replace-file/report file that didn't end in `\n`, that content/replacement was lost.
  Fixed by processing `line` (write-or-replace) before checking/breaking on `io.EOF`, instead of discarding it.
  Covered by `TestReplaceTextByTextNoTrailingNewline_PlaceholderOnLastLine`, `TestReplaceTextByTextNoTrailingNewline_PassthroughOfLastLine`, and `TestReplaceTextByTextEmptyFile` in `internal/report/generator_test.go`.

- **`tempFile` (from `os.CreateTemp`) was never explicitly `Close()`'d in `replaceTextByText`** (`internal/report/generator.go`)
  A file descriptor leak — noticed while fixing the last-line-drop bug above. `bufio.Writer.Flush()` already flushed the buffered data to disk, so there was no data-loss risk, just a leaked fd per call (this function runs up to 5 times per report generation).
  Fixed by adding `defer tempFile.Close()` right after `os.CreateTemp`, alongside the existing `defer file.Close()` for the input file. Safe with the later `copyAndRemove`, which reopens the temp file by name rather than using the original fd.

- **Generated reports crashed blank with `TypeError: e is not a function`** (`src/frontend-app/package.json`)
  A devDependency bump on `release-candidate` took `vite` from `^5.4.14` to `^8.1.5` (and `@vitejs/plugin-react` 4→6). Vite 8 switches its default bundler/minifier from Rollup+esbuild to the newer Rolldown+Oxc (Rust-based) toolchain, which mis-compiles `@ant-design/cssinjs` (antd's internal CSS-in-JS style engine). The resulting minified `app.js` threw inside nested `forEach` calls the moment the app rendered — on every report, regardless of theme or scan data, including the bundled default sample data. Confirmed by building with antd held at the same resolved version and only flipping the Vite major version: Vite 8 crashed every time, Vite 6/7 (still Rollup+esbuild) did not.
  Fixed by pinning `vite` to `^7.3.8` and `@vitejs/plugin-react` to `^4.7.0` — Vite 7 keeps the working Rollup+esbuild toolchain and also resolves CVEs that affected the Vite 5.x dev server (those CVEs are dev-server-only and don't affect the shipped static report, but `npm audit` has no fix for them within the 5.x line).
  Verified by building the frontend, assembling `report_template.html` the same way `.github/workflows/release-candidate.yml` does, generating a real report with the Go binary, and loading it in headless Chromium (Playwright) with zero console errors, in both light and dark mode. Shipped in `v0.3.28-rc.2`.

- **`--report-title` and `--dark-mode` silently did nothing** (`internal/report/generator.go`)
  Found while writing the E2E test suite for the bug above: the just-shipped Vite 7 pin fixed the crash, but `GenerateHtmlReport` replaced the bundled `REPORT_TITLE`/`DEFAULT_THEME` placeholders by matching a hardcoded backtick-quoted literal (`` REPORT_TITLE:`Temp Trivy Report` ``), which only ever matched because Vite 8's Rolldown/Oxc minifier happened to emit backtick-quoted strings. Vite 7's Rollup+esbuild minifier emits double-quoted strings instead, so the literal search silently matched nothing — `replaceTextByText` doesn't error when its search text isn't found — leaving every report's title and theme at their compiled-in defaults ("Temp Trivy Report", light) regardless of the flags passed.
  Fixed by adding `replaceQuotedLiteral` in `internal/report/generator.go`, which detects whether the bundle used backtick, double-quote, or single-quote literals at runtime instead of assuming one. Any future minifier/bundler change can flip the quote style again without silently breaking these flags.
  Covered by `TestReplaceQuotedLiteral_ReportTitleAndDefaultThemePlaceholders` (parametrized over all three quote styles) and `TestReplaceQuotedLiteral_NotFoundReturnsError` in `internal/report/generator_test.go`, plus `test/e2e/run.mjs`'s dark-mode scenario, which asserts `data-theme="dark"` on the rendered page rather than just the absence of a crash.

- **`extractCVEsFromJSON` silently found zero CVEs against compact JSON** (`internal/report/generator.go`)
  Found while writing `testing-roadmap.md`'s Phase 0 tests: the function hardcoded a byte-exact `"VulnerabilityID": "` pattern (colon, one space, quote). Compact/minified JSON — what `json.Marshal` or `jq -c` produce, with no space after the colon — doesn't match that pattern at all, so the CVE set came back empty with no error. `filterEPSS` and `filterExploit` both depend on this set, so either one would silently apply to zero vulnerabilities against such input.
  Fixed by replacing the single hardcoded pattern with a small whitespace-tolerant scan (`skipJSONWhitespace`): find the `"VulnerabilityID"` key, then skip any whitespace before/after the colon and before the opening quote, rather than assuming exactly one space.
  Covered by `TestExtractCVEsFromJSON` in `internal/report/generator_test.go` (standard spacing, no-space-after-colon, whitespace-with-newline, duplicates, non-CVE IDs, missing key, empty file).

- **`generateReportName` silently overwrote an existing report when `--output` had no `.html` extension** (`internal/report/generator.go`)
  Found while implementing Phase 1 of `testing-roadmap.md`: collision avoidance was done via `strings.Replace(reportName, ".html", "(timestamp).html", 1)`. If the requested output name didn't literally contain the substring `.html` (no extension, or a different extension like `.htm`), the replace was a no-op — the function returned the exact same name as a file that already existed, so the next `os.WriteFile` silently overwrote the prior report with no rename and no warning.
  Fixed by using `filepath.Ext`/`strings.TrimSuffix` to insert the timestamp before whatever extension (if any) the name has, instead of assuming `.html` specifically — this guarantees the returned name always differs from the input on a collision, regardless of extension.
  Covered by `TestGenerateReportName` in `internal/report/generator_test.go` (no collision, `.html` collision, no-extension collision, `.htm` collision).

- **A malformed `--from` file produced a blank report instead of a CLI error** (`internal/report/generator.go`, function `CombineReports`)
  Found while implementing Phase 2 of `testing-roadmap.md`, adding the "malformed input" E2E scenario the roadmap had proposed (which originally assumed the CLI already produced "a clean error" — it didn't). `CombineReports` was a plain `strings.Join` of raw file bytes with no JSON validation at all. Its output gets spliced directly into the report's inline `<script>` as a JavaScript array literal (not `JSON.parse`'d), so invalid JSON turned into a hard JS syntax error that breaks the entire bundle: the CLI exited 0 and logged "created successfully," but the resulting report was a blank page with nothing in the UI explaining why — only visible as `pageerror: Invalid or unexpected token` in the browser console.
  Fixed by validating each file's content with `encoding/json.Valid` before joining; a non-empty file that isn't valid JSON now fails the CLI immediately with `file <name> does not contain valid JSON` and produces no report at all. An empty file is still treated as a deliberate "no data" placeholder, not malformed input, so that case is unaffected.
  Covered by a new case in `TestCombineReports` (`internal/report/generator_test.go`) and by `test/e2e/run.mjs`'s `"malformed --from file fails the CLI instead of producing a broken report"` scenario, which was verified to actually fail before the fix (reverted the fix locally and confirmed the scenario catches the regression) before being confirmed green after it.

## Open

_None currently._
