import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  WASocket,
  proto,
} from '@whiskeysockets/baileys';
import qrcode from 'qrcode';
import path from 'path';
import fs from 'fs';
import pino from 'pino';
import { Boom } from '@hapi/boom';
import { processIncomingMessage } from '../conversation/engine';

const AUTH_DIR = path.join(process.cwd(), 'wa_auth');
const logger = pino({ level: 'silent' });

type ConnectionStatus = 'disconnected' | 'qr' | 'connecting' | 'connected';

let sock: WASocket | null = null;
let status: ConnectionStatus = 'disconnected';
let latestQrDataUrl: string | null = null;
let connectedPhone: string | null = null;
let starting = false;

export function getWhatsAppLinkStatus() {
  return {
    status,
    connected: status === 'connected',
    phone: connectedPhone,
    qr: status === 'qr' ? latestQrDataUrl : null,
  };
}

export function isPersonalWhatsAppConnected(): boolean {
  return status === 'connected' && !!sock;
}

export async function sendViaPersonalWhatsApp(
  to: string,
  text: string
): Promise<string | null> {
  if (!sock || status !== 'connected') {
    return null;
  }

  const jid = to.includes('@') ? to : `${to.replace(/\D/g, '')}@s.whatsapp.net`;
  const result = await sock.sendMessage(jid, { text });
  return result?.key?.id ?? null;
}

export async function startPersonalWhatsApp(): Promise<void> {
  if (starting || status === 'connected') {
    return;
  }
  if (status === 'connecting' || status === 'qr') {
    return;
  }
  starting = true;
  status = 'connecting';

  try {
    if (!fs.existsSync(AUTH_DIR)) {
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
      version,
      auth: state,
      logger,
      printQRInTerminal: false,
      syncFullHistory: false,
      markOnlineOnConnect: false,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        status = 'qr';
        latestQrDataUrl = await qrcode.toDataURL(qr);
        starting = false;
        console.log('WhatsApp Business QR ready — scan in Admin → WhatsApp Business');
      }

      if (connection === 'open') {
        status = 'connected';
        latestQrDataUrl = null;
        const id = sock?.user?.id ?? '';
        connectedPhone = id.split(':')[0] || id.split('@')[0] || null;
        console.log(`WhatsApp connected as ${connectedPhone}`);
        starting = false;
      }

      if (connection === 'close') {
        const code = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
        const shouldReconnect = code !== DisconnectReason.loggedOut;
        status = 'disconnected';
        connectedPhone = null;
        latestQrDataUrl = null;
        sock = null;
        starting = false;

        console.log(`WhatsApp disconnected (code ${code}). Reconnect: ${shouldReconnect}`);

        if (shouldReconnect) {
          setTimeout(() => {
            startPersonalWhatsApp().catch(console.error);
          }, 3000);
        } else {
          try {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          } catch {
            // ignore
          }
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;

      for (const msg of messages) {
        try {
          await handleIncomingBaileysMessage(msg);
        } catch (err) {
          console.error('Error handling WhatsApp message:', err);
        }
      }
    });
  } catch (err) {
    console.error('Failed to start WhatsApp:', err);
    status = 'disconnected';
    starting = false;
    throw err;
  }
}

export async function logoutPersonalWhatsApp(): Promise<void> {
  try {
    if (sock) {
      await sock.logout();
    }
  } catch {
    // ignore
  }
  sock = null;
  status = 'disconnected';
  connectedPhone = null;
  latestQrDataUrl = null;
  starting = false;
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

async function handleIncomingBaileysMessage(msg: proto.IWebMessageInfo): Promise<void> {
  if (!msg.message || !msg.key || msg.key.fromMe) return;

  const remoteJid = msg.key.remoteJid;
  if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@g.us')) {
    return;
  }

  const text =
    msg.message.conversation ||
    msg.message.extendedTextMessage?.text ||
    msg.message.imageMessage?.caption ||
    '';

  if (!text.trim()) return;

  const from = remoteJid.replace(/@s\.whatsapp\.net$/, '').replace(/@lid$/, '');
  const customerName = msg.pushName ?? undefined;

  await processIncomingMessage({
    from,
    messageId: msg.key.id ?? `baileys_${Date.now()}`,
    text: text.trim(),
    customerName,
  });
}
