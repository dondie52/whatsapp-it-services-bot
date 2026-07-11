/**
 * Controlled AI tools — validated service functions only (no free-form SQL).
 */

import {
  getContactById,
  updateContactDetails,
  getDefaultWorkspaceId,
} from '../../services/contacts';
import {
  searchKnowledgeBase,
  createTask,
  createTicket,
  getTicketById,
  createAiToolCall,
  writeAuditLog,
} from '../../db/crm';
import {
  Conversation,
  createAppointment as dbCreateAppointment,
  getAppointmentById,
  updateAppointment,
  updateConversation,
  getConversationById,
} from '../../db/queries';
import {
  listAvailableSlots,
  createCalendarEvent,
  cancelCalendarEvent,
  rescheduleCalendarEvent,
} from '../../calendar/google';
import { sendAndSaveChannelReply } from '../../channels/egress';
import { notifyOwner } from '../../notify/owner';
import { getBusinessConfig } from '../../db/queries';

export interface ToolContext {
  conversation: Conversation;
  aiRunId?: number;
  actor?: 'ai' | 'human';
  staffUserId?: number;
}

export interface ToolResult {
  success: boolean;
  data?: unknown;
  error?: string;
}

async function recordTool(
  ctx: ToolContext,
  toolName: string,
  input: Record<string, unknown>,
  result: ToolResult
): Promise<ToolResult> {
  if (ctx.aiRunId) {
    await createAiToolCall({
      ai_run_id: ctx.aiRunId,
      tool_name: toolName,
      input,
      output: (result.data as Record<string, unknown>) ?? { error: result.error },
      success: result.success,
      error_message: result.error,
    });
  }
  return result;
}

function requireAiOrStaff(ctx: ToolContext): ToolResult | null {
  if (ctx.actor === 'ai' || ctx.actor === 'human' || ctx.staffUserId) return null;
  return { success: false, error: 'Unauthorized tool caller' };
}

export async function getContactDetails(ctx: ToolContext): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const contactId = ctx.conversation.contact_id;
  if (!contactId) return recordTool(ctx, 'getContactDetails', {}, { success: false, error: 'No contact linked' });
  const contact = await getContactById(contactId);
  return recordTool(ctx, 'getContactDetails', { contactId }, {
    success: !!contact,
    data: contact ?? undefined,
    error: contact ? undefined : 'Contact not found',
  });
}

export async function updateContactDetailsTool(
  ctx: ToolContext,
  updates: Partial<{
    display_name: string;
    company: string;
    primary_phone: string;
    primary_email: string;
    notes: string;
  }>
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const contactId = ctx.conversation.contact_id;
  if (!contactId) {
    return recordTool(ctx, 'updateContactDetails', updates, {
      success: false,
      error: 'No contact linked',
    });
  }
  const allowed: typeof updates = {};
  if (updates.display_name) allowed.display_name = String(updates.display_name).slice(0, 255);
  if (updates.company) allowed.company = String(updates.company).slice(0, 255);
  if (updates.primary_phone) allowed.primary_phone = String(updates.primary_phone).slice(0, 50);
  if (updates.primary_email) allowed.primary_email = String(updates.primary_email).slice(0, 255);
  if (updates.notes) allowed.notes = String(updates.notes).slice(0, 5000);

  const contact = await updateContactDetails(contactId, allowed);
  if (allowed.display_name) {
    await updateConversation(ctx.conversation.id, { customer_name: allowed.display_name });
  }
  await writeAuditLog({
    workspace_id: ctx.conversation.workspace_id ?? undefined,
    user_id: ctx.staffUserId,
    action: 'contact.update',
    entity_type: 'contact',
    entity_id: contactId,
    details: allowed,
  });
  return recordTool(ctx, 'updateContactDetails', allowed, { success: true, data: contact });
}

export async function searchKnowledgeBaseTool(
  ctx: ToolContext,
  queryText: string
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const q = String(queryText || '').trim().slice(0, 200);
  if (!q) {
    return recordTool(ctx, 'searchKnowledgeBase', { q }, { success: false, error: 'Empty query' });
  }
  const workspaceId =
    ctx.conversation.workspace_id ?? (await getDefaultWorkspaceId());
  const articles = await searchKnowledgeBase(workspaceId, q);
  return recordTool(ctx, 'searchKnowledgeBase', { q }, { success: true, data: articles });
}

