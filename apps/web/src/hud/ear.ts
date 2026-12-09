/**
 * Text for the ear: what an agent wrote, turned into what a voice should say. Pure functions (no
 * browser APIs), used by the voice conversation in the chat (voice.ts speaks the result).
 */

/** Plain sentences from a markdown reply (no code, links read by their words). */
export function speakable(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' (code) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\|.*\|\s*$/gm, '')
    .replace(/[*_~>#|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const SCALE: Record<string, string> = { k: 'thousand', m: 'million', b: 'billion' };
const TLD = 'com|org|net|io|app|dev|ai|co|me|so|xyz|gg|tv|uk|de|fr|ca|us|info|biz';
const FILE_EXT =
  'tsx?|jsx?|mjs|cjs|json|md|mdx|py|rb|go|rs|swift|kt|java|css|scss|html|ya?ml|toml|sh|sql|txt|csv|pdf|png|jpe?g|svg|glb|docx|xlsx|pptx';

/** "docs.offivelle.app" → "docs dot offivelle dot app". */
const spokenHost = (host: string) =>
  host
    .replace(/^www\./, '')
    .split('.')
    .join(' dot ');

/** "src/hud/ChatPanel.tsx" → "the chat panel file". */
function spokenFile(path: string): string {
  const base = path.split('/').pop() ?? path;
  const stem = base.replace(new RegExp(`\\.(${FILE_EXT})$`, 'i'), '');
  const words = stem
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .toLowerCase()
    .trim();
  return `the ${words || 'that'} file`;
}

/**
 * What a voice should say for a reply: markdown removed, and the things voices stumble on said
 * the way a person would — money, percentages, versions, dates, links, file paths, symbols.
 */
export function forEar(markdown: string): string {
  // "~5" means "about 5" (done first: removing markdown drops "~").
  let t = speakable(markdown.replace(/(^|[\s(])[~≈]\s?(?=\d)/g, '$1about '));
  // Emoji and the joiners that build them.
  t = t.replace(/\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/gu, '');
  // Links: say where they go, not the whole address.
  t = t.replace(/\bhttps?:\/\/([^\s/?#)]+)(?:[^\s)]*[^\s).,;:!?])?/gi, (_m, host: string) =>
    spokenHost(host),
  );
  // Commit hashes and other long codes (hex with letters and digits): nobody wants them read out.
  t = t.replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g, '');
  // File paths and file names.
  t = t.replace(
    new RegExp(`(?:~|\\.{1,2})?(?:/?[\\w@.-]+/)*[\\w@-]+(?:\\.[\\w-]+)*\\.(?:${FILE_EXT})\\b`, 'gi'),
    (m) => spokenFile(m),
  );
  // Bare web addresses (after file names, so "notes.md" isn't a website).
  t = t.replace(new RegExp(`\\b(?:[a-z0-9-]+\\.)+(?:${TLD})\\b(?:/[^\\s]*[^\\s.,;:!?)])?`, 'gi'), (m) =>
    spokenHost(m.split('/')[0] ?? m),
  );
  // ISO dates: 2026-10-07 → October 7, 2026.
  t = t.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, y: string, mo: string, d: string) => {
    const month = MONTHS[Number(mo) - 1];
    return month ? `${month} ${Number(d)}, ${y}` : m;
  });
  // Money: $1.2M → 1.2 million dollars; $42.50 → 42 dollars and 50 cents; $5 → 5 dollars.
  t = t.replace(
    /\$(\d+(?:\.\d+)?)\s?([kmb])\b/gi,
    (_m, n: string, s: string) => `${n} ${SCALE[s.toLowerCase()]} dollars`,
  );
  t = t.replace(/\$(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?\b/g, (_m, whole: string, cents?: string) => {
    const dollars = `${whole} ${whole === '1' ? 'dollar' : 'dollars'}`;
    return cents && cents !== '00' ? `${dollars} and ${Number(cents)} cents` : dollars;
  });
  // Versions: v2.1 → version 2 point 1.
  t = t.replace(/\bv(\d+(?:\.\d+)*)\b/g, (_m, v: string) => `version ${v.split('.').join(' point ')}`);
  // Percentages, ranges and symbols.
  t = t.replace(/(\d)\s?%/g, '$1 percent');
  t = t.replace(/(\d)\s?[–—]\s?(\d)/g, '$1 to $2');
  t = t.replace(/\s?(?:→|->|=>)\s?/g, ' to ');
  t = t.replace(/(\d)\s?[×x]\s?(?=\d)/g, '$1 times ');
  t = t.replace(/\s&\s/g, ' and ');
  t = t.replace(/\be\.g\.,?/gi, 'for example').replace(/\bi\.e\.,?/gi, 'that is');
  t = t.replace(/\betc\./gi, 'and so on').replace(/\bvs\.?(?=\s)/gi, 'versus');
  return t
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Abbreviations whose period doesn't end a sentence. */
const NOT_AN_END = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|No|vs|approx|incl|Inc|Ltd|Co)\.$|\b[A-Z]\.$/;
/** A sentence longer than this is split at a comma, so speech can start and stop sooner. */
const LONG = 220;

/** Splits speech into sentences (each one is spoken on its own, so the first starts sooner). */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const ends = /[.!?…]+["')\]]*(?=\s+|$)/g;
  for (let m = ends.exec(text); m; m = ends.exec(text)) {
    const end = m.index + m[0].length;
    const piece = text.slice(start, end).trim();
    if (NOT_AN_END.test(piece)) continue;
    if (piece) out.push(piece);
    start = end;
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out.flatMap((s) => {
    if (s.length <= LONG) return [s];
    const parts: string[] = [];
    let left = s;
    while (left.length > LONG) {
      const cut = Math.max(left.lastIndexOf(', ', LONG), left.lastIndexOf('; ', LONG));
      if (cut < 40) break;
      parts.push(left.slice(0, cut + 1).trim());
      left = left.slice(cut + 2);
    }
    parts.push(left.trim());
    return parts;
  });
}

/** What a person says right away when asked something, before they have the answer. */
const ACKS = [
  'Got it.',
  'On it.',
  'Okay, one sec.',
  'Sure, one moment.',
  'Let me think.',
  'Right, give me a second.',
];
let lastAck = -1;
export function ack(random = Math.random): string {
  let i = Math.floor(random() * ACKS.length);
  if (i === lastAck) i = (i + 1) % ACKS.length;
  lastAck = i;
  return ACKS[i] as string;
}

/** A short spoken update while an agent works quietly for a while (by what they're doing). */
const WORKING: Record<string, string> = {
  read: 'Looking through the files.',
  search: 'Searching for it.',
  edit: 'Writing that now.',
  shell: 'Running that now.',
  test: 'Running the tests.',
  git: 'Checking the history.',
  web: 'Checking the web.',
  mcp: 'Checking with one of our apps.',
  delegate: 'Asking a colleague.',
  memory: 'Checking my notes.',
};
export function workingLine(activity: string | undefined): string {
  return (activity && WORKING[activity]) || 'Still on it.';
}
