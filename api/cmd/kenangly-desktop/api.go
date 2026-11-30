package main

import (
	"context"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/irsyadulibad/kenangly/api/internal/archive"
	"github.com/irsyadulibad/kenangly/api/internal/server"
	"rsc.io/qr"
)

// The window's own API for setup and settings:
//
//	GET  /api/desktop/state    configured? sharing? job?
//	POST /api/desktop/pick     {"kind":"file"|"folder"} → native dialog → {"path"}
//	POST /api/desktop/inspect  {"path"} → what the export is and who wrote in it
//	POST /api/desktop/import   {"path","exporter","me","sourceTz","media"} → starts a job
//	GET  /api/desktop/job      the import's progress
//	POST /api/desktop/finish   {"pin"} → saves the setup and opens the archive
//	POST /api/desktop/pin      {"pin"} or {"pin":""} to remove
//	POST /api/desktop/share    {"on","port"}
//	GET  /api/desktop/qr?text= a QR code PNG for the share address
func (d *desktop) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/desktop/state", d.handleState)
	mux.HandleFunc("POST /api/desktop/pick", d.unlocked(d.handlePick))
	mux.HandleFunc("POST /api/desktop/inspect", d.unlocked(d.handleInspect))
	mux.HandleFunc("POST /api/desktop/import", d.unlocked(d.handleImport))
	mux.HandleFunc("GET /api/desktop/job", d.unlocked(d.handleJob))
	mux.HandleFunc("POST /api/desktop/finish", d.unlocked(d.handleFinish))
	mux.HandleFunc("POST /api/desktop/pin", d.unlocked(d.handlePIN))
	mux.HandleFunc("POST /api/desktop/share", d.unlocked(d.handleShare))
	mux.HandleFunc("GET /api/desktop/qr", d.unlocked(d.handleQR))
	return mux
}

// unlocked: settings only while the window is unlocked (or before setup).
func (d *desktop) unlocked(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		d.mu.Lock()
		in := d.inst
		d.mu.Unlock()
		if in != nil && !in.LocalUnlocked() {
			writeErr(w, http.StatusUnauthorized, "locked")
			return
		}
		h(w, r)
	}
}

type shareState struct {
	On    bool     `json:"on"`
	Port  int      `json:"port"`
	URLs  []string `json:"urls"`
	Error string   `json:"error,omitempty"`
}

func (d *desktop) handleState(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	defer d.mu.Unlock()
	port := archive.DefaultPort
	if d.cfg != nil {
		port = d.cfg.Port()
	}
	res := map[string]any{
		"configured": d.cfg != nil,
		"dataDir":    d.dir,
		"version":    version,
		"hasPin":     d.cfg != nil && d.cfg.PIN != nil,
		"share":      shareState{On: d.share != nil, Port: port, URLs: archive.LANURLs(port)},
	}
	if d.share != nil {
		res["share"] = shareState{On: true, Port: d.share.port, URLs: archive.LANURLs(d.share.port)}
	}
	if d.job != nil {
		res["job"] = d.job.snapshot()
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *desktop) handlePick(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind string `json:"kind"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if d.app == nil { // --dev-http: no window, no dialogs
		if p := os.Getenv("KENANGLY_DEV_PICK_" + strings.ToUpper(req.Kind)); p != "" {
			writeJSON(w, http.StatusOK, map[string]string{"path": p})
			return
		}
		writeErr(w, http.StatusNotImplemented, "dialog file hanya ada di jendela aplikasi")
		return
	}
	dlg := d.app.Dialog.OpenFile().AttachToWindow(d.win)
	if req.Kind == "folder" {
		dlg.SetTitle("Pilih folder").CanChooseDirectories(true).CanChooseFiles(false)
	} else {
		dlg.SetTitle("Pilih hasil ekspor WhatsApp").CanChooseFiles(true).
			AddFilter("Ekspor WhatsApp (.zip, .txt)", "*.zip;*.txt").
			AddFilter("Database Kenangly (chat.db)", "*.db").
			AddFilter("Semua file", "*.*")
	}
	if home, err := os.UserHomeDir(); err == nil {
		dlg.SetDirectory(home)
	}
	path, err := dlg.PromptForSingleSelection()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"path": path}) // "" when cancelled
}

type sender struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

func (d *desktop) handleInspect(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	src, err := archive.ResolveSource(req.Path)
	if err != nil {
		writeErr(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	res := map[string]any{"kind": src.Kind, "path": src.Path, "hasMedia": src.Kind == "zip" || src.Media != ""}
	if src.Kind != "db" {
		counts, err := src.Senders()
		if err != nil {
			writeErr(w, http.StatusUnprocessableEntity, err.Error())
			return
		}
		senders, total := make([]sender, 0, len(counts)), 0
		for _, c := range counts {
			senders = append(senders, sender{c.Name, c.N})
			total += c.N
		}
		res["senders"], res["total"] = senders, total
	}
	d.mu.Lock()
	if d.cfg != nil {
		res["previous"] = map[string]string{"exporter": d.cfg.Exporter, "me": d.cfg.Me, "sourceTz": d.cfg.SourceTZ}
	}
	d.mu.Unlock()
	writeJSON(w, http.StatusOK, res)
}

func (d *desktop) handleImport(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path     string `json:"path"`
		Exporter string `json:"exporter"`
		Me       string `json:"me"`
		SourceTZ string `json:"sourceTz"`
		Media    string `json:"media"` // for a chat.db
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	src, err := archive.ResolveSource(req.Path)
	if err != nil {
		writeErr(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	if req.SourceTZ != "" {
		if _, err := time.LoadLocation(req.SourceTZ); err != nil {
			writeErr(w, http.StatusBadRequest, "zona waktu tidak dikenal")
			return
		}
	}

	d.mu.Lock()
	defer d.mu.Unlock()
	if d.job != nil && !d.job.finished() {
		writeErr(w, http.StatusConflict, "impor lain sedang berjalan")
		return
	}
	cfg := &archive.Config{Addr: archive.JoinAddr("", archive.DefaultPort)}
	if d.cfg != nil {
		c := *d.cfg
		cfg = &c
	}
	cfg.Exporter, cfg.Me, cfg.SourceTZ = req.Exporter, req.Me, req.SourceTZ
	if src.Kind == "db" {
		cfg.Media = req.Media
	}
	j := newJob()
	d.job = j
	go d.runImport(j, src, cfg)
	writeJSON(w, http.StatusAccepted, j.snapshot())
}

// runImport loads the chat. After setup the owner still sets a PIN (finish);
// an update of an archive in use is saved and reopened right away.
func (d *desktop) runImport(j *job, src archive.Source, cfg *archive.Config) {
	err := archive.LoadChat(context.Background(), d.dir, cfg, src, j.progress())
	if err == nil {
		d.mu.Lock()
		update := d.cfg != nil
		if !update {
			d.draft = cfg
		}
		d.mu.Unlock()
		if update {
			if err = archive.SaveConfig(d.dir, cfg); err == nil {
				err = d.open(cfg, true)
			}
		}
	}
	j.finish(err)
}

func (d *desktop) handleJob(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	j := d.job
	d.mu.Unlock()
	if j == nil {
		writeErr(w, http.StatusNotFound, "no import")
		return
	}
	writeJSON(w, http.StatusOK, j.snapshot())
}

func (d *desktop) handleFinish(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PIN string `json:"pin"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	d.mu.Lock()
	cfg := d.draft
	d.mu.Unlock()
	if cfg == nil {
		writeErr(w, http.StatusConflict, "impor chat dulu")
		return
	}
	if req.PIN != "" {
		h, err := server.HashPIN(req.PIN)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "PIN harus 4–64 karakter")
			return
		}
		cfg.PIN, cfg.LockAfter = &h, "30m"
	}
	if err := archive.SaveConfig(d.dir, cfg); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := d.open(cfg, false); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	d.mu.Lock()
	d.inst.UnlockLocal() // the owner just chose the PIN; don't ask for it now
	d.draft = nil
	d.mu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

