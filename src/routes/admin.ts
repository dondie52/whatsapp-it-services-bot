import { Router, Request, Response, NextFunction } from 'express';
import {
  config,
  isConfigured,
  saveWhatsAppCloudConfig,
  getWhatsAppCloudStatus,
} from '../config';
import {
  getConversations,
  getConversationById,
  getMessagesByConversation,
  updateConversation,
  getLeads,
  updateLeadStatus,
  getAllFaqs,
  createFaq,
  updateFaq,
  deleteFaq,
  getAllBusinessConfig,
  setBusinessConfig,
  resetTestConversation,
  getOrCreateConversation,
  getAppointments,
  getAppointmentById,
  updateAppointment,
  deleteConversationByExternalId,
} from '../db/queries';
import {
  listContacts,
  getContactById,
  getContactChannels,
  updateContactDetails,
  resolveOrCreateContact,
} from '../services/contacts';
import {
  listTasks,
  createTask,
  updateTask,
  listTickets,
  createTicket,
  updateTicket,
  listKnowledgeBase,
  createKnowledgeArticle,
  updateKnowledgeArticle,
  deleteKnowledgeArticle,
  addInternalNote,
  listInternalNotes,
  listTeamMembers,
  createTeamMember,
  updateTeamMember,
  listAutomations,
  createAutomation,
  updateAutomation,
  getReportSummary,
  listIntegrations,
  writeAuditLog,
} from '../db/crm';
import {
  AuthUser,
  ensureDefaultAdmin,
  getUserBySession,
  loginWithPassword,
  destroySession,
  rateLimit,
  roleAtLeast,
  hashPassword,
  Role,
} from '../auth';
import {
  getWhatsAppLinkStatus,
  startPersonalWhatsApp,
  logoutPersonalWhatsApp,
} from '../whatsapp/baileys';
import { processIncomingMessage } from '../conversation/engine';
import { sendAndSaveChannelReply } from '../channels/egress';
import {
  getAuthUrl,
  exchangeCode,
  getGoogleStatus,
  disconnectGoogle,
  isGoogleConfigured,
} from '../google/oauth';
import {
  cancelCalendarEvent,
  listAvailableSlots,
  rescheduleCalendarEvent,
} from '../calendar/google';
import { generateReply } from '../ai/gemini';
import { getActiveFaqs, getBusinessConfig, getRecentMessages } from '../db/queries';

const TEST_USER = 'bokas_web_demo';
const LEGACY_DEMO_CONVERSATIONS = [
  { channel: 'whatsapp' as const, externalId: '+15559398213' },
  { channel: 'whatsapp' as const, externalId: '26777775092' },
  { channel: 'whatsapp' as const, externalId: '26776984827' },
  { channel: 'platform' as const, externalId: TEST_USER },
];

const router = Router();

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

function paramId(req: Request): number {
  const id = req.params.id;
  return parseInt(Array.isArray(id) ? id[0] : id, 10);
}

async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const bearer = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7)
    : undefined;
  const token = bearer || req.cookies?.session_token || req.cookies?.admin_token;

  // Legacy: shared password cookie still accepted during transition
  if (token === config.admin.password) {
    await ensureDefaultAdmin();
    const legacy = await loginWithPassword(config.admin.email, config.admin.password);
    if (legacy) {
      req.user = legacy.user;
      next();
      return;
    }
  }

  const user = token ? await getUserBySession(token) : null;
  if (!user) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  req.user = user;
  next();
}

function requireRole(minimum: Role) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || !roleAtLeast(req.user.role, minimum)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    next();
  };
}

