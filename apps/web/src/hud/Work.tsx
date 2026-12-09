import { type Approval, checkCode, describeTrigger, type Task, WEEKDAYS } from '@offivelle/protocol';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { DEMO } from '../demo/mode.ts';
import { t, tp, tx } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import { api } from '../net/api.ts';
import { useMe } from '../net/useMe.ts';
import { closeDialog, focusRoom, selectAgent, worldStore } from '../state/worldStore.ts';
import { Brand } from '../ui/Brand.tsx';
import { Icon } from '../ui/icons.tsx';
import { Markdown } from '../ui/Markdown.tsx';
import { roomsById } from '../world/floorplan.ts';
import { AutomationFiles } from './AutomationsPanel.tsx';
import { ago } from './format.ts';
import { openLibrary } from './library/store.ts';
import { Modal } from './Modal.tsx';

function useNames(): (id: string) => string {
  const agents = useStore(worldStore, (s) => s.world.agents);
  return (id: string) =>
    id === 'owner' ? t('You') : id === 'system' ? 'Offivelle Bots' : (agents[id]?.name ?? id);
}

/** Fly to an agent and open their card (closes the dialog). */
function goTo(agentId: string) {
  const agent = worldStore.getState().world.agents[agentId];
  closeDialog();
  if (agent && roomsById.has(agent.homeRoomId)) focusRoom(agent.homeRoomId);
  selectAgent(agentId);
}

