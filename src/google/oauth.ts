import { config } from '../config';
import { getBusinessConfig, setBusinessConfig } from '../db/queries';

const SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

export function isGoogleConfigured(): boolean {
  return !!(config.google.clientId && config.google.clientSecret);
}

function authUrl(params: Record<string, string>): string {
  const q = new URLSearchParams(params);
  return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
}

export function getAuthUrl(state?: string): string {
  return authUrl({
    client_id: config.google.clientId,
    redirect_uri: config.google.redirectUri,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state: state ?? 'admin',
  });
}

async function tokenRequest(body: Record<string, string>): Promise<{
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
}> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Google token error: ${res.status} ${text}`);
  }
  return res.json() as Promise<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  }>;
}

export async function exchangeCode(code: string): Promise<{ email: string }> {
  const tokens = await tokenRequest({
    code,
    client_id: config.google.clientId,
    client_secret: config.google.clientSecret,
    redirect_uri: config.google.redirectUri,
    grant_type: 'authorization_code',
  });
  if (!tokens.refresh_token) {
    throw new Error(
      'No refresh token returned — revoke app access in Google Account and reconnect'
    );
  }
  await setBusinessConfig('google_refresh_token', tokens.refresh_token);
  if (tokens.access_token) {
    await setBusinessConfig('google_access_token', tokens.access_token);
  }

  const me = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const data = (await me.json()) as { email?: string };
  const email = data.email ?? '';
  await setBusinessConfig('google_connected_email', email);
  return { email };
}

/** Returns a valid access token, refreshing if needed */
export async function getAccessToken(): Promise<string | null> {
  if (!isGoogleConfigured()) return null;
  const refreshToken = await getBusinessConfig('google_refresh_token');
  if (!refreshToken) return null;

  try {
    const tokens = await tokenRequest({
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    if (!tokens.access_token) return null;
    await setBusinessConfig('google_access_token', tokens.access_token);
    return tokens.access_token;
  } catch (err) {
    console.error('Google token refresh failed:', err);
    return null;
  }
}

export async function getGoogleStatus(): Promise<{
  configured: boolean;
  connected: boolean;
  email: string;
}> {
  const email = (await getBusinessConfig('google_connected_email')) ?? '';
  const token = (await getBusinessConfig('google_refresh_token')) ?? '';
  return {
    configured: isGoogleConfigured(),
    connected: !!(token && email),
    email,
  };
}

export async function disconnectGoogle(): Promise<void> {
  await setBusinessConfig('google_refresh_token', '');
  await setBusinessConfig('google_access_token', '');
  await setBusinessConfig('google_connected_email', '');
}