router.post('/login', async (req: Request, res: Response) => {
  try {
    const ip = req.ip || 'unknown';
    if (!rateLimit(`login:${ip}`, 20, 60_000)) {
      res.status(429).json({ error: 'Too many login attempts' });
      return;
    }

    await ensureDefaultAdmin();

    const { email, password } = req.body as { email?: string; password?: string };
    const loginEmail = (email || config.admin.email).toLowerCase().trim();
    const loginPassword = password || '';

    // Back-compat: password-only login uses default admin email
    const result = await loginWithPassword(loginEmail, loginPassword);
    if (!result && !email && password === config.admin.password) {
      const retry = await loginWithPassword(config.admin.email, password);
      if (retry) {
        res.cookie('session_token', retry.token, {
          httpOnly: true,
          secure: config.nodeEnv === 'production',
          sameSite: 'lax',
          maxAge: 7 * 24 * 60 * 60 * 1000,
        });
        res.clearCookie('admin_token');
        res.json({ ok: true, user: retry.user });
        return;
      }
    }

    if (!result) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    res.cookie('session_token', result.token, {
      httpOnly: true,
      secure: config.nodeEnv === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.clearCookie('admin_token');
    await writeAuditLog({
      workspace_id: result.user.workspace_id,
      user_id: result.user.id,
      action: 'auth.login',
    });
    res.json({ ok: true, user: result.user });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Login failed' });
  }
});

router.post('/logout', async (req: Request, res: Response) => {
  const token = req.cookies?.session_token;
  if (token) await destroySession(token);
  res.clearCookie('session_token');
  res.clearCookie('admin_token');
  res.json({ ok: true });
});

router.post('/cleanup/legacy-conversations', requireAuth, requireRole('manager'), async (_req, res) => {
  try {
    const removed: Array<{ channel: string; externalId: string }> = [];
    for (const item of LEGACY_DEMO_CONVERSATIONS) {
      const deleted = await deleteConversationByExternalId(item.channel, item.externalId);
      if (deleted) removed.push(item);
    }
    res.json({ ok: true, removed });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to clean up legacy conversations' });
  }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

/** Inbox */
router.get('/conversations', requireAuth, async (req, res) => {
  try {
    let conversations = await getConversations();
    const {
      channel,
      status,
      handling_mode,
      unread,
      unassigned,
      assigned_to_me,
      q,
    } = req.query as Record<string, string | undefined>;

    if (channel) conversations = conversations.filter((c) => c.channel === channel);
    if (status) conversations = conversations.filter((c) => (c.status ?? 'open') === status);
    if (handling_mode) {
      conversations = conversations.filter(
        (c) => (c.handling_mode ?? (c.bot_paused ? 'human' : 'ai')) === handling_mode
      );
    }
    if (unread === '1') {
      conversations = conversations.filter((c) => (c.unread_count ?? 0) > 0);
    }
    if (unassigned === '1') {
      conversations = conversations.filter((c) => !c.assignee_id);
    }
    if (assigned_to_me === '1' && req.user) {
      conversations = conversations.filter((c) => c.assignee_id === req.user!.id);
    }
    if (q) {
      const needle = q.toLowerCase();
      conversations = conversations.filter(
        (c) =>
          c.customer_name?.toLowerCase().includes(needle) ||
          c.phone?.includes(needle) ||
          c.email?.toLowerCase().includes(needle) ||
          (c as { last_message?: string }).last_message?.toLowerCase().includes(needle)
      );
    }
    res.json(conversations);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch conversations' });
  }
});

router.get('/conversations/:id', requireAuth, async (req, res) => {
  try {
    const id = paramId(req);
    const conversation = await getConversationById(id);
    if (!conversation) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const messages = await getMessagesByConversation(id);
    const notes = await listInternalNotes(id);
    let contact = null;
    let channels: unknown[] = [];
    if (conversation.contact_id) {
      contact = await getContactById(conversation.contact_id);
      channels = await getContactChannels(conversation.contact_id);
    }
    await updateConversation(id, { unread_count: 0 });
    res.json({ conversation: { ...conversation, unread_count: 0 }, messages, notes, contact, channels });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch conversation' });
  }
});

router.post('/conversations/:id/takeover', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const conversation = await updateConversation(id, {
      handling_mode: 'human',
      bot_paused: true,
      assignee_id: req.user!.id,
    });
    await writeAuditLog({
      workspace_id: req.user!.workspace_id,
      user_id: req.user!.id,
      action: 'conversation.takeover',
      entity_type: 'conversation',
      entity_id: id,
    });
    res.json(conversation);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to take over' });
  }
});

router.post('/conversations/:id/return-ai', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const conversation = await updateConversation(id, {
      handling_mode: 'ai',
      bot_paused: false,
      stage: 'answer',
    });
    await writeAuditLog({
      workspace_id: req.user!.workspace_id,
      user_id: req.user!.id,
      action: 'conversation.return_ai',
      entity_type: 'conversation',
      entity_id: id,
    });
    res.json(conversation);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to return to AI' });
  }
});

