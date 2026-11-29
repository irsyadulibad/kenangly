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
