//go:build windows

package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/windows"
)

func dirOwner(os.FileInfo) string { return "" }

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

// consoleColors turns on ANSI colors in the Windows console.
func consoleColors() bool {
	h := windows.Handle(os.Stdout.Fd())
	var mode uint32
	if windows.GetConsoleMode(h, &mode) != nil {
		return false
	}
	return windows.SetConsoleMode(h, mode|windows.ENABLE_VIRTUAL_TERMINAL_PROCESSING) == nil
}

// pauseBeforeExit keeps a double-clicked window open long enough to read
// the error.
func pauseBeforeExit() {
	if interactive() {
		fmt.Print("\nTekan Enter untuk menutup…")
		readLine()
	}
}
