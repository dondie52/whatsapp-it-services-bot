/**
 * In-memory store for local demo when DATABASE_URL is not set.
 * Data resets when the server restarts.
 */

import type {
  Conversation,
  ConversationStage,
  FaqEntry,
  Lead,
  Message,
} from './queries';

let nextConvId = 1;
let nextMsgId = 1;
let nextLeadId = 1;
let nextFaqId = 1;

const conversations = new Map<number, Conversation>();
const conversationsByPhone = new Map<string, number>();
const messages: Message[] = [];
const leads: Lead[] = [];
const faqs: FaqEntry[] = [];
const businessConfig = new Map<string, string>();

export function initMemoryStore(): void {
  if (faqs.length > 0) return;

  const seedFaqs: Array<Omit<FaqEntry, 'id'>> = [
    {
      question: 'What services do you offer?',
      answer:
        'We offer PC/laptop repair, virus removal, data recovery, network setup, software installation, hardware upgrades, and remote IT support.',
      category: 'services',
      sort_order: 1,
      active: true,
    },
    {
      question: 'How much do you charge?',
      answer:
        'Diagnostics start at $49. Hourly rates are $75/hr for on-site and $60/hr for remote support. Final quotes are provided after assessment.',
      category: 'pricing',
      sort_order: 2,
      active: true,
    },
    {
      question: 'Do you offer remote support?',
      answer:
        'Yes! We can fix many issues remotely via screen sharing. Remote support is $60/hr and available Mon-Sat.',
      category: 'services',
      sort_order: 3,
      active: true,
    },
    {
      question: 'What are your business hours?',
      answer:
        'Monday to Friday 8AM-6PM, Saturday 9AM-1PM. Emergency support available on request.',
      category: 'hours',
      sort_order: 4,
      active: true,
    },
    {
      question: 'How long does a typical repair take?',
      answer:
        'Simple fixes: same day. Hardware repairs: 1-3 business days. Data recovery: 2-5 business days depending on complexity.',
      category: 'general',
      sort_order: 5,
      active: true,
    },
    {
      question: 'Do you offer warranties?',
      answer: 'Yes, all repairs come with a 30-day warranty. Parts carry manufacturer warranty.',
      category: 'policies',
      sort_order: 6,
      active: true,
    },
    {
      question: 'What payment methods do you accept?',
      answer: 'We accept cash, card, mobile money, and bank transfer.',
      category: 'pricing',
      sort_order: 7,
      active: true,
    },
    {
      question: 'Can you recover deleted files?',
      answer:
        'Yes, we offer data recovery services. Success depends on the situation — we assess first before proceeding.',
      category: 'services',
      sort_order: 8,
      active: true,
    },
  ];

  for (const f of seedFaqs) {
    faqs.push({ ...f, id: nextFaqId++ });
  }

  businessConfig.set('business_name', 'IT Support Pro');
  businessConfig.set(
    'greeting',
    "Hi! Welcome to IT Support Pro. I'm here to help with your tech needs. What can I assist you with today?"
  );
  businessConfig.set(
    'handoff_keywords',
    'human,agent,person,manager,speak to someone,talk to someone,real person'
  );
  businessConfig.set('business_hours', 'Mon-Fri 8AM-6PM, Sat 9AM-1PM');
  businessConfig.set('service_area', 'City-wide with remote support available');
  businessConfig.set('owner_notification_enabled', 'true');

  console.log('Using in-memory store (no DATABASE_URL) — data resets on restart');
}

export const memory = {
  getOrCreateConversation(phone: string): Conversation {
    const existingId = conversationsByPhone.get(phone);
    if (existingId) {
      return conversations.get(existingId)!;
    }
    const now = new Date();
    const conv: Conversation = {
      id: nextConvId++,
      phone,
      customer_name: null,
      stage: 'greet',
      bot_paused: false,
      qualification: {},
      created_at: now,
      updated_at: now,
    };
    conversations.set(conv.id, conv);
    conversationsByPhone.set(phone, conv.id);
    return conv;
  },

  updateConversation(
    id: number,
    updates: Partial<{
      stage: ConversationStage;
      customer_name: string;
      bot_paused: boolean;
      qualification: Record<string, string>;
    }>
  ): Conversation {
    const conv = conversations.get(id);
    if (!conv) throw new Error('Conversation not found');
    if (updates.stage !== undefined) conv.stage = updates.stage;
    if (updates.customer_name !== undefined) conv.customer_name = updates.customer_name;
    if (updates.bot_paused !== undefined) conv.bot_paused = updates.bot_paused;
    if (updates.qualification !== undefined) conv.qualification = updates.qualification;
    conv.updated_at = new Date();
    return conv;
  },

  saveMessage(
    conversationId: number,
    direction: 'inbound' | 'outbound',
    content: string,
    waMessageId?: string
  ): Message {
    const msg: Message = {
      id: nextMsgId++,
      conversation_id: conversationId,
      direction,
      content,
      wa_message_id: waMessageId ?? null,
      created_at: new Date(),
    };
    messages.push(msg);
    const conv = conversations.get(conversationId);
    if (conv) conv.updated_at = new Date();
    return msg;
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

  getConversations(): (Conversation & { last_message?: string; last_message_at?: Date })[] {
    return Array.from(conversations.values())
      .map((c) => {
        const last = messages
          .filter((m) => m.conversation_id === c.id)
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0];
        return {
          ...c,
          last_message: last?.content,
          last_message_at: last?.created_at,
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

  resetConversation(phone: string): Conversation {
    const existingId = conversationsByPhone.get(phone);
    if (existingId) {
      conversations.delete(existingId);
      conversationsByPhone.delete(phone);
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].conversation_id === existingId) messages.splice(i, 1);
      }
    }
    return memory.getOrCreateConversation(phone);
  },
};
