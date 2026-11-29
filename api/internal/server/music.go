package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Background music for memory videos comes from Openverse, a free catalogue of
// Creative Commons audio that needs no API key. Only the mood query is sent
// there; nothing from the chat leaves this server.

const (
	defaultOpenverse = "https://api.openverse.org/v1"
	musicPageSize    = 20
	musicCacheTTL    = time.Hour
	musicCacheMax    = 64
	userAgent        = "personal-chat/1.0 (self-hosted chat viewer)"
)

var trackID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// Track is one search result, trimmed to what the picker shows.
type Track struct {
	ID         string `json:"id"`
	Title      string `json:"title"`
	Creator    string `json:"creator"`
	Duration   int    `json:"duration"` // seconds; 0 when unknown
	License    string `json:"license"`  // e.g. "CC BY-NC 3.0"
	LicenseURL string `json:"licenseUrl"`
	SourceURL  string `json:"sourceUrl"` // the track's page at the provider
	audioURL   string
}

type musicCache struct {
	mu       sync.Mutex
	searches map[string]musicSearch
	tracks   map[string]Track // id → track, from searches and lookups
}

type musicSearch struct {
	at     time.Time
	tracks []Track
}

// openverseAudio mirrors the fields used from Openverse's audio objects.
type openverseAudio struct {
	ID               string `json:"id"`
	Title            string `json:"title"`
	Creator          string `json:"creator"`
	URL              string `json:"url"`
	ForeignLanding   string `json:"foreign_landing_url"`
	License          string `json:"license"`
	LicenseVersion   string `json:"license_version"`
	LicenseURL       string `json:"license_url"`
	Duration         *int   `json:"duration"` // milliseconds
	Mature           bool   `json:"mature"`
	Category         string `json:"category"`
	UnstableSensitiv []any  `json:"unstable__sensitivity"`
}

func (a openverseAudio) track() Track {
	lic := strings.ToUpper(a.License)
	if lic != "CC0" && lic != "PDM" {
		lic = "CC " + lic
	}
	if a.LicenseVersion != "" && a.License != "cc0" && a.License != "pdm" {
		lic += " " + a.LicenseVersion
	}
	t := Track{
		ID:         a.ID,
		Title:      strings.TrimSpace(a.Title),
		Creator:    strings.TrimSpace(a.Creator),
		License:    lic,
		LicenseURL: a.LicenseURL,
		SourceURL:  a.ForeignLanding,
		audioURL:   a.URL,
	}
	if a.Duration != nil {
		t.Duration = (*a.Duration + 500) / 1000
	}
	return t
}

func (s *Server) openverseBase() string {
	if s.openverse != "" {
		return s.openverse
	}
	return defaultOpenverse
}

func (s *Server) httpClient() *http.Client {
	if s.client != nil {
		return s.client
	}
	return http.DefaultClient
}

func (s *Server) openverseGet(ctx context.Context, path string, q url.Values, into any) error {
	u := s.openverseBase() + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "application/json")
	res, err := s.httpClient().Do(req)
	if err != nil {
		return fmt.Errorf("openverse: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("openverse: status %d", res.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(into)
}

// handleMusicSearch lists background music for a mood or search text.
//
//	GET /api/music/search?q=romantic+acoustic
func (s *Server) handleMusicSearch(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" || len(q) > 100 {
		writeError(w, http.StatusBadRequest, errors.New("q must be 1–100 characters"))
		return
	}
	key := strings.ToLower(q)

	s.music.mu.Lock()
	if hit, ok := s.music.searches[key]; ok && time.Since(hit.at) < musicCacheTTL {
		s.music.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"tracks": hit.tracks})
		return
	}
	s.music.mu.Unlock()

	var page struct {
		Results []openverseAudio `json:"results"`
	}
	params := url.Values{
		"q":         {q},
		"category":  {"music"},
		"page_size": {fmt.Sprint(musicPageSize)},
		"mature":    {"false"},
	}
	if err := s.openverseGet(r.Context(), "/audio/", params, &page); err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}

	tracks := []Track{}
	for _, a := range page.Results {
		// Skip anything without a playable https file or flagged as sensitive.
		if a.Mature || len(a.UnstableSensitiv) > 0 || !strings.HasPrefix(a.URL, "https://") || !trackID.MatchString(a.ID) {
			continue
		}
		tracks = append(tracks, a.track())
	}

	s.music.mu.Lock()
	if s.music.searches == nil || len(s.music.searches) >= musicCacheMax {
		s.music.searches = map[string]musicSearch{}
	}
	if s.music.tracks == nil || len(s.music.tracks) >= musicCacheMax*musicPageSize {
		s.music.tracks = map[string]Track{}
	}
	s.music.searches[key] = musicSearch{at: time.Now(), tracks: tracks}
	for _, t := range tracks {
		s.music.tracks[t.ID] = t
	}
	s.music.mu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{"tracks": tracks})
}

// lookupTrack finds a track's audio URL, from earlier searches or Openverse.
func (s *Server) lookupTrack(ctx context.Context, id string) (Track, error) {
	s.music.mu.Lock()
	t, ok := s.music.tracks[id]
	s.music.mu.Unlock()
	if ok {
		return t, nil
	}
	var a openverseAudio
	if err := s.openverseGet(ctx, "/audio/"+id+"/", nil, &a); err != nil {
		return Track{}, err
	}
	if !strings.HasPrefix(a.URL, "https://") {
		return Track{}, errors.New("track has no playable file")
	}
	t = a.track()
	s.music.mu.Lock()
	if s.music.tracks == nil {
		s.music.tracks = map[string]Track{}
	}
	s.music.tracks[id] = t
	s.music.mu.Unlock()
	return t, nil
}

// handleMusicAudio streams a track through this server, so the browser treats
// it as same-origin and the memory video recorder can mix it in. Range
// requests pass through for seeking.
//
//	GET /api/music/{id}/audio
func (s *Server) handleMusicAudio(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !trackID.MatchString(id) {
		writeError(w, http.StatusBadRequest, errors.New("invalid track id"))
		return
	}
	t, err := s.lookupTrack(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}

	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, t.audioURL, nil)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	req.Header.Set("User-Agent", userAgent)
	if rng := r.Header.Get("Range"); rng != "" {
		req.Header.Set("Range", rng)
	}
	res, err := s.httpClient().Do(req)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK && res.StatusCode != http.StatusPartialContent {
		writeError(w, http.StatusBadGateway, fmt.Errorf("audio host: status %d", res.StatusCode))
		return
	}

	for _, h := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"} {
		if v := res.Header.Get(h); v != "" {
			w.Header().Set(h, v)
		}
	}
	if w.Header().Get("Content-Type") == "" {
		w.Header().Set("Content-Type", "audio/mpeg")
	}
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.WriteHeader(res.StatusCode)
	_, _ = io.Copy(w, res.Body)
}
