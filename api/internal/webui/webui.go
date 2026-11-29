// Package webui embeds the built frontend (web/ → dist/).
//
// `make build` runs the Vite build with this dist/ as its output directory.
// During development dist/ only holds a placeholder and the frontend is served
// by the Vite dev server instead.
package webui

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var dist embed.FS

// FS returns the built frontend, and false if no build has been embedded.
func FS() (fs.FS, bool) {
	sub, err := fs.Sub(dist, "dist")
	if err != nil {
		return nil, false
	}
	if _, err := fs.Stat(sub, "index.html"); err != nil {
		return nil, false
	}
	return sub, true
}
