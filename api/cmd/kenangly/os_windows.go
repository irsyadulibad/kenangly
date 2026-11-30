//go:build windows

package main

import (
	"fmt"
	"os"

	"golang.org/x/sys/windows"
)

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
