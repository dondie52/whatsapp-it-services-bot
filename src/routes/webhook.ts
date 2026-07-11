import { Router, Request, Response } from 'express';
import { config } from '../config';
import { processIncomingMessage } from '../conversation/engine';
import { WhatsAppWebhookPayload, IncomingMessage } from '../whatsapp/types';
import { rateLimit } from '../auth';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === config.whatsapp.verifyToken) {
    console.log('Webhook verified');
    res.status(200).send(challenge);
  } else {
    res.status(403).send('Forbidden');
  }
});

router.post('/', async (req: Request, res: Response) => {
  const ip = req.ip || 'unknown';
  if (!rateLimit(`webhook:${ip}`, 120, 60_000)) {
    res.status(429).send('Too many requests');
    return;
  }

  res.sendStatus(200);

  const body = req.body as WhatsAppWebhookPayload;
  console.log('Webhook POST', body?.object ?? typeof req.body, JSON.stringify(body)?.slice(0, 800));

  if (body.object !== 'whatsapp_business_account') {
    console.warn('Webhook ignored — unexpected object:', body?.object);
    return;
  }

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;

      if (value?.statuses) {
        for (const status of value.statuses as Array<{ status?: string; id?: string }>) {
          console.log('WhatsApp status', status.status, status.id);
        }
      }

      if (!value?.messages) {
        if (!value?.statuses) console.log('Webhook event without messages:', change.field);
        continue;
      }

      for (const message of value.messages) {
        console.log('Incoming WhatsApp', message.type, 'from', message.from);

        if (message.type !== 'text') {
          console.log('Non-text WhatsApp message skipped for AI (type=', message.type, ')');
          continue;
        }

        const contact = value.contacts?.find((c) => c.wa_id === message.from);

        const incoming: IncomingMessage = {
          from: message.from,
          messageId: message.id,
          text: message.text.body,
          customerName: contact?.profile?.name,
        };

        try {
          console.log('Processing text:', incoming.text.slice(0, 120));
          await processIncomingMessage(incoming);
          console.log('Processed OK for', incoming.from);
        } catch (err) {
          console.error('Error processing message:', err);
        }
      }
    }
  }
});

export default router;
