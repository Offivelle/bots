import { pendingApprovals } from '@offivelle/world-core';
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { GetButton } from '../demo/DemoParts.tsx';
import { DEMO } from '../demo/mode.ts';
import { t, tp, tx } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import { api } from '../net/api.ts';
import { useSystemInfo } from '../net/useSystem.ts';
import { setSetting, settingsStore } from '../state/settings.ts';
import {
  focusRoom,
  openDialog,
  openOwnerTerminal,
  openSettings,
  selectAgent,
  worldStore,
} from '../state/worldStore.ts';
import { AppMark } from '../ui/AppMark.tsx';
import { Brand } from '../ui/Brand.tsx';
import { Icon } from '../ui/icons.tsx';
import { floorplan } from '../world/floorplan.ts';
import { openLibrary } from './library/store.ts';
import { WorldSwitcher } from './WorldSwitcher.tsx';
import { current, openSwitcher, several, switcherStore, type WorldsList, worldsBridge } from './worlds.ts';

const CONNECTION_LABEL = {
  connecting: tx('Connecting…'),
  live: tx('Live'),
  offline: tx('Reconnecting…'),
  unauthorized: tx('Signed out'),
} as const;

/** Keeps {n} in a counted label (tp), so the number can be shown in bold where the language puts it. */
const HOLE = { n: '{n}' };
const counted = (n: number, label: string) => tr(label, { n: <b>{n}</b> });

function useClock(): string {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Hold for 1.5 s to stop everything; one click releases it. */
function KillButton({ engaged }: { engaged: boolean }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | null>(null);
  const cancel = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  if (engaged) {
    return (
      <button
        type="button"
        className="btn danger on"
        onClick={() => void api.killswitch(false)}
        title={t('Let agents work again')}
      >
        <Icon name="power" /> {t('Release')}
      </button>
    );
  }
  return (
    <button
      type="button"
      className={`btn danger kill${holding ? ' holding' : ' icon'}`}
      title={t('Stop everything — hold for 1.5 seconds to stop every agent now')}
      aria-label={t('Stop everything (hold)')}
      onPointerDown={() => {
        setHolding(true);
        timer.current = window.setTimeout(() => {
          cancel();
          void api.killswitch(true);
        }, 1500);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.shiftKey) void api.killswitch(true);
      }}
    >
      <Icon name="power" />
      {holding && t('Hold…')}
    </button>
  );
}

