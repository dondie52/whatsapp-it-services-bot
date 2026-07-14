import type {
  Appointment,
  Channel,
  Conversation,
  ConversationStage,
  DeliveryStatus,
  FaqEntry,
  HandlingMode,
  Lead,
  Message,
  SenderType,
} from './queries';
import { initMemoryCrm, memoryCrm } from './memoryCrm';

let nextConvId = 1;
let nextMsgId = 1;
let nextLeadId = 1;
let nextFaqId = 1;
let nextApptId = 1;

const conversations = new Map<number, Conversation>();
const conversationsByKey = new Map<string, number>();
const messages: Message[] = [];
const leads: Lead[] = [];
const faqs: FaqEntry[] = [];
const appointments: Appointment[] = [];
const businessConfig = new Map<string, string>();

function convKey(channel: Channel, externalId: string): string {
  return `${channel}:${externalId}`;
}

export function initMemoryStore(): void {
  if (faqs.length > 0) return;
  initMemoryCrm();

  const seedFaqs: Array<Omit<FaqEntry, 'id'>> = [
    {
      question: 'What services does Bokas Tech offer?',
      answer:
        'Bokas Tech is a web, mobile app, and digital marketing agency in Botswana. Packages: Starter Website (from P2,000), Business Website Plus (from P5,000), Business System / Web App (from P8,000), and Business Automation & Marketing (from P12,000).',
      category: 'services',
      sort_order: 1,
      active: true,
    },
    {
      question: 'What are Bokas Tech business hours?',
      answer:
        'Monday to Friday 8AM-5PM (Botswana time, Africa/Gaborone). Consultations outside hours can be arranged on request.',
      category: 'hours',
      sort_order: 2,
      active: true,
    },
    {
      question: 'How do I book an appointment with Bokas Tech?',
      answer:
        'Tell the AI receptionist which package or project you need. We will offer open consultation slots and confirm your booking.',
      category: 'booking',
      sort_order: 3,
      active: true,
    },
    {
      question: 'How do I speak to a Bokas Tech team member?',
      answer:
        'Ask to speak with a person at any time. A Bokas Tech employee will take over the conversation.',
      category: 'support',
      sort_order: 4,
      active: true,
    },
    {
      question: 'What is included in the Starter Website package?',
      answer:
        'Starter Website (P2,000): 1-5 pages, mobile responsive, contact form, basic SEO, about 7-day delivery, plus marketing and domain support as listed on our quote sheet.',
      category: 'services',
      sort_order: 5,
      active: true,
    },
    {
      question: 'What is included in Business Website Plus?',
      answer:
        'Business Website Plus (P5,000, most popular): up to 10 pages, photo gallery, WhatsApp chat widget, advanced SEO, Google Maps, about 14-day delivery, plus marketing and domain.',
      category: 'services',
      sort_order: 6,
      active: true,
    },
  ];

  for (const f of seedFaqs) {
    faqs.push({ ...f, id: nextFaqId++ });
  }

  businessConfig.set('business_name', 'Bokas Tech');
  businessConfig.set(
    'greeting',
    "Hello, welcome to Bokas Tech. I'm the Bokas Tech AI receptionist. How may I assist you today?"
  );
  businessConfig.set(
    'handoff_keywords',
    'human,agent,person,manager,speak to someone,talk to someone,real person'
  );
  businessConfig.set('business_hours', 'Mon-Fri 8AM-5PM');
  businessConfig.set('service_area', 'Botswana and remote clients');
  businessConfig.set('owner_notification_enabled', 'true');
  businessConfig.set('ai_receptionist_name', 'Bokas Tech AI receptionist');
  businessConfig.set('timezone', 'Africa/Gaborone');
  businessConfig.set('slot_duration_minutes', '60');
  businessConfig.set('booking_days_ahead', '14');
  businessConfig.set('google_refresh_token', '');
  businessConfig.set('google_connected_email', '');
  businessConfig.set('gmail_watch_label', 'INBOX');

  console.log('Using in-memory store (demo only, no DATABASE_URL) — data resets on restart');
}

