package server

import (
	"context"
	"net/http"
	"regexp"
	"slices"
	"sync"
	"time"
	"unicode/utf8"
)

// Milestones: moments in the chat found automatically, from the first
// message to "100.000th message" and the first "love you".

// Milestone is one moment, pointing at the message where it happened.
type Milestone struct {
	// Kind: first_message, first_reply, first_photo, first_voice, first_video,
	// first_sticker, first_sayang, first_kangen, first_love, count,
	// longest_message, busiest_day, longest_streak, comeback, anniversary.
	Kind string `json:"kind"`
	// Value depends on Kind: the message number (count), messages that day
	// (busiest_day), days (longest_streak, comeback), years (anniversary),
	// characters (longest_message).
	Value   int     `json:"value,omitempty"`
	Message Message `json:"message"`
}

type MilestonesResult struct {
	OffsetMinutes int    `json:"offsetMinutes"`
	FirstDay      string `json:"firstDay"`
	LastDay       string `json:"lastDay"`
	Total         int    `json:"total"` // every message, as on the stats page
	// NeverMissed: a message on every day from the first to the last. The
	// streak then spans the whole chat and isn't listed as a moment.
	NeverMissed bool        `json:"neverMissed"`
	Milestones  []Milestone `json:"milestones"`
}

const milestoneBodyMax = 400 // characters kept of a message's text

// countMarks are the "Nth message" milestones; past the list, every 50.000.
var countMarks = []int{1_000, 5_000, 10_000, 25_000, 50_000}

const countStep = 50_000

var (
	sayangWords = map[string]bool{"sayang": true, "ayang": true, "ayank": true, "sayank": true, "yank": true}
	loveRe      = regexp.MustCompile(`(?i)\b(?:i\s*)?(?:love|luv|lov)\s*(?:you|yu|u)\b|\blop+\s*yu+\b|\blopyu+\b|\bily(?:sm)?\b`)
)

type milestonesCache struct {
	mu sync.Mutex
	m  map[int]*MilestonesResult
}

