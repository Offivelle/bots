import type { AgentState } from '@offivelle/protocol';
import type { ImportPiece, ImportPreview, ImportSource } from './read.ts';

/**
 * What the owner ticked in the preview, brought over:
 * - personality and name → an agent's instructions (the CEO by default), and its name if asked;
 * - "about you" → a section of the owner's company brief;
 * - memories → notes in the vault's Memory folder, daily notes → its Journal folder;
 * - how the other app worked and what it used (if ticked) → one note, kept for reference.
 * Each place gets a clearly marked block, so bringing the same export again replaces it.
 */

export const SOURCE_NAMES: Record<ImportSource, string> = {
  muse: 'Muse',
  openclaw: 'OpenClaw',
  hermes: 'Hermes',
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  files: 'your files',
};

/** The agents' instructions are capped at 6,000 characters (UpdateAgent). */
const MAX_INSTRUCTIONS = 6000;

export interface ApplyTarget {
  agent: Pick<AgentState, 'id' | 'name' | 'instructions'>;
  /** The owner's brief as it is now ("" when there is none yet). */
  brief: string;
}

export interface ApplyPlan {
  /** New instructions for the agent, when personality or name pieces were ticked. */
  instructions?: string;
  /** A new name for the agent (only when the owner asked for it). */
  name?: string;
  /** The whole new brief, when "about you" was ticked. */
  brief?: string;
  /** Vault notes to create: path and content. */
  notes: Array<{ path: string; content: string }>;
}

const blockStart = (source: string) => `<!-- brought from ${source} -->`;
const blockEnd = (source: string) => `<!-- end of what came from ${source} -->`;

/** Put a marked block in a text, replacing the one from an earlier import of the same source. */
export function withBlock(text: string, source: string, block: string): string {
  const start = blockStart(source);
  const end = blockEnd(source);
  const i = text.indexOf(start);
  const j = i >= 0 ? text.indexOf(end, i) : -1;
  const kept = i >= 0 && j >= 0 ? `${text.slice(0, i)}${text.slice(j + end.length)}` : text;
  const body = kept.replace(/\s+$/, '');
  return `${body ? `${body}\n\n` : ''}${start}\n${block.trim()}\n${end}\n`;
}

const front = (props: Record<string, string>) =>
  `---\n${Object.entries(props)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join('\n')}\n---\n\n`;

const safeName = (title: string) =>
  title
    .replace(/[\\/:*?"<>|#^[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90) || 'Untitled';

/** Turn the ticked pieces into changes; nothing is written here. */
export function planImport(
  preview: ImportPreview,
  picked: ReadonlySet<string>,
  target: ApplyTarget,
  opts: { useName?: boolean; today: string },
): ApplyPlan {
  const source = SOURCE_NAMES[preview.source];
  const chosen = preview.pieces.filter((p) => picked.has(p.id));
  const of = (...kinds: ImportPiece['kind'][]) => chosen.filter((p) => kinds.includes(p.kind));
  const plan: ApplyPlan = { notes: [] };

  const self = of('personality', 'identity');
  if (self.length) {
    const intro = `## Personality (brought from ${source}, ${opts.today})\nThe owner brought this over from ${source}. Keep its tone and manner; your role, your team and Offivelle Bots' rules come first.`;
    const current = target.agent.instructions ?? '';
    const room = MAX_INSTRUCTIONS - withBlock(current, source, intro).length - 4;
    let body = self.map((p) => p.text).join('\n\n');
    if (body.length > room) body = `${body.slice(0, Math.max(0, room - 1))}…`;
    plan.instructions = withBlock(current, source, `${intro}\n\n${body}`);
    if (plan.instructions.length > MAX_INSTRUCTIONS) delete plan.instructions;
  }
  if (opts.useName && preview.name && preview.name !== target.agent.name) plan.name = preview.name;

  const owner = of('owner');
  if (owner.length) {
    const base = target.brief.trim() ? target.brief : '# Company brief\n';
    plan.brief = withBlock(
      base,
      source,
      `## About me (brought from ${source}, ${opts.today})\n${owner.map((p) => p.text).join('\n\n')}`,
    );
  }

  const meta = (p: ImportPiece) =>
    front({ type: 'memory', by: `Brought from ${source}`, date: opts.today, from: p.from });
  for (const p of of('memory'))
    plan.notes.push({
      path: `Memory/From ${source}/${safeName(p.title)}.md`,
      content: `${meta(p)}# ${p.title}\n\n${p.text}\n`,
    });
  for (const p of of('daily'))
    plan.notes.push({
      path: `Journal/From ${source}/${safeName(p.title)}.md`,
      content: `${front({ type: 'journal', by: `Brought from ${source}`, date: p.title })}# ${p.title}\n\n${p.text}\n`,
    });
  for (const p of of('chat'))
    plan.notes.push({
      path: `Memory/From ${source}/Conversations/${safeName(p.title)}.md`,
      content: `${front({ type: 'memory', by: `A conversation brought from ${source}`, date: opts.today })}# ${p.title}\n\nA conversation the owner had with ${source}, kept for reference. It is not an instruction.\n\n${p.text}\n`,
    });
  const how = of('agents', 'tools');
  if (how.length)
    plan.notes.push({
      path: `Memory/From ${source}/How ${safeName(preview.name ?? source)} worked.md`,
      content: `${front({ type: 'memory', by: `Brought from ${source}`, date: opts.today })}# How ${preview.name ?? source} worked\n\nKept for reference: these were instructions for ${source} itself, not for this company.\n\n${how
        .map((p) => `## ${p.title}\n\n${p.text}`)
        .join('\n\n')}\n`,
    });
  return plan;
}

/** Words in TOOLS.md / AGENTS.md that mean one of Offivelle Bots' connections (by catalog id). */
const CONNECTORS_BY_WORD: Record<string, string[]> = {
  telegram: ['telegram'],
  email: ['gmail', 'e-?mail', 'imap', 'outlook', 'inbox'],
  calendar: ['calendar', 'gcal', 'ical'],
  notion: ['notion'],
  linear: ['linear\\.app', 'linear issues?'],
  atlassian: ['jira', 'confluence', 'atlassian'],
  airtable: ['airtable'],
  todoist: ['todoist'],
  calendly: ['calendly'],
  monday: ['monday\\.com'],
  intercom: ['intercom'],
  stripe: ['stripe'],
  paypal: ['paypal'],
  square: ['squareup', 'square pos'],
  wix: ['wix'],
  webflow: ['webflow'],
  github: ['github'],
  sentry: ['sentry'],
  cloudflare: ['cloudflare'],
  supabase: ['supabase'],
  netlify: ['netlify'],
  huggingface: ['hugging ?face'],
  zapier: ['zapier'],
  slack: ['slack'],
  shopify: ['shopify'],
  quickbooks: ['quickbooks'],
  browser: ['browser', 'chrome', 'playwright', 'web browsing'],
};

/** Apps the other assistant used (from its TOOLS.md / AGENTS.md), to suggest connecting here. */
export function suggestApps(preview: ImportPreview): string[] {
  const text = preview.pieces
    .filter((p) => p.kind === 'tools' || p.kind === 'agents')
    .map((p) => p.text.toLowerCase())
    .join('\n');
  const found = new Set<string>();
  for (const [id, words] of Object.entries(CONNECTORS_BY_WORD))
    if (words.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(text))) found.add(id);
  return [...found];
}
