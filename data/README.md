# data

Generated SQLite database (`chat.db`) lives here. Everything in this folder
except this README is git-ignored.

Regenerate with `make import` from the repo root; link media afterwards with
`make link-media MEDIA=/path/to/media`. It also records image size and, when
ffprobe is installed, video size and audio/video duration (attachments.meta).

The import also builds the full-text search index (`messages_fts`). A database
created before search existed needs one `make import` to get it.

The media folder stays wherever it is. Put its path in a git-ignored
`.env.local` at the repo root and both `make` and `bun run dev` pick it up:

    CHAT_MEDIA_ROOT=/path/to/WhatsApp Chat with …

## PIN lock

To require a PIN before anything is shown (recommended when the app is
reachable from outside your home network), add it to `.env.local` too:

    CHAT_PIN=123456          # 4–64 characters; all digits shows a keypad
    CHAT_LOCK_AFTER=30m      # optional: ask again after this long unused

The PIN protects `/api` and `/media` on the server, not just the screen.
Five wrong PINs block logins for 30 seconds, doubling each time after that.
Sessions end when the server restarts.

## Install on a phone (PWA)

Open the app in the phone's browser and choose "Add to Home screen"
("Tambahkan ke Layar Utama"). It then opens full screen with its own icon.
Offline caching of the app shell only works over https (for example
`tailscale serve`); over plain http on the LAN it still installs and runs.
