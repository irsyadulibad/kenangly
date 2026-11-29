package server

import (
	"errors"
	"math"
	"net/http"
	"strconv"
)

// galleryKinds maps a gallery tab to the message types it lists. The type
// lists are constants, so they are safe to splice into SQL.
var galleryKinds = map[string]string{
	"visual":   `'image', 'video'`,
	"voice":    `'voice', 'audio'`,
	"document": `'document', 'contact'`,
}

// GalleryPage is a page of messages carrying media, newest first.
type GalleryPage struct {
	Messages []Message `json:"messages"`
	Total    int       `json:"total"`
	// NextBefore continues with older items; nil when there are none.
	NextBefore *int64 `json:"nextBefore"`
}

const galleryLimit = 60

// handleGallery lists media messages of one kind:
//
//	GET /api/gallery?kind=visual|voice|document[&before=SEQ][&limit=N]
func (s *Server) handleGallery(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	types, ok := galleryKinds[q.Get("kind")]
	if !ok {
		writeError(w, http.StatusBadRequest, errors.New("kind must be visual, voice or document"))
		return
	}
	limit := galleryLimit
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			writeError(w, http.StatusBadRequest, errors.New("invalid limit"))
			return
		}
		limit = min(n, maxLimit)
	}
	before, err := optInt(q.Get("before"))
	if err != nil {
		writeError(w, http.StatusBadRequest, errors.New("invalid before"))
		return
	}
	cursor := int64(math.MaxInt64)
	if before != nil {
		cursor = *before
	}

	ctx := r.Context()
	var page GalleryPage
	if err := s.db.QueryRowContext(ctx, `SELECT count(*) FROM messages WHERE type IN (`+types+`)`).Scan(&page.Total); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	var more bool
	page.Messages, more, err = s.queryMessages(ctx,
		selectMessages+` WHERE m.type IN (`+types+`) AND m.seq < ? ORDER BY m.seq DESC LIMIT ?`, cursor, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if more {
		next := page.Messages[len(page.Messages)-1].Seq
		page.NextBefore = &next
	}
	writeJSON(w, http.StatusOK, page)
}

// StickerUse is one distinct sticker file and how often it was sent.
type StickerUse struct {
	Attachment Attachment `json:"attachment"`
	Count      int        `json:"count"`
	// LastSeq is the most recent message that sent it.
	LastSeq int64 `json:"lastSeq"`
	// Sender sent it most recently.
	Sender *string `json:"sender"`
}

// handleStickers lists every distinct sticker, most used first:
//
//	GET /api/stickers
func (s *Server) handleStickers(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), `
		WITH uses AS (
			SELECT attachment_id, count(*) AS n, max(seq) AS last_seq
			FROM messages
			WHERE type = 'sticker' AND attachment_id IS NOT NULL
			GROUP BY attachment_id
		)
		SELECT a.id, a.filename, a.kind, a.mime_type, a.size_bytes, a.rel_path IS NOT NULL,
		       u.n, u.last_seq, m.sender
		FROM uses u
		JOIN attachments a ON a.id = u.attachment_id
		JOIN messages m ON m.seq = u.last_seq
		ORDER BY u.n DESC, u.last_seq DESC`)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	defer rows.Close()

	out := []StickerUse{}
	for rows.Next() {
		var u StickerUse
		a := &u.Attachment
		if err := rows.Scan(&a.ID, &a.Filename, &a.Kind, &a.MimeType, &a.Size, &a.Available,
			&u.Count, &u.LastSeq, &u.Sender); err != nil {
			writeError(w, http.StatusInternalServerError, err)
			return
		}
		out = append(out, u)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"stickers": out})
}
