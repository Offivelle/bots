/**
 * GET /v1/briefing — what happened since the owner last looked, read from the event log (no AI,
 * no tokens). The CEO greets the owner with it on the first visit of the day.
 */
export interface BriefingTask {
  taskId: string;
  title: string;
  agentId: string;
  /** The agent's name now. */
  name: string;
  /** Their summary when done, or why it failed (short). */
  result?: string;
  /** How many files they made. */
  files?: number;
}

export interface BriefingQuestion {
  agentId: string;
  name: string;
  /** The question, short and plain. */
  text: string;
  at: number;
}

export interface Briefing {
  /** The seq it starts after, and the seq it covers up to. */
  since: number;
  until: number;
  /** When the first thing after `since` happened; null when nothing did. */
  sinceAt: number | null;
  /** Finished work, newest first (the first few), and how many in all. */
  done: BriefingTask[];
  doneCount: number;
  failed: BriefingTask[];
  failedCount: number;
  /** Questions agents asked the owner that the owner hasn't answered in their chat yet. */
  questions: BriefingQuestion[];
  /** New on the team. */
  hired: Array<{ agentId: string; name: string; role: string }>;
  /** Requests waiting for the owner's OK right now. */
  waiting: number;
  /** Who did the most turns of work. */
  busiest?: { agentId: string; name: string; turns: number };
}