function resetTime(sec?: number): string {
  if (!sec) return '';
  const d = new Date(sec * 1000);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Today's API-equivalent cost of agent runs, against the daily budget if one is set. */
function SpendChip() {
  const today = useStore(worldStore, (s) => s.world.today);
  const budget = useStore(worldStore, (s) => s.world.company.dailyBudgetUsd ?? 0);
  const isToday = today.date === new Date().toISOString().slice(0, 10);
  const cost = isToday ? today.costUsd : 0;
  const over = budget > 0 && cost >= budget;
  return (
    <button
      type="button"
      className={`chip${over ? ' hot' : ''}`}
      onClick={() => openDialog('company')}
      title={tp(
        isToday ? today.turns : 0,
        "Today's agent runs: {cost} API-equivalent, {n} turn. Your plan covers this; the budget only limits work agents start on their own. Click to set it.",
        "Today's agent runs: {cost} API-equivalent, {n} turns. Your plan covers this; the budget only limits work agents start on their own. Click to set it.",
        { cost: `$${cost.toFixed(2)}` },
      )}
    >
      <Icon name="spend" size={14} /> <b>{cost.toFixed(2)}</b>
      {budget > 0 && <span className="muted"> / {budget}</span>}
    </button>
  );
}

/** How much of the Claude plan's 5-hour and weekly windows is used (from the latest run). */
function QuotaChip() {
  const quota = useStore(worldStore, (s) => s.world.quota);
  const plan = useSystemInfo()?.claude.auth?.subscriptionType;
  const five = quota?.windows?.five_hour;
  const week = quota?.windows?.seven_day;
  // Nothing to show until a Claude run has reported the plan's figures (and never for other brains).
  if (!quota || (!five && !week)) return null;
  const pct = (u?: number) => Math.round((u ?? 0) * 100);
  const worst = Math.max(five?.utilization ?? 0, week?.utilization ?? 0);
  const extra = quota.overage?.using;
  const tone = extra || quota.status === 'rejected' || worst >= 0.9 ? ' hot' : worst >= 0.7 ? ' warm' : '';
  const planName = plan
    ? t('Claude {plan} plan', { plan: `${plan[0]?.toUpperCase()}${plan.slice(1)}` })
    : t('Claude plan');
  const extraLine =
    quota.overage?.status === 'rejected'
      ? t('Paid extra usage is off: nothing is ever billed beyond your plan.')
      : extra
        ? t(
            'Runs are now billed as paid extra usage at API rates — background work waits; your own messages still go through.',
          )
        : t(
            'If your plan’s included use runs out, background work waits rather than paying for extra usage.',
          );
  return (
    <span
      className={`chip quota${tone}`}
      title={t(
        '{plan} — 5-hour window: {five}% (resets {fiveResets}) · week: {week}% (resets {weekResets}). Background work pauses at 90% of the 5-hour window. {extra}',
        {
          plan: planName,
          five: pct(five?.utilization),
          fiveResets: resetTime(five?.resetsAt),
          week: pct(week?.utilization),
          weekResets: resetTime(week?.resetsAt),
          extra: extraLine,
        },
      )}
    >
      <Brand id="claude" size={14} />
      <span className="meter">
        <i style={{ width: `${pct(five?.utilization)}%` }} />
      </span>
      {extra ? (
        <>
          <Icon name="card" size={14} /> {t('extra usage')}
        </>
      ) : (
        tr('5h {five} · wk {week}', {
          five: <b>{pct(five?.utilization)}%</b>,
          week: <b>{pct(week?.utilization)}%</b>,
        })
      )}
    </span>
  );
}

/** A plan window's short name, from the name the daemon gives it (`five_hour`, `seven_day`, `30_day`). */
function windowLabel(name: string): string {
  if (name === 'five_hour') return t('5h');
  if (name === 'seven_day') return t('wk');
  const m = /^(\d+)_(day|hour|minute)$/.exec(name);
  if (!m) return name;
  return m[2] === 'day'
    ? t('{n}d', { n: m[1] as string })
    : m[2] === 'hour'
      ? t('{n}h', { n: m[1] as string })
      : t('{n}min', { n: m[1] as string });
}

/**
 * How much of the ChatGPT plan is used, as Codex itself recorded it after the newest run. Shown
 * once a run on the ChatGPT plan has reported it; a free plan has one long window, a paid one a
 * 5-hour and a weekly one.
 */
function CodexQuotaChip() {
  const quota = useStore(worldStore, (s) => s.world.codexQuota);
  const windows = Object.entries(quota?.windows ?? {});
  if (!quota || windows.length === 0) return null;
  const pct = (u?: number) => Math.round((u ?? 0) * 100);
  const worst = Math.max(...windows.map(([, w]) => w.utilization ?? 0));
  const tone = quota.status === 'rejected' || worst >= 0.9 ? ' hot' : worst >= 0.7 ? ' warm' : '';
  const planName = quota.plan
    ? t('ChatGPT {plan} plan', { plan: `${quota.plan[0]?.toUpperCase()}${quota.plan.slice(1)}` })
    : t('ChatGPT plan');
  const detail = windows
    .map(([name, w]) =>
      t('{window}: {used}% used (resets {when})', {
        window: windowLabel(name),
        used: pct(w.utilization),
        when: resetTime(w.resetsAt) || t('later'),
      }),
    )
    .join(' · ');
  return (
    <span
      className={`chip quota codex${tone}`}
      title={t('{plan} — {detail}. These are the figures Codex itself recorded after the newest run.', {
        plan: planName,
        detail,
      })}
    >
      <Brand id="codex" size={14} />
      <span className="meter">
        <i style={{ width: `${pct(worst)}%` }} />
      </span>
      {windows.map(([name, w]) => (
        <span key={name}>
          {windowLabel(name)} <b>{pct(w.utilization)}%</b>
        </span>
      ))}
    </span>
  );
}

/** A strip under the top bar while the kill switch or Pause all is on. */
export function SafetyBanner() {
  const killswitch = useStore(worldStore, (s) => s.world.killswitch);
  const paused = useStore(worldStore, (s) => s.world.paused);
  if (!killswitch && !paused) return null;
  return (
    <div className={`safety-banner${killswitch ? ' kill' : ''}`} role="status">
      {killswitch ? (
        <>
          {tr('{state} — every agent is stopped and nothing new starts.', {
            state: <b>{t('Kill switch is on')}</b>,
          })}
          <button type="button" className="btn small" onClick={() => void api.killswitch(false)}>
            {t('Release')}
          </button>
        </>
      ) : (
        <>
          {tr('{state} — tasks and updates wait. Your own messages still go through.', {
            state: <b>{t('Paused')}</b>,
          })}
          <button type="button" className="btn small" onClick={() => void api.pause(false)}>
            {t('Resume')}
          </button>
        </>
      )}
    </div>
  );
}

export function TopBar() {
  const chatView = useStore(settingsStore, (x) => x.view === 'chat');
  const connection = useStore(worldStore, (s) => s.connection);
  // Idle agents, tool calls, lines and spend are for power users: Settings → Appearance turns them on.
  const counters = useStore(settingsStore, (s) => s.showCounters);
  // The desktop app is for running a company: no developer terminal or phone-mode instructions.
  const desktopApp = !!useSystemInfo()?.packaged;
  const companyName = useStore(worldStore, (s) => s.world.company.name);
  // Several companies (the Mac app): the title opens the switcher and names the project.
  const bridge = worldsBridge();
  const [worlds, setWorlds] = useState<WorldsList | null>(null);
  useEffect(() => {
    if (!bridge) return;
    const load = () => void bridge.list().then(setWorlds);
    load();
    return bridge.onChanged(load);
  }, [bridge]);
  const switcherOpen = useStore(switcherStore, (s) => s.open);
  const floorName = floorplan.name.replace(/^.* — /, '');
  const ceo = useStore(
    worldStore,
    useShallow((s) => {
      const c = Object.values(s.world.agents).find((a) => a.positionId === 'ceo');
      return c ? { id: c.id, name: c.name } : null;
    }),
  );
  const summary = useStore(
    worldStore,
    useShallow((s) => {
      const agents = Object.values(s.world.agents);
      let lines = 0;
      for (const a of agents) lines += a.stats.linesAdded;
      return {
        working: agents.filter((a) => a.status === 'working' || a.status === 'thinking').length,
        idle: agents.filter((a) => a.status === 'idle' || a.status === 'offline').length,
        waiting: pendingApprovals(s.world),
        tasks: Object.values(s.world.tasks).filter((t) => t.status === 'running' || t.status === 'queued')
          .length,
        tools: s.world.totals.tools,
        lines,
      };
    }),
  );
  const time = useClock();
  const killswitch = useStore(worldStore, (s) => s.world.killswitch);
  const paused = useStore(worldStore, (s) => s.world.paused);
  // An automation that paused itself (failures) asks for attention.
  const automationsAttention = useStore(worldStore, (s) =>
    Object.values(s.world.automations).some((a) => a.status === 'paused' && !!a.pausedWhy),
  );
  // Something installed that has a problem asks for attention.
  const libraryAttention = useStore(worldStore, (s) =>
    Object.values(s.world.installed).some((i) => i.status === 'error' || !!i.error),
  );
  // An app that needs sign-in again (or has a problem) asks for attention.
  const appsAttention = useStore(worldStore, (s) =>
    Object.values(s.world.connections).some(
      (c) => c.status === 'error' || (c.status === 'needs-login' && c.kind !== 'telegram'),
    ),
  );

  return (
    <header className="topbar glass">
      <button
        type="button"
        className="btn ghost icon menu-btn"
        aria-label={t('Rooms')}
        onClick={() => document.body.classList.toggle('rooms-open')}
      >
        <Icon name="menu" />
      </button>
      <div className="brand">
        <AppMark size={26} className="logo" />
        <button
          type="button"
          className="company"
          onClick={() => (bridge ? openSwitcher(!switcherOpen) : openDialog('company'))}
          title={bridge ? t('Companies and projects') : t('Edit company & CEO')}
          aria-expanded={bridge ? switcherOpen : undefined}
        >
          <strong>{companyName}</strong>
          <small>
            {bridge && several(worlds) ? (current(worlds).project?.name ?? '') : 'Offivelle Bots'} ·{' '}
            {floorName}
          </small>
        </button>
        {bridge && switcherOpen && <WorldSwitcher onClose={() => openSwitcher(false)} />}
      </div>

      <div className="chips">
        <span className={`chip conn ${connection}`}>
          <span className="pulse" />
          {t(CONNECTION_LABEL[connection])}
        </span>
        <span className="chip working">
          <span className="dot" />
          {counted(summary.working, tp(summary.working, '{n} working', '{n} working', HOLE))}
        </span>
        {counters && (
          <span className="chip">
            {counted(summary.idle, tp(summary.idle, '{n} idle', '{n} idle', HOLE))}
          </span>
        )}
        <button
          type="button"
          className={`chip approvals${summary.waiting > 0 ? ' hot' : ''}`}
          title={t('Requests waiting for your approval')}
          onClick={() => openDialog('approvals')}
        >
          <Icon name="wait" size={14} />{' '}
          {summary.waiting > 0
            ? counted(summary.waiting, tp(summary.waiting, '{n} needs you', '{n} needs you', HOLE))
            : counted(summary.waiting, tp(summary.waiting, '{n} waiting', '{n} waiting', HOLE))}
        </button>
        <button
          type="button"
          className="chip"
          title={t('Tasks the company is working on')}
          onClick={() => openDialog('tasks')}
        >
          <Icon name="task" size={14} />{' '}
          {counted(summary.tasks, tp(summary.tasks, '{n} task', '{n} tasks', HOLE))}
        </button>
        {counters && (
          <>
            <span className="chip" title={t('Tool calls since the world began')}>
              <Icon name="tools" size={14} /> <b>{summary.tools}</b>
            </span>
            <span className="chip" title={t('Lines written')}>
              <Icon name="lines" size={14} /> <b>+{summary.lines}</b>
            </span>
            <SpendChip />
          </>
        )}
        {!DEMO && <QuotaChip />}
        {!DEMO && <CodexQuotaChip />}
      </div>

      <div className="right">
        <span className="time">{time}</span>
        {ceo && (
          <button
            type="button"
            className="btn talk"
            aria-label={t('Talk to {name}', { name: ceo.name })}
            title={t('Talk to {name}', { name: ceo.name })}
            onClick={() => {
              focusRoom('ceo');
              selectAgent(ceo.id);
            }}
          >
            <Icon name="talk" /> <span className="btn-label">{t('Talk to {name}', { name: ceo.name })}</span>
          </button>
        )}
        {!DEMO && (
          <button
            type="button"
            className="btn ghost view-switch"
            aria-pressed={chatView}
            aria-label={chatView ? t('Office view') : t('Chat view')}
            title={
              chatView
                ? t('Back to the 3D office')
                : t('Chat view: your team as a messenger, each with its screen. Lighter on this computer.')
            }
            onClick={() => setSetting('view', chatView ? 'office' : 'chat')}
          >
            <Icon name={chatView ? 'building' : 'message'} size={17} />{' '}
            <span className="btn-label">{chatView ? t('Office view') : t('Chat view')}</span>
          </button>
        )}
        {DEMO ? (
          <>
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => openDialog('share')}
              title={t('Share — a picture of this office')}
              aria-label={t('Share your office')}
            >
              <Icon name="share" size={17} />
            </button>
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => openDialog('settings')}
              title={t('Settings — appearance and graphics')}
              aria-label={t('Settings')}
            >
              <Icon name="settings" size={17} />
            </button>
            <GetButton small />
          </>
        ) : (
          <>
            {!desktopApp && (
              <button
                type="button"
                className="btn owner"
                aria-label={t('Owner terminal')}
                onClick={openOwnerTerminal}
                title={t(
                  'Owner: a terminal in the Offivelle Bots source — work with the Builder (Claude Code or Codex) to change the system directly',
                )}
              >
                <Icon name="owner" /> <span className="btn-label">{t('Owner')}</span>
              </button>
            )}
            <button
              type="button"
              className={`btn ghost icon library-btn${libraryAttention ? ' attention' : ''}`}
              onClick={() => openLibrary()}
              title={t(
                'Library — install ready-made teams, art for your office, and tools, skills, programs and apps for your agents',
              )}
              aria-label={t('Library')}
            >
              <Icon name="library" size={17} />
            </button>
            <button
              type="button"
              className={`btn ghost icon apps-btn${appsAttention ? ' attention' : ''}`}
              onClick={() => openDialog('apps')}
              title={t(
                'Apps & connectors — link email, calendar, Notion, GitHub, any MCP server, and Telegram for your phone',
              )}
              aria-label={t('Apps & connectors')}
            >
              <Icon name="apps" size={17} />
            </button>
            <button
              type="button"
              className={`btn ghost icon${automationsAttention ? ' attention' : ''}`}
              onClick={() => openDialog('automations')}
              title={t('Automations — work your agents repeat with no AI (schedules, files, webhooks)')}
              aria-label={t('Automations')}
            >
              <Icon name="automations" size={17} />
            </button>
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => openDialog('hands')}
              title={t('Hands — what your team can do: browse, see, speak, draw, a fast Reflex and more')}
              aria-label={t('Hands')}
            >
              <Icon name="hands" size={17} />
            </button>
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => openDialog('vault')}
              title={t('Company memory — the Offivelle Bots vault (Obsidian)')}
              aria-label={t('Company memory')}
            >
              <Icon name="vault" size={17} />
            </button>
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => openDialog('props')}
              title={t('Make a 3D object (free AI) and put it in a room')}
              aria-label={t('Make a 3D object')}
            >
              <Icon name="make3d" size={17} />
            </button>
            <button
              type="button"
              className="btn ghost icon phone-btn"
              onClick={() => openSettings('phone')}
              title={t('Your phone — open Offivelle Bots on it, get notifications, approve from anywhere')}
              aria-label={t('Your phone')}
            >
              <Icon name="phone" size={17} />
            </button>
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => openDialog('map')}
              title={t('The Map — everything your company knows about, and how it hangs together')}
              aria-label={t('The Map')}
            >
              <Icon name="map" size={17} />
            </button>
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => openDialog('share')}
              title={t('Share your office — a picture or a timelapse of today')}
              aria-label={t('Share your office')}
            >
              <Icon name="share" size={17} />
            </button>
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => openDialog('settings')}
              title={t('Settings — appearance, graphics, brains (⌘,)')}
              aria-label={t('Settings')}
            >
              <Icon name="settings" size={17} />
            </button>
            <button
              type="button"
              className="btn primary"
              aria-label={t('Hire')}
              title={t('Hire someone')}
              onClick={() => openDialog('hire')}
            >
              <Icon name="hire" /> <span className="btn-label">{t('Hire')}</span>
            </button>
            <button
              type="button"
              className={`btn ghost${paused ? ' on' : ' icon'}`}
              onClick={() => void api.pause(!paused)}
              title={
                paused
                  ? t('Let tasks and updates run again')
                  : t('Pause all — running turns finish; tasks and updates wait')
              }
              aria-label={paused ? t('Resume') : t('Pause all')}
            >
              {paused ? (
                <>
                  <Icon name="play" /> {t('Resume')}
                </>
              ) : (
                <Icon name="pause" size={17} />
              )}
            </button>
            <KillButton engaged={killswitch} />
          </>
        )}
      </div>
    </header>
  );
}
