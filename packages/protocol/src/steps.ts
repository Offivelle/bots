/**
 * What the short event line leaves out about one step of an agent's work: what it was given and
 * what came back. Kept beside the event log (never in it), shortened and with secrets removed,
 * and fetched only when the owner asks to see "the real thing" behind a step.
 */

/** One line of an agent's own plan for the job. */
export interface PlanItem {
  text: string;
  state: 'todo' | 'doing' | 'done';
}

export interface StepInput {
  /** The file read, written or changed, relative to the agent's folder where it is inside it. */
  file?: string;
  /** The command run on the computer. */
  command?: string;
  /** For a change: the text before and after. */
  before?: string;
  after?: string;
  /** For a new file: what was written (the beginning of it). */
  content?: string;
  /** What was searched for. */
  query?: string;
  /** The address of a page that was read. */
  url?: string;
  /** Several files changed in one step. */
  files?: Array<{ path: string; kind: string }>;
  /** Anything else a tool was given, as text. */
  given?: string;
}

export interface StepResult {
  /** What came back (the end of it, where a command says how it went). */
  text?: string;
  /** A command's exit code: 0 means it worked. */
  exitCode?: number;
  failed?: boolean;
}

/**
 * What a job changed in the agent's own folders (`receipt` events carry one in `data.receipt`).
 * `runId` names the checkpoint taken before the job: undoing it puts the folders back.
 */
export interface Receipt {
  runId: string;
  /** Paths inside the agent's folder; at most 40 of each are listed, `total` counts them all. */
  created: string[];
  changed: string[];
  removed: string[];
  total: number;
  /** Files too big to keep a copy of: these can't be put back. */
  lost?: number;
  /** This receipt is of an undo: the job whose changes were taken back. */
  undid?: string;
}

export interface StepDetail {
  /** The tool call's own id, as on the step's events (`tool.useId`). */
  useId: string;
  agentId: string;
  runId?: string;
  tool: string;
  at: number;
  input?: StepInput;
  result?: StepResult;
}
