// Command kenangly-desktop is Kenangly as a desktop app (Wails): the same
// archive in its own window, set up by clicking instead of typing, and
// optionally opened from phones on the same WiFi. It shares the data folder
// with the kenangly CLI.
package main

import (
	_ "embed"
	"flag"
	"log"
	"net/http"
	_ "time/tzdata" // timezones without system zoneinfo (Windows)

	"github.com/irsyadulibad/kenangly/api/internal/archive"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// version is set at build time: -ldflags "-X main.version=…".
var version = "dev"

var (
	//go:embed assets/icon.png
	appIcon []byte
	//go:embed assets/tray.png
	trayIcon []byte
)

func main() {
	data := flag.String("data", archive.DefaultDataDir(), "data folder (shared with the kenangly CLI)")
	devHTTP := flag.String("dev-http", "", "development: serve the window's content on this 127.0.0.1 port instead of opening a window")
	flag.Parse()

	d, err := newDesktop(archive.ExpandPath(*data))
	if err != nil {
		log.Fatal(err)
	}
	if *devHTTP != "" {
		addr := "127.0.0.1:" + *devHTTP
		log.Printf("dev: http://%s (no window; file dialogs unavailable)", addr)
		d.autoShare()
		log.Fatal(http.ListenAndServe(addr, d))
	}

	a := application.New(application.Options{
		Name:        "Kenangly",
		Description: "Arsip chat WhatsApp kalian",
		Icon:        appIcon,
		Assets:      application.AssetOptions{Handler: d, DisableLogging: true},
		// WebKit keeps its own data in ~/.local/share/<ProgramName>: not ours.
		Linux: application.LinuxOptions{ProgramName: "kenangly-desktop"},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID:               "id.kenangly.desktop",
			OnSecondInstanceLaunch: func(application.SecondInstanceData) { d.showWindow() },
		},
		OnShutdown: d.shutdown,
	})
	d.app = a
	d.win = a.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Kenangly",
		Width:            1120,
		Height:           780,
		MinWidth:         380,
		MinHeight:        560,
		URL:              "/",
		BackgroundColour: application.NewRGB(17, 27, 33),
		Linux:            application.LinuxWindow{Icon: appIcon},
	})
	// Closing the window quits, unless phones are using the archive: then
	// it waits in the tray.
	d.win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if d.sharing() {
			e.Cancel()
			d.hideToTray()
		}
	})
	d.autoShare()

	if err := a.Run(); err != nil {
		log.Fatal(err)
	}
}
