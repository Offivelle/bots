import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { cleanClaudeEnv, packaged, paths, REPO_ROOT } from '@offivelle/runtime';

const run = promisify(execFile);

export interface CliInfo {
  installed: boolean;
  version?: string;
  latest?: string;
  updateAvailable?: boolean;
}

/** A Claude model as Claude Code's own /model picker lists it. */
export interface ClaudeModel {
  id: string;
  name: string;
  description?: string;
  /** "main" = current models; "overflow" = older ones still offered. */
  section: string;
  efforts: string[];
}

/** How Claude Code is signed in (from `claude auth status --json`; no email or account ids kept). */
export interface ClaudeAuth {
  loggedIn: boolean;
  /** "claude.ai" = the owner's Claude subscription — the only sign-in agents run on. */
  authMethod?: string;
  /** "pro", "max", … */
  subscriptionType?: string;
  /** Claude Code itself isn't installed. */
  missing?: boolean;
}

export interface ClaudeInfo extends CliInfo {
  auth?: ClaudeAuth;
  models: ClaudeModel[];
  /** Alias → the model it means today, e.g. { opus: "claude-opus-5-5" }. */
  aliases: Record<string, string>;
}

export interface CodexModel {
  id: string;
  name: string;
  efforts: string[];
  defaultEffort?: string;
}

export interface CodexInfo extends CliInfo {
  /** How Codex is signed in. Agents only run on "chatgpt" (the owner's subscription). */
  auth?: 'chatgpt' | 'apikey' | 'none';
  models: CodexModel[];
  /** The owner's own Codex defaults (model and effort in config.toml) — used for "Default". */
  defaults: { model?: string; effort?: string };
}

function parseVersion(text: string): string | undefined {
  return /(\d+\.\d+\.\d+)/.exec(text)?.[1];
}

function newer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}

function claudeHome(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
}

const older = (a: string, b: string) => newer(b, a);

/**
 * The Claude models the owner's Claude Code offers, from the catalog Claude Code keeps fresh
 * itself (~/.claude/cache/model-catalog) — new models appear here when Anthropic publishes them.
 * Only the catalog is read; never anything to do with the login.
 */
export function claudeModels(version?: string): { models: ClaudeModel[]; aliases: Record<string, string> } {
  const dir = join(claudeHome(), 'cache', 'model-catalog');
  let best: { fetchedAt: number; models: Array<Record<string, unknown>> } | null = null;
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const d = JSON.parse(readFileSync(join(dir, name), 'utf8')) as {
          fetchedAt?: number;
          catalog?: { surface?: string; config?: { models?: Array<Record<string, unknown>> } };
        };
        const models = d.catalog?.config?.models;
        if (d.catalog?.surface !== 'cc' || !Array.isArray(models)) continue;
        if (!best || (d.fetchedAt ?? 0) > best.fetchedAt) best = { fetchedAt: d.fetchedAt ?? 0, models };
      } catch {
        // skip unreadable entries
      }
    }
  } catch {
    return { models: [], aliases: {} };
  }
  const models: ClaudeModel[] = [];
  const aliases: Record<string, string> = {};
  for (const m of best?.models ?? []) {
    const id = typeof m.id === 'string' ? m.id : '';
    if (!/^claude-[\w.-]+$/.test(id)) continue;
    const min = typeof m.min_claude_code_version === 'string' ? m.min_claude_code_version : undefined;
    if (min && version && older(version, min)) continue; // needs a newer Claude Code
    const thinking = m.thinking as { effort_options?: Array<{ id?: string }> } | undefined;
    const section = typeof m.section === 'string' ? m.section : 'main';
    models.push({
      id,
      name: typeof m.name === 'string' ? m.name : id,
      ...(typeof m.description === 'string' && m.description ? { description: m.description } : {}),
      section,
      efforts: (thinking?.effort_options ?? []).map((e) => e.id).filter((e): e is string => !!e),
    });
    const short = typeof m.short_name === 'string' ? m.short_name.toLowerCase() : '';
    if (section === 'main' && short && !aliases[short]) aliases[short] = id;
  }
  return { models, aliases };
}

export interface LocalModel {
  id: string;
  /** e.g. "20.9B" */
  size?: string;
  /** Can call tools (agents need this to use their abilities). */
  tools: boolean;
  vision: boolean;
}

export interface OllamaInfo {
  installed: boolean;
  running: boolean;
  models: LocalModel[];
}

/**
 * Where a program is, going by the folders programs are looked for in (the same ones every agent
 * run gets). No other program is started to find out, so it works the same on every system; on
 * Windows the usual endings (.exe, .cmd…) are tried.
 */