export const memory = {
  getOrCreateConversation(
    channel: Channel,
    externalId: string,
    extras?: { phone?: string; email?: string; customerName?: string; threadId?: string }
  ): Conversation {
    const key = convKey(channel, externalId);
    const existingId = conversationsByKey.get(key);
    if (existingId) {
      const conv = conversations.get(existingId)!;
      if (extras?.threadId) conv.thread_id = extras.threadId;
      if (extras?.email) conv.email = extras.email;
      if (extras?.phone) conv.phone = extras.phone;
      if (extras?.customerName && !conv.customer_name) conv.customer_name = extras.customerName;
      return conv;
    }

    const workspaceId = memoryCrm.getDefaultWorkspaceId();
    const phone = extras?.phone ?? (channel === 'whatsapp' ? externalId : '');
    const email = extras?.email ?? (channel === 'email' ? externalId : null);
    let contact = memoryCrm.findContactByChannel(channel, externalId);
    if (!contact) {
      if (phone) contact = memoryCrm.findContactByPhone(workspaceId, phone);
      if (!contact && email) contact = memoryCrm.findContactByEmail(workspaceId, email);
      if (!contact) {
        contact = memoryCrm.createContact({
          workspace_id: workspaceId,
          display_name: extras?.customerName,
          primary_phone: phone || undefined,
          primary_email: email || undefined,
        });
      }
      memoryCrm.linkContactChannel(contact.id, channel, externalId, true);
    }

    const now = new Date();
    const conv: Conversation = {
      id: nextConvId++,
      channel,
      external_id: externalId,
      phone,
      email,
      thread_id: extras?.threadId ?? null,
      customer_name: extras?.customerName ?? contact.display_name,
      stage: 'greet',
      bot_paused: false,
      qualification: {},
      workspace_id: workspaceId,
      contact_id: contact.id,
      handling_mode: 'ai',
      status: 'open',
      assignee_id: null,
      unread_count: 0,
      last_message_at: null,
      created_at: now,
      updated_at: now,
    };
    conversations.set(conv.id, conv);
    conversationsByKey.set(key, conv.id);
    return conv;
  },

  updateConversation(
    id: number,
    updates: Partial<{
      stage: ConversationStage;
      customer_name: string;
      bot_paused: boolean;
      qualification: Record<string, string>;
      email: string;
      phone: string;
      thread_id: string;
      contact_id: number | null;
      workspace_id: number;
      handling_mode: HandlingMode;
      status: 'open' | 'pending' | 'closed';
      assignee_id: number | null;
      unread_count: number;
      last_message_at: Date;
    }>
  ): Conversation {
    const conv = conversations.get(id);
    if (!conv) throw new Error('Conversation not found');
    if (updates.stage !== undefined) conv.stage = updates.stage;
    if (updates.customer_name !== undefined) conv.customer_name = updates.customer_name;
    if (updates.qualification !== undefined) conv.qualification = updates.qualification;
    if (updates.email !== undefined) conv.email = updates.email;
    if (updates.phone !== undefined) conv.phone = updates.phone;
    if (updates.thread_id !== undefined) conv.thread_id = updates.thread_id;
    if (updates.contact_id !== undefined) conv.contact_id = updates.contact_id;
    if (updates.workspace_id !== undefined) conv.workspace_id = updates.workspace_id;
    if (updates.handling_mode !== undefined) {
      conv.handling_mode = updates.handling_mode;
      conv.bot_paused =
        updates.handling_mode === 'human' || updates.handling_mode === 'paused';
    } else if (updates.bot_paused !== undefined) {
      conv.bot_paused = updates.bot_paused;
      conv.handling_mode = updates.bot_paused ? 'human' : 'ai';
    }
    if (updates.status !== undefined) conv.status = updates.status;
    if (updates.assignee_id !== undefined) conv.assignee_id = updates.assignee_id;
    if (updates.unread_count !== undefined) conv.unread_count = updates.unread_count;
    if (updates.last_message_at !== undefined) conv.last_message_at = updates.last_message_at;
    conv.updated_at = new Date();
    return conv;
  },

  saveMessage(
    conversationId: number,
    direction: 'inbound' | 'outbound',
    content: string,
    waMessageId?: string,
    extras?: {
      channel?: Channel;
      sender_type?: SenderType;
      staff_user_id?: number;
      delivery_status?: DeliveryStatus;
      is_ai?: boolean;
      error_message?: string;
    }
  ): Message {
    const senderType =
      extras?.sender_type ??
      (direction === 'inbound' ? 'contact' : extras?.is_ai ? 'ai' : 'human');
    const msg: Message = {
      id: nextMsgId++,
      conversation_id: conversationId,
      direction,
      content,
      wa_message_id: waMessageId ?? null,
      channel: extras?.channel ?? null,
      sender_type: senderType,
      staff_user_id: extras?.staff_user_id ?? null,
      delivery_status:
        extras?.delivery_status ?? (direction === 'inbound' ? 'received' : 'sent'),
      external_message_id: waMessageId ?? null,
      is_ai: extras?.is_ai ?? senderType === 'ai',
      sent_at: direction === 'outbound' ? new Date() : null,
      received_at: direction === 'inbound' ? new Date() : null,
      error_message: extras?.error_message ?? null,
      created_at: new Date(),
    };
    messages.push(msg);
    const conv = conversations.get(conversationId);
    if (conv) {
      conv.updated_at = new Date();
      conv.last_message_at = msg.created_at;
      if (direction === 'inbound') conv.unread_count = (conv.unread_count ?? 0) + 1;
    }
    return msg;
  },

  messageExistsByExternalId(externalId: string): boolean {
    return messages.some(
      (m) => m.external_message_id === externalId || m.wa_message_id === externalId
    );
  },

  getRecentMessages(conversationId: number, limit = 20): Message[] {
    return messages
      .filter((m) => m.conversation_id === conversationId)
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, limit);
  },

  getActiveFaqs(): FaqEntry[] {
    return faqs.filter((f) => f.active).sort((a, b) => a.sort_order - b.sort_order);
  },

  getBusinessConfig(key: string): string | null {
    return businessConfig.get(key) ?? null;
  },

  getAllBusinessConfig(): Record<string, string> {
    return Object.fromEntries(businessConfig);
  },

  setBusinessConfig(key: string, value: string): void {
    businessConfig.set(key, value);
  },

  createLead(data: {
    conversation_id: number;
    customer_name?: string;
    phone: string;
    issue_description?: string;
    device_type?: string;
    urgency?: string;
    service_type?: string;
    preferred_time?: string;
  }): Lead {
    const lead: Lead = {
      id: nextLeadId++,
      conversation_id: data.conversation_id,
      customer_name: data.customer_name ?? null,
      phone: data.phone,
      issue_description: data.issue_description ?? null,
      device_type: data.device_type ?? null,
      urgency: data.urgency ?? null,
      service_type: data.service_type ?? null,
      preferred_time: data.preferred_time ?? null,
      status: 'new',
      created_at: new Date(),
    };
    leads.push(lead);
    return lead;
  },

  getLeads(status?: string): Lead[] {
    const list = status ? leads.filter((l) => l.status === status) : [...leads];
    return list.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  },

  updateLeadStatus(id: number, status: string): void {
    const lead = leads.find((l) => l.id === id);
    if (lead) lead.status = status;
  },

  getConversations(): (Conversation & { last_message?: string; last_message_at?: Date | null })[] {
    return Array.from(conversations.values())
      .map((c) => {
        const last = messages
          .filter((m) => m.conversation_id === c.id)
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0];
        return {
          ...c,
          last_message: last?.content,
          last_message_at: last?.created_at ?? c.last_message_at ?? undefined,
        };
      })
      .sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime());
  },

  getConversationById(id: number): Conversation | null {
    return conversations.get(id) ?? null;
  },

  getMessagesByConversation(conversationId: number): Message[] {
    return messages
      .filter((m) => m.conversation_id === conversationId)
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  },

  getAllFaqs(): FaqEntry[] {
    return [...faqs].sort((a, b) => a.sort_order - b.sort_order);
  },

  createFaq(question: string, answer: string, category = 'general'): FaqEntry {
    const faq: FaqEntry = {
      id: nextFaqId++,
      question,
      answer,
      category,
      sort_order: faqs.length,
      active: true,
    };
    faqs.push(faq);
    return faq;
  },

  updateFaq(
    id: number,
    updates: Partial<{ question: string; answer: string; category: string; active: boolean }>
  ): FaqEntry {
    const faq = faqs.find((f) => f.id === id);
    if (!faq) throw new Error('FAQ not found');
    Object.assign(faq, updates);
    return faq;
  },

  deleteFaq(id: number): void {
    const idx = faqs.findIndex((f) => f.id === id);
    if (idx >= 0) faqs.splice(idx, 1);
  },

  resetConversation(channel: Channel, externalId: string): Conversation {
    const key = convKey(channel, externalId);
    const existingId = conversationsByKey.get(key);
    if (existingId) {
      conversations.delete(existingId);
      conversationsByKey.delete(key);
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].conversation_id === existingId) messages.splice(i, 1);
      }
      for (let i = appointments.length - 1; i >= 0; i--) {
        if (appointments[i].conversation_id === existingId) appointments.splice(i, 1);
      }
    }
    return memory.getOrCreateConversation(channel, externalId);
  },

  deleteConversationByExternalId(channel: Channel, externalId: string): boolean {
    const key = convKey(channel, externalId);
    const existingId = conversationsByKey.get(key);
    if (!existingId) return false;
    conversations.delete(existingId);
    conversationsByKey.delete(key);
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].conversation_id === existingId) messages.splice(i, 1);
    }
    for (let i = appointments.length - 1; i >= 0; i--) {
      if (appointments[i].conversation_id === existingId) appointments.splice(i, 1);
    }
    for (let i = leads.length - 1; i >= 0; i--) {
      if (leads[i].conversation_id === existingId) leads.splice(i, 1);
    }
    return true;
  },

  clearConversationById(id: number): boolean {
    const conv = conversations.get(id);
    if (!conv) return false;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].conversation_id === id) messages.splice(i, 1);
    }
    for (let i = appointments.length - 1; i >= 0; i--) {
      if (appointments[i].conversation_id === id) appointments.splice(i, 1);
    }
    for (let i = leads.length - 1; i >= 0; i--) {
      if (leads[i].conversation_id === id) leads.splice(i, 1);
    }
    conv.unread_count = 0;
    conv.last_message_at = null;
    conv.stage = 'greet';
    conv.bot_paused = false;
    conv.handling_mode = 'ai';
    conv.status = 'open';
    conv.updated_at = new Date();
    return true;
  },

  deleteConversationById(id: number): boolean {
    const conv = conversations.get(id);
    if (!conv) return false;
    conversations.delete(id);
    conversationsByKey.delete(convKey(conv.channel, conv.external_id));
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].conversation_id === id) messages.splice(i, 1);
    }
    for (let i = appointments.length - 1; i >= 0; i--) {
      if (appointments[i].conversation_id === id) appointments.splice(i, 1);
    }
    for (let i = leads.length - 1; i >= 0; i--) {
      if (leads[i].conversation_id === id) leads.splice(i, 1);
    }
    return true;
  },

  createAppointment(data: {
    conversation_id?: number;
    customer_name?: string;
    phone?: string;
    email?: string;
    channel: Channel;
    starts_at: Date;
    ends_at: Date;
    timezone: string;
    google_event_id?: string;
    status?: string;
    notes?: string;
  }): Appointment {
    const appt: Appointment = {
      id: nextApptId++,
      conversation_id: data.conversation_id ?? null,
      customer_name: data.customer_name ?? null,
      phone: data.phone ?? null,
      email: data.email ?? null,
      channel: data.channel,
      starts_at: data.starts_at,
      ends_at: data.ends_at,
      timezone: data.timezone,
      google_event_id: data.google_event_id ?? null,
      status: data.status ?? 'confirmed',
      notes: data.notes ?? null,
      created_at: new Date(),
      updated_at: new Date(),
    };
    appointments.push(appt);
    return appt;
  },

  getAppointments(status?: string): Appointment[] {
    const list = status
      ? appointments.filter((a) => a.status === status)
      : [...appointments];
    return list.sort((a, b) => a.starts_at.getTime() - b.starts_at.getTime());
  },

  getAppointmentById(id: number): Appointment | null {
    return appointments.find((a) => a.id === id) ?? null;
  },

  updateAppointment(
    id: number,
    updates: Partial<{
      starts_at: Date;
      ends_at: Date;
      status: string;
      google_event_id: string;
      notes: string;
    }>
  ): Appointment {
    const appt = appointments.find((a) => a.id === id);
    if (!appt) throw new Error('Appointment not found');
    Object.assign(appt, updates, { updated_at: new Date() });
    return appt;
  },
};