router.post('/conversations/:id/pause', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const { paused } = req.body as { paused: boolean };
    const conversation = await updateConversation(id, {
      bot_paused: paused,
      handling_mode: paused ? 'paused' : 'ai',
    });
    res.json(conversation);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update conversation' });
  }
});

router.post('/conversations/:id/assign', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const { assignee_id } = req.body as { assignee_id: number };
    const conversation = await updateConversation(id, {
      assignee_id,
      handling_mode: 'human',
      bot_paused: true,
    });
    await writeAuditLog({
      workspace_id: req.user!.workspace_id,
      user_id: req.user!.id,
      action: 'conversation.assign',
      entity_type: 'conversation',
      entity_id: id,
      details: { assignee_id },
    });
    res.json(conversation);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to assign' });
  }
});

router.post('/conversations/:id/status', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const { status } = req.body as { status: 'open' | 'pending' | 'closed' };
    const conversation = await updateConversation(id, { status });
    res.json(conversation);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

router.post('/conversations/:id/mark-unread', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    res.json(await updateConversation(paramId(req), { unread_count: 1 }));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to mark conversation unread' });
  }
});

router.post('/conversations/:id/reply', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const { message, internal } = req.body as { message: string; internal?: boolean };
    if (!message?.trim()) {
      res.status(400).json({ error: 'Message required' });
      return;
    }
    const conversation = await getConversationById(id);
    if (!conversation) {
      res.status(404).json({ error: 'Not found' });
      return;
    }

    if (internal) {
      const note = await addInternalNote({
        conversation_id: id,
        contact_id: conversation.contact_id ?? undefined,
        author_id: req.user!.id,
        body: message.trim(),
      });
      res.json({ ok: true, note });
      return;
    }

    if ((conversation.handling_mode ?? 'ai') === 'ai') {
      await updateConversation(id, {
        handling_mode: 'human',
        bot_paused: true,
        assignee_id: req.user!.id,
      });
    }

    const sendResult = await sendAndSaveChannelReply(conversation, message.trim(), {
      isAi: false,
      staffUserId: req.user!.id,
    });
    if (!sendResult.delivered) {
      res.status(502).json({
        ok: false,
        error: sendResult.error || 'WhatsApp send failed',
        delivery_status: 'failed',
      });
      return;
    }
    res.json({ ok: true, delivery_status: 'sent', externalId: sendResult.externalId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

router.post('/conversations/:id/suggest', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const conversation = await getConversationById(id);
    if (!conversation) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const history = await getRecentMessages(id);
    const lastInbound = history.find((m) => m.direction === 'inbound');
    const businessName = (await getBusinessConfig('business_name')) ?? 'Bokas Tech';
    const faqs = await getActiveFaqs();
    const ai = await generateReply(
      lastInbound?.content ?? 'Suggest a helpful reply',
      conversation.stage,
      history,
      businessName,
      { business_name: businessName },
      faqs,
      conversation.qualification
    );
    res.json({ suggestion: ai.reply });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to suggest reply' });
  }
});

router.post('/conversations/:id/notes', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const { body } = req.body as { body: string };
    const conversation = await getConversationById(id);
    if (!conversation) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const note = await addInternalNote({
      conversation_id: id,
      contact_id: conversation.contact_id ?? undefined,
      author_id: req.user!.id,
      body: body?.trim() || '',
    });
    res.json(note);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add note' });
  }
});