export async function checkAppointmentAvailability(ctx: ToolContext): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const slots = await listAvailableSlots();
  return recordTool(ctx, 'checkAppointmentAvailability', {}, { success: true, data: slots });
}

export async function createAppointmentTool(
  ctx: ToolContext,
  input: { starts_at: string; ends_at: string; notes?: string }
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const starts = new Date(input.starts_at);
  const ends = new Date(input.ends_at);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime()) || ends <= starts) {
    return recordTool(ctx, 'createAppointment', input, {
      success: false,
      error: 'Invalid appointment times',
    });
  }

  const timezone = (await getBusinessConfig('timezone')) ?? 'UTC';
  const event = await createCalendarEvent({
    summary: `Bokas Tech appointment — ${ctx.conversation.customer_name ?? 'Customer'}`,
    description: input.notes ?? 'Booked via Bokas Tech AI receptionist',
    start: starts,
    end: ends,
    attendeeEmail: ctx.conversation.email ?? undefined,
  });

  const appt = await dbCreateAppointment({
    conversation_id: ctx.conversation.id,
    customer_name: ctx.conversation.customer_name ?? undefined,
    phone: ctx.conversation.phone || undefined,
    email: ctx.conversation.email ?? undefined,
    channel: ctx.conversation.channel,
    starts_at: starts,
    ends_at: ends,
    timezone,
    google_event_id: event?.eventId,
    notes: input.notes,
  });

  return recordTool(ctx, 'createAppointment', input, { success: true, data: appt });
}

export async function rescheduleAppointmentTool(
  ctx: ToolContext,
  input: { appointment_id: number; starts_at: string; ends_at: string }
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const appt = await getAppointmentById(input.appointment_id);
  if (!appt) {
    return recordTool(ctx, 'rescheduleAppointment', input, {
      success: false,
      error: 'Appointment not found',
    });
  }
  const starts = new Date(input.starts_at);
  const ends = new Date(input.ends_at);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime())) {
    return recordTool(ctx, 'rescheduleAppointment', input, {
      success: false,
      error: 'Invalid times',
    });
  }
  if (appt.google_event_id) {
    await rescheduleCalendarEvent(appt.google_event_id, starts, ends);
  }
  const updated = await updateAppointment(appt.id, { starts_at: starts, ends_at: ends });
  return recordTool(ctx, 'rescheduleAppointment', input, { success: true, data: updated });
}

export async function cancelAppointmentTool(
  ctx: ToolContext,
  appointmentId: number
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const appt = await getAppointmentById(appointmentId);
  if (!appt) {
    return recordTool(ctx, 'cancelAppointment', { appointmentId }, {
      success: false,
      error: 'Appointment not found',
    });
  }
  if (appt.google_event_id) {
    await cancelCalendarEvent(appt.google_event_id);
  }
  const updated = await updateAppointment(appt.id, { status: 'cancelled' });
  return recordTool(ctx, 'cancelAppointment', { appointmentId }, { success: true, data: updated });
}

export async function createSupportTicket(
  ctx: ToolContext,
  input: { subject: string; description?: string; priority?: string }
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const subject = String(input.subject || '').trim().slice(0, 255);
  if (!subject) {
    return recordTool(ctx, 'createSupportTicket', input, {
      success: false,
      error: 'Subject required',
    });
  }
  const workspaceId =
    ctx.conversation.workspace_id ?? (await getDefaultWorkspaceId());
  const ticket = await createTicket({
    workspace_id: workspaceId,
    contact_id: ctx.conversation.contact_id ?? undefined,
    conversation_id: ctx.conversation.id,
    subject,
    description: input.description,
    priority: input.priority ?? 'normal',
    created_by: ctx.staffUserId,
  });
  return recordTool(ctx, 'createSupportTicket', input, { success: true, data: ticket });
}

