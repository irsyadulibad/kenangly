package main

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/irsyadulibad/kenangly/api/internal/app"
	"github.com/irsyadulibad/kenangly/api/internal/archive"
	"github.com/irsyadulibad/kenangly/api/internal/server"
	"github.com/irsyadulibad/kenangly/api/internal/webui"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// desktop is the app's state and the HTTP handler its window loads: the
// archive (once set up), the web app, and /api/desktop/ for setup and
// settings. /api/desktop/ only exists here, never on the shared port.
type desktop struct {
	dir string
	spa http.Handler
	api http.Handler

	mu    sync.Mutex
	cfg   *archive.Config // nil until set up
	inst  *app.Instance
	local http.Handler    // inst's routes for the window
	net   http.Handler    // inst's routes for phones
	draft *archive.Config // the chat imported during setup, before finish
	job   *job
	share *shareServer

	app  *application.App
	win  *application.WebviewWindow
	tray *application.SystemTray
}

func newDesktop(dir string) (*desktop, error) {
	web, ok := webui.FS()
	if !ok {
		return nil, errors.New("web app not embedded: build web/ first")
	}
	d := &desktop{dir: dir, spa: server.SPA(web)}
	d.api = d.routes()

	cfg, err := archive.LoadConfig(dir)
	if err != nil {
		return nil, err
	}
	if cfg != nil {
		if err := d.open(cfg, false); err != nil {
			return nil, err
		}
	}
	return d, nil
}

func (d *desktop) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/desktop/") {
		d.api.ServeHTTP(w, r)
		return
	}
	d.mu.Lock()
	local := d.local
	d.mu.Unlock()
	switch {
	case local != nil:
		local.ServeHTTP(w, r)
	case strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/media/"):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "setup"})
	default:
		d.spa.ServeHTTP(w, r)
	}
}

// open (re)opens the archive with cfg. keepUnlocked carries the window's
// PIN session over, so changing settings doesn't lock the owner out.
func (d *desktop) open(cfg *archive.Config, keepUnlocked bool) error {
	in, err := app.Open(app.Options{
		DB:        archive.DBPath(d.dir),
		Media:     cfg.Media,
		PINHash:   cfg.PIN,
		LockAfter: cfg.LockAfterDuration(),
		Me:        cfg.Me,
	})
	if err != nil {
		return err
	}
	d.mu.Lock()
	old := d.inst
	if old != nil && keepUnlocked && old.LocalUnlocked() {
		in.UnlockLocal()
	}
	d.cfg, d.inst, d.local, d.net = cfg, in, in.LocalHandler(), in.Handler()
	d.mu.Unlock()
	if old != nil {
		time.AfterFunc(10*time.Second, func() { old.Close() }) // let requests in flight finish
	}
	return nil
}

func (d *desktop) shutdown() {
	d.stopShare()
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.inst != nil {
		d.inst.Close()
	}
}

// sharing: phones can open the archive, so closing the window only hides it.
func (d *desktop) sharing() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.share != nil
}

// netHandler serves phones whatever archive is open now.
func (d *desktop) netHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		d.mu.Lock()
		h := d.net
		d.mu.Unlock()
		if h == nil {
			http.Error(w, "not ready", http.StatusServiceUnavailable)
			return
		}
		h.ServeHTTP(w, r)
	})
}

// showWindow brings the window back (from the tray, or a second launch).
func (d *desktop) showWindow() {
	if d.win == nil {
		return
	}
	d.win.Show()
	d.win.UnMinimise()
	d.win.Focus()
	d.mu.Lock()
	tray := d.tray
	d.tray = nil
	d.mu.Unlock()
	if tray != nil {
		tray.Destroy()
	}
}

// hideToTray keeps the app running for phones after the window closes.
func (d *desktop) hideToTray() {
	d.win.Hide()
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.tray != nil {
		return
	}
	t := d.app.SystemTray.New()
	t.SetIcon(trayIcon)
	t.SetTooltip("Kenangly · bisa dibuka dari HP")
	menu := d.app.NewMenu()
	menu.Add("Buka Kenangly").OnClick(func(*application.Context) { d.showWindow() })
	menu.AddSeparator()
	menu.Add("Keluar").OnClick(func(*application.Context) { d.app.Quit() })
	t.SetMenu(menu)
	t.OnClick(d.showWindow)
	d.tray = t
}

// autoShare starts sharing at launch when it was on last time.
func (d *desktop) autoShare() {
	d.mu.Lock()
	cfg := d.cfg
	d.mu.Unlock()
	if cfg != nil && cfg.Share && cfg.PIN != nil {
		if err := d.startShare(cfg.Port()); err != nil {
			log.Printf("share: %v", err)
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func readJSON(r *http.Request, v any) error {
	return json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<16)).Decode(v)
}
