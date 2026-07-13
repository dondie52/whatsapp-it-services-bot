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

INSERT INTO business_config (key, value) VALUES
  ('business_name', 'Bokas Tech'),
  ('greeting', 'Hello, welcome to Bokas Tech. I''m the Bokas Tech AI receptionist. How may I assist you today?'),
  ('handoff_keywords', 'human,agent,person,manager,speak to someone,talk to someone,real person'),
  ('business_hours', 'Mon-Fri 8AM-5PM'),
  ('service_area', 'Botswana and remote clients'),
  ('owner_notification_enabled', 'true')
ON CONFLICT (key) DO NOTHING;

-- Seed Bokas Tech FAQs
INSERT INTO faq_entries (question, answer, category, sort_order) VALUES
  ('What services does Bokas Tech offer?', 'Bokas Tech is a web, mobile app, and digital marketing agency in Botswana. Packages: Starter Website (from P2,000), Business Website Plus (from P5,000), Business System / Web App (from P8,000), and Business Automation & Marketing (from P12,000).', 'services', 1),
  ('What are Bokas Tech business hours?', 'Monday to Friday 8AM-5PM (Botswana time, Africa/Gaborone). Consultations outside hours can be arranged on request.', 'hours', 2),
  ('How do I book an appointment with Bokas Tech?', 'Tell the AI receptionist which package or project you need. We will offer open consultation slots and confirm your booking.', 'booking', 3),
  ('How do I speak to a Bokas Tech team member?', 'Ask to speak with a person at any time. A Bokas Tech employee will take over the conversation.', 'support', 4);
