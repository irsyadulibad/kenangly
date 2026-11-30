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

## Run on a home server or STB (kenangly)

Download a binary from the repository's Releases page, or build them with
`make dist` (`bin/kenangly-linux-{arm64,armv7,amd64}` and
`bin/kenangly-windows-{amd64,arm64}.exe`): the whole archive (importer,
server, web UI) in one static file. Check the device with `uname -m`
(`aarch64` → arm64; `armv7l` or a 32-bit userland → armv7).

Releases come from `.github/workflows/release.yml`: push a tag such as
`v1.0.0` (or run it from the Actions tab) and it tests on Linux and
Windows, builds every platform with the web UI embedded, and publishes the
binaries with `SHA256SUMS.txt`.

On Windows, double-click the `.exe`: the same setup runs in its window and
data goes to `%LOCALAPPDATA%\Kenangly`. There is no background service
there; keep the window open while using the archive.

The setup also asks which sender is you, so your messages are on the right
(each browser can still switch in the settings). For `make api`, set
`CHAT_ME` (and `CHAT_EXPORTER` for `make import`) in `.env.local`.

Copy the binary and the WhatsApp export (the `.zip` from "Ekspor chat" with
media, a folder with the `.txt` and media, or a finished `chat.db`) to the
device, then run it in a terminal there:

    chmod +x kenangly-linux-arm64
    ./kenangly-linux-arm64

The first run asks where the export is, who exported it and from which
timezone, a PIN and a port. It imports the chat (a zip is unpacked into the
data folder), then offers to install a systemd service so the archive starts
with the device; sudo asks for your password for that step. It finally prints
the addresses to open. Running it again just serves (or says it's already
running as a service).

- Data lives in `~/.local/share/kenangly` (`/var/lib/kenangly` as root),
  or wherever `--data` / `CHAT_DATA_DIR` points. `config.json` there (mode
  0600) holds the settings; the PIN only as a salted PBKDF2 hash.
- `kenangly import <export>` loads a newer export and restarts the service;
  `kenangly pin` changes or removes the PIN; `kenangly status` shows the
  settings and addresses; `kenangly help` lists everything.
- Where it listens (asked during setup): every network, this device only
  (`127.0.0.1`, behind `tailscale serve` or a reverse proxy), or one IP, on
  any port. Change it later with `kenangly address` (asks), or directly:
  `kenangly address --host 127.0.0.1 --port 9000`.
- Upgrading: copy the new binary over and run `sudo ./kenangly-linux-arm64
  service install`; it replaces `/usr/local/bin/kenangly` and restarts.
- The service runs as the data folder's owner. Logs: `journalctl -u kenangly`.
- From outside the house: `sudo tailscale serve --bg 8080` gives an https
  address on your tailnet, without opening router ports.

`chat-api` and `chat-import` stay as they were for development (`make api`).

## Desktop app (Kenangly Desktop)

`api/cmd/kenangly-desktop` is the same archive in its own window (Wails v3:
WebView2 on Windows, WebKitGTK on Linux), for people who'd rather click than
type. It is its own Go module so the CLI never pulls in Wails.

- First run: a setup screen picks the export with the system file dialog,
  asks which sender is you, who exported it and from which timezone, shows
  the import's progress, then offers a PIN.
- Settings → Aplikasi desktop: "Buka dari HP" lets phones on the same WiFi
  open it (PIN required; addresses and a QR code are shown). While that is
  on, closing the window keeps Kenangly in the tray. "Perbarui chat" loads a
  newer export.
- The window talks to the archive in-process; its PIN session lives in
  memory, so restarting the app locks it. `/api/desktop/*` (setup and
  settings) exists only inside the window, never on the phone port.
- It uses the CLI's data folder and config, so both work on one computer.

Build for this Linux machine with `make desktop` (needs `libgtk-3-dev` and
`libwebkit2gtk-4.1-dev`). `make desktop-dev` serves the window's content at
http://127.0.0.1:8097 for working on it in a browser (file dialogs answer
from `KENANGLY_DEV_PICK_FILE` / `KENANGLY_DEV_PICK_FOLDER` there). Windows
builds, with the `.exe` icon and manifest from `winres/winres.json`, come
from the release workflow.
