import type { PlanItem, StepInput, StepResult } from '@offivelle/protocol';
import { relativeTo } from './paths.ts';
import { redact } from './redact.ts';

/** A piece of a step's detail, as a normalizer finds it: first what was given, later what came back. */
export interface DetailPart {
  useId: string;
  tool?: string;
  input?: StepInput;
  result?: StepResult;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/**
 * Text kept for the owner to read: secrets removed, line breaks kept, shortened from the side
 * that matters less (a command's verdict is at its end, a file starts at its beginning).
 */
export function keep(
  text: string,
  max: number,
  secrets: readonly string[] = [],
  side: 'head' | 'tail' = 'head',
): string {
  const safe = redact(text, secrets);
  if (safe.length <= max) return safe;
  return side === 'head' ? `${safe.slice(0, max - 1)}…` : `…${safe.slice(-(max - 1))}`;
}

const PLAN_MAX = 30;
const STATES: Record<string, PlanItem['state']> = {
  pending: 'todo',
  in_progress: 'doing',
  completed: 'done',
};

/** Claude's to-do list (`TodoWrite`) as a plan. Null when it isn't one. */
export function planFromTodos(todos: unknown, secrets: readonly string[] = []): PlanItem[] | null {
  if (!Array.isArray(todos)) return null;
  const plan: PlanItem[] = [];
  for (const raw of todos.slice(0, PLAN_MAX)) {
    const todo = raw as { content?: unknown; status?: unknown };
    const text = str(todo?.content);
    if (!text) continue;
    plan.push({
      text: keep(text.replace(/\s+/g, ' ').trim(), 160, secrets),
      state: STATES[String(todo.status)] ?? 'todo',
    });
  }
  return plan;
}

/**
 * Codex's to-do list (`todo_list` items: text and done or not). The first line not yet done is
 * the one being worked on, while the job runs.
 */
export function planFromChecklist(
  items: unknown,
  running: boolean,
  secrets: readonly string[] = [],
): PlanItem[] | null {
  if (!Array.isArray(items)) return null;
  const plan: PlanItem[] = [];
  let current = running;
  for (const raw of items.slice(0, PLAN_MAX)) {
    const item = raw as { text?: unknown; completed?: unknown };
    const text = str(item?.text);
    if (!text) continue;
    const done = item.completed === true;
    plan.push({
      text: keep(text.replace(/\s+/g, ' ').trim(), 160, secrets),
      state: done ? 'done' : current ? 'doing' : 'todo',
    });
    if (!done) current = false;
  }
  return plan;
}

/** What a Claude tool call was given, for the owner to look at. Undefined: nothing worth keeping. */
export function claudeStepInput(
  name: string,
  input: Record<string, unknown> | undefined,
  cwd: string | undefined,
  secrets: readonly string[] = [],
): StepInput | undefined {
  const i = input ?? {};
  const path = str(i.file_path) ?? str(i.notebook_path) ?? str(i.path);
  const file = path ? keep(relativeTo(path, cwd), 300, secrets) : undefined;
  switch (name) {
    case 'Bash':
      return str(i.command) ? { command: keep(str(i.command) as string, 2000, secrets) } : undefined;
    case 'Write':
      return {
        ...(file ? { file } : {}),
        ...(str(i.content) ? { content: keep(str(i.content) as string, 8000, secrets) } : {}),
      };
    case 'Edit':
    case 'NotebookEdit':
      return {
        ...(file ? { file } : {}),
        ...(str(i.old_string) ? { before: keep(str(i.old_string) as string, 4000, secrets) } : {}),
        ...((str(i.new_string) ?? str(i.new_source))
          ? { after: keep((str(i.new_string) ?? str(i.new_source)) as string, 4000, secrets) }
          : {}),
      };
    case 'MultiEdit': {
      const edits = Array.isArray(i.edits) ? (i.edits as Array<Record<string, unknown>>) : [];
      const join = (key: string) =>
        edits
          .map((e) => str(e[key]) ?? '')
          .filter(Boolean)
          .join('\n⋯\n');
      return {
        ...(file ? { file } : {}),
        ...(join('old_string') ? { before: keep(join('old_string'), 4000, secrets) } : {}),
        ...(join('new_string') ? { after: keep(join('new_string'), 4000, secrets) } : {}),
      };
    }
    case 'Read':
      return file ? { file } : undefined;
    case 'Grep':
    case 'Glob':
      return {
        ...(str(i.pattern) ? { query: keep(str(i.pattern) as string, 300, secrets) } : {}),
        ...(file ? { file } : {}),
      };
    case 'WebSearch':
      return str(i.query) ? { query: keep(str(i.query) as string, 300, secrets) } : undefined;
    case 'WebFetch':
      return str(i.url) ? { url: keep(str(i.url) as string, 500, secrets) } : undefined;
    default: {
      if (Object.keys(i).length === 0) return undefined;
      let given: string;
      try {
        given = JSON.stringify(i, null, 2);
      } catch {
        return undefined;
      }
      return { given: keep(given, 2000, secrets) };
    }
  }
}

/** The tools whose answer is worth keeping when they worked: it says how the step went. */
const KEEP_ANSWER = new Set(['Bash', 'Grep', 'Glob']);

/** The words in a Claude tool result (a string, or a list of text and picture parts). */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => str((part as { text?: unknown })?.text) ?? '')
    .filter(Boolean)
    .join('\n');
}

/**
 * What came back from a Claude tool call. A failure's words are always kept (they explain the
 * step); a success is kept only where the answer is the point (a command, a search of the files).
 * What an agent read (files, pages, mail) is not copied here.
 */
export function claudeStepResult(
  tool: string | undefined,
  content: unknown,
  failed: boolean,
  secrets: readonly string[] = [],
): StepResult | undefined {
  if (!failed && !(tool && KEEP_ANSWER.has(tool))) return undefined;
  const text = resultText(content).trim();
  return {
    ...(text ? { text: keep(text, 6000, secrets, 'tail') } : {}),
    ...(failed ? { failed: true } : {}),
  };
}
