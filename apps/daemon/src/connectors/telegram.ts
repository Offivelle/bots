import { randomBytes } from 'node:crypto';
import {
  type Activity,
  type AgentEvent,
  type Approval,
  type Connection,
  checkCode,
  describeTrigger,
  OWNER,
  PHONE_APPROVAL_HOURS,
  type Task,
  WorldChange,
} from '@offivelle/protocol';
import { here } from '@offivelle/runtime';
import type { EventLog } from '../event-log.ts';
import type { Hub } from '../hub.ts';
import { note } from '../notes.ts';
import { canHearNow, hear, voiceHelper } from '../readable.ts';
import { readSecret, removeSecret, writeSecret } from './store.ts';
import { pieces, tgHtml } from './telegram-format.ts';
import { publishConnection, unpublishConnection } from './world.ts';

/**
 * The owner's phone, through a Telegram bot they create themselves (@BotFather). Offivelle Bots
 * only ever calls out to Telegram (long polling), so nothing on this Mac is opened to the
 * internet. Approvals arrive with Approve / Decline buttons, agents' questions can be answered
 * by replying, and the owner can check status, pause, or stop everything from anywhere.
 *
 * Only the one private chat that paired with a one-time code is ever listened to.
 */

const api = () => process.env.OFFIVELLE_TELEGRAM_API ?? 'https://api.telegram.org';
const pollSeconds = () => Number(process.env.OFFIVELLE_TELEGRAM_POLL_S ?? 50);
const PAIR_MINUTES = 15;
const MAX_TEXT = 3800;
export const TELEGRAM_ID = 'telegram';

/**
 * How much Telegram shows (Telegram's servers can read bot chats: they are not end-to-end
 * encrypted). "full" (the default, as before): everything, like the app. "titles": short lines,
 * no commands, emails or notes. "waiting": only that something is waiting — no work details at all.
 */
export type TelegramShows = 'full' | 'titles' | 'waiting';

interface Secret {
  token: string;
  bot: string;
  chatId?: number;
  userId?: number;
  ownerName?: string;
  pairCode?: string;
  pairUntil?: number;
  offset?: number;
  /** Only titles on the phone, no commands, emails or notes (before `shows`; true = "titles"). */
  short?: boolean;
  /** How much Telegram shows (see TelegramShows). */
  shows?: TelegramShows;
  /** Approval id → the Telegram message showing it (to update it once decided). */
  messages?: Record<string, number>;
  createdAt?: number;
}

interface TgUser {
  id: number;
  first_name?: string;
  username?: string;
}
interface TgFile {
  file_id: string;
  file_size?: number;
  file_name?: string;
  mime_type?: string;
}
interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: TgUser;
  text?: string;
  /** The words sent with a photo, file, voice message or video. */
  caption?: string;
  /** One photo in several sizes, smallest first. */
  photo?: Array<TgFile & { width: number; height: number }>;
  document?: TgFile;
  voice?: TgFile;
  audio?: TgFile;
  video?: TgFile;
  video_note?: TgFile;
  reply_to_message?: { message_id: number };
}

/** A file from the phone, ready for an agent (base64, like the chat's attachments). */
export interface PhoneFile {
  name: string;
  mime: string;
  data: string;
}

/** Telegram lets bots download files up to 20 MB; agents take up to 10 MB each. */
const MAX_PHONE_FILE = 10 * 1024 * 1024;
interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: { id: string; from: TgUser; data?: string; message?: TgMessage };
}

class TelegramError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

/**
 * A message that could not be sent is noted (for a problem report) instead of vanishing. Only
 * Telegram's own answer is kept: anything else could carry the address, which holds the bot's key.
 */
function unsent(err: unknown): undefined {
  note('Telegram', err instanceof TelegramError ? err : new Error('could not reach Telegram'));
  return undefined;
}

/** What the phone can do in the world (the same things as the buttons on screen). */
export interface PhoneActions {
  /** A button on a card this chat was sent (one request, as it was shown, at one time). */
  decideCard(card: string, decision: 'approve' | 'deny' | 'always'): unknown;
  /** A new one-time card for a request: its buttons answer with it. */
  card(a: Approval): string;
  setKillswitch(engaged: boolean, via?: string): unknown;
  setPaused(paused: boolean, via?: string): unknown;
  send(agentId: string, text: string, files?: PhoneFile[]): unknown;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  zip: 'application/zip',
};
const mimeFor = (ext: string) => MIME[ext] ?? 'application/octet-stream';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The arguments of a connector action, readable on a phone. */
function argsText(args: Record<string, unknown>): string {
  return Object.entries(args)
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join('\n');
}

