import {
  getOrCreateConversation,
  getRecentMessages,
  getActiveFaqs,
  getBusinessConfig,
  saveMessage,
  updateConversation,
  Conversation,
} from '../db/queries';
import { generateReply, detectHandoffRequest } from '../ai/gemini';
import { IncomingMessage } from '../whatsapp/types';
import {
  handleHandoff,
  mergeQualification,
  nextStage,
  handleConfirmStage,
  sendAndSaveReply,
} from './stages';

export async function processIncomingMessage(msg: IncomingMessage): Promise<void> {
  const conversation = await getOrCreateConversation(msg.from);

  await saveMessage(conversation.id, 'inbound', msg.text, msg.messageId);

  if (conversation.bot_paused) {
    console.log(`Bot paused for ${msg.from} — skipping auto-reply`);
    return;
  }

  const handoffKeywords =
    (await getBusinessConfig('handoff_keywords')) ??
    'human,agent,person,manager';

  if (detectHandoffRequest(msg.text, handoffKeywords)) {
    const reply = await handleHandoff(conversation, 'Customer requested human', msg.text);
    await sendAndSaveReply(conversation.id, msg.from, reply);
    return;
  }

  const businessName = (await getBusinessConfig('business_name')) ?? 'IT Support Pro';
  const businessConfig = await getAllConfig();
  const faqs = await getActiveFaqs();
  const history = await getRecentMessages(conversation.id);

  let reply: string;

  if (conversation.stage === 'greet' && history.filter((m) => m.direction === 'inbound').length === 1) {
    const greeting =
      (await getBusinessConfig('greeting')) ??
      `Hi! Welcome to ${businessName}. How can I help you today?`;
    reply = greeting;
    await updateConversation(conversation.id, { stage: 'qualify' });
    await sendAndSaveReply(conversation.id, msg.from, reply);
    return;
  }

  if (conversation.stage === 'handoff' || conversation.stage === 'closed') {
    const businessName = (await getBusinessConfig('business_name')) ?? 'IT Support';
    const reply =
      conversation.stage === 'handoff'
        ? `A technician from ${businessName} will contact you shortly. Is there anything else I can note for them?`
        : `Thanks for your message! Your request has been recorded. Our team will follow up with you soon.`;
    await sendAndSaveReply(conversation.id, msg.from, reply);
    return;
  }

  const ai = await generateReply(
    msg.text,
    conversation.stage,
    history,
    businessName,
    businessConfig,
    faqs,
    conversation.qualification
  );

  if (ai.confidence < 0.4 || ai.intent === 'handoff') {
    reply = await handleHandoff(
      conversation,
      ai.intent === 'handoff' ? 'AI detected handoff intent' : 'Low confidence response',
      msg.text
    );
    await sendAndSaveReply(conversation.id, msg.from, reply);
    return;
  }

  const qualification = mergeQualification(conversation.qualification, ai.extracted);
  if (msg.customerName && !qualification.customer_name) {
    qualification.customer_name = msg.customerName;
  }

  const newStage = nextStage(conversation.stage, ai.intent, qualification);

  if (newStage === 'confirm') {
    const updated = await updateConversation(conversation.id, {
      stage: 'confirm',
      qualification,
      customer_name: qualification.customer_name ?? conversation.customer_name ?? undefined,
    });
    reply = await handleConfirmStage(updated);
    await updateConversation(conversation.id, { stage: 'closed' });
  } else {
    await updateConversation(conversation.id, {
      stage: newStage as Conversation['stage'],
      qualification,
      customer_name: qualification.customer_name ?? conversation.customer_name ?? undefined,
    });
    reply = ai.reply;
  }

  await sendAndSaveReply(conversation.id, msg.from, reply);
}

async function getAllConfig(): Promise<Record<string, string>> {
  const keys = ['business_hours', 'service_area', 'business_name', 'greeting'];
  const config: Record<string, string> = {};
  for (const key of keys) {
    const val = await getBusinessConfig(key);
    if (val) config[key] = val;
  }
  return config;
}
