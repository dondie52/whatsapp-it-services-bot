import { getAccessToken } from '../google/oauth';
import { getBusinessConfig } from '../db/queries';

export interface TimeSlot {
  start: Date;
  end: Date;
  label: string;
}

function parseBusinessHours(hoursStr: string): {
  days: number[];
  startHour: number;
  endHour: number;
} {
  // Default Mon–Fri; include Sat only if mentioned
  const days = /sat/i.test(hoursStr) ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
  let startHour = 8;
  let endHour = 17;

  const rangeMatch = hoursStr.match(/(\d{1,2})\s*(AM|PM)\s*-\s*(\d{1,2})\s*(AM|PM)/i);
  if (rangeMatch) {
    startHour = to24(parseInt(rangeMatch[1], 10), rangeMatch[2]);
    endHour = to24(parseInt(rangeMatch[3], 10), rangeMatch[4]);
  }
  return { days, startHour, endHour };
}

function to24(h: number, ampm: string): number {
  const up = ampm.toUpperCase();
  if (up === 'AM') return h === 12 ? 0 : h;
  return h === 12 ? 12 : h + 12;
}

function formatSlotLabel(start: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone,
    }).format(start);
  } catch {
    return start.toISOString();
  }
}

/** Weekday (0=Sun) and hour/minute in the business timezone — not server local. */
function zonedParts(
  date: Date,
  timezone: string
): { weekday: number; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  return {
    weekday: weekdayMap[get('weekday')] ?? date.getUTCDay(),
    hour: parseInt(get('hour') || '0', 10),
    minute: parseInt(get('minute') || '0', 10),
  };
}

/** Advance roughly one wall-clock hour (UTC ms). Slot checks use zonedParts. */
function addOneHour(date: Date): Date {
  return new Date(date.getTime() + 60 * 60 * 1000);
}

export async function listAvailableSlots(count = 3): Promise<TimeSlot[]> {
  const timezone = (await getBusinessConfig('timezone')) ?? 'Africa/Gaborone';
  const durationMin = parseInt(
    (await getBusinessConfig('slot_duration_minutes')) ?? '60',
    10
  );
  const daysAhead = parseInt((await getBusinessConfig('booking_days_ahead')) ?? '14', 10);
  const hoursStr = (await getBusinessConfig('business_hours')) ?? 'Mon-Fri 8AM-5PM';
  const { days, startHour, endHour } = parseBusinessHours(hoursStr);

  const now = new Date();
  const rangeEnd = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);
  let busy: Array<{ start: Date; end: Date }> = [];

  const accessToken = await getAccessToken();
  if (accessToken) {
    try {
      const res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          timeMin: now.toISOString(),
          timeMax: rangeEnd.toISOString(),
          timeZone: timezone,
          items: [{ id: 'primary' }],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          calendars?: { primary?: { busy?: Array<{ start?: string; end?: string }> } };
        };
        busy = (data.calendars?.primary?.busy ?? [])
          .filter((p) => p.start && p.end)
          .map((p) => ({ start: new Date(p.start!), end: new Date(p.end!) }));
      }
    } catch (err) {
      console.warn('Calendar freebusy failed, offering local slots:', err);
    }
  }

  const slots: TimeSlot[] = [];
  // Start from the next whole hour in business TZ
  let cursor = new Date(now.getTime() + 60 * 60 * 1000);
  const startParts = zonedParts(cursor, timezone);
  if (startParts.minute > 0) {
    cursor = new Date(cursor.getTime() + (60 - startParts.minute) * 60 * 1000);
  }

  let guard = 0;
  while (slots.length < count && cursor < rangeEnd && guard < 24 * daysAhead + 48) {
    guard += 1;
    const { weekday, hour } = zonedParts(cursor, timezone);
    const durationHours = durationMin / 60;

    if (days.includes(weekday) && hour >= startHour && hour + durationHours <= endHour) {
      const start = new Date(cursor);
      const end = new Date(start.getTime() + durationMin * 60 * 1000);
      const overlaps = busy.some((b) => start < b.end && end > b.start);
      if (!overlaps && start > now) {
        slots.push({
          start,
          end,
          label: formatSlotLabel(start, timezone),
        });
      }
    }

    cursor = addOneHour(cursor);
  }

  return slots;
}

export async function createCalendarEvent(opts: {
  summary: string;
  description?: string;
  start: Date;
  end: Date;
  attendeeEmail?: string;
  timezone?: string;
}): Promise<{ eventId: string; htmlLink?: string } | null> {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    return { eventId: `local_${Date.now()}` };
  }

  const timezone = opts.timezone ?? (await getBusinessConfig('timezone')) ?? 'Africa/Gaborone';
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=${
      opts.attendeeEmail ? 'all' : 'none'
    }`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        summary: opts.summary,
        description: opts.description,
        start: { dateTime: opts.start.toISOString(), timeZone: timezone },
        end: { dateTime: opts.end.toISOString(), timeZone: timezone },
        attendees: opts.attendeeEmail ? [{ email: opts.attendeeEmail }] : undefined,
      }),
    }
  );

  if (!res.ok) {
    console.error('Calendar create failed:', await res.text());
    return { eventId: `local_${Date.now()}` };
  }

  const data = (await res.json()) as { id?: string; htmlLink?: string };
  return {
    eventId: data.id ?? `unknown_${Date.now()}`,
    htmlLink: data.htmlLink,
  };
}

export async function cancelCalendarEvent(eventId: string): Promise<void> {
  if (eventId.startsWith('local_')) return;
  const accessToken = await getAccessToken();
  if (!accessToken) return;
  await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(
      eventId
    )}?sendUpdates=all`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function rescheduleCalendarEvent(
  eventId: string,
  start: Date,
  end: Date,
  timezone?: string
): Promise<void> {
  if (eventId.startsWith('local_')) return;
  const accessToken = await getAccessToken();
  if (!accessToken) return;
  const tz = timezone ?? (await getBusinessConfig('timezone')) ?? 'Africa/Gaborone';
  await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(
      eventId
    )}?sendUpdates=all`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        start: { dateTime: start.toISOString(), timeZone: tz },
        end: { dateTime: end.toISOString(), timeZone: tz },
      }),
    }
  );
}
