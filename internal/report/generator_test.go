package report

import (
	"maps"
	"os"
	"path/filepath"
	"scan2html/internal/common"
	"strings"
	"testing"
)

func TestReplaceTextByFileEscapesScriptBreakout(t *testing.T) {
	tmpDir := t.TempDir()

	inputFile := filepath.Join(tmpDir, "report.html")
	inputContent := "<script>GB=[{TEMP_RESULTS:0}]</script>\n"
	if err := os.WriteFile(inputFile, []byte(inputContent), 0644); err != nil {
		t.Fatalf("failed to write input file: %v", err)
	}

	replaceFile := filepath.Join(tmpDir, "results.json")
	maliciousPayload := `{"Description":"<svg><script>alert(1)</script></svg>"}`
	if err := os.WriteFile(replaceFile, []byte(maliciousPayload), 0644); err != nil {
		t.Fatalf("failed to write replace file: %v", err)
	}

	if err := replaceTextByFile(inputFile, "{TEMP_RESULTS:0}", replaceFile); err != nil {
		t.Fatalf("replaceTextByFile returned error: %v", err)
	}

	got, err := os.ReadFile(inputFile)
	if err != nil {
		t.Fatalf("failed to read output file: %v", err)
	}

	// The whole file must still parse as a single <script> element: the
	// embedded payload must not contain an unescaped closing script tag
	// that would let the browser terminate the element early.
	body := string(got)
	firstOpen := strings.Index(body, "<script>")
	firstClose := strings.Index(body, "</script>")
	if firstOpen == -1 || firstClose == -1 {
		t.Fatalf("expected exactly one script open/close pair, got: %s", body)
	}
	between := body[firstOpen+len("<script>") : firstClose]
	if strings.Contains(strings.ToLower(between), "</script") {
		t.Errorf("payload still contains an unescaped closing script tag inside the script element: %q", between)
	}
	if !strings.Contains(body, `alert(1)`) {
		t.Errorf("expected original payload text to survive escaping, got: %s", body)
	}
}

// TestReplaceQuotedLiteral_ReportTitleAndDefaultThemePlaceholders covers the
// bug where a frontend bundler/minifier change (Vite 8's Rolldown/Oxc vs.
// Rollup+esbuild) silently flips the quote character used for these string
// literals from backtick to double-quote. replaceTextByText does a literal
// substring match and reports no error when it finds nothing to replace, so
// hardcoding one quote style made --report-title/--dark-mode silently no-op
// the moment the bundler's quoting style changed. Every quote style a
// minifier might plausibly emit is exercised here so a future bundler change
// can't reintroduce the same silent failure.
func TestReplaceQuotedLiteral_ReportTitleAndDefaultThemePlaceholders(t *testing.T) {
	for _, quote := range []string{"`", `"`, "'"} {
		t.Run("quote="+quote, func(t *testing.T) {
			tmpDir := t.TempDir()
			inputFile := filepath.Join(tmpDir, "report.html")
			inputContent := "TN=[{REPORT_TITLE:" + quote + "Temp Trivy Report" + quote + ",DEFAULT_THEME:" + quote + "light" + quote + "}],"
			if err := os.WriteFile(inputFile, []byte(inputContent), 0644); err != nil {
				t.Fatalf("failed to write input file: %v", err)
			}

			if err := replaceQuotedLiteral(inputFile, "REPORT_TITLE:", "Temp Trivy Report", "", `"My Report"`); err != nil {
				t.Fatalf("replaceQuotedLiteral returned error for REPORT_TITLE: %v", err)
			}
			if err := replaceQuotedLiteral(inputFile, "DEFAULT_THEME:", "light", "}", `"dark"`); err != nil {
				t.Fatalf("replaceQuotedLiteral returned error for DEFAULT_THEME: %v", err)
			}

			got, err := os.ReadFile(inputFile)
			if err != nil {
				t.Fatalf("failed to read output file: %v", err)
			}

			want := `TN=[{REPORT_TITLE:"My Report",DEFAULT_THEME:"dark"}],`
			if string(got) != want {
				t.Errorf("got %q, want %q", got, want)
			}
		})
	}
}

