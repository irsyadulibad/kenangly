package server

import (
	"context"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
)

// An optional PIN lock. When set, the API and media need a session cookie;
// the web app itself (HTML, JS, icons) stays public since it holds no chat
// data. Sessions slide: each request extends them, and after `idle` without
// one the app asks for the PIN again, like a phone's app lock.

const (
	sessionCookie  = "chat_session"
	freeAttempts   = 5
	firstLockout   = 30 * time.Second
	maxLockout     = time.Hour
	minPINLength   = 4
	maxPINLength   = 64
	refreshMargin  = time.Minute
	defaultIdleFor = 30 * time.Minute
)

type pinLock struct {
	check  func(pin string) bool
	digits int // PIN length when it is all digits, else 0
	idle   time.Duration
	key    []byte // signs session cookies; new each start, so a restart locks
	now    func() time.Time

	mu       sync.Mutex
	failures int
	until    time.Time
	// The desktop window's session: kept here, not in a cookie, since the
	// window talks to the server in-process (see LocalHandler).
	localUntil time.Time
}

type ctxKey int

const localKey ctxKey = 0

// LocalHandler is Handler for the desktop app's own window. Its PIN session
// lives in memory instead of a cookie: there is one window, in the same
// process, and webviews on custom schemes don't keep cookies reliably.
func (s *Server) LocalHandler() http.Handler {
	h := s.Handler()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), localKey, true)))
	})
}

func isLocal(r *http.Request) bool { v, _ := r.Context().Value(localKey).(bool); return v }

// LocalUnlocked: the desktop window may see the chat (no PIN, or unlocked).
func (s *Server) LocalUnlocked() bool {
	l := s.lock
	if l == nil {
		return true
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.localUntil.After(l.now())
}

// UnlockLocal opens the desktop window's session, as after a right PIN
// (used right after the owner sets or changes the PIN there).
func (s *Server) UnlockLocal() {
	if l := s.lock; l != nil {
		l.mu.Lock()
		l.localUntil = l.now().Add(l.idle)
		l.mu.Unlock()
	}
}

// sessionFor checks the request's session: the window's in memory, anyone
// else's in their cookie.
func (l *pinLock) sessionFor(r *http.Request) (time.Time, bool) {
	if !isLocal(r) {
		return l.session(r)
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.localUntil, l.localUntil.After(l.now())
}

// SetPIN turns the lock on. idle <= 0 uses 30 minutes.
func (s *Server) SetPIN(pin string, idle time.Duration) error {
	if err := ValidPIN(pin); err != nil {
		return err
	}
	want := sha256.Sum256([]byte(pin))
	return s.setLock(func(p string) bool {
		got := sha256.Sum256([]byte(p))
		return subtle.ConstantTimeCompare(got[:], want[:]) == 1
	}, pinDigits(pin), idle)
}

// SetPINHash turns the lock on with a PIN stored as HashPIN made it.
func (s *Server) SetPINHash(h PINHash, idle time.Duration) error {
	if _, err := h.decode(); err != nil {
		return err
	}
	return s.setLock(h.Match, h.Digits, idle)
}

func (s *Server) setLock(check func(string) bool, digits int, idle time.Duration) error {
	if idle <= 0 {
		idle = defaultIdleFor
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return err
	}
	s.lock = &pinLock{check: check, digits: digits, idle: idle, key: key, now: time.Now}
	return nil
}

// ValidPIN checks a PIN's length.
func ValidPIN(pin string) error {
	if n := len([]rune(pin)); n < minPINLength || n > maxPINLength {
		return fmt.Errorf("PIN must be %d–%d characters", minPINLength, maxPINLength)
	}
	return nil
}

// pinDigits is the PIN's length when it is all digits (the app shows a
// keypad), else 0.
func pinDigits(pin string) int {
	if strings.IndexFunc(pin, func(r rune) bool { return !unicode.IsDigit(r) }) >= 0 {
		return 0
	}
	return len([]rune(pin))
}

// PINHash is a salted, slow hash of a PIN, for keeping it in a config file.
type PINHash struct {
	Salt   string `json:"salt"` // base64
	Hash   string `json:"hash"` // base64 PBKDF2-SHA256
	Iter   int    `json:"iter"`
	Digits int    `json:"digits"` // see pinDigits
}

const pinHashIter = 100_000

// HashPIN makes a PINHash for a valid PIN.
func HashPIN(pin string) (PINHash, error) {
	if err := ValidPIN(pin); err != nil {
		return PINHash{}, err
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return PINHash{}, err
	}
	key, err := pbkdf2.Key(sha256.New, pin, salt, pinHashIter, sha256.Size)
	if err != nil {
		return PINHash{}, err
	}
	b64 := base64.StdEncoding.EncodeToString
	return PINHash{Salt: b64(salt), Hash: b64(key), Iter: pinHashIter, Digits: pinDigits(pin)}, nil
}

type decodedHash struct{ salt, key []byte }

func (h PINHash) decode() (decodedHash, error) {
	salt, err1 := base64.StdEncoding.DecodeString(h.Salt)
	key, err2 := base64.StdEncoding.DecodeString(h.Hash)
	if err1 != nil || err2 != nil || len(salt) == 0 || len(key) != sha256.Size || h.Iter < 1 {
		return decodedHash{}, errors.New("invalid PIN hash")
	}
	return decodedHash{salt, key}, nil
}

// Match reports whether pin is the hashed PIN.
func (h PINHash) Match(pin string) bool {
	d, err := h.decode()
	if err != nil {
		return false
	}
	got, err := pbkdf2.Key(sha256.New, pin, d.salt, h.Iter, sha256.Size)
	return err == nil && subtle.ConstantTimeCompare(got, d.key) == 1
}

// guard rejects API and media requests without a valid session.
func (s *Server) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		l := s.lock
		p := r.URL.Path
		protected := (strings.HasPrefix(p, "/api/") && !strings.HasPrefix(p, "/api/auth")) || strings.HasPrefix(p, "/media/")
		if l == nil || !protected {
			next.ServeHTTP(w, r)
			return
		}
		exp, ok := l.sessionFor(r)
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "locked"})
			return
		}
		switch {
		case isLocal(r):
			l.mu.Lock()
			l.localUntil = l.now().Add(l.idle)
			l.mu.Unlock()
		case exp.Sub(l.now()) < l.idle-refreshMargin:
			l.setCookie(w, r)
		}
		next.ServeHTTP(w, r)
	})
}

