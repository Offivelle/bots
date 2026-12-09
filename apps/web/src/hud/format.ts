import type { Activity, AgentEvent, AgentState, AgentStatus, Receipt } from '@offivelle/protocol';
import { t, tp, tx } from '../i18n/index.ts';
import type { IconName } from '../ui/icons.tsx';

export const ACTIVITY: Record<Activity, { icon: IconName; label: string }> = {
  read: { icon: 'read', label: tx('Reading') },
  search: { icon: 'search', label: tx('Searching') },
  edit: { icon: 'edit', label: tx('Editing') },
  shell: { icon: 'shell', label: tx('Running') },
  test: { icon: 'test', label: tx('Testing') },
  git: { icon: 'git', label: 'Git' },
  web: { icon: 'web', label: tx('Browsing') },
  mcp: { icon: 'mcp', label: tx('Using a tool') },
  delegate: { icon: 'delegate', label: tx('Delegating') },
  memory: { icon: 'memory', label: tx('Filing memory') },
  think: { icon: 'think', label: tx('Thinking') },
  wait: { icon: 'wait', label: tx('Waiting for you') },
  idle: { icon: 'idle', label: tx('Idle') },
};

/** Apple's status colors: blue working, cyan thinking, orange needs you, green ready. */
export const STATUS_COLOR: Record<AgentStatus, string> = {
  working: '#0a84ff',
  thinking: '#64d2ff',
  waiting: '#ff9f0a',
  idle: '#98989d',
  offline: '#636366',
};

export const STATUS_LABEL: Record<AgentStatus, string> = {
  working: tx('Working'),
  thinking: tx('Thinking'),
  waiting: tx('Needs you'),
  idle: tx('Idle'),
  offline: tx('Offline'),
};

/**
 * Managed agents only run while they have work (idle costs nothing), so "not running"
 * means ready, not offline. Outside sessions (the Builder) really are offline when closed.
 */
export function isReady(a: AgentState): boolean {
  return a.kind === 'managed' && (a.status === 'offline' || a.status === 'idle');
}

export function statusLabel(a: AgentState): string {
  return isReady(a) ? t('Ready') : t(STATUS_LABEL[a.status]);
}

export function statusColor(a: AgentState): string {
  return isReady(a) ? READY_COLOR : STATUS_COLOR[a.status];
}

const READY_COLOR = '#30d158';

/** One line describing what an agent is doing right now (its symbol: doingIcon). */
export function doingLine(a: AgentState): string {
  if (isReady(a)) return t('Ready — waiting for work');
  if (a.status === 'offline') return t('Offline');
  if (a.pendingPermission) {
    const tool = a.pendingPermission.tool;
    if (!tool) return t('Needs permission');
    return t('Needs permission: {tool}', {
      tool: `${tool.name}${tool.summary ? ` · ${tool.summary}` : ''}`,
    });
  }
  const act = ACTIVITY[a.activity];
  if (a.status === 'idle') return t('Idle');
  const what = a.tool?.summary ? ` · ${a.tool.summary}` : '';
  return `${t(act.label)}${a.status === 'working' ? what : ''}`;
}

/** The symbol for doingLine. */
export function doingIcon(a: AgentState): IconName {
  if (isReady(a)) return 'check';
  if (a.status === 'offline') return 'leave';
  if (a.pendingPermission) return 'wait';
  if (a.status === 'idle') return 'idle';
  return ACTIVITY[a.activity].icon;
}

/** Human sentence for the activity feed. */
const OWN_SERVERS = new Set(['offivelle', 'myworld']);
const words = (s: string) => s.replace(/[_-]+/g, ' ').trim();
const capital = (s: string) => (s ? `${s[0]?.toUpperCase()}${s.slice(1)}` : s);

/** "mcp__offivelle__assign_task" → "Assign task"; "mcp__gmail__search" → "Gmail: search". */
export function toolName(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!mcp) return name;
  const [, server = '', tool = ''] = mcp;
  return OWN_SERVERS.has(server) ? capital(words(tool)) : `${capital(words(server))}: ${words(tool)}`;
}