/** Contacts */
router.get('/contacts', requireAuth, async (req, res) => {
  try {
    const search = req.query.q as string | undefined;
    const contacts = await listContacts(req.user!.workspace_id, search);
    res.json(contacts);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to list contacts' });
  }
});

router.get('/contacts/:id', requireAuth, async (req, res) => {
  try {
    const id = paramId(req);
    const contact = await getContactById(id);
    if (!contact) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const channels = await getContactChannels(id);
    const notes = await listInternalNotes(undefined, id);
    const allConvos = await getConversations();
    const conversations = allConvos.filter((c) => c.contact_id === id);
    res.json({ contact, channels, notes, conversations });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load contact' });
  }
});

router.patch('/contacts/:id', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const contact = await updateContactDetails(id, req.body);
    res.json(contact);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update contact' });
  }
});

router.post('/contacts', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const { display_name, primary_phone, primary_email, company } = req.body as {
      display_name?: string;
      primary_phone?: string;
      primary_email?: string;
      company?: string;
    };
    const channel = primary_email ? 'email' : primary_phone ? 'whatsapp' : 'platform';
    const externalId =
      primary_email || primary_phone || `manual_${Date.now()}`;
    const contact = await resolveOrCreateContact({
      channel,
      externalId,
      phone: primary_phone,
      email: primary_email,
      customerName: display_name,
      workspaceId: req.user!.workspace_id,
    });
    if (company) {
      await updateContactDetails(contact.id, { company });
    }
    res.json(contact);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create contact' });
  }
});

/** Tasks */
router.get('/tasks', requireAuth, async (req, res) => {
  try {
    const status = req.query.status as string | undefined;
    res.json(await listTasks(req.user!.workspace_id, status));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to list tasks' });
  }
});

router.post('/tasks', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const task = await createTask({
      workspace_id: req.user!.workspace_id,
      created_by: req.user!.id,
      ...req.body,
    });
    res.json(task);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create task' });
  }
});

router.patch('/tasks/:id', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    res.json(await updateTask(paramId(req), req.body));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update task' });
  }
});

/** Tickets */
router.get('/tickets', requireAuth, async (req, res) => {
  try {
    const status = req.query.status as string | undefined;
    res.json(await listTickets(req.user!.workspace_id, status));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to list tickets' });
  }
});

router.post('/tickets', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const ticket = await createTicket({
      workspace_id: req.user!.workspace_id,
      created_by: req.user!.id,
      ...req.body,
    });
    res.json(ticket);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create ticket' });
  }
});

router.patch('/tickets/:id', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    res.json(await updateTicket(paramId(req), req.body));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update ticket' });
  }
});

/** Knowledge base */
router.get('/knowledge', requireAuth, async (req, res) => {
  try {
    res.json(await listKnowledgeBase(req.user!.workspace_id));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to list knowledge base' });
  }
});

router.post('/knowledge', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    const { title, body, category } = req.body as {
      title: string;
      body: string;
      category?: string;
    };
    res.json(
      await createKnowledgeArticle({
        workspace_id: req.user!.workspace_id,
        title,
        body,
        category,
      })
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create article' });
  }
});

router.patch('/knowledge/:id', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    res.json(await updateKnowledgeArticle(paramId(req), req.body));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update article' });
  }
});

router.delete('/knowledge/:id', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    await deleteKnowledgeArticle(paramId(req));
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete article' });
  }
});

/** Team */
router.get('/team', requireAuth, async (req, res) => {
  try {
    res.json(await listTeamMembers(req.user!.workspace_id));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to list team' });
  }
});

router.post('/team', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    const { email, password, display_name, role } = req.body as {
      email: string;
      password: string;
      display_name: string;
      role?: Role;
    };
    if (!email || !password || !display_name) {
      res.status(400).json({ error: 'email, password, display_name required' });
      return;
    }
    const member = await createTeamMember({
      workspace_id: req.user!.workspace_id,
      email,
      password_hash: hashPassword(password),
      display_name,
      role: role ?? 'agent',
    });
    res.json(member);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create team member' });
  }
});

