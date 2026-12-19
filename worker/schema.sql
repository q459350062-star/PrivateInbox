CREATE TABLE IF NOT EXISTS inbox_numbers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone_number TEXT NOT NULL UNIQUE,
  label TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS inbox_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_message_id TEXT NOT NULL UNIQUE,
  inbox_number TEXT NOT NULL REFERENCES inbox_numbers(phone_number) ON DELETE CASCADE,
  from_number TEXT NOT NULL,
  body TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS inbox_messages_received_idx ON inbox_messages(received_at DESC);
CREATE INDEX IF NOT EXISTS inbox_messages_number_idx ON inbox_messages(inbox_number, received_at DESC);
CREATE TABLE IF NOT EXISTS login_limits (
  ip TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
\nCREATE TABLE IF NOT EXISTS inbox_sessions (\n  sid TEXT PRIMARY KEY,\n  expires_at INTEGER NOT NULL\n);\nCREATE INDEX IF NOT EXISTS inbox_sessions_expiry_idx ON inbox_sessions(expires_at);\n