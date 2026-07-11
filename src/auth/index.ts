import crypto from 'crypto';
import { config } from '../config';
import { query, queryOne } from '../db/pool';
import { memoryCrm } from '../db/memoryCrm';

export type Role = 'admin' | 'manager' | 'agent' | 'viewer';

export interface AuthUser {
  id: number;
  email: string;
  display_name: string;
  role: Role;
  workspace_id: number;
  workspace_name: string;
}

function useMemory(): boolean {
  return !config.databaseUrl;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const next = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(next, 'hex'));
}

export function createSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export async function ensureDefaultAdmin(): Promise<void> {
  if (useMemory()) {
    memoryCrm.ensureDefaultAdmin(config.admin.email, config.admin.password, hashPassword);
    return;
  }

  const existing = await queryOne<{ id: number }>('SELECT id FROM users WHERE email = $1', [
    config.admin.email,
  ]);
  if (existing) return;

  const workspace = await queryOne<{ id: number }>(
    `SELECT id FROM workspaces WHERE slug = 'bokas-tech' LIMIT 1`
  );
  if (!workspace) return;

  const rows = await query<{ id: number }>(
    `INSERT INTO users (email, password_hash, display_name, role)
     VALUES ($1, $2, $3, 'admin') RETURNING id`,
    [config.admin.email, hashPassword(config.admin.password), 'Bokas Tech Admin']
  );
  await query(
    `INSERT INTO team_members (workspace_id, user_id, role)
     VALUES ($1, $2, 'admin') ON CONFLICT DO NOTHING`,
    [workspace.id, rows[0].id]
  );
}

export async function loginWithPassword(
  email: string,
  password: string
): Promise<{ token: string; user: AuthUser } | null> {
  if (useMemory()) {
    return memoryCrm.login(email, password, verifyPassword, createSessionToken);
  }

  const row = await queryOne<{
    id: number;
    email: string;
    password_hash: string;
    display_name: string;
    role: Role;
    active: boolean;
  }>('SELECT * FROM users WHERE email = $1', [email.toLowerCase().trim()]);

  if (!row || !row.active || !verifyPassword(password, row.password_hash)) {
    return null;
  }

  const membership = await queryOne<{ workspace_id: number; role: Role; workspace_name: string }>(
    `SELECT tm.workspace_id, tm.role, w.name as workspace_name
     FROM team_members tm
     JOIN workspaces w ON w.id = tm.workspace_id
     WHERE tm.user_id = $1 AND tm.active = TRUE
     ORDER BY tm.id ASC LIMIT 1`,
    [row.id]
  );

  if (!membership) return null;

  const token = createSessionToken();
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await query('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [
    token,
    row.id,
    expires,
  ]);

  return {
    token,
    user: {
      id: row.id,
      email: row.email,
      display_name: row.display_name,
      role: membership.role,
      workspace_id: membership.workspace_id,
      workspace_name: membership.workspace_name,
    },
  };
}

export async function getUserBySession(token: string): Promise<AuthUser | null> {
  if (!token) return null;
  if (useMemory()) return memoryCrm.getUserBySession(token);

  const row = await queryOne<{
    user_id: number;
    email: string;
    display_name: string;
    role: Role;
    workspace_id: number;
    workspace_name: string;
    expires_at: Date;
  }>(
    `SELECT s.user_id, s.expires_at, u.email, u.display_name, tm.role,
            tm.workspace_id, w.name as workspace_name
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     JOIN team_members tm ON tm.user_id = u.id AND tm.active = TRUE
     JOIN workspaces w ON w.id = tm.workspace_id
     WHERE s.id = $1 AND u.active = TRUE
     ORDER BY tm.id ASC LIMIT 1`,
    [token]
  );

  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    await query('DELETE FROM sessions WHERE id = $1', [token]);
    return null;
  }

  return {
    id: row.user_id,
    email: row.email,
    display_name: row.display_name,
    role: row.role,
    workspace_id: row.workspace_id,
    workspace_name: row.workspace_name,
  };
}

export async function destroySession(token: string): Promise<void> {
  if (useMemory()) {
    memoryCrm.destroySession(token);
    return;
  }
  await query('DELETE FROM sessions WHERE id = $1', [token]);
}

export function roleAtLeast(role: Role, minimum: Role): boolean {
  const order: Role[] = ['viewer', 'agent', 'manager', 'admin'];
  return order.indexOf(role) >= order.indexOf(minimum);
}

/** Simple in-memory rate limiter */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}
