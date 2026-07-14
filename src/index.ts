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

const nextAdminPath = path.join(__dirname, '../admin-next-dist');
const legacyAdminPath = path.join(__dirname, '../admin');

app.use('/admin-legacy', express.static(legacyAdminPath));
app.use('/admin', express.static(nextAdminPath));
app.get('/admin/{*path}', (_req, res) => {
  res.sendFile(path.join(nextAdminPath, 'index.html'));
});
app.get('/admin-next', (_req, res) => res.redirect(302, '/admin'));
app.get('/admin-next/{*path}', (req, res) => {
  const suffix = req.params.path;
  res.redirect(302, `/admin/${Array.isArray(suffix) ? suffix.join('/') : suffix}`);
});

app.get('/privacy', (_req, res) => {
  res.sendFile(path.join(__dirname, '../admin/privacy.html'));
});

app.get('/', (_req, res) => {
  const cloudConfigured = !!(config.whatsapp.token && config.whatsapp.phoneNumberId);
  res
    .status(200)
    .type('html')
    .send(`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>Bokas Tech CRM</title>
          <style>
            body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0b1220; color: #e5eefc; display: grid; place-items: center; min-height: 100vh; }
            main { width: min(92vw, 720px); padding: 32px; border: 1px solid rgba(255,255,255,.12); border-radius: 16px; background: rgba(255,255,255,.04); box-shadow: 0 20px 60px rgba(0,0,0,.25); }
            h1 { margin: 0 0 8px; font-size: clamp(2rem, 4vw, 3rem); }
            p { margin: 0 0 12px; line-height: 1.6; color: rgba(229, 238, 252, .82); }
            a { color: #9bd3ff; }
            .meta { margin-top: 18px; font-size: .95rem; color: rgba(229, 238, 252, .72); }
          </style>
        </head>
        <body>
          <main>
            <h1>Bokas Tech CRM is running</h1>
            <p>Webhook bot and admin services are online.</p>
            <p>Health: <a href="/health">/health</a> | Admin: <a href="/admin">/admin</a> | Privacy: <a href="/privacy">/privacy</a></p>
            <p class="meta">WhatsApp Cloud: ${cloudConfigured ? 'configured' : 'not configured'}.</p>
          </main>
        </body>
      </html>`);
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
