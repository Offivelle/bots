import { randomUUID } from 'node:crypto';
import { here } from '@offivelle/runtime';
import { createDAVClient, type DAVCalendar } from 'tsdav';
import type { CallResult, Driver, DriverTool } from './driver.ts';
import { readSecret } from './store.ts';

/**
 * A calendar over CalDAV, signed in with an app password: iCloud (caldav.icloud.com),
 * Fastmail (caldav.fastmail.com), Nextcloud and other CalDAV servers. Google Calendar needs
 * Google sign-in instead (not an app password), and Outlook has no CalDAV (see Lena's guide).
 * Reading runs; new events and deletions wait for the owner.
 */

export const CALDAV_SERVERS: Record<string, { name: string; url: string; help?: string }> = {
  icloud: {
    name: 'iCloud Calendar',
    url: 'https://caldav.icloud.com',
    help: 'https://support.apple.com/en-us/102654',
  },
  fastmail: {
    name: 'Fastmail Calendar',
    url: 'https://caldav.fastmail.com/',
    help: 'https://www.fastmail.help/hc/en-us/articles/360058752854-App-passwords',
  },
};

export interface CalendarSecret {
  url: string;
  username: string;
  password: string;
}

interface Event {
  uid: string;
  title: string;
  start?: Date;
  end?: Date;
  allDay: boolean;
  location?: string;
  notes?: string;
  attendees: string[];
  url: string;
  etag?: string;
  calendar: string;
}

/** Unfold iCalendar lines (RFC 5545 §3.1) and read the first VEVENT's main fields. */
export function parseEvent(ics: string): Omit<Event, 'url' | 'etag' | 'calendar'> | null {
  const lines = ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const start = lines.indexOf('BEGIN:VEVENT');
  if (start === -1) return null;
  const end = lines.indexOf('END:VEVENT', start);
  const props = new Map<string, { params: string; value: string }[]>();
  for (const line of lines.slice(start + 1, end === -1 ? undefined : end)) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const [name = '', ...params] = line.slice(0, colon).split(';');
    const list = props.get(name.toUpperCase()) ?? [];
    list.push({ params: params.join(';'), value: line.slice(colon + 1) });
    props.set(name.toUpperCase(), list);
  }
  const unesc = (v?: string) => v?.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
  const when = (p?: { params: string; value: string }): { date?: Date; allDay: boolean } => {
    if (!p) return { allDay: false };
    const v = p.value;
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v);
    if (!m) return { allDay: false };
    const [, y, mo, d, h, mi, s, z] = m;
    if (!h) return { date: new Date(Number(y), Number(mo) - 1, Number(d)), allDay: true };
    // Floating or TZID times are read as this Mac's local time (good enough for a summary).
    const date = z
      ? new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)))
      : new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
    return { date, allDay: false };
  };
  const s = when(props.get('DTSTART')?.[0]);
  const e = when(props.get('DTEND')?.[0]);
  return {
    uid: props.get('UID')?.[0]?.value ?? '',
    title: unesc(props.get('SUMMARY')?.[0]?.value) ?? '(no title)',
    ...(s.date ? { start: s.date } : {}),
    ...(e.date ? { end: e.date } : {}),
    allDay: s.allDay,
    ...(props.get('LOCATION') ? { location: unesc(props.get('LOCATION')?.[0]?.value) } : {}),
    ...(props.get('DESCRIPTION') ? { notes: unesc(props.get('DESCRIPTION')?.[0]?.value) } : {}),
    attendees: (props.get('ATTENDEE') ?? []).map((a) => a.value.replace(/^mailto:/i, '')),
  };
}

