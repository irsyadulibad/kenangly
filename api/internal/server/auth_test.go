package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type authClient struct {
	t      *testing.T
	h      http.Handler
	cookie *http.Cookie
}

func (c *authClient) do(method, target, body string) *httptest.ResponseRecorder {
	c.t.Helper()
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	if c.cookie != nil {
		req.AddCookie(c.cookie)
	}
	rec := httptest.NewRecorder()
	c.h.ServeHTTP(rec, req)
	for _, ck := range rec.Result().Cookies() {
		if ck.Name == sessionCookie {
			if ck.MaxAge < 0 {
				c.cookie = nil
			} else {
				c.cookie = ck
			}
		}
	}
	return rec
}

func TestNoLock(t *testing.T) {
	h := newTestServer(t, 2)
	st := get[map[string]any](t, h, "/api/auth", http.StatusOK)
	if st["enabled"] != false || st["authenticated"] != true {
		t.Errorf("status: %v", st)
	}
	get[map[string]any](t, h, "/api/health", http.StatusOK)
}

func TestPINLock(t *testing.T) {
	s := New(newTestDB(t), nil, nil)
	if err := s.SetPIN("123", 0); err == nil {
		t.Fatal("short PIN accepted")
	}
	if err := s.SetPIN("246810", 30*time.Minute); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	s.lock.now = func() time.Time { return now }
	c := &authClient{t: t, h: s.Handler()}

	// Locked: API and media refuse, the status endpoint answers.
	for _, p := range []string{"/api/health", "/api/messages", "/media/1", "/api/words"} {
		if rec := c.do("GET", p, ""); rec.Code != http.StatusUnauthorized {
			t.Errorf("%s: %d, want 401", p, rec.Code)
		}
	}
	st := get[map[string]any](t, c.h, "/api/auth", http.StatusOK)
	if st["enabled"] != true || st["authenticated"] != false || st["digits"] != float64(6) || st["lockAfterSec"] != float64(1800) {
		t.Errorf("status: %v", st)
	}

	if rec := c.do("POST", "/api/auth/login", `{"pin":"000000"}`); rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), `"attemptsLeft":4`) {
		t.Errorf("wrong pin: %d %s", rec.Code, rec.Body)
	}
	if rec := c.do("POST", "/api/auth/login", `{"pin":"246810"}`); rec.Code != http.StatusNoContent || c.cookie == nil || !c.cookie.HttpOnly {
		t.Fatalf("login: %d %v", rec.Code, c.cookie)
	}
	if rec := c.do("GET", "/api/health", ""); rec.Code != http.StatusOK {
		t.Fatalf("with session: %d", rec.Code)
	}

	// A forged cookie doesn't pass.
	good := c.cookie
	c.cookie = &http.Cookie{Name: sessionCookie, Value: "99999999999.AAAA"}
	if rec := c.do("GET", "/api/health", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("forged cookie: %d", rec.Code)
	}
	c.cookie = good

	// Use keeps the session alive; idleness ends it.
	now = now.Add(20 * time.Minute)
	if rec := c.do("GET", "/api/health", ""); rec.Code != http.StatusOK || c.cookie == good {
		t.Errorf("sliding refresh: %d, renewed=%v", rec.Code, c.cookie != good)
	}
	now = now.Add(25 * time.Minute) // 45 min after login, 25 after last use
	if rec := c.do("GET", "/api/health", ""); rec.Code != http.StatusOK {
		t.Errorf("still in use: %d", rec.Code)
	}
	now = now.Add(31 * time.Minute)
	if rec := c.do("GET", "/api/health", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("after idle: %d, want 401", rec.Code)
	}

	// Lock now.
	c.do("POST", "/api/auth/login", `{"pin":"246810"}`)
	if rec := c.do("POST", "/api/auth/logout", ""); rec.Code != http.StatusNoContent || c.cookie != nil {
		t.Errorf("logout: %d %v", rec.Code, c.cookie)
	}

	// Brute force: five misses lock logins out, even for the right PIN.
	for range 5 {
		c.do("POST", "/api/auth/login", `{"pin":"111111"}`)
	}
	if rec := c.do("POST", "/api/auth/login", `{"pin":"246810"}`); rec.Code != http.StatusTooManyRequests || !strings.Contains(rec.Body.String(), `"retryAfter":30`) {
		t.Errorf("lockout: %d %s", rec.Code, rec.Body)
	}
	now = now.Add(31 * time.Second)
	if rec := c.do("POST", "/api/auth/login", `{"pin":"246810"}`); rec.Code != http.StatusNoContent {
		t.Errorf("after lockout: %d", rec.Code)
	}

	if rec := c.do("POST", "/api/auth/login", `not json`); rec.Code != http.StatusBadRequest {
		t.Errorf("bad body: %d", rec.Code)
	}
}

