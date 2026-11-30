// Command kenangly is the whole chat archive in one file: the first run asks a
// few questions (where the WhatsApp export is, a PIN, a port), imports the
// chat and offers to start with the device; later runs just serve it.
//
//	kenangly                  set up if needed, then run
//	kenangly import FILE      load a newer export
//	kenangly service install  run in the background with systemd
package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"
	_ "time/tzdata" // timezones without system zoneinfo (small devices)

	"github.com/irsyadulibad/kenangly/api/internal/app"
	"github.com/irsyadulibad/kenangly/api/internal/archive"
)

// version is set at build time: -ldflags "-X main.version=…".
var version = "dev"

const usage = `Kenangly · arsip chat WhatsApp kalian dalam satu file

Pemakaian:
  kenangly                    persiapan pertama kalau belum, lalu jalankan
  kenangly setup              ulangi persiapan (impor ulang, PIN, port)
  kenangly import <lokasi>    perbarui chat dari ekspor baru (.zip, folder, .txt)
  kenangly pin                ganti atau hapus PIN
  kenangly address            ubah host & port (--host, --port)
  kenangly status             lihat pengaturan dan alamat
  kenangly service install    jalan di latar belakang & saat perangkat menyala
  kenangly service uninstall  hentikan dan hapus service
  kenangly serve              jalankan server saja (dipakai oleh service)
  kenangly version

Opsi semua perintah:
  --data <folder>   folder data (bawaan: %s)
`

func main() {
	cmd, args := splitCommand(os.Args[1:])
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	err := dispatch(ctx, cmd, args)
	if errors.Is(err, flag.ErrHelp) {
		return
	}
	if errors.Is(err, errNoTTY) {
		err = fmt.Errorf("belum dipersiapkan. Jalankan `%s` langsung di terminal untuk persiapan pertama", archive.AppName)
	}
	if err != nil && ctx.Err() == nil {
		fmt.Fprintf(os.Stderr, "%s %v\n", red("galat:"), err)
		pauseBeforeExit()
		os.Exit(1)
	}
}

func dispatch(ctx context.Context, cmd string, args []string) error {
	switch cmd {
	case "help", "-h", "--help":
		fmt.Printf(usage, archive.DefaultDataDir())
		return nil
	case "version", "--version":
		fmt.Println(archive.AppName, version)
		return nil
	case "address":
		return runAddress(args)
	case "service":
		if len(args) == 0 {
			return errors.New("pakai `service install` atau `service uninstall`")
		}
		sub := args[0]
		dir, _, err := flags("service "+sub, args[1:])
		if err != nil {
			return err
		}
		switch sub {
		case "install":
			return installService(dir)
		case "uninstall":
			return uninstallService()
		}
		return fmt.Errorf("perintah service tidak dikenal: %s", sub)
	}

	dir, rest, err := flags(cmd, args)
	if err != nil {
		return err
	}
	switch cmd {
	case "":
		return runDefault(ctx, dir)
	case "setup":
		cfg, err := setup(ctx, dir)
		if err != nil {
			return err
		}
		return launch(ctx, dir, cfg)
	case "serve":
		cfg, err := needConfig(dir)
		if err != nil {
			return err
		}
		return serve(ctx, dir, cfg, false)
	case "import":
		if len(rest) != 1 {
			return errors.New("pemakaian: kenangly import <lokasi ekspor>")
		}
		return runImport(ctx, dir, rest[0])
	case "pin":
		return runPIN(dir)
	case "status":
		return runStatus(dir)
	}
	return fmt.Errorf("perintah tidak dikenal: %s (lihat `%s help`)", cmd, archive.AppName)
}

// splitCommand takes out the command word, wherever it is: "--data X
// import f.zip" works like "import f.zip --data X".
func splitCommand(args []string) (string, []string) {
	for i := 0; i < len(args); i++ {
		a := args[i]
		switch {
		case a == "--data" || a == "-data":
			i++ // its value
		case strings.HasPrefix(a, "-"):
		default:
			return a, append(append([]string{}, args[:i]...), args[i+1:]...)
		}
	}
	return "", args
}

// flags parses --data (anywhere) and returns the remaining arguments.
func flags(name string, args []string) (string, []string, error) {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	data := fs.String("data", archive.DefaultDataDir(), "folder data")
	fs.Usage = func() { fmt.Printf(usage, archive.DefaultDataDir()) }
	var rest []string
	for {
		if err := fs.Parse(args); err != nil {
			return "", nil, err
		}
		if fs.NArg() == 0 {
			break
		}
		rest = append(rest, fs.Arg(0))
		args = fs.Args()[1:]
	}
	return archive.ExpandPath(*data), rest, nil
}

func needConfig(dir string) (*archive.Config, error) {
	cfg, err := archive.LoadConfig(dir)
	if err != nil {
		return nil, err
	}
	if cfg == nil {
		return nil, errNoTTY
	}
	return cfg, nil
}

// runDefault: set up on the first run; afterwards serve, or say where it
// already runs.
func runDefault(ctx context.Context, dir string) error {
	cfg, err := archive.LoadConfig(dir)
	if err != nil {
		return err
	}
	if cfg == nil {
		if cfg, err = setup(ctx, dir); err != nil {
			return err
		}
		return launch(ctx, dir, cfg)
	}
	if serviceActive() {
		fmt.Printf("%s sudah berjalan di latar belakang.\n", bold("Kenangly"))
		printURLs(cfg.Addr)
		fmt.Println()
		note("Perintah lain: %s help", archive.AppName)
		return nil
	}
	return serve(ctx, dir, cfg, true)
}

