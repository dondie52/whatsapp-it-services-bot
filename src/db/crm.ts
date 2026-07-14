import { config } from '../config';
import { query, queryOne } from './pool';
import { memoryCrm } from './memoryCrm';
import type { Role } from '../auth';

function useMemory(): boolean {
  return !config.databaseUrl;
}

const memoryAutomations: Array<Record<string, unknown>> = [];

export async function writeAuditLog(data: {
  workspace_id?: number;
  user_id?: number;
  action: string;
  entity_type?: string;
  entity_id?: number;
  details?: Record<string, unknown>;
}): Promise<void> {
  if (useMemory()) {
    memoryCrm.writeAudit({
      workspace_id: data.workspace_id ?? null,
      user_id: data.user_id ?? null,
      action: data.action,
      entity_type: data.entity_type ?? null,
      entity_id: data.entity_id ?? null,
      details: data.details ?? {},
    });
    return;
  }
  await query(
    `INSERT INTO audit_logs (workspace_id, user_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      data.workspace_id ?? null,
      data.user_id ?? null,
      data.action,
      data.entity_type ?? null,
      data.entity_id ?? null,
      JSON.stringify(data.details ?? {}),
    ]
  );
}

export async function claimWebhookEvent(provider: string, externalId: string): Promise<boolean> {
  if (!externalId) return true;
  if (useMemory()) return memoryCrm.claimWebhook(provider, externalId);

  try {
    await query(
      `INSERT INTO processed_webhooks (provider, external_id) VALUES ($1, $2)`,
      [provider, externalId]
    );
    return true;
  } catch {
    return false;
  }
}

export async function createAiRun(data: {
  workspace_id?: number;
  conversation_id: number;
  intent?: string;
  confidence?: number;
  model?: string;
  input_summary?: string;
  output_summary?: string;
  escalated?: boolean;
}): Promise<number> {
  if (useMemory()) {
    return memoryCrm.createAiRun({
      conversation_id: data.conversation_id,
      intent: data.intent,
      confidence: data.confidence,
      escalated: data.escalated,
    });
  }
  const rows = await query<{ id: number }>(
    `INSERT INTO ai_runs (workspace_id, conversation_id, intent, confidence, model, input_summary, output_summary, escalated)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [
      data.workspace_id ?? null,
      data.conversation_id,
      data.intent ?? null,
      data.confidence ?? null,
      data.model ?? null,
      data.input_summary ?? null,
      data.output_summary ?? null,
      data.escalated ?? false,
    ]
  );
  return rows[0].id;
}

export async function createAiToolCall(data: {
  ai_run_id: number;
  tool_name: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  success: boolean;
  error_message?: string;
}): Promise<void> {
  if (useMemory()) {
    memoryCrm.createAiToolCall(data);
    return;
  }
  await query(
    `INSERT INTO ai_tool_calls (ai_run_id, tool_name, input, output, success, error_message)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [
      data.ai_run_id,
      data.tool_name,
      JSON.stringify(data.input),
      JSON.stringify(data.output),
      data.success,
      data.error_message ?? null,
    ]
  );
}

export async function listTeamMembers(workspaceId: number) {
  if (useMemory()) return memoryCrm.listUsers();
  return query(
    `SELECT u.id, u.email, u.display_name, tm.role, tm.workspace_id, tm.active, w.name as workspace_name
     FROM team_members tm
     JOIN users u ON u.id = tm.user_id
     JOIN workspaces w ON w.id = tm.workspace_id
     WHERE tm.workspace_id = $1 AND tm.active = TRUE AND u.active = TRUE
     ORDER BY u.display_name`,
    [workspaceId]
  );
}

export async function createTeamMember(data: {
  workspace_id: number;
  email: string;
  password_hash: string;
  display_name: string;
  role: Role;
}) {
  if (useMemory()) {
    return memoryCrm.createUser({
      email: data.email,
      password_hash: data.password_hash,
      display_name: data.display_name,
      role: data.role,
    });
  }
  const rows = await query<{ id: number }>(
    `INSERT INTO users (email, password_hash, display_name, role)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [data.email.toLowerCase(), data.password_hash, data.display_name, data.role]
  );
  await query(
    `INSERT INTO team_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`,
    [data.workspace_id, rows[0].id, data.role]
  );
  return {
    id: rows[0].id,
    email: data.email.toLowerCase(),
    display_name: data.display_name,
    role: data.role,
    workspace_id: data.workspace_id,
    workspace_name: 'Bokas Tech',
  };
}

