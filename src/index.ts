import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { config } from './config';
import { ensureStoreReady } from './db/queries';
import { ensureDefaultAdmin } from './auth';
import webhookRouter from './routes/webhook';
import adminRouter from './routes/admin';
import chatRouter from './routes/chat';
import {
  startPersonalWhatsApp,
  getWhatsAppLinkStatus,
} from './whatsapp/baileys';
import { startEmailPoller } from './email/poller';
import { getGoogleStatus } from './google/oauth';

const app = express();

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.get('/health', async (_req, res) => {
  const link = getWhatsAppLinkStatus();
  const google = await getGoogleStatus();
  const cloudConfigured = !!(config.whatsapp.token && config.whatsapp.phoneNumberId);
  res.json({
    status: 'ok',
    workspace: 'Bokas Tech',
    timestamp: new Date().toISOString(),
    database: config.databaseUrl ? 'postgres' : 'memory',
    ai: config.gemini.apiKey ? 'gemini' : 'faq-fallback',
    whatsapp: link.connected || cloudConfigured,
    whatsappCloud: cloudConfigured,
    whatsappLink: link.status,
    google: google.connected ? google.email : 'disconnected',
  });
});

app.use('/webhook', webhookRouter);
app.use('/api/admin', adminRouter);
app.use('/api/chat', chatRouter);

app.use('/admin', express.static(path.join(__dirname, '../admin')));

const nextAdminPath = path.join(__dirname, '../admin-next-dist');
app.use('/admin-next', express.static(nextAdminPath));
app.get('/admin-next/{*path}', (_req, res) => {
  res.sendFile(path.join(nextAdminPath, 'index.html'));
});

app.get('/privacy', (_req, res) => {
  res.sendFile(path.join(__dirname, '../admin/privacy.html'));
});

// No public marketing site — redirect root to the authenticated dashboard
app.get('/', (_req, res) => {
  res.redirect(302, '/admin');
});

async function start() {
  ensureStoreReady();

  // Seed admin without blocking forever if Postgres is unreachable
  await Promise.race([
    ensureDefaultAdmin().catch((err) => console.warn('Default admin seed deferred:', err)),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);

  if (config.databaseUrl) {
    try {
      const { getPool } = await import('./db/pool');
      await Promise.race([
        getPool().query('SELECT 1'),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('DB ping timeout')), 3000)
        ),
      ]);
      console.log('Database connected (PostgreSQL)');
    } catch (err) {
      console.warn('Database not available:', err);
    }
  }

  if (!config.gemini.apiKey) {
    console.log('No GEMINI_API_KEY — using FAQ / knowledge base matching');
  } else {
    console.log(`AI: Google Gemini (${config.gemini.model})`);
  }

  // Prefer Meta Cloud API for production. Only start Baileys QR link when Cloud is not configured.
  if (!config.whatsapp.token || !config.whatsapp.phoneNumberId) {
    setTimeout(() => {
      startPersonalWhatsApp().catch((err) => {
        console.warn('WhatsApp personal link start deferred:', err);
      });
    }, 1500);
  } else {
    console.log('WhatsApp Cloud API configured — skipping personal QR link (safer for business numbers)');
  }

  startEmailPoller();

  const host = config.nodeEnv === 'production' ? '0.0.0.0' : '127.0.0.1';
  const server = app.listen(config.port, host, () => {
    const addr = server.address();
    console.log(`Bokas Tech CRM running on port ${config.port}`);
    console.log(`Listen address: ${JSON.stringify(addr)}`);
    console.log(`Dashboard:    http://127.0.0.1:${config.port}/admin`);
    console.log(`Login: ${config.admin.email} / ${config.admin.password}`);
  });
  server.on('error', (err) => {
    console.error('HTTP server listen error:', err);
  });
}

start().catch(console.error);
