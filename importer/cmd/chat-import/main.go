// Command chat-import loads a WhatsApp chat export into SQLite.
//
//	chat-import import     --txt chat-exported.txt --db data/chat.db
//	chat-import link-media --media /path/to/media   --db data/chat.db [--hash]
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"sort"
	"time"
	_ "time/tzdata" // --source-tz works without system zoneinfo

	"github.com/irsyadulibad/personal-chat/importer/internal/media"
	"github.com/irsyadulibad/personal-chat/importer/internal/parser"
	"github.com/irsyadulibad/personal-chat/importer/internal/store"
)

const usage = `usage:
  chat-import import     [--txt FILE] [--db FILE] [--exporter NAME] [--source-tz TZ]
  chat-import link-media [--media DIR] [--db FILE] [--hash]

Defaults can also come from CHAT_TXT, CHAT_DB, CHAT_EXPORTER, CHAT_SOURCE_TZ and CHAT_MEDIA_ROOT.
`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}

	ctx := context.Background()
	var err error
	switch os.Args[1] {
	case "import":
		err = runImport(ctx, os.Args[2:])
	case "link-media":
		err = runLinkMedia(ctx, os.Args[2:])
	case "-h", "--help", "help":
		fmt.Print(usage)
		return
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n\n%s", os.Args[1], usage)
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func runImport(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("import", flag.ExitOnError)
	txt := fs.String("txt", env("CHAT_TXT", "chat-exported.txt"), "path to the WhatsApp export")
	dbPath := fs.String("db", env("CHAT_DB", "data/chat.db"), "SQLite database path")
	exporter := fs.String("exporter", env("CHAT_EXPORTER", "caacaww"), `name of the person who exported the chat ("You" in system lines)`)
	sourceTZ := fs.String("source-tz", env("CHAT_SOURCE_TZ", "Asia/Makassar"), "IANA timezone of the exporting phone (WIB=Asia/Jakarta, WITA=Asia/Makassar, WIT=Asia/Jayapura)")
	fs.Parse(args)

	loc, err := time.LoadLocation(*sourceTZ)
	if err != nil {
		return fmt.Errorf("source-tz: %w", err)
	}

	f, err := os.Open(*txt)
	if err != nil {
		return err
	}
	defer f.Close()

	db, err := store.Open(*dbPath)
	if err != nil {
		return err
	}
	defer db.Close()

	start := time.Now()
	im, err := store.BeginImport(ctx, db)
	if err != nil {
		return err
	}
	err = parser.Parse(f, parser.Options{Exporter: *exporter, Location: loc}, func(m parser.Message) error {
		return im.Add(ctx, m)
	})
	if err != nil {
		im.Rollback()
		return err
	}
	if err := im.Commit(ctx); err != nil {
		return err
	}

	total := 0
	types := make([]string, 0, len(im.Counts))
	for t, n := range im.Counts {
		types = append(types, t)
		total += n
	}
	sort.Slice(types, func(i, j int) bool { return im.Counts[types[i]] > im.Counts[types[j]] })

	fmt.Printf("imported %d messages into %s in %s (source tz %s, stored as UTC)\n", total, *dbPath, time.Since(start).Round(time.Millisecond), loc)
	for _, t := range types {
		fmt.Printf("  %-14s %d\n", t, im.Counts[t])
	}
	return nil
}

func runLinkMedia(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("link-media", flag.ExitOnError)
	root := fs.String("media", os.Getenv("CHAT_MEDIA_ROOT"), "media root directory (searched recursively)")
	dbPath := fs.String("db", env("CHAT_DB", "data/chat.db"), "SQLite database path")
	withHash := fs.Bool("hash", false, "also compute SHA-256 of every linked file (slow on large media)")
	fs.Parse(args)

	if *root == "" {
		return fmt.Errorf("--media or CHAT_MEDIA_ROOT is required")
	}
	if st, err := os.Stat(*root); err != nil || !st.IsDir() {
		return fmt.Errorf("media root %q is not a directory", *root)
	}

	db, err := store.Open(*dbPath)
	if err != nil {
		return err
	}
	defer db.Close()

	start := time.Now()
	res, err := media.Link(ctx, db, *root, *withHash)
	if err != nil {
		return err
	}
	fmt.Printf("scanned %d files (%d duplicate names ignored) in %s\n", res.Scanned, res.Duplicates, time.Since(start).Round(time.Millisecond))
	fmt.Printf("  linked  %d\n  missing %d\n  probed  %d (dimensions/duration)\n", res.Linked, res.Missing, res.Probed)
	if !res.FFprobe {
		fmt.Println("  note: ffprobe not found; video and audio have no dimensions/duration")
	}
	return nil
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
