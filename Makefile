TXT   ?= chat-exported.txt
DB    ?= data/chat.db
MEDIA ?= $(CHAT_MEDIA_ROOT)

.PHONY: import link-media test build

import:
	go run ./importer/cmd/chat-import import --txt $(TXT) --db $(DB)

link-media:
	go run ./importer/cmd/chat-import link-media --media "$(MEDIA)" --db $(DB)

test:
	go test ./importer/...

build:
	go build -o bin/chat-import ./importer/cmd/chat-import
