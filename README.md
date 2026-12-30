
# scan2html 
![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/fatihtokus/scan2html/badge)](https://scorecard.dev/viewer/?uri=github.com/fatihtokus/scan2html)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/9231/badge)](https://www.bestpractices.dev/projects/9231)
![GitHub All Releases](https://img.shields.io/github/downloads/fatihtokus/scan2html/total?logo=github)
![GitHub Latest Release](https://img.shields.io/github/v/release/fatihtokus/scan2html.svg?logo=github) 



Before moving on, please consider giving us a GitHub star ⭐️. Thank you!

## About scan2html
A [Trivy](https://github.com/aquasecurity/trivy) plugin that scans and outputs the results (vulnerabilities, misconfigurations, secrets, SBOM in containers, Kubernetes, code repositories, clouds and more) to an interactive html file.

Built for teams that care about flexibility, privacy, and control.

---

## Why scan2html
- 100% open-source (Apache-2.0)
- No API keys or rate limits
- Self-contained, data does not leave your system
- Works with your existing Trivy json scan result files too
- Easy to integrate into any CI/CD pipeline

---

## Install
```sh
trivy plugin install scan2html
```

---

## Uninstall
```sh
trivy plugin uninstall scan2html
```

---

## Usage
### Generate a report from multiple json scan results
```sh
trivy scan2html generate --scan2html-flags --output interactive_report.html --from vulnerabilities.json,misconfigs.json,secrets.json
```
<details>
<summary>Result</summary>

![result](docs/vulnerabilities.png)
</details>

### Generate report with EPSS scores from multiple scan results - experimental
```sh
trivy scan2html generate --scan2html-flags --with-epss --output interactive_report.html --from vulnerabilities.json,misconfigs.json,secrets.json
```
<details>
<summary>Result</summary>

![result](docs/vulnerabilities.png)
</details>

### Generate a report that defaults to dark mode
```sh
trivy scan2html generate --scan2html-flags --dark-mode --output interactive_report.html --from vulnerabilities.json,misconfigs.json,secrets.json
```

### Scan a local folder
```sh
trivy scan2html fs --scanners vuln,secret,misconfig . --scan2html-flags --output interactive_report.html
```
<details>
<summary>Result</summary>

![result](docs/vulnerabilities.png)
</details>

### Scan a k8s cluster
```sh
trivy scan2html k8s cluster --scan2html-flags --output interactive_report.html
```
<details>
<summary>Result</summary>

![result](docs/vulnerabilities.png)
</details>

### Scan a k8s cluster all
```sh
trivy scan2html k8s --report=all --scan2html-flags --output interactive_report.html
```
<details>
<summary>Result</summary>

![result](docs/misconfigurations.png)
</details>

### Scan a k8s cluster summary
```sh
trivy scan2html k8s --report summary cluster --scan2html-flags --output interactive_report.html
```
<details>
<summary>Result</summary>

![result](docs/k8s-cluster-summary.png)
</details>

### Scan and generate SBOM(spdx) report
```sh
trivy scan2html image --format spdx alpine:3.15 --scan2html-flags --output interactive_report.html
```
<details>
<summary>Result</summary>

![result](docs/sbom-alpin.png)
</details>

## Help
```sh
$ trivy scan2html -h

Usage: trivy scan2html [-h,--help] command target filename
  trivy scan2html <trivy [global flags] command [flags] target> --scan2html-flags [scan2html flags]
  trivy scan2html generate --scan2html-flags [scan2html flags]
  
Utility Commands
  generate    Generate a report from multiple json scan results
  help        Help about any command
  version     Print the version
  
Flags:
  -h, --help      Show usage.
  --output        Report name
  --report-title  Report Title
  --dark-mode     Default the report to dark mode
  --with-epss     Include EPSS data
  --with-exploits Include Exploits
  --from          Comma separated json scan result files
  
Examples:
   # Scan an image
  trivy scan2html image --scanners vuln,secret,misconfig,license alpine:latest --scan2html-flags --output interactive_report.html

  # Scan an image from local tar file
  trivy scan2html image --input ruby-3.1.tar --scan2html-flags --output interactive_report.html

  # Scan a local folder
  trivy scan2html fs --scanners vuln,secret,misconfig,license . --scan2html-flags --output interactive_report.html

  # Scan a k8s cluster
  trivy scan2html k8s cluster --scan2html-flags --output interactive_report.html

  # Scan a k8s cluster all
  trivy scan2html k8s --report=all --scan2html-flags --output interactive_report.html

  # Scan a k8s cluster summary
  trivy scan2html k8s --report summary cluster --scan2html-flags --output interactive_report.html

  # Scan and generate SBOM(spdx) report
  trivy scan2html image --format spdx alpine:3.15 --scan2html-flags --output interactive_report.html
  
  # Generate a report from multiple json scan results
  trivy scan2html generate --scan2html-flags --output interactive_report.html --from vulnerabilities.json,misconfigs.json,secrets.json
  
  # Generate report with EPSS scores from multiple scan results
  trivy scan2html generate --scan2html-flags --with-epss --output interactive_report.html --from vulnerabilities.json,misconfigs.json,secrets.json

  # Generate report with Exploitability from multiple scan results
  trivy scan2html generate --scan2html-flags --with-exploits --output interactive_report.html --from vulnerabilities.json,misconfigs.json,secrets.json

  # Download EPSS and Exploits data for caching - experimental
  trivy scan2html --download-all

  # Use cached EPSS and Exploits data  - experimental
  trivy scan2html image alpine:latest --scan2html-flags --with-cached-epss --with-cached-exploits --output interactive_report.html


```

## Development

### Prerequisites

- Go 1.25 or newer
- Node.js and npm
- Trivy for live command testing
- Playwright Chromium for end-to-end tests

### Build the frontend and report template

```sh
make build-frontend
```

This installs frontend dependencies, builds the Vite application, and assembles `report_template.html` beside the repository scripts.

### Run tests

```sh
# Go unit tests
make test

# Frontend unit tests
make test-frontend

# Critical browser smoke test
make e2e-test
```

The end-to-end suite builds the frontend and Go binary, generates reports from fixtures, opens them in Chromium, verifies that report categories contain data, and writes screenshots to `test/e2e/artifacts/`.

For local frontend development:

```sh
cd src/frontend-app
npm ci
npm run dev
```

## Documentation

- [Usage guide](docs/usage.md) - installation, flags, scan examples, JSON input, EPSS, CISA KEV, and troubleshooting.
- [Architecture](docs/architecture.md) - Go plugin flow, report assembly, frontend data model, and runtime data flow.
- [Contributing](CONTRIBUTING.md) - contribution and pull request guidance.