// handleMilestones lists the chat's notable moments, oldest first.
//
//	GET /api/milestones?offset=420   (minutes east of UTC, for days)
func (s *Server) handleMilestones(w http.ResponseWriter, r *http.Request) {
	shift, err := offsetParam(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	key := int(shift.Minutes())

	s.milestones.mu.Lock()
	defer s.milestones.mu.Unlock()
	if res, ok := s.milestones.m[key]; ok {
		writeJSON(w, http.StatusOK, res)
		return
	}
	res, err := s.computeMilestones(r.Context(), shift)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if s.milestones.m == nil {
		s.milestones.m = map[int]*MilestonesResult{}
	}
	s.milestones.m[key] = res
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) computeMilestones(ctx context.Context, shift time.Duration) (*MilestonesResult, error) {
	rows, err := s.db.QueryContext(ctx, selectMessages+` ORDER BY m.seq`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	res := &MilestonesResult{OffsetMinutes: int(shift.Minutes()), Milestones: []Milestone{}}
	add := func(kind string, value int, m Message) {
		res.Milestones = append(res.Milestones, Milestone{Kind: kind, Value: value, Message: trimBody(m)})
	}
	firsts := map[string]bool{}
	once := func(kind string, m Message) {
		if !firsts[kind] {
			firsts[kind] = true
			add(kind, 0, m)
		}
	}

	var (
		n           int // messages so far, system lines excluded
		firstSender string
		nextMark    = 0
		longest     Message
		longestLen  int
		days        []string // active days in order
		firstOfDay  = map[string]Message{}
		perDay      = map[string]int{}
	)
	markAt := func(i int) int { // i-th "Nth message" threshold
		if i < len(countMarks) {
			return countMarks[i]
		}
		return countStep * (i - len(countMarks) + 2)
	}

	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, err
		}
		t, err := time.Parse(time.RFC3339, m.SentAt)
		if err != nil {
			return nil, err
		}
		res.Total++
		if m.Type == "system" {
			continue
		}
		n++
		day := t.Add(shift).UTC().Format(time.DateOnly)
		if perDay[day] == 0 {
			days = append(days, day)
			firstOfDay[day] = m
		}
		perDay[day]++

		if n == 1 {
			add("first_message", 0, m)
			if m.Sender != nil {
				firstSender = *m.Sender
			}
		} else if m.Sender != nil && *m.Sender != firstSender {
			once("first_reply", m)
		}
		if n == markAt(nextMark) {
			add("count", n, m)
			nextMark++
		}

		switch m.Type {
		case "image":
			once("first_photo", m)
		case "voice":
			once("first_voice", m)
		case "video":
			once("first_video", m)
		case "sticker":
			once("first_sticker", m)
		}

		if m.Body == nil || m.Type == "location" || m.Type == "deleted" {
			continue
		}
		body := *m.Body
		if !firsts["first_sayang"] || !firsts["first_kangen"] {
			eachWord(body, func(w string) {
				switch key := canonicalWord(w); {
				case sayangWords[key]:
					once("first_sayang", m)
				case key == "kangen":
					once("first_kangen", m)
				}
			})
		}
		if !firsts["first_love"] && loveRe.MatchString(body) {
			once("first_love", m)
		}
		if m.Type == "text" {
			if n := utf8.RuneCountInString(body); n > longestLen {
				longest, longestLen = m, n
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if n == 0 {
		return res, nil
	}
	res.FirstDay, res.LastDay = days[0], days[len(days)-1]
	if longestLen > 0 {
		add("longest_message", longestLen, longest)
	}

	// Busiest day, longest run of chatting days, and the longest silence
	// (shown as the first message after it).
	var busiest string
	streakStart, streakLen, runStart, runLen := "", 0, "", 0
	comebackDay, comebackGap := "", 0
	for i, d := range days {
		if busiest == "" || perDay[d] > perDay[busiest] {
			busiest = d
		}
		gap := 0
		if i > 0 {
			gap = daysBetween(days[i-1], d)
		}
		if gap == 1 {
			runLen++
		} else {
			runStart, runLen = d, 1
		}
		if runLen > streakLen {
			streakStart, streakLen = runStart, runLen
		}
		if gap-1 > comebackGap {
			comebackDay, comebackGap = d, gap-1
		}
	}
	add("busiest_day", perDay[busiest], firstOfDay[busiest])
	res.NeverMissed = streakLen == len(days) && daysBetween(days[0], days[len(days)-1])+1 == len(days)
	if streakLen > 1 && !res.NeverMissed {
		add("longest_streak", streakLen, firstOfDay[streakStart])
	}
	if comebackGap >= 2 {
		add("comeback", comebackGap, firstOfDay[comebackDay])
	}

	// Each year since the first message: the first message on or after that date.
	first, _ := time.Parse(time.DateOnly, res.FirstDay)
	for y := 1; ; y++ {
		target := first.AddDate(y, 0, 0).Format(time.DateOnly)
		i, _ := slices.BinarySearch(days, target)
		if i == len(days) {
			break
		}
		add("anniversary", y, firstOfDay[days[i]])
	}

	slices.SortStableFunc(res.Milestones, func(a, b Milestone) int {
		if a.Message.Seq != b.Message.Seq {
			return int(a.Message.Seq - b.Message.Seq)
		}
		return 0
	})
	return res, nil
}

func daysBetween(a, b string) int {
	ta, _ := time.Parse(time.DateOnly, a)
	tb, _ := time.Parse(time.DateOnly, b)
	return int(tb.Sub(ta).Hours() / 24)
}

// trimBody shortens long text so the list stays light; "Lihat di chat" has it all.
func trimBody(m Message) Message {
	if m.Body != nil && utf8.RuneCountInString(*m.Body) > milestoneBodyMax {
		b := string([]rune(*m.Body)[:milestoneBodyMax]) + "…"
		m.Body = &b
	}
	return m
}
