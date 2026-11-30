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

	"github.com/irsyadulibad/kenangly/api/internal/server"
	"github.com/irsyadulibad/kenangly/api/internal/webui"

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

// Instance is an opened archive: database, media and the HTTP routes.
type Instance struct {
	server *server.Server
	db     *sql.DB
	media  *os.Root
	info   Info
}

// Open opens the database and media and builds the routes, without
// listening anywhere (the desktop app serves them to its window).
func Open(o Options) (*Instance, error) {
	if _, err := os.Stat(o.DB); err != nil {
		return nil, fmt.Errorf("database %q not found", o.DB)
	}
	db, err := sql.Open("sqlite", "file:"+o.DB+"?mode=ro&_pragma=busy_timeout(5000)&_pragma=query_only(1)")
	if err != nil {
		return nil, err
	}
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, err
	}
	in := &Instance{db: db}
	if o.Media != "" {
		if in.media, err = os.OpenRoot(o.Media); err != nil {
			db.Close()
			return nil, fmt.Errorf("open media root: %w", err)
		}
	}
	var web fs.FS
	if w, ok := webui.FS(); ok {
		web = w
	}
	in.server = server.New(db, in.media, web)
	in.server.SetMe(o.Me)
	switch {
	case o.PINHash != nil:
		err = in.server.SetPINHash(*o.PINHash, o.LockAfter)
	case o.PIN != "":
		err = in.server.SetPIN(o.PIN, o.LockAfter)
	}
	if err != nil {
		in.Close()
		return nil, err
	}
	in.info = Info{Media: in.media != nil, Web: web != nil, PINLock: o.PINHash != nil || o.PIN != ""}
	return in, nil
}

// Handler serves the archive to the network (PIN sessions in cookies).
func (in *Instance) Handler() http.Handler { return in.server.Handler() }

// LocalHandler serves it to the desktop app's own window.
func (in *Instance) LocalHandler() http.Handler { return in.server.LocalHandler() }

// LocalUnlocked: the desktop window may see the chat.
func (in *Instance) LocalUnlocked() bool { return in.server.LocalUnlocked() }

// UnlockLocal opens the desktop window's PIN session.
func (in *Instance) UnlockLocal() { in.server.UnlockLocal() }

// Close releases the database and media.
func (in *Instance) Close() error {
	if in.media != nil {
		in.media.Close()
	}
	return in.db.Close()
}

// Serve runs until ctx ends, then shuts down gracefully.
func Serve(ctx context.Context, o Options) error {
	in, err := Open(o)
	if err != nil {
		return err
	}
	defer in.Close()

	ln, err := net.Listen("tcp", o.Addr)
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: in.Handler(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(shutdownCtx)
	}()
	if o.Ready != nil {
		info := in.info
		info.Addr = ln.Addr()
		o.Ready(info)
	}
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
