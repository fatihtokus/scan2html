package common

import (
	"fmt"
	"os"
	"path/filepath"
)

func GetPathToPluginDir() (string, error) {
	ex, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("failed to get executable path: %w", err)
	}
	return filepath.Dir(ex), nil
}

func GetPathToPluginDirFor(fileName string) (string, error) {
	dir, _ := GetPathToPluginDir()
	return filepath.Join(dir, fileName), nil
}

func ReadPluginFile(fileName string) ([]byte, error) {
	path, err := GetPathToPluginDirFor(fileName)
	if err != nil {
		return nil, err
	}

	return os.ReadFile(path)
}

// These three paths are per-invocation scratch files shared only within a
// single process -- every caller within one run needs to agree on the same
// path, but two concurrent scan2html processes on the same machine must not
// collide on it. Suffixing with the current PID satisfies both: it's
// constant for the lifetime of one process and distinct across processes
// running at the same time (see issue #220 -- two parallel runs on the same
// machine, e.g. two Jenkins jobs on the same agent, used to delete each
// other's in-progress temp report).

func scan2htmlTempReportFileName(pid int) string {
	return fmt.Sprintf("scan2html-temp-report-%d.json", pid)
}

func GetScan2htmlTempReportPath() string {
	return filepath.Join(os.TempDir(), scan2htmlTempReportFileName(os.Getpid()))
}

func filteredEPSSDataFileName(pid int) string {
	return fmt.Sprintf("epss_scores-current-filtered-%d.csv", pid)
}

func GetFilteredEPSSDataFile() string {
	return filepath.Join(os.TempDir(), filteredEPSSDataFileName(os.Getpid()))
}

func filteredExploitDataFileName(pid int) string {
	return fmt.Sprintf("known_exploited_vulnerabilities-filtered-%d.json", pid)
}

func GetFilteredExploitDataFile() string {
	return filepath.Join(os.TempDir(), filteredExploitDataFileName(os.Getpid()))
}

func GetCachedEPSSDataFile() (string, error) {
	path, _ := GetPathToPluginDirFor("epss_scores-current.csv")
	if _, err := os.Stat(path); os.IsNotExist(err) {
		return "", fmt.Errorf("cached EPSS data file does not exist at %s", path)
	}
	return path, nil
}

func GetCachedExploitDataFile() (string, error) {
	path, _ := GetPathToPluginDirFor("known_exploited_vulnerabilities.json")
	if _, err := os.Stat(path); os.IsNotExist(err) {
		return "", fmt.Errorf("cached Exploit data file does not exist at %s", path)
	}
	return path, nil
}