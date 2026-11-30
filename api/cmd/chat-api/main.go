// Command chat-api serves the chat database, media files and the web UI.
// For development; kenangly is the self-installing binary for a server.
//
//	chat-api --db data/chat.db --media /path/to/media --addr :8080
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/irsyadulibad/personal-chat/api/internal/app"
)

func main() {
	dbPath := flag.String("db", env("CHAT_DB", "data/chat.db"), "SQLite database produced by the importer")
	media := flag.String("media", os.Getenv("CHAT_MEDIA_ROOT"), "media root directory (optional)")
	addr := flag.String("addr", env("CHAT_ADDR", ":8080"), "listen address")
	pin := flag.String("pin", os.Getenv("CHAT_PIN"), "PIN that unlocks the app (optional; prefer the CHAT_PIN env var)")
	me := flag.String("me", os.Getenv("CHAT_ME"), "whose messages go on the right by default (a sender name)")
	lockAfter := flag.Duration("lock-after", envDuration("CHAT_LOCK_AFTER", 30*time.Minute), "ask for the PIN again after this long without use")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	err := app.Serve(ctx, app.Options{
		DB: *dbPath, Media: *media, Addr: *addr, PIN: *pin, LockAfter: *lockAfter, Me: *me,
		Ready: func(i app.Info) {
			log.Printf("chat-api listening on %s (db=%s, media=%v, web=%v, pin lock=%v)", i.Addr, *dbPath, i.Media, i.Web, i.PINLock)
		},
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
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
