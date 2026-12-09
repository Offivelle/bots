import type { AgentEvent, AgentState } from '@offivelle/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { t, tp } from '../../i18n/index.ts';
import { api } from '../../net/api.ts';
import { markOfficeShown } from '../../state/loading.ts';
import { editAgent, openDialog, selectAgent, worldStore } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { ChatPanel } from '../ChatPanel.tsx';
import { doingLine, statusColor } from '../format.ts';
import { ScreenBody } from '../screen/Screen.tsx';
import { AgentApprovals } from '../Work.tsx';

/** The newest thing each agent said, and how many of its messages arrived after `seen`. */
function useLastWords(seen: Record<string, number>): Record<string, { text: string; unread: number }> {
  const feed = useStore(worldStore, (s) => s.feed);
  return useMemo(() => {
    const out: Record<string, { text: string; unread: number }> = {};
    for (const e of feed as AgentEvent[]) {
      const chat = (e.data as { chat?: { from?: string } } | undefined)?.chat;
      if (e.kind !== 'message' || chat?.from !== 'agent' || !e.text) continue;
      const entry = out[e.agentId] ?? { text: '', unread: 0 };
      entry.text = e.text;
      if (e.seq > (seen[e.agentId] ?? Number.POSITIVE_INFINITY)) entry.unread += 1;
      out[e.agentId] = entry;
    }
    return out;
  }, [feed, seen]);
}

/**
 * The Chat view: the whole window as a messenger. The team on the left, the conversation with
 * one of them in the middle, and beside it that agent's Screen (its steps in plain words and
 * the thing it is making). The 3D office is not drawn at all while this view is open, so it
 * suits a small computer, and people who would rather read than watch.
 */
export function ChatView() {
  const agents = useStore(worldStore, (s) => s.world.agents);
  const departments = useStore(worldStore, (s) => s.world.departments);
  const approvals = useStore(worldStore, (s) => s.world.approvals);
  const seq = useStore(worldStore, (s) => s.world.seq);
  const team = useMemo(
    () =>
      Object.values(agents)
        .filter((a) => a.kind === 'managed')
        // The CEO first, then by department, then by name.
        .sort(
          (a, b) =>
            Number(b.positionId === 'ceo') - Number(a.positionId === 'ceo') ||
            a.departmentId.localeCompare(b.departmentId) ||
            a.name.localeCompare(b.name),
        ),
    [agents],
  );
  const [current, setCurrent] = useState<string | null>(null);
  const [side, setSide] = useState<'chat' | 'screen'>('chat');
  // The newest event each agent's conversation was looked at: messages after it are unread.
  const [seen, setSeen] = useState<Record<string, number>>({});
  const latest = useRef(seq);
  latest.current = seq;
  const agent: AgentState | undefined = (current ? agents[current] : undefined) ?? team[0];
  const words = useLastWords(seen);

  // "Talk to CEO" in the top bar, a notice that was clicked: whoever gets selected is shown here.
  const selected = useStore(worldStore, (s) => s.selectedAgentId);
  useEffect(() => {
    if (selected) setCurrent(selected);
  }, [selected]);
  // Nothing to load here: the opening picture can go at once.
  useEffect(() => markOfficeShown(), []);
  // Whoever is being looked at has nothing unread; everyone else counts from when this view opened.
  useEffect(() => {
    setSeen((before) => {
      const next = { ...before };
      for (const a of team) if (next[a.id] === undefined) next[a.id] = latest.current;
      if (agent) next[agent.id] = Number.POSITIVE_INFINITY;
      return next;
    });
  }, [team, agent]);
  const pick = (id: string) => {
    // Leaving a conversation: what arrives from now on is unread there.
    if (agent && agent.id !== id) setSeen((before) => ({ ...before, [agent.id]: latest.current }));
    setCurrent(id);
  };
  const waiting = (id: string) =>
    Object.values(approvals).filter((a) => a.status === 'pending' && a.requestedBy === id).length;

  if (!agent) {
    return (
      <div className="chat-view">
        <p className="hint chat-view-empty">
          {t('Nobody on the team yet. Set up your company first, then talk to your CEO here.')}
        </p>
      </div>
    );
  }
  const working = agent.status !== 'idle' && agent.status !== 'offline';
  return (
    <div className={`chat-view show-${side}`}>
      <nav className="chat-bots glass" aria-label={t('Your team')}>
        <ul>
          {team.map((a) => {
            const asks = waiting(a.id);
            const unread = a.id === agent.id ? 0 : (words[a.id]?.unread ?? 0);
            return (
              <li key={a.id}>
                <button
                  type="button"
                  className={`chat-bot${a.id === agent.id ? ' on' : ''}`}
                  aria-current={a.id === agent.id ? 'true' : undefined}
                  onClick={() => pick(a.id)}
                >
                  <span className="dot" style={{ background: statusColor(a) }} aria-hidden="true" />
                  <span className="chat-bot-who">
                    <strong>{a.name}</strong>
                    <span className="muted">
                      {a.role}
                      {departments[a.departmentId] ? ` · ${departments[a.departmentId]?.name}` : ''}
                    </span>
                    <span className="chat-bot-line">
                      {a.status !== 'idle' && a.status !== 'offline'
                        ? doingLine(a)
                        : (words[a.id]?.text ?? doingLine(a))}
                    </span>
                  </span>
                  {asks > 0 && (
                    <span className="badge warn" title={t('Waiting for your OK')}>
                      {tp(asks, '{n} to decide', '{n} to decide')}
                    </span>
                  )}
                  {unread > 0 && (
                    <span className="badge" title={t('New messages')}>
                      {tp(unread, '{n} new', '{n} new')}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <section className="chat-talk glass" aria-label={t('Conversation with {name}', { name: agent.name })}>
        <header className="chat-talk-head">
          <span className="dot" style={{ background: statusColor(agent) }} aria-hidden="true" />
          <div className="chat-bot-who">
            <strong>{agent.name}</strong>
            <span className="muted">{doingLine(agent)}</span>
          </div>
          {working && (
            <button type="button" className="btn small danger" onClick={() => void api.stopAgent(agent.id)}>
              <Icon name="stop" size={14} /> {t('Stop')}
            </button>
          )}
          <button
            type="button"
            className="btn small ghost"
            onClick={() => editAgent(agent.id)}
            title={t('Name, look, brain and abilities')}
          >
            <Icon name="settings" size={14} /> {t('Details')}
          </button>
          <button type="button" className="btn small chat-side-switch" onClick={() => setSide('screen')}>
            <Icon name="monitor" size={14} /> {t('Screen')}
          </button>
        </header>
        <AgentApprovals agentId={agent.id} />
        {/* A fresh panel per agent: each conversation keeps its own draft and place. */}
        <ChatPanel key={agent.id} agent={agent} />
      </section>

      <section className="chat-screen glass" aria-label={t('{name}’s screen', { name: agent.name })}>
        <header className="chat-talk-head">
          <strong>{t('{name}’s screen', { name: agent.name })}</strong>
          <button type="button" className="btn small chat-side-switch" onClick={() => setSide('chat')}>
            <Icon name="message" size={14} /> {t('Chat')}
          </button>
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              selectAgent(agent.id);
              openDialog('screen');
            }}
            title={t('Open the screen as large as the window')}
          >
            <Icon name="monitor" size={14} /> {t('Larger')}
          </button>
        </header>
        <ScreenBody key={agent.id} agentId={agent.id} />
      </section>
    </div>
  );
}
