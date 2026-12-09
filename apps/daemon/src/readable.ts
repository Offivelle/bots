import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { paths, resourcesRoot } from '@offivelle/runtime';

/**
 * Files the agents can't open themselves, as words they can read. Word, Excel and PowerPoint
 * files get a plain-text copy beside them; voice notes are heard on this Mac (the voice helper's
 * speech model). Nothing leaves the computer.
 */

/** Characters handed to an agent from one file. */
const MAX_TEXT = 400_000;
/** What one Office file may unpack to (a zip bomb stops here). */
const MAX_UNPACKED = 60 * 1024 * 1024;

// ── Office files (zip archives of XML) ──────────────────────────────────────

/** A zip file's entries, unpacked on demand. Enough for Office files: no zip64, no encryption. */
export function unzip(buf: Buffer): Map<string, () => Buffer> {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('it is not a zip file');
  const entries = new Map<string, () => Buffer>();
  let budget = MAX_UNPACKED;
  let p = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0 && p + 46 <= buf.length; n--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const packed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLength = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLength);
    p += 46 + nameLength + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    entries.set(name, () => {
      if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50)
        throw new Error('the file is damaged');
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      if (size > budget) throw new Error('it unpacks to more than 60 MB');
      budget -= size;
      const raw = buf.subarray(start, start + packed);
      if (method === 0) return raw;
      // The declared size caps the output, so a file that lies about it fails instead of filling memory.
      if (method === 8) return inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) });
      throw new Error(`it uses a zip compression Offivelle Bots doesn't read (${method})`);
    });
  }
  return entries;
}

const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const lower = e.toLowerCase();
    if (lower.startsWith('#x')) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCodePoint(Number(lower.slice(1)));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[lower] ?? '';
  });

const attr = (attrs: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1];
const cell = (s: string) =>
  s
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
const table = (rows: string[][]) => {
  const width = Math.max(...rows.map((r) => r.length));
  const line = (r: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => cell(r[i] ?? '')).join(' | ')} |`;
  return [line(rows[0] ?? []), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n');
};

/** Word: paragraphs, headings (#), list items (-) and tables. */
function wordText(xml: string): string {
  const out: string[] = [];
  let line = '';
  let inText = false;
  let heading = 0;
  let listed = false;
  let rows: string[][] | null = null;
  let row: string[] | null = null;
  let cellLines: string[] | null = null;
  for (const m of xml.matchAll(/<(\/?)(w:[A-Za-z]+)\b([^>]*?)(\/?)>|([^<]+)/g)) {
    const [, close, tag, attrs = '', self, text] = m;
    if (text !== undefined) {
      if (inText) line += decode(text);
      continue;
    }
    const opens = !close && !self;
    switch (tag) {
      case 'w:t':
        inText = opens;
        break;
      case 'w:tab':
        if (!close) line += '\t';
        break;
      case 'w:br':
      case 'w:cr':
        if (!close) line += '\n';
        break;
      case 'w:pStyle': {
        const style = attr(attrs, 'w:val') ?? '';
        const level = /^heading\s?(\d)$/i.exec(style)?.[1] ?? (style === 'Title' ? '1' : undefined);
        if (level) heading = Math.min(6, Number(level));
        break;
      }
      case 'w:numPr':
        if (!close) listed = true;
        break;
      case 'w:p':
        if (close || self) {
          const said = line.trim();
          if (cellLines) cellLines.push(said);
          else if (heading && said) out.push('', `${'#'.repeat(heading)} ${said}`);
          else if (listed && said) out.push(`- ${said}`);
          else out.push(said);
          line = '';
          heading = 0;
          listed = false;
        }
        break;
      case 'w:tbl':
        if (opens) rows = [];
        else if (close && rows) {
          if (rows.length) out.push('', table(rows), '');
          rows = null;
        }
        break;
      case 'w:tr':
        if (opens) row = [];
        else if (close && row) {
          rows?.push(row);
          row = null;
        }
        break;
      case 'w:tc':
        if (opens) cellLines = [];
        else if (close && cellLines) {
          row?.push(cellLines.filter(Boolean).join(' '));
          cellLines = null;
        }
        break;
    }
  }
  return out.join('\n');
}

/** Excel: every sheet as a table, dates as dates. */
function excelText(files: Map<string, () => Buffer>): string {
  const read = (name: string) => files.get(name)?.().toString('utf8') ?? '';
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((si) =>
    decode([...(si[1] ?? '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')),
  );
  // Which cell styles are dates (built-in formats 14–22 and 45–47, or a custom format with d/m/y).
  const styles = read('xl/styles.xml');
  const custom = new Map(
    [...styles.matchAll(/<numFmt\b([^>]*)\/?>/g)].map((f) => [
      Number(attr(f[1] ?? '', 'numFmtId')),
      decode(attr(f[1] ?? '', 'formatCode') ?? ''),
    ]),
  );
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
  const dated = [...xfs.matchAll(/<xf\b([^>]*)/g)].map((x) => {
    const id = Number(attr(x[1] ?? '', 'numFmtId') ?? 0);
    const code = (custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]/g, '');
    return (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[dy]|m{1,2}[^a-z]*[dy]/i.test(code);
  });
  const asDate = (serial: number) => {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(serial * 86_400_000));
    const iso = d.toISOString();
    return serial % 1 === 0 ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
  };

  const rels = read('xl/_rels/workbook.xml.rels');
  const target = (id: string) => {
    const r = [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].find((x) => attr(x[1] ?? '', 'Id') === id);
    const t = r ? (attr(r[1] ?? '', 'Target') ?? '') : '';
    return t.startsWith('/') ? t.slice(1) : `xl/${t}`;
  };
  const out: string[] = [];
  for (const s of read('xl/workbook.xml').matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = decode(attr(s[1] ?? '', 'name') ?? 'Sheet');
    const xml = read(target(attr(s[1] ?? '', 'r:id') ?? ''));
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row: string[] = [];
      for (const c of (r[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = c[1] ?? '';
        const body = c[2] ?? '';
        const letters = /^([A-Z]+)/.exec(attr(a, 'r') ?? '')?.[1];
        const col = letters
          ? [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
          : row.length;
        if (col > 200) continue;
        const v = decode(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '');
        const type = attr(a, 't');
        let value = v;
        if (type === 's') value = shared[Number(v)] ?? '';
        else if (type === 'inlineStr')
          value = decode([...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
        else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
        else if (!type && v !== '' && dated[Number(attr(a, 's') ?? -1)]) value = asDate(Number(v));
        row[col] = value;
      }
      if (row.some((x) => x?.trim())) rows.push(Array.from(row, (x) => x ?? ''));
      if (rows.length >= 5000) break;
    }
    out.push(`## Sheet: ${name}`, '', rows.length ? table(rows) : '(empty)', '');
  }
  return out.join('\n');
}

