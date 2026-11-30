package main

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"golang.org/x/term"
)

// Terminal questions and output for setup.

var (
	stdin   = bufio.NewReader(os.Stdin)
	colored = term.IsTerminal(int(os.Stdout.Fd())) && os.Getenv("NO_COLOR") == "" && consoleColors()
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

// progressBar draws "Membuka zip  [██████░░░░]  42% · 1,2 / 2,9 GB" in
// place on a terminal; elsewhere (logs, ssh without a tty) a line per 10%.
type progressBar struct {
	label    string
	last     time.Time
	lastStep int64 // last 10% step printed without a terminal
	shown    bool
}

func newProgressBar(label string) *progressBar { return &progressBar{label: label, lastStep: -1} }

const barWidth = 24

func (b *progressBar) update(done, total int64) {
	pct := int64(100)
	if total > 0 {
		pct = done * 100 / total
	}
	if !colored {
		if step := pct / 10; step > b.lastStep {
			b.lastStep = step
			fmt.Printf("  %s… %d%%\n", b.label, pct)
		}
		return
	}
	if done < total && time.Since(b.last) < 100*time.Millisecond {
		return
	}
	b.last, b.shown = time.Now(), true
	fill := int(int64(barWidth) * pct / 100)
	bar := green(strings.Repeat("█", fill)) + dim(strings.Repeat("░", barWidth-fill))
	fmt.Printf("\r\x1b[K  %s  %s %3d%% %s", b.label, bar, pct, dim("· "+bytesPair(done, total)))
}

func (b *progressBar) done() {
	if b.shown {
		fmt.Print("\r\x1b[K")
	}
}

// bytesPair: "1,2 / 2,9 GB", both in the total's unit.
func bytesPair(done, total int64) string {
	unit, div := "B", 1.0
	for _, u := range []struct {
		name string
		size float64
	}{{"GB", 1 << 30}, {"MB", 1 << 20}, {"KB", 1 << 10}} {
		if float64(total) >= u.size {
			unit, div = u.name, u.size
			break
		}
	}
	f := func(n int64) string {
		v := float64(n) / div
		if n == 0 || unit == "B" || v >= 100 {
			return strconv.FormatFloat(v, 'f', 0, 64)
		}
		return strings.Replace(strconv.FormatFloat(v, 'f', 1, 64), ".", ",", 1)
	}
	return f(done) + " / " + f(total) + " " + unit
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