export function onPath(
  name: string,
  env: NodeJS.ProcessEnv = cleanClaudeEnv(),
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (/[\\/]/.test(name)) return existsSync(name) ? name : undefined;
  const endings =
    platform === 'win32' ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : [''];
  for (const dir of (env.PATH ?? '').split(platform === 'win32' ? ';' : delimiter).filter(Boolean)) {
    for (const ending of endings) {
      const file = join(dir, `${name}${ending}`);
      if (existsSync(file)) return file;
    }
  }
  return undefined;
}

const ollamaUrl = () => process.env.OFFIVELLE_OLLAMA_URL ?? 'http://127.0.0.1:11434';
let ollamaCache: { at: number; info: OllamaInfo } | null = null;

/** Ollama on this Mac: is it running, and which models are installed (free, offline brains). */
export async function ollamaInfo(fresh = false): Promise<OllamaInfo> {
  if (!fresh && ollamaCache && Date.now() - ollamaCache.at < 30_000) return ollamaCache.info;
  // (On Windows, Ollama's installer puts it in the person's own programs folder and on their path.)
  const installed = !!onPath('ollama');
  let info: OllamaInfo = { installed, running: false, models: [] };
  try {
    const OLLAMA = ollamaUrl();
    const res = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(1500) });
    const tags = (await res.json()) as {
      models?: Array<{ name: string; details?: { parameter_size?: string } }>;
    };
    const models = await Promise.all(
      (tags.models ?? []).slice(0, 30).map(async (m) => {
        let caps: string[] = [];
        try {
          const show = await fetch(`${OLLAMA}/api/show`, {
            method: 'POST',
            body: JSON.stringify({ model: m.name }),
            signal: AbortSignal.timeout(2000),
          });
          caps = ((await show.json()) as { capabilities?: string[] }).capabilities ?? [];
        } catch {
          caps = [];
        }
        return {
          id: m.name,
          ...(m.details?.parameter_size ? { size: m.details.parameter_size } : {}),
          tools: caps.includes('tools'),
          vision: caps.includes('vision'),
        };
      }),
    );
    info = { installed: true, running: true, models };
  } catch {
    // not running
  }
  ollamaCache = { at: Date.now(), info };
  return info;
}

/**
 * The local model an agent runs on: its own choice, else the best installed one that can use
 * tools. A model without tool use is never picked by default: an agent on it can talk but not
 * work (no files, no company tools), which looks like a team that does nothing.
 */
export function pickLocalModel(info: OllamaInfo, wanted?: string): string | undefined {
  if (wanted && wanted !== 'default' && info.models.some((m) => m.id === wanted)) return wanted;
  const capable = info.models.filter((m) => m.tools);
  return (capable.find((m) => m.id.startsWith('gpt-oss')) ?? capable[0])?.id;
}

/**
 * The Codex this app installed itself (setup.ts writes which version into codex/current):
 * its version and its program file, or undefined when the app installed none.
 */