const icsEscape = (v: string) =>
  v
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/([,;])/g, '\\$1');
const icsTime = (d: Date) => `${d.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;

export function buildEvent(e: {
  uid: string;
  title: string;
  start: Date;
  end: Date;
  location?: string;
  notes?: string;
  attendees?: string[];
}): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Offivelle//Connectors//EN',
    'BEGIN:VEVENT',
    `UID:${e.uid}`,
    `DTSTAMP:${icsTime(new Date())}`,
    `DTSTART:${icsTime(e.start)}`,
    `DTEND:${icsTime(e.end)}`,
    `SUMMARY:${icsEscape(e.title)}`,
    ...(e.location ? [`LOCATION:${icsEscape(e.location)}`] : []),
    ...(e.notes ? [`DESCRIPTION:${icsEscape(e.notes)}`] : []),
    ...(e.attendees ?? []).map((a) => `ATTENDEE;RSVP=TRUE:mailto:${a}`),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

const str = (description: string) => ({ type: 'string', description });

const TOOLS: DriverTool[] = [
  {
    name: 'list_calendars',
    title: 'List calendars',
    description: 'The calendars in this account.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
  },
  {
    name: 'events',
    title: 'See events',
    description: here(
      'Events between two dates (default: today and the next 7 days), in this Mac’s time zone.',
    ),
    inputSchema: {
      type: 'object',
      properties: {
        from: str('Start date, YYYY-MM-DD (default today)'),
        to: str('End date, YYYY-MM-DD (default 7 days after start)'),
        calendar: str('Calendar name (default: all)'),
      },
    },
    readOnly: true,
  },
  {
    name: 'create_event',
    title: 'Add an event',
    description: 'Add an event. With invitees, the calendar server emails them an invitation.',
    inputSchema: {
      type: 'object',
      properties: {
        title: str('What it is'),
        start: str(here('Start, YYYY-MM-DDTHH:MM in this Mac’s local time')),
        end: str('End, YYYY-MM-DDTHH:MM (default one hour after start)'),
        calendar: str('Calendar name (default: the first one)'),
        location: str('Where'),
        notes: str('Notes'),
        invite: str('Email addresses to invite, comma-separated'),
      },
      required: ['title', 'start'],
    },
    readOnly: false,
  },
  {
    name: 'delete_event',
    title: 'Delete an event',
    description: 'Delete an event (uid from `events`).',
    inputSchema: { type: 'object', properties: { uid: str('Event uid') }, required: ['uid'] },
    readOnly: false,
    destructive: true,
  },
];

const day = (s: unknown, fallback: Date) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00`) : fallback;
const fmt = (d?: Date, allDay = false) =>
  d
    ? allDay
      ? d.toLocaleDateString('sv')
      : `${d.toLocaleDateString('sv')} ${d.toLocaleTimeString('sv', { hour: '2-digit', minute: '2-digit' })}`
    : '?';

type Client = Awaited<ReturnType<typeof createDAVClient>>;

export class CalendarDriver implements Driver {
  private client?: Client;
  private calendars: DAVCalendar[] = [];

  constructor(private readonly id: string) {}

  private name(c: DAVCalendar): string {
    return typeof c.displayName === 'string' && c.displayName
      ? c.displayName
      : (c.url.split('/').filter(Boolean).at(-1) ?? 'Calendar');
  }

  async start(): Promise<{ tools: DriverTool[]; account?: string }> {
    const s = readSecret<CalendarSecret>(this.id);
    if (!s?.url || !s.username || !s.password)
      throw new Error('This calendar has no login saved — connect it again');
    try {
      this.client = await createDAVClient({
        serverUrl: s.url,
        credentials: { username: s.username, password: s.password },
        authMethod: 'Basic',
        defaultAccountType: 'caldav',
      });
      this.calendars = (await this.client.fetchCalendars()).filter(
        (c) => !c.components || c.components.includes('VEVENT'),
      );
    } catch (err) {
      const msg = (err as Error).message ?? '';
      throw new Error(
        /401|unauthor/i.test(msg)
          ? 'the calendar server did not accept the username or app password'
          : `couldn't reach the calendar: ${msg.slice(0, 200)}`,
      );
    }
    return { tools: TOOLS, account: s.username };
  }

  private pick(name: unknown): DAVCalendar[] {
    if (typeof name !== 'string' || !name.trim()) return this.calendars;
    const n = name.trim().toLowerCase();
    const hit = this.calendars.filter((c) => this.name(c).toLowerCase() === n);
    if (hit.length === 0) throw new Error(`no calendar "${name}" — use list_calendars`);
    return hit;
  }

