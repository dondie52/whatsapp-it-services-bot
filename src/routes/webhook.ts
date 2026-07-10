import { Router, Request, Response } from 'express';
import { config } from '../config';
import { processIncomingMessage } from '../conversation/engine';
import { WhatsAppWebhookPayload, IncomingMessage } from '../whatsapp/types';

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
      if (!value?.messages) {
        console.log('Webhook event without messages:', change.field);
        continue;
      }

      for (const message of value.messages) {
        console.log('Incoming WhatsApp', message.type, 'from', message.from);

        if (message.type !== 'text') continue;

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
