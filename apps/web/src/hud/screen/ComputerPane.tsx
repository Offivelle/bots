import type { AgentState } from '@offivelle/protocol';
import { useCallback, useEffect, useState } from 'react';
import { t } from '../../i18n/index.ts';
import { api, type ComputerStatus } from '../../net/api.ts';
import { Icon } from '../../ui/icons.tsx';

/** Where the bot's screen can be shown: on the computer Offivelle Bots runs on (its door is local). */
const HERE = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

/**
 * The bot's own computer on its Screen: watch what its browser shows, live; take the mouse and
 * keyboard over (to sign in somewhere, or to help it past something); give them back.
 */
export function ComputerPane({ agent }: { agent: AgentState }) {
  const [status, setStatus] = useState<ComputerStatus | null>(null);
  const [runtime, setRuntime] = useState<{ ok: boolean; detail: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const look = useCallback(async () => {
    try {
      const all = await api.computers();
      setRuntime(all.runtime);
      setStatus(all.agents[agent.id] ?? null);
    } catch {
      // the next look tries again
    }
  }, [agent.id]);
  useEffect(() => {
    void look();
    const timer = setInterval(() => void look(), 2500);
    return () => clearInterval(timer);
  }, [look]);

  const act = async (action: 'start' | 'stop' | 'take-over' | 'give-back') => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await api.computerAction(agent.id, action));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (runtime && !runtime.ok)
    return (
      <div className="screen-computer">
        <p className="hint screen-empty">{runtime.detail}</p>
      </div>
    );
  const state = status?.state ?? 'off';
  return (
    <div className="screen-computer">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {state === 'off' && (
        <p className="hint screen-empty">
          {t('{name}’s computer is off. It starts by itself when {name} needs it.', { name: agent.name })}{' '}
          <button type="button" className="btn small" disabled={busy} onClick={() => void act('start')}>
            {t('Start it now')}
          </button>
        </p>
      )}
      {state === 'starting' && (
        <p className="hint screen-empty" role="status">
          <Icon name="waiting" size={14} /> {status?.detail}
        </p>
      )}
      {state === 'error' && (
        <p className="error" role="alert">
          {status?.detail}{' '}
          <button type="button" className="btn small" disabled={busy} onClick={() => void act('start')}>
            {t('Try again')}
          </button>
        </p>
      )}
      {state === 'ready' && status?.view && (
        <>
          <div className="screen-computer-bar">
            {status.takenOver ? (
              <>
                <span className="screen-computer-mode" role="status">
                  {t('You are using it. {name} can look, but not open pages, click or type.', {
                    name: agent.name,
                  })}
                </span>
                <button
                  type="button"
                  className="btn small primary"
                  disabled={busy}
                  onClick={() => void act('give-back')}
                >
                  {t('Give it back')}
                </button>
              </>
            ) : (
              <>
                <span className="screen-computer-mode" role="status">
                  {t('You are watching. {name} is not paused by this.', { name: agent.name })}
                </span>
                <button
                  type="button"
                  className="btn small"
                  disabled={busy}
                  onClick={() => void act('take-over')}
                  title={t(
                    'You get the mouse and keyboard, for example to sign in somewhere. Afterwards {name} asks you before it opens pages, clicks or types there.',
                    { name: agent.name },
                  )}
                >
                  {t('Take over')}
                </button>
              </>
            )}
            <button
              type="button"
              className="btn small ghost"
              disabled={busy}
              onClick={() => void act('stop')}
            >
              {t('Switch it off')}
            </button>
          </div>
          {HERE ? (
            <iframe
              // A new address (watching or in control) loads the screen afresh.
              key={status.view}
              className="screen-computer-view"
              src={status.view}
              title={t('{name}’s computer', { name: agent.name })}
              sandbox="allow-scripts allow-same-origin"
            />
          ) : (
            <p className="hint screen-empty">
              {t('Its screen can be watched on the computer Offivelle Bots runs on.')}
            </p>
          )}
        </>
      )}
    </div>
  );
}