/** What an app action will send, with text fields the owner can edit before approving. */
function ActionDetails({
  action,
  edits,
  onEdit,
}: {
  action: NonNullable<Approval['action']>;
  edits: Record<string, string>;
  onEdit: (key: string, value: string) => void;
}) {
  const entries = Object.entries(action.args);
  return (
    <div className="action-details">
      {action.warnings && action.warnings.length > 0 && (
        <ul className="action-warnings">
          {action.warnings.map((w) => (
            <li key={w}>
              <Icon name="error" size={14} /> {w}
            </li>
          ))}
        </ul>
      )}
      {action.destructive && (
        <p className="facts">
          {t('This can delete or overwrite things in {app}.', { app: action.connector })}
        </p>
      )}
      {entries.length === 0 ? (
        <p className="muted">{t('No details.')}</p>
      ) : (
        <div className="action-args">
          {entries.map(([k, v]) =>
            typeof v === 'string' ? (
              <label key={k}>
                {k.replace(/_/g, ' ')}
                <textarea
                  value={edits[k] ?? v}
                  rows={Math.min(
                    10,
                    Math.max(1, Math.ceil((edits[k] ?? v).length / 70), (edits[k] ?? v).split('\n').length),
                  )}
                  onChange={(e) => onEdit(k, e.target.value)}
                />
              </label>
            ) : (
              <div key={k} className="action-arg">
                {k.replace(/_/g, ' ')}
                <pre className="tool-cmd">{JSON.stringify(v, null, 1)}</pre>
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

/** A proposed automation: what it does, when, what it may reach — and the exact script. */
function AutomationProposal({ id }: { id: string }) {
  const auto = useStore(worldStore, (s) => s.world.automations[id]);
  if (!auto) return null;
  return (
    <div className="auto-proposal">
      <p className="facts">
        {tr('Runs: {when}', { when: <b>{describeTrigger(auto.trigger)}</b> })} · <code>{auto.command}</code> ·{' '}
        {t('No AI (free)')} ·{' '}
        {auto.internet ? (
          <b>{t('uses the internet')}</b>
        ) : (
          t('no internet (only Offivelle Bots and your apps)')
        )}{' '}
        · {tr('Saves to {path}', { path: <code>{auto.saveTo ?? `Automations/${auto.name}/…`}</code> })}
      </p>
      <AutomationFiles id={id} />
    </div>
  );
}

/** An install an agent asked for: the Library's "before you install" sheet, where it is approved. */
function reviewInstall(a: Approval) {
  if (!a.install) return;
  openLibrary({
    at: 'sheet',
    source: {
      from: 'approval',
      planId: a.install.planId,
      approvalId: a.id,
      requestedBy: a.requestedBy,
      ...(a.reason ? { reason: a.reason } : {}),
    },
  });
}

/** Why the daemon calls a request high risk (listed here so the reasons are translated). */
const HIGH_RISK = new Set([
  tx('installs something'),
  tx('deletes files'),
  tx('pushes code'),
  tx('publishes or changes accounts'),
  tx('installs software'),
  tx('sends things outside this Mac'),
  tx('runs code that can’t be checked first'),
  tx('runs a hidden command that can’t be checked first'),
  tx('its script can reach the internet'),
  tx('pays or spends money'),
  tx('deletes or overwrites things'),
  tx('installs or publishes'),
  tx('sends to people outside'),
]);

/** Where a request was approved on the phone. */
const PHONE_VIA = { telegram: tx('Telegram'), push: tx('a notification'), web: tx('the phone app') } as const;

/**
 * One request. `onPhone`: this window is a phone (its own key) — high-risk requests approved here
 * wait for a confirm on the Mac (`macConfirm`, a company setting).
 */
function ApprovalCard({ a, onPhone, macConfirm }: { a: Approval; onPhone: boolean; macConfirm: boolean }) {
  const name = useNames();
  const [note, setNote] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = a.action
    ? Object.fromEntries(Object.entries(edits).filter(([k, v]) => a.action?.args[k] !== v))
    : {};
  const edited = Object.keys(changed).length > 0;
  const decide = async (decision: 'approve' | 'deny' | 'always') => {
    setBusy(true);
    setError(null);
    try {
      await api.decide(
        a.id,
        decision,
        note.trim() || undefined,
        decision === 'deny' ? undefined : changed,
        a.fingerprint,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const h = a.hire;
  // Approved on the phone already: only the Mac can confirm it (declining still works here).
  const waitsForMac = !!a.phone && onPhone;
  return (
    <li className="approval">
      <div className="approval-head">
        <strong>{a.title}</strong>
        <span className="muted">
          {t('asked by {name}', { name: name(a.requestedBy) })} · {ago(a.createdAt)}
        </span>
        {a.fingerprint && (
          <span
            className="check-code"
            title={t(
              'Check code: your phone shows the same one. If the request changes, the code changes and old buttons stop working.',
            )}
          >
            {checkCode(a.fingerprint)}
          </span>
        )}
      </div>
      {a.phone && (
        <p className="phone-approved">
          <Icon name="phone" size={13} />{' '}
          {onPhone
            ? t('Approved on the phone. It runs once you confirm it on the Mac.')
            : t('Approved on your phone ({via}) {when}. Confirm it here to let it run.', {
                via: t(PHONE_VIA[a.phone.via]),
                when: ago(a.phone.at),
              })}
        </p>
      )}
      {!a.phone && onPhone && a.highRisk && macConfirm && (
        <p className="facts">{t('After you approve here, confirm it on the Mac.')}</p>
      )}
      {a.highRisk && (
        <p className="high-risk">
          <Icon name="error" size={13} />{' '}
          {t('High risk: {why}', { why: HIGH_RISK.has(a.highRisk) ? t(a.highRisk) : a.highRisk })}
        </p>
      )}
      {a.kind === 'test' && (
        <p className="facts">{t('A test from Settings → Phone. Answering it does nothing.')}</p>
      )}
      {a.tool && (
        <>
          <pre className="tool-cmd">{a.tool.summary}</pre>
          <p className="facts">{tr('Why it needs you: {why}', { why: <b>{a.tool.why}</b> })}</p>
        </>
      )}
      {a.kind === 'automation' && a.automationId && <AutomationProposal id={a.automationId} />}
      {a.kind === 'install' && a.install && (
        <p className="facts">
          {tr(
            'Offivelle Bots checked {name} {version}. Look closer to see who made it, what it may do, and to choose who may use it before you approve.',
            { name: <b>{a.install.name}</b>, version: a.install.version },
          )}
        </p>
      )}
      {a.action && (
        <ActionDetails
          action={a.action}
          edits={edits}
          onEdit={(k, v) => setEdits((prev) => ({ ...prev, [k]: v }))}
        />
      )}
      {a.reason && (
        <blockquote>
          {(a.kind === 'tool' || a.kind === 'action') && (
            <span className="muted">{t('{name} said:', { name: name(a.requestedBy) })} </span>
          )}
          “{a.reason}”
        </blockquote>
      )}
      {h && (
        <p className="facts">
          {tr('Brain: {brain}', { brain: <b>{h.provider === 'codex' ? 'Codex' : 'Claude'}</b> })}
          {h.model ? ` · ${h.model}` : ''} ·{' '}
          {tr('Abilities: {abilities}', {
            abilities: (
              <b>
                {h.toolTier === 'full'
                  ? t('Full (asks you first)')
                  : h.toolTier === 'workspace'
                    ? t('Workspace')
                    : t('Talk & research')}
              </b>
            ),
          })}
          {h.project && (
            <>
              {' '}
              ·{' '}
              {tr('Works in: {project}', {
                project: <b>{t('{folder} (own branch)', { folder: h.project.split('/').pop() ?? '' })}</b>,
              })}
            </>
          )}
        </p>
      )}
      {a.memory && (
        <div className="markdown memory-note">
          <Markdown>{a.memory.note}</Markdown>
        </div>
      )}
      {h?.instructions && (
        <details>
          <summary>{t('Instructions written for {name}', { name: h.name })}</summary>
          <div className="markdown">
            <Markdown>{h.instructions}</Markdown>
          </div>
        </details>
      )}
      <div className="approval-actions">
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t('Note (optional — sent with a decline)')}
        />
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void decide('deny')}>
          {t('Decline')}
        </button>
        {a.tool?.signature && !waitsForMac && (
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => void decide('always')}
            title={t('Approve, and always allow “{signature}” for {name} (not after it reads the web)', {
              signature: a.tool.signature,
              name: name(a.requestedBy),
            })}
          >
            {t('Always allow “{signature}”', { signature: a.tool.signature })}
          </button>
        )}
        {a.action && !waitsForMac && (
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => void decide('always')}
            title={t(
              'Approve, and let {app} · {tool} run without asking from now on (still asks after agents read outside content)',
              { app: a.action.connector, tool: a.action.toolTitle ?? a.action.tool },
            )}
          >
            {t('Always allow')}
          </button>
        )}
        {waitsForMac ? null : a.kind === 'install' && a.install ? (
          // Installs are approved on the "before you install" sheet, with the owner's settings.
          <button type="button" className="btn primary" onClick={() => reviewInstall(a)}>
            {a.phone ? t('Confirm…') : t('Look closer…')}
          </button>
        ) : (
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => void decide('approve')}
          >
            {a.phone
              ? t('Confirm')
              : a.kind === 'tool'
                ? t('Approve once')
                : edited
                  ? t('Send with my edits')
                  : t('Approve')}
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </li>
  );
}

/** Requests only the owner can allow — hires the CEO asked for (risky tools join in Milestone 4). */
/**
 * What one agent is waiting for the owner to decide, as cards to answer on the spot (the Chat
 * view shows them in that agent's conversation). Nothing when it waits for nothing.
 */
export function AgentApprovals({ agentId }: { agentId: string }) {
  const approvals = useStore(worldStore, (s) => s.world.approvals);
  const macConfirm = useStore(worldStore, (s) => s.world.company.phoneConfirmHighRisk !== false);
  const onPhone = !!useMe()?.device;
  const pending = useMemo(
    () =>
      Object.values(approvals)
        .filter((a) => a.status === 'pending' && a.requestedBy === agentId)
        .sort((a, b) => a.createdAt - b.createdAt),
    [approvals, agentId],
  );
  if (pending.length === 0) return null;
  return (
    <ul className="approvals-list inline">
      {pending.map((a) => (
        <ApprovalCard key={a.id} a={a} onPhone={onPhone} macConfirm={macConfirm} />
      ))}
    </ul>
  );
}

export function Approvals() {
  const approvals = useStore(worldStore, (s) => s.world.approvals);
  const macConfirm = useStore(worldStore, (s) => s.world.company.phoneConfirmHighRisk !== false);
  const onPhone = !!useMe()?.device;
  const name = useNames();
  const [busy, setBusy] = useState(false);
  const pending = useMemo(
    () =>
      Object.values(approvals)
        .filter((a) => a.status === 'pending')
        .sort((a, b) => a.createdAt - b.createdAt),
    [approvals],
  );
  const recent = useMemo(
    () =>
      Object.values(approvals)
        .filter((a) => a.status !== 'pending')
        .sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))
        .slice(0, 12),
    [approvals],
  );
  // On the phone, "Approve all" never includes a high-risk request: each is looked at on its own.
  const left = onPhone ? pending.filter((a) => a.highRisk).length : 0;
  const all = async (decision: 'approve' | 'deny') => {
    setBusy(true);
    try {
      await api.decideAll(decision);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal help="approvals" title={t('Approvals')} icon="wait" onClose={closeDialog} wide>
      <div className="work">
        {pending.length > 1 && (
          <div className="bulk">
            <span>{tp(pending.length, '{n} request waiting', '{n} requests waiting')}</span>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => void all('deny')}>
              {t('Decline all')}
            </button>
            {pending.length > left && (
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => void all('approve')}
              >
                {t('Approve all ({n})', { n: pending.length - left })}
              </button>
            )}
          </div>
        )}
        {pending.length > 1 && left > 0 && (
          <p className="hint">
            {tp(
              left,
              '{n} high-risk request is not in “Approve all” on the phone — look at it on its own.',
              '{n} high-risk requests are not in “Approve all” on the phone — look at each one on its own.',
            )}
          </p>
        )}
        {pending.length === 0 ? (
          <p className="hint">
            {t(
              'Nothing waiting. Hires your CEO asks for, risky actions agents want to take (pushing code, installing, going online), and app actions (sending an email, posting, paying) show up here.',
            )}
          </p>
        ) : (
          <ul className="approvals-list">
            {pending.map((a) => (
              <ApprovalCard key={a.id} a={a} onPhone={onPhone} macConfirm={macConfirm} />
            ))}
          </ul>
        )}
        {recent.length > 0 && (
          <>
            <h3>{t('Decided')}</h3>
            <ul className="decided">
              {recent.map((a) => (
                <li key={a.id}>
                  <span className={`tag ${a.status}`}>
                    {a.status === 'approved' ? t('Approved') : t('Declined')}
                  </span>
                  {a.title}
                  {a.outcome && a.kind === 'hire' && (
                    <button type="button" className="link" onClick={() => goTo(a.outcome as string)}>
                      {t('meet {name} →', { name: name(a.outcome) })}
                    </button>
                  )}
                  {a.outcome && a.kind === 'install' && (
                    <span className={a.outcome === 'installed' ? 'muted' : 'error'}>
                      {' '}
                      — {a.outcome === 'installed' ? t('installed') : a.outcome}
                    </span>
                  )}
                  {a.note && <span className="muted"> — {a.note}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}

const STATUS_LABEL: Record<Task['status'], string> = {
  queued: tx('Waiting'),
  running: tx('Working'),
  done: tx('Done'),
  failed: tx('Failed'),
  cancelled: tx('Cancelled'),
};

/** Weekday names in the "Make it repeat" form (the values stay WEEKDAYS). */
const WEEKDAY_LABEL: Record<(typeof WEEKDAYS)[number], string> = {
  sun: tx('Sun'),
  mon: tx('Mon'),
  tue: tx('Tue'),
  wed: tx('Wed'),
  thu: tx('Thu'),
  fri: tx('Fri'),
  sat: tx('Sat'),
};

function TaskRow({ t: task }: { t: Task }) {
  const name = useNames();
  const open = task.status === 'queued' || task.status === 'running';
  const [error, setError] = useState<string | null>(null);
  return (
    <li className={`task ${task.status}`}>
      <div className="task-head">
        <span className={`tag ${task.status}`}>{t(STATUS_LABEL[task.status])}</span>
        <strong>{task.title}</strong>
      </div>
      <div className="muted task-meta">
        <button type="button" className="link" onClick={() => goTo(task.assigneeId)}>
          {name(task.assigneeId)}
        </button>{' '}
        · {t('from {name}', { name: name(task.createdBy) })} · {ago(task.updatedAt)}
        {open && (
          <button
            type="button"
            className="btn ghost small"
            onClick={() => api.cancelTask(task.id).catch((e: Error) => setError(e.message))}
          >
            {t('Cancel')}
          </button>
        )}
      </div>
      {task.progress && open && (
        <p className="progress">
          <Icon name="waiting" size={13} /> {task.progress}
        </p>
      )}
      {task.result && (
        <details open={task.status === 'failed'}>
          <summary>{task.status === 'done' ? t('Result') : t('What happened')}</summary>
          <div className="markdown">
            <Markdown>{task.result}</Markdown>
          </div>
          {task.files && task.files.length > 0 && (
            <p className="muted">
              {t('Files in {name}’s folder: {files}', {
                name: name(task.assigneeId),
                files: task.files.join(', '),
              })}
            </p>
          )}
        </details>
      )}
      {task.status === 'done' && <MakeItRepeat t={task} />}
      {error && <p className="error">{error}</p>}
    </li>
  );
}

/**
 * Turn a finished task into an automation: the same agent writes a script that repeats it with
 * no AI, tests it, and proposes it (one AI turn now, free runs after).
 */
function MakeItRepeat({ t: task }: { t: Task }) {
  const agent = useStore(worldStore, (s) => s.world.agents[task.assigneeId]);
  const [open, setOpen] = useState(false);
  const [every, setEvery] = useState<'hour' | 'day' | 'week' | 'month' | 'manual'>('week');
  const [weekday, setWeekday] = useState<(typeof WEEKDAYS)[number]>('mon');
  const [at, setAt] = useState('09:00');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (agent?.kind !== 'managed') return null;
  const canWrite = agent.toolTier === 'workspace' || agent.toolTier === 'full';
  if (sent)
    return (
      <p className="hint">
        <Icon name="automations" size={13} />{' '}
        {t('Asked {name} to turn it into an automation — it comes to Approvals.', { name: agent.name })}
      </p>
    );
  if (!open) {
    return (
      <button type="button" className="btn ghost small repeat-btn" onClick={() => setOpen(true)}>
        <Icon name="automations" size={14} /> {t('Make it repeat')}
      </button>
    );
  }
  const whenText =
    every === 'manual'
      ? 'when I press Run'
      : every === 'week'
        ? `every week on ${weekday} at ${at}`
        : every === 'hour'
          ? 'every hour'
          : `every ${every} at ${at}`;
  const send = () =>
    api
      .createTask({
        assigneeId: agent.id,
        title: `Make “${task.title}” repeat`.slice(0, 140),
        detail: [
          `The owner wants “${task.title}” (${task.id}) to repeat ${whenText} — with no AI.`,
          'Turn it into an automation: write a small script in your folder (Node .mjs or Python 3) that does the same job and prints the result as Markdown. Read connected apps or company memory through ./offivelle.mjs if it needs data. Test it with test_automation until it works, then call propose_automation',
          `with when=${every}${every === 'week' ? ` weekday=${weekday}` : ''}${every !== 'hour' && every !== 'manual' ? ` at=${at}` : ''}.`,
          '',
          'Your earlier result, for reference:',
          (task.result ?? '').slice(0, 2000),
        ].join('\n'),
      })
      .then(() => setSent(true))
      .catch((e: Error) => setError(e.message));
  return (
    <div className="repeat-form">
      {!canWrite ? (
        <p className="hint">
          {tr(
            "{name} can't write files, so can't make a script. Give them the {ability} ability in their settings first.",
            {
              name: agent.name,
              ability: <b>{t('Workspace')}</b>,
            },
          )}
        </p>
      ) : (
        <>
          <select value={every} onChange={(e) => setEvery(e.target.value as typeof every)}>
            <option value="week">{t('Every week')}</option>
            <option value="day">{t('Every day')}</option>
            <option value="month">{t('Every month')}</option>
            <option value="hour">{t('Every hour')}</option>
            <option value="manual">{t('Only when I press Run')}</option>
          </select>
          {every === 'week' && (
            <select value={weekday} onChange={(e) => setWeekday(e.target.value as typeof weekday)}>
              {WEEKDAYS.map((d) => (
                <option key={d} value={d}>
                  {t(WEEKDAY_LABEL[d])}
                </option>
              ))}
            </select>
          )}
          {every !== 'hour' && every !== 'manual' && (
            <input type="time" value={at} onChange={(e) => setAt(e.target.value)} />
          )}
          <button type="button" className="btn small primary" onClick={() => void send()}>
            {t('Ask {name}', { name: agent.name })}
          </button>
        </>
      )}
      <button type="button" className="btn small ghost" onClick={() => setOpen(false)}>
        {t('Cancel')}
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Everything the company is working on — and a way to hand out work yourself. */
export function Tasks() {
  const tasks = useStore(worldStore, (s) => s.world.tasks);
  const agents = useStore(worldStore, (s) => s.world.agents);
  const team = useMemo(
    () =>
      Object.values(agents)
        .filter((a) => a.kind === 'managed')
        .sort((a, b) => a.name.localeCompare(b.name)),
    [agents],
  );
  const [assigneeId, setAssigneeId] = useState('');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const all = useMemo(() => Object.values(tasks).sort((a, b) => b.updatedAt - a.updatedAt), [tasks]);
  const open = all.filter((t) => t.status === 'running' || t.status === 'queued');
  const closed = all.filter((t) => t.status !== 'running' && t.status !== 'queued').slice(0, 25);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createTask({
        assigneeId,
        title: title.trim(),
        ...(detail.trim() ? { detail: detail.trim() } : {}),
      });
      setTitle('');
      setDetail('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal help="giving-work" title={t('Tasks')} icon="task" onClose={closeDialog} wide>
      <div className="work">
        {!DEMO && (
          <form className="form task-form" onSubmit={submit}>
            <div className="row">
              <label>
                {t('Give to')}
                <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} required>
                  <option value="" disabled>
                    {t('Choose…')}
                  </option>
                  {team.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} — {a.role}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grow">
                {t('Task')}
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t('e.g. Write a one-page launch plan')}
                  minLength={2}
                  maxLength={140}
                  required
                />
              </label>
            </div>
            <label>
              {t('Details (optional)')}
              <textarea
                value={detail}
                onChange={(e) => setDetail(e.target.value)}
                rows={2}
                placeholder={t('What “done” looks like, where to save it…')}
              />
            </label>
            <footer>
              {error && <span className="error">{error}</span>}
              <button
                type="submit"
                className="btn primary"
                disabled={busy || !assigneeId || title.trim().length < 2}
              >
                {busy ? t('Assigning…') : t('Assign')}
              </button>
            </footer>
          </form>
        )}

        <h3>{t('In progress ({n})', { n: open.length })}</h3>
        {open.length === 0 ? (
          <p className="hint">
            {t('No open tasks. Ask your CEO for a plan — they hand out work with these tasks.')}
          </p>
        ) : (
          <ul className="tasks-list">
            {open.map((t) => (
              <TaskRow key={t.id} t={t} />
            ))}
          </ul>
        )}
        {closed.length > 0 && (
          <>
            <h3>{t('Finished')}</h3>
            <ul className="tasks-list">
              {closed.map((t) => (
                <TaskRow key={t.id} t={t} />
              ))}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}

const FOLDERS = ['Journal', 'Deliverables', 'Memory', 'Agents', 'Inbox'] as const;

/** The nightly memory tidy-up: run it now, or every night (one CEO turn a night). */
function DreamControls() {
  const nightly = useStore(worldStore, (s) => !!s.world.company.dream);
  const [note, setNote] = useState<string | null>(null);
  return (
    <span className="dream-controls">
      <button
        type="button"
        className="btn small"
        title={t(
          "Your CEO reads today's journal and deliverables, proposes memories (you approve each) and writes a report",
        )}
        onClick={() =>
          api
            .dream()
            .then((r) => setNote(r.status === 'started' ? t('Tidying up…') : t('Queued')))
            .catch((e: Error) => setNote(e.message))
        }
      >
        <Icon name="night" size={14} /> {t('Tidy up now')}
      </button>
      <label className="muted" title={t('Between 2 and 5 am, one CEO turn a night')}>
        <input
          type="checkbox"
          checked={nightly}
          onChange={(e) => void api.updateCompany({ dream: e.target.checked })}
        />{' '}
        {t('every night')}
      </label>
      {note && <span className="muted">{note}</span>}
    </span>
  );
}

/** The Offivelle Bots vault, readable right here: journal, deliverables, memories, profiles. */
export function VaultPanel() {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api.vault>> | null>(null);
  const [folder, setFolder] = useState<(typeof FOLDERS)[number]>('Journal');
  const [open, setOpen] = useState<{ path: string; text: string; obsidian: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useStore(worldStore, (s) => s.world.seq);

  // Refresh the list as the world changes (new deliverables, journal lines).
  useEffect(() => {
    void seq;
    api
      .vault()
      .then(setInfo)
      .catch((e: Error) => setError(e.message));
  }, [seq]);

  const notes = (info?.recent ?? []).filter((p) => p.startsWith(`${folder}/`));
  const show = (path: string) =>
    api
      .vaultNote(path)
      .then(setOpen)
      .catch((e: Error) => setError(e.message));

  return (
    <Modal help="vault-and-memory" title={t('Company memory')} icon="vault" onClose={closeDialog} wide>
      <div className="work vault">
        {info && !info.enabled ? (
          <p className="hint">{t('The Offivelle Bots vault is off.')}</p>
        ) : (
          <>
            <div className="vault-head">
              <span className="muted">{info?.path}</span>
              <DreamControls />
              {info?.obsidian && (
                <a className="btn small" href={info.obsidian}>
                  <Brand id="obsidian" size={14} /> {t('Open in Obsidian')}
                </a>
              )}
            </div>
            <div className="vault-tabs">
              {FOLDERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`choice${f === folder ? ' on' : ''}`}
                  onClick={() => {
                    setFolder(f);
                    setOpen(null);
                  }}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="vault-body">
              <ul className="vault-list">
                {notes.length === 0 && <li className="muted">{t('Nothing here yet.')}</li>}
                {notes.map((p) => (
                  <li key={p}>
                    <button
                      type="button"
                      className={`link${open?.path === p ? ' on' : ''}`}
                      onClick={() => void show(p)}
                    >
                      {p.slice(folder.length + 1).replace(/\.md$/, '')}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="vault-note">
                {open ? (
                  <>
                    <a className="btn small ghost" href={open.obsidian}>
                      <Brand id="obsidian" size={14} /> {t('Open this note in Obsidian')}
                    </a>
                    <div className="markdown">
                      <Markdown>
                        {open.text.replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_m, p, t) => `**${t || p}**`)}
                      </Markdown>
                    </div>
                  </>
                ) : (
                  <p className="hint">
                    {t(
                      'Pick a note. Agents add to this vault as they work; memories appear after you approve them.',
                    )}
                  </p>
                )}
              </div>
            </div>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </Modal>
  );
}
