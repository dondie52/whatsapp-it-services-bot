import {
  getOrCreateConversation,
  getRecentMessages,
  getActiveFaqs,
  getBusinessConfig,
  saveMessage,
  updateConversation,
  messageExistsByExternalId,
  Conversation,
} from '../db/queries';
import { generateReply, detectHandoffRequest } from '../ai/gemini';
import { UnifiedMessage } from '../channels/types';
import { IncomingMessage } from '../whatsapp/types';
import {
  handleHandoff,
  mergeQualification,
  nextStage,
  handleConfirmStage,
  sendAndSaveReply,
  offerBookingSlots,
  matchSlotSelection,
} from './stages';
import { createAiRun, claimWebhookEvent } from '../db/crm';
import {
  searchKnowledgeBaseTool,
  createSupportTicket,
  createTaskTool,
  escalateConversation,
  updateContactDetailsTool,
} from '../ai/tools';
import { getDefaultWorkspaceId } from '../services/contacts';

function toUnified(msg: UnifiedMessage | IncomingMessage): UnifiedMessage {
  if ('channel' in msg && msg.channel) {
    return msg;
  }
  const wa = msg as IncomingMessage;
  return {
    channel: 'whatsapp',
    externalId: wa.from,
    phone: wa.from,
    text: wa.text,
    messageId: wa.messageId,
    customerName: wa.customerName,
  };
}

function shouldAutoReply(conversation: Conversation): boolean {
  const mode = conversation.handling_mode ?? (conversation.bot_paused ? 'human' : 'ai');
  return mode === 'ai';
}

