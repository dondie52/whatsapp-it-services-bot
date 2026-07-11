/**
 * In-memory CRM store for local demo when DATABASE_URL is not set.
 * Clearly separated from production Postgres path.
 */

import type { Channel, Conversation, ConversationStage, Message } from './queries';
import type { AuthUser, Role } from '../auth';
import type { Contact, ContactChannel } from '../services/contacts';

interface UserRow {
  id: number;
  email: string;
  password_hash: string;
  display_name: string;
  role: Role;
  active: boolean;
}

interface Workspace {
  id: number;
  slug: string;
  name: string;
}

interface TaskRow {
  id: number;
  workspace_id: number;
  contact_id: number | null;
  conversation_id: number | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  assignee_id: number | null;
  due_at: Date | null;
  created_by: number | null;
  created_at: Date;
  updated_at: Date;
}

interface TicketRow {
  id: number;
  workspace_id: number;
  contact_id: number | null;
  conversation_id: number | null;
  subject: string;
  description: string | null;
  status: string;
  priority: string;
  assignee_id: number | null;
  created_by: number | null;
  created_at: Date;
  updated_at: Date;
}

interface KbArticle {
  id: number;
  workspace_id: number;
  title: string;
  body: string;
  category: string;
  sort_order: number;
  active: boolean;
}

interface InternalNote {
  id: number;
  conversation_id: number | null;
  contact_id: number | null;
  author_id: number;
  body: string;
  created_at: Date;
}

interface AuditLog {
  id: number;
  workspace_id: number | null;
  user_id: number | null;
  action: string;
  entity_type: string | null;
  entity_id: number | null;
  details: Record<string, unknown>;
  created_at: Date;
}

let nextUserId = 1;
let nextContactId = 1;
let nextChannelId = 1;
let nextTaskId = 1;
let nextTicketId = 1;
let nextKbId = 1;
let nextNoteId = 1;
let nextAuditId = 1;
let nextAiRunId = 1;
let nextToolCallId = 1;

const workspace: Workspace = { id: 1, slug: 'bokas-tech', name: 'Bokas Tech' };
const users = new Map<number, UserRow>();
const sessions = new Map<string, { userId: number; expiresAt: Date }>();
const contacts = new Map<number, Contact>();
const contactChannels: ContactChannel[] = [];
const channelIndex = new Map<string, number>();
const tasks: TaskRow[] = [];
const tickets: TicketRow[] = [];
const kbArticles: KbArticle[] = [];
const notes: InternalNote[] = [];
const auditLogs: AuditLog[] = [];
const processedWebhooks = new Set<string>();
const aiRuns: Array<{
  id: number;
  conversation_id: number;
  intent: string | null;
  confidence: number | null;
  escalated: boolean;
  created_at: Date;
}> = [];
const aiToolCalls: Array<{
  id: number;
  ai_run_id: number;
  tool_name: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  success: boolean;
  error_message: string | null;
}> = [];

let seeded = false;

export function initMemoryCrm(): void {
  if (seeded) return;
  seeded = true;

  const seedKb = [
    {
      title: 'What services does Bokas Tech offer?',
      body: 'Bokas Tech provides IT support, consulting, systems setup, troubleshooting, and business technology assistance for our customers.',
      category: 'services',
      sort_order: 1,
    },
    {
      title: 'What are Bokas Tech business hours?',
      body: 'Monday to Friday 8AM-6PM, Saturday 9AM-1PM. Support outside hours can be arranged on request.',
      category: 'hours',
      sort_order: 2,
    },
    {
      title: 'How do I book an appointment?',
      body: 'Tell the AI receptionist what you need and when you are available. We will offer open slots and confirm your booking.',
      category: 'booking',
      sort_order: 3,
    },
    {
      title: 'How do I get human help?',
      body: 'Ask to speak with a person at any time. A Bokas Tech team member will take over the conversation.',
      category: 'support',
      sort_order: 4,
    },
  ];

  for (const a of seedKb) {
    kbArticles.push({
      id: nextKbId++,
      workspace_id: workspace.id,
      title: a.title,
      body: a.body,
      category: a.category,
      sort_order: a.sort_order,
      active: true,
    });
  }
}