router.patch('/team/:id', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    if (paramId(req) === req.user!.id && req.body.active === false) {
      res.status(400).json({ error: 'You cannot deactivate your own account' });
      return;
    }
    const member = await updateTeamMember(paramId(req), req.body);
    await writeAuditLog({ workspace_id: req.user!.workspace_id, user_id: req.user!.id, action: 'team.update', entity_type: 'user', entity_id: paramId(req), details: { role: req.body.role, active: req.body.active } });
    res.json(member);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update team member' });
  }
});

/** Automations & reports */
router.get('/automations', requireAuth, async (req, res) => {
  try {
    res.json(await listAutomations(req.user!.workspace_id));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to list automations' });
  }
});

router.post('/automations', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    const { name, trigger_type, conditions, actions, active } = req.body;
    if (!name?.trim() || !trigger_type?.trim() || !Array.isArray(actions) || actions.length === 0) {
      res.status(400).json({ error: 'Name, trigger, and at least one action are required' });
      return;
    }
    const automation = await createAutomation({ workspace_id: req.user!.workspace_id, name: name.trim(), trigger_type, conditions, actions, active });
    await writeAuditLog({ workspace_id: req.user!.workspace_id, user_id: req.user!.id, action: 'automation.create', entity_type: 'automation', entity_id: (automation as { id: number }).id });
    res.json(automation);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create automation' });
  }
});

router.patch('/automations/:id', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    const automation = await updateAutomation(paramId(req), req.body);
    res.json(automation);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update automation' });
  }
});

router.get('/reports/summary', requireAuth, async (req, res) => {
  try {
    res.json(await getReportSummary(req.user!.workspace_id));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load reports' });
  }
});

router.get('/reports/export.csv', requireAuth, async (req, res) => {
  try {
    const summary = await getReportSummary(req.user!.workspace_id) as Record<string, number>;
    const lines = ['metric,value', ...Object.entries(summary).map(([key, value]) => `${key},${value}`)];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bokas-report-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(lines.join('\n'));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to export report' });
  }
});

router.get('/integrations', requireAuth, async (req, res) => {
  try {
    const rows = await listIntegrations(req.user!.workspace_id);
    const link = getWhatsAppLinkStatus();
    const google = await getGoogleStatus();
    res.json({
      integrations: rows,
      live: {
        whatsapp: link.connected || isConfigured('whatsapp'),
        whatsappLink: link,
        cloud: getWhatsAppCloudStatus(),
        google,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load integrations' });
  }
});

/** Legacy leads / faqs kept for compatibility */
router.get('/leads', requireAuth, async (req, res) => {
  try {
    res.json(await getLeads(req.query.status as string | undefined));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch leads' });
  }
});

router.patch('/leads/:id', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    await updateLeadStatus(paramId(req), (req.body as { status: string }).status);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update lead' });
  }
});

router.get('/faqs', requireAuth, async (_req, res) => {
  try {
    res.json(await getAllFaqs());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch FAQs' });
  }
});

router.post('/faqs', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    const { question, answer, category } = req.body as {
      question: string;
      answer: string;
      category?: string;
    };
    res.json(await createFaq(question, answer, category));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create FAQ' });
  }
});

router.patch('/faqs/:id', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    res.json(await updateFaq(paramId(req), req.body));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update FAQ' });
  }
});

router.delete('/faqs/:id', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    await deleteFaq(paramId(req));
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete FAQ' });
  }
});

router.get('/config', requireAuth, async (_req, res) => {
  try {
    const cfg = await getAllBusinessConfig();
    const safe = { ...cfg };
    if (safe.google_refresh_token) {
      safe.google_refresh_token = safe.google_refresh_token ? '(connected)' : '';
    }
    res.json(safe);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch config' });
  }
});

router.patch('/config', requireAuth, requireRole('manager'), async (req, res) => {
  try {
    const updates = req.body as Record<string, string>;
    for (const [key, value] of Object.entries(updates)) {
      if (key === 'google_refresh_token') continue;
      await setBusinessConfig(key, value);
    }
    await writeAuditLog({
      workspace_id: req.user!.workspace_id,
      user_id: req.user!.id,
      action: 'settings.update',
      details: { keys: Object.keys(updates) },
    });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update config' });
  }
});

