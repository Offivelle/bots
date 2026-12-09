import { createHash } from 'node:crypto';
import type { Approval, WorldState } from '@offivelle/protocol';
import { highRiskCommand } from './policy.ts';

/**
 * Two checks on every request for the owner:
 * - its fingerprint: a short code of exactly what will happen. A card on the phone (or a window on
 *   the Mac) carries the code it showed; if the request changed after that, the answer is refused.
 * - whether it is high risk (paying, deleting, pushing or publishing code, sending to people
 *   outside, installing). Those never get a one-tap approve on the phone.
 */

/** JSON with the keys in a fixed order: the same content always gives the same text. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** What approving would do: the exact payload, command or script (not the agent's reasons). */
function whatHappens(a: Approval, state: Pick<WorldState, 'automations'>): unknown {
  switch (a.kind) {
    case 'hire':
      return a.hire;
    case 'tool':
      return a.tool && { name: a.tool.name, summary: a.tool.summary };
    case 'memory':
      return a.memory;
    case 'action':
      return (
        a.action && {
          connectionId: a.action.connectionId,
          tool: a.action.tool,
          args: a.action.args,
        }
      );
    case 'automation': {
      const auto = state.automations[a.automationId ?? ''];
      if (!auto) return { id: a.automationId, gone: true };
      return {
        id: auto.id,
        command: auto.command,
        files: auto.files.map((f) => [f.path, f.sha256]),
        trigger: auto.trigger,
        internet: auto.internet,
        saveTo: auto.saveTo,
      };
    }
    case 'install':
      return a.install;
  }
  return a.title;
}

/** 12 hex characters (48 bits) of a hash over who asks, the kind, and what will happen. */
export function fingerprintOf(a: Approval, state: Pick<WorldState, 'automations'>): string {
  return createHash('sha256')
    .update(stable({ kind: a.kind, by: a.requestedBy, what: whatHappens(a, state) }))
    .digest('hex')
    .slice(0, 12);
}

/** The words of a tool name: "send_mail" and "sendMail" both give ["send", "mail"]. */
const wordsOf = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);

const PAYS = new Set([
  'pay',
  'payment',
  'payout',
  'charge',
  'refund',
  'transfer',
  'invoice',
  'purchase',
  'buy',
  'order',
  'checkout',
  'subscribe',
  'spend',
  'bid',
  'withdraw',
  'donate',
]);
const DELETES = new Set(['delete', 'remove', 'destroy', 'drop', 'trash', 'purge', 'wipe', 'erase', 'cancel']);
const SENDS = new Set([
  'send',
  'post',
  'publish',
  'reply',
  'forward',
  'invite',
  'share',
  'tweet',
  'message',
  'email',
  'mail',
  'campaign',
  'broadcast',
  'notify',
  'sms',
  'comment',
  'dm',
  'announce',
  'submit',
]);
const INSTALLS = new Set(['install', 'deploy', 'release']);

/** Why this request is high risk, in a few plain words; undefined for everyday ones. */
export function highRiskOf(a: Approval, state: Pick<WorldState, 'automations'>): string | undefined {
  switch (a.kind) {
    case 'install':
      return 'installs something';
    case 'tool':
      return a.tool?.name === 'Bash' ? highRiskCommand(a.tool.summary) : undefined;
    case 'automation': {
      const auto = state.automations[a.automationId ?? ''];
      return auto?.internet ? 'its script can reach the internet' : undefined;
    }
    case 'action': {
      const act = a.action;
      if (!act) return undefined;
      const words = wordsOf(`${act.tool} ${act.toolTitle ?? ''}`);
      const has = (set: Set<string>) => words.some((w) => set.has(w));
      if (has(PAYS)) return 'pays or spends money';
      if (act.destructive || has(DELETES)) return 'deletes or overwrites things';
      if (has(INSTALLS)) return 'installs or publishes';
      // A draft in the owner's own account reaches no one.
      if (has(SENDS) && !words.includes('draft')) return 'sends to people outside';
      return undefined;
    }
  }
  return undefined;
}
