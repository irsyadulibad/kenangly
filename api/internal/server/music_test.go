package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const goodID = "3171202b-6a3a-446c-a5a7-95d98538ff4a"

// fakeOpenverse serves a search result list, one track detail and the audio file.
func fakeOpenverse(t *testing.T) (*httptest.Server, *int) {
	t.Helper()
	searches := 0
	var srv *httptest.Server
	srv = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/audio/":
			searches++
			if r.URL.Query().Get("category") != "music" || r.URL.Query().Get("q") == "" {
				t.Errorf("unexpected search query: %s", r.URL.RawQuery)
			}
			io.WriteString(w, `{"results":[
				{"id":"`+goodID+`","title":" Romantic Piano ","creator":"Matti","url":"`+srv.URL+`/file.mp3",
				 "foreign_landing_url":"https://example.org/t/1","license":"by-nc","license_version":"3.0",
				 "license_url":"https://creativecommons.org/licenses/by-nc/3.0/","duration":111400,"category":"music"},
				{"id":"11111111-2222-3333-4444-555555555555","title":"Plain http","url":"http://insecure/x.mp3","license":"by"},
				{"id":"not-a-uuid","title":"Bad id","url":"https://x/y.mp3","license":"by"},
				{"id":"22222222-2222-3333-4444-555555555555","title":"Mature","url":"https://x/y.mp3","license":"by","mature":true}
			]}`)
		case r.URL.Path == "/file.mp3":
			w.Header().Set("Content-Type", "audio/mpeg")
			w.Header().Set("Accept-Ranges", "bytes")
			if r.Header.Get("Range") == "bytes=0-3" {
				w.Header().Set("Content-Range", "bytes 0-3/10")
				w.WriteHeader(http.StatusPartialContent)
				io.WriteString(w, "ID3x")
				return
			}
			io.WriteString(w, "ID3xxxxxxx")
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, &searches
}

func TestMusic(t *testing.T) {
	up, searches := fakeOpenverse(t)
	s := New(newTestDB(t), nil, nil)
	s.openverse = up.URL
	s.client = up.Client()
	h := s.Handler()

	res := get[struct{ Tracks []Track }](t, h, "/api/music/search?q=romantic+piano", http.StatusOK)
	if len(res.Tracks) != 1 {
		t.Fatalf("want only the valid https, non-mature track, got %+v", res.Tracks)
	}
	tr := res.Tracks[0]
	if tr.Title != "Romantic Piano" || tr.Duration != 111 || tr.License != "CC BY-NC 3.0" || tr.SourceURL == "" {
		t.Errorf("track: %+v", tr)
	}

	// A repeated query is served from the cache.
	get[struct{ Tracks []Track }](t, h, "/api/music/search?q=Romantic+Piano", http.StatusOK)
	if *searches != 1 {
		t.Errorf("searches = %d, want 1 (cached)", *searches)
	}

	get[map[string]string](t, h, "/api/music/search?q=", http.StatusBadRequest)
	get[map[string]string](t, h, "/api/music/not-an-id/audio", http.StatusBadRequest)

	// Audio streams through with Range passed along.
	req := httptest.NewRequest(http.MethodGet, "/api/music/"+goodID+"/audio", nil)
	req.Header.Set("Range", "bytes=0-3")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusPartialContent || rec.Body.String() != "ID3x" ||
		rec.Header().Get("Content-Range") != "bytes 0-3/10" || !strings.HasPrefix(rec.Header().Get("Content-Type"), "audio/") {
		t.Errorf("audio: %d %q %v", rec.Code, rec.Body, rec.Header())
	}
}
