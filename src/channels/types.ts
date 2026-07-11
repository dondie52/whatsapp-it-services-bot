export type Channel = 'whatsapp' | 'email' | 'platform';

/** Unified inbound message from any channel */
export interface UnifiedMessage {
  channel: Channel;
  /** Stable identity within the channel (phone, email address, or platform user id) */
  externalId: string;
  text: string;
  messageId: string;
  customerName?: string;
  /** Email address when known (email channel or collected later) */
  email?: string;
  /** Phone when known */
  phone?: string;
  /** Gmail thread id for email replies */
  threadId?: string;
  subject?: string;
}