/** One plain line from a message: markdown marks and links out (the chat shows the formatting). */
export function plainLine(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function describeEvent(ev: AgentEvent): {
  icon: IconName;
  text: string;
  tone?: 'bad' | 'warn' | 'good';
} {
  const tool = ev.tool ? `${toolName(ev.tool.name)}${ev.tool.summary ? ` · ${ev.tool.summary}` : ''}` : '';
  switch (ev.kind) {
    case 'agent.registered':
      return {
        icon: 'identity',
        text: ev.data?.role
          ? t('joined the company — {role}', { role: String(ev.data.role) })
          : t('joined the company'),
        tone: 'good',
      };
    case 'session.started':
      return { icon: 'arrive', text: t('arrived (session started)') };
    case 'session.ended':
      return { icon: 'leave', text: t('left (session ended)') };
    case 'turn.started':
      if (ev.source === 'daemon') return { icon: 'think', text: t('started thinking') };
      return { icon: 'message', text: ev.text ? t('new task: “{text}”', { text: ev.text }) : t('new task') };
    case 'turn.ended':
      return ev.outcome === 'error'
        ? { icon: 'error', text: t('stopped with an error'), tone: 'bad' }
        : { icon: 'done', text: t('finished the turn'), tone: 'good' };
    case 'tool.started':
      return { icon: ACTIVITY[ev.activity ?? 'think'].icon, text: tool };
    case 'tool.finished':
      if (ev.outcome === 'error') return { icon: 'failed', text: t('failed: {tool}', { tool }), tone: 'bad' };
      if (ev.outcome === 'denied')
        return { icon: 'denied', text: t('denied: {tool}', { tool }), tone: 'warn' };
      if (ev.metrics?.linesAdded || ev.metrics?.linesRemoved)
        return {
          icon: 'lines',
          text: `${tool}  +${ev.metrics.linesAdded ?? 0} −${ev.metrics.linesRemoved ?? 0}`,
        };
      return { icon: 'check', text: t('done: {tool}', { tool }) };
    case 'permission.requested':
      return { icon: 'wait', text: t('needs permission: {tool}', { tool }), tone: 'warn' };
    case 'subagent.started':
      return {
        icon: 'delegate',
        text: ev.text ? t('an intern joined ({text})', { text: ev.text }) : t('an intern joined'),
      };
    case 'subagent.stopped':
      return {
        icon: 'delegate',
        text: ev.text ? t('an intern finished ({text})', { text: ev.text }) : t('an intern finished'),
      };
    case 'context.compacted':
      return { icon: 'memory', text: t('filed old context (compaction)') };
    case 'receipt': {
      const receipt = ev.data?.receipt as Receipt | undefined;
      if (!receipt) return { icon: 'lines', text: ev.text ?? t('changed some files') };
      return receipt.undid
        ? { icon: 'decided', text: t('undone: {what}', { what: receiptWords(receipt) }), tone: 'warn' }
        : { icon: 'lines', text: t('changed files: {what}', { what: receiptWords(receipt) }) };
    }
    case 'plan': {
      const plan = Array.isArray(ev.data?.plan) ? (ev.data.plan as Array<{ state?: string }>) : [];
      const done = plan.filter((p) => p.state === 'done').length;
      return {
        icon: 'task',
        text: t('planned the work: {done} of {all} steps done', { done, all: plan.length }),
      };
    }
    case 'message': {
      const chat = ev.data?.chat as { from?: string } | undefined;
      const text = plainLine(ev.text ?? '');
      if (chat?.from === 'owner') return { icon: 'you', text: t('you: {text}', { text }) };
      if (chat?.from === 'agent') {
        return ev.data?.ask ? { icon: 'question', text, tone: 'warn' } : { icon: 'message', text };
      }
      if (chat?.from === 'colleague') return { icon: 'mail', text };
      return { icon: 'bell', text: text || t('notification') };
    }
    case 'task.state': {
      const status = (ev.data?.task as { status?: string } | undefined)?.status;
      if (status === 'done') return { icon: 'taskDone', text: ev.text ?? t('finished a task'), tone: 'good' };
      if (status === 'failed') return { icon: 'error', text: ev.text ?? t('a task failed'), tone: 'bad' };
      if (status === 'cancelled') return { icon: 'cancelled', text: ev.text ?? t('a task was cancelled') };
      return { icon: 'task', text: ev.text ?? t('task update') };
    }
    case 'approval.created':
      return { icon: 'wait', text: ev.text ?? t('asks for your approval'), tone: 'warn' };
    case 'approval.resolved':
      return { icon: 'decided', text: ev.text ?? t('request decided') };
    case 'alert':
      return { icon: 'error', text: ev.text ?? t('alert'), tone: 'bad' };
    case 'decision':
      return { icon: 'system1', text: ev.text ?? t('System 1 rated a decision') };
    case 'killswitch':
      return {
        icon: ev.data?.engaged === true ? 'power' : ev.data?.paused === true ? 'pause' : 'play',
        text: ev.text ?? t('safety switch changed'),
        tone: ev.data?.engaged === true ? 'bad' : 'warn',
      };
    case 'world.changed':
      return { icon: 'building', text: ev.text ?? t('the building changed'), tone: 'good' };
    case 'agent.updated':
      return { icon: 'identity', text: ev.text ?? t('settings changed') };
    default:
      // A kind this version has no words for: its own text if it has one, never its internal name.
      return { icon: 'info', text: ev.text ?? t('something changed') };
  }
}

/**
 * The same line several times in a row (five rooms changing as a company is set up) reads as
 * noise: keep the newest and count the rest. `key` says what makes two lines the same.
 */
export function foldRepeats<T>(
  items: readonly T[],
  key: (item: T) => string,
): Array<{ item: T; times: number }> {
  const out: Array<{ item: T; times: number }> = [];
  let lastKey: string | null = null;
  for (const item of items) {
    const k = key(item);
    const last = out[out.length - 1];
    if (last && k === lastKey) {
      last.item = item;
      last.times += 1;
    } else {
      out.push({ item, times: 1 });
    }
    lastKey = k;
  }
  return out;
}

/** What a job changed, in words: "2 new, 1 changed". */
export function receiptWords(r: Pick<Receipt, 'created' | 'changed' | 'removed' | 'total'>): string {
  // The lists are cut at 40 each; when cut, only the total is exact.
  const listed = r.created.length + r.changed.length + r.removed.length;
  if (listed < r.total) return t('{n} files', { n: r.total });
  return [
    r.created.length > 0 ? t('{n} new', { n: r.created.length }) : '',
    r.changed.length > 0 ? t('{n} changed', { n: r.changed.length }) : '',
    r.removed.length > 0 ? t('{n} removed', { n: r.removed.length }) : '',
  ]
    .filter(Boolean)
    .join(', ');
}

/** A plain successful "done" adds nothing next to its "started" line; keep failures, denials and edits. */
/** Usage and plan limits show in the top bar, and the audit trail has its own place: not activity. */
const NOT_ACTIVITY = new Set(['usage', 'quota', 'budget', 'audit']);

export function isFeedWorthy(ev: AgentEvent): boolean {
  if (NOT_ACTIVITY.has(ev.kind)) return false;
  if (ev.kind === 'task.state' || ev.kind === 'decision') return !!ev.text;
  if (ev.kind !== 'tool.finished') return true;
  return ev.outcome !== 'ok' || !!ev.metrics?.linesAdded || !!ev.metrics?.linesRemoved;
}

/** "just now", "5 min ago", "3 h ago", or the date. */
export function ago(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return t('just now');
  if (s < 3600) return tp(Math.round(s / 60), '{n} min ago', '{n} min ago');
  if (s < 86400) return tp(Math.round(s / 3600), '{n} h ago', '{n} h ago');
  return new Date(ts).toLocaleDateString();
}

export function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
