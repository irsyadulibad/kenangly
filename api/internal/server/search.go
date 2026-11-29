package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
)

// SearchHit is one matching message with a highlighted excerpt.
type SearchHit struct {
	Seq    int64   `json:"seq"`
	SentAt string  `json:"sentAt"`
	Sender *string `json:"sender"`
	Type   string  `json:"type"`
	// Snippet marks matches with \x02 … \x03 so the client can highlight them
	// without trusting any markup in the message itself.
	Snippet string `json:"snippet"`
}

// SearchPage is a page of hits, newest first.
type SearchPage struct {
	Hits  []SearchHit `json:"hits"`
	Total int         `json:"total"`
	// NextBefore continues the search with older hits; nil when there are none.
	NextBefore *int64 `json:"nextBefore"`
}

const searchLimit = 50

// handleSearch runs a full-text search over message text and captions:
//
//	GET /api/search?q=TEXT[&sender=NAME][&before=SEQ][&limit=N]
//
// Every word must match; the last one also matches as a prefix, so results
// show up while typing.
func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	match := ftsQuery(q.Get("q"))
	if match == "" {
		writeError(w, http.StatusBadRequest, errors.New("q is required"))
		return
	}

	limit := searchLimit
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

	where := "messages_fts MATCH ?"
	args := []any{match}
	if sender := q.Get("sender"); sender != "" {
		where += " AND m.sender = ?"
		args = append(args, sender)
	}

	ctx := r.Context()
	var page SearchPage
	err = s.db.QueryRowContext(ctx, `
		SELECT count(*) FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid
		WHERE `+where, args...).Scan(&page.Total)
	if err != nil {
		writeSearchError(w, err)
		return
	}

	if before != nil {
		where += " AND m.seq < ?"
		args = append(args, *before)
	}
	args = append(args, limit+1)
	rows, err := s.db.QueryContext(ctx, `
		SELECT m.seq, m.sent_at, m.sender, m.type,
		       snippet(messages_fts, 0, char(2), char(3), '…', 16)
		FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid
		WHERE `+where+`
		ORDER BY m.seq DESC
		LIMIT ?`, args...)
	if err != nil {
		writeSearchError(w, err)
		return
	}
	defer rows.Close()

	page.Hits = make([]SearchHit, 0, limit+1)
	for rows.Next() {
		var h SearchHit
		if err := rows.Scan(&h.Seq, &h.SentAt, &h.Sender, &h.Type, &h.Snippet); err != nil {
			writeError(w, http.StatusInternalServerError, err)
			return
		}
		page.Hits = append(page.Hits, h)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if len(page.Hits) > limit {
		page.Hits = page.Hits[:limit]
		next := page.Hits[limit-1].Seq
		page.NextBefore = &next
	}
	writeJSON(w, http.StatusOK, page)
}

// ftsQuery turns free text into a safe FTS5 query: every word becomes a quoted
// phrase (so operators and punctuation are literal) and the last one a prefix.
func ftsQuery(text string) string {
	words := strings.Fields(text)
	for i, w := range words {
		words[i] = `"` + strings.ReplaceAll(w, `"`, `""`) + `"`
	}
	if len(words) == 0 {
		return ""
	}
	words[len(words)-1] += "*"
	return strings.Join(words, " ")
}

func writeSearchError(w http.ResponseWriter, err error) {
	if strings.Contains(err.Error(), "no such table: messages_fts") {
		writeError(w, http.StatusServiceUnavailable, errors.New("search index missing: re-run chat-import import"))
		return
	}
	writeError(w, http.StatusInternalServerError, err)
}
