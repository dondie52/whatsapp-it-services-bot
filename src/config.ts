import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

const CLOUD_CONFIG_PATH = path.join(process.cwd(), 'whatsapp-cloud.json');

interface CloudConfigFile {
  token?: string;
  phoneNumberId?: string;
  verifyToken?: string;
}

function loadCloudFile(): CloudConfigFile {
  try {
    if (fs.existsSync(CLOUD_CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CLOUD_CONFIG_PATH, 'utf-8')) as CloudConfigFile;
    }
  } catch {
    // ignore
  }
  return {};
}

const cloudFile = loadCloudFile();

export const config = {
  port: parseInt(process.env.PORT ?? '3000', 10),
  nodeEnv: process.env.NODE_ENV ?? 'development',

  databaseUrl: process.env.DATABASE_URL ?? '',

  whatsapp: {
    token: process.env.WHATSAPP_TOKEN || cloudFile.token || '',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || cloudFile.phoneNumberId || '',
    verifyToken:
      process.env.WHATSAPP_VERIFY_TOKEN ||
      cloudFile.verifyToken ||
      'bokas_tech_verify_token',
    apiVersion: process.env.WHATSAPP_API_VERSION ?? 'v21.0',
  },

  /** Free Google Gemini — get a key at https://aistudio.google.com/apikey */
  gemini: {
    apiKey: process.env.GEMINI_API_KEY ?? '',
    model: process.env.GEMINI_MODEL ?? 'gemini-2.0-flash',
  },

  owner: {
    phone: process.env.OWNER_PHONE ?? '',
    email: process.env.OWNER_EMAIL ?? '',
  },

  google: {
    clientId: process.env.GOOGLE_CLIENT_ID ?? '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    redirectUri:
      process.env.GOOGLE_REDIRECT_URI ??
      `http://localhost:${process.env.PORT ?? '3000'}/api/admin/google/callback`,
  },

  admin: {
    password: process.env.ADMIN_PASSWORD ?? 'changeme',
    email: (process.env.ADMIN_EMAIL ?? 'admin@bokastech.com').toLowerCase(),
  },
};

export function saveWhatsAppCloudConfig(data: {
  token?: string;
  phoneNumberId?: string;
  verifyToken?: string;
}): void {
  const current = loadCloudFile();
  const next = {
    token: data.token ?? current.token ?? '',
    phoneNumberId: data.phoneNumberId ?? current.phoneNumberId ?? '',
    verifyToken: data.verifyToken ?? current.verifyToken ?? config.whatsapp.verifyToken,
  };
  fs.writeFileSync(CLOUD_CONFIG_PATH, JSON.stringify(next, null, 2), 'utf-8');
  config.whatsapp.token = next.token;
  config.whatsapp.phoneNumberId = next.phoneNumberId;
  config.whatsapp.verifyToken = next.verifyToken;
}

export function getWhatsAppCloudStatus() {
  return {
    configured: !!(config.whatsapp.token && config.whatsapp.phoneNumberId),
    phoneNumberId: config.whatsapp.phoneNumberId
      ? `${config.whatsapp.phoneNumberId.slice(0, 4)}…`
      : '',
    hasVerifyToken: !!config.whatsapp.verifyToken,
    hasToken: !!config.whatsapp.token,
  };
}

export function isConfigured(key: 'whatsapp' | 'gemini' | 'database'): boolean {
  switch (key) {
    case 'whatsapp':
      return !!(config.whatsapp.token && config.whatsapp.phoneNumberId);
    case 'gemini':
      return !!config.gemini.apiKey;
    case 'database':
      return !!config.databaseUrl;
  }
}