export class Telegram {
  private secret?: Secret;
  private abort?: AbortController;
  private polling = false;
  /** Telegram message → the agent it came from (so a reply goes back to them). */
  private readonly replyTo = new Map<number, string>();
  /** Agents the owner messaged from the phone: the conversation shows live, like the app's chat. */
  private readonly live = new Map<string, Live>();
  private lastAgent?: string;
  private outbox: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly log: EventLog,
    private readonly hub: Hub,
    private readonly actions: PhoneActions,
  ) {
    this.secret = readSecret<Secret>(TELEGRAM_ID);
    hub.subscribe((ev) => this.on(ev));
    if (this.secret?.token) this.startPolling();
  }

  private get state() {
    return this.log.state;
  }

  private nameOf(id: string): string {
    return id === OWNER ? 'You' : (this.state.agents[id]?.name ?? id);
  }

  // ── Linking ───────────────────────────────────────────────────────────────

  /** Check the bot token with Telegram, keep it, and hand back the one-time pairing link. */
  async connect(token: string): Promise<{ bot: string; link: string }> {
    this.stopPolling();
    const me = await this.call<TgUser & { is_bot: boolean }>('getMe', {}, token).catch((err) => {
      throw new Error(
        err instanceof TelegramError && err.code === 401
          ? 'Telegram did not accept that bot token'
          : `Couldn't reach Telegram: ${(err as Error).message}`,
      );
    });
    if (!me.username) throw new Error('That bot has no username');
    this.secret = { token, bot: me.username, createdAt: Date.now() };
    const link = this.newPairing();
    await this.call('deleteWebhook', {}).catch(() => undefined);
    await this.call('setMyCommands', {
      commands: [
        { command: 'status', description: 'What everyone is doing' },
        { command: 'approvals', description: 'Everything waiting for you' },
        { command: 'agents', description: 'Who works here' },
        { command: 'to', description: 'Message an agent: /to Name your message' },
        { command: 'pause', description: 'Pause background work' },
        { command: 'resume', description: 'Resume work (and release the kill switch)' },
        { command: 'stop', description: 'Kill switch: stop everything now' },
        { command: 'help', description: 'How this works' },
      ],
    }).catch(() => undefined);
    this.startPolling();
    return { bot: me.username, link };
  }

  /** A fresh one-time link (valid 15 minutes) that pairs the owner's chat with this bot. */
  newPairing(): string {
    if (!this.secret) throw new Error('Connect a bot first');
    const code = randomBytes(9).toString('base64url');
    this.secret = { ...this.secret, pairCode: code, pairUntil: Date.now() + PAIR_MINUTES * 60_000 };
    this.save();
    this.publish();
    return `https://t.me/${this.secret.bot}?start=${code}`;
  }

  info(): {
    connected: boolean;
    bot?: string;
    paired: boolean;
    owner?: string;
    short: boolean;
    shows: TelegramShows;
  } {
    const s = this.secret;
    return {
      connected: !!s?.token,
      ...(s?.bot ? { bot: s.bot } : {}),
      paired: !!s?.chatId,
      ...(s?.ownerName ? { owner: s.ownerName } : {}),
      short: this.shows !== 'full',
      shows: this.shows,
    };
  }

  /** How much Telegram shows; "full" unless the owner chose less. */
  private get shows(): TelegramShows {
    const s = this.secret;
    return s?.shows ?? (s?.short ? 'titles' : 'full');
  }

  setShows(shows: TelegramShows): void {
    if (!this.secret) return;
    const { short: _short, ...rest } = this.secret;
    this.secret = { ...rest, shows };
    this.save();
  }

  setShort(short: boolean): void {
    this.setShows(short ? 'titles' : 'full');
  }

  /**
   * Lets go of the linked chat (a lost phone): nothing more is sent there and its buttons stop
   * working. The bot stays; a new pairing link links a chat again.
   */
  async unlink(): Promise<void> {
    if (!this.secret?.chatId) return;
    await this.say('🔌 This chat was unlinked from Offivelle Bots. Nothing more comes here.');
    for (const id of [...this.live.keys()]) this.endLive(id, true);
    const { chatId: _chat, userId: _user, ownerName: _name, messages: _messages, ...rest } = this.secret;
    this.secret = rest;
    this.save();
    this.publish();
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'message',
        agentId: 'system',
        text: 'Telegram chat unlinked — link it again from Apps & connectors → Telegram',
      }),
    );
  }

  disconnect(): void {
    this.stopPolling();
    for (const id of [...this.live.keys()]) this.endLive(id, true);
    this.secret = undefined;
    removeSecret(TELEGRAM_ID);
    if (this.state.connections[TELEGRAM_ID])
      unpublishConnection(this.log, this.hub, TELEGRAM_ID, 'Telegram disconnected');
  }

  close(): void {
    this.stopPolling();
    for (const id of [...this.live.keys()]) this.endLive(id, true);
  }

  private save() {
    if (this.secret) writeSecret(TELEGRAM_ID, this.secret);
  }

  private publish(error?: string) {
    const s = this.secret;
    if (!s) return;
    const now = Date.now();
    const prev = this.state.connections[TELEGRAM_ID];
    const connection: Connection = {
      id: TELEGRAM_ID,
      catalogId: TELEGRAM_ID,
      name: 'Telegram',
      kind: 'telegram',
      status: error ? 'error' : s.chatId ? 'connected' : 'needs-login',
      ...(error ? { error } : {}),
      account: `@${s.bot}${s.ownerName ? ` → ${s.ownerName}` : ''}`,
      tools: [],
      createdAt: prev?.createdAt ?? s.createdAt ?? now,
      updatedAt: now,
    };
    if (
      prev &&
      prev.status === connection.status &&
      prev.account === connection.account &&
      prev.error === connection.error
    )
      return;
    publishConnection(this.log, this.hub, connection);
  }

  // ── Talking to Telegram ───────────────────────────────────────────────────

  private async call<T>(
    method: string,
    body: object,
    token = this.secret?.token,
    timeoutMs = 15_000,
  ): Promise<T> {
    if (!token) throw new TelegramError(0, 'no bot');
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (this.abort && method === 'getUpdates') signals.push(this.abort.signal);
    const res = await fetch(`${api()}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any(signals),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: T;
      description?: string;
      error_code?: number;
      parameters?: { retry_after?: number };
    };
    if (!json.ok) {
      throw new TelegramError(
        json.error_code ?? res.status,
        json.description ?? `HTTP ${res.status}`,
        json.parameters?.retry_after,
      );
    }
    return json.result as T;
  }

  /**
   * One call that never throws: waits and retries once when told to slow down, and sends `plain`
   * instead when Telegram can't read the formatting.
   */
  private async attempt<T>(method: string, body: object, plain?: object): Promise<T | undefined> {
    try {
      return await this.call<T>(method, body);
    } catch (err) {
      if (err instanceof TelegramError && err.code === 429 && err.retryAfter) {
        await sleep(Math.min(err.retryAfter, 60) * 1000);
        return await this.call<T>(method, body).catch(unsent);
      }
      if (plain && err instanceof TelegramError && err.code === 400)
        return await this.call<T>(method, plain).catch(unsent);
      return unsent(err);
    }
  }

  /** One thing at a time, in order: Telegram limits bursts, and a reply must follow its status line. */
  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.outbox.then(work, work);
    this.outbox = next.catch(() => undefined);
    return next;
  }

  private post<T>(method: string, body: object): Promise<T | undefined> {
    return this.queue(() => this.attempt<T>(method, body));
  }

  private say(text: string, extra: object = {}): Promise<TgMessage | undefined> {
    if (!this.secret?.chatId) return Promise.resolve(undefined);
    return this.post<TgMessage>('sendMessage', {
      chat_id: this.secret.chatId,
      text: cut(text, MAX_TEXT),
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...extra,
    });
  }

  private startPolling() {
    if (this.polling) return;
    this.polling = true;
    this.abort = new AbortController();
    this.publish();
    void this.poll();
  }

  private stopPolling() {
    this.polling = false;
    this.abort?.abort();
  }

  private async poll() {
    let backoff = 1000;
    /** Telegram's "another program is reading this bot" in a row (another company, perhaps). */
    let conflicts = 0;
    while (this.polling && this.secret) {
      try {
        const updates = await this.call<TgUpdate[]>(
          'getUpdates',
          {
            offset: this.secret.offset ?? 0,
            timeout: pollSeconds(),
            allowed_updates: ['message', 'callback_query'],
          },
          this.secret.token,
          (pollSeconds() + 15) * 1000,
        );
        backoff = 1000;
        conflicts = 0;
        for (const u of updates) {
          if (!this.secret) break;
          this.secret.offset = u.update_id + 1;
          try {
            await this.handle(u);
          } catch {
            // one bad update never stops the phone link
          }
        }
        if (updates.length > 0) this.save();
      } catch (err) {
        if (!this.polling) return;
        if (err instanceof TelegramError && err.code === 401) {
          this.publish("Telegram doesn't accept this bot's token any more — connect it again");
          this.polling = false;
          return;
        }
        if (err instanceof TelegramError && err.code === 409) {
          // Two programs can't read one bot: after a few tries, say so instead of fighting forever.
          if (++conflicts >= 3) {
            this.publish(
              'Another program reads this Telegram bot (another company on this computer, perhaps). Each company needs its own bot — make a new one with BotFather and connect it here.',
            );
            this.polling = false;
            return;
          }
          await this.call('deleteWebhook', {}).catch(() => undefined);
        }
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }

  // ── From the phone ────────────────────────────────────────────────────────

  private isOwner(chatId: number | undefined, userId: number | undefined): boolean {
    return !!this.secret?.chatId && chatId === this.secret.chatId && userId === this.secret.userId;
  }

  private async handle(u: TgUpdate) {
    const s = this.secret;
    if (!s) return;
    if (u.callback_query) {
      const q = u.callback_query;
      if (!this.isOwner(q.message?.chat.id, q.from.id)) return;
      const answer = await this.onButton(q.data ?? '', q.message?.message_id);
      await this.post('answerCallbackQuery', { callback_query_id: q.id, text: answer });
      return;
    }
    const m = u.message;
    if (!m?.from) return;
    // Photos, files, voice messages and videos carry their words as a caption.
    const text = (m.text ?? m.caption ?? '').trim();
    const media = m.photo?.at(-1) ?? m.document ?? m.voice ?? m.audio ?? m.video ?? m.video_note;
    if (!text && !media) return;
    if (!s.chatId) {
      // Not paired yet: only a private chat with the current one-time code may pair.
      const code = /^\/start\s+(\S+)$/.exec(text)?.[1];
      if (m.chat.type !== 'private') return;
      if (code && code === s.pairCode && Date.now() < (s.pairUntil ?? 0)) {
        this.secret = {
          ...s,
          chatId: m.chat.id,
          userId: m.from.id,
          ownerName: m.from.first_name ?? m.from.username ?? 'you',
          pairCode: undefined,
          pairUntil: undefined,
        };
        this.save();
        this.publish();
        this.hub.publish(
          this.log.append({
            source: 'daemon',
            kind: 'message',
            agentId: 'system',
            text: `Telegram linked to ${this.secret.ownerName}'s phone`,
          }),
        );
        await this.say(
          `🌍 <b>${esc(this.state.company.name)}</b> is linked to this chat.\n\nApprovals and questions from your agents will come here. ${HELP}`,
        );
      } else if (text.startsWith('/start')) {
        await this.post('sendMessage', {
          chat_id: m.chat.id,
          text: 'To link this bot, open the link shown in Offivelle Bots → Connectors → Telegram (it works once, for 15 minutes).',
        });
      }
      return;
    }
    if (!this.isOwner(m.chat.id, m.from.id)) return;
    if (media) {
      const file = await this.download(m, media);
      if (typeof file === 'string') return void (await this.say(file));
      // A voice note is heard on this Mac: the agent gets the words, like a typed message.
      if (m.voice) {
        const words = await this.hearNote(file, m.message_id);
        if (words === undefined) return;
        const said = [`🎤 ${words}`, text].filter(Boolean).join('\n\n');
        return this.onText(said, m.reply_to_message?.message_id, [], m.message_id);
      }
      return this.onText(text, m.reply_to_message?.message_id, [file], m.message_id);
    }
    await this.onText(text, m.reply_to_message?.message_id, [], m.message_id);
  }

  /** Fetches a photo or file the owner sent, or says (in plain words) why it can't come along. */
  private async download(m: TgMessage, media: TgFile): Promise<PhoneFile | string> {
    if ((media.file_size ?? 0) > MAX_PHONE_FILE)
      return 'That file is larger than 10 MB — send a smaller one.';
    try {
      const info = await this.call<{ file_path?: string; file_size?: number }>('getFile', {
        file_id: media.file_id,
      });
      if (!info.file_path) return "Telegram didn't hand over that file — try sending it again.";
      if ((info.file_size ?? 0) > MAX_PHONE_FILE)
        return 'That file is larger than 10 MB — send a smaller one.';
      const res = await fetch(`${api()}/file/bot${this.secret?.token}/${info.file_path}`, {
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) return `Couldn't download that file from Telegram (${res.status}).`;
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > MAX_PHONE_FILE) return 'That file is larger than 10 MB — send a smaller one.';
      const ext = info.file_path.split('.').pop()?.toLowerCase() ?? '';
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const [name, mime] = m.photo
        ? [`photo-${stamp}.jpg`, 'image/jpeg']
        : m.voice
          ? [`voice-${stamp}.${ext || 'ogg'}`, media.mime_type ?? 'audio/ogg']
          : m.video_note
            ? [`video-${stamp}.${ext || 'mp4'}`, 'video/mp4']
            : [media.file_name ?? `file-${stamp}${ext ? `.${ext}` : ''}`, media.mime_type ?? mimeFor(ext)];
      return { name, mime, data: bytes.toString('base64') };
    } catch (err) {
      return `Couldn't get that file from Telegram: ${esc((err as Error).message)}`;
    }
  }

  /** The words in a voice note (shown back, so a misheard word is caught), or undefined after saying why not. */
  private async hearNote(file: PhoneFile, messageId: number): Promise<string | undefined> {
    if (!voiceHelper()) {
      await this.say("🎤 This computer can't turn voice notes into words yet — please type it instead.");
      return undefined;
    }
    if (!canHearNow())
      await this.say(
        '🎤 Getting ready to understand voice notes — a one-time download of about 600 MB. Your message follows in a few minutes.',
      );
    const chat_id = this.secret?.chatId;
    if (chat_id) void this.post('sendChatAction', { chat_id, action: 'typing' });
    try {
      const words = (
        await hear(Buffer.from(file.data, 'base64'), file.name.split('.').pop() ?? 'ogg')
      ).trim();
      if (!words) {
        await this.say("🎤 I couldn't hear any words in that voice note.");
        return undefined;
      }
      await this.say(`🎤 <i>${esc(words)}</i>`, {
        reply_parameters: { message_id: messageId, allow_sending_without_reply: true },
      });
      return words;
    } catch (err) {
      await this.say(
        `🎤 Couldn't turn that voice note into words (${esc((err as Error).message)}) — please type it instead.`,
      );
      return undefined;
    }
  }

  private async onButton(data: string, messageId?: number): Promise<string> {
    // A card: a random one-time id for one request (never the request's own id).
    const ap = /^ap:([\w-]{16}):([yna])$/.exec(data);
    if (ap) {
      const [, card, choice] = ap;
      try {
        const a = this.actions.decideCard(
          card as string,
          choice === 'y' ? 'approve' : choice === 'a' ? 'always' : 'deny',
        ) as Approval | undefined;
        if (choice !== 'n' && a?.status === 'pending' && a.phone)
          return here('📲 Approved here. Now confirm it on the Mac.');
        return choice === 'n' ? 'Declined' : 'Approved';
      } catch (err) {
        const status = (err as { status?: number }).status;
        // An old or changed card loses its buttons; the request itself keeps waiting.
        if ((status === 410 || status === 409) && messageId !== undefined) void this.dropButtons(messageId);
        if (status === 410) {
          const hours = this.state.company.phoneApprovalHours ?? PHONE_APPROVAL_HOURS;
          return here(
            `⏰ Older than ${hours} hours, so not approved. It still waits for you: send /approvals to see it again, or decide on the Mac.`,
          );
        }
        return cut((err as Error).message, 180);
      }
    }
    // Buttons from before cards existed carried the request's own id: they no longer decide anything.
    if (data.startsWith('ap:')) {
      if (messageId !== undefined) void this.dropButtons(messageId);
      return 'This button is from an older version. Send /approvals to see the request again.';
    }
    if (data === 'ks:on') {
      this.actions.setKillswitch(true, 'from Telegram');
      return 'Everything stopped';
    }
    if (data === 'ks:cancel') return 'Nothing changed';
    return 'Unknown button';
  }

  private findAgent(name: string) {
    const n = name.toLowerCase();
    return Object.values(this.state.agents).find(
      (a) => a.kind === 'managed' && (a.id === n || a.name.toLowerCase() === n),
    );
  }

  private async onText(text: string, replyTo?: number, files: PhoneFile[] = [], messageId?: number) {
    const [command, ...rest] = text.split(/\s+/);
    switch (command?.toLowerCase().replace(/@\w+$/, '')) {
      case '/start':
      case '/help':
        return void (await this.say(HELP));
      case '/status':
        return void (await this.say(this.statusText()));
      case '/agents':
        return void (await this.say(this.agentsText()));
      case '/approvals': {
        const pending = Object.values(this.state.approvals)
          .filter((a) => a.status === 'pending')
          .sort((a, b) => a.createdAt - b.createdAt);
        if (pending.length === 0) return void (await this.say('Nothing is waiting for you. ✨'));
        for (const a of pending.slice(0, 10)) await this.sendApproval(a);
        return;
      }
      case '/pause':
        this.actions.setPaused(true, 'from Telegram');
        return void (await this.say('⏸ Background work is paused. /resume to continue.'));
      case '/resume':
        if (this.state.killswitch) this.actions.setKillswitch(false, 'from Telegram');
        this.actions.setPaused(false, 'from Telegram');
        return void (await this.say('▶️ Work resumed.'));
      case '/stop':
        return void (await this.say('🛑 Stop <b>everything</b> now? Every running agent is stopped.', {
          reply_markup: {
            inline_keyboard: [
              [
                { text: '🛑 Stop everything', callback_data: 'ks:on' },
                { text: 'Cancel', callback_data: 'ks:cancel' },
              ],
            ],
          },
        }));
      case '/to': {
        const [name, ...words] = rest;
        const agent = name ? this.findAgent(name) : undefined;
        if (!agent) return void (await this.say(`Who? ${this.agentsText()}`));
        return this.forward(agent.id, words.join(' '), files, messageId);
      }
    }
    if (text.startsWith('/') && files.length === 0)
      return void (await this.say(`I don't know ${esc(command ?? '')}. ${HELP}`));
    // A reply goes to whoever wrote that message; otherwise to the last agent you talked to, or the CEO.
    const target =
      (replyTo !== undefined ? this.replyTo.get(replyTo) : undefined) ??
      this.lastAgent ??
      Object.values(this.state.agents).find((a) => a.positionId === 'ceo')?.id;
    if (!target) return void (await this.say('There is no one to send that to yet.'));
    return this.forward(target, text, files, messageId);
  }

  private async forward(agentId: string, text: string, files: PhoneFile[] = [], messageId?: number) {
    if (!text.trim() && files.length === 0) return void (await this.say('Add a message after the name.'));
    const chat_id = this.secret?.chatId;
    // Seen: like the app, the answer shows up live below (who's thinking, what they're doing, replies).
    if (chat_id && messageId !== undefined)
      void this.post('setMessageReaction', {
        chat_id,
        message_id: messageId,
        reaction: [{ type: 'emoji', emoji: '👀' }],
      });
    // Before sending: an agent who is free starts right away, inside `send`.
    const l = this.live.get(agentId) ?? { waiting: 0, started: false, editedAt: 0 };
    l.waiting += 1;
    this.live.set(agentId, l);
    try {
      this.actions.send(agentId, text.trim(), files);
      this.lastAgent = agentId;
    } catch (err) {
      l.waiting -= 1;
      if (l.waiting <= 0 && !l.started) this.endLive(agentId, true);
      return void (await this.say(`Couldn't send it: ${esc((err as Error).message)}`));
    }
    if (!l.started)
      this.status(
        agentId,
        `⏳ <b>${esc(this.nameOf(agentId))}</b> is finishing something else — you're next.`,
      );
    if (files.some((f) => f.mime.startsWith('audio/')))
      await this.say(
        'Agents read text and see pictures, but can’t listen to recordings yet — add a few words if it matters.',
      );
  }

  // ── The live conversation (what the app's chat shows, on the phone) ───────

  /** "Ava is searching…": one line under the conversation, kept up to date (edits are throttled). */
  private status(agentId: string, html: string) {
    const l = this.live.get(agentId);
    if (!l || l.want === html) return;
    l.want = html;
    if (l.timer) return;
    l.timer = setTimeout(
      () => {
        l.timer = undefined;
        void this.queue(() => this.showStatus(l));
      },
      Math.max(0, l.editedAt + EDIT_GAP_MS - Date.now()),
    );
    l.timer.unref?.();
  }

  private async showStatus(l: Live) {
    const chat_id = this.secret?.chatId;
    const text = l.want;
    if (!chat_id || !text || text === l.shown) return;
    l.editedAt = Date.now();
    l.shown = text;
    if (l.statusId === undefined) {
      const m = await this.attempt<TgMessage>('sendMessage', {
        chat_id,
        text,
        parse_mode: 'HTML',
        disable_notification: true,
      });
      l.statusId = m?.message_id;
    } else {
      await this.attempt('editMessageText', { chat_id, message_id: l.statusId, text, parse_mode: 'HTML' });
    }
  }

  /** The status line goes away (a reply takes its place, or the turn is over). */
  private async dropStatus(l: Live) {
    const id = l.statusId;
    l.statusId = undefined;
    l.shown = undefined;
    if (id !== undefined && this.secret?.chatId)
      await this.attempt('deleteMessage', { chat_id: this.secret.chatId, message_id: id });
  }

  /** "typing…" at the top of the chat, for as long as they work (Telegram shows it for 5 s). */
  private typing() {
    const chat_id = this.secret?.chatId;
    if (chat_id) void this.call('sendChatAction', { chat_id, action: 'typing' }).catch(() => undefined);
  }

  /** What they said, as soon as they say it: formatted like the app, under their name. */
  private reply(agentId: string, content: string, from?: string) {
    const l = this.live.get(agentId);
    if (l?.timer) clearTimeout(l.timer);
    if (l) {
      l.timer = undefined;
      l.want = undefined;
    }
    const name = from ?? this.nameOf(agentId);
    // Only "something is waiting": the words stay in Offivelle Bots.
    if (this.shows === 'waiting')
      content = 'A reply is waiting in Offivelle Bots — open it there to read it.';
    void this.queue(async () => {
      if (l) await this.dropStatus(l);
      const chat_id = this.secret?.chatId;
      if (!chat_id) return;
      for (const [i, part] of pieces(content).entries()) {
        const m = await this.attempt<TgMessage>(
          'sendMessage',
          {
            chat_id,
            text: `${i === 0 ? `💬 <b>${esc(name)}</b>\n` : ''}${tgHtml(part)}`,
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
          },
          {
            chat_id,
            text: `${i === 0 ? `${name}:\n` : ''}${part}`,
            link_preview_options: { is_disabled: true },
          },
        );
        if (m) this.rememberReply(m.message_id, agentId);
      }
      // Sending a message clears "typing…"; they may still be working.
      if (l?.started) this.typing();
    });
  }

  private startLive(agentId: string) {
    const l = this.live.get(agentId);
    if (!l || l.started) return;
    l.started = true;
    l.waiting -= 1;
    this.status(agentId, `💭 <b>${esc(this.nameOf(agentId))}</b> is thinking…`);
    this.typing();
    l.typing = setInterval(() => this.typing(), 4500);
    l.typing.unref?.();
  }

  /** Their turn is over: the status line goes, and the next message waits for its own turn. */
  private endLive(agentId: string, all = false) {
    const l = this.live.get(agentId);
    if (!l) return;
    if (l.timer) clearTimeout(l.timer);
    if (l.typing) clearInterval(l.typing);
    l.timer = undefined;
    l.typing = undefined;
    l.want = undefined;
    l.started = false;
    if (all || l.waiting <= 0) this.live.delete(agentId);
    // After anything already queued, so a status line still on its way is removed too.
    void this.queue(() => this.dropStatus(l));
  }

  private statusText(): string {
    const agents = Object.values(this.state.agents).filter((a) => a.kind === 'managed');
    const busy = agents.filter((a) => a.status === 'working' || a.status === 'thinking');
    const pending = Object.values(this.state.approvals).filter((a) => a.status === 'pending').length;
    const open = Object.values(this.state.tasks).filter(
      (t) => t.status === 'running' || t.status === 'queued',
    );
    const lines = [
      `🌍 <b>${esc(this.state.company.name)}</b>`,
      this.state.killswitch ? '🛑 Kill switch is ON — /resume to release' : '',
      this.state.paused ? '⏸ Background work is paused' : '',
      `👥 ${busy.length} working · ${agents.length - busy.length} free`,
      ...(this.shows === 'waiting' ? [] : busy).map(
        (a) => `  • ${esc(a.name)}${a.lastText ? ` — ${esc(cut(a.lastText.replace(/\s+/g, ' '), 80))}` : ''}`,
      ),
      `📋 ${open.length} open task${open.length === 1 ? '' : 's'}`,
      `${pending ? '⏳' : '✅'} ${pending} waiting for you${pending ? ' — /approvals' : ''}`,
      `💵 Today: $${this.state.today.costUsd.toFixed(2)} (plan-equivalent)`,
    ];
    return lines.filter(Boolean).join('\n');
  }

  private agentsText(): string {
    const list = Object.values(this.state.agents)
      .filter((a) => a.kind === 'managed')
      .map((a) => `• <b>${esc(a.name)}</b> — ${esc(a.role)} (${a.status})`);
    return `${list.join('\n')}\n\nWrite <code>/to Name message</code>, or reply to one of their messages.`;
  }

  // ── To the phone ──────────────────────────────────────────────────────────

  private approvalText(a: Approval): string {
    const code = a.fingerprint ? `\n<i>Check code ${checkCode(a.fingerprint)}</i>` : '';
    const mac = this.state.company.phoneConfirmHighRisk !== false;
    const why = this.shows === 'waiting' ? '' : ` (${esc(a.highRisk ?? '')})`;
    const risk = a.highRisk
      ? here(`\n🔐 <b>High risk</b>${why}${mac ? ': after you approve here, confirm it on the Mac.' : ''}`)
      : '';
    return `${this.approvalBody(a)}${risk}${code}`;
  }

  private approvalBody(a: Approval): string {
    if (a.kind === 'test')
      return '🧪 <b>Test request</b> from Offivelle Bots. Tap a button to check this works — nothing happens either way.';
    // Only "something is waiting": no names, titles or content go through Telegram.
    if (this.shows === 'waiting')
      return '⏳ <b>Something is waiting for your OK.</b>\nOpen Offivelle Bots to see what it is. You can decline it here.';
    const who = `<b>${esc(this.nameOf(a.requestedBy))}</b>`;
    const short = this.shows !== 'full';
    const why = a.reason && !short ? `\n\n<i>Why:</i> ${esc(cut(a.reason, 500))}` : '';
    switch (a.kind) {
      case 'hire':
        return `💼 ${who} asks to hire\n${esc(a.title)}${why}`;
      case 'memory':
        return `🧠 ${who} wants the company to remember <b>${esc(a.memory?.title ?? a.title)}</b>${
          short ? '' : `\n${esc(cut(a.memory?.note ?? '', 900))}`
        }${why}`;
      case 'tool':
        return `⚠️ ${who} wants to run${short ? `: ${esc(cut(a.tool?.summary ?? '', 80))}` : `\n<pre>${esc(cut(a.tool?.summary ?? a.title, 900))}</pre>`}\n${esc(a.tool?.why ?? '')}${why}`;
      case 'automation': {
        const auto = a.automationId ? this.state.automations[a.automationId] : undefined;
        if (!auto) return `🔁 ${who} proposes ${esc(a.title)}${why}`;
        return `🔁 ${who} proposes an automation (no AI): <b>${esc(auto.name)}</b>\n${esc(describeTrigger(auto.trigger))} · <code>${esc(auto.command)}</code> · ${
          auto.internet ? 'uses the internet' : 'no internet'
        }${short ? '' : `\n${esc(cut(auto.description, 600))}\nFiles: ${esc(auto.files.map((f) => f.path).join(', '))} — read them in Offivelle Bots → Approvals.`}`;
      }
      case 'action': {
        const act = a.action;
        const warn = act?.warnings?.length ? `\n\n⚠️ ${act.warnings.map(esc).join('\n⚠️ ')}` : '';
        return `🔌 ${who} wants to use <b>${esc(act?.connector ?? '')} · ${esc(act?.toolTitle ?? act?.tool ?? '')}</b>${
          short ? '' : `\n<pre>${esc(cut(argsText(act?.args ?? {}), 1800))}</pre>`
        }${warn}${why}`;
      }
    }
    return esc(a.title);
  }

  private async sendApproval(a: Approval) {
    const always = (a.kind === 'tool' && a.tool?.signature) || a.kind === 'action';
    // Each card gets its own one-time id: it can't be guessed or used for another request.
    const card = this.actions.card(a);
    // A card that doesn't say what it is can't approve it (no blind approvals); declining is fine.
    const blind = this.shows === 'waiting' && a.kind !== 'test';
    const msg = await this.say(this.approvalText(a), {
      reply_markup: {
        inline_keyboard: blind
          ? [[{ text: '❌ Decline', callback_data: `ap:${card}:n` }]]
          : [
              [
                { text: '✅ Approve', callback_data: `ap:${card}:y` },
                { text: '❌ Decline', callback_data: `ap:${card}:n` },
              ],
              ...(always ? [[{ text: '♾ Always allow', callback_data: `ap:${card}:a` }]] : []),
            ],
      },
    });
    if (msg && this.secret) {
      const messages = { ...(this.secret.messages ?? {}), [a.id]: msg.message_id };
      const keys = Object.keys(messages);
      for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete messages[k];
      this.secret = { ...this.secret, messages };
      this.save();
    }
  }

  /** An old or changed card: its buttons go, its text stays. */
  private async dropButtons(messageId: number) {
    const chat_id = this.secret?.chatId;
    if (!chat_id) return;
    await this.post('editMessageReplyMarkup', {
      chat_id,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    });
  }

  private async resolved(a: Approval) {
    const id = this.secret?.messages?.[a.id];
    if (!id || !this.secret?.chatId) return;
    // Approved here but high risk: it waits for the Mac. Declining from here still works.
    if (a.status === 'pending') {
      if (!a.phone) return;
      await this.post('editMessageText', {
        chat_id: this.secret.chatId,
        message_id: id,
        text: cut(
          here(`${this.approvalText(a)}\n\n<b>📲 Approved on the phone — confirm it on the Mac</b>`),
          MAX_TEXT,
        ),
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '❌ Decline', callback_data: `ap:${this.actions.card(a)}:n` }]],
        },
      });
      return;
    }
    const verdict = a.status === 'approved' ? '✅ Approved' : '❌ Declined';
    await this.post('editMessageText', {
      chat_id: this.secret.chatId,
      message_id: id,
      text: cut(
        `${this.approvalText(a)}\n\n<b>${verdict}</b>${a.note && this.shows !== 'waiting' ? ` — ${esc(cut(a.note, 200))}` : ''}`,
        MAX_TEXT,
      ),
      parse_mode: 'HTML',
    });
  }

  private on(ev: AgentEvent) {
    if (!this.secret?.chatId) return;
    const data = ev.data as Record<string, unknown> | undefined;
    switch (ev.kind) {
      case 'approval.created': {
        const a = data?.approval as Approval | undefined;
        if (a?.status === 'pending') void this.sendApproval(a);
        return;
      }
      case 'approval.resolved': {
        const a = data?.approval as Approval | undefined;
        if (a) void this.resolved(a);
        return;
      }
      case 'message': {
        const chat = data?.chat as { from?: string; name?: string; content?: string } | undefined;
        if (data?.ask && chat?.content) {
          if (this.shows === 'waiting') {
            void this.say('❓ A question is waiting for you. Open Offivelle Bots to answer it.');
            return;
          }
          void this.say(
            `❓ <b>${esc(this.nameOf(ev.agentId))}</b> asks:\n${esc(cut(chat.content.replace(/^❓\s*/, ''), 2000))}\n\n<i>Reply to this message to answer.</i>`,
          ).then((m) => {
            if (m) this.rememberReply(m.message_id, ev.agentId);
          });
          return;
        }
        if (!this.live.get(ev.agentId)?.started || !chat?.content) return;
        if (chat.from === 'agent') this.reply(ev.agentId, chat.content);
        else if (chat.from === 'colleague') this.reply(ev.agentId, chat.content, chat.name ?? 'Colleague');
        return;
      }
      case 'turn.started':
        this.startLive(ev.agentId);
        return;
      case 'tool.started': {
        if (!this.live.get(ev.agentId)?.started) return;
        const [icon, doing] = DOING[ev.activity ?? 'think'] ?? DOING.think;
        const what = ev.tool?.summary && this.shows === 'full' ? ev.tool.summary.replace(/\s+/g, ' ') : '';
        this.status(
          ev.agentId,
          `${icon} <b>${esc(this.nameOf(ev.agentId))}</b> is ${doing}…${what ? `\n<i>${esc(cut(what, 140))}</i>` : ''}`,
        );
        return;
      }
      case 'turn.ended':
        if (this.live.get(ev.agentId)?.started) this.endLive(ev.agentId);
        return;
      case 'task.state': {
        const t = data?.task as Task | undefined;
        if (!t || t.createdBy !== OWNER || (t.status !== 'done' && t.status !== 'failed')) return;
        if (ev.text?.startsWith('Expired')) return;
        const icon = t.status === 'done' ? '✅' : '⚠️';
        if (this.shows === 'waiting') {
          void this.say(
            t.status === 'done'
              ? '✅ Some work you asked for is done. Open Offivelle Bots to see it.'
              : '⚠️ Some work you asked for couldn’t be finished. Open Offivelle Bots to see why.',
          );
          return;
        }
        void this.say(
          `${icon} <b>${esc(this.nameOf(t.assigneeId))}</b> ${t.status === 'done' ? 'finished' : "couldn't finish"} “${esc(t.title)}”${
            this.shows !== 'full' || !t.result ? '' : `\n${esc(cut(t.result, 1200))}`
          }`,
        ).then((m) => {
          if (m) this.rememberReply(m.message_id, t.assigneeId);
        });
        return;
      }
      case 'world.changed': {
        // Automations tell the phone when their owner asked to hear (every run, or failures).
        const change = WorldChange.safeParse(data?.change);
        if (
          change.success &&
          change.data.op === 'automation.upsert' &&
          ev.text &&
          /\b(ran|failed)\b/.test(ev.text)
        ) {
          const last = change.data.automation.lastRun;
          if (this.shows === 'waiting') {
            void this.say(
              last && !last.ok
                ? '⚠️ An automation failed. Open Offivelle Bots to see why.'
                : '🔁 An automation ran. Open Offivelle Bots to see it.',
            );
            return;
          }
          void this.say(
            `${esc(ev.text)}${last?.note && this.shows === 'full' ? `\n<i>${esc(last.note)}</i>` : ''}${
              last && !last.ok && last.preview ? `\n<pre>${esc(cut(last.preview, 600))}</pre>` : ''
            }`,
          );
        }
        return;
      }
      case 'killswitch': {
        if (data?.engaged === true)
          void this.say('🛑 Kill switch is on: every agent stopped. /resume to release.');
        return;
      }
      case 'alert': {
        // An agent asked too often and was paused: one notice.
        if (data?.notice === 'flood') {
          void this.say(
            this.shows === 'waiting'
              ? here('⏸ An agent asked for your OK too often, so it is paused. Look at it on the Mac.')
              : here(
                  `⏸ <b>${esc(this.nameOf(ev.agentId))}</b> asked for your OK too often, so they are paused. Look at what they asked, then resume them on the Mac.`,
                ),
          );
          return;
        }
        // A new phone or browser signed in: say so here too, in case it wasn't the owner.
        const device = data?.notice === 'device' ? (data.device as { name?: string } | undefined) : undefined;
        if (device?.name)
          void this.say(
            here(
              `📱 New sign-in to Offivelle Bots: <b>${esc(device.name)}</b>. Not you? On the Mac: Settings → Phone → Sign out.`,
            ),
          );
        return;
      }
    }
  }

  private rememberReply(messageId: number, agentId: string) {
    this.replyTo.set(messageId, agentId);
    if (this.replyTo.size > 300) {
      const first = this.replyTo.keys().next().value;
      if (first !== undefined) this.replyTo.delete(first);
    }
  }
}

