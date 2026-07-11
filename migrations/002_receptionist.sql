-- Multi-channel receptionist: conversations by channel + appointments

-- Add channel identity columns
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS channel VARCHAR(20) NOT NULL DEFAULT 'whatsapp';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS external_id VARCHAR(255);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS email VARCHAR(255);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS thread_id VARCHAR(255);

-- Backfill external_id from phone for existing rows
UPDATE conversations SET external_id = phone WHERE external_id IS NULL;

-- Drop old unique on phone only; allow same person on different channels
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_phone_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_channel_external
  ON conversations (channel, external_id);

CREATE INDEX IF NOT EXISTS idx_conversations_email ON conversations (email);
CREATE INDEX IF NOT EXISTS idx_conversations_channel ON conversations (channel);

-- Appointments backed by Google Calendar
CREATE TABLE IF NOT EXISTS appointments (
  id SERIAL PRIMARY KEY,
  conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
  customer_name VARCHAR(255),
  phone VARCHAR(20),
  email VARCHAR(255),
  channel VARCHAR(20) NOT NULL DEFAULT 'whatsapp',
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  timezone VARCHAR(100) NOT NULL DEFAULT 'UTC',
  google_event_id VARCHAR(255),
  status VARCHAR(50) NOT NULL DEFAULT 'confirmed',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_appointments_starts ON appointments(starts_at);
CREATE INDEX IF NOT EXISTS idx_appointments_status ON appointments(status);
CREATE INDEX IF NOT EXISTS idx_appointments_conversation ON appointments(conversation_id);

-- Receptionist booking defaults
INSERT INTO business_config (key, value) VALUES
  ('timezone', 'America/New_York'),
  ('slot_duration_minutes', '60'),
  ('booking_days_ahead', '14'),
  ('google_refresh_token', ''),
  ('google_connected_email', ''),
  ('gmail_watch_label', 'INBOX')
ON CONFLICT (key) DO NOTHING;
