import { createHash } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { clean, type ImportPiece, type ImportPreview } from './read.ts';

/**
 * "Bring your ChatGPT / Claude": the data export each of them sends on request (a .zip with
 * conversations.json and a few more files).
 *
 * Neither company publishes the layout of these files; this reads what the exports hold today
 * (checked against several independent descriptions, 2026-11-16) and takes each part only when
 * it is really there:
 * - ChatGPT: conversations.json (or conversations-000.json …): each conversation is a tree of
 *   messages (`mapping`), and the one the person sees is the path that ends in `current_node`.
 *   What the person told ChatGPT about themselves and how to answer travels inside conversations
 *   as a `user_editable_context` message; what it remembered, as `model_editable_context`.
 * - Claude: conversations.json (`chat_messages`, each with `sender` and `text`), memories.json
 *   (`conversations_memory`, `project_memories`), projects.json (instructions and files).
 *
 * The conversations file can be hundreds of megabytes, so it is read one conversation at a time
 * and never held whole. Only the newest conversations are listed, each shortened; all of them
 * start unticked. Everything is cleaned like any other outside text (read.ts `clean`).
 */

/** The export's files: their sizes, and each one a piece at a time. */
export interface BigFiles {
  sizes: Map<string, number>;
  stream: (name: string) => AsyncIterable<Buffer>;
}

/** How many conversations are listed (the newest), and how much of each is kept. */
export const MAX_CHATS = 200;
const MAX_CHAT_TEXT = 16_000;
const MAX_ITEM = 12 * 1024 * 1024;
const MAX_SMALL = 8 * 1024 * 1024;
const MAX_DOCS = 60;

/**
 * The elements of a JSON file that is one big list, one at a time (as their own text, parsed).
 * An element bigger than `maxItem` is counted in `skipped` and left out.
 */
export async function* arrayItems(
  chunks: AsyncIterable<Buffer>,
  skipped: { tooBig: number; broken: number } = { tooBig: 0, broken: 0 },
  maxItem = MAX_ITEM,
): AsyncGenerator<unknown> {
  const decoder = new StringDecoder('utf8');
  let depth = 0;
  let inString = false;
  let escaped = false;
  let parts: string[] = [];
  let size = 0;
  let open = false; // inside an element of the list
  let dropped = false;
  for await (const chunk of chunks) {
    const s = decoder.write(chunk);
    let from = open ? 0 : -1;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (inString) {
        if (escaped) escaped = false;
        else if (c === 92) escaped = true;
        else if (c === 34) inString = false;
        continue;
      }
      if (c === 34) inString = true;
      else if (c === 123 || c === 91) {
        depth++;
        if (depth === 2) {
          open = true;
          from = i;
        }
      } else if (c === 125 || c === 93) {
        depth--;
        if (depth === 1 && open) {
          if (!dropped) {
            parts.push(s.slice(from, i + 1));
            try {
              yield JSON.parse(parts.join(''));
            } catch {
              skipped.broken++;
            }
          } else skipped.tooBig++;
          parts = [];
          size = 0;
          open = false;
          dropped = false;
          from = -1;
        }
      }
    }
    if (open && !dropped) {
      const rest = s.slice(Math.max(from, 0));
      size += rest.length;
      if (size > maxItem) {
        dropped = true;
        parts = [];
      } else parts.push(rest);
    }
  }
}

/** A whole small file, parsed (null when it is missing, too big or not JSON). */
async function small(files: BigFiles, name: string): Promise<unknown> {
  const size = files.sizes.get(name);
  if (size === undefined || size > MAX_SMALL) return null;
  const parts: Buffer[] = [];
  for await (const c of files.stream(name)) parts.push(c);
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    return null;
  }
}

