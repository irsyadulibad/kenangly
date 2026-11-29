package server

import (
	"database/sql"
	"errors"
	"net/http"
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
	if errB != nil || errA != nil || (before != nil && after != nil) {
		writeError(w, http.StatusBadRequest, errors.New("use either before or after, as an integer seq"))
		return
	}

	// Fetch one extra row to know whether more exist in the paging direction.
	var (
		where = "1"
		order = "DESC"
		args  []any
	)
	switch {
	case before != nil:
		where, args = "m.seq < ?", []any{*before}
	case after != nil:
		where, order, args = "m.seq > ?", "ASC", []any{*after}
	}
	args = append(args, limit+1)

	rows, err := s.db.QueryContext(r.Context(), `
		SELECT m.seq, m.sent_at, m.sender, m.type, m.body,
		       m.is_edited, m.is_omitted, m.is_view_once,
		       m.latitude, m.longitude, m.event, m.actor,
		       a.id, a.filename, a.kind, a.mime_type, a.size_bytes, a.rel_path IS NOT NULL
		FROM messages m
		LEFT JOIN attachments a ON a.id = m.attachment_id
		WHERE `+where+`
		ORDER BY m.seq `+order+`
		LIMIT ?`, args...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	defer rows.Close()

	msgs := make([]Message, 0, limit+1)
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err)
			return
		}
		msgs = append(msgs, m)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	more := len(msgs) > limit
	if more {
		msgs = msgs[:limit]
	}

	page := MessagePage{}
	if order == "DESC" {
		for i, j := 0, len(msgs)-1; i < j; i, j = i+1, j-1 {
			msgs[i], msgs[j] = msgs[j], msgs[i]
		}
		page.HasOlder = more
		page.HasNewer = before != nil
	} else {
		page.HasNewer = more
		page.HasOlder = true
	}
	page.Messages = msgs

	writeJSON(w, http.StatusOK, page)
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
	)
	err := rows.Scan(
		&m.Seq, &m.SentAt, &m.Sender, &m.Type, &m.Body,
		&m.IsEdited, &m.IsOmitted, &m.IsViewOnce,
		&m.Latitude, &m.Longitude, &m.Event, &m.Actor,
		&aID, &aName, &aKind, &aMime, &aSize, &available,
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