export async function updateTeamMember(id: number, updates: { role?: Role; active?: boolean }) {
  if (useMemory()) return null;
  if (updates.role !== undefined) {
    await query(`UPDATE team_members SET role = $1 WHERE user_id = $2`, [updates.role, id]);
    await query(`UPDATE users SET role = $1, updated_at = NOW() WHERE id = $2`, [updates.role, id]);
  }
  if (updates.active !== undefined) {
    await query(`UPDATE team_members SET active = $1 WHERE user_id = $2`, [updates.active, id]);
    await query(`UPDATE users SET active = $1, updated_at = NOW() WHERE id = $2`, [updates.active, id]);
  }
  return queryOne(`SELECT u.id, u.email, u.display_name, tm.role, tm.active FROM users u JOIN team_members tm ON tm.user_id = u.id WHERE u.id = $1 LIMIT 1`, [id]);
}

export async function listTasks(workspaceId: number, status?: string) {
  if (useMemory()) return memoryCrm.listTasks(workspaceId, status);
  if (status) {
    return query(
      `SELECT * FROM tasks WHERE workspace_id = $1 AND status = $2 ORDER BY created_at DESC`,
      [workspaceId, status]
    );
  }
  return query(`SELECT * FROM tasks WHERE workspace_id = $1 ORDER BY created_at DESC`, [
    workspaceId,
  ]);
}

export async function createTask(data: {
  workspace_id: number;
  contact_id?: number;
  conversation_id?: number;
  title: string;
  description?: string;
  priority?: string;
  assignee_id?: number;
  due_at?: Date;
  created_by?: number;
}) {
  if (useMemory()) {
    return memoryCrm.createTask({
      workspace_id: data.workspace_id,
      contact_id: data.contact_id ?? null,
      conversation_id: data.conversation_id ?? null,
      title: data.title,
      description: data.description ?? null,
      status: 'open',
      priority: data.priority ?? 'normal',
      assignee_id: data.assignee_id ?? null,
      due_at: data.due_at ?? null,
      created_by: data.created_by ?? null,
    });
  }
  const rows = await query(
    `INSERT INTO tasks (workspace_id, contact_id, conversation_id, title, description, priority, assignee_id, due_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [
      data.workspace_id,
      data.contact_id ?? null,
      data.conversation_id ?? null,
      data.title,
      data.description ?? null,
      data.priority ?? 'normal',
      data.assignee_id ?? null,
      data.due_at ?? null,
      data.created_by ?? null,
    ]
  );
  return rows[0];
}

export async function updateTask(
  id: number,
  updates: Partial<{
    title: string;
    description: string;
    status: string;
    priority: string;
    assignee_id: number | null;
    due_at: Date | null;
  }>
) {
  if (useMemory()) return memoryCrm.updateTask(id, updates as never);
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
  const rows = await query(
    `UPDATE tasks SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
    params
  );
  return rows[0];
}

export async function listTickets(workspaceId: number, status?: string) {
  if (useMemory()) return memoryCrm.listTickets(workspaceId, status);
  if (status) {
    return query(
      `SELECT * FROM tickets WHERE workspace_id = $1 AND status = $2 ORDER BY created_at DESC`,
      [workspaceId, status]
    );
  }
  return query(`SELECT * FROM tickets WHERE workspace_id = $1 ORDER BY created_at DESC`, [
    workspaceId,
  ]);
}

