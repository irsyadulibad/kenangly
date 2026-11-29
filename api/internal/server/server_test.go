package server

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"testing"

	_ "modernc.org/sqlite"
)

// testSchema is the subset of importer/internal/store/schema.sql the API reads.
const testSchema = `
CREATE TABLE attachments (
  id INTEGER PRIMARY KEY, filename TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
  rel_path TEXT, mime_type TEXT, size_bytes INTEGER, meta TEXT
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, sent_at TEXT NOT NULL,
  sender TEXT, type TEXT NOT NULL, body TEXT, attachment_id INTEGER,
  is_edited INTEGER NOT NULL DEFAULT 0, is_omitted INTEGER NOT NULL DEFAULT 0,
  is_view_once INTEGER NOT NULL DEFAULT 0, latitude REAL, longitude REAL,
  event TEXT, actor TEXT
);
CREATE VIRTUAL TABLE messages_fts USING fts5(
  body, content = 'messages', content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2'
);`

// newTestServer builds a chat of n text messages, "pesan 1" … "pesan n",
// alternating between two senders. Message 7 also says "Kopi Susu".
func newTestServer(t *testing.T, n int) http.Handler {
	t.Helper()
	db := newTestDB(t)
	for i := 1; i <= n; i++ {
		sender := []string{"Irsyad", "caacaww"}[i%2]
		body := fmt.Sprintf("pesan %d", i)
		if i == 7 {
			body += " Kopi Susu"
		}
		_, err := db.Exec(`INSERT INTO messages (id, seq, sent_at, sender, type, body) VALUES (?, ?, ?, ?, 'text', ?)`,
			i, i, fmt.Sprintf("2025-01-01T00:%02d:00Z", i%60), sender, body)
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`INSERT INTO messages_fts(rowid, body) SELECT id, body FROM messages`); err != nil {
		t.Fatal(err)
	}
	return New(db, nil, nil).Handler()
}

func newTestDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "chat.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec(testSchema); err != nil {
		t.Fatal(err)
	}
	return db
}

func get[T any](t *testing.T, h http.Handler, target string, wantStatus int) T {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	if rec.Code != wantStatus {
		t.Fatalf("GET %s: status %d, want %d: %s", target, rec.Code, wantStatus, rec.Body)
	}
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("GET %s: %v", target, err)
	}
	return v
}

func seqs(msgs []Message) (first, last int64, n int) {
	if len(msgs) == 0 {
		return 0, 0, 0
	}
	return msgs[0].Seq, msgs[len(msgs)-1].Seq, len(msgs)
}

func TestMessagesPaging(t *testing.T) {
	h := newTestServer(t, 50)

	tests := []struct {
		url              string
		first, last      int64
		hasOlder, hasNew bool
	}{
		{"/api/messages?limit=10", 41, 50, true, false},
		{"/api/messages?limit=10&before=41", 31, 40, true, true},
		{"/api/messages?limit=10&before=5", 1, 4, false, true},
		{"/api/messages?limit=10&after=40", 41, 50, true, false},
		{"/api/messages?limit=10&after=10", 11, 20, true, true},
		{"/api/messages?limit=10&around=25", 20, 29, true, true},
		{"/api/messages?limit=10&around=2", 1, 10, false, true},
		{"/api/messages?limit=10&around=50", 45, 50, true, false},
	}
	for _, tt := range tests {
		t.Run(tt.url, func(t *testing.T) {
			p := get[MessagePage](t, h, tt.url, http.StatusOK)
			first, last, n := seqs(p.Messages)
			if first != tt.first || last != tt.last || n != int(last-first+1) {
				t.Errorf("got seq %d..%d (%d msgs), want %d..%d", first, last, n, tt.first, tt.last)
			}
			if p.HasOlder != tt.hasOlder || p.HasNewer != tt.hasNew {
				t.Errorf("hasOlder=%v hasNewer=%v, want %v %v", p.HasOlder, p.HasNewer, tt.hasOlder, tt.hasNew)
			}
		})
	}
}

func TestMessagesBadCursor(t *testing.T) {
	h := newTestServer(t, 3)
	for _, target := range []string{
		"/api/messages?before=1&after=2",
		"/api/messages?around=x",
		"/api/messages?limit=0",
	} {
		get[map[string]string](t, h, target, http.StatusBadRequest)
	}
}