/** PowerPoint: each slide's words in order, with its speaker notes. */
function slidesText(files: Map<string, () => Buffer>): string {
  const read = (name: string) => files.get(name)?.().toString('utf8') ?? '';
  const words = (xml: string) =>
    [...xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)]
      .map((p) =>
        [...(p[1] ?? '').matchAll(/<a:t>([\s\S]*?)<\/a:t>|<a:br\/>/g)]
          .map((t) => (t[1] === undefined ? '\n' : decode(t[1])))
          .join('')
          .trim(),
      )
      .filter(Boolean);
  const number = (name: string) => Number(/(\d+)\.xml$/.exec(name)?.[1] ?? 0);
  // In the order of the deck (presentation.xml), or by number when that can't be read.
  const rels = read('ppt/_rels/presentation.xml.rels');
  const byId = new Map(
    [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((r) => [
      attr(r[1] ?? '', 'Id'),
      `ppt/${(attr(r[1] ?? '', 'Target') ?? '').replace(/^\/?ppt\//, '')}`,
    ]),
  );
  let order = [...read('ppt/presentation.xml').matchAll(/<p:sldId\b([^>]*)\/?>/g)]
    .map((s) => byId.get(attr(s[1] ?? '', 'r:id')))
    .filter((f): f is string => !!f && files.has(f));
  if (order.length === 0)
    order = [...files.keys()]
      .filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
      .sort((a, b) => number(a) - number(b));
  const out: string[] = [];
  order.forEach((slide, i) => {
    out.push(`## Slide ${i + 1}`, '', ...words(read(slide)));
    const slideRels = read(slide.replace(/slides\/(slide\d+\.xml)$/, 'slides/_rels/$1.rels'));
    const notesTarget = [...slideRels.matchAll(/<Relationship\b([^>]*)\/?>/g)]
      .map((r) => r[1] ?? '')
      .find((r) => /\/notesSlide"/.test(r));
    const notesFile = notesTarget && `ppt/${(attr(notesTarget, 'Target') ?? '').replace(/^\.\.\//, '')}`;
    const notes = notesFile ? words(read(notesFile)).filter((l) => !/^\d+$/.test(l)) : [];
    if (notes.length) out.push('', `Speaker notes: ${notes.join(' ')}`);
    out.push('');
  });
  return out.join('\n');
}

const OFFICE = /\.(docx|docm|xlsx|xlsm|pptx|pptm)$/i;
/** Older and other formats macOS's own `textutil` reads. */
const TEXTUTIL = /\.(doc|rtf|odt)$/i;

/** Can `officeText` read this file (by its name)? */
export const isOffice = (name: string) =>
  OFFICE.test(name) || (process.platform === 'darwin' && TEXTUTIL.test(name));

/**
 * The words in a Word, Excel or PowerPoint file, as Markdown-ish plain text; null when it isn't
 * one. Throws (in plain words) when the file can't be read.
 */
export function officeText(file: string, name: string): string | null {
  let text: string;
  if (OFFICE.test(name)) {
    const files = unzip(readFileSync(file));
    const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
    if (ext.startsWith('doc')) {
      const body = files.get('word/document.xml');
      if (!body) throw new Error("it isn't a Word file inside");
      text = wordText(body().toString('utf8'));
    } else if (ext.startsWith('xls')) {
      if (!files.has('xl/workbook.xml')) throw new Error("it isn't an Excel file inside");
      text = excelText(files);
    } else {
      if (!files.has('ppt/presentation.xml')) throw new Error("it isn't a PowerPoint file inside");
      text = slidesText(files);
    }
  } else if (process.platform === 'darwin' && TEXTUTIL.test(name)) {
    const r = spawnSync('/usr/bin/textutil', ['-convert', 'txt', '-stdout', file], {
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    if (r.status !== 0) throw new Error((r.stderr || 'macOS could not read it').trim());
    text = r.stdout;
  } else return null;
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > MAX_TEXT)
    text = `${text.slice(0, MAX_TEXT)}\n\n(… the rest is cut: the file is very long)`;
  return text;
}

// ── Voice notes (heard on this Mac) ─────────────────────────────────────────

/** The voice helper (Apple silicon): the Mac app hands over its path; in development, the local build. */
export function voiceHelper(): string | undefined {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return undefined;
  const candidates = [
    process.env.OFFIVELLE_VOICE_HELPER,
    join(resourcesRoot(), 'apps', 'desktop', 'native', 'voice', '.build', 'release', 'offivelle-voice'),
  ];
  return candidates.find((p): p is string => !!p && existsSync(p));
}

const modelsDir = () => join(paths().home, 'models', 'voice');
/** The speech model is on this Mac already (otherwise the first voice note downloads it, ~0.6 GB). */
export const canHearNow = () => existsSync(join(modelsDir(), 'asr', 'parakeet-ultra', 'config.json'));

let hearing: Promise<unknown> = Promise.resolve();

/** The words in a recording (a voice note). One at a time; throws in plain words. */
export function hear(audio: Buffer, ext: string): Promise<string> {
  const run = () => transcribe(audio, ext);
  const next = hearing.then(run, run);
  hearing = next.catch(() => undefined);
  return next;
}

function transcribe(audio: Buffer, ext: string): Promise<string> {
  const helper = voiceHelper();
  if (!helper) return Promise.reject(new Error("this computer can't turn voice notes into words yet"));
  const dir = mkdtempSync(join(tmpdir(), 'offivelle-voice-'));
  const file = join(dir, `note.${/^[a-z0-9]{1,5}$/i.test(ext) ? ext : 'ogg'}`);
  writeFileSync(file, audio);
  // The first time includes downloading the speech model.
  const limit = canHearNow() ? 3 * 60_000 : 30 * 60_000;
  return new Promise<string>((resolve, reject) => {
    const child = spawn(helper, ['--transcribe', file, '--models', modelsDir()], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let problem = '';
    let text: string | undefined;
    const timer = setTimeout(() => {
      problem = 'it took too long';
      child.kill('SIGKILL');
    }, limit);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      out += chunk;
      let nl = out.indexOf('\n');
      while (nl >= 0) {
        const line = out.slice(0, nl);
        out = out.slice(nl + 1);
        nl = out.indexOf('\n');
        try {
          const msg = JSON.parse(line) as { type?: string; text?: string; message?: string };
          if (msg.type === 'transcript') text = msg.text ?? '';
          else if (msg.type === 'error' && msg.message) problem = msg.message;
        } catch {
          // not ours
        }
      }
    });
    child.stderr.resume();
    const done = (err?: Error) => {
      clearTimeout(timer);
      rmSync(dir, { recursive: true, force: true });
      if (text !== undefined) resolve(text);
      else reject(err ?? new Error(problem || 'the voice helper stopped'));
    };
    child.on('error', done);
    child.on('close', () => done());
  });
}
