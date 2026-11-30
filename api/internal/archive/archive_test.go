package archive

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

	s, err := ResolveSource(folder)
	if err != nil || s.Kind != "dir" || filepath.Base(s.Txt) != "WhatsApp Chat with Bob.txt" || s.Media != folder {
		t.Errorf("dir: %+v %v", s, err)
	}
	s, err = ResolveSource(`"` + filepath.Join(folder, "WhatsApp Chat with Bob.txt") + `"`) // quotes from drag-and-drop
	if err != nil || s.Kind != "txt" || s.Media != folder {
		t.Errorf("txt: %+v %v", s, err)
	}
	lone := filepath.Join(tmp, "lone.txt")
	os.WriteFile(lone, []byte(sampleExport), 0o644)
	if s, _ := ResolveSource(lone); s.Media != "" {
		t.Errorf("txt without media got media %q", s.Media)
	}

	zp := filepath.Join(tmp, "export.zip")
	writeZip(t, zp, map[string]string{"WhatsApp Chat with Bob.txt": sampleExport, "IMG-20241008-WA0001.jpg": "jpg"})
	if s, err := ResolveSource(zp); err != nil || s.Kind != "zip" || s.Txt != "WhatsApp Chat with Bob.txt" {
		t.Errorf("zip: %+v %v", s, err)
	}
	empty := filepath.Join(tmp, "empty.zip")
	writeZip(t, empty, map[string]string{"a.jpg": "x"})
	if _, err := ResolveSource(empty); err == nil {
		t.Error("zip without .txt accepted")
	}
	if _, err := ResolveSource(filepath.Join(tmp, "nope")); err == nil {
		t.Error("missing path accepted")
	}
	other := filepath.Join(tmp, "x.bin")
	os.WriteFile(other, []byte("hello"), 0o644)
	if _, err := ResolveSource(other); err == nil {
		t.Error("random file accepted")
	}
}

func TestExtractZipStaysInside(t *testing.T) {
	tmp := t.TempDir()
	zp := filepath.Join(tmp, "evil.zip")
	writeZip(t, zp, map[string]string{"../escape.txt": "no", "/abs.txt": "no", "sub/ok.jpg": "yes", "top.txt": "yes"})
	dest := filepath.Join(tmp, "out")
	var last, total int64
	n, err := ExtractZip(zp, dest, func(d, all int64) {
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
	if n, err := ExtractZip(zp, dest, nil); err != nil || n != 0 {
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
	src, err := ResolveSource(zp)
	if err != nil {
		t.Fatal(err)
	}
	// Without a terminal the exporter defaults to the busiest sender.
	if err := LoadChat(context.Background(), dir, cfg, src, Progress{}); err != nil {
		t.Fatal(err)
	}
	if cfg.Media != MediaDir(dir) || cfg.Exporter == "" {
		t.Errorf("cfg: %+v", cfg)
	}
	db, err := sql.Open("sqlite", "file:"+DBPath(dir)+"?mode=ro")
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

	if c, _ := LoadConfig(dir); c != nil {
		t.Error("config before saving")
	}
	if err := SaveConfig(dir, cfg); err != nil {
		t.Fatal(err)
	}
	// Windows has no Unix modes; the per-user %LOCALAPPDATA% guards it there.
	if st, _ := os.Stat(ConfigPath(dir)); runtime.GOOS != "windows" && st.Mode().Perm() != 0o600 {
		t.Errorf("config mode %v", st.Mode())
	}
	got, err := LoadConfig(dir)
	if err != nil || got == nil || got.Exporter != cfg.Exporter || got.Port() != 8080 {
		t.Errorf("loaded %+v %v", got, err)
	}

	// A finished chat.db can be brought in as-is.
	dir2 := filepath.Join(tmp, "data2")
	os.MkdirAll(dir2, 0o700)
	src2, err := ResolveSource(DBPath(dir))
	if err != nil || src2.Kind != "db" {
		t.Fatalf("db source: %+v %v", src2, err)
	}
	cfg2 := &Config{}
	if err := LoadChat(context.Background(), dir2, cfg2, src2, Progress{}); err != nil {
		t.Fatal(err)
	}
	if n, err := CopyDB(DBPath(dir2), filepath.Join(tmp, "copy.db")); err != nil || n != 4 {
		t.Errorf("copied db has %d messages %v", n, err)
	}
}

func TestAddress(t *testing.T) {
	for in, want := range map[string]string{"": "", "0.0.0.0": "", "::": "", "semua": "", "localhost": "127.0.0.1", "192.168.1.20": "192.168.1.20", "[::1]": "::1"} {
		if got, err := NormalizeHost(in); err != nil || got != want {
			t.Errorf("NormalizeHost(%q) = %q %v", in, got, err)
		}
	}
	if _, err := NormalizeHost("rumah"); err == nil {
		t.Error("hostname accepted")
	}
	for addr, want := range map[string]struct {
		host string
		port int
	}{":8080": {"", 8080}, "127.0.0.1:9000": {"127.0.0.1", 9000}, "[::1]:7000": {"::1", 7000}, "rusak": {"", DefaultPort}} {
		if h, p := SplitAddr(addr); h != want.host || p != want.port {
			t.Errorf("SplitAddr(%q) = %q %d", addr, h, p)
		}
	}
	if JoinAddr("", 8080) != ":8080" || JoinAddr("::1", 7000) != "[::1]:7000" {
		t.Error("JoinAddr")
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	if why := CheckAddr(ln.Addr().String()); !strings.Contains(why, "dipakai") {
		t.Errorf("busy port: %q", why)
	}
	if why := CheckAddr("203.0.113.7:8080"); !strings.Contains(why, "bukan milik") {
		t.Errorf("foreign address: %q", why)
	}
	if why := CheckAddr("127.0.0.1:0"); why != "" {
		t.Errorf("free address: %q", why)
	}
}
