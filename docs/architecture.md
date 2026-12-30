# Architecture

## System overview

scan2html has two main components:

1. A Go plugin executable receives Trivy and plugin arguments, invokes Trivy when needed, and embeds result data in a report template.
2. A React and TypeScript frontend normalizes Trivy JSON into report tables and is bundled into the HTML template.

The generated report is static HTML and requires no backend server.

## Repository layout

| Path | Responsibility |
| --- | --- |
| `main.go` | Plugin entry point and top-level command dispatch. |
| `internal/common` | Argument parsing, plugin file paths, temporary file names, and cache locations. |
| `internal/trivy` | Trivy executable discovery and process execution. |
| `internal/report` | Report assembly, JSON combination, EPSS/CISA filtering, and placeholder replacement. |
| `internal/epss` | EPSS download, gzip decompression, and cache preparation. |
| `internal/exploit` | CISA Known Exploited Vulnerabilities download. |
| `src/frontend-app/src` | React report application. |
| `scripts/assemble-report-template.sh` | Combines the Vite bundle and HTML shell into `report_template.html`. |
| `test/data` | Fixtures for default Trivy, Kubernetes, SPDX, audit, and Operator formats. |
| `test/e2e/run.mjs` | Browser smoke suite for the built report. |

## Report generation flow

```text
Trivy + plugin flags
        |
        v
RetrievePluginFlagsAndCommand
        |
        +--> generate? CombineReports reads --from files
        |
        +--> download-all? Download EPSS and CISA feeds
        |
        +--> normal scan? Run Trivy and write JSON to a PID-specific temp file
        |
        v
GenerateHtmlReport
        |
        +--> copy report_template.html to --output
        +--> replace title and default theme
        +--> embed temp Trivy JSON
        +--> optionally filter and embed EPSS/CISA data
        v
Self-contained HTML report
```

Temporary Trivy, EPSS, and CISA files include the process ID to prevent concurrent invocations from overwriting or deleting each other's files.

## Flag parsing

`RetrievePluginFlagsAndCommand` separates plugin options from Trivy options:

- Boolean plugin flags are stored by name.
- Value flags such as `--output`, `--report-title`, and `--from` consume the following argument.
- Remaining arguments are passed to Trivy.
- Normal scans automatically receive `--format json` and `--output <PID-specific temp JSON file>`.
- `--format spdx` is rewritten to `--format spdx-json`.

Trivy is executed with the prepared arguments. Its exit code is preserved, but report generation still occurs unless the temp result file is missing.

## Report assembly

The Go generator:

1. Reads `report_template.html` next to the executable.
2. Creates the requested output name or a timestamped alternative if it exists.
3. Replaces title and theme placeholders.
4. Replaces the result placeholder with the JSON temp file.
5. Filters optional EPSS and CISA feeds to CVE IDs found in the result.
6. Replaces enrichment placeholders in the template.

EPSS filtering reads CVE IDs from `"VulnerabilityID"` fields and writes matching CSV records. CISA filtering parses the catalog JSON and writes only vulnerabilities whose CVE IDs occur in the scan.

## Frontend data flow

`App.tsx` owns report loading and category state:

1. It loads embedded default data or report URLs.
2. It optionally parses EPSS CSV data with Papa Parse.
3. It runs normalization helpers against every loaded Trivy result.
4. It derives menu items and the initially selected category from populated sections.
5. `TrivyReport` renders the category component selected by the menu.

The normalization layer in `src/utils/index.tsx` supports standard Trivy results, K8s vulnerability/resource/finding structures, Trivy Operator vulnerability reports, SPDX JSON documents, and misconfiguration/cluster summary structures.

## Frontend build

Vite builds the React application as an injected JavaScript bundle. The assembly script builds `dist/src/assets/app-template.html` and `dist/app.js`, removes the template placeholder section, inserts the JavaScript into the HTML shell, and writes `report_template.html`.

The Go binary and `report_template.html` must ship together because `ReadPluginFile` resolves the template relative to the executable.
