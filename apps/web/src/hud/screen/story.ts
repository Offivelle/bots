import type { AgentEvent, PlanItem, Receipt } from '@offivelle/protocol';
import { t } from '../../i18n/index.ts';
import { receiptWords } from '../format.ts';

/**
 * What an agent did, as steps a person without any technical knowledge can follow:
 * "Writing index.html", "Searching the web for …", "Asking you to approve a hire".
 * The technical line (the tool and what it was given) is kept beside each step for
 * "Show the real thing".
 */
export interface Step {
  id: string;
  /** `now`: in progress. `waiting`: it is the owner's turn. */
  state: 'done' | 'now' | 'failed' | 'waiting';
  text: string;
  /** The technical original, e.g. "Bash · pnpm test". */
  real?: string;
  /** The tool call's id: more about this step can be asked for with it. */
  useId?: string;
  /** What the agent said just before doing this, in its own words. */
  why?: string;
  /** This step is a job's receipt: the files it changed, which can be put back. */
  receipt?: Receipt;
  /** The receipt's changes were taken back since. */
  undone?: boolean;
  at: number;
  /** How many times in a row (the same step repeated is shown once). */
  times: number;
}

/** A file's own name, without the folders in front. */
export function fileName(path: string): string {
  return path.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? path;
}

const first = (text: string, max = 90) => {
  const line =
    text
      .replace(/[*_`#>]/g, '')
      .trim()
      .split('\n')[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** What a command on the computer is for, when its beginning says so. */
function commandPhrase(command: string): string {
  const c = command.trim();
  if (
    /\b(vitest|jest|pytest|mocha|playwright test)\b|\b(npm|pnpm|yarn|bun) (run )?test\b|\bgo test\b|\bcargo test\b/.test(
      c,
    )
  )
    return t('Running the tests, to check the work');
  if (
    /\b(npm|pnpm|yarn|bun) (install|add|i)\b|\bpip3? install\b|\buv (add|sync|pip)\b|\bbrew install\b/.test(c)
  )
    return t('Installing what the project needs');
  if (/\bgit commit\b/.test(c)) return t('Saving a version of the work');
  if (/\bgit push\b/.test(c)) return t('Sending the work to the shared copy');
  if (/\bgit (pull|fetch|clone)\b/.test(c)) return t('Getting the latest copy of the project');
  if (/\bgit (status|diff|log|show|branch)\b/.test(c)) return t('Checking what has changed');
  if (
    /\b(npm|pnpm|yarn|bun) (run )?(dev|start|serve|preview)\b|\bvite\b(?! build)|\bnext dev\b|http\.server/.test(
      c,
    )
  )
    return t('Starting a preview of the result');
  if (/\b(npm|pnpm|yarn|bun) (run )?build\b|\bvite build\b|\btsc\b|\bmake\b/.test(c))
    return t('Building the result');
  if (/^(ls|find|tree|pwd)\b/.test(c)) return t('Looking at which files are there');
  if (/^(cat|head|tail|less|wc)\b/.test(c)) return t('Reading a file');
  if (/^mkdir\b/.test(c)) return t('Making a folder');
  if (/^(rm|rmdir)\b/.test(c)) return t('Removing files');
  if (/^(mv|cp)\b/.test(c)) return t('Moving files into place');
  if (/^(curl|wget)\b/.test(c)) return t('Fetching something from the internet');
  return t('Running a command on the computer');
}

/** The company's own tools (what an agent does inside Offivelle Bots). */
const COMPANY: Record<string, () => string> = {
  team: () => t('Checking who is on the team'),
  map_find: () => t('Looking on the company Map'),
  map_explain: () => t('Checking on the Map how things are connected'),
  map_path: () => t('Checking on the Map how two things are linked'),
  map_overview: () => t('Looking over the company Map'),
  positions: () => t('Looking at the roles it could hire for'),
  hire: () => t('Asking you to approve a new hire'),
  assign_task: () => t('Giving a colleague a job'),
  cancel_task: () => t('Taking a job back'),
  configure_agent: () => t('Adjusting how a colleague works'),
  my_tasks: () => t('Checking its to-do list'),
  report_progress: () => t('Noting how far it has got'),
  complete_task: () => t('Handing in the finished work'),
  ask_owner: () => t('Asking you a question'),
  recall: () => t('Looking in the company memory'),
  read_note: () => t('Reading a note from the company memory'),
  remember: () => t('Saving something to remember'),
  library: () => t('Looking through the Library'),
  request_install: () => t('Asking you to install something from the Library'),
  test_automation: () => t('Trying out a repeating job'),
  propose_automation: () => t('Asking you to approve a repeating job'),
};

/** The plain sentence for a tool call. */
export function toolPhrase(name: string, summary = ''): string {
  const file = summary ? fileName(summary) : '';
  switch (name) {
    case 'Read':
      return file ? t('Reading {file}', { file }) : t('Reading a file');
    case 'Write':
      return file ? t('Writing {file}', { file }) : t('Writing a file');
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return file ? t('Changing {file}', { file }) : t('Changing a file');
    case 'Grep':
    case 'Glob':
      return summary
        ? t('Looking through the files for “{what}”', { what: first(summary, 50) })
        : t('Looking through the files');
    case 'WebSearch':
      return summary
        ? t('Searching the web for “{what}”', { what: first(summary, 60) })
        : t('Searching the web');
    case 'WebFetch':
      return summary ? t('Reading a page on {site}', { site: summary }) : t('Reading a web page');
    case 'Bash':
      return commandPhrase(summary);
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'TaskList':
    case 'TaskGet':
    case 'EnterPlanMode':
    case 'ExitPlanMode':
      return t('Planning the steps');
    case 'Agent':
    case 'Task':
      return summary
        ? t('Getting help with: {what}', { what: first(summary, 60) })
        : t('Getting help from an assistant');
    default:
      break;
  }
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(name);
  if (mcp) {
    const tool = mcp[2] ?? '';
    const own = COMPANY[tool];
    if (own) return own();
    // A connected app: `<connection>__<tool>` on the company's own server.
    const app = /^(.+?)__(.+)$/.exec(tool);
    if (app) return t('Using {app}', { app: (app[1] ?? '').replace(/[_-]+/g, ' ') });
    return t('Using a company tool');
  }
  return t('Using a tool');
}

/**
 * The story of an agent's current job, oldest step first. `events` are that agent's events in
 * order (from /v1/agents/:id/story, then live ones).
 */
export function storySteps(all: readonly AgentEvent[]): Step[] {
  const events = withoutExplaining(all);
  // The current job starts at the last thing it was asked.
  const from = jobStart(events);
  // What the agent last said in this turn: the "why" of the step that follows.
  let lastWords = '';
  const steps: Step[] = [];
  const open = new Map<string, Step>();
  const push = (step: Omit<Step, 'times'>) => {
    const last = steps[steps.length - 1];
    if (last && last.text === step.text && last.state === 'done' && step.state !== 'waiting') {
      last.times += 1;
      last.state = step.state;
      last.at = step.at;
      last.id = step.id;
      if (step.real) last.real = step.real;
      if (step.useId) last.useId = step.useId;
      if (step.why) last.why = step.why;
      return last;
    }
    const added = { ...step, times: 1 };
    steps.push(added);
    return added;
  };
  for (const e of events.slice(from)) {
    const data = e.data as
      | {
          chat?: { from?: string; content?: string };
          ask?: boolean;
          approval?: { id: string; title: string; status: string };
          task?: { status: string; title: string };
        }
      | undefined;
    if (e.kind === 'turn.started') lastWords = '';
    if (e.kind === 'message' && data?.chat?.from === 'agent' && !data.ask)
      lastWords = (data.chat.content ?? '').trim().slice(0, 600);
    if (e.kind === 'message' && data?.chat) {
      const said = first(data.chat.content ?? '');
      if (data.chat.from === 'owner')
        push({ id: e.id, state: 'done', at: e.ts, text: t('You asked: {what}', { what: said }) });
      else if (data.chat.from === 'colleague')
        push({ id: e.id, state: 'done', at: e.ts, text: t('Got a message: {what}', { what: said }) });
      else if (data.ask)
        push({
          id: e.id,
          state: 'waiting',
          at: e.ts,
          text: t('Asked you: {what}', { what: said.replace(/^❓\s*/, '') }),
        });
    } else if (e.kind === 'tool.started' && e.tool) {
      const real = `${e.tool.name}${e.tool.summary ? ` · ${e.tool.summary}` : ''}`;
      const step = push({
        id: e.id,
        state: 'now',
        at: e.ts,
        real,
        ...(e.tool.useId ? { useId: e.tool.useId } : {}),
        ...(lastWords ? { why: lastWords } : {}),
        text: toolPhrase(e.tool.name, e.tool.summary),
      });
      // Said once, it explains the step that follows it, not every later one.
      lastWords = '';
      if (e.tool.useId) open.set(e.tool.useId, step);
    } else if (e.kind === 'tool.finished' && e.tool) {
      const step = e.tool.useId ? open.get(e.tool.useId) : undefined;
      const state = e.outcome === 'ok' || !e.outcome ? 'done' : 'failed';
      if (step) {
        step.state = state;
        open.delete(e.tool.useId ?? '');
      }
    } else if (e.kind === 'approval.created' && data?.approval) {
      const step = push({
        id: e.id,
        state: 'waiting',
        at: e.ts,
        text: t('Waiting for your OK: {what}', { what: data.approval.title }),
      });
      open.set(`approval:${data.approval.id}`, step);
    } else if (e.kind === 'approval.resolved' && data?.approval) {
      const step = open.get(`approval:${data.approval.id}`);
      if (step) step.state = data.approval.status === 'approved' ? 'done' : 'failed';
    } else if (e.kind === 'task.state' && data?.task && e.text) {
      if (data.task.status === 'done')
        push({ id: e.id, state: 'done', at: e.ts, text: t('Finished: {what}', { what: data.task.title }) });
      else if (data.task.status === 'failed')
        push({
          id: e.id,
          state: 'failed',
          at: e.ts,
          text: t('Couldn’t finish: {what}', { what: data.task.title }),
        });
    } else if (e.kind === 'receipt' && (e.data as { receipt?: Receipt } | undefined)?.receipt) {
      const receipt = (e.data as { receipt: Receipt }).receipt;
      if (receipt.undid) {
        // The job this undo took back is marked, so it isn't offered a second time.
        for (const step of steps) if (step.receipt?.runId === receipt.undid) step.undone = true;
      }
      steps.push({
        id: e.id,
        state: 'done',
        at: e.ts,
        times: 1,
        receipt,
        text: receipt.undid
          ? t('You undid that: {what}', { what: receiptWords(receipt) })
          : t('Files changed: {what}', { what: receiptWords(receipt) }),
      });
    } else if (e.kind === 'alert' && e.text) {
      push({ id: e.id, state: 'failed', at: e.ts, text: first(e.text, 140) });
    } else if (e.kind === 'turn.ended') {
      // Whatever was still running when the turn ended is over.
      for (const step of open.values())
        if (step.state === 'now') step.state = e.outcome === 'ok' ? 'done' : 'failed';
      for (const key of [...open.keys()]) if (!key.startsWith('approval:')) open.delete(key);
      if (e.outcome === 'interrupted')
        push({ id: e.id, state: 'failed', at: e.ts, text: t('Stopped before finishing') });
    }
  }
  return steps.slice(-60);
}

const isExplainAsk = (e: AgentEvent) => e.kind === 'message' && e.data?.explain === true;

/**
 * The events without the "Explain simply" exchanges: asking about a job is not a new job, and
 * the answer is shown in its own place (see `explanation`).
 */
function withoutExplaining(events: readonly AgentEvent[]): AgentEvent[] {
  const out: AgentEvent[] = [];
  let skipping = false;
  for (const e of events) {
    if (isExplainAsk(e)) skipping = true;
    // Receipts are of the job, whenever they arrive.
    if (!skipping || e.kind === 'receipt') out.push(e);
    if (skipping && e.kind === 'turn.ended') skipping = false;
  }
  return out;
}

/** Where the current job starts: the last thing the agent was asked. */
function jobStart(events: readonly AgentEvent[]): number {
  let from = 0;
  events.forEach((e, i) => {
    const who = (e.data as { chat?: { from?: string } } | undefined)?.chat?.from;
    if (e.kind === 'message' && (who === 'owner' || who === 'colleague') && !isExplainAsk(e)) from = i;
  });
  return from;
}

/**
 * The agent's own explanation of the current job, if the owner asked for one: `asking` while it
 * is being written, then its words. A new job starts without one.
 */
export function explanation(
  events: readonly AgentEvent[],
): { state: 'none' } | { state: 'asking' } | { state: 'done' | 'failed'; text: string } {
  const from = jobStart(events);
  let asked = -1;
  for (let i = events.length - 1; i > from; i -= 1) {
    if (isExplainAsk(events[i] as AgentEvent)) {
      asked = i;
      break;
    }
  }
  if (asked < 0) return { state: 'none' };
  for (const e of events.slice(asked + 1)) {
    const chat = (e.data as { chat?: { from?: string; content?: string } } | undefined)?.chat;
    if (e.kind === 'message' && chat?.from === 'agent' && chat.content)
      return { state: 'done', text: chat.content };
    if (e.kind === 'alert' && e.text) return { state: 'failed', text: e.text };
    if (e.kind === 'turn.ended') return { state: 'failed', text: '' };
  }
  return { state: 'asking' };
}

/**
 * The agent's own plan for its current job, as it stands: the newest list it wrote since it was
 * last asked something. Once its turn is over nothing is "being done" any more. Empty: it made
 * no plan (short jobs often need none).
 */
export function planNow(events: readonly AgentEvent[]): PlanItem[] {
  let plan: PlanItem[] = [];
  let over = false;
  const job = withoutExplaining(events);
  for (const e of job.slice(jobStart(job))) {
    if (e.kind === 'plan' && Array.isArray(e.data?.plan)) {
      plan = (e.data.plan as PlanItem[]).filter((p) => typeof p?.text === 'string' && p.text);
      over = false;
    } else if (e.kind === 'turn.ended') over = true;
    else if (e.kind === 'turn.started') over = false;
  }
  return over ? plan.map((p) => (p.state === 'doing' ? { ...p, state: 'todo' as const } : p)) : plan;
}

/** Why an agent looks stuck (see `stuck`). */
export type Stuck =
  | { why: 'failing'; n: number }
  | { why: 'repeating'; n: number }
  | { why: 'silent'; minutes: number };

/** This many steps failing one after another is no longer bad luck. */
const FAILS = 3;
/** The very same step this many times in a row is going in circles. */
const REPEATS = 6;
/** A working agent that shows nothing for this long may be hanging (a long build is quiet too). */
const SILENT_MS = 5 * 60_000;

/**
 * Whether a working agent seems to be going nowhere: its last steps all failed, it repeats one
 * step over and over, or it has shown no sign of life for minutes. A hint for the owner, who
 * decides (stop it, or let it carry on); never acted on by itself.
 */
export function stuck(
  steps: readonly Step[],
  working: boolean,
  lastEventAt: number,
  now: number,
): Stuck | null {
  if (!working) return null;
  // Only what the agent did counts, not what it was told or its receipts.
  const did = steps.filter((s) => s.real);
  let fails = 0;
  for (let i = did.length - 1; i >= 0 && did[i]?.state === 'failed'; i -= 1) fails += did[i]?.times ?? 1;
  if (fails >= FAILS) return { why: 'failing', n: fails };
  const last = did[did.length - 1];
  if (last && last.times >= REPEATS) return { why: 'repeating', n: last.times };
  if (lastEventAt > 0 && now - lastEventAt >= SILENT_MS)
    return { why: 'silent', minutes: Math.floor((now - lastEventAt) / 60_000) };
  return null;
}

/**
 * The file to show when the owner hasn't picked one: the page being built if there is one (a
 * change to its styles or scripts shows there), otherwise the newest file.
 */
export function fileToShow(made: readonly string[]): string | null {
  const page = [...made].reverse().find((f) => /\.html?$/i.test(f));
  return page ?? made[made.length - 1] ?? null;
}

/**
 * A number that changes exactly when the agent's files may have: the newest step that wrote or
 * changed a file, or an undo. What is shown from a file is fetched again only then, not for
 * every message or plan tick.
 */
export function filesVersion(events: readonly AgentEvent[]): number {
  let version = 0;
  for (const e of events) {
    const wrote =
      e.kind === 'tool.finished' &&
      !!e.tool &&
      ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(e.tool.name);
    if (wrote || e.kind === 'receipt') version = e.seq;
  }
  return version;
}

/** The files this agent wrote or changed, newest last, each once. */
export function filesMade(events: readonly AgentEvent[]): string[] {
  const made: string[] = [];
  for (const e of events) {
    // An undo takes files away again (and bringing the changes back returns them).
    const receipt = e.kind === 'receipt' ? (e.data as { receipt?: Receipt } | undefined)?.receipt : undefined;
    if (receipt?.undid) {
      for (const file of receipt.removed) if (made.includes(file)) made.splice(made.indexOf(file), 1);
      for (const file of [...receipt.changed, ...receipt.created]) {
        if (made.includes(file)) made.splice(made.indexOf(file), 1);
        made.push(file);
      }
      continue;
    }
    if (e.kind !== 'tool.finished' || e.outcome === 'error' || e.outcome === 'denied' || !e.tool?.summary)
      continue;
    if (!['Write', 'Edit', 'MultiEdit'].includes(e.tool.name)) continue;
    const file = e.tool.summary;
    // Only files in its own folder have short names; anything else can't be shown.
    if (file.startsWith('/') || /^[A-Za-z]:[\\/]/.test(file) || file.includes('..')) continue;
    const at = made.indexOf(file);
    if (at >= 0) made.splice(at, 1);
    made.push(file);
  }
  return made;
}
