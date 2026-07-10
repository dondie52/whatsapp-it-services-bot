import { config } from '../config';

const BASE_URL = `https://graph.facebook.com/${config.whatsapp.apiVersion}`;

export async function sendTextMessage(to: string, text: string): Promise<string | null> {
  if (!config.whatsapp.token || !config.whatsapp.phoneNumberId) {
    console.warn('WhatsApp not configured — message not sent:', text);
    return null;
  }

  const phone = to.replace(/\D/g, '');

  const response = await fetch(
    `${BASE_URL}/${config.whatsapp.phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.whatsapp.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: phone,
        type: 'text',
        text: { preview_url: false, body: text },
      }),
    }
  );

  if (!response.ok) {
    const error = await response.text();
    console.error('WhatsApp Cloud API send failed:', response.status, error);
    throw new Error(`WhatsApp API error: ${response.status}`);
  }

  const data = (await response.json()) as { messages?: Array<{ id: string }> };
  const id = data.messages?.[0]?.id ?? null;
  console.log('WhatsApp Cloud API sent to', phone, 'id', id);
  return id;
}

export async function markAsRead(messageId: string): Promise<void> {
  if (!config.whatsapp.token || !config.whatsapp.phoneNumberId) return;

  await fetch(`${BASE_URL}/${config.whatsapp.phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.whatsapp.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
    }),
  });
}
