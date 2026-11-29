// Package store persists parsed chat data into SQLite.
package store

import (
	"context"
	"database/sql"
	_ "embed"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/irsyadulibad/personal-chat/importer/internal/parser"

	_ "modernc.org/sqlite"
)

//go:embed schema.sql
var schema string

// Open opens (or creates) the database and applies the schema.
func Open(path string) (*sql.DB, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	dsn := "file:" + path + "?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("apply schema: %w", err)
	}
	return db, nil
}

// Importer writes messages inside a single transaction.
type Importer struct {
	tx        *sql.Tx
	insMsg    *sql.Stmt
	insAttach *sql.Stmt
	attachIDs map[string]int64
	Counts    map[string]int
}

// BeginImport replaces all messages. Attachments are kept (and upserted by
// filename) so data filled in by link-media survives a re-import.
func BeginImport(ctx context.Context, db *sql.DB) (*Importer, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	for _, q := range []string{
		`INSERT INTO messages_fts(messages_fts) VALUES('delete-all')`,
		`DELETE FROM messages`,
	} {
		if _, err := tx.ExecContext(ctx, q); err != nil {
			tx.Rollback()
			return nil, err
		}
	}

	insMsg, err := tx.PrepareContext(ctx, `
		INSERT INTO messages (seq, sent_at, sender, type, body, attachment_id,
			is_edited, is_omitted, is_view_once, latitude, longitude, event, actor, raw)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		tx.Rollback()
		return nil, err
	}
	insAttach, err := tx.PrepareContext(ctx, `
		INSERT INTO attachments (filename, kind) VALUES (?, ?)
		ON CONFLICT(filename) DO UPDATE SET kind = excluded.kind
		RETURNING id`)
	if err != nil {
		tx.Rollback()
		return nil, err
	}

	return &Importer{
		tx:        tx,
		insMsg:    insMsg,
		insAttach: insAttach,
		attachIDs: map[string]int64{},
		Counts:    map[string]int{},
	}, nil
}

// Add stores one message.
func (im *Importer) Add(ctx context.Context, m parser.Message) error {
	var attachID *int64
	if a := m.Attachment; a != nil {
		id, ok := im.attachIDs[a.Filename]
		if !ok {
			if err := im.insAttach.QueryRowContext(ctx, a.Filename, a.Kind).Scan(&id); err != nil {
				return fmt.Errorf("attachment %q: %w", a.Filename, err)
			}
			im.attachIDs[a.Filename] = id
		}
		attachID = &id
	}

	_, err := im.insMsg.ExecContext(ctx,
		m.Seq,
		m.SentAt.UTC().Format(time.RFC3339),
		nullStr(m.Sender),
		m.Type,
		nullStr(m.Body),
		attachID,
		m.IsEdited,
		m.IsOmitted,
		m.IsViewOnce,
		m.Latitude,
		m.Longitude,
		nullStr(m.Event),
		nullStr(m.Actor),
		m.Raw,
	)
	if err != nil {
		return fmt.Errorf("message seq %d: %w", m.Seq, err)
	}
	im.Counts[m.Type]++
	return nil
}

// Commit builds the search index and finishes the import.
func (im *Importer) Commit(ctx context.Context) error {
	// Only messages people wrote are searchable: text and media captions, not
	// system notices or location URLs.
	for _, q := range []string{
		`INSERT INTO messages_fts(rowid, body)
		 SELECT id, body FROM messages
		 WHERE body IS NOT NULL AND type NOT IN ('system', 'location')`,
		`INSERT INTO messages_fts(messages_fts) VALUES('optimize')`,
	} {
		if _, err := im.tx.ExecContext(ctx, q); err != nil {
			im.tx.Rollback()
			return fmt.Errorf("build search index: %w", err)
		}
	}
	return im.tx.Commit()
}

// Rollback aborts the import.
func (im *Importer) Rollback() error { return im.tx.Rollback() }

func nullStr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
