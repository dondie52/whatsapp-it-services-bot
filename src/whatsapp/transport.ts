import { config } from '../config';
import { sendTextMessage as sendCloudApi } from './client';
import {
  getWhatsAppLinkStatus,
  isPersonalWhatsAppConnected,
  looksLikePhoneNumber,
  sendViaPersonalWhatsApp,
} from './baileys';

/**
 * Send a WhatsApp text message via personal link (Baileys) or Meta Cloud API.
 * Throws when nothing can deliver the message so egress can mark delivery_status failed.
 */
export async function sendWhatsAppText(to: string, text: string): Promise<string | null> {
  let baileysError: string | undefined;
  const link = getWhatsAppLinkStatus();

  if (isPersonalWhatsAppConnected()) {
    try {
      const id = await sendViaPersonalWhatsApp(to, text);
      if (id) return id;
      baileysError = 'Personal WhatsApp send returned no message id';
    } catch (err) {
      baileysError = err instanceof Error ? err.message : 'Personal WhatsApp send failed';
      console.error('Personal WhatsApp send failed:', err);
    }
  }

  const cloudReady = !!(config.whatsapp.token && config.whatsapp.phoneNumberId);

  // Personal WhatsApp is waiting for QR — Cloud may still be tried, but failures must
  // tell staff to re-scan (Render wipes wa_auth on free-plan redeploys).
  if (!isPersonalWhatsAppConnected() && (link.status === 'qr' || link.status === 'connecting')) {
    if (cloudReady) {
      try {
        const digits = to.replace(/\D/g, '');
        if (!looksLikePhoneNumber(digits)) {
          throw new Error('Recipient is not a phone number (LID)');
        }
        return await sendCloudApi(to, text);
      } catch (err) {
        const cloudMsg = err instanceof Error ? err.message : 'Cloud API send failed';
        throw new Error(
          `WhatsApp phone link needs QR scan (Admin → Integrations). Cloud fallback also failed: ${cloudMsg}`
        );
      }
    }
    throw new Error(
      'WhatsApp phone link not connected — open Admin → Integrations and scan the QR code with your phone'
    );
  }

  if (cloudReady) {
    const digits = to.replace(/\D/g, '');
    if (!looksLikePhoneNumber(digits)) {
      throw new Error(
        baileysError
          ? `${baileysError}; Cloud API skipped (recipient is not a phone number)`
          : 'Cannot send via Cloud API: recipient is not a phone number (LID)'
      );
    }
    return sendCloudApi(to, text);
  }

  throw new Error(
    baileysError ||
      'WhatsApp not connected — link WhatsApp in Admin → Integrations (scan QR) or configure Cloud API'
  );
}

export async function markMessageRead(_messageId: string): Promise<void> {
  // Cloud API mark-as-read is optional; personal WhatsApp handles read receipts natively
}
