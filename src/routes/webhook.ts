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
  if (body.object !== 'whatsapp_business_account') return;

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (!value?.messages) continue;

      for (const message of value.messages) {
        if (message.type !== 'text') continue;

        const contact = value.contacts?.find((c) => c.wa_id === message.from);

        const incoming: IncomingMessage = {
          from: message.from,
          messageId: message.id,
          text: message.text.body,
          customerName: contact?.profile?.name,
        };

        try {
          await processIncomingMessage(incoming);
        } catch (err) {
          console.error('Error processing message:', err);
        }
      }
    }
  }
});

export default router;
