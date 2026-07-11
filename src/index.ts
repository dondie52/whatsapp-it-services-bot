import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { config } from './config';
import { ensureStoreReady } from './db/queries';
import webhookRouter from './routes/webhook';
import adminRouter from './routes/admin';
import {
  startPersonalWhatsApp,
  getWhatsAppLinkStatus,
} from './whatsapp/baileys';

const app = express();

app.use(express.json());
app.use(cookieParser());

app.get('/health', (_req, res) => {
  const link = getWhatsAppLinkStatus();
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    database: config.databaseUrl ? 'postgres' : 'memory',
    ai: config.gemini.apiKey ? 'gemini' : 'faq-fallback',
    whatsapp: link.connected || !!(config.whatsapp.token && config.whatsapp.phoneNumberId),
    whatsappLink: link.status,
  });
});

app.use('/webhook', webhookRouter);
app.use('/api/admin', adminRouter);

app.use('/admin', express.static(path.join(__dirname, '../admin')));

app.get('/privacy', (_req, res) => {
  res.sendFile(path.join(__dirname, '../admin/privacy.html'));
});

app.get('/', (_req, res) => {
  res.redirect('/admin');
});

async function start() {
  ensureStoreReady();

  if (config.databaseUrl) {
    try {
      const { getPool } = await import('./db/pool');
      await getPool().query('SELECT 1');
      console.log('Database connected (PostgreSQL)');
    } catch (err) {
      console.warn('Database not available:', err);
    }
  }

  if (!config.gemini.apiKey) {
    console.log('No GEMINI_API_KEY — using free FAQ keyword matching');
  } else {
    console.log(`AI: Google Gemini (${config.gemini.model})`);
  }

  // Auto-start WhatsApp Business link (QR in admin if not linked yet)
  startPersonalWhatsApp().catch((err) => {
    console.warn('WhatsApp Business link start deferred:', err);
  });

  app.listen(config.port, '0.0.0.0', () => {
    console.log(`Server running on port ${config.port}`);
    console.log(`Admin dashboard: http://localhost:${config.port}/admin`);
    console.log(`Password: ${config.admin.password}`);
    console.log('Open Admin → WhatsApp Business and scan the QR with the Business app');
  });
}

start().catch(console.error);
