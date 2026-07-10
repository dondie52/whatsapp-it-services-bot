import { config } from '../config';
import { query, queryOne } from './pool';
import { memory, initMemoryStore } from './memory';

export type ConversationStage =
  | 'greet'
  | 'qualify'
  | 'answer'
  | 'book'
  | 'confirm'
  | 'handoff'
  | 'closed';

export interface Conversation {
  id: number;
  phone: string;
  customer_name: string | null;
  stage: ConversationStage;
  bot_paused: boolean;
  qualification: Record<string, string>;
  created_at: Date;
  updated_at: Date;
}

export interface Message {
  id: number;
  conversation_id: number;
  direction: 'inbound' | 'outbound';
  content: string;
  wa_message_id: string | null;
  created_at: Date;
}

export interface Lead {
  id: number;
  conversation_id: number;
  customer_name: string | null;
  phone: string;
  issue_description: string | null;
  device_type: string | null;
  urgency: string | null;
  service_type: string | null;
  preferred_time: string | null;
  status: string;
  created_at: Date;
}

export interface FaqEntry {
  id: number;
  question: string;
  answer: string;
  category: string;
  sort_order: number;
  active: boolean;
}

function useMemory(): boolean {
  return !config.databaseUrl;
}

export function ensureStoreReady(): void {
  if (useMemory()) initMemoryStore();
}

export async function getOrCreateConversation(phone: string): Promise<Conversation> {
  if (useMemory()) return memory.getOrCreateConversation(phone);

  const existing = await queryOne<Conversation>(
    'SELECT * FROM conversations WHERE phone = $1',
    [phone]
  );
  if (existing) {
    if (typeof existing.qualification === 'string') {
      existing.qualification = JSON.parse(existing.qualification as unknown as string);
    }
    return existing;
  }

  const rows = await query<Conversation>(
    `INSERT INTO conversations (phone) VALUES ($1) RETURNING *`,
    [phone]
  );
  return rows[0];
}

export async function updateConversation(
  id: number,
  updates: Partial<{
    stage: ConversationStage;
    customer_name: string;
    bot_paused: boolean;
    qualification: Record<string, string>;
  }>
): Promise<Conversation> {
  if (useMemory()) return memory.updateConversation(id, updates);

  const sets: string[] = ['updated_at = NOW()'];
  const params: unknown[] = [];
  let i = 1;

  if (updates.stage !== undefined) {
    sets.push(`stage = $${i++}`);
    params.push(updates.stage);
  }
  if (updates.customer_name !== undefined) {
    sets.push(`customer_name = $${i++}`);
    params.push(updates.customer_name);
  }
  if (updates.bot_paused !== undefined) {
    sets.push(`bot_paused = $${i++}`);
    params.push(updates.bot_paused);
  }
  if (updates.qualification !== undefined) {
    sets.push(`qualification = $${i++}`);
    params.push(JSON.stringify(updates.qualification));
  }

  params.push(id);
  const rows = await query<Conversation>(
    `UPDATE conversations SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
    params
  );
  const row = rows[0];
  if (typeof row.qualification === 'string') {
    row.qualification = JSON.parse(row.qualification as unknown as string);
  }
  return row;
}

export async function saveMessage(
  conversationId: number,
  direction: 'inbound' | 'outbound',
  content: string,
  waMessageId?: string
): Promise<Message> {
  if (useMemory()) return memory.saveMessage(conversationId, direction, content, waMessageId);

  const rows = await query<Message>(
    `INSERT INTO messages (conversation_id, direction, content, wa_message_id)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [conversationId, direction, content, waMessageId ?? null]
  );
  return rows[0];
}

export async function getRecentMessages(
  conversationId: number,
  limit = 20
): Promise<Message[]> {
  if (useMemory()) return memory.getRecentMessages(conversationId, limit);

  return query<Message>(
    `SELECT * FROM messages WHERE conversation_id = $1
     ORDER BY created_at DESC LIMIT $2`,
    [conversationId, limit]
  );
}

export async function getActiveFaqs(): Promise<FaqEntry[]> {
  if (useMemory()) return memory.getActiveFaqs();
  return query<FaqEntry>(
    'SELECT * FROM faq_entries WHERE active = TRUE ORDER BY sort_order, id'
  );
}

export async function getBusinessConfig(key: string): Promise<string | null> {
  if (useMemory()) return memory.getBusinessConfig(key);
  const row = await queryOne<{ value: string }>(
    'SELECT value FROM business_config WHERE key = $1',
    [key]
  );
  return row?.value ?? null;
}

