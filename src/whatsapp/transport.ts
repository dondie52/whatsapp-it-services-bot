import { config } from '../config';
import { sendTextMessage as sendCloudApi } from './client';
import {
  isPersonalWhatsAppConnected,
  sendViaPersonalWhatsApp,
} from './baileys';

/**
 * Send a WhatsApp text message via personal link (Baileys) or Meta Cloud API.
 */
export async function sendWhatsAppText(to: string, text: string): Promise<string | null> {
  if (isPersonalWhatsAppConnected()) {
    try {
      return await sendViaPersonalWhatsApp(to, text);
    } catch (err) {
      console.error('Personal WhatsApp send failed:', err);
    }
  }

  if (config.whatsapp.token && config.whatsapp.phoneNumberId) {
    return sendCloudApi(to, text);
  }

  console.warn('WhatsApp not connected — message not sent:', text.slice(0, 80));
  return null;
}

export async function markMessageRead(_messageId: string): Promise<void> {
  // Cloud API mark-as-read is optional; personal WhatsApp handles read receipts natively
}