export async function processIncomingMessage(
  msg: UnifiedMessage | IncomingMessage
): Promise<void> {
  const incoming = toUnified(msg);

  // Deduplicate by external message id
  if (incoming.messageId) {
    const claimed = await claimWebhookEvent(incoming.channel, incoming.messageId);
    if (!claimed) {
      console.log(`Duplicate message skipped: ${incoming.channel}:${incoming.messageId}`);
      return;
    }
    if (await messageExistsByExternalId(incoming.messageId)) {
      console.log(`Message already stored: ${incoming.messageId}`);
      return;
    }
  }

  const conversation = await getOrCreateConversation(
    incoming.channel,
    incoming.externalId,
    {
      phone: incoming.phone,
      email: incoming.email,
      customerName: incoming.customerName,
      threadId: incoming.threadId,
    }
  );

  await saveMessage(conversation.id, 'inbound', incoming.text, incoming.messageId, {
    channel: incoming.channel,
    sender_type: 'contact',
    delivery_status: 'received',
  });

  if (!shouldAutoReply(conversation)) {
    console.log(
      `AI skipped for ${incoming.channel}:${incoming.externalId} — mode=${conversation.handling_mode ?? 'paused'}`
    );
    return;
  }

  const workspaceId = conversation.workspace_id ?? (await getDefaultWorkspaceId());
  const handoffKeywords =
    (await getBusinessConfig('handoff_keywords')) ??
    'human,agent,person,manager';

  const toolCtx = { conversation, actor: 'ai' as const };

  if (detectHandoffRequest(incoming.text, handoffKeywords)) {
    const aiRunId = await createAiRun({
      workspace_id: workspaceId,
      conversation_id: conversation.id,
      intent: 'handoff',
      escalated: true,
      input_summary: incoming.text,
    });
    const reply = await handleHandoff(conversation, 'Customer requested human', incoming.text);
    await escalateConversation({ ...toolCtx, aiRunId }, 'Customer requested human');
    await sendAndSaveReply(conversation, reply);
    return;
  }

  const businessName = (await getBusinessConfig('business_name')) ?? 'Bokas Tech';
  const businessConfig = await getAllConfig();
  const faqs = await getActiveFaqs();
  const history = await getRecentMessages(conversation.id);

  // Knowledge base retrieval for context
  await searchKnowledgeBaseTool(toolCtx, incoming.text);

  let reply: string;

  if (
    conversation.stage === 'greet' &&
    history.filter((m) => m.direction === 'inbound').length === 1
  ) {
    const greeting =
      (await getBusinessConfig('greeting')) ??
      `Hello, welcome to ${businessName}. I'm the ${businessName} AI receptionist. How may I assist you today?`;

    const seed = await generateReply(
      incoming.text,
      'qualify',
      history,
      businessName,
      businessConfig,
      faqs,
      {}
    );
    const seedQual = mergeQualification({}, seed.extracted);
    if (incoming.customerName) seedQual.customer_name = incoming.customerName;

    if (seedQual.customer_name || seedQual.email || incoming.email) {
      await updateContactDetailsTool(toolCtx, {
        display_name: seedQual.customer_name,
        primary_email: seedQual.email || incoming.email,
      });
    }

    await updateConversation(conversation.id, {
      stage: 'qualify',
      qualification: seedQual,
      customer_name: seedQual.customer_name ?? incoming.customerName,
      handling_mode: 'ai',
    });
    await createAiRun({
      workspace_id: workspaceId,
      conversation_id: conversation.id,
      intent: 'greet',
      confidence: 1,
      output_summary: greeting,
    });
    await sendAndSaveReply(conversation, greeting);
    return;
  }

  if (conversation.stage === 'handoff') {
    // Escalated / human queue — do not keep auto-chatting
    return;
  }

  if (conversation.stage === 'closed') {
    const replyMsg = `Thanks for your message! Your request with ${businessName} has been recorded. Our team will follow up with you soon.`;
    await sendAndSaveReply(conversation, replyMsg);
    return;
  }

  if (conversation.stage === 'book') {
    const selected = matchSlotSelection(incoming.text, conversation.qualification);
    if (selected) {
      const qualification = {
        ...conversation.qualification,
        selected_slot_start: selected.start.toISOString(),
        selected_slot_end: selected.end.toISOString(),
        preferred_time: selected.label,
      };
      const updated = await updateConversation(conversation.id, {
        stage: 'confirm',
        qualification,
      });
      reply = await handleConfirmStage(updated, selected);
      await updateConversation(conversation.id, { stage: 'closed' });
      await sendAndSaveReply(conversation, reply);
      return;
    }
  }

  const ai = await generateReply(
    incoming.text,
    conversation.stage,
    history,
    businessName,
    businessConfig,
    faqs,
    conversation.qualification
  );

  const aiRunId = await createAiRun({
    workspace_id: workspaceId,
    conversation_id: conversation.id,
    intent: ai.intent,
    confidence: ai.confidence,
    input_summary: incoming.text,
    output_summary: ai.reply,
    escalated: ai.confidence < 0.4 || ai.intent === 'handoff',
  });
  const ctxWithRun = { ...toolCtx, aiRunId };

  if (ai.confidence < 0.4 || ai.intent === 'handoff') {
    reply = await handleHandoff(
      conversation,
      ai.intent === 'handoff' ? 'AI detected handoff intent' : 'Low confidence response',
      incoming.text
    );
    await escalateConversation(
      ctxWithRun,
      ai.intent === 'handoff' ? 'AI detected handoff intent' : 'Low confidence response'
    );
    await sendAndSaveReply(conversation, reply);
    return;
  }

  // Intent-driven tools
  const lower = incoming.text.toLowerCase();
  if (ai.intent === 'ticket' || /\b(ticket|support request|open a case)\b/i.test(lower)) {
    await createSupportTicket(ctxWithRun, {
      subject: ai.extracted.issue_description || incoming.text.slice(0, 120),
      description: incoming.text,
      priority: ai.extracted.urgency || 'normal',
    });
  }
  if (/\b(follow[- ]?up|remind|task)\b/i.test(lower)) {
    await createTaskTool(ctxWithRun, {
      title: `Follow-up: ${ai.extracted.issue_description || incoming.text.slice(0, 80)}`,
      description: incoming.text,
    });
  }

  let qualification = mergeQualification(conversation.qualification, ai.extracted);
  if (incoming.customerName && !qualification.customer_name) {
    qualification.customer_name = incoming.customerName;
  }
  if (incoming.email && !qualification.email) {
    qualification.email = incoming.email;
  }

  let newStage = nextStage(conversation.stage, ai.intent, qualification);

  if (
    (newStage === 'book' || ai.intent === 'book') &&
    !qualification.selected_slot_start &&
    !matchSlotSelection(incoming.text, qualification)
  ) {
    const offered = await offerBookingSlots(conversation, qualification);
    qualification = offered.qualification;
    reply = offered.reply;
    await updateConversation(conversation.id, {
      stage: 'book',
      qualification,
      customer_name: qualification.customer_name ?? conversation.customer_name ?? undefined,
      email: qualification.email ?? conversation.email ?? undefined,
    });
    await sendAndSaveReply(
      { ...conversation, email: qualification.email ?? conversation.email },
      reply
    );
    return;
  }

  if (newStage === 'confirm') {
    const selected =
      matchSlotSelection(incoming.text, qualification) ||
      (qualification.selected_slot_start
        ? {
            start: new Date(qualification.selected_slot_start),
            end: new Date(qualification.selected_slot_end || qualification.selected_slot_start),
            label: qualification.preferred_time || qualification.selected_slot_start,
          }
        : null);

    if (selected) {
      qualification.selected_slot_start = selected.start.toISOString();
      qualification.selected_slot_end = selected.end.toISOString();
      qualification.preferred_time = selected.label;
    }

    const updated = await updateConversation(conversation.id, {
      stage: 'confirm',
      qualification,
      customer_name: qualification.customer_name ?? conversation.customer_name ?? undefined,
      email: qualification.email ?? conversation.email ?? undefined,
    });
    reply = await handleConfirmStage(updated, selected);
    await updateConversation(conversation.id, { stage: 'closed' });
  } else {
    await updateConversation(conversation.id, {
      stage: newStage as Conversation['stage'],
      qualification,
      customer_name: qualification.customer_name ?? conversation.customer_name ?? undefined,
      email: qualification.email ?? conversation.email ?? undefined,
    });
    reply = ai.reply;
  }

  const fresh = await getOrCreateConversation(incoming.channel, incoming.externalId);
  await sendAndSaveReply(fresh, reply);
}

async function getAllConfig(): Promise<Record<string, string>> {
  const keys = [
    'business_hours',
    'service_area',
    'business_name',
    'greeting',
    'timezone',
    'slot_duration_minutes',
    'ai_receptionist_name',
  ];
  const cfg: Record<string, string> = {};
  for (const key of keys) {
    const val = await getBusinessConfig(key);
    if (val) cfg[key] = val;
  }
  return cfg;
}
