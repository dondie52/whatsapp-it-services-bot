import { config } from '../config';
import { Message, FaqEntry } from '../db/queries';
import { buildSystemPrompt, STAGE_PROMPTS } from '../conversation/prompts';

export interface AiResponse {
  reply: string;
  intent: 'faq' | 'qualify' | 'book' | 'handoff' | 'general' | 'reschedule' | 'cancel' | 'ticket';
  extracted: Record<string, string>;
  confidence: number;
}

export async function generateReply(
  userMessage: string,
  stage: string,
  history: Message[],
  businessName: string,
  businessConfig: Record<string, string>,
  faqs: FaqEntry[],
  qualification: Record<string, string>
): Promise<AiResponse> {
  if (!config.gemini.apiKey) {
    return fallbackReply(userMessage, stage, faqs, qualification);
  }

  const systemPrompt = buildSystemPrompt(businessName, businessConfig, faqs);
  const stageHint = STAGE_PROMPTS[stage] ?? '';
  const qualContext =
    Object.keys(qualification).length > 0
      ? `\nAlready collected: ${JSON.stringify(qualification)}`
      : '';

  const historyText = history
    .slice()
    .reverse()
    .slice(0, 10)
    .map((m) => `${m.direction === 'inbound' ? 'Customer' : 'Assistant'}: ${m.content}`)
    .join('\n');

  const prompt = `${systemPrompt}

Current stage: ${stage}. ${stageHint}${qualContext}

${historyText ? `Conversation so far:\n${historyText}\n` : ''}
Customer: ${userMessage}

Reply as the assistant. After your reply, append a JSON block on its own line like this:
---JSON---
{"intent":"faq|qualify|book|handoff|general|reschedule|cancel|ticket","extracted":{"service_type":"","issue_description":"","urgency":"","preferred_time":"","customer_name":"","email":"","device_type":""},"confidence":0.9}
Put the package or service name in service_type and the project brief in issue_description. Leave device_type empty.`;

  try {
    const model = config.gemini.model;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${config.gemini.apiKey}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 500,
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error('Gemini API error:', response.status, errText);
      return fallbackReply(userMessage, stage, faqs, qualification);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    if (!raw) {
      return fallbackReply(userMessage, stage, faqs, qualification);
    }
    return parseAiResponse(raw);
  } catch (err) {
    console.error('Gemini error:', err);
    return fallbackReply(userMessage, stage, faqs, qualification);
  }
}

function parseAiResponse(raw: string): AiResponse {
  const jsonMatch = raw.match(/---JSON---\s*(\{[\s\S]*\})/);
  let reply = raw;
  let intent: AiResponse['intent'] = 'general';
  let extracted: Record<string, string> = {};
  let confidence = 0.7;

  if (jsonMatch) {
    reply = raw.replace(/---JSON---[\s\S]*/, '').trim();
    try {
      const parsed = JSON.parse(jsonMatch[1]) as {
        intent?: string;
        extracted?: Record<string, string>;
        confidence?: number;
      };
      if (
        parsed.intent &&
        ['faq', 'qualify', 'book', 'handoff', 'general', 'reschedule', 'cancel', 'ticket'].includes(
          parsed.intent
        )
      ) {
        intent = parsed.intent as AiResponse['intent'];
      }
      extracted = parsed.extracted ?? {};
      confidence = parsed.confidence ?? 0.7;
    } catch {
      // keep defaults
    }
  }

  return { reply, intent, extracted, confidence };
}

function fallbackReply(
  userMessage: string,
  stage: string,
  faqs: FaqEntry[],
  qualification: Record<string, string>
): AiResponse {
  const lower = userMessage.toLowerCase();

  for (const faq of faqs) {
    const keywords = faq.question
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 4);
    if (keywords.some((k) => lower.includes(k))) {
      return {
        reply: faq.answer,
        intent: 'faq',
        extracted: {},
        confidence: 0.8,
      };
    }
  }

  const extracted: Record<string, string> = {};

  const packages: Array<{ match: RegExp; label: string }> = [
    { match: /\bstarter\b|\bstarter website\b/i, label: 'Starter Website' },
    {
      match: /\bbusiness website plus\b|\bwebsite plus\b|\bmost popular\b/i,
      label: 'Business Website Plus',
    },
    {
      match: /\bweb app\b|\bbusiness system\b|\bdashboard\b|\bbooking system\b/i,
      label: 'Business System / Web App',
    },
    {
      match: /\bautomation\b|\bai receptionist\b|\bdigital marketing\b|\bseo\b|\bads\b/i,
      label: 'Business Automation & Marketing',
    },
    { match: /\bwebsite\b|\bweb site\b|\bsite\b/i, label: 'Website' },
    { match: /\bmobile app\b|\bapp development\b|\bandroid\b|\bios\b/i, label: 'Mobile App' },
  ];
  for (const p of packages) {
    if (p.match.test(userMessage)) {
      extracted.service_type = p.label;
      break;
    }
  }

  if (
    !qualification.issue_description &&
    (extracted.service_type || stage === 'qualify') &&
    userMessage.length > 8 &&
    !/^(hi|hello|hey|ok|okay|yes|no|1|2|3)$/i.test(userMessage.trim())
  ) {
    extracted.issue_description = userMessage;
  }

  const wantsBook =
    /\b(book|appointment|schedule|meeting|reserve|slot|consultation|quote)\b/i.test(
      userMessage
    ) || stage === 'book';

  if (stage === 'greet') {
    return {
      reply:
        "Hello, welcome to Bokas Tech. I'm the Bokas Tech AI receptionist. How may I assist you today?",
      intent: 'qualify',
      extracted,
      confidence: 0.6,
    };
  }

  if (stage === 'qualify' && !qualification.service_type && !extracted.service_type) {
    return {
      reply:
        'Which service are you interested in? Starter Website, Business Website Plus, Business System / Web App, or Business Automation & Marketing?',
      intent: 'qualify',
      extracted: {
        ...extracted,
        issue_description: extracted.issue_description || userMessage,
      },
      confidence: 0.6,
    };
  }

  if (
    stage === 'qualify' &&
    !(qualification.issue_description || extracted.issue_description)
  ) {
    return {
      reply:
        'Got it. Briefly tell me about the project — goals, pages needed, or what you want built.',
      intent: 'qualify',
      extracted: {
        ...extracted,
        service_type: extracted.service_type || qualification.service_type || '',
      },
      confidence: 0.6,
    };
  }

  if (wantsBook || stage === 'book' || stage === 'answer') {
    return {
      reply: "I'd be happy to book a consultation. Let me check available times.",
      intent: 'book',
      extracted,
      confidence: 0.75,
    };
  }

  return {
    reply:
      "I'd like to help you further. Would you like a quote, to book a consultation, or do you have more questions?",
    intent: 'qualify',
    extracted,
    confidence: 0.5,
  };
}

export function detectHandoffRequest(message: string, handoffKeywords: string): boolean {
  const lower = message.toLowerCase();
  const keywords = handoffKeywords.split(',').map((k) => k.trim().toLowerCase());
  return keywords.some((k) => k && lower.includes(k));
}
