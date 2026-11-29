package server

import (
	"context"
	"errors"
	"math/rand/v2"
	"net/http"
	"strconv"
	"time"
)

// Memory summarises one calendar day of the chat.
type Memory struct {
	Day      string         `json:"day"` // "YYYY-MM-DD" in the requested offset
	YearsAgo int            `json:"yearsAgo,omitempty"`
	Count    int            `json:"count"`
	Counts   map[string]int `json:"counts"` // per sender
	FirstSeq int64          `json:"firstSeq"`
	// Highlights are a few text messages spread across the day.
	Highlights []Message `json:"highlights"`
	// Media are photos and videos from that day, spread out when there are many.
	Media []Message `json:"media"`
}

const (
	highlightN    = 6
	memoryMediaN  = 12
	randomSkipDay = 7 // random memories skip the most recent week
)

// offsetParam reads ?offset= (minutes east of UTC), as for /api/stats.
func offsetParam(r *http.Request) (time.Duration, error) {
	v := r.URL.Query().Get("offset")
	if v == "" {
		return 0, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < -12*60 || n > 14*60 {
		return 0, errors.New("offset must be minutes between -720 and 840")
	}
	return time.Duration(n) * time.Minute, nil
}

// handleMemories lists this calendar date in every earlier year with messages:
//
//	GET /api/memories?date=2026-11-29&offset=480
func (s *Server) handleMemories(w http.ResponseWriter, r *http.Request) {
	offset, err := offsetParam(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	date, err := time.Parse(time.DateOnly, r.URL.Query().Get("date"))
	if err != nil {
		writeError(w, http.StatusBadRequest, errors.New("date must be YYYY-MM-DD"))
		return
	}

	var first string
	if err := s.db.QueryRowContext(r.Context(), `SELECT min(sent_at) FROM messages`).Scan(&first); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"memories": []Memory{}})
		return
	}
	firstAt, _ := time.Parse(time.RFC3339, first)
	firstYear := firstAt.Add(offset).Year()

	out := []Memory{}
	for y := date.Year() - 1; y >= firstYear; y-- {
		day := time.Date(y, date.Month(), date.Day(), 0, 0, 0, 0, time.UTC)
		if day.Month() != date.Month() {
			continue // 29 February in a non-leap year
		}
		m, err := s.memoryFor(r.Context(), day, offset)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err)
			return
		}
		if m.Count > 0 {
			m.YearsAgo = date.Year() - y
			out = append(out, *m)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"memories": out})
}

// handleMemoryDay summarises one day, or a random one:
//
//	GET /api/memories/day?day=2025-03-09&offset=480
//	GET /api/memories/day?random=1&offset=480
func (s *Server) handleMemoryDay(w http.ResponseWriter, r *http.Request) {
	offset, err := offsetParam(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}

	var day time.Time
	if r.URL.Query().Get("random") != "" {
		day, err = s.randomDay(r.Context(), offset)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err)
			return
		}
	} else if day, err = time.Parse(time.DateOnly, r.URL.Query().Get("day")); err != nil {
		writeError(w, http.StatusBadRequest, errors.New("day must be YYYY-MM-DD, or pass random=1"))
		return
	}

	m, err := s.memoryFor(r.Context(), day, offset)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, m)
}

// randomDay picks a day with messages, skipping the most recent week.
func (s *Server) randomDay(ctx context.Context, offset time.Duration) (time.Time, error) {
	mod := strconv.Itoa(int(offset.Minutes())) + " minutes"
	rows, err := s.db.QueryContext(ctx, `
		SELECT DISTINCT date(sent_at, ?) FROM messages ORDER BY 1`, mod)
	if err != nil {
		return time.Time{}, err
	}
	defer rows.Close()
	var days []string
	for rows.Next() {
		var d string
		if err := rows.Scan(&d); err != nil {
			return time.Time{}, err
		}
		days = append(days, d)
	}
	if err := rows.Err(); err != nil {
		return time.Time{}, err
	}
	if len(days) == 0 {
		return time.Time{}, errors.New("no messages")
	}
	if len(days) > randomSkipDay*2 {
		days = days[:len(days)-randomSkipDay]
	}
	return time.Parse(time.DateOnly, days[rand.IntN(len(days))])
}

// memoryFor gathers the local calendar day (UTC midnight of day, shifted by
// offset) into a Memory.
func (s *Server) memoryFor(ctx context.Context, day time.Time, offset time.Duration) (*Memory, error) {
	from := day.Add(-offset).UTC().Format(time.RFC3339)
	to := day.AddDate(0, 0, 1).Add(-offset).UTC().Format(time.RFC3339)
	m := &Memory{Day: day.Format(time.DateOnly), Counts: map[string]int{}, Highlights: []Message{}, Media: []Message{}}

	rows, err := s.db.QueryContext(ctx, `
		SELECT sender, count(*), min(seq) FROM messages
		WHERE sent_at >= ? AND sent_at < ?
		GROUP BY sender`, from, to)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var (
			sender *string
			n      int
			seq    int64
		)
		if err := rows.Scan(&sender, &n, &seq); err != nil {
			rows.Close()
			return nil, err
		}
		m.Count += n
		if sender != nil {
			m.Counts[*sender] = n
		}
		if m.FirstSeq == 0 || seq < m.FirstSeq {
			m.FirstSeq = seq
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil || m.Count == 0 {
		return m, err
	}

	// Short-to-medium texts read best out of context.
	texts, err := s.messagesIn(ctx, `m.type = 'text' AND length(m.body) BETWEEN 12 AND 220`, from, to)
	if err != nil {
		return nil, err
	}
	m.Highlights = spread(texts, highlightN)

	media, err := s.messagesIn(ctx, `m.type IN ('image', 'video') AND a.rel_path IS NOT NULL AND m.is_view_once = 0`, from, to)
	if err != nil {
		return nil, err
	}
	m.Media = spread(media, memoryMediaN)
	return m, nil
}

func (s *Server) messagesIn(ctx context.Context, cond, from, to string) ([]Message, error) {
	rows, err := s.db.QueryContext(ctx, selectMessages+`
		WHERE `+cond+` AND m.sent_at >= ? AND m.sent_at < ?
		ORDER BY m.seq`, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Message
	for rows.Next() {
		msg, err := scanMessage(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, msg)
	}
	return out, rows.Err()
}

// spread picks up to n items evenly across xs, keeping their order.
func spread[T any](xs []T, n int) []T {
	if len(xs) <= n {
		if xs == nil {
			return []T{}
		}
		return xs
	}
	out := make([]T, n)
	for i := range n {
		out[i] = xs[i*len(xs)/n]
	}
	return out
}
