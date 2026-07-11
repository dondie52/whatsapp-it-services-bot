import { Router, Request, Response } from 'express';
import { config, isConfigured } from '../config';
import {
  getOrCreateConversation,
  getMessagesByConversation,
  getBusinessConfig,
  resetTestConversation,
} from '../db/queries';
import { processIncomingMessage } from '../conversation/engine';
import { getGoogleStatus } from '../google/oauth';
import { getUserBySession, rateLimit } from '../auth';

/**
 * Authenticated internal web-platform channel.
 * Not a public marketing chatbot — requires staff session.
 */
const router = Router();

async function requireStaff(req: Request, res: Response): Promise<boolean> {
  const token = req.cookies?.session_token || req.cookies?.admin_token;
  if (token === config.admin.password) return true;
  const user = token ? await getUserBySession(token) : null;
  if (!user) {
    res.status(401).json({ error: 'Unauthorized — sign in to the Bokas Tech dashboard' });
    return false;
  }
  return true;
}

function sessionId(req: Request): string | null {
  const fromBody = (req.body as { sessionId?: string })?.sessionId;
  const fromQuery = req.query.sessionId;
  const raw = fromBody || (Array.isArray(fromQuery) ? fromQuery[0] : fromQuery);
  if (typeof raw !== 'string' || !/^[a-zA-Z0-9_-]{8,64}$/.test(raw)) return null;
  return raw;
}

function externalId(sid: string): string {
  return `web_${sid}`;
}

router.get('/config', async (req: Request, res: Response) => {
  if (!(await requireStaff(req, res))) return;
  try {
    const businessName = (await getBusinessConfig('business_name')) ?? 'Bokas Tech';
    const greeting =
      (await getBusinessConfig('greeting')) ??
      `Hello, welcome to ${businessName}. I'm the ${businessName} AI receptionist. How may I assist you today?`;
    const hours = (await getBusinessConfig('business_hours')) ?? '';
    const google = await getGoogleStatus();
    const mode = isConfigured('database') ? 'postgres' : 'local';
    res.json({
      businessName,
      greeting,
      hours,
      mode,
      modeLabel: mode === 'local' ? 'Local demo' : 'Connected',
      ai: isConfigured('gemini') ? 'gemini' : 'faq-fallback',
      googleConnected: google.connected,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load config' });
  }
});

router.get('/', async (req: Request, res: Response) => {
  if (!(await requireStaff(req, res))) return;
  try {
    const sid = sessionId(req);
    if (!sid) {
      res.status(400).json({ error: 'sessionId required' });
      return;
    }
    const conv = await getOrCreateConversation('platform', externalId(sid));
    const messages = await getMessagesByConversation(conv.id);
    res.json({ conversation: conv, messages });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load chat' });
  }
});

router.post('/', async (req: Request, res: Response) => {
  if (!(await requireStaff(req, res))) return;
  try {
    const ip = req.ip || 'unknown';
    if (!rateLimit(`chat:${ip}`, 60, 60_000)) {
      res.status(429).json({ error: 'Rate limit exceeded' });
      return;
    }

    const sid = sessionId(req);
    if (!sid) {
      res.status(400).json({ error: 'sessionId required (8–64 chars)' });
      return;
    }

    const { message, reset, name } = req.body as {
      message?: string;
      reset?: boolean;
      name?: string;
    };

    const ext = externalId(sid);

    if (reset) {
      await resetTestConversation(ext, 'platform');
      res.json({ ok: true, messages: [] });
      return;
    }

    if (!message?.trim()) {
      res.status(400).json({ error: 'Message required' });
      return;
    }

    if (message.trim().length > 2000) {
      res.status(400).json({ error: 'Message too long' });
      return;
    }

    await processIncomingMessage({
      channel: 'platform',
      externalId: ext,
      phone: ext,
      messageId: `web_${Date.now()}`,
      text: message.trim(),
      customerName: typeof name === 'string' ? name.slice(0, 80) : undefined,
    });

    const conv = await getOrCreateConversation('platform', ext);
    const messages = await getMessagesByConversation(conv.id);
    res.json({ ok: true, conversation: conv, messages });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Chat failed' });
  }
});

export default router;