func TestSearch(t *testing.T) {
	h := newTestServer(t, 30)

	// Every word must match; case and diacritics are ignored; last word is a prefix.
	p := get[SearchPage](t, h, "/api/search?q=kopi+sú", http.StatusOK)
	if p.Total != 1 || len(p.Hits) != 1 || p.Hits[0].Seq != 7 {
		t.Fatalf("got %+v, want only seq 7", p)
	}
	if want := "pesan 7 \x02Kopi\x03 \x02Susu\x03"; p.Hits[0].Snippet != want {
		t.Errorf("snippet %q, want %q", p.Hits[0].Snippet, want)
	}

	// Newest first, paged with nextBefore.
	p = get[SearchPage](t, h, "/api/search?q=pesan&limit=20", http.StatusOK)
	if p.Total != 30 || len(p.Hits) != 20 || p.Hits[0].Seq != 30 || p.NextBefore == nil || *p.NextBefore != 11 {
		t.Fatalf("first page: total=%d hits=%d nextBefore=%v", p.Total, len(p.Hits), p.NextBefore)
	}
	p = get[SearchPage](t, h, "/api/search?q=pesan&limit=20&before=11", http.StatusOK)
	if len(p.Hits) != 10 || p.Hits[0].Seq != 10 || p.NextBefore != nil {
		t.Fatalf("second page: hits=%d nextBefore=%v", len(p.Hits), p.NextBefore)
	}

	// Sender filter.
	p = get[SearchPage](t, h, "/api/search?q=pesan&sender=Irsyad", http.StatusOK)
	if p.Total != 15 {
		t.Errorf("sender filter: total %d, want 15", p.Total)
	}

	// FTS operators and quotes are treated as plain text, not syntax.
	for _, q := range []string{`"`, `kopi OR`, `NEAR(`, `*`, `a"b`} {
		get[SearchPage](t, h, "/api/search?q="+url.QueryEscape(q), http.StatusOK)
	}
	get[map[string]string](t, h, "/api/search?q=+", http.StatusBadRequest)
}

func TestSeek(t *testing.T) {
	// Messages 1..50 are one minute apart from 2025-01-01T00:01:00Z (i%60).
	h := newTestServer(t, 50)
	tests := []struct {
		at   string
		want int64
	}{
		{"2024-12-31T00:00:00Z", 1},       // before the start → first message
		{"2025-01-01T00:10:00Z", 10},      // exact match
		{"2025-01-01T08:10:30+08:00", 11}, // other offset, between messages
		{"2026-01-01T00:00:00Z", 50},      // past the end → last message
	}
	for _, tt := range tests {
		got := get[SeekResult](t, h, "/api/seek?at="+url.QueryEscape(tt.at), http.StatusOK)
		if got.Seq != tt.want {
			t.Errorf("seek %s: seq %d, want %d", tt.at, got.Seq, tt.want)
		}
	}
	get[map[string]string](t, h, "/api/seek?at=2025-01-01", http.StatusBadRequest)
}

func TestHealth(t *testing.T) {
	h := newTestServer(t, 3)
	got := get[map[string]any](t, h, "/api/health", http.StatusOK)
	if got["messages"] != float64(3) || got["firstAt"] != "2025-01-01T00:01:00Z" || got["lastAt"] != "2025-01-01T00:03:00Z" {
		t.Errorf("health = %v", got)
	}
}

