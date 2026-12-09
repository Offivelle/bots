import { ImapFlow } from 'imapflow';
import { createTransport } from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import PostalMime from 'postal-mime';
import type { CallResult, Driver, DriverTool } from './driver.ts';
import { readSecret } from './store.ts';

/**
 * Any mailbox over IMAP (read, search, drafts) and SMTP (send), signed in with an app
 * password. Settings below are from the providers' own help pages (checked 2026-10-06 by the
 * team, see Omar's email guide). Sending always waits for the owner unless they choose otherwise.
 */

interface Server {
  host: string;
  port: number;
  /** TLS from the start (true) or STARTTLS (false). */
  secure: boolean;
}

interface Provider {
  name: string;
  imap: Server;
  smtp: Server;
  /** Where the owner creates an app password. */
  appPassword?: string;
  /** IMAP login is the part before the @ (iCloud), else the full address. */
  localUser?: boolean;
}

const GMAIL: Provider = {
  name: 'Gmail',
  imap: { host: 'imap.gmail.com', port: 993, secure: true },
  smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
  appPassword: 'https://myaccount.google.com/apppasswords',
};
const ICLOUD: Provider = {
  name: 'iCloud Mail',
  imap: { host: 'imap.mail.me.com', port: 993, secure: true },
  smtp: { host: 'smtp.mail.me.com', port: 587, secure: false },
  appPassword: 'https://account.apple.com',
  localUser: true,
};
const YAHOO: Provider = {
  name: 'Yahoo Mail',
  imap: { host: 'imap.mail.yahoo.com', port: 993, secure: true },
  smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true },
  appPassword: 'https://login.yahoo.com/account/security',
};
const FASTMAIL: Provider = {
  name: 'Fastmail',
  imap: { host: 'imap.fastmail.com', port: 993, secure: true },
  smtp: { host: 'smtp.fastmail.com', port: 465, secure: true },
  appPassword: 'https://app.fastmail.com/settings/security/apppasswords',
};
const ZOHO: Provider = {
  name: 'Zoho Mail',
  imap: { host: 'imap.zoho.com', port: 993, secure: true },
  smtp: { host: 'smtp.zoho.com', port: 465, secure: true },
};

export const EMAIL_PROVIDERS: Record<string, Provider> = {
  'gmail.com': GMAIL,
  'googlemail.com': GMAIL,
  'icloud.com': ICLOUD,
  'me.com': ICLOUD,
  'mac.com': ICLOUD,
  'yahoo.com': YAHOO,
  'ymail.com': YAHOO,
  'fastmail.com': FASTMAIL,
  'fastmail.fm': FASTMAIL,
  'zoho.com': ZOHO,
  'zohomail.com': ZOHO,
};

/** Microsoft ended passwords (and app passwords) for Outlook.com mail on 16 Sep 2024. */
const MICROSOFT = /^(outlook|hotmail|live|msn)\.[a-z.]+$/;

export interface EmailSecret {
  address: string;
  password: string;
  imapHost?: string;
  imapPort?: number;
  smtpHost?: string;
  smtpPort?: number;
  username?: string;
}

export function emailSettings(s: EmailSecret): {
  provider?: string;
  imap: Server;
  smtp: Server;
  user: string;
  imapUser: string;
} {
  const domain = s.address.split('@')[1]?.toLowerCase() ?? '';
  if (MICROSOFT.test(domain) && !s.imapHost) {
    throw new Error(
      'Outlook.com and Hotmail no longer allow app passwords (Microsoft ended them in 2024). Connect Outlook through Zapier or Composio instead.',
    );
  }
  const known = EMAIL_PROVIDERS[domain];
  const imap: Server = s.imapHost
    ? { host: s.imapHost, port: s.imapPort ?? 993, secure: (s.imapPort ?? 993) === 993 }
    : (known?.imap ?? { host: `imap.${domain}`, port: 993, secure: true });
  const smtp: Server = s.smtpHost
    ? { host: s.smtpHost, port: s.smtpPort ?? 465, secure: (s.smtpPort ?? 465) === 465 }
    : (known?.smtp ?? { host: `smtp.${domain}`, port: 465, secure: true });
  const user = s.username ?? s.address;
  const imapUser = s.username ?? (known?.localUser ? (s.address.split('@')[0] as string) : s.address);
  return { ...(known ? { provider: known.name } : {}), imap, smtp, user, imapUser };
}

