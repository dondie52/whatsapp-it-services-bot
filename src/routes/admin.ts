import { Router, Request, Response, NextFunction } from 'express';
import { config, isConfigured, saveWhatsAppCloudConfig, getWhatsAppCloudStatus } from '../config';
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
  saveMessage,
  resetTestConversation,
  getOrCreateConversation,
} from '../db/queries';
import { sendWhatsAppText } from '../whatsapp/transport';
import {
  getWhatsAppLinkStatus,
  startPersonalWhatsApp,
  logoutPersonalWhatsApp,
} from '../whatsapp/baileys';
import { processIncomingMessage } from '../conversation/engine';

const TEST_PHONE = 'test_demo_user';

const router = Router();

function paramId(req: Request): number {
  const id = req.params.id;
  return parseInt(Array.isArray(id) ? id[0] : id, 10);
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const auth = req.headers.authorization;
  if (auth === `Bearer ${config.admin.password}`) {
    next();
    return;
  }
  const cookie = req.cookies?.admin_token;
  if (cookie === config.admin.password) {
    next();
    return;
  }
  res.status(401).json({ error: 'Unauthorized' });
}

router.post('/login', (req: Request, res: Response) => {
  const { password } = req.body as { password?: string };
  if (password === config.admin.password) {
    res.cookie('admin_token', password, {
      httpOnly: true,
      secure: config.nodeEnv === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.json({ ok: true });
  } else {
    res.status(401).json({ error: 'Invalid password' });
  }
});

router.post('/logout', (_req: Request, res: Response) => {
  res.clearCookie('admin_token');
  res.json({ ok: true });
});

router.get('/conversations', requireAuth, async (_req, res) => {
  try {
    const conversations = await getConversations();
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
    res.json({ conversation, messages });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch conversation' });
  }
});

router.post('/conversations/:id/pause', requireAuth, async (req, res) => {
  try {
    const id = paramId(req);
    const { paused } = req.body as { paused: boolean };
    const conversation = await updateConversation(id, { bot_paused: paused });
    res.json(conversation);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update conversation' });
  }
});

router.post('/conversations/:id/reply', requireAuth, async (req, res) => {
  try {
    const id = paramId(req);
    const { message } = req.body as { message: string };
    const conversation = await getConversationById(id);
    if (!conversation) {
      res.status(404).json({ error: 'Not found' });
      return;
    }

    const waId = await sendWhatsAppText(conversation.phone, message);
    await saveMessage(id, 'outbound', message, waId ?? undefined);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

router.get('/leads', requireAuth, async (req, res) => {
  try {
    const status = req.query.status as string | undefined;
    const leads = await getLeads(status);
    res.json(leads);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch leads' });
  }
});

router.patch('/leads/:id', requireAuth, async (req, res) => {
  try {
    const id = paramId(req);
    const { status } = req.body as { status: string };
    await updateLeadStatus(id, status);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update lead' });
  }
});

router.get('/faqs', requireAuth, async (_req, res) => {
  try {
    const faqs = await getAllFaqs();
    res.json(faqs);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch FAQs' });
  }
});

router.post('/faqs', requireAuth, async (req, res) => {
  try {
    const { question, answer, category } = req.body as {
      question: string;
      answer: string;
      category?: string;
    };
    const faq = await createFaq(question, answer, category);
    res.json(faq);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create FAQ' });
  }
});

router.patch('/faqs/:id', requireAuth, async (req, res) => {
  try {
    const id = paramId(req);
    const faq = await updateFaq(id, req.body);
    res.json(faq);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update FAQ' });
  }
});

router.delete('/faqs/:id', requireAuth, async (req, res) => {
  try {
    const id = paramId(req);
    await deleteFaq(id);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete FAQ' });
  }
});

router.get('/config', requireAuth, async (_req, res) => {
  try {
    const cfg = await getAllBusinessConfig();
    res.json(cfg);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch config' });
  }
});

router.patch('/config', requireAuth, async (req, res) => {
  try {
    const updates = req.body as Record<string, string>;
    for (const [key, value] of Object.entries(updates)) {
      await setBusinessConfig(key, value);
    }
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update config' });
  }
});

/** Simulate a customer message without WhatsApp — for testing before Meta setup */
router.post('/test-chat', requireAuth, async (req, res) => {
  try {
    const { message, reset } = req.body as { message?: string; reset?: boolean };

    if (reset) {
      await resetTestConversation(TEST_PHONE);
      res.json({ ok: true, messages: [] });
      return;
    }

    if (!message?.trim()) {
      res.status(400).json({ error: 'Message required' });
      return;
    }

    await processIncomingMessage({
      from: TEST_PHONE,
      messageId: `test_${Date.now()}`,
      text: message.trim(),
      customerName: 'Test Customer',
    });

    const conv = await getOrCreateConversation(TEST_PHONE);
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
    const conv = await getOrCreateConversation(TEST_PHONE);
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
  res.json({
    database: isConfigured('database') ? 'postgres' : 'memory',
    ai: isConfigured('gemini') ? 'gemini' : 'faq-fallback',
    whatsapp: link.connected || isConfigured('whatsapp'),
    whatsappLink: link,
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

router.post('/whatsapp/cloud', requireAuth, (req, res) => {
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

router.post('/whatsapp/connect', requireAuth, async (_req, res) => {
  try {
    await startPersonalWhatsApp();
    await new Promise((r) => setTimeout(r, 1500));
    res.json(getWhatsAppLinkStatus());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start WhatsApp connection' });
  }
});

router.post('/whatsapp/logout', requireAuth, async (_req, res) => {
  try {
    await logoutPersonalWhatsApp();
    res.json({ ok: true, ...getWhatsAppLinkStatus() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to logout WhatsApp' });
  }
});

export default router;
