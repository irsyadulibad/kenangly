package server

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"net/http"
	"slices"
	"strconv"
)

// Message is the JSON shape returned to the frontend.
type Message struct {
	Seq        int64       `json:"seq"`
	SentAt     string      `json:"sentAt"`
	Sender     *string     `json:"sender"`
	Type       string      `json:"type"`
	Body       *string     `json:"body"`
	Attachment *Attachment `json:"attachment"`
	IsEdited   bool        `json:"isEdited"`
	IsOmitted  bool        `json:"isOmitted"`
	IsViewOnce bool        `json:"isViewOnce"`
	Latitude   *float64    `json:"latitude"`
	Longitude  *float64    `json:"longitude"`
	Event      *string     `json:"event"`
	Actor      *string     `json:"actor"`
}

// Attachment describes a message's media file.
type Attachment struct {
	ID       int64   `json:"id"`
	Filename string  `json:"filename"`
	Kind     string  `json:"kind"`
	MimeType *string `json:"mimeType"`
	Size     *int64  `json:"size"`
	// Available is true when the file was linked to a path on disk.
	Available bool `json:"available"`
	// From link-media's probe; nil when unknown.
	Width    *int     `json:"width"`
	Height   *int     `json:"height"`
	Duration *float64 `json:"duration"` // seconds
}

// MessagePage is a window of messages plus cursors to continue in either direction.
type MessagePage struct {
	Messages []Message `json:"messages"`
	HasOlder bool      `json:"hasOlder"`
	HasNewer bool      `json:"hasNewer"`
}

const (
	defaultLimit = 100
	maxLimit     = 500
)

// handleMessages pages through the chat by seq:
//
//	GET /api/messages                 → newest page
//	GET /api/messages?before=SEQ      → older than SEQ
//	GET /api/messages?after=SEQ       → newer than SEQ
//	GET /api/messages?around=SEQ      → window centred on SEQ (inclusive)
//
// Messages are always returned in ascending seq order.
func (s *Server) handleMessages(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()

	limit := defaultLimit
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			writeError(w, http.StatusBadRequest, errors.New("invalid limit"))
			return
		}
		limit = min(n, maxLimit)
	}

	before, errB := optInt(q.Get("before"))
	after, errA := optInt(q.Get("after"))
	around, errR := optInt(q.Get("around"))
	set := 0
	for _, p := range []*int64{before, after, around} {
		if p != nil {
			set++
		}
	}
	if errB != nil || errA != nil || errR != nil || set > 1 {
		writeError(w, http.StatusBadRequest, errors.New("use one of before, after or around, as an integer seq"))
		return
	}

	var (
		page MessagePage
		err  error
	)
	switch {
	case before != nil:
		page.Messages, page.HasOlder, err = s.older(r.Context(), *before, limit)
		page.HasNewer = true
	case after != nil:
		page.Messages, page.HasNewer, err = s.newer(r.Context(), *after, limit)
		page.HasOlder = true
	case around != nil:
		// Up to half the window before the target, the target and the rest after.
		var older, newer []Message
		older, page.HasOlder, err = s.older(r.Context(), *around, limit/2)
		if err == nil {
			newer, page.HasNewer, err = s.newer(r.Context(), *around-1, limit-len(older))
		}
		page.Messages = append(older, newer...)
	default:
		page.Messages, page.HasOlder, err = s.older(r.Context(), math.MaxInt64, limit)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, page)
}

const selectMessages = `
	SELECT m.seq, m.sent_at, m.sender, m.type, m.body,
	       m.is_edited, m.is_omitted, m.is_view_once,
	       m.latitude, m.longitude, m.event, m.actor,
	       a.id, a.filename, a.kind, a.mime_type, a.size_bytes, a.rel_path IS NOT NULL,
	       json_extract(a.meta, '$.w'), json_extract(a.meta, '$.h'), json_extract(a.meta, '$.dur')
	FROM messages m
	LEFT JOIN attachments a ON a.id = m.attachment_id`

// older returns up to limit messages with seq < before, ascending, and
// whether even older ones exist.
func (s *Server) older(ctx context.Context, before int64, limit int) ([]Message, bool, error) {
	msgs, more, err := s.queryMessages(ctx, selectMessages+` WHERE m.seq < ? ORDER BY m.seq DESC LIMIT ?`, before, limit)
	slices.Reverse(msgs)
	return msgs, more, err
}

// newer returns up to limit messages with seq > after, ascending, and whether
// even newer ones exist.
func (s *Server) newer(ctx context.Context, after int64, limit int) ([]Message, bool, error) {
	return s.queryMessages(ctx, selectMessages+` WHERE m.seq > ? ORDER BY m.seq ASC LIMIT ?`, after, limit)
}

// queryMessages runs query with limit+1 rows to learn whether more exist.
func (s *Server) queryMessages(ctx context.Context, query string, cursor int64, limit int) ([]Message, bool, error) {
	if limit <= 0 {
		return []Message{}, false, nil
	}
	rows, err := s.db.QueryContext(ctx, query, cursor, limit+1)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()

	msgs := make([]Message, 0, limit+1)
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, false, err
		}
		msgs = append(msgs, m)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	if len(msgs) > limit {
		return msgs[:limit], true, nil
	}
	return msgs, false, nil
}

func scanMessage(rows *sql.Rows) (Message, error) {
	var (
		m         Message
		aID       sql.NullInt64
		aName     sql.NullString
		aKind     sql.NullString
		aMime     *string
		aSize     *int64
		available sql.NullBool
		w, h      *int
		dur       *float64
	)
	err := rows.Scan(
		&m.Seq, &m.SentAt, &m.Sender, &m.Type, &m.Body,
		&m.IsEdited, &m.IsOmitted, &m.IsViewOnce,
		&m.Latitude, &m.Longitude, &m.Event, &m.Actor,
		&aID, &aName, &aKind, &aMime, &aSize, &available,
		&w, &h, &dur,
	)
	if err != nil {
		return m, err
	}
	if aID.Valid {
		m.Attachment = &Attachment{
			ID:        aID.Int64,
			Filename:  aName.String,
			Kind:      aKind.String,
			MimeType:  aMime,
			Size:      aSize,
			Available: available.Bool,
			Width:     w,
			Height:    h,
			Duration:  dur,
		}
	}
	return m, nil
}

func optInt(s string) (*int64, error) {
	if s == "" {
		return nil, nil
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return nil, err
	}
	return &n, nil
}
