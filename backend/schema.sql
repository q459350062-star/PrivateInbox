CREATE TABLE IF NOT EXISTS inbox_numbers (
  id BIGSERIAL PRIMARY KEY,
  phone_number TEXT NOT NULL UNIQUE,
  label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inbox_messages (
  id BIGSERIAL PRIMARY KEY,
  provider_message_id TEXT NOT NULL UNIQUE,
  inbox_number TEXT NOT NULL REFERENCES inbox_numbers(phone_number) ON DELETE CASCADE,
  from_number TEXT NOT NULL,
  body TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS inbox_messages_received_idx
  ON inbox_messages(received_at DESC);
CREATE INDEX IF NOT EXISTS inbox_messages_number_idx
  ON inbox_messages(inbox_number, received_at DESC);
