package server

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Stats summarises the whole chat. Calendar fields (days, months, hours) are
// bucketed in the timezone given by OffsetMinutes; Indonesian zones have no DST,
// so a fixed offset is exact for them.
type Stats struct {
	OffsetMinutes int    `json:"offsetMinutes"`
	Total         int    `json:"total"`
	FirstDay      string `json:"firstDay"`
	LastDay       string `json:"lastDay"`
	// Days is the calendar span; ActiveDays the days with at least one message.
	Days          int        `json:"days"`
	ActiveDays    int        `json:"activeDays"`
	LongestStreak DayRange   `json:"longestStreak"`
	LongestGap    DayRange   `json:"longestGap"`
	BusiestDay    DayCount   `json:"busiestDay"`
	People        []Person   `json:"people"`
	Months        []Month    `json:"months"`
	Heatmap       [7][24]int `json:"heatmap"` // [weekday Monday=0][hour]
	Types         []Count    `json:"types"`
	TopEmoji      []Count    `json:"topEmoji"`
	// Daily maps "YYYY-MM-DD" to that day's message count (active days only).
	Daily map[string]int `json:"daily"`
}

// DayRange is a run of days, both ends inclusive ("YYYY-MM-DD").
type DayRange struct {
	Days int    `json:"days"`
	From string `json:"from"`
	To   string `json:"to"`
}

type DayCount struct {
	Day   string `json:"day"`
	Count int    `json:"count"`
}

type Count struct {
	Key   string `json:"key"`
	Count int    `json:"count"`
}

// Person holds per-sender totals.
type Person struct {
	Name     string `json:"name"`
	Messages int    `json:"messages"`
	Words    int    `json:"words"`
	Stickers int    `json:"stickers"`
	Voice    int    `json:"voice"`
	Media    int    `json:"media"` // photos, videos and video notes
	Deleted  int    `json:"deleted"`
	// Starts counts first messages after at least startSilence of quiet.
	Starts int `json:"starts"`
	// ReplyMedianSec is the median time to answer the other person, counting
	// only replies within replyWindow. nil without any reply.
	ReplyMedianSec *int `json:"replyMedianSec"`
	// ReplyFastPct is the share of those replies sent within fastReply (0–100).
	ReplyFastPct *int `json:"replyFastPct"`
}

type Month struct {
	Month  string         `json:"month"` // "YYYY-MM"
	Counts map[string]int `json:"counts"`
	Total  int            `json:"total"`
}

const (
	startSilence = 6 * time.Hour
	replyWindow  = 12 * time.Hour
	fastReply    = 5 * time.Minute
	topEmojiN    = 12
)

// statsCache holds computed stats per offset; the database is read-only.
type statsCache struct {
	mu sync.Mutex
	m  map[int]*Stats
}

// handleStats returns chat statistics:
//
//	GET /api/stats?offset=480   (minutes east of UTC; default 0)
func (s *Server) handleStats(w http.ResponseWriter, r *http.Request) {
	offset := 0
	if v := r.URL.Query().Get("offset"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < -12*60 || n > 14*60 {
			writeError(w, http.StatusBadRequest, errors.New("offset must be minutes between -720 and 840"))
			return
		}
		offset = n
	}

	s.stats.mu.Lock()
	defer s.stats.mu.Unlock()
	if st, ok := s.stats.m[offset]; ok {
		writeJSON(w, http.StatusOK, st)
		return
	}
	st, err := s.computeStats(r.Context(), offset)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if s.stats.m == nil {
		s.stats.m = map[int]*Stats{}
	}
	s.stats.m[offset] = st
	writeJSON(w, http.StatusOK, st)
}

type personAcc struct {
	Person
	replies []time.Duration
}

