package main

import (
	"archive/zip"
	"context"
	"database/sql"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

const sampleExport = "08/10/24, 21:18 - Bob: halo\n" +
	"08/10/24, 21:19 - Alice: hai\n" +
	"08/10/24, 21:20 - Alice: IMG-20241008-WA0001.jpg (file attached)\n" +
	"09/10/24, 08:00 - Bob: pagi\n"

func writeZip(t *testing.T, path string, files map[string]string) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	z := zip.NewWriter(f)
	for name, body := range files {
		w, err := z.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(body))
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	f.Close()
}

func TestResolveSource(t *testing.T) {
	tmp := t.TempDir()
	folder := filepath.Join(tmp, "export")
	os.MkdirAll(folder, 0o755)
	os.WriteFile(filepath.Join(folder, "notes.txt"), []byte(strings.Repeat("x", 9999)), 0o644)
	os.WriteFile(filepath.Join(folder, "WhatsApp Chat with Bob.txt"), []byte(sampleExport), 0o644)
	os.WriteFile(filepath.Join(folder, "IMG-20241008-WA0001.jpg"), []byte("jpg"), 0o644)

	s, err := resolveSource(folder)
	if err != nil || s.kind != "dir" || filepath.Base(s.txt) != "WhatsApp Chat with Bob.txt" || s.media != folder {
		t.Errorf("dir: %+v %v", s, err)
	}
	s, err = resolveSource(`"` + filepath.Join(folder, "WhatsApp Chat with Bob.txt") + `"`) // quotes from drag-and-drop
	if err != nil || s.kind != "txt" || s.media != folder {
		t.Errorf("txt: %+v %v", s, err)
	}
	lone := filepath.Join(tmp, "lone.txt")
	os.WriteFile(lone, []byte(sampleExport), 0o644)
	if s, _ := resolveSource(lone); s.media != "" {
		t.Errorf("txt without media got media %q", s.media)
	}

	zp := filepath.Join(tmp, "export.zip")
	writeZip(t, zp, map[string]string{"WhatsApp Chat with Bob.txt": sampleExport, "IMG-20241008-WA0001.jpg": "jpg"})
	if s, err := resolveSource(zp); err != nil || s.kind != "zip" || s.txt != "WhatsApp Chat with Bob.txt" {
		t.Errorf("zip: %+v %v", s, err)
	}
	empty := filepath.Join(tmp, "empty.zip")
	writeZip(t, empty, map[string]string{"a.jpg": "x"})
	if _, err := resolveSource(empty); err == nil {
		t.Error("zip without .txt accepted")
	}
	if _, err := resolveSource(filepath.Join(tmp, "nope")); err == nil {
		t.Error("missing path accepted")
	}
	other := filepath.Join(tmp, "x.bin")
	os.WriteFile(other, []byte("hello"), 0o644)
	if _, err := resolveSource(other); err == nil {
		t.Error("random file accepted")
	}
}

func TestExtractZipStaysInside(t *testing.T) {
	tmp := t.TempDir()
	zp := filepath.Join(tmp, "evil.zip")
	writeZip(t, zp, map[string]string{"../escape.txt": "no", "/abs.txt": "no", "sub/ok.jpg": "yes", "top.txt": "yes"})
	dest := filepath.Join(tmp, "out")
	var last, total int64
	n, err := extractZip(zp, dest, func(d, all int64) {
		if d < last {
			t.Errorf("progress went back: %d after %d", d, last)
		}
		last, total = d, all
	})
	if total != 6 || last != total { // "yes" + "yes"; escaping entries don't count
		t.Errorf("progress ended at %d/%d", last, total)
	}
	if err != nil || n != 2 {
		t.Fatalf("extract: %d %v", n, err)
	}
	if _, err := os.Stat(filepath.Join(tmp, "escape.txt")); err == nil {
		t.Error("zip entry escaped the destination")
	}
	if b, _ := os.ReadFile(filepath.Join(dest, "sub", "ok.jpg")); string(b) != "yes" {
		t.Error("nested file missing")
	}
	// Again: nothing new to write.
	if n, err := extractZip(zp, dest, nil); err != nil || n != 0 {
		t.Errorf("second extract wrote %d %v", n, err)
	}
}

