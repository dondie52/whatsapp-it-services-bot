import { config } from '../config';
import { sendTextMessage as sendCloudApi } from './client';
import {
  isPersonalWhatsAppConnected,
  looksLikePhoneNumber,
  sendViaPersonalWhatsApp,
} from './baileys';

/**
 * Prefer Meta Cloud API when configured (official, safer for business numbers).
 * Baileys personal QR link is only used when Cloud is not configured.
 */
export async function sendWhatsAppText(to: string, text: string): Promise<string | null> {
  const cloudReady = !!(config.whatsapp.token && config.whatsapp.phoneNumberId);
  const digits = to.replace(/\D/g, '');

  if (cloudReady) {
    if (!looksLikePhoneNumber(digits)) {
      throw new Error(
        'Cannot send via Cloud API: recipient is not a phone number. Customer must message your WhatsApp Business Cloud number.'
      );
    }
    return sendCloudApi(to, text);
  }

  if (isPersonalWhatsAppConnected()) {
    try {
      const id = await sendViaPersonalWhatsApp(to, text);
      if (id) return id;
      throw new Error('Personal WhatsApp send returned no message id');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Personal WhatsApp send failed';
      console.error('Personal WhatsApp send failed:', err);
      throw new Error(message);
    }
  }

  throw new Error(
    'WhatsApp Cloud API is not configured. Set WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Render (or Admin → Integrations). Avoid QR link for production to reduce ban risk.'
  );
}

export async function markMessageRead(_messageId: string): Promise<void> {
  // Cloud API mark-as-read is optional
}