func TestPINHash(t *testing.T) {
	if _, err := HashPIN("12"); err == nil {
		t.Fatal("short PIN hashed")
	}
	h, err := HashPIN("482915")
	if err != nil {
		t.Fatal(err)
	}
	if h.Digits != 6 || !h.Match("482915") || h.Match("482916") || h.Match("") {
		t.Fatalf("hash: %+v", h)
	}
	if h2, _ := HashPIN("482915"); h2.Hash == h.Hash {
		t.Error("same hash twice: salt not random")
	}
	if w, _ := HashPIN("kata sandi"); w.Digits != 0 {
		t.Errorf("text PIN digits = %d", w.Digits)
	}

	s := New(newTestDB(t), nil, nil)
	if err := s.SetPINHash(PINHash{Salt: "x", Hash: "y", Iter: 1}, 0); err == nil {
		t.Error("broken hash accepted")
	}
	if err := s.SetPINHash(h, 0); err != nil {
		t.Fatal(err)
	}
	c := &authClient{t: t, h: s.Handler()}
	if rec := c.do("POST", "/api/auth/login", `{"pin":"000000"}`); rec.Code != http.StatusUnauthorized {
		t.Errorf("wrong pin: %d", rec.Code)
	}
	if rec := c.do("POST", "/api/auth/login", `{"pin":"482915"}`); rec.Code != http.StatusNoContent {
		t.Errorf("right pin: %d", rec.Code)
	}
	if rec := c.do("GET", "/api/health", ""); rec.Code != http.StatusOK {
		t.Errorf("with session: %d", rec.Code)
	}
}

func TestLocalWindowSession(t *testing.T) {
	s := New(newTestDB(t), nil, nil)
	if err := s.SetPIN("246810", 0); err != nil {
		t.Fatal(err)
	}
	win := &authClient{t: t, h: s.LocalHandler()}
	net := &authClient{t: t, h: s.Handler()}

	if rec := win.do("GET", "/api/health", ""); rec.Code != http.StatusUnauthorized || s.LocalUnlocked() {
		t.Fatalf("window before login: %d", rec.Code)
	}
	if rec := win.do("POST", "/api/auth/login", `{"pin":"246810"}`); rec.Code != http.StatusNoContent || win.cookie != nil {
		t.Fatalf("window login: %d, cookie %v (want none)", rec.Code, win.cookie)
	}
	if rec := win.do("GET", "/api/health", ""); rec.Code != http.StatusOK || !s.LocalUnlocked() {
		t.Fatalf("window after login: %d", rec.Code)
	}
	// The window's session doesn't unlock anyone on the network.
	if rec := net.do("GET", "/api/health", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("network while window unlocked: %d", rec.Code)
	}
	win.do("POST", "/api/auth/logout", "")
	if rec := win.do("GET", "/api/health", ""); rec.Code != http.StatusUnauthorized || s.LocalUnlocked() {
		t.Errorf("window after lock: %d", rec.Code)
	}
}

func TestUnknownAPIPathIs404(t *testing.T) {
	h := newTestServer(t, 2)
	for _, p := range []string{"/api/desktop/state", "/api/nope"} {
		req := httptest.NewRequest("GET", p, nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound || !strings.Contains(rec.Header().Get("Content-Type"), "json") {
			t.Errorf("%s: %d %s", p, rec.Code, rec.Header().Get("Content-Type"))
		}
	}
}
