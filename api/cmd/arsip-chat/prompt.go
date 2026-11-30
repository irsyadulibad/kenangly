package main

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"

	"golang.org/x/term"
)

// Terminal questions and output for setup.

var (
	stdin   = bufio.NewReader(os.Stdin)
	colored = term.IsTerminal(int(os.Stdout.Fd())) && os.Getenv("NO_COLOR") == ""
)

var errNoTTY = errors.New("butuh terminal interaktif")

func interactive() bool { return term.IsTerminal(int(os.Stdin.Fd())) }

func paint(code, s string) string {
	if !colored {
		return s
	}
	return "\x1b[" + code + "m" + s + "\x1b[0m"
}

func bold(s string) string  { return paint("1", s) }
func dim(s string) string   { return paint("2", s) }
func green(s string) string { return paint("32", s) }
func red(s string) string   { return paint("31", s) }

func step(n, of int, title string) {
	fmt.Printf("\n%s %s\n", dim(fmt.Sprintf("[%d/%d]", n, of)), bold(title))
}

func ok(format string, a ...any)   { fmt.Printf("  %s %s\n", green("✓"), fmt.Sprintf(format, a...)) }
func warn(format string, a ...any) { fmt.Printf("  %s %s\n", red("!"), fmt.Sprintf(format, a...)) }
func note(format string, a ...any) { fmt.Printf("  %s\n", dim(fmt.Sprintf(format, a...))) }

// progress shows a line that the next ok/warn replaces (on a terminal).
func progress(s string) {
	if colored {
		fmt.Print("  " + dim(s))
	}
}

func endProgress() {
	if colored {
		fmt.Print("\r\x1b[K")
	}
}

func readLine() (string, error) {
	s, err := stdin.ReadString('\n')
	if err != nil && s == "" {
		return "", err
	}
	return strings.TrimSpace(s), nil
}

// ask reads a line; empty input gives def.
func ask(label, def string) (string, error) {
	if def != "" {
		fmt.Printf("  %s %s: ", label, dim("["+def+"]"))
	} else {
		fmt.Printf("  %s: ", label)
	}
	s, err := readLine()
	if err != nil {
		return "", err
	}
	if s == "" {
		return def, nil
	}
	return s, nil
}

func confirm(label string, def bool) (bool, error) {
	hint := "y/N"
	if def {
		hint = "Y/n"
	}
	for {
		fmt.Printf("  %s %s ", label, dim("["+hint+"]"))
		s, err := readLine()
		if err != nil {
			return false, err
		}
		switch strings.ToLower(s) {
		case "":
			return def, nil
		case "y", "ya", "yes":
			return true, nil
		case "n", "t", "tidak", "no":
			return false, nil
		}
	}
}

// choose shows numbered options and returns the picked index.
func choose(label string, options []string, def int) (int, error) {
	fmt.Printf("  %s\n", label)
	for i, o := range options {
		fmt.Printf("    %s %s\n", dim(strconv.Itoa(i+1)+")"), o)
	}
	for {
		s, err := ask("Pilih", strconv.Itoa(def+1))
		if err != nil {
			return 0, err
		}
		if n, err := strconv.Atoi(s); err == nil && n >= 1 && n <= len(options) {
			return n - 1, nil
		}
	}
}

// askSecret reads without echo.
func askSecret(label string) (string, error) {
	fmt.Printf("  %s: ", label)
	b, err := term.ReadPassword(int(os.Stdin.Fd()))
	fmt.Println()
	return strings.TrimSpace(string(b)), err
}

// num formats like 170.050.
func num(n int) string {
	s := strconv.Itoa(n)
	if n < 0 {
		return "-" + num(-n)
	}
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "." + s[i:]
	}
	return s
}