func (l *pinLock) sign(exp int64) string {
	mac := hmac.New(sha256.New, l.key)
	fmt.Fprintf(mac, "v1|%d", exp)
	return strconv.FormatInt(exp, 10) + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// session reports the cookie's expiry when it is genuine and unexpired.
func (l *pinLock) session(r *http.Request) (time.Time, bool) {
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return time.Time{}, false
	}
	expStr, _, ok := strings.Cut(c.Value, ".")
	exp, err := strconv.ParseInt(expStr, 10, 64)
	if !ok || err != nil || !hmac.Equal([]byte(c.Value), []byte(l.sign(exp))) {
		return time.Time{}, false
	}
	t := time.Unix(exp, 0)
	return t, t.After(l.now())
}

func (l *pinLock) setCookie(w http.ResponseWriter, r *http.Request) {
	exp := l.now().Add(l.idle).Unix()
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    l.sign(exp),
		Path:     "/",
		MaxAge:   int(l.idle.Seconds()),
		HttpOnly: true,
		Secure:   secure(r),
		SameSite: http.SameSiteStrictMode,
	})
}

func clearCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: "", Path: "/", MaxAge: -1,
		HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteStrictMode,
	})
}

func secure(r *http.Request) bool {
	return r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"
}

// handleAuthStatus tells the app whether to show the lock screen.
//
//	GET /api/auth
func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	l := s.lock
	if l == nil {
		writeJSON(w, http.StatusOK, map[string]any{"enabled": false, "authenticated": true})
		return
	}
	_, ok := l.sessionFor(r)
	res := map[string]any{
		"enabled":       true,
		"authenticated": ok,
		"digits":        l.digits,
		"lockAfterSec":  int(l.idle.Seconds()),
	}
	if wait := l.wait(); wait > 0 {
		res["retryAfter"] = int(wait.Seconds() + 0.999)
	}
	writeJSON(w, http.StatusOK, res)
}

// wait is how long logins are blocked after too many wrong PINs.
func (l *pinLock) wait() time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	return max(0, l.until.Sub(l.now()))
}

// handleLogin checks the PIN and starts a session.
//
//	POST /api/auth/login  {"pin": "123456"}
func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	l := s.lock
	if l == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var body struct {
		PIN string `json:"pin"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, errors.New("body must be {\"pin\": \"…\"}"))
		return
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if now.Before(l.until) {
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many attempts", "retryAfter": int(l.until.Sub(now).Seconds() + 0.999)})
		return
	}
	if !l.check(body.PIN) {
		l.failures++
		res := map[string]any{"error": "wrong pin", "attemptsLeft": max(0, freeAttempts-l.failures)}
		if l.failures >= freeAttempts {
			lockout := min(maxLockout, firstLockout<<min(l.failures-freeAttempts, 10))
			l.until = now.Add(lockout)
			res["retryAfter"] = int(lockout.Seconds())
		}
		writeJSON(w, http.StatusUnauthorized, res)
		return
	}
	l.failures, l.until = 0, time.Time{}
	if isLocal(r) {
		l.localUntil = now.Add(l.idle)
	} else {
		l.setCookie(w, r)
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleLogout ends the session ("lock now").
//
//	POST /api/auth/logout
func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if l := s.lock; l != nil && isLocal(r) {
		l.mu.Lock()
		l.localUntil = time.Time{}
		l.mu.Unlock()
	}
	clearCookie(w, r)
	w.WriteHeader(http.StatusNoContent)
}