interface Thread {
  title: string;
  /** When it was last used (ms). */
  at: number;
  lines: Array<{ who: 'you' | 'it'; text: string }>;
  /** ChatGPT: what the person told it about themselves, and how it should answer. */
  about?: string;
  manner?: string;
  /** ChatGPT: what it remembered about the person. */
  remembered?: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * ChatGPT's marks for where a fact came from: the newer private-use characters
 * (\ue200cite\ue202turn0search3\ue201) and the older 【4:0†source】. They mean nothing outside ChatGPT.
 */
const withoutCitations = (text: string): string =>
  text
    .replace(/\ue200[^\ue201]*\ue201/g, '')
    .replace(/【[^】]{0,80}†[^】]{0,80}】/g, '')
    .replace(/[\ue200-\ue2ff]/g, '')
    .replace(/ +([.,;:!?])/g, '$1')
    .replace(/ {2,}/g, ' ');

/** What Claude's export writes in `text` where a block (an artifact, a tool) cannot be shown. */
const CLAUDE_PLACEHOLDER = /\n*```\s*\nThis block is not supported on your current device yet\.\s*\n```\n*/g;
const when = (v: unknown): number => {
  if (typeof v === 'number') return v < 1e11 ? v * 1000 : v; // ChatGPT counts in seconds
  const t = typeof v === 'string' ? Date.parse(v) : Number.NaN;
  return Number.isNaN(t) ? 0 : t;
};

/** One ChatGPT conversation: the path of messages that ends where the person left it. */
export function chatgptThread(conv: Record<string, unknown>): Thread | null {
  const mapping = conv.mapping as
    | Record<string, { message?: Record<string, unknown> | null; parent?: string | null }>
    | undefined;
  if (!mapping || typeof mapping !== 'object') return null;
  // From the last message back to the first; without `current_node`, from the newest leaf.
  let node = str(conv.current_node);
  if (!mapping[node]) {
    let newest = 0;
    for (const [id, n] of Object.entries(mapping)) {
      const at = when(n?.message?.create_time);
      if (at >= newest) {
        newest = at;
        node = id;
      }
    }
  }
  const path: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  while (node && mapping[node] && !seen.has(node)) {
    seen.add(node);
    const m = mapping[node]?.message;
    if (m) path.push(m);
    node = str(mapping[node]?.parent);
  }
  path.reverse();
  const thread: Thread = {
    title: str(conv.title).trim() || 'Untitled conversation',
    at: when(conv.update_time) || when(conv.create_time),
    lines: [],
  };
  for (const m of path) {
    const content = (m.content ?? {}) as Record<string, unknown>;
    const type = str(content.content_type);
    if (type === 'user_editable_context') {
      thread.about = str(content.user_profile).trim() || thread.about;
      thread.manner = str(content.user_instructions).trim() || thread.manner;
      continue;
    }
    if (type === 'model_editable_context') {
      thread.remembered = str(content.model_set_context).trim() || thread.remembered;
      continue;
    }
    const role = str((m.author as Record<string, unknown> | undefined)?.role);
    if (role !== 'user' && role !== 'assistant') continue; // not the system's or a tool's words
    // Words it sent to one of its tools (its memory, the code runner) are not a reply.
    const to = (m as { recipient?: unknown }).recipient;
    if (typeof to === 'string' && to !== 'all') continue;
    if ((m.metadata as Record<string, unknown> | undefined)?.is_visually_hidden_from_conversation) continue;
    if (type !== 'text' && type !== 'multimodal_text') continue; // not its hidden thinking or code runs
    const parts = Array.isArray(content.parts) ? content.parts : [];
    const text = withoutCitations(
      parts
        .map((p) => (typeof p === 'string' ? p : ''))
        .join('\n')
        .trim(),
    ).trim();
    if (text) thread.lines.push({ who: role === 'user' ? 'you' : 'it', text });
  }
  return thread;
}

/** One Claude conversation. */
export function claudeThread(conv: Record<string, unknown>): Thread | null {
  const messages = conv.chat_messages;
  if (!Array.isArray(messages)) return null;
  const thread: Thread = {
    title: str(conv.name).trim() || 'Untitled conversation',
    at: when(conv.updated_at) || when(conv.created_at),
    lines: [],
  };
  for (const m of messages as Array<Record<string, unknown>>) {
    const sender = str(m?.sender);
    if (sender !== 'human' && sender !== 'assistant') continue;
    // The text blocks hold the words alone; `text` also has a placeholder for each artifact or
    // tool, so it is used only when there are no blocks.
    let text = Array.isArray(m.content)
      ? (m.content as Array<Record<string, unknown>>)
          .map((c) => (c?.type === 'text' ? str(c.text) : ''))
          .filter((t) => t.trim())
          .join('\n\n')
          .trim()
      : '';
    if (!text) text = str(m.text).replace(CLAUDE_PLACEHOLDER, '\n\n').trim();
    if (text) thread.lines.push({ who: sender === 'human' ? 'you' : 'it', text });
  }
  return thread;
}

const pieceId = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 12);
const day = (at: number) => (at ? new Date(at).toISOString().slice(0, 10) : '');