router.get('/appointments', requireAuth, async (req, res) => {
  try {
    res.json(await getAppointments(req.query.status as string | undefined));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch appointments' });
  }
});

router.get('/appointments/slots', requireAuth, async (_req, res) => {
  try {
    const slots = await listAvailableSlots(6);
    res.json(
      slots.map((s) => ({
        start: s.start.toISOString(),
        end: s.end.toISOString(),
        label: s.label,
      }))
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to list slots' });
  }
});

router.post('/appointments/:id/cancel', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const appt = await getAppointmentById(id);
    if (!appt) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (appt.google_event_id) await cancelCalendarEvent(appt.google_event_id);
    res.json(await updateAppointment(id, { status: 'cancelled' }));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to cancel appointment' });
  }
});

router.post('/appointments/:id/reschedule', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const id = paramId(req);
    const { start, end } = req.body as { start: string; end: string };
    const appt = await getAppointmentById(id);
    if (!appt) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const startsAt = new Date(start);
    const endsAt = new Date(end);
    if (appt.google_event_id) {
      await rescheduleCalendarEvent(appt.google_event_id, startsAt, endsAt, appt.timezone);
    }
    res.json(
      await updateAppointment(id, {
        starts_at: startsAt,
        ends_at: endsAt,
        status: 'confirmed',
      })
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to reschedule' });
  }
});

router.get('/google/status', requireAuth, async (_req, res) => {
  try {
    res.json(await getGoogleStatus());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to get Google status' });
  }
});

router.get('/google/connect', requireAuth, requireRole('manager'), (_req, res) => {
  if (!isGoogleConfigured()) {
    res.status(400).json({
      error: 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in environment',
    });
    return;
  }
  res.json({ url: getAuthUrl('admin') });
});

router.get('/google/callback', async (req, res) => {
  try {
    const code = req.query.code as string | undefined;
    if (!code) {
      res.status(400).send('Missing code');
      return;
    }
    const { email } = await exchangeCode(code);
    res.send(
      `<html><body style="font-family:sans-serif;padding:2rem">
        <h1>Google connected — Bokas Tech</h1>
        <p>Account: ${email}</p>
        <p><a href="/admin">Back to dashboard</a></p>
        <script>setTimeout(()=>location.href='/admin',1500)</script>
      </body></html>`
    );
  } catch (err) {
    console.error(err);
    res.status(500).send(`OAuth failed: ${err instanceof Error ? err.message : 'unknown'}`);
  }
});

router.post('/google/disconnect', requireAuth, requireRole('manager'), async (_req, res) => {
  try {
    await disconnectGoogle();
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to disconnect' });
  }
});

/** In-dashboard web channel / test chat */
router.post('/web-chat', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const { message, reset, externalId } = req.body as {
      message?: string;
      reset?: boolean;
      externalId?: string;
    };
    const ext = externalId || TEST_USER;

    if (reset) {
      await resetTestConversation(ext, 'platform');
      res.json({ ok: true, messages: [] });
      return;
    }

    if (!message?.trim()) {
      res.status(400).json({ error: 'Message required' });
      return;
    }

    await processIncomingMessage({
      channel: 'platform',
      externalId: ext,
      phone: ext,
      messageId: `web_${Date.now()}`,
      text: message.trim(),
      customerName: 'Web Platform User',
    });

    const conv = await getOrCreateConversation('platform', ext);
    const messages = await getMessagesByConversation(conv.id);
    res.json({
      ok: true,
      conversation: conv,
      messages,
      aiMode: isConfigured('gemini') ? 'gemini' : 'faq-fallback',
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Web chat failed' });
  }
});

router.get('/web-chat', requireAuth, async (req, res) => {
  try {
    const ext = (req.query.externalId as string) || TEST_USER;
    const conv = await getOrCreateConversation('platform', ext);
    const messages = await getMessagesByConversation(conv.id);
    res.json({ conversation: conv, messages });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load web chat' });
  }
});

