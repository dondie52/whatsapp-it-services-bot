import { config } from '../config';
import { query, queryOne } from '../db/pool';
import { memoryCrm } from '../db/memoryCrm';
import type { Channel } from '../db/queries';

export interface Contact {
  id: number;
  workspace_id: number;
  display_name: string | null;
  company: string | null;
  primary_phone: string | null;
  primary_email: string | null;
  custom_fields: Record<string, unknown>;
  notes: string | null;
  last_contacted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface ContactChannel {
  id: number;
  contact_id: number;
  channel: Channel;
  external_id: string;
  verified: boolean;
  metadata: Record<string, unknown>;
  created_at: Date;
}

function useMemory(): boolean {
  return !config.databaseUrl;
}

function normalizeContact(row: Contact): Contact {
  if (typeof row.custom_fields === 'string') {
    row.custom_fields = JSON.parse(row.custom_fields as unknown as string);
  }
  return row;
}

export async function getDefaultWorkspaceId(): Promise<number> {
  if (useMemory()) return memoryCrm.getDefaultWorkspaceId();
  const row = await queryOne<{ id: number }>(
    `SELECT id FROM workspaces WHERE slug = 'bokas-tech' LIMIT 1`
  );
  if (!row) throw new Error('Bokas Tech workspace missing — run migrations');
  return row.id;
}

export async function findContactByChannel(
  channel: Channel,
  externalId: string
): Promise<Contact | null> {
  if (useMemory()) return memoryCrm.findContactByChannel(channel, externalId);

  const row = await queryOne<Contact>(
    `SELECT c.* FROM contacts c
     JOIN contact_channels cc ON cc.contact_id = c.id
     WHERE cc.channel = $1 AND cc.external_id = $2`,
    [channel, externalId]
  );
  return row ? normalizeContact(row) : null;
}

export async function findContactByPhone(workspaceId: number, phone: string): Promise<Contact | null> {
  if (!phone) return null;
  if (useMemory()) return memoryCrm.findContactByPhone(workspaceId, phone);
  const normalized = phone.replace(/\D/g, '');
  const row = await queryOne<Contact>(
    `SELECT * FROM contacts
     WHERE workspace_id = $1
       AND (
         primary_phone = $2
         OR regexp_replace(COALESCE(primary_phone, ''), '[^0-9]', '', 'g') = $3
       )
     LIMIT 1`,
    [workspaceId, phone, normalized]
  );
  return row ? normalizeContact(row) : null;
}

export async function findContactByEmail(workspaceId: number, email: string): Promise<Contact | null> {
  if (!email) return null;
  if (useMemory()) return memoryCrm.findContactByEmail(workspaceId, email);
  const row = await queryOne<Contact>(
    `SELECT * FROM contacts WHERE workspace_id = $1 AND LOWER(primary_email) = LOWER($2) LIMIT 1`,
    [workspaceId, email]
  );
  return row ? normalizeContact(row) : null;
}

export async function createContact(data: {
  workspace_id: number;
  display_name?: string;
  company?: string;
  primary_phone?: string;
  primary_email?: string;
  notes?: string;
}): Promise<Contact> {
  if (useMemory()) return memoryCrm.createContact(data);

  const rows = await query<Contact>(
    `INSERT INTO contacts (workspace_id, display_name, company, primary_phone, primary_email, notes)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [
      data.workspace_id,
      data.display_name ?? null,
      data.company ?? null,
      data.primary_phone ?? null,
      data.primary_email ?? null,
      data.notes ?? null,
    ]
  );
  return normalizeContact(rows[0]);
}

export async function linkContactChannel(
  contactId: number,
  channel: Channel,
  externalId: string,
  verified = false
): Promise<ContactChannel> {
  if (useMemory()) return memoryCrm.linkContactChannel(contactId, channel, externalId, verified);

  const existing = await queryOne<ContactChannel>(
    `SELECT * FROM contact_channels WHERE channel = $1 AND external_id = $2`,
    [channel, externalId]
  );
  if (existing) return existing;

  const rows = await query<ContactChannel>(
    `INSERT INTO contact_channels (contact_id, channel, external_id, verified)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [contactId, channel, externalId, verified]
  );
  return rows[0];
}

/**
 * Resolve or create a unified contact for an incoming channel identity.
 * Matching order: existing channel link → verified phone → verified email → create.
 */
export async function resolveOrCreateContact(input: {
  channel: Channel;
  externalId: string;
  phone?: string;
  email?: string;
  customerName?: string;
  workspaceId?: number;
}): Promise<Contact> {
  const workspaceId = input.workspaceId ?? (await getDefaultWorkspaceId());

  const byChannel = await findContactByChannel(input.channel, input.externalId);
  if (byChannel) {
    await touchContact(byChannel.id, input);
    return byChannel;
  }

  const phone = input.phone ?? (input.channel === 'whatsapp' ? input.externalId : undefined);
  const email = input.email ?? (input.channel === 'email' ? input.externalId : undefined);

  let contact: Contact | null = null;
  if (phone) contact = await findContactByPhone(workspaceId, phone);
  if (!contact && email) contact = await findContactByEmail(workspaceId, email);

  if (!contact) {
    contact = await createContact({
      workspace_id: workspaceId,
      display_name: input.customerName,
      primary_phone: phone,
      primary_email: email,
    });
  } else {
    await touchContact(contact.id, input);
  }

  await linkContactChannel(contact.id, input.channel, input.externalId, true);
  return (await getContactById(contact.id))!;
}

async function touchContact(
  contactId: number,
  input: { customerName?: string; phone?: string; email?: string }
): Promise<void> {
  if (useMemory()) {
    memoryCrm.touchContact(contactId, input);
    return;
  }
  await query(
    `UPDATE contacts SET
       display_name = COALESCE(NULLIF($2, ''), display_name),
       primary_phone = COALESCE(NULLIF($3, ''), primary_phone),
       primary_email = COALESCE(NULLIF($4, ''), primary_email),
       last_contacted_at = NOW(),
       updated_at = NOW()
     WHERE id = $1`,
    [contactId, input.customerName ?? '', input.phone ?? '', input.email ?? '']
  );
}

export async function getContactById(id: number): Promise<Contact | null> {
  if (useMemory()) return memoryCrm.getContactById(id);
  const row = await queryOne<Contact>('SELECT * FROM contacts WHERE id = $1', [id]);
  return row ? normalizeContact(row) : null;
}

export async function listContacts(workspaceId: number, search?: string): Promise<Contact[]> {
  if (useMemory()) return memoryCrm.listContacts(workspaceId, search);
  if (search) {
    const q = `%${search}%`;
    const rows = await query<Contact>(
      `SELECT * FROM contacts
       WHERE workspace_id = $1 AND (
         display_name ILIKE $2 OR primary_phone ILIKE $2 OR primary_email ILIKE $2 OR company ILIKE $2
       )
       ORDER BY updated_at DESC`,
      [workspaceId, q]
    );
    return rows.map(normalizeContact);
  }
  const rows = await query<Contact>(
    `SELECT * FROM contacts WHERE workspace_id = $1 ORDER BY updated_at DESC`,
    [workspaceId]
  );
  return rows.map(normalizeContact);
}

export async function updateContactDetails(
  id: number,
  updates: Partial<{
    display_name: string;
    company: string;
    primary_phone: string;
    primary_email: string;
    notes: string;
    custom_fields: Record<string, unknown>;
  }>
): Promise<Contact> {
  if (useMemory()) return memoryCrm.updateContact(id, updates);

  const sets: string[] = ['updated_at = NOW()'];
  const params: unknown[] = [];
  let i = 1;
  for (const key of ['display_name', 'company', 'primary_phone', 'primary_email', 'notes'] as const) {
    if (updates[key] !== undefined) {
      sets.push(`${key} = $${i++}`);
      params.push(updates[key]);
    }
  }
  if (updates.custom_fields !== undefined) {
    sets.push(`custom_fields = $${i++}`);
    params.push(JSON.stringify(updates.custom_fields));
  }
  params.push(id);
  const rows = await query<Contact>(
    `UPDATE contacts SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
    params
  );
  return normalizeContact(rows[0]);
}

export async function getContactChannels(contactId: number): Promise<ContactChannel[]> {
  if (useMemory()) return memoryCrm.getContactChannels(contactId);
  return query<ContactChannel>(
    `SELECT * FROM contact_channels WHERE contact_id = $1 ORDER BY id`,
    [contactId]
  );
}
