import { z } from 'zod';

/**
 * Automations: work an agent did once, turned into a small script that repeats it with no AI —
 * on a schedule, when a file arrives, or when a webhook is called. Zero tokens per run. The
 * owner approves the exact script; if anything about it changes, it needs approval again.
 */

export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export const AutomationTrigger = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('schedule'),
    every: z.enum(['hour', 'day', 'week', 'month']),
    /** Local time "HH:MM" (day, week, month); minute past the hour for "hour" ("MM" or "HH:MM"). */
    at: z
      .string()
      .regex(/^(\d{1,2}:)?\d{2}$/)
      .default('09:00'),
    weekday: z.enum(WEEKDAYS).optional(),
    /** Day of the month, 1–28. */
    day: z.number().int().min(1).max(28).optional(),
  }),
  /** A file appears in the automation's inbox folder. */
  z.object({ kind: z.literal('file') }),
  /** Someone calls its private web address (POST). */
  z.object({ kind: z.literal('webhook') }),
  /** Only when the owner presses Run. */
  z.object({ kind: z.literal('manual') }),
]);
export type AutomationTrigger = z.infer<typeof AutomationTrigger>;

export const AutomationRun = z.object({
  at: z.number(),
  ok: z.boolean(),
  ms: z.number(),
  /** What started it. */
  by: z.enum(['schedule', 'file', 'webhook', 'owner']),
  /** Vault note with the output, if saved. */
  note: z.string().optional(),
  /** First lines of the output, or the error. */
  preview: z.string().optional(),
});
export type AutomationRun = z.infer<typeof AutomationRun>;

export const Automation = z.object({
  id: z.string(),
  name: z.string(),
  /** What it does, in plain words (from the agent who wrote it). */
  description: z.string(),
  /** The agent who wrote it (and fixes it). */
  agentId: z.string(),
  trigger: AutomationTrigger,
  /** How it starts, inside its folder, e.g. "node report.mjs". */
  command: z.string(),
  /** The script files the owner approved, with their sha256. */
  files: z.array(z.object({ path: z.string(), sha256: z.string(), bytes: z.number() })),
  /** May reach the internet (otherwise only Offivelle Bots itself, for connected apps). */
  internet: z.boolean(),
  /** Where its output goes in the vault, e.g. "Reports/Weekly sales {date}.md". */
  saveTo: z.string().optional(),
  /** Tell the owner (feed and phone) after each run, or only when it fails. */
  notify: z.enum(['always', 'failures']),
  status: z.enum(['proposed', 'on', 'paused', 'declined']),
  /** Why it is paused (e.g. a failure streak). */
  pausedWhy: z.string().optional(),
  lastRun: AutomationRun.optional(),
  runs: z.number(),
  failures: z.number(),
  nextAt: z.number().optional(),
  /** The task it came from. */
  taskId: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Automation = z.infer<typeof Automation>;

/** PATCH /v1/automations/:id — the owner's switches. */
export const UpdateAutomation = z.object({
  status: z.enum(['on', 'paused']).optional(),
  trigger: AutomationTrigger.optional(),
  notify: z.enum(['always', 'failures']).optional(),
  saveTo: z.string().max(200).optional(),
});
export type UpdateAutomation = z.infer<typeof UpdateAutomation>;

/** A plain-words description of when it runs ("Every Monday at 09:00"). */
export function describeTrigger(t: AutomationTrigger): string {
  switch (t.kind) {
    case 'schedule': {
      const at = t.at ?? '09:00';
      if (t.every === 'hour') return `Every hour at :${at.split(':').at(-1)}`;
      if (t.every === 'day') return `Every day at ${at}`;
      if (t.every === 'week') {
        const names = {
          sun: 'Sunday',
          mon: 'Monday',
          tue: 'Tuesday',
          wed: 'Wednesday',
          thu: 'Thursday',
          fri: 'Friday',
          sat: 'Saturday',
        };
        return `Every ${names[t.weekday ?? 'mon']} at ${at}`;
      }
      return `Every month on day ${t.day ?? 1} at ${at}`;
    }
    case 'file':
      return 'When a file arrives in its inbox';
    case 'webhook':
      return 'When its web address is called';
    case 'manual':
      return 'When you press Run';
  }
}