/** A conversation the owner started from the phone. */
interface Live {
  /** Phone messages still waiting for their turn (the agent may be finishing something else). */
  waiting: number;
  /** Their turn on it has begun: replies and what they're doing show up live. */
  started: boolean;
  /** The status line ("Ava is thinking…"): wanted text, shown text, its message. */
  want?: string;
  shown?: string;
  statusId?: number;
  editedAt: number;
  timer?: NodeJS.Timeout;
  typing?: NodeJS.Timeout;
}

/** Telegram allows about one edit a second per chat; status lines change at most this often. */
const EDIT_GAP_MS = 1500;

/** What an agent is doing, in the words the status line uses (like the app's chat). */
const DOING: Record<Activity, [string, string]> = {
  read: ['📄', 'reading'],
  search: ['🔎', 'searching'],
  edit: ['✏️', 'writing'],
  shell: ['⚙️', 'running a command'],
  test: ['🧪', 'testing'],
  git: ['🌿', 'saving a version'],
  web: ['🌐', 'browsing the web'],
  mcp: ['🔌', 'using a tool'],
  delegate: ['👥', 'asking the team'],
  memory: ['🧠', 'noting something down'],
  think: ['💭', 'thinking'],
  wait: ['⏳', 'waiting for you'],
  idle: ['💭', 'thinking'],
};

const HELP =
  "Tap the buttons to approve or decline. Reply to an agent's message to answer it, or write <code>/to Name message</code>. Other messages go to the CEO. Photos and files go along too (up to 10 MB) — add a caption to say what they're for.\n\n/status — what everyone is doing\n/approvals — everything waiting for you\n/pause · /resume — background work\n/stop — kill switch";
