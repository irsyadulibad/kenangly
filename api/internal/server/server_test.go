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
  rel_path TEXT, mime_type TEXT, size_bytes INTEGER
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
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "chat.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec(testSchema); err != nil {
		t.Fatal(err)
	}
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
