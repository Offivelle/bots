/**
 * Offivelle Bots in the owner's language. The English text stays in the code, as written:
 *   t('Talk to {name}', { name })            → "Hablar con Mia"
 *   tp(n, '{n} task', '{n} tasks')            → "3 tareas" (each language's own plural forms)
 * Call t() where text is shown (in a component), never at module level: the language loads first
 * thing at start, after modules are read. Texts in module-level lists are marked tx('…').
 * Each language is one file, locales/<code>.json: { "Talk to {name}": "Hablar con {name}", … }, with
 * plurals as { "one": …, "few": …, "many": …, "other": … } under the key "<one>|<other>".
 * Anything not translated yet shows in English. `pnpm i18n` lists what each language is missing.
 * Only the chosen language is downloaded.
 */

export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'pt', name: 'Português' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'ar', name: 'العربية', rtl: true },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'id', name: 'Bahasa Indonesia' },
  { code: 'ja', name: '日本語' },
  { code: 'zh', name: '简体中文' },
  { code: 'ru', name: 'Русский' },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]['code'];
type Plural = Partial<Record<Intl.LDMLPluralRule, string>>;
type Messages = Record<string, string | Plural>;

const KEY = 'mw-language';
// The website (src/site) is English only: its build carries no other languages.
const loaders: Record<string, () => Promise<{ default: Messages }>> =
  import.meta.env.MODE === 'site' ? {} : import.meta.glob<{ default: Messages }>('./locales/*.json');

let lang: LanguageCode = 'en';
let messages: Messages = {};
let plurals = new Intl.PluralRules('en');
let numbers = new Intl.NumberFormat('en');

const known = (code: string): LanguageCode | null => {
  const base = code.toLowerCase().split('-')[0] ?? '';
  return (LANGUAGES.find((l) => l.code === base)?.code as LanguageCode | undefined) ?? null;
};

/** The owner's choice ("auto" follows this computer's languages). */
export function languageSetting(): LanguageCode | 'auto' {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && (saved === 'auto' || known(saved))) return saved as LanguageCode | 'auto';
  } catch {
    // no storage: automatic
  }
  return 'auto';
}

/** The language the app shows. */
export function language(): LanguageCode {
  return lang;
}

function resolve(setting: LanguageCode | 'auto'): LanguageCode {
  if (setting !== 'auto') return setting;
  for (const l of navigator.languages ?? [navigator.language]) {
    const hit = known(l);
    if (hit) return hit;
  }
  return 'en';
}

/** Uses these words for this language (startI18n does it; tests too). */
export function applyLanguage(code: LanguageCode, words: Messages): void {
  lang = code;
  messages = words;
  plurals = new Intl.PluralRules(code);
  numbers = new Intl.NumberFormat(code);
}

/**
 * The computer Offivelle Bots runs on. The texts are written for a Mac ("on this Mac"); on
 * Windows and Linux the same texts say "PC", in every language (translations keep the word Mac).
 */
let onMac = true;
export function setComputer(platform: string | undefined): void {
  if (platform) onMac = platform === 'darwin';
}
/** The word is swapped in the sentence itself, before names are filled in (an agent may be called Mac). */
const forThisComputer = (text: string) => (onMac ? text : text.replace(/\bMac\b/g, 'PC'));

/** Which computer the app runs on: the desktop app knows; in a browser the daemon says; else a guess. */
async function findComputer(): Promise<void> {
  const desktop = (window as { offivelle?: { platform?: string } }).offivelle?.platform;
  if (desktop) return setComputer(desktop);
  setComputer(/Mac|iPhone|iPad/.test(navigator.platform ?? '') ? 'darwin' : 'other');
  if (import.meta.env.MODE === 'site' || import.meta.env.MODE === 'demo') return;
  try {
    const res = await fetch('/v1/health', { signal: AbortSignal.timeout(1500) });
    setComputer(((await res.json()) as { platform?: string }).platform);
  } catch {
    // not reachable yet: the guess stays
  }
}

/** Before the first render: the chosen language's words, its direction and number style. */
export async function startI18n(): Promise<void> {
  await findComputer();
  const code = resolve(languageSetting());
  const load = loaders[`./locales/${code}.json`];
  let words: Messages = {};
  if (code !== 'en' && load) {
    try {
      words = (await load()).default;
    } catch {
      // not downloadable: English
    }
  }
  applyLanguage(Object.keys(words).length || code === 'en' ? code : 'en', words);
  document.documentElement.lang = lang;
  document.documentElement.dir = LANGUAGES.find((l) => l.code === lang && 'rtl' in l) ? 'rtl' : 'ltr';
}

/** Settings → Appearance → Language: saved, then the app opens again in it. */
export function setLanguage(setting: LanguageCode | 'auto'): void {
  try {
    localStorage.setItem(KEY, setting);
  } catch {
    // not remembered
  }
  window.location.reload();
}

function fill(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = vars[name];
    if (v === undefined) return whole;
    return typeof v === 'number' ? numbers.format(v) : v;
  });
}

/**
 * Marks a text kept in a list or table (module level runs before the language is loaded): the
 * list keeps English, and t(value) translates it where it's shown. `pnpm i18n` finds it.
 */
export const tx = (text: string): string => text;

/** The text in the owner's language, with {names} filled in. */
export function t(text: string, vars?: Record<string, string | number>): string {
  const m = messages[text];
  return fill(forThisComputer(typeof m === 'string' && m ? m : text), vars);
}

/** A count with the right plural form in every language ({n} is the number). */
export function tp(n: number, one: string, other: string, vars?: Record<string, string | number>): string {
  const m = messages[`${one}|${other}`];
  const form = m && typeof m === 'object' ? (m[plurals.select(n)] ?? m.other) : n === 1 ? one : other;
  return fill(forThisComputer(form || (n === 1 ? one : other)), { n, ...vars });
}
