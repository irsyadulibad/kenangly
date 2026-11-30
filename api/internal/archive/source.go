package archive

import (
	"archive/zip"
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	_ "modernc.org/sqlite"
)

// Source is where the chat comes from: a WhatsApp export (zip, folder or
// .txt) or a chat.db already made elsewhere.
type Source struct {
	Kind  string // "zip", "dir", "txt" or "db"
	Path  string // absolute
	Txt   string // the export text (dir, txt); for zip, its name inside
	Media string // media root (dir, txt with media next to it)
}

// whatsAppMedia matches the file names WhatsApp gives attachments.
var whatsAppMedia = regexp.MustCompile(`^(IMG|VID|PTT|AUD|STK|DOC|PTV)-\d{8}-WA\d+`)

// ExpandPath tidies a typed or dropped path: quotes, ~, relative.
func ExpandPath(p string) string {
	p = strings.TrimSpace(p)
	p = strings.Trim(p, `"'`)
	if p == "~" || strings.HasPrefix(p, "~/") {
		if home, err := os.UserHomeDir(); err == nil {
			p = filepath.Join(home, p[1:])
		}
	}
	if abs, err := filepath.Abs(p); err == nil {
		p = abs
	}
	return p
}

// ResolveSource works out what kind of export a path is.
func ResolveSource(input string) (Source, error) {
	p := ExpandPath(input)
	st, err := os.Stat(p)
	if err != nil {
		return Source{}, fmt.Errorf("%s tidak ditemukan", p)
	}
	if st.IsDir() {
		txt, err := pickTxt(p)
		if err != nil {
			return Source{}, err
		}
		return Source{Kind: "dir", Path: p, Txt: txt, Media: p}, nil
	}
	switch strings.ToLower(filepath.Ext(p)) {
	case ".zip":
		name, err := zipTxt(p)
		if err != nil {
			return Source{}, err
		}
		return Source{Kind: "zip", Path: p, Txt: name}, nil
	case ".txt":
		s := Source{Kind: "txt", Path: p, Txt: p}
		if hasWhatsAppMedia(filepath.Dir(p)) {
			s.Media = filepath.Dir(p)
		}
		return s, nil
	}
	if isSQLite(p) {
		return Source{Kind: "db", Path: p}, nil
	}
	return Source{}, errors.New("bukan .zip, folder, .txt ekspor WhatsApp, atau chat.db")
}

// pickTxt finds the export text in a folder: WhatsApp's own name first,
// else the biggest .txt.
func pickTxt(dir string) (string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	var names []string
	for _, e := range entries {
		if !e.IsDir() && strings.EqualFold(filepath.Ext(e.Name()), ".txt") {
			names = append(names, e.Name())
		}
	}
	name := bestTxt(names, func(n string) int64 {
		st, err := os.Stat(filepath.Join(dir, n))
		if err != nil {
			return 0
		}
		return st.Size()
	})
	if name == "" {
		return "", fmt.Errorf("tidak ada file .txt di %s", dir)
	}
	return filepath.Join(dir, name), nil
}

func bestTxt(names []string, size func(string) int64) string {
	best := ""
	score := func(n string) (bool, int64) { return strings.HasPrefix(n, "WhatsApp Chat"), size(n) }
	for _, n := range names {
		if best == "" {
			best = n
			continue
		}
		wa, sz := score(n)
		bwa, bsz := score(best)
		if wa && !bwa || wa == bwa && sz > bsz {
			best = n
		}
	}
	return best
}

// zipTxt is the export text's name inside a WhatsApp zip (top level).
func zipTxt(path string) (string, error) {
	z, err := zip.OpenReader(path)
	if err != nil {
		return "", fmt.Errorf("zip tidak bisa dibuka: %w", err)
	}
	defer z.Close()
	sizes := map[string]int64{}
	var names []string
	for _, f := range z.File {
		if !strings.Contains(f.Name, "/") && strings.EqualFold(filepath.Ext(f.Name), ".txt") {
			names = append(names, f.Name)
			sizes[f.Name] = int64(f.UncompressedSize64)
		}
	}
	name := bestTxt(names, func(n string) int64 { return sizes[n] })
	if name == "" {
		return "", errors.New("zip ini tidak berisi file .txt ekspor chat")
	}
	return name, nil
}

func hasWhatsAppMedia(dir string) bool {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	return slices.ContainsFunc(entries, func(e os.DirEntry) bool { return whatsAppMedia.MatchString(e.Name()) })
}

func isSQLite(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	head := make([]byte, 16)
	_, err = io.ReadFull(f, head)
	return err == nil && bytes.Equal(head, []byte("SQLite format 3\x00"))
}

// ExtractZip unpacks the export into dest, skipping files already there
// with the same size (so a newer export only adds what's new). progress, if
// set, gets the bytes handled so far and the total, often (throttle it).
// Returns the number of files written.
func ExtractZip(path, dest string, progress func(done, total int64)) (int, error) {
	z, err := zip.OpenReader(path)
	if err != nil {
		return 0, err
	}
	defer z.Close()
	if err := os.MkdirAll(dest, 0o755); err != nil {
		return 0, err
	}
	root, err := os.OpenRoot(dest) // refuses names that escape dest
	if err != nil {
		return 0, err
	}
	defer root.Close()

	var files []*zip.File
	var total int64
	for _, f := range z.File {
		name := filepath.FromSlash(f.Name)
		if !f.FileInfo().IsDir() && filepath.IsLocal(name) && f.Mode().IsRegular() {
			files = append(files, f)
			total += int64(f.UncompressedSize64)
		}
	}
	var done int64
	report := func(n int64) {
		done += n
		if progress != nil {
			progress(done, total)
		}
	}
	report(0)

	written := 0
	for _, f := range files {
		name := filepath.FromSlash(f.Name)
		size := int64(f.UncompressedSize64)
		if st, err := root.Stat(name); err == nil && st.Size() == size {
			report(size)
			continue
		}
		if dir := filepath.Dir(name); dir != "." {
			if err := root.MkdirAll(dir, 0o755); err != nil {
				return written, err
			}
		}
		if err := extractFile(root, name, f, report); err != nil {
			return written, fmt.Errorf("%s: %w", f.Name, err)
		}
		written++
	}
	return written, nil
}

func extractFile(root *os.Root, name string, f *zip.File, report func(int64)) error {
	r, err := f.Open()
	if err != nil {
		return err
	}
	defer r.Close()
	w, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := io.Copy(countingWriter{w, report}, r); err != nil {
		w.Close()
		return err
	}
	return w.Close()
}

// countingWriter reports every write's size, for progress inside big files.
type countingWriter struct {
	w      io.Writer
	report func(int64)
}

func (c countingWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	c.report(int64(n))
	return n, err
}

// CopyDB copies a finished chat.db into place. VACUUM INTO gives a
// consistent copy even with a -wal file next to the source.
func CopyDB(src, dst string) (int, error) {
	db, err := sql.Open("sqlite", "file:"+src+"?mode=ro")
	if err != nil {
		return 0, err
	}
	defer db.Close()
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM messages`).Scan(&n); err != nil {
		return 0, fmt.Errorf("bukan database Kenangly: %w", err)
	}
	tmp := dst + ".tmp"
	os.Remove(tmp)
	if _, err := db.Exec(`VACUUM INTO ?`, tmp); err != nil {
		return 0, err
	}
	for _, suffix := range []string{"-wal", "-shm"} {
		os.Remove(dst + suffix)
	}
	return n, os.Rename(tmp, dst)
}
