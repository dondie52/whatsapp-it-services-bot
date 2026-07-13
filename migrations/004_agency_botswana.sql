-- Agency defaults: Botswana timezone + package FAQs

UPDATE business_config SET value = 'Africa/Gaborone' WHERE key = 'timezone';
UPDATE business_config SET value = 'Mon-Fri 8AM-5PM' WHERE key = 'business_hours';
UPDATE business_config SET value = 'Botswana and remote clients' WHERE key = 'service_area';

INSERT INTO business_config (key, value) VALUES
  ('timezone', 'Africa/Gaborone'),
  ('business_hours', 'Mon-Fri 8AM-5PM'),
  ('service_area', 'Botswana and remote clients')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

-- Refresh core service FAQ copy for the agency (not repair shop)
UPDATE faq_entries
SET answer = 'Bokas Tech is a web, mobile app, and digital marketing agency in Botswana. Packages: Starter Website (from P2,000), Business Website Plus (from P5,000), Business System / Web App (from P8,000), and Business Automation & Marketing (from P12,000).',
    category = 'services'
WHERE question = 'What services does Bokas Tech offer?';

UPDATE faq_entries
SET answer = 'Monday to Friday 8AM-5PM (Botswana time, Africa/Gaborone). Consultations outside hours can be arranged on request.',
    category = 'hours'
WHERE question = 'What are Bokas Tech business hours?';

UPDATE faq_entries
SET answer = 'Tell the AI receptionist which package or project you need. We will offer open consultation slots and confirm your booking.',
    category = 'booking'
WHERE question = 'How do I book an appointment with Bokas Tech?';

INSERT INTO faq_entries (question, answer, category, sort_order)
SELECT 'What is included in the Starter Website package?',
       'Starter Website (P2,000): 1-5 pages, mobile responsive, contact form, basic SEO, about 7-day delivery, plus marketing and domain support as listed on our quote sheet.',
       'services',
       5
WHERE NOT EXISTS (
  SELECT 1 FROM faq_entries WHERE question = 'What is included in the Starter Website package?'
);

INSERT INTO faq_entries (question, answer, category, sort_order)
SELECT 'What is included in Business Website Plus?',
       'Business Website Plus (P5,000, most popular): up to 10 pages, photo gallery, WhatsApp chat widget, advanced SEO, Google Maps, about 14-day delivery, plus marketing and domain.',
       'services',
       6
WHERE NOT EXISTS (
  SELECT 1 FROM faq_entries WHERE question = 'What is included in Business Website Plus?'
);
