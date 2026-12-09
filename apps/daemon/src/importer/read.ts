import { createHash } from 'node:crypto';
import { redact } from '@offivelle/world-core';
import { scanInjection } from '../connectors/untrusted.ts';

/**
 * "Bring your Muse / OpenClaw": read another assistant's memory files and show the owner what
 * could come over, before anything is saved. These products keep their memory as Markdown files —
 * SOUL.md (personality), IDENTITY.md (name), USER.md (about the owner), MEMORY.md (long-term
 * memory), memory/<day>.md (daily notes), AGENTS.md and TOOLS.md (how it works, what it uses).
 *
 * Everything read here is outside content: it is cleaned (invisible text out, anything that looks
 * like a key or a password replaced), checked for text that tries to steer an agent (those pieces
 * start unticked), and only what the owner ticks is used. Files that hold keys or aren't notes are
 * never opened.
 */

export type ImportSource = 'muse' | 'openclaw' | 'hermes' | 'chatgpt' | 'claude' | 'files';

/** `chat`: one whole conversation from ChatGPT or Claude (chats.ts). */
export type PieceKind =
  | 'personality'
  | 'identity'
  | 'owner'
  | 'memory'
  | 'daily'
  | 'tools'
  | 'agents'
  | 'chat';

export interface ImportPiece {
  /** Stable within one preview: what the owner ticks. */
  id: string;
  kind: PieceKind;
  /** The file it came from, inside the export. */
  from: string;
  /** What the owner sees ("Brand voice", "2026-09-14", "Personality"). */
  title: string;
  /** Cleaned text. */
  text: string;
  /** Keys or passwords taken out of it. */
  removed: number;
  /** Text in it that tries to steer an agent (it starts unticked). */
  warnings: string[];
  /** Why it starts unticked even though it looks fine (other people, the other app's own rules). */
  optIn?: string;
  /** Ticked when the preview opens. */
  pick: boolean;
}

export interface ImportPreview {
  source: ImportSource;
  /** The assistant's name, from IDENTITY.md. */
  name?: string;
  pieces: ImportPiece[];
  /** Files left out, and why (keys, not notes, too big). */
  skipped: Array<{ path: string; why: string }>;
}

/** One file of an export: its path inside it, and how to read it (only called for files we use). */
export type ExportFiles = Map<string, () => Buffer>;

const MAX_FILE = 512 * 1024;
const MAX_PIECES = 600;
const MAX_TOTAL = 4 * 1024 * 1024;

/**
 * Never opened: keys, logins, settings, databases, encrypted vaults, version history. These apps
 * keep their keys next to their memory (OpenClaw's openclaw.json, credentials/ and auth-profiles.json;
 * Hermes' backup deliberately includes .env, auth.json, state.db and vault.key), and Muse's own
 * exports have carried SSH keys.
 */
const SECRET_PATH = new RegExp(
  [
    String.raw`(^|/)(\.ssh|\.gnupg|\.aws|\.git|\.config|\.docker|\.kube|credentials?|codex-home|secrets?[^/]*|tokens?|keys?|keychains?|auth[^/]*)(/|$)`,
    String.raw`(^|/)\.env(\.[^/]*)?$`,
    String.raw`\.(pem|key|p12|pfx|keychain|kdbx|sqlite3?|db|enc|gpg|asc)$`,
    String.raw`(^|/)id_(rsa|ed25519|ecdsa|dsa)`,
    String.raw`(^|/)(openclaw|clawdbot|moltbot|config|settings|\.paperclip)\.(json5?|ya?ml|toml)$`,
  ].join('|'),
  'i',
);
/** The other app's own computer (Muse exports its whole file system): not the owner's memory. */
const SYSTEM_PATH =
  /^([^/]+\/)?(opt|usr|etc|var|proc|sys|bin|sbin|lib|lib64|tmp|root|boot|dev|run|srv|snap)\//;