func TestLoadChatAndConfig(t *testing.T) {
	tmp := t.TempDir()
	dir := filepath.Join(tmp, "data")
	os.MkdirAll(dir, 0o700)
	zp := filepath.Join(tmp, "export.zip")
	writeZip(t, zp, map[string]string{"WhatsApp Chat with Bob.txt": sampleExport, "IMG-20241008-WA0001.jpg": "jpg"})

	cfg := &Config{Addr: ":8080", SourceTZ: "Asia/Makassar"}
	src, err := resolveSource(zp)
	if err != nil {
		t.Fatal(err)
	}
	// Without a terminal the exporter defaults to the busiest sender.
	if err := loadChat(context.Background(), dir, cfg, src, false); err != nil {
		t.Fatal(err)
	}
	if cfg.Media != mediaDir(dir) || cfg.Exporter == "" {
		t.Errorf("cfg: %+v", cfg)
	}
	db, err := sql.Open("sqlite", "file:"+dbPath(dir)+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	var msgs, linked int
	db.QueryRow(`SELECT count(*) FROM messages`).Scan(&msgs)
	db.QueryRow(`SELECT count(*) FROM attachments WHERE rel_path IS NOT NULL`).Scan(&linked)
	db.Close()
	if msgs != 4 || linked != 1 {
		t.Errorf("messages %d, linked %d", msgs, linked)
	}

	if c, _ := loadConfig(dir); c != nil {
		t.Error("config before saving")
	}
	if err := saveConfig(dir, cfg); err != nil {
		t.Fatal(err)
	}
	// Windows has no Unix modes; the per-user %LOCALAPPDATA% guards it there.
	if st, _ := os.Stat(configPath(dir)); runtime.GOOS != "windows" && st.Mode().Perm() != 0o600 {
		t.Errorf("config mode %v", st.Mode())
	}
	got, err := loadConfig(dir)
	if err != nil || got == nil || got.Exporter != cfg.Exporter || got.port() != 8080 {
		t.Errorf("loaded %+v %v", got, err)
	}

	// A finished chat.db can be brought in as-is.
	dir2 := filepath.Join(tmp, "data2")
	os.MkdirAll(dir2, 0o700)
	src2, err := resolveSource(dbPath(dir))
	if err != nil || src2.kind != "db" {
		t.Fatalf("db source: %+v %v", src2, err)
	}
	cfg2 := &Config{}
	if err := loadChat(context.Background(), dir2, cfg2, src2, false); err != nil {
		t.Fatal(err)
	}
	if n, err := copyDB(dbPath(dir2), filepath.Join(tmp, "copy.db")); err != nil || n != 4 {
		t.Errorf("copied db has %d messages %v", n, err)
	}
}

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
	if err != nil || dir != expandPath("/srv/arsip") || len(rest) != 1 || rest[0] != "export.zip" {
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

func TestAddress(t *testing.T) {
	for in, want := range map[string]string{"": "", "0.0.0.0": "", "::": "", "semua": "", "localhost": "127.0.0.1", "192.168.1.20": "192.168.1.20", "[::1]": "::1"} {
		if got, err := normalizeHost(in); err != nil || got != want {
			t.Errorf("normalizeHost(%q) = %q %v", in, got, err)
		}
	}
	if _, err := normalizeHost("rumah"); err == nil {
		t.Error("hostname accepted")
	}
	for addr, want := range map[string]struct {
		host string
		port int
	}{":8080": {"", 8080}, "127.0.0.1:9000": {"127.0.0.1", 9000}, "[::1]:7000": {"::1", 7000}, "rusak": {"", defaultPort}} {
		if h, p := splitAddr(addr); h != want.host || p != want.port {
			t.Errorf("splitAddr(%q) = %q %d", addr, h, p)
		}
	}
	if joinAddr("", 8080) != ":8080" || joinAddr("::1", 7000) != "[::1]:7000" {
		t.Error("joinAddr")
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	if why := checkAddr(ln.Addr().String(), ""); !strings.Contains(why, "dipakai") {
		t.Errorf("busy port: %q", why)
	}
	if why := checkAddr("203.0.113.7:8080", ""); !strings.Contains(why, "bukan milik") {
		t.Errorf("foreign address: %q", why)
	}
	if why := checkAddr("127.0.0.1:0", ""); why != "" {
		t.Errorf("free address: %q", why)
	}
}
