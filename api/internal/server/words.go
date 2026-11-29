package server

import (
	"context"
	"errors"
	"math"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// Word statistics. Chat spelling is loose ("sayang", "sayangg", "sayanggg";
// "wkwk", "wkwkwk"), so every word is folded to a canonical key and shown in
// its most common spelling.

const (
	wordsTopN       = 40
	wordsPersonTopN = 30
	signatureN      = 12
	signatureMin    = 10 // uses before a word can be someone's signature
	trendMaxWords   = 5
	trendMaxLen     = 40
)

// WordCount is one word with its spelling as most often written.
type WordCount struct {
	Key   string `json:"key"`
	Word  string `json:"word"`
	Count int    `json:"count"`
	// BySender splits Count per person (overall list only).
	BySender map[string]int `json:"bySender,omitempty"`
}

// PersonWords is one person's vocabulary.
type PersonWords struct {
	Name     string      `json:"name"`
	Total    int         `json:"total"`    // words written
	Distinct int         `json:"distinct"` // different words
	Top      []WordCount `json:"top"`
	// Signature words: used far more by this person than by the others.
	Signature []WordCount `json:"signature"`
}

type WordsResult struct {
	Top    []WordCount   `json:"top"`
	People []PersonWords `json:"people"`
}

// TrendSeries is one word's monthly use.
type TrendSeries struct {
	Key       string           `json:"key"`
	Word      string           `json:"word"`
	Total     int              `json:"total"`
	Counts    []int            `json:"counts"` // per month, aligned with Months
	PerSender map[string][]int `json:"perSender"`
}

type TrendResult struct {
	Months []string      `json:"months"` // "YYYY-MM"
	Series []TrendSeries `json:"series"`
}

// wordIndex is built once from the whole chat; the database is read-only.
type wordIndex struct {
	senders []string
	// occ lists when, and by whom, each canonical word was written.
	occ map[string][]wordUse
	// forms counts the spellings seen per canonical word.
	forms       map[string]map[string]int
	first, last time.Time
	result      *WordsResult
}

type wordUse struct {
	at     int64 // unix seconds
	sender uint8
}

type wordsCache struct {
	mu  sync.Mutex
	idx *wordIndex
}

func (s *Server) wordIndex(ctx context.Context) (*wordIndex, error) {
	s.words.mu.Lock()
	defer s.words.mu.Unlock()
	if s.words.idx != nil {
		return s.words.idx, nil
	}
	idx, err := s.buildWordIndex(ctx)
	if err != nil {
		return nil, err
	}
	s.words.idx = idx
	return idx, nil
}

func (s *Server) buildWordIndex(ctx context.Context) (*wordIndex, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT sent_at, sender, body FROM messages
		WHERE sender IS NOT NULL AND body IS NOT NULL AND type NOT IN ('system', 'location', 'deleted', 'contact')
		ORDER BY seq`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	idx := &wordIndex{occ: map[string][]wordUse{}, forms: map[string]map[string]int{}}
	senderIdx := map[string]uint8{}
	for rows.Next() {
		var sentAt, sender, body string
		if err := rows.Scan(&sentAt, &sender, &body); err != nil {
			return nil, err
		}
		t, err := time.Parse(time.RFC3339, sentAt)
		if err != nil {
			return nil, err
		}
		si, ok := senderIdx[sender]
		if !ok {
			if len(idx.senders) == math.MaxUint8 {
				continue
			}
			si = uint8(len(idx.senders))
			senderIdx[sender] = si
			idx.senders = append(idx.senders, sender)
		}
		if idx.first.IsZero() {
			idx.first = t
		}
		idx.last = t
		use := wordUse{at: t.Unix(), sender: si}
		eachWord(body, func(form string) {
			key := canonicalWord(form)
			if key == "" {
				return
			}
			idx.occ[key] = append(idx.occ[key], use)
			f := idx.forms[key]
			if f == nil {
				f = map[string]int{}
				idx.forms[key] = f
			}
			f[form]++
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	idx.result = idx.summarise()
	return idx, nil
}

// eachWord calls fn with every lowercased word, skipping links and numbers.
func eachWord(body string, fn func(string)) {
	for _, field := range strings.Fields(body) {
		if strings.Contains(field, "://") || strings.HasPrefix(strings.ToLower(field), "www.") {
			continue
		}
		for _, w := range strings.FieldsFunc(strings.ToLower(field), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }) {
			if hasLetter(w) && utf8.RuneCountInString(w) <= trendMaxLen {
				fn(w)
			}
		}
	}
}

func hasLetter(s string) bool {
	for _, r := range s {
		if unicode.IsLetter(r) {
			return true
		}
	}
	return false
}

// canonicalWord folds spelling variants together: repeated letters collapse
// ("sayanggg" → "sayang", "tunggu" → "tungu") and a repeated two-letter unit
// becomes two of it ("wkwkwk", "hahaha" → "wkwk", "haha"). Single letters
// give "".
func canonicalWord(w string) string {
	var b []rune
	for _, r := range strings.ToLower(w) {
		if len(b) > 0 && b[len(b)-1] == r {
			continue
		}
		b = append(b, r)
	}
	if len(b) < 2 {
		return ""
	}
	if len(b) >= 4 && b[0] != b[1] {
		unit := true
		for i := 2; i < len(b); i++ {
			if b[i] != b[i%2] {
				unit = false
				break
			}
		}
		if unit {
			b = []rune{b[0], b[1], b[0], b[1]}
		}
	}
	return string(b)
}

// spelling is the most common way a canonical word was written.
func (idx *wordIndex) spelling(key string) string {
	best, n := key, 0
	for form, c := range idx.forms[key] {
		if c > n || (c == n && form < best) {
			best, n = form, c
		}
	}
	return best
}

func (idx *wordIndex) summarise() *WordsResult {
	n := len(idx.senders)
	perWord := map[string][]int{} // key → count per sender
	totals := make([]int, n)
	distinct := make([]int, n)
	for key, uses := range idx.occ {
		c := make([]int, n)
		for _, u := range uses {
			c[u.sender]++
		}
		for i, v := range c {
			totals[i] += v
			if v > 0 {
				distinct[i]++
			}
		}
		if !stopword(key) {
			perWord[key] = c
		}
	}

	res := &WordsResult{Top: []WordCount{}, People: []PersonWords{}}
	res.Top = idx.topWords(perWord, wordsTopN, func(c []int) int { return sum(c) }, true)

	grand := sum(totals)
	for i, name := range idx.senders {
		p := PersonWords{Name: name, Total: totals[i], Distinct: distinct[i]}
		p.Top = idx.topWords(perWord, wordsPersonTopN, func(c []int) int { return c[i] }, false)
		p.Signature = idx.signature(perWord, i, totals[i], grand-totals[i])
		res.People = append(res.People, p)
	}
	slices.SortFunc(res.People, func(a, b PersonWords) int { return b.Total - a.Total })
	return res
}

func (idx *wordIndex) topWords(perWord map[string][]int, limit int, score func([]int) int, split bool) []WordCount {
	out := []WordCount{}
	for key, c := range perWord {
		if v := score(c); v > 0 {
			out = append(out, WordCount{Key: key, Count: v})
		}
	}
	slices.SortFunc(out, func(a, b WordCount) int {
		if a.Count != b.Count {
			return b.Count - a.Count
		}
		return strings.Compare(a.Key, b.Key)
	})
	out = out[:min(limit, len(out))]
	for i := range out {
		out[i].Word = idx.spelling(out[i].Key)
		if split {
			out[i].BySender = idx.bySender(perWord[out[i].Key])
		}
	}
	return out
}

func (idx *wordIndex) bySender(c []int) map[string]int {
	m := map[string]int{}
	for i, v := range c {
		if v > 0 {
			m[idx.senders[i]] = v
		}
	}
	return m
}

// signature ranks words by how much more person i uses them than everyone
// else, as a z-score of the log-odds ratio with a small prior, so frequent
// words need a big difference and rare ones are left out.
func (idx *wordIndex) signature(perWord map[string][]int, i, mine, others int) []WordCount {
	if others == 0 {
		return []WordCount{}
	}
	const prior = 0.5
	type scored struct {
		WordCount
		z float64
	}
	var all []scored
	for key, c := range perWord {
		a := float64(c[i])
		b := float64(sum(c)) - a
		if c[i] < signatureMin {
			continue
		}
		la := math.Log((a + prior) / (float64(mine) - a + prior))
		lb := math.Log((b + prior) / (float64(others) - b + prior))
		z := (la - lb) / math.Sqrt(1/(a+prior)+1/(b+prior))
		if z > 2 {
			all = append(all, scored{WordCount{Key: key, Count: c[i], BySender: idx.bySender(c)}, z})
		}
	}
	slices.SortFunc(all, func(x, y scored) int {
		if x.z != y.z {
			if x.z > y.z {
				return -1
			}
			return 1
		}
		return strings.Compare(x.Key, y.Key)
	})
	out := []WordCount{}
	for _, s := range all[:min(signatureN, len(all))] {
		s.Word = idx.spelling(s.Key)
		out = append(out, s.WordCount)
	}
	return out
}

func sum(c []int) int {
	t := 0
	for _, v := range c {
		t += v
	}
	return t
}

// handleWords returns the most used and the most characteristic words.
//
//	GET /api/words
func (s *Server) handleWords(w http.ResponseWriter, r *http.Request) {
	idx, err := s.wordIndex(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, idx.result)
}

// handleWordTrend returns how often words were used each month.
//
//	GET /api/words/trend?w=sayang&w=kangen&offset=420
func (s *Server) handleWordTrend(w http.ResponseWriter, r *http.Request) {
	shift, err := offsetParam(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	var keys []string
	for _, raw := range r.URL.Query()["w"] {
		raw = strings.TrimSpace(raw)
		key := canonicalWord(raw)
		if key == "" || utf8.RuneCountInString(raw) > trendMaxLen || strings.ContainsFunc(raw, unicode.IsSpace) {
			writeError(w, http.StatusBadRequest, errors.New("each w must be a single word of 2–40 characters"))
			return
		}
		if !slices.Contains(keys, key) {
			keys = append(keys, key)
		}
	}
	if len(keys) == 0 || len(keys) > trendMaxWords {
		writeError(w, http.StatusBadRequest, errors.New("give 1–5 words as w"))
		return
	}

	idx, err := s.wordIndex(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, idx.trend(keys, shift))
}

func (idx *wordIndex) trend(keys []string, shift time.Duration) TrendResult {
	res := TrendResult{Months: []string{}, Series: []TrendSeries{}}
	if idx.first.IsZero() {
		return res
	}
	monthOf := func(t time.Time) time.Time {
		l := t.Add(shift).UTC()
		return time.Date(l.Year(), l.Month(), 1, 0, 0, 0, 0, time.UTC)
	}
	start, end := monthOf(idx.first), monthOf(idx.last)
	pos := map[string]int{}
	for m := start; !m.After(end); m = m.AddDate(0, 1, 0) {
		pos[m.Format("2006-01")] = len(res.Months)
		res.Months = append(res.Months, m.Format("2006-01"))
	}

	for _, key := range keys {
		ts := TrendSeries{Key: key, Word: idx.spelling(key), Counts: make([]int, len(res.Months)), PerSender: map[string][]int{}}
		for _, u := range idx.occ[key] {
			i := pos[monthOf(time.Unix(u.at, 0)).Format("2006-01")]
			ts.Counts[i]++
			ts.Total++
			name := idx.senders[u.sender]
			if ts.PerSender[name] == nil {
				ts.PerSender[name] = make([]int, len(res.Months))
			}
			ts.PerSender[name][i]++
		}
		res.Series = append(res.Series, ts)
	}
	return res
}

// stopword reports filler words left out of the top lists (canonical keys).
func stopword(key string) bool {
	_, ok := stopwords[key]
	return ok
}

var stopwords = func() map[string]struct{} {
	m := map[string]struct{}{}
	for _, w := range strings.Fields(`
		yang yg di ke dari dan atau ini itu ni tu nih tuh aku aq ak gue gw gua kamu km kmu kau lu lo loe elu
		dia dy mereka kita kami ya iya iy yaa ga gak nggak ngga engga enggak gk ngk g tidak tdk bukan bkn
		aja ajah aj sih si dong deh kok kan kn lah loh lho kah pun nya nyaa
		udah udh sudah sdh dah belum blm blom lagi lg masih msh juga jg jga
		ada mau mo bisa bs apa ap apaa tapi tp tpi buat bwt utk untuk sama sm ama dengan dgn
		jadi jd jdi kalo klo kalau kl gitu gt gtu gini gni emang emg mang trus terus trs abis habis
		ok oke okay okey sip yuk ayo hm hmm em eh ah oh wah nah
		the a an i you to is it of and in on for me my so do be are was this that
		mah tah ku mu an kek kayak kaya ky sampe sampai pas aj td tadi
		ma ko uda masi yng tak biar malah cmn cuma cuman cm aja ajaa mna gmn trs tuh nah dlu
	`) {
		m[canonicalWord(w)] = struct{}{}
	}
	return m
}()
