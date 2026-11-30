// Package app runs the chat server: database, media, PIN lock and the
// embedded web UI. Shared by chat-api (development) and kenangly.
package app

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"time"

	"github.com/irsyadulibad/personal-chat/api/internal/server"
	"github.com/irsyadulibad/personal-chat/api/internal/webui"

	_ "modernc.org/sqlite"
)

// Options for Serve.
type Options struct {
	DB    string // SQLite database made by the importer
	Media string // media root; "" for none
	Addr  string // listen address, e.g. ":8080"
	// The lock: a plain PIN (development) or a stored hash; neither for none.
	PIN       string
	PINHash   *server.PINHash
	LockAfter time.Duration
	// Me is whose messages go on the right by default; "" lets the app pick.
	Me string
	// Ready, when set, is called once the server is listening.
	Ready func(Info)
}

// Info describes a running server.
type Info struct {
	Addr    net.Addr
	Media   bool // a media root is open
	Web     bool // the web UI is embedded
	PINLock bool
}

// Serve runs until ctx ends, then shuts down gracefully.
func Serve(ctx context.Context, o Options) error {
	if _, err := os.Stat(o.DB); err != nil {
		return fmt.Errorf("database %q not found", o.DB)
	}
	db, err := sql.Open("sqlite", "file:"+o.DB+"?mode=ro&_pragma=busy_timeout(5000)&_pragma=query_only(1)")
	if err != nil {
		return err
	}
	defer db.Close()
	if err := db.Ping(); err != nil {
		return err
	}

	var mediaRoot *os.Root
	if o.Media != "" {
		mediaRoot, err = os.OpenRoot(o.Media)
		if err != nil {
			return fmt.Errorf("open media root: %w", err)
		}
		defer mediaRoot.Close()
	}

	var web fs.FS
	if w, ok := webui.FS(); ok {
		web = w
	}

	api := server.New(db, mediaRoot, web)
	api.SetMe(o.Me)
	switch {
	case o.PINHash != nil:
		err = api.SetPINHash(*o.PINHash, o.LockAfter)
	case o.PIN != "":
		err = api.SetPIN(o.PIN, o.LockAfter)
	}
	if err != nil {
		return err
	}

	ln, err := net.Listen("tcp", o.Addr)
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: api.Handler(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(shutdownCtx)
	}()
	if o.Ready != nil {
		o.Ready(Info{Addr: ln.Addr(), Media: mediaRoot != nil, Web: web != nil, PINLock: o.PINHash != nil || o.PIN != ""})
	}
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
