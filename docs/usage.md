# Usage guide

scan2html is a Trivy plugin that runs a Trivy scan or reads existing JSON results and writes a self-contained HTML report.

## Installation

```sh
trivy plugin install scan2html
trivy plugin uninstall scan2html
```

## Report flags

Plugin flags follow `--scan2html-flags`.

| Flag | Value | Description |
| --- | --- | --- |
| `--output` | file name | Output HTML path. |
| `--report-title` | text | Report title. Defaults to `Trivy Report`. |
| `--dark-mode` | none | Default to dark mode. |
| `--with-epss` | none | Download EPSS data during report generation. |
| `--with-cached-epss` | none | Use `epss_scores-current.csv` next to the executable. |
| `--with-exploits` | none | Download CISA Known Exploited Vulnerabilities data during report generation. |
| `--with-cached-exploits` | none | Use `known_exploited_vulnerabilities.json` next to the executable. |
| `--from` | comma-separated paths | Generate from existing JSON or SPDX JSON files. |
| `--download-all` | none | Download EPSS and CISA feeds into the plugin directory. |

Trivy flags before `--scan2html-flags` are passed to Trivy unchanged. Normal scans force JSON output. `--format spdx` is converted to `--format spdx-json`.

## Live scan examples

```sh
trivy scan2html image \
  --scanners vuln,secret,misconfig,license \
  alpine:latest \
  --scan2html-flags \
  --report-title "Alpine latest" \
  --output alpine.html
```

Filesystem and Kubernetes reports:

```sh
trivy scan2html fs \
  --scanners vuln,secret,misconfig,license \
  . \
  --scan2html-flags \
  --output source.html

trivy scan2html k8s cluster --scan2html-flags --output cluster.html
trivy scan2html k8s --report=all --scan2html-flags --output cluster-all.html
trivy scan2html k8s --report summary cluster --scan2html-flags --output cluster-summary.html
```

SPDX/SBOM report:

```sh
trivy scan2html image \
  --format spdx \
  alpine:3.15 \
  --scan2html-flags \
  --output alpine-sbom.html
```

## Generate from existing JSON

```sh
trivy scan2html generate \
  --scan2html-flags \
  --output combined.html \
  --from vulnerabilities.json,misconfigs.json,secrets.json
```

The files must contain valid JSON unless empty. A single Trivy JSON file can also be uploaded through the report's **Load a report** menu item.

## EPSS and CISA KEV enrichment

Download reusable enrichment files:

```sh
trivy scan2html --download-all
```

This writes `epss_scores-current.csv` and `known_exploited_vulnerabilities.json` next to the installed `scan2html` executable.

Reuse cached data:

```sh
trivy scan2html image \
  alpine:latest \
  --scan2html-flags \
  --with-cached-epss \
  --with-cached-exploits \
  --output alpine.html
```

## Output behavior

- The report HTML contains the frontend bundle and embedded scan data.
- It can be opened directly from disk without a web server or API key.
- Existing output files are not overwritten: scan2html generates a timestamped alternative name.

## Troubleshooting

- **Trivy output is missing:** verify that Trivy is installed and executable. scan2html checks `./trivy` or `./trivy.exe`, then `trivy` in `PATH`.
- **Cached data was not found:** run `trivy scan2html --download-all`; cache files must be next to the executable.
- **A combined file fails validation:** ensure every non-empty `--from` file contains valid JSON.
- **A category is absent:** confirm that the scan format and scanner options produce that result category.
