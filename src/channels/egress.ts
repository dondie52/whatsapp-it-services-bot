import { sendWhatsAppText } from '../whatsapp/transport';
import { sendGmail } from '../email/gmail';
import { Conversation, saveMessage } from '../db/queries';
import { Channel } from './types';

export async function sendChannelReply(
  conversation: Conversation,
  reply: string,
  opts?: { emailSubject?: string }
): Promise<{ externalId: string | null; error?: string }> {
  const channel = (conversation.channel || 'whatsapp') as Channel;

  try {
    if (channel === 'whatsapp') {
      const to = conversation.phone || conversation.external_id;
      if (!to) {
        return { externalId: null, error: 'No WhatsApp recipient (phone/external_id missing)' };
      }
      const id = await sendWhatsAppText(to, reply);
      if (!id) {
        return { externalId: null, error: 'WhatsApp send returned no message id' };
      }
      return { externalId: id };
    }

    if (channel === 'email') {
      const to = conversation.email || conversation.external_id;
      const subject = opts?.emailSubject ?? 'Re: Your inquiry — Bokas Tech';
      const id = await sendGmail({
        to,
        subject,
        body: reply,
        threadId: conversation.thread_id ?? undefined,
      });
      return { externalId: id };
    }

    // platform: store only (no external send)
    return { externalId: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Send failed';
    console.error(`Channel send failed (${channel}):`, message);
    return { externalId: null, error: message };
  }
}

export async function sendAndSaveChannelReply(
  conversation: Conversation,
  reply: string,
  opts?: {
    emailSubject?: string;
    isAi?: boolean;
    staffUserId?: number;
  }
): Promise<{ externalId: string | null; error?: string; delivered: boolean }> {
  const result = await sendChannelReply(conversation, reply, opts);
  const channel = conversation.channel || 'whatsapp';
  const delivered =
    !result.error && (channel === 'platform' || !!result.externalId);

  await saveMessage(conversation.id, 'outbound', reply, result.externalId ?? undefined, {
    channel: conversation.channel,
    sender_type: opts?.isAi ? 'ai' : opts?.staffUserId ? 'human' : 'ai',
    staff_user_id: opts?.staffUserId,
    delivery_status: delivered ? 'sent' : 'failed',
    is_ai: opts?.isAi !== false && !opts?.staffUserId,
    error_message: result.error ?? (delivered ? undefined : 'Send failed'),
  });

  return { ...result, delivered };
}
