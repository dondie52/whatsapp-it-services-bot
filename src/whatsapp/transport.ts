import { config } from '../config';
import { sendTextMessage as sendCloudApi } from './client';
import {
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

  if (config.whatsapp.token && config.whatsapp.phoneNumberId) {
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
      'WhatsApp not connected — link WhatsApp in Admin or configure Cloud API credentials'
  );
}

export async function markMessageRead(_messageId: string): Promise<void> {
  // Cloud API mark-as-read is optional; personal WhatsApp handles read receipts natively
}