// launch starts the freshly set up archive: as a service when the device
// has systemd and the user wants it, else right here.
func launch(ctx context.Context, dir string, cfg *archive.Config) error {
	if hasSystemd() {
		if serviceInstalled() {
			restartIfRunning()
			printURLs(cfg.Addr)
			return nil
		}
		fmt.Println()
		bg, err := confirm("Jalankan di latar belakang & otomatis saat perangkat menyala?", true)
		if err != nil {
			return err
		}
		if bg {
			if err := asRoot("service", "install", "--data", dir); err == nil {
				return nil
			}
			warn("Service tidak terpasang; dijalankan di terminal ini saja")
		}
	}
	return serve(ctx, dir, cfg, true)
}

func serve(ctx context.Context, dir string, cfg *archive.Config, foreground bool) error {
	return app.Serve(ctx, app.Options{
		DB:        archive.DBPath(dir),
		Media:     cfg.Media,
		Addr:      cfg.Addr,
		PINHash:   cfg.PIN,
		LockAfter: cfg.LockAfterDuration(),
		Me:        cfg.Me,
		Ready: func(i app.Info) {
			if !foreground {
				log.Printf("%s %s listening on %s (data=%s, media=%v, web=%v, pin lock=%v)", archive.AppName, version, i.Addr, dir, i.Media, i.Web, i.PINLock)
				return
			}
			fmt.Printf("\n%s berjalan.\n", bold("Kenangly"))
			printURLs(cfg.Addr)
			fmt.Println()
			note("Tekan Ctrl+C untuk berhenti.")
			fmt.Println()
		},
	})
}

func runImport(ctx context.Context, dir, path string) error {
	cfg, err := needConfig(dir)
	if err != nil {
		return err
	}
	src, err := archive.ResolveSource(path)
	if err != nil {
		return err
	}
	if err := loadChat(ctx, dir, cfg, src, false); err != nil {
		return err
	}
	if err := archive.SaveConfig(dir, cfg); err != nil {
		return err
	}
	restartIfRunning()
	return nil
}

// runAddress changes where the archive listens: with --host/--port, or by
// asking.
func runAddress(args []string) error {
	fs := flag.NewFlagSet("address", flag.ContinueOnError)
	data := fs.String("data", archive.DefaultDataDir(), "folder data")
	hostFlag := fs.String("host", "", `alamat IP; "0.0.0.0" untuk semua jaringan, "127.0.0.1" hanya perangkat ini`)
	portFlag := fs.Int("port", 0, "port")
	if err := fs.Parse(args); err != nil {
		return err
	}
	set := map[string]bool{}
	fs.Visit(func(f *flag.Flag) { set[f.Name] = true })

	dir := archive.ExpandPath(*data)
	cfg, err := needConfig(dir)
	if err != nil {
		return err
	}
	current := cfg.Addr
	if set["host"] || set["port"] {
		host, port := archive.SplitAddr(cfg.Addr)
		if set["host"] {
			if host, err = archive.NormalizeHost(*hostFlag); err != nil {
				return err
			}
		}
		if set["port"] {
			if *portFlag < 1 || *portFlag > 65535 {
				return errors.New("port harus angka 1–65535")
			}
			port = *portFlag
		}
		addr := archive.JoinAddr(host, port)
		if why := checkAddr(addr, current); why != "" {
			return errors.New(why)
		}
		cfg.Addr = addr
	} else {
		if !interactive() {
			return errors.New("pakai --host dan/atau --port, atau jalankan di terminal")
		}
		if err := askAddress(cfg, current); err != nil {
			return err
		}
	}
	if err := archive.SaveConfig(dir, cfg); err != nil {
		return err
	}
	ok("Alamat disimpan: %s", archive.DescribeAddr(cfg.Addr))
	restartIfRunning()
	printURLs(cfg.Addr)
	return nil
}

func runPIN(dir string) error {
	cfg, err := needConfig(dir)
	if err != nil {
		return err
	}
	if !interactive() {
		return errors.New("ganti PIN butuh terminal interaktif")
	}
	if err := askNewPIN(cfg, cfg.PIN != nil); err != nil {
		return err
	}
	if err := archive.SaveConfig(dir, cfg); err != nil {
		return err
	}
	restartIfRunning()
	return nil
}

func runStatus(dir string) error {
	cfg, err := needConfig(dir)
	if err != nil {
		return err
	}
	fmt.Printf("%s %s\n", bold("Kenangly"), dim(version))
	row := func(k, v string) { fmt.Printf("  %-9s %s\n", k, v) }
	row("Data", dir)
	row("Config", archive.ConfigPath(dir)+dim(" · PIN hanya disimpan sebagai hash"))
	row("Alamat", archive.DescribeAddr(cfg.Addr))
	if db, err := sql.Open("sqlite", "file:"+archive.DBPath(dir)+"?mode=ro"); err == nil {
		var n int
		var last sql.NullString
		if db.QueryRow(`SELECT count(*), max(sent_at) FROM messages`).Scan(&n, &last) == nil {
			v := num(n) + " pesan"
			if last.Valid && len(last.String) >= 10 {
				v += dim(" · terakhir " + last.String[:10])
			}
			row("Chat", v)
		}
		db.Close()
	}
	row("Media", map[bool]string{true: cfg.Media, false: dim("tidak ada")}[cfg.Media != ""])
	row("PIN", map[bool]string{true: "aktif" + dim(" · kunci lagi setelah "+humanDuration(cfg.LockAfterDuration())), false: dim("tidak dipakai")}[cfg.PIN != nil])
	svc := dim("tidak terpasang")
	switch {
	case serviceActive():
		svc = green("berjalan")
	case serviceInstalled():
		svc = red("terpasang tapi tidak berjalan") + dim(" · journalctl -u "+archive.AppName)
	}
	row("Service", svc)
	printURLs(cfg.Addr)
	return nil
}
