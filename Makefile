# Optional local settings, e.g. CHAT_MEDIA_ROOT=/path/to/media (git-ignored).
-include .env.local
export

TXT   ?= chat-exported.txt
DB    ?= data/chat.db
MEDIA ?= $(CHAT_MEDIA_ROOT)
WEBUI := api/internal/webui/dist

.PHONY: import link-media dev api web-install web-build build dist test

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
	go build -o bin/chat-import ./importer/cmd/chat-import
	go build -o bin/chat-api ./api/cmd/chat-api

# arsip-chat: one self-installing binary per platform, for a home server or
# STB. Copy it over and run it; the first run sets everything up.
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
RELEASE := CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -X main.version=$(VERSION)"

dist: web-build
	GOOS=linux GOARCH=arm64 $(RELEASE) -o bin/arsip-chat-linux-arm64 ./api/cmd/arsip-chat
	GOOS=linux GOARCH=arm GOARM=7 $(RELEASE) -o bin/arsip-chat-linux-armv7 ./api/cmd/arsip-chat
	GOOS=linux GOARCH=amd64 $(RELEASE) -o bin/arsip-chat-linux-amd64 ./api/cmd/arsip-chat
	@ls -lh bin/arsip-chat-*

test:
	go test ./importer/... ./api/...
	cd web && bun run lint
