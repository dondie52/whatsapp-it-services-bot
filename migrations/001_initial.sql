-- Conversations: one per customer phone number
CREATE TABLE IF NOT EXISTS conversations (
  id SERIAL PRIMARY KEY,
  phone VARCHAR(20) NOT NULL UNIQUE,
  customer_name VARCHAR(255),
  stage VARCHAR(50) NOT NULL DEFAULT 'greet',
  bot_paused BOOLEAN NOT NULL DEFAULT FALSE,
  qualification JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Messages: full chat history
CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  direction VARCHAR(10) NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  content TEXT NOT NULL,
  wa_message_id VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);

-- Leads: qualified customers ready for follow-up
CREATE TABLE IF NOT EXISTS leads (
  id SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  customer_name VARCHAR(255),
  phone VARCHAR(20) NOT NULL,
  issue_description TEXT,
  device_type VARCHAR(100),
  urgency VARCHAR(50),
  service_type VARCHAR(100),
  preferred_time VARCHAR(255),
  status VARCHAR(50) NOT NULL DEFAULT 'new',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);

-- FAQ entries: editable knowledge base
CREATE TABLE IF NOT EXISTS faq_entries (
  id SERIAL PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  category VARCHAR(100) DEFAULT 'general',
  sort_order INTEGER DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Business config: key-value settings
CREATE TABLE IF NOT EXISTS business_config (
  key VARCHAR(100) PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed business config
INSERT INTO business_config (key, value) VALUES
  ('business_name', 'IT Support Pro'),
  ('greeting', 'Hi! Welcome to IT Support Pro. I''m here to help with your tech needs. What can I assist you with today?'),
  ('handoff_keywords', 'human,agent,person,manager,speak to someone,talk to someone,real person'),
  ('business_hours', 'Mon-Fri 8AM-6PM, Sat 9AM-1PM'),
  ('service_area', 'City-wide with remote support available'),
  ('owner_notification_enabled', 'true')
ON CONFLICT (key) DO NOTHING;

-- Seed IT services FAQs
INSERT INTO faq_entries (question, answer, category, sort_order) VALUES
  ('What services do you offer?', 'We offer PC/laptop repair, virus removal, data recovery, network setup, software installation, hardware upgrades, and remote IT support.', 'services', 1),
  ('How much do you charge?', 'Diagnostics start at $49. Hourly rates are $75/hr for on-site and $60/hr for remote support. Final quotes are provided after assessment.', 'pricing', 2),
  ('Do you offer remote support?', 'Yes! We can fix many issues remotely via screen sharing. Remote support is $60/hr and available Mon-Sat.', 'services', 3),
  ('What are your business hours?', 'Monday to Friday 8AM-6PM, Saturday 9AM-1PM. Emergency support available on request.', 'hours', 4),
  ('How long does a typical repair take?', 'Simple fixes: same day. Hardware repairs: 1-3 business days. Data recovery: 2-5 business days depending on complexity.', 'general', 5),
  ('Do you offer warranties?', 'Yes, all repairs come with a 30-day warranty. Parts carry manufacturer warranty.', 'policies', 6),
  ('What payment methods do you accept?', 'We accept cash, card, mobile money, and bank transfer.', 'pricing', 7),
  ('Can you recover deleted files?', 'Yes, we offer data recovery services. Success depends on the situation — we assess first before proceeding.', 'services', 8);
