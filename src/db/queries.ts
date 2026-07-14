import { config } from '../config';
import { query, queryOne } from './pool';
import { memory, initMemoryStore } from './memory';

export type Channel = 'whatsapp' | 'email' | 'platform';

export type ConversationStage =
  | 'greet'
  | 'qualify'
  | 'answer'
  | 'book'
  | 'confirm'
  | 'handoff'
  | 'closed';

export type HandlingMode = 'ai' | 'human' | 'paused' | 'escalated';
export type ConversationStatus = 'open' | 'pending' | 'closed';
export type SenderType = 'contact' | 'ai' | 'human' | 'system';
export type DeliveryStatus =
  | 'pending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'stored'
  | 'received';

export interface Conversation {
  id: number;
  channel: Channel;
  external_id: string;
  phone: string;
  email: string | null;
  thread_id: string | null;
  customer_name: string | null;
  stage: ConversationStage;
  bot_paused: boolean;
  qualification: Record<string, string>;
  workspace_id?: number | null;
  contact_id?: number | null;
  handling_mode?: HandlingMode;
  status?: ConversationStatus;
  assignee_id?: number | null;
  unread_count?: number;
  last_message_at?: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface Message {
  id: number;
  conversation_id: number;
  direction: 'inbound' | 'outbound';
  content: string;
  wa_message_id: string | null;
  channel?: Channel | null;
  sender_type?: SenderType;
  staff_user_id?: number | null;
  delivery_status?: DeliveryStatus;
  external_message_id?: string | null;
  is_ai?: boolean;
  sent_at?: Date | null;
  received_at?: Date | null;
  error_message?: string | null;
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

export interface Appointment {
  id: number;
  conversation_id: number | null;
  customer_name: string | null;
  phone: string | null;
  email: string | null;
  channel: Channel;
  starts_at: Date;
  ends_at: Date;
  timezone: string;
  google_event_id: string | null;
  status: string;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
}

function useMemory(): boolean {
  return !config.databaseUrl;
}

function normalizeConversation(row: Conversation): Conversation {
  if (typeof row.qualification === 'string') {
    row.qualification = JSON.parse(row.qualification as unknown as string);
  }
  if (!row.channel) row.channel = 'whatsapp';
  if (!row.external_id) row.external_id = row.phone;
  if (!row.handling_mode) {
    row.handling_mode = row.bot_paused ? 'human' : 'ai';
  }
  if (!row.status) row.status = 'open';
  if (row.unread_count === undefined || row.unread_count === null) row.unread_count = 0;
  // Keep bot_paused in sync with handling mode for legacy callers
  row.bot_paused = row.handling_mode === 'human' || row.handling_mode === 'paused';
  return row;
}

export function ensureStoreReady(): void {
  if (useMemory()) initMemoryStore();
}

export async function getOrCreateConversation(
  channelOrPhone: Channel | string,
  externalId?: string,
  extras?: { phone?: string; email?: string; customerName?: string; threadId?: string }
): Promise<Conversation> {
  // Back-compat: getOrCreateConversation(phone) for whatsapp
  let channel: Channel;
  let extId: string;
  if (externalId === undefined) {
    channel = 'whatsapp';
    extId = channelOrPhone;
  } else {
    channel = channelOrPhone as Channel;
    extId = externalId;
  }

  if (useMemory()) return memory.getOrCreateConversation(channel, extId, extras);

  const existing = await queryOne<Conversation>(
    'SELECT * FROM conversations WHERE channel = $1 AND external_id = $2',
    [channel, extId]
  );
  if (existing) {
    const conv = normalizeConversation(existing);
    const patches: string[] = [];
    const params: unknown[] = [];
    let i = 1;
    if (extras?.threadId && extras.threadId !== conv.thread_id) {
      patches.push(`thread_id = $${i++}`);
      params.push(extras.threadId);
      conv.thread_id = extras.threadId;
    }
    if (extras?.email && extras.email !== conv.email) {
      patches.push(`email = $${i++}`);
      params.push(extras.email);
      conv.email = extras.email;
    }
    if (extras?.phone && extras.phone !== conv.phone) {
      patches.push(`phone = $${i++}`);
      params.push(extras.phone);
      conv.phone = extras.phone;
    }
    if (extras?.customerName && !conv.customer_name) {
      patches.push(`customer_name = $${i++}`);
      params.push(extras.customerName);
      conv.customer_name = extras.customerName;
    }
    if (patches.length) {
      params.push(conv.id);
      await query(
        `UPDATE conversations SET ${patches.join(', ')}, updated_at = NOW() WHERE id = $${i}`,
        params
      );
    }
    // Ensure contact linkage
    if (!conv.contact_id) {
      try {
        const { resolveOrCreateContact, getDefaultWorkspaceId } = await import(
          '../services/contacts'
        );
        const workspaceId = conv.workspace_id ?? (await getDefaultWorkspaceId());
        const contact = await resolveOrCreateContact({
          channel,
          externalId: extId,
          phone: conv.phone || extras?.phone,
          email: conv.email || extras?.email || undefined,
          customerName: conv.customer_name || extras?.customerName,
          workspaceId,
        });
        return updateConversation(conv.id, {
          contact_id: contact.id,
          workspace_id: workspaceId,
        });
      } catch (err) {
        console.warn('Contact link failed:', err);
      }
    }
    return conv;
  }

  let contactId: number | null = null;
  let workspaceId: number | null = null;
  try {
    const { resolveOrCreateContact, getDefaultWorkspaceId } = await import(
      '../services/contacts'
    );
    workspaceId = await getDefaultWorkspaceId();
    const contact = await resolveOrCreateContact({
      channel,
      externalId: extId,
      phone: extras?.phone ?? (channel === 'whatsapp' ? extId : undefined),
      email: extras?.email ?? (channel === 'email' ? extId : undefined),
      customerName: extras?.customerName,
      workspaceId,
    });
    contactId = contact.id;
  } catch (err) {
    console.warn('Contact resolve failed:', err);
  }

  const phone = extras?.phone ?? (channel === 'whatsapp' ? extId : '');
  const email = extras?.email ?? (channel === 'email' ? extId : null);
  const rows = await query<Conversation>(
    `INSERT INTO conversations (
      channel, external_id, phone, email, thread_id, customer_name,
      workspace_id, contact_id, handling_mode, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ai', 'open') RETURNING *`,
    [
      channel,
      extId,
      phone,
      email,
      extras?.threadId ?? null,
      extras?.customerName ?? null,
      workspaceId,
      contactId,
    ]
  );
  return normalizeConversation(rows[0]);
}

export async function updateConversation(
  id: number,
  updates: Partial<{
    stage: ConversationStage;
    customer_name: string;
    bot_paused: boolean;
    qualification: Record<string, string>;
    email: string;
    phone: string;
    thread_id: string;
    contact_id: number | null;
    workspace_id: number;
    handling_mode: HandlingMode;
    status: ConversationStatus;
    assignee_id: number | null;
    unread_count: number;
    last_message_at: Date;
  }>
): Promise<Conversation> {
  if (useMemory()) return memory.updateConversation(id, updates);

  const sets: string[] = ['updated_at = NOW()'];
  const params: unknown[] = [];
  let i = 1;

  const syncPaused =
    updates.handling_mode !== undefined
      ? updates.handling_mode === 'human' || updates.handling_mode === 'paused'
      : updates.bot_paused;

  if (updates.stage !== undefined) {
    sets.push(`stage = $${i++}`);
    params.push(updates.stage);
  }
  if (updates.customer_name !== undefined) {
    sets.push(`customer_name = $${i++}`);
    params.push(updates.customer_name);
  }
  if (syncPaused !== undefined) {
    sets.push(`bot_paused = $${i++}`);
    params.push(syncPaused);
  }
  if (updates.qualification !== undefined) {
    sets.push(`qualification = $${i++}`);
    params.push(JSON.stringify(updates.qualification));
  }
  if (updates.email !== undefined) {
    sets.push(`email = $${i++}`);
    params.push(updates.email);
  }
  if (updates.phone !== undefined) {
    sets.push(`phone = $${i++}`);
    params.push(updates.phone);
  }
  if (updates.thread_id !== undefined) {
    sets.push(`thread_id = $${i++}`);
    params.push(updates.thread_id);
  }
  if (updates.contact_id !== undefined) {
    sets.push(`contact_id = $${i++}`);
    params.push(updates.contact_id);
  }
  if (updates.workspace_id !== undefined) {
    sets.push(`workspace_id = $${i++}`);
    params.push(updates.workspace_id);
  }
  if (updates.handling_mode !== undefined) {
    sets.push(`handling_mode = $${i++}`);
    params.push(updates.handling_mode);
  }
  if (updates.status !== undefined) {
    sets.push(`status = $${i++}`);
    params.push(updates.status);
  }
  if (updates.assignee_id !== undefined) {
    sets.push(`assignee_id = $${i++}`);
    params.push(updates.assignee_id);
  }
  if (updates.unread_count !== undefined) {
    sets.push(`unread_count = $${i++}`);
    params.push(updates.unread_count);
  }
  if (updates.last_message_at !== undefined) {
    sets.push(`last_message_at = $${i++}`);
    params.push(updates.last_message_at);
  }

  params.push(id);
  const rows = await query<Conversation>(
    `UPDATE conversations SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
    params
  );
  return normalizeConversation(rows[0]);
}

export async function saveMessage(
  conversationId: number,
  direction: 'inbound' | 'outbound',
  content: string,
  waMessageId?: string,
  extras?: {
    channel?: Channel;
    sender_type?: SenderType;
    staff_user_id?: number;
    delivery_status?: DeliveryStatus;
    is_ai?: boolean;
    error_message?: string;
  }
): Promise<Message> {
  if (useMemory()) {
    return memory.saveMessage(conversationId, direction, content, waMessageId, extras);
  }

  const senderType =
    extras?.sender_type ??
    (direction === 'inbound' ? 'contact' : extras?.is_ai ? 'ai' : 'human');
  const delivery =
    extras?.delivery_status ?? (direction === 'inbound' ? 'received' : 'sent');
  const now = new Date();

  const rows = await query<Message>(
    `INSERT INTO messages (
      conversation_id, direction, content, wa_message_id, channel, sender_type,
      staff_user_id, delivery_status, external_message_id, is_ai, sent_at, received_at, error_message
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [
      conversationId,
      direction,
      content,
      waMessageId ?? null,
      extras?.channel ?? null,
      senderType,
      extras?.staff_user_id ?? null,
      delivery,
      waMessageId ?? null,
      extras?.is_ai ?? senderType === 'ai',
      direction === 'outbound' ? now : null,
      direction === 'inbound' ? now : null,
      extras?.error_message ?? null,
    ]
  );

  await query(
    `UPDATE conversations SET last_message_at = NOW(), updated_at = NOW(),
      unread_count = CASE WHEN $2 = 'inbound' THEN unread_count + 1 ELSE unread_count END
     WHERE id = $1`,
    [conversationId, direction]
  );

  return rows[0];
}

export async function messageExistsByExternalId(externalId: string): Promise<boolean> {
  if (!externalId) return false;
  if (useMemory()) return memory.messageExistsByExternalId(externalId);
  const row = await queryOne<{ id: number }>(
    `SELECT id FROM messages WHERE external_message_id = $1 OR wa_message_id = $1 LIMIT 1`,
    [externalId]
  );
  return !!row;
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
  (Conversation & { last_message?: string; last_message_at?: Date | null })[]
> {
  if (useMemory()) return memory.getConversations();
  const rows = await query<Conversation & { last_message?: string; last_message_at?: Date | null }>(
    `SELECT c.*, m.content as last_message, COALESCE(m.created_at, c.last_message_at) as last_message_at
     FROM conversations c
     LEFT JOIN LATERAL (
       SELECT content, created_at FROM messages
       WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1
     ) m ON TRUE
     ORDER BY c.updated_at DESC`
  );
  return rows.map((r) => normalizeConversation(r));
}

export async function getConversationById(id: number): Promise<Conversation | null> {
  if (useMemory()) return memory.getConversationById(id);
  const row = await queryOne<Conversation>('SELECT * FROM conversations WHERE id = $1', [id]);
  return row ? normalizeConversation(row) : null;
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

export async function resetTestConversation(
  externalId: string,
  channel: Channel = 'platform'
): Promise<Conversation> {
  if (useMemory()) return memory.resetConversation(channel, externalId);

  const existing = await queryOne<Conversation>(
    'SELECT * FROM conversations WHERE channel = $1 AND external_id = $2',
    [channel, externalId]
  );
  if (existing) {
    await query('DELETE FROM appointments WHERE conversation_id = $1', [existing.id]);
    await query('DELETE FROM messages WHERE conversation_id = $1', [existing.id]);
    await query('DELETE FROM leads WHERE conversation_id = $1', [existing.id]);
    await query('DELETE FROM conversations WHERE id = $1', [existing.id]);
  }
  return getOrCreateConversation(channel, externalId);
}

export async function deleteConversationByExternalId(
  channel: Channel,
  externalId: string
): Promise<boolean> {
  if (useMemory()) return memory.deleteConversationByExternalId(channel, externalId);

  const existing = await queryOne<Conversation>(
    'SELECT * FROM conversations WHERE channel = $1 AND external_id = $2',
    [channel, externalId]
  );
  if (!existing) return false;

  await query('DELETE FROM appointments WHERE conversation_id = $1', [existing.id]);
  await query('DELETE FROM messages WHERE conversation_id = $1', [existing.id]);
  await query('DELETE FROM leads WHERE conversation_id = $1', [existing.id]);
  await query('DELETE FROM conversations WHERE id = $1', [existing.id]);
  return true;
}

export async function clearConversationById(id: number): Promise<boolean> {
  if (useMemory()) return memory.clearConversationById(id);

  const existing = await queryOne<Conversation>('SELECT * FROM conversations WHERE id = $1', [id]);
  if (!existing) return false;

  await query('DELETE FROM appointments WHERE conversation_id = $1', [id]);
  await query('DELETE FROM messages WHERE conversation_id = $1', [id]);
  await query('DELETE FROM leads WHERE conversation_id = $1', [id]);
  await query(
    `UPDATE conversations
     SET unread_count = 0,
         last_message_at = NULL,
         stage = 'greet',
         bot_paused = FALSE,
         handling_mode = 'ai',
         status = 'open',
         updated_at = NOW()
     WHERE id = $1`,
    [id]
  );
  return true;
}

export async function deleteConversationById(id: number): Promise<boolean> {
  if (useMemory()) return memory.deleteConversationById(id);

  const existing = await queryOne<Conversation>('SELECT * FROM conversations WHERE id = $1', [id]);
  if (!existing) return false;

  await query('DELETE FROM appointments WHERE conversation_id = $1', [id]);
  await query('DELETE FROM messages WHERE conversation_id = $1', [id]);
  await query('DELETE FROM leads WHERE conversation_id = $1', [id]);
  await query('DELETE FROM conversations WHERE id = $1', [id]);
  return true;
}

export async function createAppointment(data: {
  conversation_id?: number;
  customer_name?: string;
  phone?: string;
  email?: string;
  channel: Channel;
  starts_at: Date;
  ends_at: Date;
  timezone: string;
  google_event_id?: string;
  status?: string;
  notes?: string;
}): Promise<Appointment> {
  if (useMemory()) return memory.createAppointment(data);

  const rows = await query<Appointment>(
    `INSERT INTO appointments (
      conversation_id, customer_name, phone, email, channel,
      starts_at, ends_at, timezone, google_event_id, status, notes
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [
      data.conversation_id ?? null,
      data.customer_name ?? null,
      data.phone ?? null,
      data.email ?? null,
      data.channel,
      data.starts_at,
      data.ends_at,
      data.timezone,
      data.google_event_id ?? null,
      data.status ?? 'confirmed',
      data.notes ?? null,
    ]
  );
  return rows[0];
}

export async function getAppointments(status?: string): Promise<Appointment[]> {
  if (useMemory()) return memory.getAppointments(status);
  if (status) {
    return query<Appointment>(
      'SELECT * FROM appointments WHERE status = $1 ORDER BY starts_at ASC',
      [status]
    );
  }
  return query<Appointment>('SELECT * FROM appointments ORDER BY starts_at ASC');
}

export async function getAppointmentById(id: number): Promise<Appointment | null> {
  if (useMemory()) return memory.getAppointmentById(id);
  return queryOne<Appointment>('SELECT * FROM appointments WHERE id = $1', [id]);
}

export async function updateAppointment(
  id: number,
  updates: Partial<{
    starts_at: Date;
    ends_at: Date;
    status: string;
    google_event_id: string;
    notes: string;
  }>
): Promise<Appointment> {
  if (useMemory()) return memory.updateAppointment(id, updates);

  const sets: string[] = ['updated_at = NOW()'];
  const params: unknown[] = [];
  let i = 1;
  for (const [key, val] of Object.entries(updates)) {
    if (val !== undefined) {
      sets.push(`${key} = $${i++}`);
      params.push(val);
    }
  }
  params.push(id);
  const rows = await query<Appointment>(
    `UPDATE appointments SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
    params
  );
  return rows[0];
}
