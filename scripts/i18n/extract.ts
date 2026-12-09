/**
 * `pnpm i18n` — every text the app shows through t() / tp(), and what each language still lacks.
 *   → apps/web/src/i18n/keys.json (all texts, sorted), and a table of what's missing
 *   pnpm i18n --missing <code>   writes apps/web/src/i18n/missing-<code>.json to translate
 *   pnpm i18n --check            changes nothing; fails if the list is out of date, a language
 *                                misses a text, or a translation lost a placeholder (for CI)
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { AGENT_MODELS, HANDS, NO_BOX, TOOL_TIERS } from '../../packages/protocol/src/index.ts';
import { REPO_ROOT } from '../../packages/runtime/src/index.ts';

const SRC = join(REPO_ROOT, 'apps/web/src');
const I18N = join(SRC, 'i18n');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'i18n' ? [] : files(path);
    return /\.(tsx?|ts)$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
  });
}

/** Reads one string literal at `i` ('…', "…" or `…` without ${}); returns its text and end. */
function literal(code: string, i: number): { text: string; end: number } | null {
  const quote = code[i];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let out = '';
  for (let j = i + 1; j < code.length; j++) {
    const c = code[j];
    if (c === '\\') {
      const next = code[j + 1] ?? '';
      out += next === 'n' ? '\n' : next === 't' ? '\t' : next;
      j++;
    } else if (c === quote) {
      return { text: out, end: j + 1 };
    } else if (quote === '`' && c === '$' && code[j + 1] === '{') {
      return null; // built from pieces: not a fixed text
    } else {
      out += c;
    }
  }
  return null;
}

const skipSpace = (code: string, i: number) => {
  let j = i;
  while (/\s/.test(code[j] ?? '')) j++;
  return j;
};

/** Every t('…') and tp(n, '…', '…') in a file, with where it is. */
export function textsIn(code: string): Array<{ key: string; at: number }> {
  const out: Array<{ key: string; at: number }> = [];
  const call = /(?<![\w.$])(tp|tx|tr|t)\(/g;
  for (let m = call.exec(code); m; m = call.exec(code)) {
    let i = m.index + m[0].length;
    if (m[1] === 'tp') {
      // Skip the count: up to the first comma at this depth.
      let depth = 0;
      for (; i < code.length; i++) {
        const c = code[i];
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') depth--;
        else if (c === ',' && depth === 0) break;
      }
      i = skipSpace(code, i + 1);
      const one = literal(code, i);
      if (!one) continue;
      i = skipSpace(code, one.end);
      if (code[i] !== ',') continue;
      const other = literal(code, skipSpace(code, i + 1));
      if (!other) continue;
      out.push({ key: `${one.text}|${other.text}`, at: m.index });
    } else {
      const one = literal(code, skipSpace(code, i));
      if (one) out.push({ key: one.text, at: m.index });
    }
  }
  return out;
}

const holes = (text: string, without?: string) =>
  [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))]
    .filter((h) => h !== without)
    .sort()
    .join(',');

/**
 * What's wrong in a language file: a {placeholder} lost or renamed, a plural without "other",
 * an empty text. (The words themselves are for a native speaker to judge.)
 */
