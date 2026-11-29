// Package media links attachment rows to files under a media root directory.
package media

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// Result summarises a link run.
type Result struct {
	Scanned    int // files found under the root
	Duplicates int // filenames seen more than once under the root (first wins)
	Linked     int
	Missing    int
	Probed     int  // files with dimensions/duration recorded in meta
	FFprobe    bool // whether ffprobe was available for video and audio
}

// Link walks root recursively, matches files to attachments by filename and
// records their path relative to root, plus size, MIME type, dimensions and
// duration (see Meta) and optionally a SHA-256 hash. Safe to run repeatedly.
func Link(ctx context.Context, db *sql.DB, root string, withHash bool) (Result, error) {
	var res Result

	files := map[string]string{} // filename -> rel path
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		res.Scanned++
		name := d.Name()
		if _, dup := files[name]; dup {
			res.Duplicates++
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return err
		}
		files[name] = filepath.ToSlash(rel)
		return nil
	})
	if err != nil {
		return res, err
	}

	rows, err := db.QueryContext(ctx, `SELECT id, filename FROM attachments`)
	if err != nil {
		return res, err
	}
	type row struct {
		id   int64
		name string
	}
	var all []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.id, &r.name); err != nil {
			rows.Close()
			return res, err
		}
		all = append(all, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return res, err
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return res, err
	}
	defer tx.Rollback()

	upd, err := tx.PrepareContext(ctx, `
		UPDATE attachments
		SET rel_path = ?, mime_type = ?, size_bytes = ?, sha256 = COALESCE(?, sha256), meta = ?, linked_at = ?
		WHERE id = ?`)
	if err != nil {
		return res, err
	}
	clear, err := tx.PrepareContext(ctx, `
		UPDATE attachments SET rel_path = NULL, linked_at = NULL WHERE id = ?`)
	if err != nil {
		return res, err
	}

	type job struct {
		id   int64
		rel  string
		info fileInfo
		meta Meta
	}
	var jobs []*job
	for _, r := range all {
		rel, ok := files[r.name]
		if !ok {
			res.Missing++
			if _, err := clear.ExecContext(ctx, r.id); err != nil {
				return res, err
			}
			continue
		}
		info, err := inspect(filepath.Join(root, filepath.FromSlash(rel)), withHash)
		if err != nil {
			return res, err
		}
		jobs = append(jobs, &job{id: r.id, rel: rel, info: info})
	}

	// Probing spawns ffprobe per video/voice note, so run it in parallel.
	ffprobe, _ := exec.LookPath("ffprobe")
	res.FFprobe = ffprobe != ""
	var wg sync.WaitGroup
	next := make(chan *job)
	for range max(runtime.NumCPU(), 2) {
		wg.Go(func() {
			for j := range next {
				j.meta = probe(ctx, filepath.Join(root, filepath.FromSlash(j.rel)), j.info.mime, ffprobe)
			}
		})
	}
	for _, j := range jobs {
		next <- j
	}
	close(next)
	wg.Wait()

	now := time.Now().Format(time.RFC3339)
	for _, j := range jobs {
		var meta *string
		if !j.meta.empty() {
			b, _ := json.Marshal(j.meta)
			s := string(b)
			meta = &s
			res.Probed++
		}
		if _, err := upd.ExecContext(ctx, j.rel, j.info.mime, j.info.size, j.info.hash, meta, now, j.id); err != nil {
			return res, err
		}
		res.Linked++
	}

	return res, tx.Commit()
}

type fileInfo struct {
	size int64
	mime string
	hash *string
}

func inspect(path string, withHash bool) (fileInfo, error) {
	f, err := os.Open(path)
	if err != nil {
		return fileInfo{}, err
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil {
		return fileInfo{}, err
	}
	info := fileInfo{size: st.Size(), mime: mimeByExt(path)}

	if info.mime == "" {
		head := make([]byte, 512)
		n, _ := io.ReadFull(f, head)
		info.mime = http.DetectContentType(head[:n])
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return fileInfo{}, err
		}
	}

	if withHash {
		h := sha256.New()
		if _, err := io.Copy(h, f); err != nil {
			return fileInfo{}, err
		}
		s := hex.EncodeToString(h.Sum(nil))
		info.hash = &s
	}
	return info, nil
}

// mimeByExt covers formats the system MIME table often lacks.
func mimeByExt(path string) string {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".opus":
		return "audio/ogg"
	case ".webp":
		return "image/webp"
	case ".was":
		return "application/x-whatsapp-animated-sticker"
	case ".vcf":
		return "text/vcard"
	}
	if t := mime.TypeByExtension(filepath.Ext(path)); t != "" {
		return t
	}
	return ""
}