export async function createTicket(data: {
  workspace_id: number;
  contact_id?: number;
  conversation_id?: number;
  subject: string;
  description?: string;
  priority?: string;
  assignee_id?: number;
  created_by?: number;
}) {
  if (useMemory()) {
    return memoryCrm.createTicket({
      workspace_id: data.workspace_id,
      contact_id: data.contact_id ?? null,
      conversation_id: data.conversation_id ?? null,
      subject: data.subject,
      description: data.description ?? null,
      status: 'open',
      priority: data.priority ?? 'normal',
      assignee_id: data.assignee_id ?? null,
      created_by: data.created_by ?? null,
    });
  }
  const rows = await query(
    `INSERT INTO tickets (workspace_id, contact_id, conversation_id, subject, description, priority, assignee_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [
      data.workspace_id,
      data.contact_id ?? null,
      data.conversation_id ?? null,
      data.subject,
      data.description ?? null,
      data.priority ?? 'normal',
      data.assignee_id ?? null,
      data.created_by ?? null,
    ]
  );
  return rows[0];
}

export async function getTicketById(id: number) {
  if (useMemory()) return memoryCrm.getTicketById(id);
  return queryOne(`SELECT * FROM tickets WHERE id = $1`, [id]);
}

export async function updateTicket(
  id: number,
  updates: Partial<{
    subject: string;
    description: string;
    status: string;
    priority: string;
    assignee_id: number | null;
  }>
) {
  if (useMemory()) return memoryCrm.updateTicket(id, updates as never);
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
  const rows = await query(
    `UPDATE tickets SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
    params
  );
  return rows[0];
}

export async function listKnowledgeBase(workspaceId: number, activeOnly = false) {
  if (useMemory()) return memoryCrm.listKb(workspaceId, activeOnly);
  if (activeOnly) {
    return query(
      `SELECT * FROM knowledge_base_articles WHERE workspace_id = $1 AND active = TRUE ORDER BY sort_order, id`,
      [workspaceId]
    );
  }
  return query(
    `SELECT * FROM knowledge_base_articles WHERE workspace_id = $1 ORDER BY sort_order, id`,
    [workspaceId]
  );
}

export async function searchKnowledgeBase(workspaceId: number, q: string) {
  if (useMemory()) return memoryCrm.searchKb(workspaceId, q);
  const needle = `%${q}%`;
  return query(
    `SELECT * FROM knowledge_base_articles
     WHERE workspace_id = $1 AND active = TRUE
       AND (title ILIKE $2 OR body ILIKE $2)
     ORDER BY sort_order, id`,
    [workspaceId, needle]
  );
}

export async function createKnowledgeArticle(data: {
  workspace_id: number;
  title: string;
  body: string;
  category?: string;
  sort_order?: number;
}) {
  if (useMemory()) {
    return memoryCrm.createKb({
      workspace_id: data.workspace_id,
      title: data.title,
      body: data.body,
      category: data.category ?? 'general',
      sort_order: data.sort_order ?? 0,
      active: true,
    });
  }
  const rows = await query(
    `INSERT INTO knowledge_base_articles (workspace_id, title, body, category, sort_order)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [data.workspace_id, data.title, data.body, data.category ?? 'general', data.sort_order ?? 0]
  );
  return rows[0];
}

export async function updateKnowledgeArticle(
  id: number,
  updates: Partial<{ title: string; body: string; category: string; active: boolean; sort_order: number }>
) {
  if (useMemory()) return memoryCrm.updateKb(id, updates as never);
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
  const rows = await query(
    `UPDATE knowledge_base_articles SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
    params
  );
  return rows[0];
}

export async function deleteKnowledgeArticle(id: number): Promise<void> {
  if (useMemory()) {
    memoryCrm.deleteKb(id);
    return;
  }
  await query(`DELETE FROM knowledge_base_articles WHERE id = $1`, [id]);
}

