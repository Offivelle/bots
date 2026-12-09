import type { AgentEvent } from '@offivelle/protocol';
import { t } from '../../i18n/index.ts';

/**
 * The record of what people changed (the daemon notes every change: who, which action, how it
 * went), told in plain words. The record itself holds the technical name of the action; this
 * turns the common ones into a sentence and leaves the rest readable.
 */

type Say = () => string;

/** `METHOD route` → what was done. Routes exactly as the daemon names them. */
const ACTIONS: Record<string, Say> = {
  'POST /v1/agents': () => t('hired someone'),
  'PATCH /v1/agents/:id': () => t('changed an agent’s settings'),
  'POST /v1/agents/:id/chat': () => t('sent a message to an agent'),
  'POST /v1/agents/:id/explain': () => t('asked an agent to explain its job simply'),
  'POST /v1/agents/:id/reset': () => t('started a new conversation with an agent'),
  'POST /v1/agents/:id/stop': () => t('stopped an agent'),
  'POST /v1/agents/:id/undo': () => t('undid an agent’s job'),
  'POST /v1/agents/:id/remote': () => t('handed an agent to Remote Control'),
  'POST /v1/agents/:id/remote/end': () => t('took an agent back from Remote Control'),
  'POST /v1/approvals': () => t('answered several requests at once'),
  'POST /v1/approvals/:id': () => t('answered a request'),
  'POST /v1/tasks': () => t('gave a task'),
  'POST /v1/tasks/:id/cancel': () => t('cancelled a task'),
  'POST /v1/departments': () => t('opened a department'),
  'PATCH /v1/company': () => t('changed the company’s settings'),
  'POST /v1/killswitch': () => t('used the kill switch'),
  'POST /v1/pause': () => t('paused or resumed everyone'),
  'POST /v1/members': () => t('invited a person'),
  'POST /v1/members/:id/invite': () => t('made a new invitation link'),
  'PATCH /v1/members/:id': () => t('changed a person’s role'),
  'DELETE /v1/members/:id': () => t('removed a person'),
  'POST /v1/members/:id/sign-out': () => t('signed a person out'),
  'POST /v1/devices/:id/sign-out': () => t('signed a phone or browser out'),
  'POST /v1/devices/sign-out-all': () => t('signed every other phone and browser out'),
  'POST /v1/brains/keys': () => t('saved an API key'),
  'DELETE /v1/brains/keys/:provider': () => t('removed an API key'),
  'POST /v1/backup': () => t('made a backup'),
  'POST /v1/backups/restore': () => t('went back to a backup'),
  'POST /v1/connectors': () => t('added an app'),
  'PATCH /v1/connectors/:id': () => t('changed an app’s settings'),
  'DELETE /v1/connectors/:id': () => t('removed an app'),
  'POST /v1/connectors/:id/connect': () => t('connected an app'),
  'PATCH /v1/automations/:id': () => t('changed a repeating job'),
  'DELETE /v1/automations/:id': () => t('removed a repeating job'),
  'POST /v1/automations/:id/run': () => t('ran a repeating job now'),
  'POST /v1/library/install': () => t('installed something from the Library'),
  'DELETE /v1/library/:id': () => t('removed something installed from the Library'),
  'PATCH /v1/library/:id/settings': () => t('changed the settings of something from the Library'),
  'POST /v1/import/apply': () => t('brought in another assistant’s memory'),
  'POST /v1/report': () => t('sent a report to the makers'),
  'POST /v1/crashes/choice': () => t('answered the question about crash reports'),
  'POST /v1/usage': () => t('changed the anonymous usage counts'),
  'PUT /v1/phone': () => t('changed phone access'),
  'POST /v1/appearance': () => t('changed how someone or something looks'),
  'POST /v1/setup/profile': () => t('described the company'),
  'POST /v1/system/:cli/update': () => t('updated an AI tool'),
  'POST /v1/dream': () => t('asked for the nightly tidy-up of the memory'),
};

/** Things that happen all the time and say little: left out unless asked for. */
const EVERYDAY = new Set(['POST /v1/agents/:id/chat', 'POST /v1/agents/:id/voice', 'POST /v1/crashes']);

export interface ActivityLine {
  id: string;
  at: number;
  /** "You", or the person's name. */
  who: string;
  what: string;
  /** It was refused or failed. */
  failed: boolean;
  everyday: boolean;
}

/** One line per recorded change, newest first. */
export function activityLines(events: readonly AgentEvent[]): ActivityLine[] {
  const out: ActivityLine[] = [];
  for (const e of events) {
    if (e.kind !== 'audit') continue;
    const d = (e.data ?? {}) as {
      actor?: { name?: string; role?: string };
      method?: string;
      route?: string;
      status?: number;
    };
    const key = `${d.method ?? ''} ${d.route ?? ''}`;
    const say = ACTIONS[key];
    out.push({
      id: e.id,
      at: e.ts,
      who: d.actor?.role === 'owner' ? t('You') : (d.actor?.name ?? t('Someone')),
      what: say ? say() : t('changed something ({what})', { what: key.trim() || '?' }),
      failed: typeof d.status === 'number' && d.status >= 400,
      everyday: EVERYDAY.has(key),
    });
  }
  return out.sort((a, b) => b.at - a.at);
}
