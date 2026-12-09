import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n/index.ts';
import { api, type ComposioApp } from '../net/api.ts';
import { Icon } from '../ui/icons.tsx';

/** How often, and for how long, the list is read again while a sign-in is open in another tab. */
const POLL_MS = 3000;
const POLL_FOR_MS = 5 * 60_000;

/** The app's own logo from Composio's list; a letter when there is none or it does not load. */
function Logo({ app }: { app: ComposioApp }) {
  const [broken, setBroken] = useState(false);
  if (!app.logo || broken)
    return (
      <span className="composio-logo letter" aria-hidden>
        {app.name.slice(0, 1).toUpperCase()}
      </span>
    );
  return (
    <img
      className="composio-logo"
      src={app.logo}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
    />
  );
}

/**
 * The apps the owner can reach through their Composio account: search, sign in to one (on
 * Composio's page, in a new tab), see which are connected, take one away again.
 */
export function ComposioApps({
  onSignIn,
}: {
  onSignIn: (start: () => Promise<{ authUrl?: string }>) => Promise<boolean>;
}) {
  const [apps, setApps] = useState<ComposioApp[] | null>(null);
  const [next, setNext] = useState<string | undefined>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** A Composio Connect key: the apps are chosen in the owner's Composio account itself. */
  const [connectKey, setConnectKey] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  /** Apps whose sign-in page was opened and has not finished yet → when it was opened. */
  const [waiting, setWaiting] = useState<Record<string, number>>({});
  const asked = useRef(0);

  const load = useCallback(async (search: string) => {
    const mine = ++asked.current;
    try {
      const res = await api.composioApps(search ? { search } : {});
      if (mine !== asked.current) return; // a newer search has been asked since
      setConnectKey(!!res.connect);
      setApps(res.apps);
      setNext(res.next);
      setError(null);
      setWaiting((w) => {
        const still = Object.entries(w).filter(
          ([slug]) => !res.apps.some((a) => a.slug === slug && a.account?.working),
        );
        return still.length === Object.keys(w).length ? w : Object.fromEntries(still);
      });
    } catch (e) {
      if (mine === asked.current) setError((e as Error).message);
    }
  }, []);

  // Typing searches after a short pause.
  useEffect(() => {
    const timer = setTimeout(() => void load(query.trim()), query ? 350 : 0);
    return () => clearTimeout(timer);
  }, [query, load]);

  // While a sign-in is open in another tab, look again every few seconds, and when the owner comes back.
  const pending = Object.keys(waiting).length > 0;
  useEffect(() => {
    if (!pending) return;
    const again = () => void load(query.trim());
    const timer = setInterval(() => {
      setWaiting((w) => {
        const fresh = Object.entries(w).filter(([, at]) => Date.now() - at < POLL_FOR_MS);
        return fresh.length === Object.keys(w).length ? w : Object.fromEntries(fresh);
      });
      again();
    }, POLL_MS);
    window.addEventListener('focus', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', again);
    };
  }, [pending, query, load]);

  const more = async () => {
    if (!next) return;
    try {
      const search = query.trim();
      const res = await api.composioApps({ ...(search ? { search } : {}), cursor: next });
      setApps((a) => [...(a ?? []), ...res.apps.filter((n) => !(a ?? []).some((x) => x.slug === n.slug))]);
      setNext(res.next);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const connect = async (app: ComposioApp) => {
    setBusy(app.slug);
    setError(null);
    try {
      const opened = await onSignIn(async () => ({ authUrl: (await api.composioConnect(app.slug)).url }));
      if (opened) setWaiting((w) => ({ ...w, [app.slug]: Date.now() }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const signOut = async (app: ComposioApp) => {
    if (!app.account) return;
    if (!window.confirm(t('Disconnect {name}? Your agents can no longer work in it.', { name: app.name })))
      return;
    setBusy(app.slug);
    try {
      await api.composioSignOut(app.account.id);
      await load(query.trim());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (connectKey)
    return (
      <section className="composio-apps" aria-label={t('Apps through Composio')}>
        <h4>{t('Apps through Composio')}</h4>
        <p className="hint">
          {t(
            'Composio is connected. Choose your apps (Gmail, Slack…) in your Composio account; every agent allowed to use Composio can then work in them. Reading runs on its own; anything that sends, changes or deletes waits for your OK.',
          )}
        </p>
        <a className="btn small" href="https://dashboard.composio.dev" target="_blank" rel="noreferrer">
          {t('Open my Composio account')}
        </a>
      </section>
    );

  return (
    <section className="composio-apps" aria-label={t('Apps through Composio')}>
      <h4>{t('Apps through Composio')}</h4>
      <p className="hint">
        {t(
          'Connect an app once and every agent allowed to use Composio can work in it. Reading runs on its own; anything that sends, changes or deletes waits for your OK.',
        )}
      </p>
      <input
        className="apps-search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('Search apps (Gmail, Slack, Google Sheets…)')}
        aria-label={t('Search apps')}
      />
      {error && <p className="error">{error}</p>}
      {pending && (
        <p className="lead">
          <Icon name="waiting" size={14} /> {t('Finish signing in in the new tab — this updates by itself.')}
        </p>
      )}
      {!apps && !error && <p className="hint">{t('Loading the apps…')}</p>}
      {apps && apps.length === 0 && <p className="hint">{t('No app with that name.')}</p>}
      <ul className="composio-grid">
        {(apps ?? []).map((app) => {
          const on = !!app.account?.working;
          return (
            <li key={app.slug} className={`composio-card${on ? ' has' : ''}`}>
              <Logo app={app} />
              <div className="app-text">
                <strong>
                  {app.name}
                  {on && <span className="badge">{t('connected')}</span>}
                </strong>
                {app.about && <span className="muted">{app.about}</span>}
              </div>
              {app.noSignIn ? (
                <span className="muted composio-ready">{t('Ready, no sign-in needed')}</span>
              ) : on ? (
                <button
                  type="button"
                  className="btn small ghost"
                  disabled={busy === app.slug}
                  onClick={() => void signOut(app)}
                  aria-label={t('Disconnect {name}', { name: app.name })}
                >
                  {t('Disconnect')}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn small primary"
                  disabled={busy === app.slug}
                  onClick={() => void connect(app)}
                  aria-label={t('Connect {name}', { name: app.name })}
                >
                  {waiting[app.slug] ? t('Open sign-in again') : t('Connect')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {next && (
        <button type="button" className="btn small ghost" onClick={() => void more()}>
          {t('Show more apps')}
        </button>
      )}
    </section>
  );
}
