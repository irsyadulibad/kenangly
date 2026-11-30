package archive

import (
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/irsyadulibad/kenangly/importer/chatimport"
)

// Stage is a step of LoadChat.
type Stage string

const (
	StageCopy   Stage = "copy"   // a finished chat.db is copied in
	StageUnzip  Stage = "unzip"  // the export zip is unpacked into MediaDir
	StageImport Stage = "import" // messages are read into the database
	StageLink   Stage = "link"   // media files are matched to messages
)

// StageResult says how a stage went: N is messages (copy, import), files
// written (unzip) or files linked (link); Missing is attachments without a
// file (link).
type StageResult struct {
	N       int
	Missing int
	Took    time.Duration
}

// Progress follows LoadChat; any field may be nil.
type Progress struct {
	Start func(Stage)
	Bytes func(done, total int64) // during StageUnzip
	Done  func(Stage, StageResult)
}

// ErrNotAnExport: the text has no WhatsApp messages in it.
var ErrNotAnExport = errors.New("isi file tidak dikenali sebagai ekspor chat WhatsApp")

// Senders lists who wrote in the export, most messages first.
func (s Source) Senders() ([]chatimport.Count, error) {
	if s.Kind == "db" {
		return nil, nil
	}
	var r io.Reader
	if s.Kind == "zip" {
		z, err := zip.OpenReader(s.Path)
		if err != nil {
			return nil, err
		}
		defer z.Close()
		for _, f := range z.File {
			if f.Name == s.Txt {
				rc, err := f.Open()
				if err != nil {
					return nil, err
				}
				defer rc.Close()
				r = rc
				break
			}
		}
		if r == nil {
			return nil, fmt.Errorf("%s tidak ada di zip", s.Txt)
		}
	} else {
		f, err := os.Open(s.Txt)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		r = f
	}
	senders, err := chatimport.Senders(r)
	if err == nil && len(senders) == 0 {
		err = ErrNotAnExport
	}
	return senders, err
}

// LoadChat brings the chat from src into the data folder dir and updates
// cfg.Media. For an export, cfg.Exporter (the busiest sender when empty)
// and cfg.SourceTZ are used; for a chat.db, cfg.Media is linked as is.
// The config itself is not saved.
func LoadChat(ctx context.Context, dir string, cfg *Config, src Source, p Progress) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	start := func(s Stage) time.Time {
		if p.Start != nil {
			p.Start(s)
		}
		return time.Now()
	}
	done := func(s Stage, t time.Time, r StageResult) {
		r.Took = time.Since(t)
		if p.Done != nil {
			p.Done(s, r)
		}
	}
	db := DBPath(dir)

	if src.Kind == "db" {
		t := start(StageCopy)
		n, err := CopyDB(src.Path, db)
		if err != nil {
			return err
		}
		done(StageCopy, t, StageResult{N: n})
		return linkMedia(ctx, db, cfg, start, done)
	}

	if cfg.Exporter == "" {
		senders, err := src.Senders()
		if err != nil {
			return err
		}
		cfg.Exporter = senders[0].Name
	}
	if cfg.SourceTZ == "" {
		cfg.SourceTZ = DefaultSourceTZ
	}
	loc, err := time.LoadLocation(cfg.SourceTZ)
	if err != nil {
		return fmt.Errorf("zona waktu %q: %w", cfg.SourceTZ, err)
	}

	txt := src.Txt
	switch src.Kind {
	case "zip":
		dest := MediaDir(dir)
		t := start(StageUnzip)
		n, err := ExtractZip(src.Path, dest, p.Bytes)
		if err != nil {
			return err
		}
		done(StageUnzip, t, StageResult{N: n})
		txt = filepath.Join(dest, src.Txt)
		cfg.Media = dest
	case "dir", "txt":
		if src.Media != "" {
			cfg.Media = src.Media
		}
	}

	t := start(StageImport)
	res, err := chatimport.Import(ctx, txt, db, chatimport.Options{Exporter: cfg.Exporter, Location: loc})
	if err != nil {
		return err
	}
	done(StageImport, t, StageResult{N: res.Total})
	return linkMedia(ctx, db, cfg, start, done)
}

func linkMedia(ctx context.Context, db string, cfg *Config, start func(Stage) time.Time, done func(Stage, time.Time, StageResult)) error {
	if cfg.Media == "" {
		return nil
	}
	t := start(StageLink)
	res, err := chatimport.LinkMedia(ctx, db, cfg.Media, false)
	if err != nil {
		return err
	}
	done(StageLink, t, StageResult{N: res.Linked, Missing: res.Missing})
	return nil
}
