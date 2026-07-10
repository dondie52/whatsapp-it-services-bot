import { sendWhatsAppText } from '../whatsapp/transport';
import {
  Conversation,
  createLead,
  getBusinessConfig,
  saveMessage,
  updateConversation,
} from '../db/queries';
import { notifyOwner } from '../notify/owner';

export async function handleHandoff(
  conversation: Conversation,
  reason: string,
  lastMessage: string
): Promise<string> {
  await updateConversation(conversation.id, { stage: 'handoff' });

  const businessName = (await getBusinessConfig('business_name')) ?? 'IT Support';

  await createLead({
    conversation_id: conversation.id,
    customer_name: conversation.customer_name ?? undefined,
    phone: conversation.phone,
    issue_description: conversation.qualification.issue_description,
    device_type: conversation.qualification.device_type,
    urgency: conversation.qualification.urgency,
    service_type: conversation.qualification.service_type,
    preferred_time: conversation.qualification.preferred_time,
  });

  await notifyOwner({
    customerPhone: conversation.phone,
    customerName: conversation.customer_name ?? undefined,
    reason,
    lastMessage,
    qualification: conversation.qualification,
  });

  return `I've connected you with our team. A technician from ${businessName} will reach out to you shortly. Thank you for your patience!`;
}

export function mergeQualification(
  existing: Record<string, string>,
  extracted: Record<string, string>
): Record<string, string> {
  const merged = { ...existing };
  for (const [key, value] of Object.entries(extracted)) {
    if (value && value.trim()) {
      merged[key] = value.trim();
    }
  }
  return merged;
}

export function nextStage(
  currentStage: string,
  intent: string,
  qualification: Record<string, string>
): string {
  if (intent === 'handoff') return 'handoff';

  const required = ['device_type', 'issue_description'];
  const hasRequired = required.every((f) => qualification[f]);

  switch (currentStage) {
    case 'greet':
      return 'qualify';
    case 'qualify':
      if (intent === 'faq') return 'answer';
      if (hasRequired && (intent === 'book' || qualification.preferred_time)) return 'book';
      return 'qualify';
    case 'answer':
      if (intent === 'book' || qualification.preferred_time) return 'book';
      return 'answer';
    case 'book':
      if (qualification.preferred_time && hasRequired) return 'confirm';
      return 'book';
    case 'confirm':
      return 'closed';
    default:
      return currentStage;
  }
}

export async function handleConfirmStage(
  conversation: Conversation
): Promise<string> {
  await createLead({
    conversation_id: conversation.id,
    customer_name: conversation.qualification.customer_name ?? conversation.customer_name ?? undefined,
    phone: conversation.phone,
    issue_description: conversation.qualification.issue_description,
    device_type: conversation.qualification.device_type,
    urgency: conversation.qualification.urgency ?? 'medium',
    service_type: conversation.qualification.service_type,
    preferred_time: conversation.qualification.preferred_time,
  });

  const businessName = (await getBusinessConfig('business_name')) ?? 'IT Support';

  return `Perfect! Here's what we have:\n\n` +
    `Device: ${conversation.qualification.device_type}\n` +
    `Issue: ${conversation.qualification.issue_description}\n` +
    `Preferred time: ${conversation.qualification.preferred_time ?? 'Flexible'}\n\n` +
    `We'll confirm your appointment soon. Thank you for choosing ${businessName}!`;
}

export async function sendAndSaveReply(
  conversationId: number,
  phone: string,
  reply: string
): Promise<void> {
  const waId = await sendWhatsAppText(phone, reply);
  await saveMessage(conversationId, 'outbound', reply, waId ?? undefined);
}
