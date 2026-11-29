CREATE TABLE IF NOT EXISTS attachments (
  id         INTEGER PRIMARY KEY,
  filename   TEXT NOT NULL UNIQUE,  -- name as written in the export
  kind       TEXT NOT NULL,         -- sticker, image, voice, video, audio, document, contact
  rel_path   TEXT,                  -- relative to the media root, NULL until linked
  mime_type  TEXT,
  size_bytes INTEGER,
  sha256     TEXT,
  meta       TEXT,                  -- JSON for kind-specific data (duration, resolution, ...)
  linked_at  TEXT
);

CREATE TABLE IF NOT EXISTS messages (
  id            INTEGER PRIMARY KEY,
  seq           INTEGER NOT NULL UNIQUE,  -- order in the export file
  sent_at       TEXT NOT NULL,            -- UTC, RFC 3339 ("2024-10-08T13:17:00Z"); source has no seconds
  sender        TEXT,                     -- NULL for system messages
  type          TEXT NOT NULL,
  body          TEXT,
  attachment_id INTEGER REFERENCES attachments(id),
  is_edited     INTEGER NOT NULL DEFAULT 0,
  is_omitted    INTEGER NOT NULL DEFAULT 0,
  is_view_once  INTEGER NOT NULL DEFAULT 0,
  latitude      REAL,
  longitude     REAL,
  event         TEXT,                     -- system messages: blocked, unblocked, pinned, ...
  actor         TEXT,                     -- who performed a system action / deletion
  raw           TEXT NOT NULL             -- original line(s), for re-parsing
);

CREATE INDEX IF NOT EXISTS idx_messages_sent_at ON messages(sent_at);
CREATE INDEX IF NOT EXISTS idx_messages_type ON messages(type);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender);
CREATE INDEX IF NOT EXISTS idx_messages_attachment ON messages(attachment_id);

-- Full-text index over message text and captions. External content: the text
-- lives in messages.body and is only indexed here; filled by the importer.
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  body,
  content = 'messages',
  content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2'
);
