//go:build !windows

package main

import (
	"errors"
	"os"
	"os/user"
	"strconv"
	"syscall"
)

// dirOwner is the user owning a folder, for running the service as them.
func dirOwner(st os.FileInfo) string {
	if sys, ok := st.Sys().(*syscall.Stat_t); ok {
		if u, err := user.LookupId(strconv.Itoa(int(sys.Uid))); err == nil {
			return u.Username
		}
	}
	return "root"
}

func isAddrInUse(err error) bool { return errors.Is(err, syscall.EADDRINUSE) }

// platformDataDir: "" means the XDG default.
func platformDataDir() string { return "" }

func consoleColors() bool { return true }

func pauseBeforeExit() {}
