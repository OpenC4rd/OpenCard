CREATE TABLE qq_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  sender_hash TEXT NOT NULL,
  source TEXT NOT NULL,
  issue_number INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