export function check(have: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(have)) {
    const plural = key.includes('|') && key.includes('{n}');
    if (plural) {
      if (!value || typeof value !== 'object') {
        out.push(`"${key}": needs plural forms ({ one, other, … })`);
        continue;
      }
      const forms = value as Record<string, unknown>;
      if (typeof forms.other !== 'string') out.push(`"${key}": no "other" form`);
      const [, other = ''] = key.split('|');
      for (const [form, text] of Object.entries(forms)) {
        // {n} may be left out (e.g. "une tâche"); every other placeholder must stay.
        if (typeof text !== 'string' || !text.trim()) out.push(`"${key}" ${form}: empty`);
        else if (holes(text, 'n') !== holes(other, 'n')) out.push(`"${key}" ${form}: placeholders differ`);
      }
    } else if (typeof value !== 'string' || !value.trim()) {
      out.push(`"${key}": empty`);
    } else if (holes(value) !== holes(key)) {
      out.push(`"${key}": placeholders ${holes(key) || 'none'} → ${holes(value) || 'none'}`);
    }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const keys = new Map<string, string>();
  for (const file of files(SRC)) {
    const code = readFileSync(file, 'utf8');
    for (const { key, at } of textsIn(code)) {
      if (!keys.has(key)) keys.set(key, `${relative(SRC, file)}:${code.slice(0, at).split('\n').length}`);
    }
  }
  // Shown on screen but kept outside the web app (shared definitions, data files): the web app
  // translates them where shown with t(value).
  const starter = JSON.parse(readFileSync(join(REPO_ROOT, 'world/starter-jobs.json'), 'utf8')) as Array<{
    title: string;
  }>;
  const outside: Array<[string, string]> = [
    ...HANDS.flatMap((h) => [h.name, h.verb].map((s): [string, string] => [s, 'protocol/hands.ts'])),
    ...Object.values(TOOL_TIERS).flatMap((x) =>
      [x.label, x.blurb].map((s): [string, string] => [s, 'protocol/company.ts']),
    ),
    ...Object.values(AGENT_MODELS).flatMap((x) =>
      [x.label, x.blurb].map((s): [string, string] => [s, 'protocol/company.ts']),
    ),
    ...starter.map((j): [string, string] => [j.title, 'world/starter-jobs.json']),
    ...Object.values(NO_BOX).map((s): [string, string] => [s, 'protocol/library.ts']),
  ];
  for (const [text, from] of outside) if (!keys.has(text)) keys.set(text, from);
  const sorted = [...keys.keys()].sort();
  const checking = process.argv.includes('--check');
  let wrong = 0;
  const list = `${JSON.stringify(sorted, null, 2)}\n`;
  if (checking) {
    if (readFileSync(join(I18N, 'keys.json'), 'utf8') !== list) {
      wrong += 1;
      console.log('✗ apps/web/src/i18n/keys.json is out of date: run `pnpm i18n` and commit it');
    } else console.log(`· ${sorted.length} texts, the list is up to date`);
  } else {
    writeFileSync(join(I18N, 'keys.json'), list);
    console.log(`· ${sorted.length} texts → apps/web/src/i18n/keys.json`);
  }
  // --context <file>: where each text is used (for translators of short, ambiguous texts).
  const ctx = process.argv.indexOf('--context');
  const ctxFile = ctx >= 0 ? process.argv[ctx + 1] : undefined;
  if (ctxFile) {
    writeFileSync(
      ctxFile,
      `${JSON.stringify(Object.fromEntries(sorted.map((k) => [k, keys.get(k)])), null, 2)}\n`,
    );
    console.log(`  where each is used → ${ctxFile}`);
  }
  const want = process.argv.indexOf('--missing');
  for (const name of readdirSync(join(I18N, 'locales'))
    .filter((n) => n.endsWith('.json'))
    .sort()) {
    const code = name.replace('.json', '');
    const have = JSON.parse(readFileSync(join(I18N, 'locales', name), 'utf8')) as Record<string, unknown>;
    const missing = sorted.filter((k) => !(k in have));
    const unused = Object.keys(have).filter((k) => !keys.has(k));
    console.log(
      `  ${code.padEnd(3)} ${String(sorted.length - missing.length).padStart(5)} / ${sorted.length}${missing.length ? `  · ${missing.length} missing` : ''}${unused.length ? `  · ${unused.length} unused` : ''}`,
    );
    const problems = check(have);
    for (const p of problems.slice(0, 8)) console.log(`    ✗ ${p}`);
    if (problems.length > 8) console.log(`    ✗ … and ${problems.length - 8} more`);
    wrong += missing.length + problems.length;
    if (want >= 0 && process.argv[want + 1] === code && missing.length) {
      writeFileSync(join(I18N, `missing-${code}.json`), `${JSON.stringify(missing, null, 2)}\n`);
      console.log(`    → apps/web/src/i18n/missing-${code}.json`);
    }
  }
  if (checking && wrong) {
    console.log('✗ the translations are not complete (see above)');
    process.exit(1);
  }
}