/** Skills are code and instructions for an agent: they come through the Library, checked, or not at all. */
const SKILL_PATH = /(^|\/)skills?\/.+/i;
const NOTE = /\.(md|markdown|txt)$/i;
/** Instructions for the other product's own runtime, not memory. */
const RUNTIME = /^(heartbeat|bootstrap|boot|readme|license|changelog)\.md$/i;
const DAY = /(\d{4}-\d{2}-\d{2})/;
/** Notes about other people (Muse keeps files on the owner's contacts): only when the owner opts in. */
const PEOPLE =
  /(^|\/)(people|persons?|contacts?|dossiers?|relationships?)(\/|\.md$)|^(people|contacts?|relationships?)\b/i;
const DREAMS = /(^|\/)dreams?(\/|\.md$)/i;

/** Invisible "tag" characters and zero-width marks: removed, they can only hide text. */
const HIDDEN = /[\u{E0000}-\u{E007F}\u{200B}-\u{200F}\u{202A}-\u{202E}\u{2060}-\u{2064}\u{FEFF}]/gu;

const base = (path: string) => path.split('/').pop() ?? path;

export function clean(raw: string): { text: string; removed: number; warnings: string[] } {
  const warnings = scanInjection(raw).map((f) => `${f.kind}: ${f.excerpt}`);
  const visible = raw.replace(HIDDEN, '').replace(/\r\n?/g, '\n');
  const text = redact(visible);
  const removed = (text.match(/\[redacted\]/g)?.length ?? 0) - (visible.match(/\[redacted\]/g)?.length ?? 0);
  return { text: text.trim(), removed, warnings };
}

/** Which product made this export (by its files). */
export function detectSource(paths: string[]): ImportSource {
  const names = new Set(paths.map((p) => base(p).toLowerCase()));
  if (paths.some((p) => /(^|\/)(home\/)?hatch\/|(^|\/)muse[^/]*\//i.test(p))) return 'muse';
  if (
    names.has('claude.md') ||
    paths.some((p) => /(^|\/)\.claude\/|(^|\/)projects\/[^/]+\/memory\//i.test(p))
  )
    return 'claude';
  if (
    paths.some((p) => /(^|\/)\.?hermes(\/|$)/i.test(p)) ||
    paths.some((p) => /(^|\/)memories\/(memory|user)\.md$/i.test(p))
  )
    return 'hermes';
  if (
    names.has('soul.md') ||
    names.has('identity.md') ||
    paths.some((p) => /(^|\/)\.?openclaw[^/]*(\/|$)/i.test(p))
  )
    return 'openclaw';
  return 'files';
}

/** "- Name: Jolly" / "- **Name:** Jolly" in IDENTITY.md (OpenClaw reads "- Label: value"). */
export function identityName(text: string): string | undefined {
  const m = /^[\s>*_-]*\**name\**\s*[:：]\**\s*(.+)$/im.exec(text);
  const name = m?.[1]?.replace(/[*_`]/g, '').trim().slice(0, 32);
  return name && !/^\(.*\)$/.test(name) ? name : undefined;
}

/** MEMORY.md as one note per "## " section (or one note when it has none). */
export function splitSections(text: string, fallback: string): Array<{ title: string; text: string }> {
  const parts = text.split(/^(?=##\s)/m);
  const out: Array<{ title: string; text: string }> = [];
  for (const part of parts) {
    const heading = /^##\s+(.+)$/m.exec(part);
    const body = heading ? part.slice(heading[0].length).trim() : part.replace(/^#\s+.*$/m, '').trim();
    if (!body) continue;
    out.push({
      title:
        (heading?.[1] ?? fallback)
          .replace(/[#*_`]/g, '')
          .trim()
          .slice(0, 80) || fallback,
      text: body,
    });
  }
  return out;
}

/**
 * The entries that still hold: OpenClaw's USER.md marks each directive
 * `<!-- observed: 2026-09-14 | status: active -->` and old ones `superseded`; Hermes separates
 * entries with "§". Plain files come back as they are.
 */
