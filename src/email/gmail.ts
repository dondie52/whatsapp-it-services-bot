import { getAccessToken } from '../google/oauth';
import { getBusinessConfig } from '../db/queries';
import { UnifiedMessage } from '../channels/types';

export async function sendGmail(opts: {
  to: string;
  subject: string;
  body: string;
  threadId?: string;
  inReplyTo?: string;
}): Promise<string | null> {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    console.log(`[EMAIL stub to ${opts.to}] ${opts.subject}: ${opts.body.slice(0, 200)}`);
    return `stub_${Date.now()}`;
  }

  const fromEmail = (await getBusinessConfig('google_connected_email')) ?? '';
  const businessName = (await getBusinessConfig('business_name')) ?? 'Bokas Tech';
  const fromHeader = fromEmail
    ? `From: ${businessName} <${fromEmail}>`
    : '';
  const headers = [
    `To: ${opts.to}`,
    fromHeader,
    `Subject: ${opts.subject}`,
    'Content-Type: text/plain; charset=utf-8',
    opts.inReplyTo ? `In-Reply-To: ${opts.inReplyTo}` : '',
    opts.inReplyTo ? `References: ${opts.inReplyTo}` : '',
  ]
    .filter(Boolean)
    .join('\r\n');

  const raw = Buffer.from(`${headers}\r\n\r\n${opts.body}`)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      raw,
      threadId: opts.threadId,
    }),
  });

  if (!res.ok) {
    console.error('Gmail send failed:', await res.text());
    return null;
  }

  const data = (await res.json()) as { id?: string };
  return data.id ?? null;
}

function decodeBody(data?: string | null): string {
  if (!data) return '';
  const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized, 'base64').toString('utf-8');
}

function extractTextFromPayload(payload: {
  mimeType?: string | null;
  body?: { data?: string | null };
  parts?: Array<{
    mimeType?: string | null;
    body?: { data?: string | null };
    parts?: unknown[];
  }>;
}): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBody(payload.body.data);
  }
  if (payload.parts) {
    for (const part of payload.parts) {
      const text = extractTextFromPayload(part as typeof payload);
      if (text) return text;
    }
  }
  if (payload.body?.data) {
    return decodeBody(payload.body.data);
  }
  return '';
}

function headerValue(
  headers: Array<{ name?: string | null; value?: string | null }> | undefined,
  name: string
): string {
  const h = headers?.find((x) => x.name?.toLowerCase() === name.toLowerCase());
  return h?.value ?? '';
}

function parseFromEmail(from: string): { email: string; name?: string } {
  const match = from.match(/^(?:"?([^"]*)"?\s)?<?([^>]+@[^>]+)>?$/);
  if (match) {
    return { name: match[1]?.trim() || undefined, email: match[2].trim().toLowerCase() };
  }
  return { email: from.trim().toLowerCase() };
}

export async function pollInboundEmails(): Promise<UnifiedMessage[]> {
  const accessToken = await getAccessToken();
  if (!accessToken) return [];

  const label = (await getBusinessConfig('gmail_watch_label')) ?? 'INBOX';
  const connected = (await getBusinessConfig('google_connected_email')) ?? '';

  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=${encodeURIComponent(
      label
    )}&q=${encodeURIComponent('is:unread -from:me')}&maxResults=10`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!listRes.ok) {
    console.error('Gmail list failed:', await listRes.text());
    return [];
  }

  const list = (await listRes.json()) as { messages?: Array<{ id?: string }> };
  const results: UnifiedMessage[] = [];

  for (const item of list.messages ?? []) {
    if (!item.id) continue;
    try {
      const fullRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${item.id}?format=full`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!fullRes.ok) continue;
      const full = (await fullRes.json()) as {
        threadId?: string;
        payload?: {
          headers?: Array<{ name?: string; value?: string }>;
          mimeType?: string;
          body?: { data?: string };
          parts?: unknown[];
        };
      };

      const headers = full.payload?.headers;
      const fromRaw = headerValue(headers, 'From');
      const subject = headerValue(headers, 'Subject') || '(no subject)';
      const { email, name } = parseFromEmail(fromRaw);

      if (!email || (connected && email === connected.toLowerCase())) continue;

      const text =
        extractTextFromPayload(
          (full.payload ?? {}) as Parameters<typeof extractTextFromPayload>[0]
        ).trim() || subject;

      results.push({
        channel: 'email',
        externalId: email,
        email,
        text: text.slice(0, 4000),
        messageId: item.id,
        customerName: name,
        threadId: full.threadId,
        subject,
      });

      await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${item.id}/modify`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ removeLabelIds: ['UNREAD'] }),
        }
      );
    } catch (err) {
      console.error('Failed to process Gmail message', item.id, err);
    }
  }

  return results;
}