function piece(
  kind: ImportPiece['kind'],
  from: string,
  title: string,
  raw: string,
  optIn?: string,
): ImportPiece | null {
  const { text, removed, warnings } = clean(raw);
  if (!text) return null;
  return {
    id: pieceId(`${from}#${kind}#${title}`),
    kind,
    from,
    title: title.replace(/\s+/g, ' ').slice(0, 120),
    text,
    removed,
    warnings,
    ...(optIn ? { optIn } : {}),
    pick: warnings.length === 0 && !optIn,
  };
}

const CHAT_NOTE = 'A whole conversation. Tick only the ones your team should know.';

/**
 * Read a ChatGPT or Claude export, if this is one. Returns null when it has no conversations
 * file, memories or projects.
 */
export async function readChatExport(
  files: BigFiles,
): Promise<Pick<ImportPreview, 'source' | 'pieces' | 'skipped'> | null> {
  const names = [...files.sizes.keys()].filter((n) => !/(^|\/)(__MACOSX|\._)/.test(n));
  const base = (n: string) => n.split('/').pop() ?? n;
  const conversations = names.filter((n) => /^conversations(-\d+)?\.json$/i.test(base(n))).sort();
  const memories = names.find((n) => /^memories\.json$/i.test(base(n)));
  const projects = names.find((n) => /^projects\.json$/i.test(base(n)));
  if (!conversations.length && !memories && !projects) return null;

  const pieces: ImportPiece[] = [];
  const skipped: ImportPreview['skipped'] = [];
  let source: 'chatgpt' | 'claude' | undefined = memories || projects ? 'claude' : undefined;
  const add = (p: ImportPiece | null) => {
    if (p) pieces.push(p);
  };

  // The conversations, one at a time; only the newest are kept.
  let threads: Array<Thread & { cut: boolean }> = [];
  let total = 0;
  let about: { text: string; at: number } | undefined;
  let manner: { text: string; at: number } | undefined;
  let remembered: { text: string; at: number } | undefined;
  const counts = { tooBig: 0, broken: 0 };
  for (const name of conversations) {
    try {
      for await (const item of arrayItems(files.stream(name), counts)) {
        if (!item || typeof item !== 'object') continue;
        const conv = item as Record<string, unknown>;
        const mine = 'mapping' in conv ? chatgptThread(conv) : claudeThread(conv);
        if (!mine) continue;
        source ??= 'mapping' in conv ? 'chatgpt' : 'claude';
        if (mine.about && (!about || mine.at >= about.at)) about = { text: mine.about, at: mine.at };
        if (mine.manner && (!manner || mine.at >= manner.at)) manner = { text: mine.manner, at: mine.at };
        if (mine.remembered && (!remembered || mine.at >= remembered.at))
          remembered = { text: mine.remembered, at: mine.at };
        if (!mine.lines.length) continue;
        total++;
        // Keep it short now: the whole export must never sit in memory.
        let left = MAX_CHAT_TEXT;
        const lines: Thread['lines'] = [];
        for (const l of mine.lines) {
          if (left <= 0) break;
          lines.push({ who: l.who, text: l.text.slice(0, left) });
          left -= l.text.length;
        }
        threads.push({ title: mine.title, at: mine.at, lines, cut: left < 0 });
        if (threads.length > MAX_CHATS * 2) threads = threads.sort((a, b) => b.at - a.at).slice(0, MAX_CHATS);
      }
    } catch (err) {
      skipped.push({ path: name, why: `couldn't be read (${(err as Error).message.slice(0, 120)})` });
    }
  }
  if (!source) return null;
  const them = source === 'chatgpt' ? 'ChatGPT' : 'Claude';

  if (about) add(piece('owner', 'conversations.json', `What you told ${them} about yourself`, about.text));
  if (manner) add(piece('personality', 'conversations.json', `How you asked ${them} to answer`, manner.text));
  if (remembered)
    add(piece('memory', 'conversations.json', `What ${them} remembered about you`, remembered.text));

  // Claude: what it remembered, and the projects.
  const projectNames = new Map<string, string>();
  if (projects) {
    const list = await small(files, projects);
    let docs = 0;
    for (const p of Array.isArray(list) ? (list as Array<Record<string, unknown>>) : []) {
      // Claude's own example project ("How to use Claude") is not the person's.
      if (p?.is_starter_project === true) continue;
      const name = str(p?.name).trim() || 'Untitled project';
      if (str(p?.uuid)) projectNames.set(str(p.uuid), name);
      const what = [str(p.description).trim(), str(p.prompt_template).trim()].filter(Boolean).join('\n\n');
      if (what)
        add(
          piece(
            'memory',
            projects,
            `Project “${name}”: what it is and its instructions`,
            what,
            'Instructions you gave Claude for one project.',
          ),
        );
      for (const d of Array.isArray(p.docs) ? (p.docs as Array<Record<string, unknown>>) : []) {
        const text = str(d?.content);
        if (!text.trim()) continue;
        if (++docs > MAX_DOCS || text.length > 200_000) {
          skipped.push({ path: `${name}/${str(d.filename) || 'file'}`, why: 'too much at once' });
          continue;
        }
        add(
          piece(
            'memory',
            projects,
            `Project “${name}”: ${str(d.filename) || 'file'}`,
            text,
            'A file from one of your Claude projects.',
          ),
        );
      }
    }
    if (list === null) skipped.push({ path: projects, why: 'too big, or not readable' });
  }
  if (memories) {
    const data = await small(files, memories);
    for (const m of Array.isArray(data) ? data : data ? [data] : []) {
      const rec = m as Record<string, unknown>;
      add(piece('memory', memories, 'What Claude remembered about you', str(rec?.conversations_memory)));
      const per = rec?.project_memories;
      if (per && typeof per === 'object')
        for (const [id, text] of Object.entries(per as Record<string, unknown>))
          add(
            piece(
              'memory',
              memories,
              `What Claude remembered in “${projectNames.get(id) ?? 'a project'}”`,
              str(text),
            ),
          );
    }
    if (data === null) skipped.push({ path: memories, why: 'too big, or not readable' });
  }

  threads.sort((a, b) => b.at - a.at);
  for (const t of threads.slice(0, MAX_CHATS)) {
    const body = t.lines.map((l) => `**${l.who === 'you' ? 'You' : them}:** ${l.text}`).join('\n\n');
    const p = piece(
      'chat',
      'conversations.json',
      `${t.title}${day(t.at) ? ` (${day(t.at)})` : ''}`,
      t.cut ? `${body}\n\n… (the rest of this conversation was left out: it is long)` : body,
      CHAT_NOTE,
    );
    // Two conversations may share a title and a day.
    if (p) pieces.push({ ...p, id: pieceId(`${p.id}#${pieces.length}`) });
  }
  if (total > MAX_CHATS)
    skipped.push({
      path: 'conversations.json',
      why: `${total - MAX_CHATS} older conversations are not listed (only the newest ${MAX_CHATS} are)`,
    });
  if (counts.tooBig)
    skipped.push({
      path: 'conversations.json',
      why: `${counts.tooBig} very long conversations were left out`,
    });
  if (counts.broken)
    skipped.push({ path: 'conversations.json', why: `${counts.broken} conversations could not be read` });
  return { source, pieces, skipped };
}
