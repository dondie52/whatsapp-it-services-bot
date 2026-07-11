import { pollInboundEmails } from '../email/gmail';
import { processIncomingMessage } from '../conversation/engine';
import { getGoogleStatus } from '../google/oauth';

const POLL_MS = 90_000;
let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const status = await getGoogleStatus();
    if (!status.connected) return;

    const messages = await pollInboundEmails();
    for (const msg of messages) {
      console.log('Inbound email from', msg.externalId);
      await processIncomingMessage(msg);
    }
  } catch (err) {
    console.error('Gmail poll error:', err);
  } finally {
    running = false;
  }
}

export function startEmailPoller(): void {
  if (timer) return;
  console.log(`Gmail poller started (every ${POLL_MS / 1000}s)`);
  void tick();
  timer = setInterval(() => void tick(), POLL_MS);
}

export function stopEmailPoller(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