export async function getTicketStatus(
  ctx: ToolContext,
  ticketId: number
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const ticket = await getTicketById(ticketId);
  return recordTool(ctx, 'getTicketStatus', { ticketId }, {
    success: !!ticket,
    data: ticket ?? undefined,
    error: ticket ? undefined : 'Ticket not found',
  });
}

export async function createTaskTool(
  ctx: ToolContext,
  input: { title: string; description?: string; priority?: string }
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const title = String(input.title || '').trim().slice(0, 255);
  if (!title) {
    return recordTool(ctx, 'createTask', input, { success: false, error: 'Title required' });
  }
  const workspaceId =
    ctx.conversation.workspace_id ?? (await getDefaultWorkspaceId());
  const task = await createTask({
    workspace_id: workspaceId,
    contact_id: ctx.conversation.contact_id ?? undefined,
    conversation_id: ctx.conversation.id,
    title,
    description: input.description,
    priority: input.priority ?? 'normal',
    created_by: ctx.staffUserId,
  });
  return recordTool(ctx, 'createTask', input, { success: true, data: task });
}

export async function assignConversationTool(
  ctx: ToolContext,
  assigneeId: number
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  if (!assigneeId || !Number.isFinite(assigneeId)) {
    return recordTool(ctx, 'assignConversation', { assigneeId }, {
      success: false,
      error: 'Invalid assignee',
    });
  }
  const conv = await updateConversation(ctx.conversation.id, {
    assignee_id: assigneeId,
    handling_mode: 'human',
    bot_paused: true,
  });
  await writeAuditLog({
    workspace_id: conv.workspace_id ?? undefined,
    user_id: ctx.staffUserId,
    action: 'conversation.assign',
    entity_type: 'conversation',
    entity_id: conv.id,
    details: { assigneeId },
  });
  return recordTool(ctx, 'assignConversation', { assigneeId }, { success: true, data: conv });
}

export async function sendChannelMessageTool(
  ctx: ToolContext,
  text: string,
  opts?: { isAi?: boolean; staffUserId?: number }
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  const body = String(text || '').trim();
  if (!body) {
    return recordTool(ctx, 'sendMessage', {}, { success: false, error: 'Empty message' });
  }
  const conv = (await getConversationById(ctx.conversation.id)) ?? ctx.conversation;
  try {
    await sendAndSaveChannelReply(conv, body, {
      isAi: opts?.isAi ?? ctx.actor === 'ai',
      staffUserId: opts?.staffUserId ?? ctx.staffUserId,
    });
    return recordTool(
      ctx,
      conv.channel === 'whatsapp'
        ? 'sendWhatsAppMessage'
        : conv.channel === 'email'
          ? 'sendEmailMessage'
          : 'sendInternalMessage',
      { text: body },
      { success: true, data: { sent: true } }
    );
  } catch (err) {
    return recordTool(
      ctx,
      'sendMessage',
      { text: body },
      { success: false, error: err instanceof Error ? err.message : 'Send failed' }
    );
  }
}

export async function notifyStaffMember(
  ctx: ToolContext,
  reason: string
): Promise<ToolResult> {
  const denied = requireAiOrStaff(ctx);
  if (denied) return denied;
  await notifyOwner({
    customerPhone: ctx.conversation.phone || ctx.conversation.external_id,
    customerName: ctx.conversation.customer_name ?? undefined,
    customerEmail: ctx.conversation.email ?? undefined,
    reason,
    lastMessage: reason,
    qualification: ctx.conversation.qualification ?? {},
  });
  return recordTool(ctx, 'notifyStaffMember', { reason }, { success: true, data: { notified: true } });
}

export async function escalateConversation(
  ctx: ToolContext,
  reason: string
): Promise<ToolResult> {
  const conv = await updateConversation(ctx.conversation.id, {
    handling_mode: 'escalated',
    bot_paused: true,
    stage: 'handoff',
  });
  await notifyStaffMember({ ...ctx, conversation: conv }, reason);
  await writeAuditLog({
    workspace_id: conv.workspace_id ?? undefined,
    user_id: ctx.staffUserId,
    action: 'conversation.escalate',
    entity_type: 'conversation',
    entity_id: conv.id,
    details: { reason },
  });
  return { success: true, data: conv };
}