export const memoryCrm = {
  getDefaultWorkspaceId(): number {
    return workspace.id;
  },

  ensureDefaultAdmin(
    email: string,
    password: string,
    hashPassword: (p: string) => string
  ): void {
    initMemoryCrm();
    const existing = [...users.values()].find((u) => u.email === email.toLowerCase());
    if (existing) return;
    const id = nextUserId++;
    users.set(id, {
      id,
      email: email.toLowerCase(),
      password_hash: hashPassword(password),
      display_name: 'Bokas Tech Admin',
      role: 'admin',
      active: true,
    });
  },

  login(
    email: string,
    password: string,
    verifyPassword: (p: string, hash: string) => boolean,
    createToken: () => string
  ): { token: string; user: AuthUser } | null {
    const user = [...users.values()].find((u) => u.email === email.toLowerCase().trim());
    if (!user || !user.active || !verifyPassword(password, user.password_hash)) return null;
    const token = createToken();
    sessions.set(token, {
      userId: user.id,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        display_name: user.display_name,
        role: user.role,
        workspace_id: workspace.id,
        workspace_name: workspace.name,
      },
    };
  },

  getUserBySession(token: string): AuthUser | null {
    const s = sessions.get(token);
    if (!s || s.expiresAt < new Date()) {
      if (s) sessions.delete(token);
      return null;
    }
    const user = users.get(s.userId);
    if (!user || !user.active) return null;
    return {
      id: user.id,
      email: user.email,
      display_name: user.display_name,
      role: user.role,
      workspace_id: workspace.id,
      workspace_name: workspace.name,
    };
  },

  destroySession(token: string): void {
    sessions.delete(token);
  },

  listUsers(): AuthUser[] {
    return [...users.values()]
      .filter((u) => u.active)
      .map((u) => ({
        id: u.id,
        email: u.email,
        display_name: u.display_name,
        role: u.role,
        workspace_id: workspace.id,
        workspace_name: workspace.name,
      }));
  },

  createUser(data: {
    email: string;
    password_hash: string;
    display_name: string;
    role: Role;
  }): AuthUser {
    const id = nextUserId++;
    users.set(id, {
      id,
      email: data.email.toLowerCase(),
      password_hash: data.password_hash,
      display_name: data.display_name,
      role: data.role,
      active: true,
    });
    return {
      id,
      email: data.email.toLowerCase(),
      display_name: data.display_name,
      role: data.role,
      workspace_id: workspace.id,
      workspace_name: workspace.name,
    };
  },

  findContactByChannel(channel: Channel, externalId: string): Contact | null {
    const contactId = channelIndex.get(`${channel}:${externalId}`);
    return contactId ? contacts.get(contactId) ?? null : null;
  },

  findContactByPhone(workspaceId: number, phone: string): Contact | null {
    const digits = phone.replace(/\D/g, '');
    return (
      [...contacts.values()].find(
        (c) =>
          c.workspace_id === workspaceId &&
          c.primary_phone &&
          c.primary_phone.replace(/\D/g, '') === digits
      ) ?? null
    );
  },

  findContactByEmail(workspaceId: number, email: string): Contact | null {
    return (
      [...contacts.values()].find(
        (c) =>
          c.workspace_id === workspaceId &&
          c.primary_email?.toLowerCase() === email.toLowerCase()
      ) ?? null
    );
  },

  createContact(data: {
    workspace_id: number;
    display_name?: string;
    company?: string;
    primary_phone?: string;
    primary_email?: string;
    notes?: string;
  }): Contact {
    const now = new Date();
    const contact: Contact = {
      id: nextContactId++,
      workspace_id: data.workspace_id,
      display_name: data.display_name ?? null,
      company: data.company ?? null,
      primary_phone: data.primary_phone ?? null,
      primary_email: data.primary_email ?? null,
      custom_fields: {},
      notes: data.notes ?? null,
      last_contacted_at: now,
      created_at: now,
      updated_at: now,
    };
    contacts.set(contact.id, contact);
    return contact;
  },

  linkContactChannel(
    contactId: number,
    channel: Channel,
    externalId: string,
    verified = false
  ): ContactChannel {
    const key = `${channel}:${externalId}`;
    const existing = contactChannels.find(
      (c) => c.channel === channel && c.external_id === externalId
    );
    if (existing) return existing;
    const row: ContactChannel = {
      id: nextChannelId++,
      contact_id: contactId,
      channel,
      external_id: externalId,
      verified,
      metadata: {},
      created_at: new Date(),
    };
    contactChannels.push(row);
    channelIndex.set(key, contactId);
    return row;
  },

  touchContact(
    contactId: number,
    input: { customerName?: string; phone?: string; email?: string }
  ): void {
    const c = contacts.get(contactId);
    if (!c) return;
    if (input.customerName) c.display_name = input.customerName;
    if (input.phone) c.primary_phone = input.phone;
    if (input.email) c.primary_email = input.email;
    c.last_contacted_at = new Date();
    c.updated_at = new Date();
  },

  getContactById(id: number): Contact | null {
    return contacts.get(id) ?? null;
  },

  listContacts(workspaceId: number, search?: string): Contact[] {
    let list = [...contacts.values()].filter((c) => c.workspace_id === workspaceId);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(
        (c) =>
          c.display_name?.toLowerCase().includes(q) ||
          c.primary_phone?.includes(q) ||
          c.primary_email?.toLowerCase().includes(q) ||
          c.company?.toLowerCase().includes(q)
      );
    }
    return list.sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime());
  },

  updateContact(
    id: number,
    updates: Partial<{
      display_name: string;
      company: string;
      primary_phone: string;
      primary_email: string;
      notes: string;
      custom_fields: Record<string, unknown>;
    }>
  ): Contact {
    const c = contacts.get(id);
    if (!c) throw new Error('Contact not found');
    Object.assign(c, updates);
    c.updated_at = new Date();
    return c;
  },

  getContactChannels(contactId: number): ContactChannel[] {
    return contactChannels.filter((c) => c.contact_id === contactId);
  },

  createTask(data: Omit<TaskRow, 'id' | 'created_at' | 'updated_at'>): TaskRow {
    const now = new Date();
    const row: TaskRow = { ...data, id: nextTaskId++, created_at: now, updated_at: now };
    tasks.push(row);
    return row;
  },

  listTasks(workspaceId: number, status?: string): TaskRow[] {
    return tasks
      .filter((t) => t.workspace_id === workspaceId && (!status || t.status === status))
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  },

  updateTask(id: number, updates: Partial<TaskRow>): TaskRow {
    const t = tasks.find((x) => x.id === id);
    if (!t) throw new Error('Task not found');
    Object.assign(t, updates, { updated_at: new Date() });
    return t;
  },

  createTicket(data: Omit<TicketRow, 'id' | 'created_at' | 'updated_at'>): TicketRow {
    const now = new Date();
    const row: TicketRow = { ...data, id: nextTicketId++, created_at: now, updated_at: now };
    tickets.push(row);
    return row;
  },

  listTickets(workspaceId: number, status?: string): TicketRow[] {
    return tickets
      .filter((t) => t.workspace_id === workspaceId && (!status || t.status === status))
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  },

  updateTicket(id: number, updates: Partial<TicketRow>): TicketRow {
    const t = tickets.find((x) => x.id === id);
    if (!t) throw new Error('Ticket not found');
    Object.assign(t, updates, { updated_at: new Date() });
    return t;
  },

  getTicketById(id: number): TicketRow | null {
    return tickets.find((t) => t.id === id) ?? null;
  },

  listKb(workspaceId: number, activeOnly = false): KbArticle[] {
    return kbArticles
      .filter((a) => a.workspace_id === workspaceId && (!activeOnly || a.active))
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  },

  searchKb(workspaceId: number, q: string): KbArticle[] {
    const needle = q.toLowerCase();
    return this.listKb(workspaceId, true).filter(
      (a) => a.title.toLowerCase().includes(needle) || a.body.toLowerCase().includes(needle)
    );
  },

  createKb(data: Omit<KbArticle, 'id'>): KbArticle {
    const row = { ...data, id: nextKbId++ };
    kbArticles.push(row);
    return row;
  },

  updateKb(id: number, updates: Partial<KbArticle>): KbArticle {
    const a = kbArticles.find((x) => x.id === id);
    if (!a) throw new Error('Article not found');
    Object.assign(a, updates);
    return a;
  },

  deleteKb(id: number): void {
    const i = kbArticles.findIndex((x) => x.id === id);
    if (i >= 0) kbArticles.splice(i, 1);
  },

  addNote(data: Omit<InternalNote, 'id' | 'created_at'>): InternalNote {
    const row: InternalNote = { ...data, id: nextNoteId++, created_at: new Date() };
    notes.push(row);
    return row;
  },

  listNotes(conversationId?: number, contactId?: number): InternalNote[] {
    return notes
      .filter((n) => {
        if (conversationId != null) return n.conversation_id === conversationId;
        if (contactId != null) return n.contact_id === contactId;
        return true;
      })
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  },

  writeAudit(data: Omit<AuditLog, 'id' | 'created_at'>): void {
    auditLogs.push({ ...data, id: nextAuditId++, created_at: new Date() });
  },

  listAudit(limit = 50): AuditLog[] {
    return [...auditLogs].sort((a, b) => b.created_at.getTime() - a.created_at.getTime()).slice(0, limit);
  },

  claimWebhook(provider: string, externalId: string): boolean {
    const key = `${provider}:${externalId}`;
    if (processedWebhooks.has(key)) return false;
    processedWebhooks.add(key);
    return true;
  },

  createAiRun(data: {
    conversation_id: number;
    intent?: string;
    confidence?: number;
    escalated?: boolean;
  }): number {
    const id = nextAiRunId++;
    aiRuns.push({
      id,
      conversation_id: data.conversation_id,
      intent: data.intent ?? null,
      confidence: data.confidence ?? null,
      escalated: data.escalated ?? false,
      created_at: new Date(),
    });
    return id;
  },

  createAiToolCall(data: {
    ai_run_id: number;
    tool_name: string;
    input: Record<string, unknown>;
    output: Record<string, unknown>;
    success: boolean;
    error_message?: string;
  }): void {
    aiToolCalls.push({
      id: nextToolCallId++,
      ai_run_id: data.ai_run_id,
      tool_name: data.tool_name,
      input: data.input,
      output: data.output,
      success: data.success,
      error_message: data.error_message ?? null,
    });
  },

  reportCounts(workspaceId: number): Record<string, number> {
    return {
      contacts: [...contacts.values()].filter((c) => c.workspace_id === workspaceId).length,
      tasks_open: tasks.filter((t) => t.workspace_id === workspaceId && t.status === 'open').length,
      tickets_open: tickets.filter((t) => t.workspace_id === workspaceId && t.status === 'open')
        .length,
      kb_articles: kbArticles.filter((a) => a.workspace_id === workspaceId && a.active).length,
    };
  },
};

/** Helpers used by memory.ts conversation updates for CRM fields */
export function applyCrmDefaultsToConversation(conv: Conversation): Conversation {
  if (!(conv as Conversation & { workspace_id?: number }).workspace_id) {
    (conv as Conversation & { workspace_id: number }).workspace_id = workspace.id;
  }
  if (!(conv as Conversation & { handling_mode?: string }).handling_mode) {
    (conv as Conversation & { handling_mode: string }).handling_mode = conv.bot_paused
      ? 'human'
      : 'ai';
  }
  if (!(conv as Conversation & { status?: string }).status) {
    (conv as Conversation & { status: string }).status = 'open';
  }
  if ((conv as Conversation & { unread_count?: number }).unread_count === undefined) {
    (conv as Conversation & { unread_count: number }).unread_count = 0;
  }
  return conv;
}

export type { TaskRow, TicketRow, KbArticle, InternalNote, ConversationStage, Message };