// Keep old test-chat aliases
router.post('/test-chat', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const { message, reset } = req.body as { message?: string; reset?: boolean };
    const ext = TEST_USER;
    if (reset) {
      await resetTestConversation(ext, 'platform');
      res.json({ ok: true, messages: [] });
      return;
    }
    if (!message?.trim()) {
      res.status(400).json({ error: 'Message required' });
      return;
    }
    await processIncomingMessage({
      channel: 'platform',
      externalId: ext,
      phone: ext,
      messageId: `web_${Date.now()}`,
      text: message.trim(),
      customerName: 'Web Platform User',
    });
    const conv = await getOrCreateConversation('platform', ext);
    const messages = await getMessagesByConversation(conv.id);
    res.json({
      ok: true,
      conversation: conv,
      messages,
      aiMode: isConfigured('gemini') ? 'gemini' : 'faq-fallback',
      whatsappReady: isConfigured('whatsapp'),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Test chat failed' });
  }
});

router.get('/test-chat', requireAuth, async (_req, res) => {
  try {
    const conv = await getOrCreateConversation('platform', TEST_USER);
    const messages = await getMessagesByConversation(conv.id);
    res.json({
      conversation: conv,
      messages,
      aiMode: isConfigured('gemini') ? 'gemini' : 'faq-fallback',
      whatsappReady: isConfigured('whatsapp'),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load test chat' });
  }
});

router.get('/status', requireAuth, async (_req, res) => {
  const link = getWhatsAppLinkStatus();
  const google = await getGoogleStatus();
  res.json({
    database: isConfigured('database') ? 'postgres' : 'memory',
    ai: isConfigured('gemini') ? 'gemini' : 'faq-fallback',
    whatsapp: link.connected || isConfigured('whatsapp'),
    whatsappLink: link,
    google,
    workspace: 'Bokas Tech',
  });
});

router.get('/whatsapp', requireAuth, (_req, res) => {
  res.json({
    ...getWhatsAppLinkStatus(),
    cloud: getWhatsAppCloudStatus(),
  });
});

router.get('/whatsapp/cloud', requireAuth, (_req, res) => {
  res.json(getWhatsAppCloudStatus());
});

router.post('/whatsapp/test', requireAuth, requireRole('manager'), async (req, res) => {
  const link = getWhatsAppLinkStatus();
  const cloud = getWhatsAppCloudStatus();
  const checks = {
    token_saved: cloud.hasToken,
    phone_number_connected: !!cloud.phoneNumberId || link.connected,
    configuration_complete: cloud.configured || link.connected,
  };
  await writeAuditLog({ workspace_id: req.user!.workspace_id, user_id: req.user!.id, action: 'integration.whatsapp_test', details: checks });
  res.status(checks.configuration_complete ? 200 : 422).json({ ok: checks.configuration_complete, checks, message: checks.configuration_complete ? 'WhatsApp configuration is ready' : 'WhatsApp configuration needs attention' });
});

router.post('/whatsapp/cloud', requireAuth, requireRole('manager'), (req, res) => {
  try {
    const { token, phoneNumberId, verifyToken } = req.body as {
      token?: string;
      phoneNumberId?: string;
      verifyToken?: string;
    };
    saveWhatsAppCloudConfig({ token, phoneNumberId, verifyToken });
    res.json({ ok: true, ...getWhatsAppCloudStatus() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save Cloud API config' });
  }
});

router.post('/whatsapp/connect', requireAuth, requireRole('manager'), async (_req, res) => {
  try {
    await startPersonalWhatsApp();
    await new Promise((r) => setTimeout(r, 1500));
    res.json(getWhatsAppLinkStatus());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start WhatsApp connection' });
  }
});

router.post('/whatsapp/logout', requireAuth, requireRole('manager'), async (_req, res) => {
  try {
    await logoutPersonalWhatsApp();
    res.json({ ok: true, ...getWhatsAppLinkStatus() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to logout WhatsApp' });
  }
});

export default router;
