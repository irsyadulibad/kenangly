package server

import (
	"database/sql"
	"errors"
	"net/http"
	"time"
)

// SeekResult points at the first message on or after the requested instant.
type SeekResult struct {
	Seq    int64  `json:"seq"`
	SentAt string `json:"sentAt"`
}

// handleSeek finds where a point in time falls in the chat:
//
//	GET /api/seek?at=2025-03-01T00:00:00+08:00
//
// It returns the first message at or after at, or the last message when at is
// past the end. The client computes at, e.g. midnight in the viewer's timezone.
func (s *Server) handleSeek(w http.ResponseWriter, r *http.Request) {
	at, err := time.Parse(time.RFC3339, r.URL.Query().Get("at"))
	if err != nil {
		writeError(w, http.StatusBadRequest, errors.New("at must be an RFC 3339 timestamp"))
		return
	}

	// sent_at is stored as UTC RFC 3339, so string order is time order.
	var res SeekResult
	err = s.db.QueryRowContext(r.Context(), `
		SELECT seq, sent_at FROM messages
		WHERE sent_at >= ?
		ORDER BY sent_at, seq
		LIMIT 1`, at.UTC().Format(time.RFC3339)).Scan(&res.Seq, &res.SentAt)
	if errors.Is(err, sql.ErrNoRows) {
		err = s.db.QueryRowContext(r.Context(), `
			SELECT seq, sent_at FROM messages ORDER BY seq DESC LIMIT 1`).Scan(&res.Seq, &res.SentAt)
	}
	if errors.Is(err, sql.ErrNoRows) {
		writeError(w, http.StatusNotFound, errors.New("no messages"))
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