/** Plain text from an HTML email (hidden parts included: the agent sees everything the fence checks). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--([\s\S]*?)-->/g, ' [comment: $1] ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const str = (description: string, extra: object = {}) => ({ type: 'string', description, ...extra });

const TOOLS: DriverTool[] = [
  {
    name: 'list_folders',
    title: 'List folders',
    description: 'The folders (mailboxes) in this account.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
  },
  {
    name: 'search',
    title: 'Search mail',
    description:
      'Find emails (newest first): who they are from, subject, date and uid. Read one with read_email. Searches INBOX unless you name a folder.',
    inputSchema: {
      type: 'object',
      properties: {
        text: str('Words anywhere in the email'),
        from: str('Sender name or address'),
        subject: str('Words in the subject'),
        folder: str('Folder, e.g. INBOX (default) or a name from list_folders'),
        unread_only: { type: 'boolean', description: 'Only unread emails' },
        since: str('Only emails since this date (YYYY-MM-DD)'),
        limit: { type: 'number', description: 'How many (default 20, at most 50)' },
      },
    },
    readOnly: true,
  },
  {
    name: 'read_email',
    title: 'Read an email',
    description: 'Read one email in full (headers, text, attachment names). It is not marked as read.',
    inputSchema: {
      type: 'object',
      properties: {
        uid: { type: 'number', description: 'From search' },
        folder: str('Folder (default INBOX)'),
      },
      required: ['uid'],
    },
    readOnly: true,
  },
  {
    name: 'draft',
    title: 'Save a draft',
    description:
      'Save an email in the Drafts folder for the owner to review and send themselves. Nothing is sent to anyone.',
    inputSchema: {
      type: 'object',
      properties: {
        to: str('Recipients, comma-separated'),
        subject: str('Subject'),
        body: str('Plain-text body'),
        cc: str('Cc, comma-separated'),
        reply_to_uid: { type: 'number', description: 'Uid of the email this replies to (INBOX)' },
      },
      required: ['to', 'subject', 'body'],
    },
    readOnly: false,
    contained: true,
  },
  {
    name: 'send',
    title: 'Send an email',
    description: 'Send an email from this account.',
    inputSchema: {
      type: 'object',
      properties: {
        to: str('Recipients, comma-separated'),
        subject: str('Subject'),
        body: str('Plain-text body'),
        cc: str('Cc, comma-separated'),
        reply_to_uid: { type: 'number', description: 'Uid of the email this replies to (INBOX)' },
      },
      required: ['to', 'subject', 'body'],
    },
    readOnly: false,
  },
  {
    name: 'move',
    title: 'Move an email',
    description: 'Move an email to another folder (e.g. Archive).',
    inputSchema: {
      type: 'object',
      properties: {
        uid: { type: 'number', description: 'From search' },
        from_folder: str('Where it is now (default INBOX)'),
        to_folder: str('Destination folder from list_folders'),
      },
      required: ['uid', 'to_folder'],
    },
    readOnly: false,
  },
];

const num = (v: unknown) =>
  typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export class EmailDriver implements Driver {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly id: string) {}

  private get secret(): EmailSecret {
    const s = readSecret<EmailSecret>(this.id);
    if (!s?.address || !s.password)
      throw new Error('This email account has no login saved — connect it again');
    return s;
  }

  /** One IMAP session per call (simple and robust; providers allow several clients). */
  private async imap<T>(fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    const s = this.secret;
    const cfg = emailSettings(s);
    const client = new ImapFlow({
      host: cfg.imap.host,
      port: cfg.imap.port,
      secure: cfg.imap.secure,
      auth: { user: cfg.imapUser, pass: s.password },
      logger: false,
    });
    await client.connect();
    try {
      return await fn(client);
    } finally {
      await client.logout().catch(() => undefined);
    }
  }

  private async specialFolder(client: ImapFlow, use: '\\Drafts' | '\\Sent'): Promise<string> {
    const folders = await client.list();
    return (
      folders.find((f) => f.specialUse === use)?.path ??
      folders.find((f) => /^(drafts?|entw[üu]rfe)$/i.test(f.name) && use === '\\Drafts')?.path ??
      (use === '\\Drafts' ? 'Drafts' : 'Sent')
    );
  }

  async start(): Promise<{ tools: DriverTool[]; account?: string }> {
    const s = this.secret;
    const cfg = emailSettings(s);
    try {
      await this.imap((c) => c.list());
    } catch (err) {
      const why = (err as { authenticationFailed?: boolean }).authenticationFailed
        ? 'the address or app password was not accepted'
        : (err as Error).message;
      throw new Error(`Couldn't open the mailbox at ${cfg.imap.host}: ${why}`);
    }
    return { tools: TOOLS, account: s.address };
  }

  private async compose(args: Record<string, unknown>, client?: ImapFlow) {
    const s = this.secret;
    const to = text(args.to);
    if (!to) throw new Error('give at least one recipient');
    let inReplyTo: string | undefined;
    let references: string | undefined;
    const uid = num(args.reply_to_uid);
    if (!Number.isNaN(uid) && client) {
      const lock = await client.getMailboxLock('INBOX');
      try {
        const m = await client.fetchOne(String(uid), { envelope: true }, { uid: true });
        const id = m ? m.envelope?.messageId : undefined;
        if (id) {
          inReplyTo = id;
          references = id;
        }
      } finally {
        lock.release();
      }
    }
    return {
      from: s.address,
      to,
      ...(text(args.cc) ? { cc: text(args.cc) } : {}),
      subject: text(args.subject),
      text: typeof args.body === 'string' ? args.body : '',
      ...(inReplyTo ? { inReplyTo, references } : {}),
    };
  }

  private async run(tool: string, args: Record<string, unknown>): Promise<CallResult> {
    switch (tool) {
      case 'list_folders':
        return this.imap(async (c) => ({
          text: (await c.list())
            .map((f) => `- ${f.path}${f.specialUse ? ` (${f.specialUse.slice(1)})` : ''}`)
            .join('\n'),
        }));
      case 'search':
        return this.imap(async (c) => {
          const folder = text(args.folder) || 'INBOX';
          const lock = await c.getMailboxLock(folder);
          try {
            const query: Record<string, unknown> = {};
            if (text(args.text)) query.text = text(args.text);
            if (text(args.from)) query.from = text(args.from);
            if (text(args.subject)) query.subject = text(args.subject);
            if (args.unread_only === true) query.seen = false;
            if (/^\d{4}-\d{2}-\d{2}$/.test(text(args.since))) query.since = new Date(text(args.since));
            if (Object.keys(query).length === 0) query.all = true;
            const uids = ((await c.search(query, { uid: true })) || []) as number[];
            const limit = Math.min(50, Math.max(1, num(args.limit) || 20));
            const pick = uids.slice(-limit).reverse();
            if (pick.length === 0) return { text: `No emails match in ${folder}.` };
            const rows: string[] = [];
            for await (const m of c.fetch(pick.join(','), { envelope: true, flags: true }, { uid: true })) {
              const e = m.envelope;
              const from = e?.from?.[0];
              rows.push(
                `- uid ${m.uid} · ${e?.date ? new Date(e.date).toISOString().slice(0, 16).replace('T', ' ') : ''} · ${
                  from?.name ? `${from.name} <${from.address}>` : (from?.address ?? '')
                } · ${e?.subject ?? '(no subject)'}${m.flags?.has('\\Seen') ? '' : ' · unread'}`,
              );
            }
            rows.sort((a, b) => num(b.split(' ')[2]) - num(a.split(' ')[2]));
            return {
              text: `${uids.length} match${uids.length === 1 ? '' : 'es'} in ${folder} (newest ${rows.length}):\n${rows.join('\n')}`,
            };
          } finally {
            lock.release();
          }
        });
      case 'read_email':
        return this.imap(async (c) => {
          const folder = text(args.folder) || 'INBOX';
          const uid = num(args.uid);
          if (Number.isNaN(uid)) throw new Error('give the uid from search');
          const lock = await c.getMailboxLock(folder);
          try {
            const m = (await c.fetchOne(String(uid), { source: true }, { uid: true })) || undefined;
            if (!m?.source) return { text: `No email with uid ${uid} in ${folder}.`, isError: true };
            const mail = await PostalMime.parse(m.source);
            const addr = (a?: { name?: string; address?: string }) =>
              a ? (a.name ? `${a.name} <${a.address}>` : (a.address ?? '')) : '';
            const body = mail.text?.trim() || (mail.html ? htmlToText(mail.html) : '');
            const files = (mail.attachments ?? []).map((a) => `${a.filename ?? 'unnamed'} (${a.mimeType})`);
            return {
              text: [
                `From: ${addr(mail.from)}`,
                `To: ${(mail.to ?? []).map(addr).join(', ')}`,
                ...(mail.cc?.length ? [`Cc: ${mail.cc.map(addr).join(', ')}`] : []),
                `Date: ${mail.date ?? ''}`,
                `Subject: ${mail.subject ?? ''}`,
                ...(files.length ? [`Attachments: ${files.join(', ')}`] : []),
                '',
                body.length > 30_000 ? `${body.slice(0, 30_000)}\n…(cut)` : body,
              ].join('\n'),
            };
          } finally {
            lock.release();
          }
        });
      case 'draft':
        return this.imap(async (c) => {
          const mail = await this.compose(args, c);
          const raw = await new MailComposer(mail).compile().build();
          const folder = await this.specialFolder(c, '\\Drafts');
          await c.append(folder, raw, ['\\Draft', '\\Seen']);
          return { text: `Saved a draft to ${mail.to} in ${folder}: “${mail.subject}”. Nothing was sent.` };
        });
      case 'send': {
        const s = this.secret;
        const cfg = emailSettings(s);
        const mail = await this.imap((c) => this.compose(args, c)).catch(() => this.compose(args));
        const transport = createTransport({
          host: cfg.smtp.host,
          port: cfg.smtp.port,
          secure: cfg.smtp.secure,
          auth: { user: cfg.user, pass: s.password },
        });
        const info = await transport.sendMail(mail);
        transport.close();
        return { text: `Sent to ${mail.to}: “${mail.subject}” (${info.messageId ?? 'sent'}).` };
      }
      case 'move':
        return this.imap(async (c) => {
          const from = text(args.from_folder) || 'INBOX';
          const to = text(args.to_folder);
          const uid = num(args.uid);
          if (!to || Number.isNaN(uid)) throw new Error('give the uid and the destination folder');
          const lock = await c.getMailboxLock(from);
          try {
            const res = await c.messageMove(String(uid), to, { uid: true });
            return res
              ? { text: `Moved uid ${uid} from ${from} to ${to}.` }
              : { text: `Couldn't move uid ${uid}.`, isError: true };
          } finally {
            lock.release();
          }
        });
    }
    return { text: `No tool ${tool}.`, isError: true };
  }

  call(tool: string, args: Record<string, unknown>): Promise<CallResult> {
    const go = () =>
      this.run(tool, args).catch((err: Error) => ({
        text: err.message || 'the mail server said no',
        isError: true,
      }));
    const next = this.queue.then(go, go);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async close(): Promise<void> {}
}
