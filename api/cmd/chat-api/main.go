// Command chat-api serves the chat database, media files and the web UI.
//
//	chat-api --db data/chat.db --media /path/to/media --addr :8080
package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/irsyadulibad/personal-chat/api/internal/server"
	"github.com/irsyadulibad/personal-chat/api/internal/webui"

	_ "modernc.org/sqlite"
)

func main() {
	dbPath := flag.String("db", env("CHAT_DB", "data/chat.db"), "SQLite database produced by the importer")
	media := flag.String("media", os.Getenv("CHAT_MEDIA_ROOT"), "media root directory (optional)")
	addr := flag.String("addr", env("CHAT_ADDR", ":8080"), "listen address")
	pin := flag.String("pin", os.Getenv("CHAT_PIN"), "PIN that unlocks the app (optional; prefer the CHAT_PIN env var)")
	lockAfter := flag.Duration("lock-after", envDuration("CHAT_LOCK_AFTER", 30*time.Minute), "ask for the PIN again after this long without use")
	flag.Parse()

	if err := run(*dbPath, *media, *addr, *pin, *lockAfter); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func run(dbPath, media, addr, pin string, lockAfter time.Duration) error {
	if _, err := os.Stat(dbPath); err != nil {
		return fmt.Errorf("database %q not found; run `make import` first", dbPath)
	}
	db, err := sql.Open("sqlite", "file:"+dbPath+"?mode=ro&_pragma=busy_timeout(5000)&_pragma=query_only(1)")
	if err != nil {
		return err
	}
	defer db.Close()
	if err := db.Ping(); err != nil {
		return err
	}

	var mediaRoot *os.Root
	if media != "" {
		mediaRoot, err = os.OpenRoot(media)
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
	if pin != "" {
		if err := api.SetPIN(pin, lockAfter); err != nil {
			return err
		}
	}

	srv := &http.Server{
		Addr:              addr,
		Handler:           api.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(shutdownCtx)
	}()

	log.Printf("chat-api listening on %s (db=%s, media=%v, web=%v, pin lock=%v)", addr, dbPath, mediaRoot != nil, web != nil, pin != "")
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func envDuration(key string, def time.Duration) time.Duration {
	if d, err := time.ParseDuration(os.Getenv(key)); err == nil && d > 0 {
		return d
	}
	return def
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
