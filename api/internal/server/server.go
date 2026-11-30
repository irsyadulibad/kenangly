// Package server exposes the chat database over HTTP.
package server

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
)

// Server serves the JSON API, media files and (optionally) the built frontend.
type Server struct {
	db         *sql.DB
	mediaRoot  *os.Root // nil when no media root is configured
	web        fs.FS    // nil when no frontend build is embedded
	stats      statsCache
	music      musicCache
	words      wordsCache
	milestones milestonesCache
	lock       *pinLock // nil: no PIN lock
	me         string   // whose messages go on the right; "" lets the app pick
	// openverse and client are overridable in tests; zero values use the real service.
	openverse string
	client    *http.Client
}

// New builds the server. mediaRoot and web may be nil.
func New(db *sql.DB, mediaRoot *os.Root, web fs.FS) *Server {
	return &Server{db: db, mediaRoot: mediaRoot, web: web, client: &http.Client{Timeout: 60 * time.Second}}
}

// Handler returns the HTTP routes.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/auth", s.handleAuthStatus)
	mux.HandleFunc("POST /api/auth/login", s.handleLogin)
	mux.HandleFunc("POST /api/auth/logout", s.handleLogout)
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/messages", s.handleMessages)
	mux.HandleFunc("GET /api/search", s.handleSearch)
	mux.HandleFunc("GET /api/seek", s.handleSeek)
	mux.HandleFunc("GET /api/stats", s.handleStats)
	mux.HandleFunc("GET /api/gallery", s.handleGallery)
	mux.HandleFunc("GET /api/stickers", s.handleStickers)
	mux.HandleFunc("GET /api/memories", s.handleMemories)
	mux.HandleFunc("GET /api/memories/day", s.handleMemoryDay)
	mux.HandleFunc("GET /api/milestones", s.handleMilestones)
	mux.HandleFunc("GET /api/words", s.handleWords)
	mux.HandleFunc("GET /api/words/trend", s.handleWordTrend)
	mux.HandleFunc("GET /api/music/search", s.handleMusicSearch)
	mux.HandleFunc("GET /api/music/{id}/audio", s.handleMusicAudio)
	mux.HandleFunc("GET /media/{id}", s.handleMedia)
	// Unknown API paths are a 404, not the web app's index.html.
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, errors.New("not found"))
	})
	if s.web != nil {
		mux.Handle("/", spa(s.web))
	}
	return logRequests(s.guard(mux))
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	var (
		n               int
		firstAt, lastAt *string
	)
	err := s.db.QueryRowContext(r.Context(), `SELECT count(*), min(sent_at), max(sent_at) FROM messages`).
		Scan(&n, &firstAt, &lastAt)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	participants, err := s.participants(r)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	res := map[string]any{
		"ok":           true,
		"messages":     n,
		"media":        s.mediaRoot != nil,
		"participants": participants,
		"firstAt":      firstAt,
		"lastAt":       lastAt,
	}
	if s.me != "" {
		res["me"] = s.me
	}
	writeJSON(w, http.StatusOK, res)
}

// SetMe names the archive's owner, whose messages the app shows on the
// right by default.
func (s *Server) SetMe(name string) { s.me = name }

// participants lists every sender, most active first.
func (s *Server) participants(r *http.Request) ([]string, error) {
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT sender FROM messages
		WHERE sender IS NOT NULL
		GROUP BY sender
		ORDER BY count(*) DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	names := []string{}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		names = append(names, name)
	}
	return names, rows.Err()
}

func init() {
	// The PWA manifest; Go doesn't know the extension.
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
}

// spa serves static files and falls back to index.html for client routes.
// Hashed build assets are cached for good; the page, manifest and service
// worker are revalidated so updates show up.
// SPA serves the built web app: files as they are, any other path as
// index.html so client-side routes load.
func SPA(web fs.FS) http.Handler { return spa(web) }

func spa(web fs.FS) http.Handler {
	files := http.FileServerFS(web)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if strings.HasPrefix(name, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		if name != "" {
			if _, err := fs.Stat(web, name); errors.Is(err, fs.ErrNotExist) {
				http.ServeFileFS(w, r, web, "index.html")
				return
			}
		}
		files.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("write json: %v", err)
	}
}

func writeError(w http.ResponseWriter, status int, err error) {
	if status >= 500 {
		log.Printf("error: %v", err)
	}
	writeJSON(w, status, map[string]string{"error": err.Error()})
}

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r)
		if strings.HasPrefix(r.URL.Path, "/api/") {
			log.Printf("%s %s", r.Method, r.URL.RequestURI())
		}
	})
}
