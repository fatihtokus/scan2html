package common

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGetScan2htmlTempReportPath(t *testing.T) {
	// Suffixed with the current process's PID so two scan2html processes
	// running concurrently on the same machine don't collide on this path
	// (issue #220).
	expectedPath := filepath.Join(os.TempDir(), scan2htmlTempReportFileName(os.Getpid()))

	// Call the function
	actualPath := GetScan2htmlTempReportPath()

	// Verify the output
	if actualPath != expectedPath {
		t.Errorf("GetScan2htmlTempReportPath() = %v, want %v", actualPath, expectedPath)
	}
}

// TestTempFileNamesAreUniquePerPID covers the fix for issue #220: two
// scan2html processes running at the same time on one machine used to
// write to the exact same hardcoded path in os.TempDir() and could delete
// each other's in-progress file. Each of these pure naming functions is
// tested directly (rather than by spawning real concurrent processes, which
// would be a much heavier test for the same guarantee) to confirm two
// different PIDs always produce two different filenames.
func TestTempFileNamesAreUniquePerPID(t *testing.T) {
	const pidA, pidB = 1111, 2222

	tests := []struct {
		name string
		fn   func(int) string
	}{
		{"scan2htmlTempReportFileName", scan2htmlTempReportFileName},
		{"filteredEPSSDataFileName", filteredEPSSDataFileName},
		{"filteredExploitDataFileName", filteredExploitDataFileName},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			nameA, nameB := tt.fn(pidA), tt.fn(pidB)
			if nameA == nameB {
				t.Fatalf("%s produced the same name for different PIDs: %q", tt.name, nameA)
			}
			if !strings.Contains(nameA, "1111") {
				t.Errorf("%s(%d) = %q, expected it to contain the PID", tt.name, pidA, nameA)
			}
		})
	}
}