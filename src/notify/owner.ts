import { config } from '../config';
import { sendWhatsAppText } from '../whatsapp/transport';
import { sendGmail } from '../email/gmail';

export interface HandoffNotification {
  customerPhone: string;
  customerName?: string;
  customerEmail?: string;
  reason: string;
  lastMessage: string;
  qualification: Record<string, string>;
}

export async function notifyOwner(notification: HandoffNotification): Promise<void> {
  const enabled = config.owner.phone || config.owner.email;
  if (!enabled) {
    console.log('Owner notification skipped — no OWNER_PHONE or OWNER_EMAIL configured');
    return;
  }

  const summary = buildSummary(notification);

  if (config.owner.phone) {
    try {
      await sendWhatsAppText(
        config.owner.phone,
        `🔔 *New handoff*\n\n${summary}`
      );
    } catch (err) {
      console.error('Failed to notify owner via WhatsApp:', err);
    }
  }

  if (config.owner.email) {
    try {
      await sendGmail({
        to: config.owner.email,
        subject: `Handoff: ${notification.customerName ?? notification.customerPhone}`,
        body: summary,
      });
    } catch (err) {
      console.error('Failed to notify owner via email:', err);
    }
  }

  console.log('Owner notified:', summary);
}

function buildSummary(n: HandoffNotification): string {
  const lines = [
    `Customer: ${n.customerName ?? 'Unknown'} (${n.customerPhone})`,
    n.customerEmail ? `Email: ${n.customerEmail}` : '',
    `Reason: ${n.reason}`,
    `Last message: "${n.lastMessage}"`,
  ].filter(Boolean);

  if (n.qualification.device_type) {
    lines.push(`Device: ${n.qualification.device_type}`);
  }
  if (n.qualification.issue_description) {
    lines.push(`Issue: ${n.qualification.issue_description}`);
  }
  if (n.qualification.urgency) {
    lines.push(`Urgency: ${n.qualification.urgency}`);
  }
  if (n.qualification.preferred_time) {
    lines.push(`Preferred time: ${n.qualification.preferred_time}`);
  }

  return lines.join('\n');
}
