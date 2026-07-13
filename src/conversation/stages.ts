import {
  Conversation,
  createAppointment,
  createLead,
  getBusinessConfig,
  updateConversation,
} from '../db/queries';
import { notifyOwner } from '../notify/owner';
import { sendAndSaveChannelReply } from '../channels/egress';
import {
  createCalendarEvent,
  listAvailableSlots,
  TimeSlot,
} from '../calendar/google';

export async function handleHandoff(
  conversation: Conversation,
  reason: string,
  lastMessage: string
): Promise<string> {
  await updateConversation(conversation.id, {
    stage: 'handoff',
    handling_mode: 'escalated',
    bot_paused: true,
  });

  const businessName = (await getBusinessConfig('business_name')) ?? 'Bokas Tech';

  await createLead({
    conversation_id: conversation.id,
    customer_name: conversation.customer_name ?? undefined,
    phone: conversation.phone || conversation.external_id,
    issue_description: conversation.qualification.issue_description,
    device_type: conversation.qualification.device_type,
    urgency: conversation.qualification.urgency,
    service_type: conversation.qualification.service_type,
    preferred_time: conversation.qualification.preferred_time,
  });

  await notifyOwner({
    customerPhone: conversation.phone || conversation.external_id,
    customerName: conversation.customer_name ?? undefined,
    customerEmail: conversation.email ?? undefined,
    reason,
    lastMessage,
    qualification: conversation.qualification,
  });

  return `I've connected you with our team. A Bokas Tech team member from ${businessName} will reach out to you shortly. Thank you for your patience!`;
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

  const required = ['service_type', 'issue_description'];
  const hasRequired = required.every((f) => qualification[f]);
  const hasSlot =
    !!(qualification.selected_slot_start || qualification.preferred_time);

  switch (currentStage) {
    case 'greet':
      return 'qualify';
    case 'qualify':
      if (intent === 'faq') return 'answer';
      if (hasRequired && (intent === 'book' || hasSlot)) return 'book';
      return 'qualify';
    case 'answer':
      if (intent === 'book' || hasSlot) return 'book';
      return 'answer';
    case 'book':
      if (hasSlot && hasRequired) return 'confirm';
      return 'book';
    case 'confirm':
      return 'closed';
    default:
      return currentStage;
  }
}

/** Offer concrete calendar slots and store them in qualification for later selection */
export async function offerBookingSlots(
  conversation: Conversation,
  qualification: Record<string, string>
): Promise<{ reply: string; qualification: Record<string, string> }> {
  const slots = await listAvailableSlots(3);
  if (slots.length === 0) {
    return {
      reply:
        "I don't have open slots right now. Tell me a preferred day and time, and I'll note it for our team.",
      qualification,
    };
  }

  const offered: Record<string, string> = { ...qualification };
  slots.forEach((s, i) => {
    offered[`slot_${i + 1}_start`] = s.start.toISOString();
    offered[`slot_${i + 1}_end`] = s.end.toISOString();
    offered[`slot_${i + 1}_label`] = s.label;
  });
  offered.offered_slots = slots.map((s, i) => `${i + 1}) ${s.label}`).join('\n');

  const reply =
    `Great — here are the next available appointment times:\n\n` +
    slots.map((s, i) => `${i + 1}) ${s.label}`).join('\n') +
    `\n\nReply with 1, 2, or 3 to book, or tell me another time that works.`;

  return { reply, qualification: offered };
}

export function matchSlotSelection(
  text: string,
  qualification: Record<string, string>
): TimeSlot | null {
  const trimmed = text.trim().toLowerCase();
  const numMatch = trimmed.match(/^([123])$/) || trimmed.match(/\b([123])\b/);
  if (numMatch) {
    const n = numMatch[1];
    const start = qualification[`slot_${n}_start`];
    const end = qualification[`slot_${n}_end`];
    const label = qualification[`slot_${n}_label`];
    if (start && end) {
      return { start: new Date(start), end: new Date(end), label: label || start };
    }
  }

  // Match by label substring
  for (let i = 1; i <= 3; i++) {
    const label = qualification[`slot_${i}_label`];
    const start = qualification[`slot_${i}_start`];
    const end = qualification[`slot_${i}_end`];
    if (label && start && end && trimmed.includes(label.toLowerCase().slice(0, 12))) {
      return { start: new Date(start), end: new Date(end), label };
    }
  }

  return null;
}

export async function handleConfirmStage(
  conversation: Conversation,
  slot?: TimeSlot | null
): Promise<string> {
  const qualification = conversation.qualification;
  const timezone = (await getBusinessConfig('timezone')) ?? 'UTC';
  const businessName = (await getBusinessConfig('business_name')) ?? 'Bokas Tech';

  let bookedSlot = slot;
  if (!bookedSlot && qualification.selected_slot_start && qualification.selected_slot_end) {
    bookedSlot = {
      start: new Date(qualification.selected_slot_start),
      end: new Date(qualification.selected_slot_end),
      label: qualification.preferred_time || qualification.selected_slot_start,
    };
  }

  let appointmentLine = `Preferred time: ${qualification.preferred_time ?? 'Flexible'}`;

  if (bookedSlot) {
    const summary = `${businessName}: ${qualification.service_type ?? 'Consultation'} — ${
      conversation.customer_name ?? conversation.external_id
    }`;
    const description = [
      `Service: ${qualification.service_type ?? '—'}`,
      `Project: ${qualification.issue_description ?? '—'}`,
      `Phone: ${conversation.phone || '—'}`,
      `Channel: ${conversation.channel}`,
    ].join('\n');

    const event = await createCalendarEvent({
      summary,
      description,
      start: bookedSlot.start,
      end: bookedSlot.end,
      attendeeEmail: conversation.email ?? undefined,
      timezone,
    });

    await createAppointment({
      conversation_id: conversation.id,
      customer_name:
        qualification.customer_name ?? conversation.customer_name ?? undefined,
      phone: conversation.phone || undefined,
      email: conversation.email ?? undefined,
      channel: conversation.channel,
      starts_at: bookedSlot.start,
      ends_at: bookedSlot.end,
      timezone,
      google_event_id: event?.eventId,
      notes: qualification.issue_description,
    });

    appointmentLine = `Appointment: ${bookedSlot.label}`;
  }

  await createLead({
    conversation_id: conversation.id,
    customer_name:
      qualification.customer_name ?? conversation.customer_name ?? undefined,
    phone: conversation.phone || conversation.external_id,
    issue_description: qualification.issue_description,
    device_type: qualification.device_type,
    urgency: qualification.urgency ?? 'medium',
    service_type: qualification.service_type,
    preferred_time: bookedSlot?.label ?? qualification.preferred_time,
  });

  const serviceLine = qualification.service_type ?? '—';
  const projectLine = qualification.issue_description ?? '—';

  return (
    `Perfect! Here's what we have:\n\n` +
    `Service: ${serviceLine}\n` +
    `Project: ${projectLine}\n` +
    `${appointmentLine}\n\n` +
    (bookedSlot
      ? `Your consultation is confirmed. See you then — thank you for choosing ${businessName}!`
      : `We'll confirm your consultation soon. Thank you for choosing ${businessName}!`)
  );
}

export async function sendAndSaveReply(
  conversation: Conversation,
  reply: string
): Promise<void> {
  await sendAndSaveChannelReply(conversation, reply, { isAi: true });
}
