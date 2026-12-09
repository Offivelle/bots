import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  type FSWatcher,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, normalize, relative } from 'node:path';
import {
  type Automation,
  type AutomationRun,
  type AutomationTrigger,
  describeTrigger,
  SYSTEM_AGENT_ID,
  type UpdateAutomation,
} from '@offivelle/protocol';
import { paths } from '@offivelle/runtime';
import { HttpError } from '../company.ts';
import type { EventLog } from '../event-log.ts';
import type { Hub } from '../hub.ts';
import { splitCommands } from '../policy.ts';
import type { AgentRunner, RunIdentity } from '../runner.ts';
import type { Vault } from '../vault.ts';
import { HELPER } from './helper.ts';
import { runBoxed } from './sandbox.ts';
import { nextRun } from './schedule.ts';

/** A run of an automation calls Offivelle Bots tools as its author, limited to reading apps and memory. */
export type AutomationIdentity = RunIdentity & { automation?: string };

const MAX_FILES = 20;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024;
const RUN_TIMEOUT_MS = 10 * 60_000;
const TEST_TIMEOUT_MS = 2 * 60_000;
/** After this many failures in a row, a scheduled automation pauses itself. */
const FAILURE_STREAK = 3;
const TICK_MS = 30_000;
/** Programs a script may start with (the owner sees the full command when approving). */
const RUNNERS = new Set(['node', 'python3', 'python', 'bash', 'sh', 'zsh', 'deno', 'bun', 'ruby', 'perl']);

export interface Proposal {
  name: string;
  description: string;
  /** Script files, relative to the agent's folder. */
  files: string[];
  command: string;
  trigger: AutomationTrigger;
  internet?: boolean;
  saveTo?: string;
  notify?: 'always' | 'failures';
  taskId?: string;
}

const newId = () => `auto-${randomBytes(3).toString('hex')}`;
const localDate = (ts: number) => new Date(ts).toLocaleDateString('sv');
const localTime = (ts: number) =>
  new Date(ts).toLocaleTimeString('sv', { hour: '2-digit', minute: '2-digit' }).replace(':', '.');