func TestReplaceQuotedLiteral_NotFoundReturnsError(t *testing.T) {
	tmpDir := t.TempDir()
	inputFile := filepath.Join(tmpDir, "report.html")
	// Neither backtick, double, nor single quotes -- e.g. a future minifier
	// that drops quotes around simple identifiers, or an unrelated format.
	inputContent := "TN=[{REPORT_TITLE:Temp Trivy Report}],"
	if err := os.WriteFile(inputFile, []byte(inputContent), 0644); err != nil {
		t.Fatalf("failed to write input file: %v", err)
	}

	err := replaceQuotedLiteral(inputFile, "REPORT_TITLE:", "Temp Trivy Report", "", `"My Report"`)
	if err == nil {
		t.Fatal("expected an error when no quote style matches, got nil")
	}
}

func TestReplaceTextByTextNoTrailingNewline_PlaceholderOnLastLine(t *testing.T) {
	tmpDir := t.TempDir()
	inputFile := filepath.Join(tmpDir, "report.html")
	if err := os.WriteFile(inputFile, []byte("line one\nline two: TEMP_APP_VERSION"), 0644); err != nil {
		t.Fatalf("failed to write input file: %v", err)
	}

	if err := replaceTextByText(inputFile, "TEMP_APP_VERSION", "v1.2.3"); err != nil {
		t.Fatalf("replaceTextByText returned error: %v", err)
	}

	got, err := os.ReadFile(inputFile)
	if err != nil {
		t.Fatalf("failed to read output file: %v", err)
	}

	want := "line one\nline two: v1.2.3"
	if string(got) != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestReplaceTextByTextNoTrailingNewline_PassthroughOfLastLine(t *testing.T) {
	tmpDir := t.TempDir()
	inputFile := filepath.Join(tmpDir, "report.html")
	if err := os.WriteFile(inputFile, []byte("TEMP_APP_VERSION here\nfinal line with no newline"), 0644); err != nil {
		t.Fatalf("failed to write input file: %v", err)
	}

	if err := replaceTextByText(inputFile, "TEMP_APP_VERSION", "v1.2.3"); err != nil {
		t.Fatalf("replaceTextByText returned error: %v", err)
	}

	got, err := os.ReadFile(inputFile)
	if err != nil {
		t.Fatalf("failed to read output file: %v", err)
	}

	want := "v1.2.3 here\nfinal line with no newline"
	if string(got) != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestReplaceTextByTextEmptyFile(t *testing.T) {
	tmpDir := t.TempDir()
	inputFile := filepath.Join(tmpDir, "report.html")
	if err := os.WriteFile(inputFile, []byte(""), 0644); err != nil {
		t.Fatalf("failed to write input file: %v", err)
	}

	if err := replaceTextByText(inputFile, "TEMP_APP_VERSION", "v1.2.3"); err != nil {
		t.Fatalf("replaceTextByText returned error: %v", err)
	}

	got, err := os.ReadFile(inputFile)
	if err != nil {
		t.Fatalf("failed to read output file: %v", err)
	}

	if len(got) != 0 {
		t.Errorf("expected empty output, got %q", got)
	}
}

// TestExtractCVEsFromJSON covers the function both filterEPSS and
// filterExploit depend on to know which CVEs are in the current scan.
// Whitespace variants are the important case here: the original
// implementation hardcoded a single space between the colon and the opening
// quote, so compact/minified JSON (what json.Marshal or `jq -c` produce,
// with no space after ':') silently extracted zero CVEs -- with no error --
// which would have silently disabled EPSS/exploit correlation entirely for
// any such input.
func TestExtractCVEsFromJSON(t *testing.T) {
	tests := []struct {
		name    string
		content string
		want    map[string]bool
	}{
		{
			name:    "standard Trivy spacing",
			content: `{"VulnerabilityID": "CVE-2021-44228", "PkgName": "log4j"}`,
			want:    map[string]bool{"CVE-2021-44228": true},
		},
		{
			name:    "compact JSON with no space after colon",
			content: `{"VulnerabilityID":"CVE-2021-44228"}`,
			want:    map[string]bool{"CVE-2021-44228": true},
		},
		{
			name:    "extra whitespace including a newline",
			content: "{\"VulnerabilityID\"\n:\n  \"CVE-2021-44228\"}",
			want:    map[string]bool{"CVE-2021-44228": true},
		},
		{
			name:    "multiple matches with a duplicate",
			content: `[{"VulnerabilityID": "CVE-2021-1"},{"VulnerabilityID": "CVE-2021-2"},{"VulnerabilityID": "CVE-2021-1"}]`,
			want:    map[string]bool{"CVE-2021-1": true, "CVE-2021-2": true},
		},
		{
			name:    "non-CVE vulnerability ID is ignored",
			content: `{"VulnerabilityID": "GHSA-xxxx-yyyy-zzzz"}`,
			want:    map[string]bool{},
		},
		{
			name:    "no VulnerabilityID key present",
			content: `{"PkgName": "log4j"}`,
			want:    map[string]bool{},
		},
		{
			name:    "empty file",
			content: "",
			want:    map[string]bool{},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tmpDir := t.TempDir()
			inputFile := filepath.Join(tmpDir, "results.json")
			if err := os.WriteFile(inputFile, []byte(tt.content), 0644); err != nil {
				t.Fatalf("failed to write input file: %v", err)
			}

			got, err := extractCVEsFromJSON(inputFile)
			if err != nil {
				t.Fatalf("extractCVEsFromJSON() returned error: %v", err)
			}

			if !maps.Equal(got, tt.want) {
				t.Errorf("extractCVEsFromJSON() = %v, want %v", got, tt.want)
			}
		})
	}
}

// TestCombineReports covers the function that builds the single data blob
// every report is rendered from (`generate --from a.json,b.json,...`). It
// is a plain comma-join of raw file bytes with no validation of JSON
// validity or shape, so the cases here pin down exactly what that join
// produces rather than asserting anything is reformatted or checked.
func TestCombineReports(t *testing.T) {
	tests := []struct {
		name     string
		files    map[string]string // filename (relative to tmpDir) -> content
		fromArg  []string          // filenames to pass via --from, in order
		missing  string            // an extra, non-existent filename to include, if any
		wantErr  bool
		wantBody string
	}{
		{
			name:     "single file is passed through unchanged",
			files:    map[string]string{"a.json": `{"Results":[]}`},
			fromArg:  []string{"a.json"},
			wantBody: `{"Results":[]}`,
		},
		{
			name:     "two files are joined with a comma",
			files:    map[string]string{"a.json": `{"a":1}`, "b.json": `{"b":2}`},
			fromArg:  []string{"a.json", "b.json"},
			wantBody: `{"a":1},{"b":2}`,
		},
		{
			name:     "three files preserve order",
			files:    map[string]string{"a.json": `{"a":1}`, "b.json": `{"b":2}`, "c.json": `{"c":3}`},
			fromArg:  []string{"c.json", "a.json", "b.json"},
			wantBody: `{"c":3},{"a":1},{"b":2}`,
		},
		{
			name:     "an empty file contributes an empty element",
			files:    map[string]string{"a.json": `{"a":1}`, "empty.json": ""},
			fromArg:  []string{"a.json", "empty.json"},
			wantBody: `{"a":1},`,
		},
		{
			name:    "a missing file errors and writes nothing",
			files:   map[string]string{"a.json": `{"a":1}`},
			fromArg: []string{"a.json"},
			missing: "does-not-exist.json",
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tmpDir := t.TempDir()

			var fromPaths []string
			for _, name := range tt.fromArg {
				path := filepath.Join(tmpDir, name)
				if err := os.WriteFile(path, []byte(tt.files[name]), 0644); err != nil {
					t.Fatalf("failed to write fixture file %s: %v", name, err)
				}
				fromPaths = append(fromPaths, path)
			}
			if tt.missing != "" {
				fromPaths = append(fromPaths, filepath.Join(tmpDir, tt.missing))
			}

			tempReportPath := common.GetScan2htmlTempReportPath()
			_ = os.Remove(tempReportPath)
			t.Cleanup(func() { _ = os.Remove(tempReportPath) })

			pluginFlags := common.Flags{"--from": strings.Join(fromPaths, ",")}
			err := CombineReports(pluginFlags)

			if tt.wantErr {
				if err == nil {
					t.Fatal("CombineReports() expected an error, got nil")
				}
				if _, statErr := os.Stat(tempReportPath); statErr == nil {
					t.Error("CombineReports() wrote a temp report despite returning an error")
				}
				return
			}

			if err != nil {
				t.Fatalf("CombineReports() returned error: %v", err)
			}

			got, err := os.ReadFile(tempReportPath)
			if err != nil {
				t.Fatalf("failed to read combined report: %v", err)
			}
			if string(got) != tt.wantBody {
				t.Errorf("CombineReports() wrote %q, want %q", got, tt.wantBody)
			}
		})
	}
}
