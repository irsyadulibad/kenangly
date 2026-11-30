//go:build !windows

package main

func consoleColors() bool { return true }

func pauseBeforeExit() {}
