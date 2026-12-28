package report

import (
	"encoding/json"
	"os"
	"path/filepath"
	"scan2html/internal/common"
	"strings"
	"testing"
)

// TestGoldenFile_CombineAndEnrich runs CombineReports -> filterEPSS ->
// filterExploit together against the real test/data/default/results.json
// fixture, the way `generate --from ... --with-epss --with-exploits`
// actually chains them, and asserts on the resulting files directly. This is
// a much cheaper way to pin exact data-shape regressions across that chain
// than test/e2e/run.mjs's full browser run, at the cost of not verifying
// the frontend ever renders the result (that's what the E2E suite is for).
func TestGoldenFile_CombineAndEnrich(t *testing.T) {
	fixturePath, err := filepath.Abs(filepath.Join("..", "..", "test", "data", "default", "results.json"))
	if err != nil {
		t.Fatalf("failed to resolve fixture path: %v", err)
	}
	if _, err := os.Stat(fixturePath); err != nil {
		t.Fatalf("fixture not found at %s: %v", fixturePath, err)
	}

	tempReportPath := common.GetScan2htmlTempReportPath()
	filteredEPSSPath := common.GetFilteredEPSSDataFile()
	filteredExploitPath := common.GetFilteredExploitDataFile()
	t.Cleanup(func() {
		_ = os.Remove(tempReportPath)
		_ = os.Remove(filteredEPSSPath)
		_ = os.Remove(filteredExploitPath)
	})

	// Step 1: CombineReports against the real fixture (as `--from` would).
	if err := CombineReports(common.Flags{"--from": fixturePath}); err != nil {
		t.Fatalf("CombineReports() returned error: %v", err)
	}

	combined, err := os.ReadFile(tempReportPath)
	if err != nil {
		t.Fatalf("failed to read combined report: %v", err)
	}
	// CVE-2022-1996 (go-restful) is a real entry in the fixture.
	if !strings.Contains(string(combined), "CVE-2022-1996") {
		t.Fatalf("expected CVE-2022-1996 from the real fixture in the combined report (%d bytes)", len(combined))
	}

	// Step 2: filterEPSS against a small EPSS fixture carrying a real CVE
	// from the scan plus one that isn't in it.
	epssDataFile := filepath.Join(t.TempDir(), "epss_scores-current.csv")
	epssFixture := "cve,epss,percentile\n" +
		"CVE-2022-1996,0.0431,0.70000\n" +
		"CVE-9999-0000,0.001,0.10000\n"
	if err := os.WriteFile(epssDataFile, []byte(epssFixture), 0644); err != nil {
		t.Fatalf("failed to write EPSS fixture: %v", err)
	}

	if err := filterEPSS(epssDataFile); err != nil {
		t.Fatalf("filterEPSS() returned error: %v", err)
	}

	filteredEPSS, err := os.ReadFile(filteredEPSSPath)
	if err != nil {
		t.Fatalf("failed to read filtered EPSS output: %v", err)
	}
	wantEPSS := "cve,epss,percentile\nCVE-2022-1996,0.0431,0.70000\n"
	if string(filteredEPSS) != wantEPSS {
		t.Errorf("filtered EPSS output = %q, want %q", filteredEPSS, wantEPSS)
	}

	// Step 3: filterExploit against a small CISA KEV fixture, same idea.
	exploitDataFile := filepath.Join(t.TempDir(), "known_exploited_vulnerabilities.json")
	exploitFixture := `{"title":"Test","catalogVersion":"test","dateReleased":"2024-01-01T00:00:00Z","count":2,` +
		`"vulnerabilities":[{"cveID":"CVE-2022-1996"},{"cveID":"CVE-9999-0000"}]}`
	if err := os.WriteFile(exploitDataFile, []byte(exploitFixture), 0644); err != nil {
		t.Fatalf("failed to write exploit fixture: %v", err)
	}

	if err := filterExploit(exploitDataFile); err != nil {
		t.Fatalf("filterExploit() returned error: %v", err)
	}

	filteredExploit, err := os.ReadFile(filteredExploitPath)
	if err != nil {
		t.Fatalf("failed to read filtered exploit output: %v", err)
	}

	var parsed struct {
		Count           int `json:"count"`
		Vulnerabilities []struct {
			CveID string `json:"cveID"`
		} `json:"vulnerabilities"`
	}
	if err := json.Unmarshal(filteredExploit, &parsed); err != nil {
		t.Fatalf("failed to parse filtered exploit output: %v", err)
	}
	if parsed.Count != 1 || len(parsed.Vulnerabilities) != 1 || parsed.Vulnerabilities[0].CveID != "CVE-2022-1996" {
		t.Errorf("filtered exploit output = %+v, want exactly one entry for CVE-2022-1996", parsed)
	}
}
