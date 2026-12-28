package trivy

import (
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"scan2html/internal/common"
	"scan2html/internal/logger"
	"strings"
)

func GenerateJsonReport(trivyFlags []string) (int, error) {
	// Run the Trivy command
	logger.Logger.Infof("Run the Trivy command: %s %s", findTrivyInstallation(), strings.Join(trivyFlags, " "))
	cmd := exec.Command(findTrivyInstallation(), trivyFlags...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	var exitCode = 0
	if err := cmd.Run(); err != nil {
		// Check if it's an ExitError to retrieve the exit code
		if exitErr, ok := err.(*exec.ExitError); ok {
			exitCode = exitErr.ExitCode()
		}
	}

	// Check if the output file was created
	outputFile := common.GetScan2htmlTempReportPath()
	stats, err := os.Stat(outputFile)
	if os.IsNotExist(err) {
		return exitCode, fmt.Errorf("output file %s was not created", outputFile)
	}
	logger.Logger.Infof("Generated Json report: %s with size of: %d bytes", outputFile, stats.Size())

	return exitCode, nil
}

// trivyExecutableName returns the name findTrivyInstallation looks up,
// appending .exe on Windows. Without it, Go's os/exec resolves a bare
// "trivy" on Windows by sweeping every PATHEXT extension (.com, .exe, .bat,
// .cmd, .vbs, .vbe, .js, .jse, .wsf, .msc) across every PATH directory
// looking for a match -- behavior that several EDR products' heuristics
// flag as a "search-order hijacking" pattern (see issue #195: scan2html.exe
// was quarantined after being observed probing an unrelated PATH directory
// for trivy.bat/.cmd/.com/.js/.jse/.vbe/.vbs/.wsf). Pinning the extension
// collapses that sweep to a single, unambiguous lookup.
func trivyExecutableName(goos string) string {
	if goos == "windows" {
		return "trivy.exe"
	}
	return "trivy"
}

var findTrivyInstallation = func() string {
	trivyName := trivyExecutableName(runtime.GOOS)
	localTrivy := "./" + trivyName
	if err := validateTrivyInstallation(localTrivy); err == nil {
		logger.Logger.Infoln("Using " + localTrivy)
		return localTrivy
	}
	return trivyName
}

// ValidateTrivyInstallation ensures that Trivy is installed and accessible.
func validateTrivyInstallation(trivyInstllation string) error {
	cmd := exec.Command(trivyInstllation, "--version")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		return fmt.Errorf("failed to validate Trivy installation: %w\nStderr: %s", err, stderr.String())
	}

	return nil
}