func TestStats(t *testing.T) {
	db := newTestDB(t)
	exec := func(seq int, at, sender, typ, body string) {
		t.Helper()
		var s, b any
		if sender != "" {
			s = sender
		}
		if body != "" {
			b = body
		}
		if _, err := db.Exec(`INSERT INTO messages (seq, sent_at, sender, type, body) VALUES (?, ?, ?, ?, ?)`,
			seq, at, s, typ, b); err != nil {
			t.Fatal(err)
		}
	}
	// In WITA (+08:00): Mon 6 Jan 2025 has three messages, Tue 7 has one,
	// 8–9 are silent and Fri 10 has one.
	exec(1, "2025-01-05T23:30:00Z", "A", "text", "halo 😂😂 apa kabar") // Mon 07:30
	exec(2, "2025-01-05T23:35:00Z", "B", "text", "baik 😂")            // reply after 5m
	exec(3, "2025-01-06T01:00:00Z", "B", "sticker", "")
	exec(4, "2025-01-07T02:00:00Z", "A", "deleted", "")        // Tue 10:00, after >6h → start
	exec(5, "2025-01-07T03:00:00Z", "", "system", "pinned")    // ignored for people
	exec(6, "2025-01-10T04:00:00Z", "B", "image", "lihat ini") // Fri 12:00

	h := New(db, nil, nil).Handler()
	st := get[Stats](t, h, "/api/stats?offset=480", http.StatusOK)

	if st.Total != 6 || st.FirstDay != "2025-01-06" || st.LastDay != "2025-01-10" || st.Days != 5 || st.ActiveDays != 3 {
		t.Errorf("totals: %+v", st)
	}
	if len(st.Daily) != 3 || st.Daily["2025-01-06"] != 3 || st.Daily["2025-01-07"] != 2 || st.Daily["2025-01-10"] != 1 {
		t.Errorf("daily: %v", st.Daily)
	}
	if st.LongestStreak != (DayRange{2, "2025-01-06", "2025-01-07"}) {
		t.Errorf("streak %+v", st.LongestStreak)
	}
	if st.LongestGap != (DayRange{2, "2025-01-08", "2025-01-09"}) {
		t.Errorf("gap %+v", st.LongestGap)
	}
	if st.BusiestDay != (DayCount{"2025-01-06", 3}) {
		t.Errorf("busiest %+v", st.BusiestDay)
	}
	if st.Heatmap[0][7] != 2 || st.Heatmap[4][12] != 1 {
		t.Errorf("heatmap Mon07=%d Fri12=%d", st.Heatmap[0][7], st.Heatmap[4][12])
	}
	if len(st.Months) != 1 || st.Months[0].Counts["B"] != 3 || st.Months[0].Total != 6 {
		t.Errorf("months %+v", st.Months)
	}
	if len(st.TopEmoji) != 1 || st.TopEmoji[0] != (Count{"😂", 3}) {
		t.Errorf("emoji %+v", st.TopEmoji)
	}

	if len(st.People) != 2 || st.People[0].Name != "B" {
		t.Fatalf("people %+v", st.People)
	}
	a, b := st.People[1], st.People[0]
	if a.Messages != 2 || a.Words != 4 || a.Deleted != 1 || a.Starts != 2 {
		t.Errorf("A = %+v", a)
	}
	if b.Messages != 3 || b.Stickers != 1 || b.Media != 1 || b.Starts != 1 {
		t.Errorf("B = %+v", b)
	}
	if b.ReplyMedianSec == nil || *b.ReplyMedianSec != 300 {
		t.Errorf("B reply median %v, want 300", b.ReplyMedianSec)
	}
	if b.ReplyFastPct == nil || *b.ReplyFastPct != 100 {
		t.Errorf("B fast replies %v, want 100", b.ReplyFastPct)
	}

	// Same data in UTC puts message 1 on Sunday 5 Jan.
	utc := get[Stats](t, h, "/api/stats", http.StatusOK)
	if utc.FirstDay != "2025-01-05" || utc.Heatmap[6][23] != 2 {
		t.Errorf("utc: firstDay %s, Sun23=%d", utc.FirstDay, utc.Heatmap[6][23])
	}
	get[map[string]string](t, h, "/api/stats?offset=9999", http.StatusBadRequest)
}

func TestGallery(t *testing.T) {
	db := newTestDB(t)
	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	mustExec(`INSERT INTO attachments (id, filename, kind, rel_path, mime_type) VALUES
		(1, 'IMG-1.jpg', 'image', 'IMG-1.jpg', 'image/jpeg'),
		(2, 'VID-1.mp4', 'video', NULL, NULL),
		(3, 'STK-a.webp', 'sticker', 'STK-a.webp', 'image/webp'),
		(4, 'STK-b.webp', 'sticker', 'STK-b.webp', 'image/webp'),
		(5, 'PTT-1.opus', 'voice', 'PTT-1.opus', 'audio/ogg')`)
	msgs := []struct {
		seq    int
		sender string
		typ    string
		att    any
	}{
		{1, "A", "image", 1}, {2, "B", "sticker", 3}, {3, "A", "text", nil}, {4, "B", "video", 2},
		{5, "A", "sticker", 4}, {6, "B", "sticker", 4}, {7, "A", "voice", 5}, {8, "B", "image", 1},
	}
	for _, m := range msgs {
		mustExec(`INSERT INTO messages (seq, sent_at, sender, type, attachment_id) VALUES (?, '2025-01-01T00:00:00Z', ?, ?, ?)`,
			m.seq, m.sender, m.typ, m.att)
	}
	mustExec(`UPDATE attachments SET meta = '{"w":640,"h":480}' WHERE id = 1`)
	h := New(db, nil, nil).Handler()

	p := get[GalleryPage](t, h, "/api/gallery?kind=visual&limit=2", http.StatusOK)
	if p.Total != 3 || len(p.Messages) != 2 || p.Messages[0].Seq != 8 || p.Messages[1].Seq != 4 || p.NextBefore == nil || *p.NextBefore != 4 {
		t.Fatalf("visual page 1: total=%d seqs=%v next=%v", p.Total, p.Messages, p.NextBefore)
	}
	if a := p.Messages[0].Attachment; a.Width == nil || *a.Width != 640 || *a.Height != 480 || a.Duration != nil {
		t.Errorf("image meta: %+v", a)
	}
	if !p.Messages[0].Attachment.Available || p.Messages[1].Attachment.Available {
		t.Errorf("available flags wrong: %+v %+v", p.Messages[0].Attachment, p.Messages[1].Attachment)
	}
	p = get[GalleryPage](t, h, "/api/gallery?kind=visual&limit=2&before=4", http.StatusOK)
	if len(p.Messages) != 1 || p.Messages[0].Seq != 1 || p.NextBefore != nil {
		t.Fatalf("visual page 2: %+v", p)
	}
	if p := get[GalleryPage](t, h, "/api/gallery?kind=voice", http.StatusOK); p.Total != 1 || p.Messages[0].Seq != 7 {
		t.Errorf("voice: %+v", p)
	}
	get[map[string]string](t, h, "/api/gallery?kind=sticker", http.StatusBadRequest)

	st := get[struct{ Stickers []StickerUse }](t, h, "/api/stickers", http.StatusOK).Stickers
	if len(st) != 2 || st[0].Attachment.ID != 4 || st[0].Count != 2 || st[0].LastSeq != 6 || *st[0].Sender != "B" ||
		st[1].Attachment.ID != 3 || st[1].Count != 1 {
		t.Errorf("stickers: %+v", st)
	}
}