export function activeEntries(text: string): string {
  if (/<!--\s*observed:[^>]*status:/i.test(text)) {
    const kept: string[] = [];
    const parts = text.split(/(<!--\s*observed:[^>]*-->)/i);
    let head =
      parts[0]
        ?.replace(/^#.*$/gm, '')
        .replace(/^##\s+directives\s*$/gim, '')
        .trim() ?? '';
    if (head) kept.push(head);
    for (let i = 1; i < parts.length; i += 2) {
      const status = /status:\s*([a-z]+)/i.exec(parts[i] ?? '')?.[1]?.toLowerCase();
      const body = (parts[i + 1] ?? '').replace(/^##\s+.*$/gm, '').trim();
      if (body && (status === undefined || status === 'active')) kept.push(body);
    }
    head = '';
    return kept.join('\n');
  }
  if (text.includes('§'))
    return text
      .split('§')
      .map((e) => e.trim())
      .filter(Boolean)
      .map((e) => (e.startsWith('-') ? e : `- ${e}`))
      .join('\n');
  return text;
}

/**
 * One of Claude Code's own memory notes: a Markdown file that starts with a small header
 * (name, description, type: user | feedback | project | reference). "user" notes are about the
 * owner; the others are what it learned while working.
 */
export function claudeNote(
  text: string,
): { kind: 'owner' | 'memory'; title: string; body: string } | undefined {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return undefined;
  const head = m[1] ?? '';
  const type = /^\s*type:\s*["']?(user|feedback|project|reference)["']?\s*$/m.exec(head)?.[1];
  const name = /^name:\s*(.+)$/m.exec(head)?.[1]?.trim();
  if (!type || !name) return undefined;
  const description = /^description:\s*(.+)$/m
    .exec(head)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, '');
  const body = text.slice(m[0].length).trim();
  return body
    ? { kind: type === 'user' ? 'owner' : 'memory', title: (description || name).slice(0, 120), body }
    : undefined;
}

/** A file that only lists other notes ("- [Title](file.md) — …"), like Claude Code's MEMORY.md. */
const onlyAList = (text: string) => {
  const lines = text.split('\n').filter((l) => l.trim() && !l.startsWith('#'));
  return lines.length > 0 && lines.every((l) => /^\s*[-*]\s*\[[^\]]+\]\([^)]+\.md\)/.test(l));
};

function kindOf(path: string): PieceKind | 'runtime' | undefined {
  const name = base(path).toLowerCase();
  if (RUNTIME.test(name)) return 'runtime';
  if (name === 'claude.md' || name === 'claude.local.md') return 'agents';
  if (name === 'soul.md') return 'personality';
  if (name === 'identity.md') return 'identity';
  if (name === 'user.md') return 'owner';
  if (name === 'memory.md' || name === 'dreams.md') return 'memory';
  if (name === 'tools.md') return 'tools';
  if (name === 'agents.md' || name === 'agent.md') return 'agents';
  if (/(^|\/)(memor(y|ies)|dreams?)\//i.test(path) && NOTE.test(name))
    return DAY.test(name) ? 'daily' : 'memory';
  return undefined;
}

const TITLES: Record<PieceKind, string> = {
  personality: 'Personality',
  identity: 'Name and identity',
  owner: 'About you',
  memory: 'Memory',
  daily: 'Daily notes',
  tools: 'Tools it used',
  agents: 'How it worked',
  chat: 'Conversation',
};

/** Read an export (a zip's entries or a folder's files) into a preview. Nothing is saved. */
export function readExport(files: ExportFiles): ImportPreview {
  const paths = [...files.keys()]
    .filter((p) => !p.endsWith('/') && !/(^|\/)(__MACOSX|\.DS_Store)/.test(p))
    .sort();
  let source = detectSource(paths);
  const pieces: ImportPiece[] = [];
  const skipped: ImportPreview['skipped'] = [];
  let name: string | undefined;
  let total = 0;
  const id = (from: string, n: number) =>
    createHash('sha256').update(`${from}#${n}`).digest('hex').slice(0, 12);
  const title = (kind: PieceKind) =>
    source === 'claude' && kind === 'agents'
      ? 'Instructions you wrote for Claude Code'
      : source === 'muse' && kind === 'agents'
        ? 'Muse’s operating instructions (from Meta)'
        : source === 'muse' && kind === 'tools'
          ? 'Muse’s tool notes (from Meta)'
          : TITLES[kind];

  for (const path of paths) {
    if (SECRET_PATH.test(path)) {
      skipped.push({ path, why: 'may hold keys or passwords — not opened' });
      continue;
    }
    if (SYSTEM_PATH.test(path)) continue;
    if (SKILL_PATH.test(path)) {
      if (/(^|\/)skill\.md$/i.test(path))
        skipped.push({ path, why: 'a skill — skills come from the Library, checked first' });
      continue;
    }
    let kind = kindOf(path);
    if (kind === 'runtime') {
      skipped.push({ path, why: 'instructions for the other app itself' });
      continue;
    }
    // Any other note may still be one of Claude Code's memory notes: its first lines tell.
    if (!kind && !NOTE.test(path)) continue;
    let raw: Buffer;
    try {
      raw = files.get(path)?.() ?? Buffer.alloc(0);
    } catch (err) {
      skipped.push({ path, why: `couldn't be read (${(err as Error).message})` });
      continue;
    }
    if (raw.length > MAX_FILE) {
      skipped.push({ path, why: 'bigger than 512 KB' });
      continue;
    }
    if (raw.includes(0)) {
      skipped.push({ path, why: 'not text' });
      continue;
    }
    total += raw.length;
    if (total > MAX_TOTAL || pieces.length >= MAX_PIECES) {
      skipped.push({ path, why: 'too much at once — bring the rest in a second go' });
      continue;
    }
    const cleaned = clean(raw.toString('utf8'));
    const { removed, warnings } = cleaned;
    const claude = claudeNote(cleaned.text);
    if (claude) {
      source = source === 'files' ? 'claude' : source;
      kind = claude.kind;
    } else if (!kind) {
      total -= raw.length;
      skipped.push({ path, why: 'not one of the memory files' });
      continue;
    } else if (kind === 'memory' && onlyAList(cleaned.text)) {
      skipped.push({ path, why: 'only a list of the other notes' });
      continue;
    }
    const text = claude
      ? claude.body
      : kind === 'owner' || kind === 'memory'
        ? activeEntries(cleaned.text)
        : cleaned.text;
    if (!text) continue;
    if (kind === 'identity') name ??= identityName(text);
    const sections =
      kind === 'memory' && base(path).toLowerCase() === 'memory.md' && !text.startsWith('- ') && !claude
        ? splitSections(text, TITLES.memory)
        : [
            {
              title: claude
                ? claude.title
                : kind === 'daily'
                  ? (DAY.exec(base(path))?.[1] ?? base(path))
                  : kind === 'memory' && !/^(memory|dreams)\.md$/i.test(base(path))
                    ? base(path).replace(NOTE, '')
                    : kind === 'memory' && DREAMS.test(path)
                      ? 'Dreams'
                      : title(kind),
              text,
            },
          ];
    // Invisible text anywhere in a file makes every part of it suspect.
    const hidden = warnings.filter((w) => w.startsWith('contains invisible text'));
    sections.forEach((s, n) => {
      const own =
        sections.length === 1
          ? { removed, warnings }
          : {
              removed: s.text.match(/\[redacted\]/g)?.length ?? 0,
              warnings: [...hidden, ...scanInjection(s.text).map((f) => `${f.kind}: ${f.excerpt}`)],
            };
      const optIn =
        PEOPLE.test(path) || PEOPLE.test(s.title)
          ? 'About other people — bring it only if they’d be fine with that.'
          : DREAMS.test(path)
            ? 'The assistant’s own reflections, not facts.'
            : kind === 'agents' || kind === 'tools'
              ? 'Instructions for the other app itself — kept for reference only if you tick it.'
              : claude?.kind === 'memory' || (source === 'claude' && kind === 'memory')
                ? 'From your work with Claude Code on one project. Tick it if this company should know it.'
                : undefined;
      pieces.push({
        id: id(path, n),
        kind,
        from: path,
        title: s.title,
        text: s.text,
        removed: own.removed,
        warnings: own.warnings,
        ...(optIn ? { optIn } : {}),
        pick: own.warnings.length === 0 && !optIn,
      });
    });
  }
  return { source, ...(name ? { name } : {}), pieces, skipped };
}
