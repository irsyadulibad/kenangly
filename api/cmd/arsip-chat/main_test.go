package main

import (
	"archive/zip"
	"context"
	"database/sql"
	"os"
	"path/filepath"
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
	n, err := extractZip(zp, dest, nil)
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
	if st, _ := os.Stat(configPath(dir)); st.Mode().Perm() != 0o600 {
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
	u := unitText("budi", "/usr/local/bin/arsip-chat", "/home/budi/Arsip 100%")
	for _, want := range []string{
		"User=budi\n",
		`ExecStart=/usr/local/bin/arsip-chat serve --data "/home/budi/Arsip 100%%"` + "\n",
		`ReadWritePaths="/home/budi/Arsip 100%%"` + "\n",
		"WantedBy=multi-user.target",
	} {
		if !strings.Contains(u, want) {
			t.Errorf("unit lacks %q:\n%s", want, u)
		}
	}
}

func TestFlags(t *testing.T) {
	dir, rest, err := flags("import", []string{"export.zip", "--data", "/srv/arsip"})
	if err != nil || dir != "/srv/arsip" || len(rest) != 1 || rest[0] != "export.zip" {
		t.Errorf("got %q %q %v", dir, rest, err)
	}
}

func TestFormat(t *testing.T) {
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
