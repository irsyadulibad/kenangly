// Package chatimport is the importer's public face: load a WhatsApp export
// into SQLite and link its media. Used by chat-import and by arsip-chat's
// setup.
package chatimport

import (
	"context"
	"fmt"
	"io"
	"os"
	"sort"
	"time"

	"github.com/irsyadulibad/personal-chat/importer/internal/media"
	"github.com/irsyadulibad/personal-chat/importer/internal/parser"
	"github.com/irsyadulibad/personal-chat/importer/internal/store"
)

// Options for Import.
type Options struct {
	// Exporter is whose phone made the export ("You" in system lines).
	Exporter string
	// Location is the exporting phone's timezone; the export has no offsets.
	Location *time.Location
}

// Count is a message type or sender with how often it occurs.
type Count struct {
	Name string
	N    int
}

// ImportResult summarizes an import.
type ImportResult struct {
	Total int
	Types []Count // most common first
}

// LinkResult summarizes a media link.
type LinkResult = media.Result

// Import replaces the messages in the database at dbPath with those in the
// export at txtPath. Linked media survives (see store.BeginImport).
func Import(ctx context.Context, txtPath, dbPath string, opt Options) (ImportResult, error) {
	f, err := os.Open(txtPath)
	if err != nil {
		return ImportResult{}, err
	}
	defer f.Close()

	db, err := store.Open(dbPath)
	if err != nil {
		return ImportResult{}, err
	}
	defer db.Close()

	im, err := store.BeginImport(ctx, db)
	if err != nil {
		return ImportResult{}, err
	}
	err = parser.Parse(f, parser.Options{Exporter: opt.Exporter, Location: opt.Location}, func(m parser.Message) error {
		return im.Add(ctx, m)
	})
	if err != nil {
		im.Rollback()
		return ImportResult{}, err
	}
	if err := im.Commit(ctx); err != nil {
		return ImportResult{}, err
	}

	res := ImportResult{}
	for t, n := range im.Counts {
		res.Types = append(res.Types, Count{t, n})
		res.Total += n
	}
	sortCounts(res.Types)
	return res, nil
}

// LinkMedia matches the files under root to the database's attachments.
// Safe to run repeatedly.
func LinkMedia(ctx context.Context, dbPath, root string, withHash bool) (LinkResult, error) {
	if st, err := os.Stat(root); err != nil || !st.IsDir() {
		return LinkResult{}, fmt.Errorf("media root %q is not a directory", root)
	}
	db, err := store.Open(dbPath)
	if err != nil {
		return LinkResult{}, err
	}
	defer db.Close()
	return media.Link(ctx, db, root, withHash)
}

// Senders lists who wrote in an export, most messages first. Text with no
// recognizable messages gives none, so it doubles as a format check.
func Senders(r io.Reader) ([]Count, error) {
	n := map[string]int{}
	err := parser.Parse(r, parser.Options{}, func(m parser.Message) error {
		if m.Sender != "" {
			n[m.Sender]++
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	out := make([]Count, 0, len(n))
	for s, c := range n {
		out = append(out, Count{s, c})
	}
	sortCounts(out)
	return out, nil
}

func sortCounts(c []Count) {
	sort.Slice(c, func(i, j int) bool {
		if c[i].N != c[j].N {
			return c[i].N > c[j].N
		}
		return c[i].Name < c[j].Name
	})
}