/** "Reports/Weekly {date}.md" → "Reports/Weekly 2026-10-06.md" (always inside the vault, always .md). */
export function notePath(template: string, name: string, ts: number): string {
  let p = template
    .replace(/\{date\}/g, localDate(ts))
    .replace(/\{time\}/g, localTime(ts))
    .replace(/\{name\}/g, name)
    .replace(/\\/g, '/')
    .replace(/[<>:"|?*]/g, '-')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/');
  if (!p) p = `Automations/${name}/${localDate(ts)}`;
  return p.endsWith('.md') ? p : `${p}.md`;
}

/** The command split into words, refusing shell tricks: one program from the allowed list, plain arguments. */
export function parseCommand(command: string): string[] {
  const words = splitCommands(command);
  if (words.length !== 1) throw new HttpError(400, 'one command only (no ;, &&, | or redirects)');
  const argv = words[0] ?? [];
  const [program] = argv;
  if (!program || !RUNNERS.has(program)) {
    throw new HttpError(400, `start with one of: ${[...RUNNERS].join(', ')} (e.g. "node report.mjs")`);
  }
  if (argv.some((a) => /[`$<>]/.test(a))) throw new HttpError(400, 'plain arguments only');
  return argv;
}

/**
 * The company's automations: proposals waiting for the owner, the scheduler, file and webhook
 * triggers, and runs in a box. Every run uses no AI at all; its output goes to the vault.
 */
export class Automations {
  private timer?: NodeJS.Timeout;
  private readonly running = new Set<string>();
  private readonly watchers = new Map<string, FSWatcher>();

  constructor(
    private readonly log: EventLog,
    private readonly hub: Hub,
    private readonly runner: AgentRunner,
    private readonly vault?: Vault,
  ) {}

  private get state() {
    return this.log.state;
  }

  private dir(id: string) {
    return join(paths().home, 'automations', id.replace(/[^\w-]/g, ''));
  }

  get(id: string): Automation {
    const a = this.state.automations[id];
    if (!a) throw new HttpError(404, `no automation "${id}"`);
    return a;
  }

  private save(a: Automation, text?: string) {
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'world.changed',
        agentId: SYSTEM_AGENT_ID,
        ...(text ? { text } : {}),
        data: { change: { op: 'automation.upsert', automation: { ...a, updatedAt: Date.now() } } },
      }),
    );
  }

  /** Where an agent keeps its files (home folder, or its project worktree as well). */
  private agentFolders(agentId: string): string[] {
    const home = join(paths().home, 'workspaces', agentId);
    const tree = join(paths().home, 'worktrees', agentId);
    return [home, ...(existsSync(tree) ? [tree] : [])];
  }

  /** Read the script files an agent points at (inside its own folders only, or a given folder). */
  private collect(
    agentId: string,
    files: string[],
    roots = this.agentFolders(agentId),
  ): Array<{ path: string; from: string; bytes: number; sha256: string }> {
    if (files.length === 0) throw new HttpError(400, 'list the script files (relative to your folder)');
    if (files.length > MAX_FILES) throw new HttpError(400, `at most ${MAX_FILES} files`);
    let total = 0;
    return files.map((f) => {
      const rel = normalize(f).replace(/^(\.\/)+/, '');
      if (isAbsolute(f) && !roots.some((r) => !relative(r, f).startsWith('..'))) {
        throw new HttpError(400, `${f} is outside your folder`);
      }
      const root = roots.find((r) => existsSync(isAbsolute(f) ? f : join(r, rel)));
      if (!root) throw new HttpError(404, `no file ${f} in your folder`);
      const from = isAbsolute(f) ? f : join(root, rel);
      const inside = relative(root, from);
      if (inside.startsWith('..') || isAbsolute(inside))
        throw new HttpError(400, `${f} is outside your folder`);
      const st = statSync(from);
      if (!st.isFile()) throw new HttpError(400, `${f} is not a file`);
      if (st.size > MAX_FILE_BYTES) throw new HttpError(400, `${f} is larger than 256 KB`);
      total += st.size;
      if (total > MAX_TOTAL_BYTES) throw new HttpError(400, 'the files add up to more than 1 MB');
      const sha256 = createHash('sha256').update(readFileSync(from)).digest('hex');
      return { path: inside, from, bytes: st.size, sha256 };
    });
  }

  /** Copy the approved files into a fresh run folder, checking each is exactly what was approved. */
  private stage(a: Automation, runDir: string, approvedDir: string) {
    rmSync(runDir, { recursive: true, force: true });
    mkdirSync(runDir, { recursive: true });
    for (const f of a.files) {
      const src = join(approvedDir, f.path);
      const data = readFileSync(src);
      if (createHash('sha256').update(data).digest('hex') !== f.sha256) {
        throw new Error(`${f.path} changed since the owner approved it`);
      }
      mkdirSync(dirname(join(runDir, f.path)), { recursive: true });
      writeFileSync(join(runDir, f.path), data);
    }
    // ./offivelle.mjs; scripts written before the rename import ./myworld.mjs, so both are there.
    for (const name of ['offivelle.mjs', 'myworld.mjs']) writeFileSync(join(runDir, name), HELPER);
  }

  private env(
    identity: AutomationIdentity,
    extra: Record<string, string> = {},
  ): { env: Record<string, string>; token?: string } {
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: process.env.HOME ?? '',
      LANG: process.env.LANG ?? 'en_US.UTF-8',
      TMPDIR: process.env.TMPDIR ?? '/tmp',
      TZ: Intl.DateTimeFormat().resolvedOptions().timeZone,
      // The company vault, to read (Journal/, Deliverables/, Memory/…); writes go through the output.
      ...(this.vault ? { OFFIVELLE_VAULT: this.vault.root } : {}),
      ...extra,
    };
    if (!this.runner.mcpUrl) return { env };
    const token = this.runner.tokens.issue(identity);
    return { env: { ...env, OFFIVELLE_MCP_URL: this.runner.mcpUrl, OFFIVELLE_RUN_TOKEN: token }, token };
  }

  /** An agent tries a script in the same box an automation runs in (nothing is saved). */
  async test(
    agentId: string,
    input: { files: string[]; command: string; internet?: boolean; input?: string },
  ): Promise<{ ok: boolean; output: string; ms: number; outside: boolean }> {
    const argv = parseCommand(input.command);
    const files = this.collect(agentId, input.files);
    const runDir = join(paths().home, 'automations', `test-${agentId}`);
    rmSync(runDir, { recursive: true, force: true });
    mkdirSync(runDir, { recursive: true });
    for (const f of files) {
      mkdirSync(dirname(join(runDir, f.path)), { recursive: true });
      copyFileSync(f.from, join(runDir, f.path));
    }
    // ./offivelle.mjs; scripts written before the rename import ./myworld.mjs, so both are there.
    for (const name of ['offivelle.mjs', 'myworld.mjs']) writeFileSync(join(runDir, name), HELPER);
    const identity: AutomationIdentity = { agentId, runId: `auto-test-${Date.now()}`, automation: 'test' };
    let extra: Record<string, string> = {};
    if (input.input) {
      writeFileSync(join(runDir, 'input.txt'), input.input);
      extra = { OFFIVELLE_INPUT_FILE: join(runDir, 'input.txt') };
    }
    const { env, token } = this.env(identity, extra);
    try {
      const r = await runBoxed({
        argv,
        cwd: runDir,
        env,
        internet: !!input.internet,
        ...(input.input ? { stdin: input.input } : {}),
        timeoutMs: TEST_TIMEOUT_MS,
      });
      const output = r.ok
        ? r.stdout
        : `${r.timedOut ? 'Timed out. ' : ''}Exit code ${r.code}.\n${r.stderr}\n${r.stdout}`;
      return { ok: r.ok, output: output.trim().slice(0, 20_000), ms: r.ms, outside: !!identity.tainted };
    } finally {
      if (token) this.runner.tokens.revoke(token);
      rmSync(runDir, { recursive: true, force: true });
    }
  }

  /**
   * An agent asks to make its script an automation (or a template brings one, from its own
   * folder); the owner approves the exact files.
   */
  propose(agentId: string, p: Proposal, from?: string): Automation {
    parseCommand(p.command);
    const files = this.collect(agentId, p.files, from ? [from] : undefined);
    const waiting = Object.values(this.state.automations).filter((a) => a.status === 'proposed').length;
    if (waiting >= 10) throw new HttpError(429, 'ten automations are already waiting for the owner');
    const id = newId();
    const approved = join(this.dir(id), 'approved');
    for (const f of files) {
      mkdirSync(dirname(join(approved, f.path)), { recursive: true });
      copyFileSync(f.from, join(approved, f.path));
      chmodSync(join(approved, f.path), 0o444);
    }
    const now = Date.now();
    const automation: Automation = {
      id,
      name: p.name.trim().slice(0, 80) || 'Automation',
      description: p.description.trim().slice(0, 2000),
      agentId,
      trigger: p.trigger,
      command: p.command.trim(),
      files: files.map(({ path, sha256, bytes }) => ({ path, sha256, bytes })),
      internet: !!p.internet,
      ...(p.saveTo ? { saveTo: p.saveTo.slice(0, 200) } : {}),
      notify: p.notify ?? 'always',
      status: 'proposed',
      runs: 0,
      failures: 0,
      ...(p.taskId ? { taskId: p.taskId } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.save(automation, `New automation proposed: ${automation.name}`);
    return automation;
  }

  /** The owner said yes (or no) to a proposal. */
  decide(id: string, approve: boolean): Automation {
    const a = this.get(id);
    if (a.status !== 'proposed') return a;
    if (!approve) {
      const next: Automation = { ...a, status: 'declined' };
      this.save(next);
      rmSync(join(this.dir(id), 'approved'), { recursive: true, force: true });
      return next;
    }
    const next: Automation = { ...a, status: 'on', ...this.schedule(a) };
    this.save(next, `Automation on: ${a.name} — ${describeTrigger(a.trigger)}`);
    this.arm(next);
    return next;
  }

  private schedule(a: Automation, after = Date.now()): { nextAt?: number } {
    const at = nextRun(a.trigger, new Date(after));
    return at ? { nextAt: at } : {};
  }

  update(id: string, patch: UpdateAutomation): Automation {
    const a = this.get(id);
    if (a.status === 'proposed' || a.status === 'declined') throw new HttpError(409, `it is ${a.status}`);
    const next: Automation = {
      ...a,
      ...(patch.trigger ? { trigger: patch.trigger } : {}),
      ...(patch.notify ? { notify: patch.notify } : {}),
      ...(patch.saveTo !== undefined ? { saveTo: patch.saveTo } : {}),
      ...(patch.status ? { status: patch.status } : {}),
    };
    if (next.status === 'on') {
      next.pausedWhy = undefined;
      next.nextAt = this.schedule(next).nextAt;
      if (patch.status === 'on') next.failures = 0;
    } else next.nextAt = undefined;
    this.save(next);
    this.arm(next);
    return next;
  }

  remove(id: string): void {
    const a = this.get(id);
    this.watchers.get(id)?.close();
    this.watchers.delete(id);
    rmSync(this.dir(id), { recursive: true, force: true });
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'world.changed',
        agentId: SYSTEM_AGENT_ID,
        text: `Automation removed: ${a.name}`,
        data: { change: { op: 'automation.remove', automationId: id } },
      }),
    );
  }

  /** The approved files, for the owner to read. */
  files(id: string): Array<{ path: string; content: string }> {
    const a = this.get(id);
    const approved = join(this.dir(id), 'approved');
    return a.files.map((f) => {
      let content = '';
      try {
        content = readFileSync(join(approved, f.path), 'utf8');
      } catch {
        content = '(missing)';
      }
      return { path: f.path, content };
    });
  }

  // ── Triggers ─────────────────────────────────────────────────────────────

  /** The private address that runs a webhook automation (secret in the path). */
  webhookSecret(id: string): string {
    const file = join(this.dir(id), 'webhook-secret');
    if (!existsSync(file)) {
      mkdirSync(this.dir(id), { recursive: true });
      writeFileSync(file, randomBytes(18).toString('base64url'), { mode: 0o600 });
    }
    return readFileSync(file, 'utf8').trim();
  }

  checkWebhook(id: string, secret: string): boolean {
    const a = this.state.automations[id];
    if (a?.trigger.kind !== 'webhook' || a.status !== 'on') return false;
    const want = Buffer.from(this.webhookSecret(id));
    const got = Buffer.from(secret);
    return want.length === got.length && timingSafeEqual(want, got);
  }

  inboxDir(id: string): string {
    const d = join(this.dir(id), 'inbox');
    mkdirSync(d, { recursive: true });
    return d;
  }

  /** Start or stop the file watcher to match the automation's state. */
  private arm(a: Automation) {
    const watching = this.watchers.get(a.id);
    const want = a.status === 'on' && a.trigger.kind === 'file';
    if (!want) {
      watching?.close();
      this.watchers.delete(a.id);
      return;
    }
    if (watching) return;
    const inbox = this.inboxDir(a.id);
    let debounce: NodeJS.Timeout | undefined;
    const w = watch(inbox, () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => void this.takeInbox(a.id), 1500);
    });
    w.on('error', () => undefined);
    this.watchers.set(a.id, w);
  }

  /** Run once per file that arrived, oldest first; done files move to "done/". */
  private async takeInbox(id: string) {
    const inbox = this.inboxDir(id);
    const files = readdirSync(inbox, { withFileTypes: true })
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => join(inbox, e.name))
      .sort((x, y) => statSync(x).mtimeMs - statSync(y).mtimeMs);
    for (const file of files.slice(0, 20)) {
      const done = join(this.dir(id), 'done');
      mkdirSync(done, { recursive: true });
      const moved = join(done, `${Date.now()}-${basename(file)}`);
      renameSync(file, moved);
      await this.run(id, 'file', { file: moved });
    }
  }

  /** Start the clock (and file watchers). Missed scheduled runs (the Mac was asleep) run once. */
  start(): void {
    for (const a of Object.values(this.state.automations)) {
      if (a.status === 'on') this.arm(a);
    }
    const tick = () => {
      if (this.state.killswitch || this.state.paused) return;
      const now = Date.now();
      for (const a of Object.values(this.state.automations)) {
        if (a.status !== 'on' || a.trigger.kind !== 'schedule') continue;
        if (!a.nextAt) {
          this.save({ ...a, ...this.schedule(a) });
          continue;
        }
        if (a.nextAt <= now) void this.run(a.id, 'schedule');
      }
    };
    this.timer = setInterval(tick, TICK_MS);
    this.timer.unref?.();
    setTimeout(tick, 2000).unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
  }

  // ── Running ──────────────────────────────────────────────────────────────

  async run(
    id: string,
    by: AutomationRun['by'],
    input: { file?: string; body?: string } = {},
  ): Promise<AutomationRun> {
    const a = this.get(id);
    if (a.status === 'proposed' || a.status === 'declined')
      throw new HttpError(409, `${a.name} isn't approved`);
    if (this.state.killswitch) throw new HttpError(423, 'Everything is stopped (kill switch)');
    if (this.running.has(id)) throw new HttpError(409, `${a.name} is already running`);
    this.running.add(id);
    // Move the schedule on first, so a slow run never starts twice.
    if (by === 'schedule') this.save({ ...a, ...this.schedule(a) });
    const runDir = join(this.dir(id), 'run');
    const identity: AutomationIdentity = {
      agentId: a.agentId,
      runId: `auto-${id}-${a.runs + 1}`,
      automation: id,
    };
    let result: AutomationRun;
    let token: string | undefined;
    try {
      this.stage(a, runDir, join(this.dir(id), 'approved'));
      const extra: Record<string, string> = {};
      if (input.file) {
        const local = join(runDir, `input-${basename(input.file)}`);
        copyFileSync(input.file, local);
        extra.OFFIVELLE_INPUT_FILE = local;
      } else if (input.body !== undefined) {
        writeFileSync(join(runDir, 'input.txt'), input.body);
        extra.OFFIVELLE_INPUT_FILE = join(runDir, 'input.txt');
      }
      const prepared = this.env(identity, extra);
      token = prepared.token;
      const r = await runBoxed({
        argv: parseCommand(a.command),
        cwd: runDir,
        env: prepared.env,
        internet: a.internet,
        ...(input.body !== undefined ? { stdin: input.body } : {}),
        timeoutMs: RUN_TIMEOUT_MS,
      });
      const now = Date.now();
      let note: string | undefined;
      const output = r.stdout.trim();
      if (r.ok && output && this.vault) {
        const path = notePath(a.saveTo ?? `Automations/${a.name}/{date} {time}`, a.name, now);
        const outside = !!identity.tainted;
        const front = [
          '---',
          'type: automation',
          `automation: ${JSON.stringify(a.name)}`,
          `date: ${localDate(now)}`,
          `by: ${JSON.stringify(by)}`,
          // Notes made from outside content stay fenced when agents read them later.
          ...(outside ? ['source: "outside"'] : []),
          '---',
          '',
        ].join('\n');
        try {
          await this.vault.create(path, `${front}${output}\n`, `Automation: ${a.name}`);
          note = path;
        } catch {
          // the note exists already (two runs in one minute): keep the output in the preview
        }
      }
      const preview = (
        r.ok
          ? output
          : `${r.timedOut ? 'Timed out after 10 minutes. ' : ''}${r.stderr || output || `exit code ${r.code}`}`
      )
        .slice(0, 600)
        .trim();
      result = {
        at: now,
        ok: r.ok,
        ms: r.ms,
        by,
        ...(note ? { note } : {}),
        ...(preview ? { preview } : {}),
      };
    } catch (err) {
      result = { at: Date.now(), ok: false, ms: 0, by, preview: (err as Error).message.slice(0, 600) };
    } finally {
      if (token) this.runner.tokens.revoke(token);
      this.running.delete(id);
    }
    const latest = this.state.automations[id] ?? a;
    const failures = result.ok ? 0 : latest.failures + 1;
    const pause = !result.ok && failures >= FAILURE_STREAK && latest.trigger.kind !== 'manual';
    this.save(
      {
        ...latest,
        lastRun: result,
        runs: latest.runs + 1,
        failures,
        ...(pause
          ? { status: 'paused' as const, pausedWhy: `Failed ${failures} times in a row`, nextAt: undefined }
          : {}),
      },
      latest.notify === 'always' || !result.ok
        ? `${result.ok ? '🤖' : '⚠️'} ${latest.name} ${result.ok ? 'ran' : 'failed'} (${(result.ms / 1000).toFixed(1)} s, no AI)${pause ? ' — paused after repeated failures' : ''}`
        : undefined,
    );
    return result;
  }
}
