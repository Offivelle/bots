import { useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { DemoChat } from '../demo/DemoParts.tsx';
import { DEMO } from '../demo/mode.ts';
import { t, tp, tx } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import { api } from '../net/api.ts';
import { useMe } from '../net/useMe.ts';
import { openDialog, selectAgent, setEditingAgent, toggleFollow, worldStore } from '../state/worldStore.ts';
import { Brand, PROVIDER_BRAND } from '../ui/Brand.tsx';
import { Icon } from '../ui/icons.tsx';
import { roomsById } from '../world/floorplan.ts';
import { lookFor, portraitUrl, usePeople } from '../world/people.ts';
import { AgentEditor } from './AgentEditor.tsx';
import { openBriefing } from './Briefing.tsx';
import { ChatPanel } from './ChatPanel.tsx';
import {
  clock,
  describeEvent,
  doingIcon,
  doingLine,
  isFeedWorthy,
  statusColor,
  statusLabel,
} from './format.ts';

const PROVIDER_LABEL = {
  claude: tx('Claude (your login)'),
  codex: tx('Codex (your login)'),
  ollama: tx('Ollama (local model)'),
  unknown: tx('Unknown'),
} as const;

export function AgentCard() {
  const id = useStore(worldStore, (s) => s.selectedAgentId);
  const agent = useStore(worldStore, (s) => (id ? s.world.agents[id] : undefined));
  const follow = useStore(worldStore, (s) => s.camera === 'follow');
  const editing = useStore(worldStore, (s) => s.editingAgent);
  const departments = useStore(worldStore, (s) => s.world.departments);
  const events = useStore(
    worldStore,
    useShallow((s) =>
      id ? s.feed.filter((e) => e.agentId === id && e.kind !== 'message' && isFeedWorthy(e)).slice(-12) : [],
    ),
  );
  const [showDetails, setShowDetails] = useState(false);
  const task = useStore(
    worldStore,
    useShallow((s) => {
      const open = Object.values(s.world.tasks)
        .filter((t) => t.assigneeId === id && (t.status === 'running' || t.status === 'queued'))
        .sort((a, b) => a.createdAt - b.createdAt);
      const first = open[0];
      return first ? { title: first.title, status: first.status, more: open.length - 1 } : null;
    }),
  );
  const people = usePeople();
  const onPhone = !!useMe()?.device;
  const [resumeError, setResumeError] = useState<string | null>(null);
  if (!id || !agent) return null;
  const look = lookFor(agent.id, agent.appearance, people);
  const portrait = people.find((p) => p.id === look)?.portrait ? look : null;
  const room = roomsById.get(agent.homeRoomId);
  const department = departments[agent.departmentId];
  const isCeo = agent.positionId === 'ceo';
  const canTalk = agent.kind === 'managed';

  return (
    <aside
      className={`card glass${canTalk ? ' talk' : ''}`}
      aria-label={t('{name} details', { name: agent.name })}
    >
      <header>
        <button
          type="button"
          disabled={DEMO}
          className="avatar edit-avatar"
          style={{ background: room?.accent ?? '#888' }}
          onClick={() => setEditingAgent(!editing)}
          aria-label={t('Edit {name}', { name: agent.name })}
          title={t('Edit {name} — name, look, brain and more', { name: agent.name })}
        >
          {portrait ? <img src={portraitUrl(portrait)} alt="" /> : agent.name.slice(0, 1)}
          {!DEMO && (
            <span className="avatar-pen" aria-hidden="true">
              <Icon name="edit" size={11} strokeWidth={2.4} />
            </span>
          )}
        </button>
        <div className="title">
          <h2>
            {isCeo && (
              <span className="crown" title={t('CEO')}>
                <Icon name="crown" size={15} fill="currentColor" strokeWidth={0} />
              </span>
            )}
            {agent.name}
          </h2>
          <p>
            {agent.role} · {department?.name ?? room?.name ?? agent.homeRoomId}
          </p>
        </div>
        {!DEMO && (
          <button
            type="button"
            className={`btn icon small${editing ? ' on' : ''}`}
            onClick={() => setEditingAgent(!editing)}
            aria-pressed={editing}
            aria-label={t('Edit')}
            title={
              editing
                ? t('Back to the chat')
                : t('Edit {name} — name, look, brain and more', { name: agent.name })
            }
          >
            <Icon name="edit" size={15} />
          </button>
        )}
        <button
          type="button"
          className="btn icon small"
          onClick={() => selectAgent(null)}
          aria-label={t('Close')}
        >
          <Icon name="close" size={15} />
        </button>
      </header>

      {editing && <AgentEditor key={agent.id} agent={agent} onDone={() => setEditingAgent(false)} />}

      <div className="status-row" hidden={editing}>
        <span className="status">
          <span
            className="status-dot-live"
            style={{ background: statusColor(agent), color: statusColor(agent) }}
          />
          {statusLabel(agent)}
        </span>
        <span className="badge">
          {agent.provider !== 'unknown' && <Brand id={PROVIDER_BRAND[agent.provider]} size={13} />}
          {t(PROVIDER_LABEL[agent.provider])}
        </span>
      </div>

      {agent.held && !editing && (
        // Paused on their own (e.g. the flood guard): background work waits until resumed.
        <div className="held">
          <p>
            <Icon name="pause" size={14} /> {t('Paused: they asked for your OK too often.')}{' '}
            <span className="muted">
              {onPhone ? t('Resume them on the Mac.') : t('Look at what they asked, then resume them.')}
            </span>
          </p>
          <div className="row">
            <button type="button" className="btn small" onClick={() => openDialog('approvals')}>
              {t('Their requests')}
            </button>
            {!onPhone && !DEMO && (
              <button
                type="button"
                className="btn small primary"
                onClick={() => {
                  setResumeError(null);
                  api.updateAgent(agent.id, { held: '' }).catch((e: Error) => setResumeError(e.message));
                }}
              >
                <Icon name="play" size={14} /> {t('Resume')}
              </button>
            )}
          </div>
          {resumeError && <p className="error">{resumeError}</p>}
        </div>
      )}

      {task && !editing && (
        <button type="button" className="current-task" onClick={() => openDialog('tasks')}>
          <Icon name="task" size={14} />{' '}
          {task.status === 'running'
            ? tr('Working on: {task}', { task: <b>{task.title}</b> })
            : tr('Next up: {task}', { task: <b>{task.title}</b> })}
          {task.more > 0 && <span className="muted"> {tp(task.more, '+{n} more', '+{n} more')}</span>}
        </button>
      )}

      {canTalk && !editing && (
        <button
          type="button"
          className="btn small watch-agent"
          onClick={() => openDialog('screen')}
          title={t('See step by step what they are doing, and the thing they are making')}
        >
          <Icon name="monitor" size={14} /> {t('Watch {name} work', { name: agent.name })}
        </button>
      )}

      {canTalk && !editing && !DEMO && agent.status !== 'idle' && agent.status !== 'offline' && (
        <button
          type="button"
          className="btn small danger stop-agent"
          onClick={() => void api.stopAgent(agent.id)}
          title={t("Stop what they're doing right now")}
        >
          <Icon name="stop" size={14} /> {t('Stop')}
        </button>
      )}

      {canTalk ? (
        // Kept while editing (hidden), so a draft or a voice conversation carries on.
        DEMO ? (
          <DemoChat agent={agent} />
        ) : (
          <ChatPanel agent={agent} hidden={editing} />
        )
      ) : (
        !editing && (
          <p className="doing">
            <Icon name={doingIcon(agent)} size={14} /> {doingLine(agent)}
          </p>
        )
      )}

      {isCeo && !editing && !DEMO && (
        <div className="row ceo-links">
          <button type="button" className="btn small" onClick={() => openDialog('brief')}>
            <Icon name="file" size={14} /> {t('Company brief')}
          </button>
          <button type="button" className="btn small" onClick={() => openDialog('company')}>
            <Icon name="building" size={14} /> {t('Company & CEO')}
          </button>
          <button type="button" className="btn small" onClick={() => void openBriefing({ hours: 24 })}>
            <Icon name="done" size={14} /> {t('Last 24 hours')}
          </button>
        </div>
      )}

      <div className="actions" hidden={editing}>
        <button type="button" className={`btn small${follow ? ' on' : ''}`} onClick={toggleFollow}>
          <Icon name="follow" size={14} /> {follow ? t('Following') : t('Follow')} <kbd>F</kbd>
        </button>
        <button type="button" className="btn small ghost" onClick={() => setShowDetails((v) => !v)}>
          {showDetails ? t('Hide activity') : t('Show activity')}
        </button>
      </div>

      {(showDetails || !canTalk) && !editing && (
        <>
          <dl className="stats">
            <div>
              <dt>{t('Tool calls')}</dt>
              <dd>{agent.stats.tools}</dd>
            </div>
            <div>
              <dt>{t('Errors')}</dt>
              <dd>{agent.stats.errors}</dd>
            </div>
            <div>
              <dt>{t('Lines')}</dt>
              <dd>
                <span className="add">+{agent.stats.linesAdded}</span>{' '}
                <span className="del">−{agent.stats.linesRemoved}</span>
              </dd>
            </div>
            <div>
              <dt>{t('Est. cost')}</dt>
              <dd>${agent.stats.costUsd.toFixed(2)}</dd>
            </div>
          </dl>
          <h3>{t('Live')}</h3>
          <ol className="mini-feed">
            {events.length === 0 && <li className="empty">{t('No activity yet.')}</li>}
            {events.map((ev) => {
              const d = describeEvent(ev);
              return (
                <li key={ev.seq} className={d.tone ?? ''}>
                  <time>{clock(ev.ts)}</time>
                  <span className={`icon${d.tone ? ` i-${d.tone}` : ''}`}>
                    <Icon name={d.icon} size={13} />
                  </span>
                  <span className="text">{d.text}</span>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </aside>
  );
}
