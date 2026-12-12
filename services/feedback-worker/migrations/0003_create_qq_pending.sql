CREATE TABLE qq_pending (
  sender_hash TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  draft TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL
);
