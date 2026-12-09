/**
 * System 1: a small, fast, local decision model beside the agents' big models (System 2) —
 * Offivelle Bots' own take on Laya / Jev. It answers narrow questions (one of a few options, with
 * a confidence) in a second or two, offline and free, on a model the owner runs in Ollama.
 *
 * It may only make Offivelle Bots stricter, never looser: a "risky" verdict sends a command to the
 * owner, a "not done" verdict keeps a task from being marked done — it never allows anything
 * the rules would stop. In shadow mode it only watches and logs, so the owner can see how often
 * it is right before letting it act.
 */

export interface Decision {
  choice: string;
  /** 0..1, as reported by the model (calibrated against the owner's feedback over time). */
  confidence: number;
  reason: string;
  ms: number;
  model: string;
}

export interface DecisionModel {
  readonly name: string;
  decide(question: string, options: readonly string[], context: string): Promise<Decision>;
}

const ollamaUrl = () => process.env.OFFIVELLE_OLLAMA_URL ?? 'http://127.0.0.1:11434';

/** Pull the first JSON object out of a reply (models like to wrap it in ``` fences or prose). */
export function parseDecision(
  text: string,
  options: readonly string[],
): { choice: string; confidence: number; reason: string } | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  let obj: Record<string, unknown> | null = null;
  if (start !== -1 && end > start) {
    try {
      obj = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      obj = null;
    }
  }
  const lower = options.map((o) => o.toLowerCase());
  let choice: string | undefined;
  if (obj) {
    const raw = obj.choice ?? obj.answer ?? obj.decision ?? obj.label;
    if (typeof raw === 'string' && lower.includes(raw.toLowerCase()))
      choice = options[lower.indexOf(raw.toLowerCase())];
    // { "risky": true } style
    if (!choice) {
      for (const o of options) {
        const v = obj[o] ?? obj[o.toLowerCase()];
        if (v === true) choice = o;
      }
    }
  }
  // Last resort: the first option word that appears in the text.
  if (!choice) {
    const hit = lower
      .map((o, i) => ({
        i,
        at: text.toLowerCase().search(new RegExp(`\\b${o.replace(/[^a-z0-9_]/g, '')}\\b`)),
      }))
      .filter((h) => h.at !== -1)
      .sort((a, b) => a.at - b.at)[0];
    if (hit) choice = options[hit.i];
  }
  if (!choice) return null;
  const c = Number(obj?.confidence ?? obj?.probability ?? obj?.score);
  const confidence = Number.isFinite(c) ? (c > 1 ? Math.min(1, c / 100) : Math.max(0, c)) : 0.6;
  const reason = typeof obj?.reason === 'string' ? obj.reason : typeof obj?.why === 'string' ? obj.why : '';
  return { choice, confidence, reason: reason.slice(0, 300) };
}

/** A local model in Ollama, asked for a single JSON verdict at temperature 0. */
export class OllamaDecider implements DecisionModel {
  /** `keepLoaded`: ask Ollama to keep the model in memory between questions (answers in well under a second). */
  constructor(
    readonly name: string,
    readonly keepLoaded = false,
  ) {}

  async decide(question: string, options: readonly string[], context: string): Promise<Decision> {
    const t0 = Date.now();
    const res = await fetch(`${ollamaUrl()}/api/chat`, {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: this.name,
        stream: false,
        think: false,
        ...(this.keepLoaded ? { keep_alive: '60m' } : {}),
        options: { temperature: 0 },
        format: {
          type: 'object',
          properties: {
            choice: { type: 'string', enum: options },
            confidence: { type: 'number' },
            reason: { type: 'string' },
          },
          required: ['choice', 'confidence', 'reason'],
        },
        messages: [
          {
            role: 'system',
            content: `${question}\nAnswer only with JSON: {"choice": one of ${options.map((o) => `"${o}"`).join(', ')}, "confidence": 0 to 1, "reason": one short sentence}.`,
          },
          { role: 'user', content: context.slice(0, 6000) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`Ollama said ${res.status}`);
    const body = (await res.json()) as { message?: { content?: string } };
    const parsed = parseDecision(body.message?.content ?? '', options);
    if (!parsed) throw new Error('the model gave no clear answer');
    return { ...parsed, ms: Date.now() - t0, model: this.name };
  }
}

export const QUESTIONS = {
  risk: {
    question:
      'You check shell commands an AI agent wants to run inside its own project folder. "risky" means it could destroy or overwrite a lot of work, touch secrets or passwords, leave the folder, reach the internet, or hide what it does. Everyday building, testing, reading and committing is "safe".',
    options: ['safe', 'risky'] as const,
  },
  done: {
    question:
      'You check whether an AI employee finished the task it was given, from the task and the employee\'s last message. "done" = the result is delivered. "not_done" = it stopped early, only planned, asked a question, or hit an error.',
    options: ['done', 'not_done'] as const,
  },
} as const;
export type QuestionKind = keyof typeof QUESTIONS;