func TestMemories(t *testing.T) {
	db := newTestDB(t)
	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	mustExec(`INSERT INTO attachments (id, filename, kind, rel_path, mime_type) VALUES (1, 'IMG-1.jpg', 'image', 'IMG-1.jpg', 'image/jpeg')`)
	add := func(seq int, at, sender, typ, body string, att any) {
		t.Helper()
		mustExec(`INSERT INTO messages (seq, sent_at, sender, type, body, attachment_id) VALUES (?, ?, ?, ?, ?, ?)`,
			seq, at, sender, typ, body, att)
	}
	// 29 Nov 2024 and 2025 in WITA (+08:00). Message 1 is still 28 Nov in WITA.
	add(1, "2024-11-28T15:59:00Z", "A", "text", "kemarin malam banget", nil)
	add(2, "2024-11-28T16:00:00Z", "A", "text", "selamat pagi sayang", nil) // 29 Nov 00:00 WITA
	add(3, "2024-11-29T04:00:00Z", "B", "image", "", 1)
	add(4, "2025-11-29T01:00:00Z", "B", "text", "setahun kemudian nih", nil)
	add(5, "2025-11-29T02:00:00Z", "A", "text", "ok", nil) // too short for a highlight
	h := New(db, nil, nil).Handler()

	got := get[struct{ Memories []Memory }](t, h, "/api/memories?date=2026-11-29&offset=480", http.StatusOK).Memories
	if len(got) != 2 {
		t.Fatalf("got %d memories: %+v", len(got), got)
	}
	y1, y2 := got[0], got[1]
	if y1.Day != "2025-11-29" || y1.YearsAgo != 1 || y1.Count != 2 || y1.FirstSeq != 4 || len(y1.Highlights) != 1 {
		t.Errorf("1 year ago: %+v", y1)
	}
	if y2.Day != "2024-11-29" || y2.YearsAgo != 2 || y2.Count != 2 || y2.Counts["A"] != 1 || y2.FirstSeq != 2 ||
		len(y2.Media) != 1 || y2.Media[0].Seq != 3 {
		t.Errorf("2 years ago: %+v", y2)
	}

	day := get[Memory](t, h, "/api/memories/day?day=2024-11-28&offset=480", http.StatusOK)
	if day.Count != 1 || day.FirstSeq != 1 {
		t.Errorf("28 Nov: %+v", day)
	}
	// In UTC message 2 falls on 28 Nov too.
	if day := get[Memory](t, h, "/api/memories/day?day=2024-11-28", http.StatusOK); day.Count != 2 {
		t.Errorf("28 Nov UTC: count %d, want 2", day.Count)
	}
	rnd := get[Memory](t, h, "/api/memories/day?random=1&offset=480", http.StatusOK)
	if rnd.Count == 0 {
		t.Errorf("random day has no messages: %+v", rnd)
	}
	get[map[string]string](t, h, "/api/memories?date=29-11", http.StatusBadRequest)

	if s := spread([]int{1, 2, 3, 4, 5, 6, 7, 8, 9, 10}, 3); len(s) != 3 || s[0] != 1 || s[1] != 4 || s[2] != 7 {
		t.Errorf("spread = %v", s)
	}
}
