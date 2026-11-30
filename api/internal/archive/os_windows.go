//go:build windows

package archive

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/windows"
)

// DirOwner is unused on Windows (no systemd service).
func DirOwner(os.FileInfo) string { return "" }

func isAddrInUse(err error) bool {
	var e syscall.Errno
	return errors.As(err, &e) && e == windows.WSAEADDRINUSE
}

// platformDataDir: %LOCALAPPDATA%\Kenangly.
func platformDataDir() string {
	if v := os.Getenv("LOCALAPPDATA"); v != "" {
		return filepath.Join(v, "Kenangly")
	}
	return ""
}