  private async events(from: Date, to: Date, calendars: DAVCalendar[]): Promise<Event[]> {
    const client = this.client as Client;
    const out: Event[] = [];
    for (const cal of calendars) {
      const objects = await client.fetchCalendarObjects({
        calendar: cal,
        timeRange: { start: from.toISOString(), end: to.toISOString() },
      });
      for (const o of objects) {
        const e = typeof o.data === 'string' ? parseEvent(o.data) : null;
        if (e) out.push({ ...e, url: o.url, ...(o.etag ? { etag: o.etag } : {}), calendar: this.name(cal) });
      }
    }
    return out.sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));
  }

  private async run(tool: string, args: Record<string, unknown>): Promise<CallResult> {
    if (!this.client) await this.start();
    switch (tool) {
      case 'list_calendars':
        return { text: this.calendars.map((c) => `- ${this.name(c)}`).join('\n') || 'No calendars.' };
      case 'events': {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const from = day(args.from, today);
        const to = day(args.to, new Date(from.getTime() + 7 * 86_400_000));
        if (to.getTime() <= from.getTime()) to.setTime(from.getTime() + 86_400_000);
        const list = await this.events(from, to, this.pick(args.calendar));
        if (list.length === 0) return { text: `Nothing between ${fmt(from, true)} and ${fmt(to, true)}.` };
        return {
          text: list
            .map(
              (e) =>
                `- ${fmt(e.start, e.allDay)}${e.end && !e.allDay ? `–${e.end.toLocaleTimeString('sv', { hour: '2-digit', minute: '2-digit' })}` : ''} · ${e.title}${e.location ? ` · ${e.location}` : ''} · ${e.calendar} · uid ${e.uid}${
                  e.attendees.length ? `\n  with ${e.attendees.join(', ')}` : ''
                }${e.notes ? `\n  ${e.notes.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`,
            )
            .join('\n'),
        };
      }
      case 'create_event': {
        const title = typeof args.title === 'string' ? args.title.trim() : '';
        const start = new Date(String(args.start ?? ''));
        if (!title || Number.isNaN(start.getTime()))
          throw new Error('give a title and a start (YYYY-MM-DDTHH:MM)');
        const endIn = new Date(String(args.end ?? ''));
        const end =
          Number.isNaN(endIn.getTime()) || endIn <= start ? new Date(start.getTime() + 3_600_000) : endIn;
        const [cal] = this.pick(args.calendar);
        if (!cal) throw new Error('there is no calendar to add it to');
        const uid = `${randomUUID()}@offivelle`;
        const attendees =
          typeof args.invite === 'string'
            ? args.invite
                .split(',')
                .map((a) => a.trim())
                .filter((a) => /^[^@\s]+@[^@\s]+$/.test(a))
            : [];
        const res = await (this.client as Client).createCalendarObject({
          calendar: cal,
          filename: `${uid.replace(/[^\w-]/g, '')}.ics`,
          iCalString: buildEvent({
            uid,
            title,
            start,
            end,
            ...(typeof args.location === 'string' ? { location: args.location } : {}),
            ...(typeof args.notes === 'string' ? { notes: args.notes } : {}),
            attendees,
          }),
        });
        if (!res.ok) return { text: `The calendar said ${res.status}`, isError: true };
        return { text: `Added “${title}” on ${fmt(start)} to ${this.name(cal)} (uid ${uid}).` };
      }
      case 'delete_event': {
        const uid = typeof args.uid === 'string' ? args.uid.trim() : '';
        if (!uid) throw new Error('give the event uid');
        const now = new Date();
        const list = await this.events(
          new Date(now.getTime() - 365 * 86_400_000),
          new Date(now.getTime() + 730 * 86_400_000),
          this.calendars,
        );
        const hit = list.find((e) => e.uid === uid);
        if (!hit)
          return { text: `No event with uid ${uid} in the last year or next two years.`, isError: true };
        const res = await (this.client as Client).deleteCalendarObject({
          calendarObject: { url: hit.url, ...(hit.etag ? { etag: hit.etag } : {}) },
        });
        if (!res.ok) return { text: `The calendar said ${res.status}`, isError: true };
        return { text: `Deleted “${hit.title}” (${fmt(hit.start, hit.allDay)}).` };
      }
    }
    return { text: `No tool ${tool}.`, isError: true };
  }

  call(tool: string, args: Record<string, unknown>): Promise<CallResult> {
    return this.run(tool, args).catch((err: Error) => ({
      text: err.message || 'the calendar said no',
      isError: true,
    }));
  }

  async close(): Promise<void> {
    this.client = undefined;
  }
}