export function ownCodexFile(): { version: string; file: string } | undefined {
  try {
    const root = join(paths().home, 'codex');
    const version = readFileSync(join(root, 'current'), 'utf8').trim();
    if (!/^\d+\.\d+\.\d+[\w.-]*$/.test(version)) return undefined;
    const file = join(root, version, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex');
    return existsSync(file) ? { version, file } : undefined;
  } catch {
    return undefined;
  }
}

export function codexBin(): string {
  if (process.env.OFFIVELLE_CODEX_BIN) return process.env.OFFIVELLE_CODEX_BIN;
  // Windows has no links an ordinary person may make, so there the app's own copy is started by
  // its full path (elsewhere it is linked into a folder on the path every run gets).
  if (process.platform === 'win32') return ownCodexFile()?.file ?? 'codex';
  return 'codex';
}

export function codexHome(): string {
  return process.env.CODEX_HOME ?? join(homedir(), '.codex');
}

let latestCache: { at: number; claude?: string; codex?: string } = { at: 0 };

/** Latest published versions (npm registry), cached for an hour. */
async function latest(): Promise<{ claude?: string; codex?: string }> {
  if (Date.now() - latestCache.at < 60 * 60_000) return latestCache;
  const view = async (pkg: string) => {
    try {
      const res = await fetch(`https://registry.npmjs.org/${pkg}/latest`, {
        signal: AbortSignal.timeout(5000),
      });
      return res.ok ? ((await res.json()) as { version?: string }).version : undefined;
    } catch {
      return undefined;
    }
  };
  const [claude, codex] = await Promise.all([view('@anthropic-ai/claude-code'), view('@openai/codex')]);
  latestCache = { at: Date.now(), claude, codex };
  return latestCache;
}

/**
 * How long a tool gets to answer a small question about itself. Longer on Windows, where a
 * program that was just installed or updated is often scanned by the virus checker first.
 */
const ASK_MS = process.platform === 'win32' ? 20_000 : 8000;

async function cli(bin: string, latestVersion?: string): Promise<CliInfo> {
  try {
    const { stdout } = await run(bin, ['--version'], { timeout: ASK_MS, env: cleanClaudeEnv() });
    const version = parseVersion(stdout);
    return {
      installed: true,
      version,
      latest: latestVersion,
      updateAvailable: !!(version && latestVersion && newer(latestVersion, version)),
    };
  } catch (err) {
    // Too slow to answer is not the same as missing: a program that is there but was stopped for
    // taking too long counts as installed (its version is asked again next time), so nobody is
    // told to install what they have. Any other failure means it cannot be used.
    const tooSlow = (err as { killed?: boolean }).killed === true;
    return { installed: tooSlow && !!onPath(bin), latest: latestVersion };
  }
}

/**
 * The models the owner's Codex offers, from the list Codex itself keeps up to date
 * (`models_cache.json`). Hidden models are left out. No login data is read.
 */
export function codexModels(): CodexModel[] {
  try {
    const cache = JSON.parse(readFileSync(join(codexHome(), 'models_cache.json'), 'utf8')) as {
      models?: Array<{
        slug?: string;
        display_name?: string;
        visibility?: string;
        default_reasoning_level?: string;
        supported_reasoning_levels?: Array<string | { effort?: string }>;
      }>;
    };
    return (cache.models ?? [])
      .filter((m) => m.slug && m.visibility !== 'hide')
      .map((m) => ({
        id: m.slug as string,
        name: m.display_name ?? (m.slug as string),
        efforts: (m.supported_reasoning_levels ?? [])
          .map((r) => (typeof r === 'string' ? r : r.effort))
          .filter((e): e is string => !!e),
        ...(m.default_reasoning_level ? { defaultEffort: m.default_reasoning_level } : {}),
      }));
  } catch {
    return [];
  }
}

/**
 * The model and effort to ask Codex for, checked against what Codex offers this account today.
 * A model that is no longer offered (OpenAI retires and renames them; a config.toml or an agent
 * can name an old one) is dropped, so Codex uses its own default instead of failing every turn
 * with "model is not supported". Effort is kept only where the model in use accepts it. Until
 * Codex has listed its models there is nothing to check against, so the wish passes unchanged.
 */
export function pickCodexModel(
  want: { model?: string; effort?: string },
  offered: CodexModel[],
): { model?: string; effort?: string } {
  if (offered.length === 0) return want;
  const entry = want.model ? offered.find((m) => m.id === want.model) : undefined;
  // With no model named Codex chooses, so an effort must suit whichever it picks.
  const accepts = (effort: string) =>
    entry ? entry.efforts.includes(effort) : offered.every((m) => m.efforts.includes(effort));
  return {
    ...(entry ? { model: entry.id } : {}),
    ...(want.effort && accepts(want.effort) ? { effort: want.effort } : {}),
  };
}

/** `model` and `model_reasoning_effort` from the owner's config.toml (top-level keys only). */
export function codexDefaults(): { model?: string; effort?: string } {
  try {
    const text = readFileSync(join(codexHome(), 'config.toml'), 'utf8');
    const top = text.split(/^\s*\[/m)[0] ?? '';
    const key = (k: string) => new RegExp(`^\\s*${k}\\s*=\\s*"([\\w.-]+)"`, 'm').exec(top)?.[1];
    const model = key('model');
    const effort = key('model_reasoning_effort');
    return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  } catch {
    return {};
  }
}

const authCache = new Map<string, number>();

/** The fields Offivelle Bots keeps from `claude auth status --json`. Anything unreadable = not signed in. */
export function parseClaudeAuth(text: string): ClaudeAuth {
  try {
    const raw = JSON.parse(text) as { loggedIn?: unknown; authMethod?: unknown; subscriptionType?: unknown };
    return {
      loggedIn: raw.loggedIn === true,
      ...(typeof raw.authMethod === 'string' ? { authMethod: raw.authMethod } : {}),
      ...(typeof raw.subscriptionType === 'string' ? { subscriptionType: raw.subscriptionType } : {}),
    };
  } catch {
    return { loggedIn: false };
  }
}

/** Signed in with a Claude subscription (not an Anthropic Console / API account). */
export function onClaudePlan(auth: ClaudeAuth): boolean {
  return auth.loggedIn && auth.authMethod === 'claude.ai';
}

const claudeAuthCache = new Map<string, { at: number; auth: ClaudeAuth }>();

/**
 * `claude auth status --json` — Claude Code's own report of its sign-in (we never read its login
 * files). A subscription sign-in is remembered for 5 minutes; anything else is checked every time.
 */
export async function claudeAuth(command: readonly string[] = ['claude']): Promise<ClaudeAuth> {
  const cacheKey = command.join('\0');
  const cached = claudeAuthCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.auth;
  const [bin = 'claude', ...pre] = command;
  let text = '';
  try {
    const { stdout } = await run(bin, [...pre, 'auth', 'status', '--json'], {
      timeout: ASK_MS,
      env: cleanClaudeEnv(),
    });
    text = stdout;
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return { loggedIn: false, missing: true };
    text = (err as { stdout?: string }).stdout ?? '';
  }
  const auth = parseClaudeAuth(text);
  if (onClaudePlan(auth)) claudeAuthCache.set(cacheKey, { at: Date.now(), auth });
  else claudeAuthCache.delete(cacheKey);
  return auth;
}

/** Forget remembered sign-ins (after the owner signs in or out from the setup screen). */
export function forgetAuth(): void {
  claudeAuthCache.clear();
  authCache.clear();
}

/** `codex login status` — how Codex is signed in. A ChatGPT sign-in is remembered for 5 minutes. */
export async function codexAuth(
  command: readonly string[] = [codexBin()],
): Promise<NonNullable<CodexInfo['auth']>> {
  const cacheKey = command.join('\0');
  if (Date.now() - (authCache.get(cacheKey) ?? 0) < 5 * 60_000) return 'chatgpt';
  const [bin = 'codex', ...pre] = command;
  let text = '';
  try {
    const { stdout, stderr } = await run(bin, [...pre, 'login', 'status'], {
      timeout: ASK_MS,
      env: cleanClaudeEnv(),
    });
    text = `${stdout}${stderr}`;
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    text = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  const auth = /chatgpt/i.test(text) ? 'chatgpt' : /api key/i.test(text) ? 'apikey' : 'none';
  if (auth === 'chatgpt') authCache.set(cacheKey, Date.now());
  else authCache.delete(cacheKey);
  return auth;
}

/** Which agent CLIs are installed, their versions, whether an update is out, and Codex's models. */
export async function systemInfo(): Promise<{
  claude: ClaudeInfo;
  codex: CodexInfo;
  ollama: OllamaInfo;
  /** The Offivelle Bots source checkout (from source only; the desktop app has none). */
  repoRoot?: string;
  /** Running as the desktop app: developer tools (Owner terminal, phone mode) are hidden. */
  packaged: boolean;
}> {
  const l = await latest();
  const [claude, codex, ollama] = await Promise.all([
    cli('claude', l.claude),
    cli(codexBin(), l.codex),
    ollamaInfo(true),
  ]);
  return {
    ollama,
    claude: {
      ...claude,
      ...(claude.installed ? { auth: await claudeAuth() } : {}),
      ...claudeModels(claude.version),
    },
    ...(packaged() ? {} : { repoRoot: REPO_ROOT }),
    packaged: packaged(),
    codex: {
      ...codex,
      ...(codex.installed ? { auth: await codexAuth() } : {}),
      models: codex.installed ? codexModels() : [],
      defaults: codexDefaults(),
    },
  };
}

type UpdateResult = { ok: boolean; output: string; version?: string };

async function updateWith(bin: string, args: string[], check: string): Promise<UpdateResult> {
  try {
    const { stdout, stderr } = await run(bin, args, { timeout: 5 * 60_000, env: cleanClaudeEnv() });
    const after = await cli(check);
    latestCache = { at: 0 };
    return { ok: true, output: `${stdout}${stderr}`.trim().slice(-2000), version: after.version };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message: string };
    return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? e.message}`.trim().slice(-2000) };
  }
}

/** Owner-initiated: `claude update` (the official updater). */
export function updateClaude(): Promise<UpdateResult> {
  return updateWith('claude', ['update'], 'claude');
}

/**
 * Owner-initiated: update Codex the way it was installed. An npm install (global or
 * `--prefix ~/.local`) is updated with npm into the same prefix; anything else is left alone.
 */
export async function updateCodex(): Promise<UpdateResult> {
  let real = '';
  try {
    const found = onPath(codexBin());
    if (!found) throw new Error('not found');
    real = realpathSync(found);
  } catch {
    return { ok: false, output: 'Codex is not installed. Install it with: npm i -g @openai/codex' };
  }
  const m = /^(.*)\/lib\/node_modules\/@openai\/codex\//.exec(real);
  if (!m?.[1]) {
    return {
      ok: false,
      output: `Codex at ${real} wasn't installed with npm — update it the way you installed it.`,
    };
  }
  return updateWith('npm', ['install', '-g', '--prefix', m[1], '@openai/codex@latest'], codexBin());
}