export async function getAllBusinessConfig(): Promise<Record<string, string>> {
  if (useMemory()) return memory.getAllBusinessConfig();
  const rows = await query<{ key: string; value: string }>(
    'SELECT key, value FROM business_config'
  );
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function setBusinessConfig(key: string, value: string): Promise<void> {
  if (useMemory()) {
    memory.setBusinessConfig(key, value);
    return;
  }
  await query(
    `INSERT INTO business_config (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()`,
    [key, value]
  );
}

export async function createLead(data: {
  conversation_id: number;
  customer_name?: string;
  phone: string;
  issue_description?: string;
  device_type?: string;
  urgency?: string;
  service_type?: string;
  preferred_time?: string;
}): Promise<Lead> {
  if (useMemory()) return memory.createLead(data);

  const rows = await query<Lead>(
    `INSERT INTO leads (conversation_id, customer_name, phone, issue_description,
      device_type, urgency, service_type, preferred_time)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [
      data.conversation_id,
      data.customer_name ?? null,
      data.phone,
      data.issue_description ?? null,
      data.device_type ?? null,
      data.urgency ?? null,
      data.service_type ?? null,
      data.preferred_time ?? null,
    ]
  );
  return rows[0];
}

export async function getLeads(status?: string): Promise<Lead[]> {
  if (useMemory()) return memory.getLeads(status);
  if (status) {
    return query<Lead>(
      'SELECT * FROM leads WHERE status = $1 ORDER BY created_at DESC',
      [status]
    );
  }
  return query<Lead>('SELECT * FROM leads ORDER BY created_at DESC');
}

export async function updateLeadStatus(id: number, status: string): Promise<void> {
  if (useMemory()) {
    memory.updateLeadStatus(id, status);
    return;
  }
  await query('UPDATE leads SET status = $1 WHERE id = $2', [status, id]);
}

export async function getConversations(): Promise<
  (Conversation & { last_message?: string; last_message_at?: Date })[]
> {
  if (useMemory()) return memory.getConversations();
  return query(
    `SELECT c.*, m.content as last_message, m.created_at as last_message_at
     FROM conversations c
     LEFT JOIN LATERAL (
       SELECT content, created_at FROM messages
       WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1
     ) m ON TRUE
     ORDER BY c.updated_at DESC`
  );
}

export async function getConversationById(id: number): Promise<Conversation | null> {
  if (useMemory()) return memory.getConversationById(id);
  const row = await queryOne<Conversation>('SELECT * FROM conversations WHERE id = $1', [id]);
  if (row && typeof row.qualification === 'string') {
    row.qualification = JSON.parse(row.qualification as unknown as string);
  }
  return row;
}

export async function getMessagesByConversation(conversationId: number): Promise<Message[]> {
  if (useMemory()) return memory.getMessagesByConversation(conversationId);
  return query<Message>(
    'SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC',
    [conversationId]
  );
}

export async function getAllFaqs(): Promise<FaqEntry[]> {
  if (useMemory()) return memory.getAllFaqs();
  return query<FaqEntry>('SELECT * FROM faq_entries ORDER BY sort_order, id');
}

export async function createFaq(
  question: string,
  answer: string,
  category = 'general'
): Promise<FaqEntry> {
  if (useMemory()) return memory.createFaq(question, answer, category);
  const rows = await query<FaqEntry>(
    `INSERT INTO faq_entries (question, answer, category) VALUES ($1, $2, $3) RETURNING *`,
    [question, answer, category]
  );
  return rows[0];
}

export async function updateFaq(
  id: number,
  updates: Partial<{ question: string; answer: string; category: string; active: boolean }>
): Promise<FaqEntry> {
  if (useMemory()) return memory.updateFaq(id, updates);

  const sets: string[] = [];
  const params: unknown[] = [];
  let i = 1;

  for (const [key, val] of Object.entries(updates)) {
    if (val !== undefined) {
      sets.push(`${key} = $${i++}`);
      params.push(val);
    }
  }

  params.push(id);
  const rows = await query<FaqEntry>(
    `UPDATE faq_entries SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
    params
  );
  return rows[0];
}

export async function deleteFaq(id: number): Promise<void> {
  if (useMemory()) {
    memory.deleteFaq(id);
    return;
  }
  await query('DELETE FROM faq_entries WHERE id = $1', [id]);
}

export async function resetTestConversation(phone: string): Promise<Conversation> {
  if (useMemory()) return memory.resetConversation(phone);

  const existing = await queryOne<Conversation>(
    'SELECT * FROM conversations WHERE phone = $1',
    [phone]
  );
  if (existing) {
    await query('DELETE FROM messages WHERE conversation_id = $1', [existing.id]);
    await query('DELETE FROM leads WHERE conversation_id = $1', [existing.id]);
    await query('DELETE FROM conversations WHERE id = $1', [existing.id]);
  }
  return getOrCreateConversation(phone);
}