func (s *Server) computeStats(ctx context.Context, offset int) (*Stats, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT sent_at, sender, type, body FROM messages ORDER BY seq`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	shift := time.Duration(offset) * time.Minute
	st := &Stats{OffsetMinutes: offset}
	people := map[string]*personAcc{}
	perDay := map[string]int{}
	st.Daily = perDay
	months := map[string]*Month{}
	types := map[string]int{}
	emoji := map[string]int{}

	var (
		prevAt     time.Time
		prevSender string
	)
	for rows.Next() {
		var (
			sentAt, typ  string
			sender, body *string
		)
		if err := rows.Scan(&sentAt, &sender, &typ, &body); err != nil {
			return nil, err
		}
		t, err := time.Parse(time.RFC3339, sentAt)
		if err != nil {
			return nil, err
		}
		local := t.Add(shift).UTC() // wall clock in the requested zone
		day := local.Format("2006-01-02")

		st.Total++
		perDay[day]++
		if st.FirstDay == "" {
			st.FirstDay = day
		}
		st.LastDay = day
		st.Heatmap[(int(local.Weekday())+6)%7][local.Hour()]++
		if typ != "system" {
			types[typ]++
		}

		mk := local.Format("2006-01")
		mo := months[mk]
		if mo == nil {
			mo = &Month{Month: mk, Counts: map[string]int{}}
			months[mk] = mo
		}
		mo.Total++

		if sender == nil {
			continue
		}
		name := *sender
		mo.Counts[name]++
		p := people[name]
		if p == nil {
			p = &personAcc{Person: Person{Name: name}}
			people[name] = p
		}
		p.Messages++
		switch typ {
		case "sticker":
			p.Stickers++
		case "voice":
			p.Voice++
		case "image", "video", "video_note":
			p.Media++
		case "deleted":
			p.Deleted++
		}
		if body != nil && typ != "location" {
			p.Words += len(strings.Fields(*body))
			countEmoji(*body, emoji)
		}

		gap := t.Sub(prevAt)
		if prevAt.IsZero() || gap >= startSilence {
			p.Starts++
		}
		if prevSender != "" && prevSender != name && gap < replyWindow {
			p.replies = append(p.replies, gap)
		}
		prevAt, prevSender = t, name
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if st.Total == 0 {
		st.People, st.Months, st.Types, st.TopEmoji = []Person{}, []Month{}, []Count{}, []Count{}
		return st, nil
	}

	// Walk every calendar day for streaks, gaps and the busiest day.
	first, _ := time.Parse("2006-01-02", st.FirstDay)
	last, _ := time.Parse("2006-01-02", st.LastDay)
	var run, quiet DayRange
	for d := first; !d.After(last); d = d.AddDate(0, 0, 1) {
		key := d.Format("2006-01-02")
		st.Days++
		n := perDay[key]
		if n == 0 {
			quiet = extend(quiet, key)
			run = DayRange{}
			if quiet.Days > st.LongestGap.Days {
				st.LongestGap = quiet
			}
			continue
		}
		st.ActiveDays++
		run = extend(run, key)
		quiet = DayRange{}
		if run.Days > st.LongestStreak.Days {
			st.LongestStreak = run
		}
		if n > st.BusiestDay.Count {
			st.BusiestDay = DayCount{Day: key, Count: n}
		}
	}

	for _, p := range people {
		if len(p.replies) > 0 {
			slices.Sort(p.replies)
			sec := int(p.replies[len(p.replies)/2].Seconds())
			p.ReplyMedianSec = &sec
			fast, _ := slices.BinarySearch(p.replies, fastReply+time.Nanosecond)
			pct := fast * 100 / len(p.replies)
			p.ReplyFastPct = &pct
		}
		st.People = append(st.People, p.Person)
	}
	slices.SortFunc(st.People, func(a, b Person) int { return b.Messages - a.Messages })

	// Every month in range, including silent ones, so the chart has no holes.
	for m := first.AddDate(0, 0, 1-first.Day()); !m.After(last); m = m.AddDate(0, 1, 0) {
		key := m.Format("2006-01")
		if mo := months[key]; mo != nil {
			st.Months = append(st.Months, *mo)
		} else {
			st.Months = append(st.Months, Month{Month: key, Counts: map[string]int{}})
		}
	}

	st.Types = sortedCounts(types, 0)
	st.TopEmoji = sortedCounts(emoji, topEmojiN)
	return st, nil
}

func extend(r DayRange, day string) DayRange {
	if r.Days == 0 {
		r.From = day
	}
	r.Days++
	r.To = day
	return r
}

func sortedCounts(m map[string]int, limit int) []Count {
	out := make([]Count, 0, len(m))
	for k, n := range m {
		out = append(out, Count{Key: k, Count: n})
	}
	slices.SortFunc(out, func(a, b Count) int {
		if a.Count != b.Count {
			return b.Count - a.Count
		}
		return strings.Compare(a.Key, b.Key)
	})
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out
}

// countEmoji tallies emoji code points. Sequences joined with ZWJ count per
// part and skin tones are dropped, which is close enough for a top list.
func countEmoji(s string, into map[string]int) {
	for _, r := range s {
		if isEmoji(r) {
			into[string(r)]++
		}
	}
}

func isEmoji(r rune) bool {
	switch {
	case r >= 0x1F3FB && r <= 0x1F3FF: // skin tone modifiers
		return false
	case r >= 0x1F300 && r <= 0x1F6FF, // symbols & pictographs, emoticons, transport
		r >= 0x1F900 && r <= 0x1F9FF, // supplemental symbols & pictographs
		r >= 0x1FA70 && r <= 0x1FAFF, // symbols & pictographs extended-A
		r >= 0x2600 && r <= 0x27BF:   // misc symbols, dingbats (☺ ❤ ✨ …)
		return true
	}
	return false
}
