package report

import (
	"os"
	"path/filepath"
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
