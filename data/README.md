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

## Run on a home server or STB (arsip-chat)

`make dist` builds `bin/arsip-chat-linux-{arm64,armv7,amd64}`: the whole
archive (importer, server, web UI) in one static file. Check the device with
`uname -m` (`aarch64` → arm64; `armv7l` or a 32-bit userland → armv7).

Copy the binary and the WhatsApp export (the `.zip` from "Ekspor chat" with
media, a folder with the `.txt` and media, or a finished `chat.db`) to the
device, then run it in a terminal there:

    chmod +x arsip-chat-linux-arm64
    ./arsip-chat-linux-arm64

The first run asks where the export is, who exported it and from which
timezone, a PIN and a port. It imports the chat (a zip is unpacked into the
data folder), then offers to install a systemd service so the archive starts
with the device; sudo asks for your password for that step. It finally prints
the addresses to open. Running it again just serves (or says it's already
running as a service).

- Data lives in `~/.local/share/arsip-chat` (`/var/lib/arsip-chat` as root),
  or wherever `--data` / `CHAT_DATA_DIR` points. `config.json` there (mode
  0600) holds the settings; the PIN only as a salted PBKDF2 hash.
- `arsip-chat import <export>` loads a newer export and restarts the service;
  `arsip-chat pin` changes or removes the PIN; `arsip-chat status` shows the
  settings and addresses; `arsip-chat help` lists everything.
- Upgrading: copy the new binary over and run `sudo ./arsip-chat-linux-arm64
  service install`; it replaces `/usr/local/bin/arsip-chat` and restarts.
- The service runs as the data folder's owner. Logs: `journalctl -u arsip-chat`.
- From outside the house: `sudo tailscale serve --bg 8080` gives an https
  address on your tailnet, without opening router ports.

`chat-api` and `chat-import` stay as they were for development (`make api`).
