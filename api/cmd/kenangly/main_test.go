package main

import (
	"strings"
	"testing"
	"time"

	"github.com/irsyadulibad/kenangly/api/internal/archive"
)

func TestUnitText(t *testing.T) {
	u := unitText("budi", "/usr/local/bin/kenangly", "/home/budi/Arsip 100%")
	for _, want := range []string{
		"User=budi\n",
		`ExecStart=/usr/local/bin/kenangly serve --data "/home/budi/Arsip 100%%"` + "\n",
		`ReadWritePaths="/home/budi/Arsip 100%%"` + "\n",
		"WantedBy=multi-user.target",
	} {
		if !strings.Contains(u, want) {
			t.Errorf("unit lacks %q:\n%s", want, u)
		}
	}
}

func TestSplitCommand(t *testing.T) {
	for _, c := range []struct {
		in   []string
		cmd  string
		rest string
	}{
		{[]string{"import", "a.zip"}, "import", "a.zip"},
		{[]string{"--data", "/srv", "import", "a.zip"}, "import", "--data /srv a.zip"},
		{[]string{"--data=/srv", "status"}, "status", "--data=/srv"},
		{[]string{"--data", "/srv"}, "", "--data /srv"},
		{nil, "", ""},
	} {
		cmd, rest := splitCommand(c.in)
		if cmd != c.cmd || strings.Join(rest, " ") != c.rest {
			t.Errorf("%q → %q %q", c.in, cmd, rest)
		}
	}
}

func TestFlags(t *testing.T) {
	dir, rest, err := flags("import", []string{"export.zip", "--data", "/srv/arsip"})
	if err != nil || dir != archive.ExpandPath("/srv/arsip") || len(rest) != 1 || rest[0] != "export.zip" {
		t.Errorf("got %q %q %v", dir, rest, err)
	}
}

func TestFormat(t *testing.T) {
	for _, c := range []struct {
		d, t int64
		want string
	}{{0, 512, "0 / 512 B"}, {0, 240 << 20, "0 / 240 MB"}, {1 << 20, 3 << 20, "1,0 / 3,0 MB"}, {1288490188, 3113851289, "1,2 / 2,9 GB"}, {150 << 20, 400 << 20, "150 / 400 MB"}} {
		if got := bytesPair(c.d, c.t); got != c.want {
			t.Errorf("bytesPair(%d, %d) = %q, want %q", c.d, c.t, got, c.want)
		}
	}
	for n, want := range map[int]string{0: "0", 999: "999", 1000: "1.000", 170050: "170.050", 1234567: "1.234.567"} {
		if got := num(n); got != want {
			t.Errorf("num(%d) = %q", n, got)
		}
	}
	for d, want := range map[time.Duration]string{30 * time.Minute: "30 menit", time.Hour: "1 jam", 90 * time.Minute: "1 jam 30 menit", 0: "30 menit"} {
		if got := humanDuration(d); got != want {
			t.Errorf("humanDuration(%v) = %q", d, got)
		}
	}
}
