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

/** Peer id (phone or LID digits) → full JID used for outbound sends */
const sendJidByPeer = new Map<string, string>();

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

export function looksLikePhoneNumber(digits: string): boolean {
  return /^\d{8,15}$/.test(digits);
}

function registerSendJid(...peers: Array<string | undefined | null>): void {
  const jid = peers.find((p) => p && p.includes('@'));
  if (!jid) return;
  for (const peer of peers) {
    if (!peer) continue;
    const key = peer.includes('@') ? peer.split('@')[0].split(':')[0] : peer.replace(/\D/g, '');
    if (key) sendJidByPeer.set(key, jid);
  }
}

function extractAltJid(msg: proto.IWebMessageInfo): string | undefined {
  const key = msg.key as proto.IMessageKey & {
    remoteJidAlt?: string | null;
    participantAlt?: string | null;
    senderPn?: string | null;
  };
  const candidates = [key.remoteJidAlt, key.participantAlt, key.senderPn];
  for (const c of candidates) {
    if (c && (c.endsWith('@s.whatsapp.net') || c.endsWith('@lid'))) {
      return c;
    }
  }
  return undefined;
}

async function resolveOutboundJid(to: string): Promise<string> {
  if (to.includes('@')) return to;

  const digits = to.replace(/\D/g, '');
  const mapped = sendJidByPeer.get(digits) || sendJidByPeer.get(to);
  if (mapped) return mapped;

  if (sock && looksLikePhoneNumber(digits)) {
    try {
      const result = await sock.onWhatsApp(digits);
      const found = result?.find((r) => r.exists && r.jid);
      if (found?.jid) {
        registerSendJid(digits, found.jid);
        return found.jid;
      }
    } catch (err) {
      console.warn('onWhatsApp lookup failed:', err);
    }
  }

  // LID ids must keep @lid — rewriting to @s.whatsapp.net breaks sends
  if (!looksLikePhoneNumber(digits)) {
    return `${digits}@lid`;
  }

  return `${digits}@s.whatsapp.net`;
}

export async function sendViaPersonalWhatsApp(
  to: string,
  text: string
): Promise<string | null> {
  if (!sock || status !== 'connected') {
    return null;
  }

  const jid = await resolveOutboundJid(to);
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
  sendJidByPeer.clear();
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

  const altJid = extractAltJid(msg);
  registerSendJid(remoteJid, altJid);

  let phone: string | undefined;
  let from: string;

  if (remoteJid.endsWith('@s.whatsapp.net')) {
    phone = remoteJid.replace(/@s\.whatsapp\.net$/, '').split(':')[0];
    from = phone;
  } else if (remoteJid.endsWith('@lid')) {
    const lid = remoteJid.replace(/@lid$/, '').split(':')[0];
    if (altJid?.endsWith('@s.whatsapp.net')) {
      phone = altJid.replace(/@s\.whatsapp\.net$/, '').split(':')[0];
      from = phone;
      registerSendJid(phone, lid, remoteJid);
    } else {
      from = lid;
      // Prefer sending back on the LID chat that delivered the message
      registerSendJid(lid, remoteJid);
    }
  } else {
    from = remoteJid.split('@')[0].split(':')[0];
  }

  const customerName = msg.pushName ?? undefined;

  await processIncomingMessage({
    from,
    messageId: msg.key.id ?? `baileys_${Date.now()}`,
    text: text.trim(),
    customerName,
  });
}