export async function addInternalNote(data: {
  conversation_id?: number;
  contact_id?: number;
  author_id: number;
  body: string;
}) {
  if (useMemory()) {
    return memoryCrm.addNote({
      conversation_id: data.conversation_id ?? null,
      contact_id: data.contact_id ?? null,
      author_id: data.author_id,
      body: data.body,
    });
  }
  const rows = await query(
    `INSERT INTO internal_notes (conversation_id, contact_id, author_id, body)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [data.conversation_id ?? null, data.contact_id ?? null, data.author_id, data.body]
  );
  return rows[0];
}

export async function listInternalNotes(conversationId?: number, contactId?: number) {
  if (useMemory()) return memoryCrm.listNotes(conversationId, contactId);
  if (conversationId) {
    return query(
      `SELECT n.*, u.display_name as author_name FROM internal_notes n
       LEFT JOIN users u ON u.id = n.author_id
       WHERE n.conversation_id = $1 ORDER BY n.created_at DESC`,
      [conversationId]
    );
  }
  if (contactId) {
    return query(
      `SELECT n.*, u.display_name as author_name FROM internal_notes n
       LEFT JOIN users u ON u.id = n.author_id
       WHERE n.contact_id = $1 ORDER BY n.created_at DESC`,
      [contactId]
    );
  }
  return [];
}

export async function listAutomations(workspaceId: number) {
  if (useMemory()) return memoryAutomations.filter((item) => item.workspace_id === workspaceId);
  return query(`SELECT * FROM automation_rules WHERE workspace_id = $1 ORDER BY id`, [
    workspaceId,
  ]);
}

export async function createAutomation(data: {
  workspace_id: number;
  name: string;
  trigger_type: string;
  conditions?: Record<string, unknown>;
  actions?: Array<Record<string, unknown>>;
  active?: boolean;
}) {
  if (useMemory()) {
    const row = { id: memoryAutomations.length + 1, conditions: {}, actions: [], active: true, created_at: new Date(), ...data };
    memoryAutomations.push(row);
    return row;
  }
  const rows = await query(
    `INSERT INTO automation_rules (workspace_id, name, trigger_type, conditions, actions, active)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [data.workspace_id, data.name, data.trigger_type, data.conditions ?? {}, data.actions ?? [], data.active ?? true]
  );
  return rows[0];
}

export async function updateAutomation(id: number, updates: Partial<{ name: string; trigger_type: string; conditions: Record<string, unknown>; actions: Array<Record<string, unknown>>; active: boolean }>) {
  if (useMemory()) {
    const row = memoryAutomations.find((item) => item.id === id);
    if (row) Object.assign(row, updates);
    return row;
  }
  const allowed = ['name', 'trigger_type', 'conditions', 'actions', 'active'];
  const entries = Object.entries(updates).filter(([key, value]) => allowed.includes(key) && value !== undefined);
  if (!entries.length) return queryOne(`SELECT * FROM automation_rules WHERE id = $1`, [id]);
  const params: unknown[] = entries.map(([, value]) => value);
  params.push(id);
  const sets = entries.map(([key], index) => `${key} = $${index + 1}`);
  const rows = await query(`UPDATE automation_rules SET ${sets.join(', ')} WHERE id = $${entries.length + 1} RETURNING *`, params);
  return rows[0];
}

export async function getReportSummary(workspaceId: number) {
  if (useMemory()) return memoryCrm.reportCounts(workspaceId);

  const [contacts, tasks, tickets, kb, conversations] = await Promise.all([
    queryOne<{ count: string }>(`SELECT COUNT(*)::text as count FROM contacts WHERE workspace_id = $1`, [
      workspaceId,
    ]),
    queryOne<{ count: string }>(
      `SELECT COUNT(*)::text as count FROM tasks WHERE workspace_id = $1 AND status = 'open'`,
      [workspaceId]
    ),
    queryOne<{ count: string }>(
      `SELECT COUNT(*)::text as count FROM tickets WHERE workspace_id = $1 AND status = 'open'`,
      [workspaceId]
    ),
    queryOne<{ count: string }>(
      `SELECT COUNT(*)::text as count FROM knowledge_base_articles WHERE workspace_id = $1 AND active = TRUE`,
      [workspaceId]
    ),
    queryOne<{ count: string }>(
      `SELECT COUNT(*)::text as count FROM conversations WHERE workspace_id = $1 AND status = 'open'`,
      [workspaceId]
    ),
  ]);

  return {
    contacts: parseInt(contacts?.count ?? '0', 10),
    tasks_open: parseInt(tasks?.count ?? '0', 10),
    tickets_open: parseInt(tickets?.count ?? '0', 10),
    kb_articles: parseInt(kb?.count ?? '0', 10),
    conversations_open: parseInt(conversations?.count ?? '0', 10),
  };
}

export async function listIntegrations(workspaceId: number) {
  if (useMemory()) {
    return [
      { provider: 'whatsapp', status: 'disconnected', config: {} },
      { provider: 'email', status: 'disconnected', config: {} },
      { provider: 'google_calendar', status: 'disconnected', config: {} },
    ];
  }
  return query(`SELECT * FROM integrations WHERE workspace_id = $1 ORDER BY provider`, [
    workspaceId,
  ]);
}
