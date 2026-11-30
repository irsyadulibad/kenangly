# Optional local settings (git-ignored), e.g. CHAT_MEDIA_ROOT=/path/to/media,
# or CHAT_ADDR=127.0.0.1:8081 when another app already uses port 8080.
-include .env.local
export

TXT   ?= chat-exported.txt
DB    ?= data/chat.db
MEDIA ?= $(CHAT_MEDIA_ROOT)
WEBUI := api/internal/webui/dist

# Windows only runs binaries with an .exe suffix; go build -o doesn't add it.
ifeq ($(OS),Windows_NT)
EXE := .exe
endif

.PHONY: import link-media dev api web-install web-build build dist desktop desktop-dev test

# --- data -------------------------------------------------------------
import:
	go run ./importer/cmd/chat-import import --txt $(TXT) --db $(DB)

link-media:
	go run ./importer/cmd/chat-import link-media --media "$(MEDIA)" --db $(DB)

# --- development ------------------------------------------------------
dev: web-install            ## API + Vite dev server together
	cd web && bun run dev

api:                        ## API only
	go run ./api/cmd/chat-api --db $(DB) --media "$(MEDIA)"

web-install:
	cd web && bun install

# --- production -------------------------------------------------------
web-build: web-install
	cd web && bun run build
	touch $(WEBUI)/.gitkeep

build: web-build            ## single binaries in bin/, web UI embedded in chat-api
	go build -o bin/chat-import$(EXE) ./importer/cmd/chat-import
	go build -o bin/chat-api$(EXE) ./api/cmd/chat-api

# kenangly: one self-installing binary per platform, for a home server or
# STB. Copy it over and run it; the first run sets everything up.
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
RELEASE := CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -X main.version=$(VERSION)"

dist: web-build
	GOOS=linux GOARCH=arm64 $(RELEASE) -o bin/kenangly-linux-arm64 ./api/cmd/kenangly
	GOOS=linux GOARCH=arm GOARM=7 $(RELEASE) -o bin/kenangly-linux-armv7 ./api/cmd/kenangly
	GOOS=linux GOARCH=amd64 $(RELEASE) -o bin/kenangly-linux-amd64 ./api/cmd/kenangly
	GOOS=windows GOARCH=amd64 $(RELEASE) -o bin/kenangly-windows-amd64.exe ./api/cmd/kenangly
	GOOS=windows GOARCH=arm64 $(RELEASE) -o bin/kenangly-windows-arm64.exe ./api/cmd/kenangly
	@ls -lh bin/kenangly-*

# Kenangly Desktop (Wails) for this Linux machine: needs libgtk-3-dev and
# libwebkit2gtk-4.1-dev. Windows builds (with the .exe icon) come from the
# release workflow.
desktop: web-build
	go build -tags gtk3 -trimpath -ldflags="-s -w -X main.version=$(VERSION)" -o bin/kenangly-desktop ./api/cmd/kenangly-desktop

# The desktop app's content in a browser, without a window: http://127.0.0.1:8097
desktop-dev: web-build
	go run -tags gtk3 ./api/cmd/kenangly-desktop --dev-http 8097

test:
	go test ./importer/... ./api/...
	go test -tags gtk3 ./api/cmd/kenangly-desktop/...
	cd web && bun run lint
