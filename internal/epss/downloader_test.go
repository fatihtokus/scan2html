package epss

import (
	"bytes"
	"compress/gzip"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestDecompressFile(t *testing.T) {
	tmpDir := t.TempDir()
	gzPath := filepath.Join(tmpDir, "data.csv.gz")
	outPath := filepath.Join(tmpDir, "data.csv")

	want := "cve,epss,percentile\nCVE-2021-44228,0.9731,0.9999\n"
	var buf bytes.Buffer
	gw := gzip.NewWriter(&buf)
	if _, err := gw.Write([]byte(want)); err != nil {
		t.Fatalf("failed to write gzip content: %v", err)
	}
	if err := gw.Close(); err != nil {
		t.Fatalf("failed to close gzip writer: %v", err)
	}
	if err := os.WriteFile(gzPath, buf.Bytes(), 0644); err != nil {
		t.Fatalf("failed to write gz fixture: %v", err)
	}

	if err := decompressFile(gzPath, outPath); err != nil {
		t.Fatalf("decompressFile() returned error: %v", err)
	}

	got, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatalf("failed to read decompressed output: %v", err)
	}
	if string(got) != want {
		t.Errorf("decompressFile() wrote %q, want %q", got, want)
	}
}

func TestDecompressFile_NotGzip(t *testing.T) {
	tmpDir := t.TempDir()
	badPath := filepath.Join(tmpDir, "notgzip.csv.gz")
	if err := os.WriteFile(badPath, []byte("not actually gzip data"), 0644); err != nil {
		t.Fatalf("failed to write fixture: %v", err)
	}

	err := decompressFile(badPath, filepath.Join(tmpDir, "out.csv"))
	if err == nil {
		t.Fatal("expected an error decompressing non-gzip content, got nil")
	}
}

func TestDownloadFile(t *testing.T) {
	t.Run("200 OK saves the response body", func(t *testing.T) {
		want := "cve,epss,percentile\nCVE-2021-44228,0.9731,0.9999\n"
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Write([]byte(want))
		}))
		defer server.Close()

		outPath := filepath.Join(t.TempDir(), "out.csv")
		if err := DownloadFile(server.URL, outPath); err != nil {
			t.Fatalf("DownloadFile() returned error: %v", err)
		}

		got, err := os.ReadFile(outPath)
		if err != nil {
			t.Fatalf("failed to read downloaded file: %v", err)
		}
		if string(got) != want {
			t.Errorf("DownloadFile() wrote %q, want %q", got, want)
		}
	})

	t.Run("non-200 status returns an error and writes nothing", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "not found", http.StatusNotFound)
		}))
		defer server.Close()

		outPath := filepath.Join(t.TempDir(), "out.csv")
		err := DownloadFile(server.URL, outPath)
		if err == nil {
			t.Fatal("expected an error for a 404 response, got nil")
		}
		if _, statErr := os.Stat(outPath); statErr == nil {
			t.Error("DownloadFile() created an output file despite a non-200 response")
		}
	})
}

func TestAddBackticksToFile(t *testing.T) {
	tmpDir := t.TempDir()
	path := filepath.Join(tmpDir, "data.csv")
	if err := os.WriteFile(path, []byte("cve,epss,percentile"), 0644); err != nil {
		t.Fatalf("failed to write fixture: %v", err)
	}

	if err := AddBackticksToFile(path); err != nil {
		t.Fatalf("AddBackticksToFile() returned error: %v", err)
	}

	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("failed to read output: %v", err)
	}
	want := "`cve,epss,percentile`"
	if string(got) != want {
		t.Errorf("AddBackticksToFile() left content %q, want %q", got, want)
	}
}

// TestPrepareEpssDataTemporarily exercises the full download-then-decompress
// pipeline end-to-end against a real HTTP server (epssURL is swapped out for
// the test server's address, the same test-seam pattern as
// internal/trivy/runner.go's findTrivyInstallation), rather than only
// testing decompressFile/DownloadFile in isolation.
func TestPrepareEpssDataTemporarily(t *testing.T) {
	want := "cve,epss,percentile\nCVE-2021-44228,0.9731,0.9999\n"
	var buf bytes.Buffer
	gw := gzip.NewWriter(&buf)
	gw.Write([]byte(want))
	gw.Close()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/epss_scores-current.csv.gz" {
			http.NotFound(w, r)
			return
		}
		w.Write(buf.Bytes())
	}))
	defer server.Close()

	originalURL := epssURL
	epssURL = server.URL
	defer func() { epssURL = originalURL }()

	path, err := PrepareEpssDataTemporarily()
	if err != nil {
		t.Fatalf("PrepareEpssDataTemporarily() returned error: %v", err)
	}
	// PrepareEpssDataTemporarily writes both files to a PID-suffixed name in
	// os.TempDir() (issue #220) and only the .csv path is returned/cleaned
	// up by callers (see handleEPSS in internal/report/generator.go) -- the
	// .gz is left behind by design today, so this test cleans up both itself.
	defer os.Remove(path)
	defer os.Remove(filepath.Join(os.TempDir(), fmt.Sprintf("epss_scores-current-%d.csv.gz", os.Getpid())))

	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("failed to read prepared EPSS data: %v", err)
	}
	if string(got) != want {
		t.Errorf("PrepareEpssDataTemporarily() produced %q, want %q", got, want)
	}
}
