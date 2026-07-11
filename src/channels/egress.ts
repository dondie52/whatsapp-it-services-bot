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
      const id = await sendWhatsAppText(to, reply);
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
): Promise<void> {
  const result = await sendChannelReply(conversation, reply, opts);
  await saveMessage(conversation.id, 'outbound', reply, result.externalId ?? undefined, {
    channel: conversation.channel,
    sender_type: opts?.isAi ? 'ai' : opts?.staffUserId ? 'human' : 'ai',
    staff_user_id: opts?.staffUserId,
    delivery_status: result.error ? 'failed' : result.externalId || conversation.channel === 'platform' ? 'sent' : 'sent',
    is_ai: opts?.isAi !== false && !opts?.staffUserId,
    error_message: result.error,
  });
}