func (d *desktop) handlePIN(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PIN string `json:"pin"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	d.mu.Lock()
	if d.cfg == nil {
		d.mu.Unlock()
		writeErr(w, http.StatusConflict, "belum dipersiapkan")
		return
	}
	cfg := *d.cfg
	d.mu.Unlock()
	if req.PIN == "" {
		cfg.PIN, cfg.Share = nil, false // phones need a PIN
		d.stopShare()
	} else {
		h, err := server.HashPIN(req.PIN)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "PIN harus 4–64 karakter")
			return
		}
		cfg.PIN = &h
		if cfg.LockAfter == "" {
			cfg.LockAfter = "30m"
		}
	}
	if err := archive.SaveConfig(d.dir, &cfg); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := d.open(&cfg, true); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	d.mu.Lock()
	d.inst.UnlockLocal()
	d.mu.Unlock()
	d.handleState(w, r)
}

func (d *desktop) handleShare(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On   bool `json:"on"`
		Port int  `json:"port"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	d.mu.Lock()
	if d.cfg == nil {
		d.mu.Unlock()
		writeErr(w, http.StatusConflict, "belum dipersiapkan")
		return
	}
	cfg := *d.cfg
	d.mu.Unlock()

	if req.On {
		if cfg.PIN == nil {
			writeErr(w, http.StatusConflict, "Pasang PIN dulu supaya arsip tidak bisa dibuka sembarang orang di WiFi")
			return
		}
		if req.Port < 1 || req.Port > 65535 {
			writeErr(w, http.StatusBadRequest, "Port harus angka 1–65535")
			return
		}
		d.stopShare()
		if err := d.startShare(req.Port); err != nil {
			writeErr(w, http.StatusConflict, err.Error())
			return
		}
		cfg.Addr, cfg.Share = archive.JoinAddr("", req.Port), true
	} else {
		d.stopShare()
		cfg.Share = false
	}
	if err := archive.SaveConfig(d.dir, &cfg); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	d.mu.Lock()
	d.cfg = &cfg
	d.mu.Unlock()
	d.handleState(w, r)
}

func (d *desktop) handleQR(w http.ResponseWriter, r *http.Request) {
	text := r.URL.Query().Get("text")
	if len(text) == 0 || len(text) > 200 {
		writeErr(w, http.StatusBadRequest, "text")
		return
	}
	code, err := qr.Encode(text, qr.M)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	code.Scale = 8
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(code.PNG())
}
