package server

import (
	"crypto/hmac"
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
	hash   [32]byte
	digits int // PIN length when it is all digits, else 0
	idle   time.Duration
	key    []byte // signs session cookies; new each start, so a restart locks
	now    func() time.Time

	mu       sync.Mutex
	failures int
	until    time.Time
}

// SetPIN turns the lock on. idle <= 0 uses 30 minutes.
func (s *Server) SetPIN(pin string, idle time.Duration) error {
	n := len([]rune(pin))
	if n < minPINLength || n > maxPINLength {
		return fmt.Errorf("PIN must be %d–%d characters", minPINLength, maxPINLength)
	}
	if idle <= 0 {
		idle = defaultIdleFor
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return err
	}
	l := &pinLock{hash: sha256.Sum256([]byte(pin)), idle: idle, key: key, now: time.Now}
	if strings.IndexFunc(pin, func(r rune) bool { return !unicode.IsDigit(r) }) < 0 {
		l.digits = n
	}
	s.lock = l
	return nil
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
		exp, ok := l.session(r)
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "locked"})
			return
		}
		if exp.Sub(l.now()) < l.idle-refreshMargin {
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
	_, ok := l.session(r)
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
	got := sha256.Sum256([]byte(body.PIN))
	if subtle.ConstantTimeCompare(got[:], l.hash[:]) != 1 {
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
	l.setCookie(w, r)
	w.WriteHeader(http.StatusNoContent)
}

// handleLogout ends the session ("lock now").
//
//	POST /api/auth/logout
func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	clearCookie(w, r)
	w.WriteHeader(http.StatusNoContent)
}
