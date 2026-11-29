# data

Generated SQLite database (`chat.db`) lives here. Everything in this folder
except this README is git-ignored.

Regenerate with `make import` from the repo root; link media afterwards with
`make link-media MEDIA=/path/to/media`.

The import also builds the full-text search index (`messages_fts`). A database
created before search existed needs one `make import` to get it.
