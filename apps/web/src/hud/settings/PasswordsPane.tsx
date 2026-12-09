import { useCallback, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../../i18n/index.ts';
import { api, type SavedLogin } from '../../net/api.ts';
import { worldStore } from '../../state/worldStore.ts';
import { Group, Row } from './Settings.tsx';

/**
 * Website logins the bots may use without seeing them (daemon: safe/). A password goes in once
 * and is never shown again, not here and not to any bot: Offivelle Bots types it into the page
 * itself, only on the login's own site, inside the bot's own computer.
 */
export function PasswordsPane() {
  const agents = useStore(worldStore, (s) => s.world.agents);
  const [safe, setSafe] = useState<{ locked: boolean; weak: boolean; logins: SavedLogin[] } | null>(null);
  const [draft, setDraft] = useState({ site: '', username: '', password: '', label: '' });
  const [who, setWho] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api
        .safe()
        .then(setSafe)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => void load(), [load]);
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    void work()
      .then(load)
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  // Only bots with a computer of their own can sign in anywhere.
  const withComputer = Object.values(agents).filter((a) => a.computer === 'box' || a.computer === 'box-ask');
  const names = (list: string[] | 'all') =>
    list === 'all'
      ? t('every bot with a computer')
      : list.length === 0
        ? t('no bot yet')
        : list.map((id) => agents[id]?.name ?? id).join(', ');
  if (!safe) return error ? <p className="setup-warn">{error}</p> : null;
  return (
    <>
      <p className="hint">
        {t(
          'Save a website login once, and choose which bots may use it. A bot asks to sign in; Offivelle Bots types the username and password into the page for it, only on that site, in the bot’s own computer. No bot ever sees them.',
        )}
      </p>
      {safe.locked && (
        <p className="setup-warn">
          {t('The saved logins are locked. Open Offivelle Bots on this computer to use them.')}
        </p>
      )}
      {safe.weak && (
        <p className="hint">
          {t(
            'This computer has no system safe for the key, so it is kept in a file only your user can read. That is weaker: use the desktop app where you can.',
          )}
        </p>
      )}
      {error && <p className="setup-warn">{error}</p>}
      <Group title={t('Saved logins')}>
        {safe.logins.length === 0 && <Row label={t('None yet')} />}
        {safe.logins.map((l) => (
          <Row
            key={l.id}
            label={`${l.label}${l.usernameHint ? ` · ${l.usernameHint}` : ''}`}
            hint={t('{site} · may be used by {who}', { site: l.site, who: names(l.agents) })}
          >
            <select
              aria-label={t('Who may use {name}', { name: l.label })}
              value=""
              disabled={busy}
              onChange={(e) => {
                const id = e.target.value;
                if (!id) return;
                const next =
                  id === '*'
                    ? 'all'
                    : l.agents === 'all'
                      ? [id]
                      : l.agents.includes(id)
                        ? l.agents.filter((x) => x !== id)
                        : [...l.agents, id];
                run(() => api.updateSavedLogin(l.id, { agents: next }));
              }}
            >
              <option value="">{t('Change who may use it…')}</option>
              <option value="*">{t('Every bot with a computer')}</option>
              {withComputer.map((a) => (
                <option key={a.id} value={a.id}>
                  {l.agents !== 'all' && l.agents.includes(a.id) ? `✓ ${a.name}` : a.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn small ghost"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    t('Remove the saved login {name}? Bots can no longer sign in with it.', {
                      name: l.label,
                    }),
                  )
                )
                  run(() => api.removeSavedLogin(l.id));
              }}
            >
              {t('Remove')}
            </button>
          </Row>
        ))}
      </Group>
      <Group
        title={t('Save a login')}
        foot={
          withComputer.length === 0
            ? t('No bot has a computer of its own yet: switch one on in its settings first.')
            : undefined
        }
      >
        <Row label={t('Website')}>
          <input
            value={draft.site}
            placeholder="https://example.com"
            aria-label={t('Website')}
            onChange={(e) => setDraft({ ...draft, site: e.target.value })}
          />
        </Row>
        <Row label={t('Username or email')}>
          <input
            value={draft.username}
            autoComplete="off"
            aria-label={t('Username or email')}
            onChange={(e) => setDraft({ ...draft, username: e.target.value })}
          />
        </Row>
        <Row label={t('Password')} hint={t('It is never shown again.')}>
          <input
            type="password"
            value={draft.password}
            autoComplete="new-password"
            aria-label={t('Password')}
            onChange={(e) => setDraft({ ...draft, password: e.target.value })}
          />
        </Row>
        <Row label={t('Name (optional)')}>
          <input
            value={draft.label}
            placeholder={t('e.g. Shop admin')}
            aria-label={t('Name (optional)')}
            onChange={(e) => setDraft({ ...draft, label: e.target.value })}
          />
        </Row>
        <Row label={t('Who may use it')}>
          <div className="checks">
            {withComputer.map((a) => (
              <label key={a.id}>
                <input
                  type="checkbox"
                  checked={who.includes(a.id)}
                  onChange={(e) => setWho(e.target.checked ? [...who, a.id] : who.filter((x) => x !== a.id))}
                />{' '}
                {a.name}
              </label>
            ))}
          </div>
        </Row>
        <Row label="">
          <button
            type="button"
            className="btn small"
            disabled={busy || safe.locked || !draft.site.trim() || !draft.password}
            onClick={() =>
              run(async () => {
                await api.saveLogin({ ...draft, label: draft.label.trim() || undefined, agents: who });
                setDraft({ site: '', username: '', password: '', label: '' });
                setWho([]);
              })
            }
          >
            {t('Save')}
          </button>
        </Row>
      </Group>
    </>
  );
}
