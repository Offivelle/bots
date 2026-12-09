import {
  type CatalogConnector,
  type Connection,
  type ConnectorTool,
  defaultAccess,
  type ToolAccess,
} from '@offivelle/protocol';
import QRCode from 'qrcode';
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { language, t, tp, tx } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import { type AddConnectionInput, api } from '../net/api.ts';
import { useMe } from '../net/useMe.ts';
import { closeDialog, worldStore } from '../state/worldStore.ts';
import { Brand, type BrandId, SymbolTile } from '../ui/Brand.tsx';
import { Icon, type IconName } from '../ui/icons.tsx';
import { AppPasswordGuide, looksWrong, type MailService, mailService } from './AppPasswordGuide.tsx';
import { ComposioApps } from './ComposioApps.tsx';
import { Modal } from './Modal.tsx';
import { TelegramShows } from './settings/PhonePane.tsx';

type Info = Awaited<ReturnType<typeof api.connectors>>;
type View = { at: 'list' } | { at: 'connect'; entry: CatalogConnector } | { at: 'settings'; id: string };

/** Each app's own logo (ui/brands.generated.ts); email, calendar and unknown apps get a symbol tile. */
const LOGOS: Record<string, BrandId> = {
  telegram: 'telegram',
  notion: 'notion',
  linear: 'linear',
  atlassian: 'atlassian',
  airtable: 'airtable',
  todoist: 'todoist',
  calendly: 'calendly',
  monday: 'monday',
  intercom: 'intercom',
  intercom_eu: 'intercom',
  stripe: 'stripe',
  paypal: 'paypal',
  square: 'square',
  shopify: 'shopify',
  slack: 'slack',
  wix: 'wix',
  webflow: 'webflow',
  github: 'github',
  sentry: 'sentry',
  cloudflare: 'cloudflare',
  supabase: 'supabase',
  netlify: 'netlify',
  huggingface: 'huggingface',
  zapier: 'zapier',
  composio: 'composio',
  browser: 'playwright',
  mcp: 'mcp',
  mcp_local: 'mcp',
};
const SYMBOLS: Record<string, { icon: IconName; tint: 'blue' | 'red' | 'gray' | 'green' }> = {
  email: { icon: 'email', tint: 'blue' },
  calendar: { icon: 'calendar', tint: 'red' },
  klaviyo: { icon: 'mail', tint: 'green' },
  canva: { icon: 'palette', tint: 'blue' },
};
function icon(catalogId: string, size = 34) {
  const brand = LOGOS[catalogId];
  if (brand) return <Brand id={brand} tile size={size} />;
  const symbol = SYMBOLS[catalogId] ?? { icon: 'mcp' as IconName, tint: 'gray' as const };
  return <SymbolTile icon={symbol.icon} tint={symbol.tint} size={size} />;
}

const ACCESS_LABEL: Record<ToolAccess, string> = {
  auto: tx('Runs on its own'),
  ask: tx('Asks you first'),
  off: tx('Off'),
};

function toolKind(t: ConnectorTool): { label: string; cls: string } {
  if (t.readOnly) return { label: tx('reads'), cls: 'reads' };
  if (t.contained) return { label: tx('only in your account'), cls: 'contained' };
  if (t.destructive) return { label: tx('can delete'), cls: 'deletes' };
  return { label: tx('changes things'), cls: 'changes' };
}

function StatusDot({ c }: { c: Connection }) {
  const text =
    c.status === 'connected'
      ? t('Connected')
      : c.status === 'connecting'
        ? t('Connecting…')
        : c.status === 'needs-login'
          ? c.kind === 'telegram'
            ? t('Waiting for your phone')
            : t('Needs sign-in')
          : t('Problem');
  return <span className={`status-dot ${c.status}`}>{text}</span>;
}

/** Open a sign-in page in a new tab. The tab is opened at the click (so it isn't blocked), then pointed at the page. */
function signInWindow(): Window | null {
  const w = window.open('', '_blank');
  if (w) w.opener = null;
  return w;
}

async function signIn(start: () => Promise<{ authUrl?: string }>): Promise<boolean> {
  const w = signInWindow();
  try {
    const res = await start();
    if (res.authUrl && w) {
      w.location.href = res.authUrl;
      return true;
    }
    if (res.authUrl) window.open(res.authUrl, '_blank', 'noopener');
    else w?.close();
    return !!res.authUrl;
  } catch (err) {
    w?.close();
    throw err;
  }
}

// ── Connected ─────────────────────────────────────────────────────────────

/** The brains an app can be kept to (the agent's own brain decides). */
const CONN_BRAINS = [
  { id: 'claude', label: 'Claude', short: 'Claude' },
  { id: 'codex', label: 'ChatGPT (Codex)', short: 'ChatGPT' },
  { id: 'ollama', label: tx('Local models'), short: tx('local') },
] as const;

function ConnectionRow({ c, onOpen }: { c: Connection; onOpen: () => void }) {
  const agents = useStore(worldStore, (s) => s.world.agents);
  const [error, setError] = useState<string | null>(null);
  const shared =
    (c.agents ? c.agents.map((id) => agents[id]?.name ?? id).join(', ') || t('no one') : t('every agent')) +
    (c.brains
      ? ` · ${t('{brains} only', {
          brains: new Intl.ListFormat(language(), { type: 'conjunction' }).format(
            c.brains.map((b) => t(CONN_BRAINS.find((x) => x.id === b)?.short ?? b)),
          ),
        })}`
      : '');
  return (
    <li className={`conn-row ${c.status}`}>
      <span className="conn-icon">{icon(c.catalogId)}</span>
      <div className="conn-info">
        <strong>{c.name}</strong>
        <span className="muted">
          {c.account ?? c.endpoint ?? ''}
          {c.kind !== 'telegram' &&
            c.status === 'connected' &&
            ` · ${tp(c.tools.length, '{n} tool', '{n} tools')} · ${shared}`}
        </span>
        {c.error && <span className="error">{c.error}</span>}
        {error && <span className="error">{error}</span>}
      </div>
      <StatusDot c={c} />
      <div className="conn-actions">
        {c.kind !== 'telegram' && (c.status === 'needs-login' || c.status === 'error') && (
          <button
            type="button"
            className="btn small primary"
            onClick={() => void signIn(() => api.reconnect(c.id)).catch((e: Error) => setError(e.message))}
          >
            {c.status === 'needs-login' ? t('Sign in') : t('Try again')}
          </button>
        )}
        <button type="button" className="btn small" onClick={onOpen}>
          {t('Settings')}
        </button>
      </div>
    </li>
  );
}

function ConnectionSettings({ id, onBack }: { id: string; onBack: () => void }) {
  const c = useStore(worldStore, (s) => s.world.connections[id]);
  const allAgents = useStore(worldStore, (s) => s.world.agents);
  const agents = useMemo(() => Object.values(allAgents).filter((a) => a.kind === 'managed'), [allAgents]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!c) return <p className="hint">{t('This connection was removed.')}</p>;
  const save = (patch: Parameters<typeof api.updateConnector>[1]) =>
    api.updateConnector(c.id, patch).catch((e: Error) => setError(e.message));
  const everyone = !c.agents;
  return (
    <div className="conn-settings">
      <button type="button" className="link" onClick={onBack}>
        <Icon name="back" size={14} /> {t('All apps')}
      </button>
      <h3>
        {icon(c.catalogId, 26)} {c.name} <StatusDot c={c} />
      </h3>
      <p className="muted">{[c.account, c.endpoint].filter(Boolean).join(' · ')}</p>
      {error && <p className="error">{error}</p>}

      {c.kind === 'composio' && c.status === 'connected' && <ComposioApps onSignIn={signIn} />}

      <fieldset className="conn-who">
        <legend>{t('Who can use it')}</legend>
        <label className="check">
          <input type="radio" checked={everyone} onChange={() => void save({ agents: null })} />{' '}
          {t('Every agent')}
        </label>
        <label className="check">
          <input type="radio" checked={!everyone} onChange={() => void save({ agents: c.agents ?? [] })} />{' '}
          {t('Only:')}
        </label>
        {!everyone && (
          <div className="agent-picks">
            {agents.map((a) => (
              <label key={a.id} className="check">
                <input
                  type="checkbox"
                  checked={c.agents?.includes(a.id) ?? false}
                  onChange={(e) =>
                    void save({
                      agents: e.target.checked
                        ? [...(c.agents ?? []), a.id]
                        : (c.agents ?? []).filter((x) => x !== a.id),
                    })
                  }
                />
                {a.name} <span className="muted">· {a.role}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <fieldset className="conn-who">
        <legend>{t('Which brains')}</legend>
        <div className="conn-brains">
          {CONN_BRAINS.map((b) => {
            const on = !c.brains || c.brains.includes(b.id);
            return (
              <label key={b.id} className="check">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={(e) => {
                    const now = CONN_BRAINS.map((x) => x.id).filter((x) =>
                      x === b.id ? e.target.checked : !c.brains || c.brains.includes(x),
                    );
                    // At least one brain; all three is the same as no limit.
                    if (now.length === 0) return;
                    void save({ brains: now.length === CONN_BRAINS.length ? null : now });
                  }}
                />
                <Brand id={b.id} size={14} /> {t(b.label)}
              </label>
            );
          })}
        </div>
        <p className="hint">{t("Agents on a brain you leave out don't get this app's tools.")}</p>
      </fieldset>

      <label className="check trust">
        <input
          type="checkbox"
          checked={!!c.trusted}
          onChange={(e) => void save({ trusted: e.target.checked })}
        />
        <span>
          {tr(
            "{mine} — only I write what's in it. Agents that read it can still act on their own. Leave this off for email, chat, the web, issues and anything other people write.",
            { mine: <b>{t('This is my own data')}</b> },
          )}
        </span>
      </label>

      <h4>{t('Tools ({n})', { n: c.tools.length })}</h4>
      <p className="hint">
        {t(
          'Reading runs on its own. Anything that sends, posts, pays or deletes asks you first — and always does after an agent has read outside content in the same turn.',
        )}
      </p>
      <ul className="tool-list">
        {c.tools.map((tool) => {
          const k = toolKind(tool);
          const access = c.access?.[tool.name] ?? defaultAccess(tool);
          return (
            <li key={tool.name} className="tool-row">
              <div>
                <strong>{tool.title ?? tool.name}</strong>{' '}
                <span className={`tool-kind ${k.cls}`}>{t(k.label)}</span>
                {tool.description && <p className="muted">{tool.description}</p>}
              </div>
              <select
                value={access}
                onChange={(e) => void save({ access: { [tool.name]: e.target.value as ToolAccess } })}
              >
                {(['auto', 'ask', 'off'] as const).map((a) => (
                  <option key={a} value={a}>
                    {t(ACCESS_LABEL[a])}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>

      <footer className="conn-footer">
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void signIn(() => api.reconnect(c.id))
              .catch((e: Error) => setError(e.message))
              .finally(() => setBusy(false));
          }}
        >
          {t('Reconnect / refresh tools')}
        </button>
        <button
          type="button"
          className="btn ghost danger"
          onClick={() => {
            if (
              !window.confirm(
                t('Disconnect {name}? Agents lose its tools; its keys are deleted from this Mac.', {
                  name: c.name,
                }),
              )
            )
              return;
            void api
              .removeConnector(c.id)
              .then(onBack)
              .catch((e: Error) => setError(e.message));
          }}
        >
          {t('Disconnect')}
        </button>
      </footer>
    </div>
  );
}

// ── Telegram ──────────────────────────────────────────────────────────────

function TelegramPanel({ info, onChange }: { info: Info['telegram']; onChange: () => void }) {
  const c = useStore(worldStore, (s) => s.world.connections.telegram);
  const onPhone = !!useMe()?.device;
  const [token, setToken] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (link) void QRCode.toDataURL(link, { margin: 1, width: 200 }).then(setQr);
  }, [link]);
  const paired = c?.status === 'connected';

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.addConnector({ kind: 'telegram', token: token.trim() });
      setToken('');
      if (res.link) setLink(res.link);
      onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (paired) {
    return (
      <div className="form">
        <p className="lead">
          <Icon name="done" size={14} className="i-good" />{' '}
          {tr(
            "Linked to {account}. Approvals, agents' questions and finished tasks come to your phone. In the chat: {status}, {approvals}, {pause}, {stop}, or reply to an agent's message.",
            {
              account: <b>{c?.account}</b>,
              status: <code>/status</code>,
              approvals: <code>/approvals</code>,
              pause: <code>/pause</code>,
              stop: <code>/stop</code>,
            },
          )}
        </p>
        <div className="set-box telegram-shows">
          <TelegramShows info={info} onPhone={onPhone} onChange={onChange} />
        </div>
        <p className="muted">
          {t('Telegram can read bot chats: they are not end-to-end encrypted. Also in Settings → Phone.')}
        </p>
        <footer>
          <button
            type="button"
            className="btn ghost danger"
            onClick={() => void api.removeConnector('telegram').then(onChange)}
          >
            {t('Disconnect')}
          </button>
        </footer>
      </div>
    );
  }

  if (c || link) {
    return (
      <div className="form telegram-pair">
        <p className="lead">
          {tr(
            'Bot {name} is ready. Now open this link on your phone and tap {start} — it works once, for 15 minutes.',
            {
              name: <b>{c?.account ?? ''}</b>,
              start: <b>{t('Start')}</b>,
            },
          )}
        </p>
        <div className="phone">
          {qr && <img src={qr} alt={t('QR code: link your Telegram chat')} />}
          <div>
            {link ? (
              <a className="btn primary" href={link} target="_blank" rel="noreferrer">
                {t('Open in Telegram')}
              </a>
            ) : (
              <p className="muted">{t('Make a new link to pair your phone.')}</p>
            )}
            <p className="hint">{t('Waiting for your phone… this page updates by itself.')}</p>
            <button
              type="button"
              className="btn ghost"
              onClick={() =>
                void api
                  .telegramPair()
                  .then((r) => setLink(r.link))
                  .catch((e: Error) => setError(e.message))
              }
            >
              {t('New link')}
            </button>
          </div>
        </div>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }

  return (
    <form className="form" onSubmit={connect}>
      <ol className="steps">
        <li>
          {tr('In Telegram, open {bot} and send {cmd}. Pick any name and a username ending in {suffix}.', {
            bot: (
              <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">
                @BotFather
              </a>
            ),
            cmd: <code>/newbot</code>,
            suffix: <code>bot</code>,
          })}
        </li>
        <li>
          {tr('BotFather replies with a token like {example}. Paste it here.', {
            example: <code>123456789:AAH…</code>,
          })}
        </li>
      </ol>
      <label>
        {t('Bot token')}
        <input
          type="password"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="123456789:AA…"
        />
      </label>
      <p className="hint">
        {t(
          'The token stays on this Mac. Offivelle Bots only talks to Telegram from here (nothing on your Mac is opened to the internet), and only your own chat can control it.',
        )}
      </p>
      {error && <p className="error">{error}</p>}
      <footer>
        <button type="submit" className="btn primary" disabled={busy || !/^\d{5,}:/.test(token.trim())}>
          {busy ? t('Checking…') : t('Connect')}
        </button>
      </footer>
    </form>
  );
}

// ── Linking something new ─────────────────────────────────────────────────

const APP_PASSWORD_HELP: Record<string, string> = {
  'gmail.com': 'https://myaccount.google.com/apppasswords',
  'googlemail.com': 'https://myaccount.google.com/apppasswords',
  'icloud.com': 'https://support.apple.com/en-us/102654',
  'me.com': 'https://support.apple.com/en-us/102654',
  'mac.com': 'https://support.apple.com/en-us/102654',
  'yahoo.com': 'https://help.yahoo.com/kb/sln15241.html',
  'fastmail.com': 'https://www.fastmail.help/hc/en-us/articles/360058752854-App-passwords',
  'zoho.com': 'https://www.zoho.com/mail/help/imap-access.html',
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the input is passed in as children
    <label>
      {label}
      {children}
    </label>
  );
}

function ConnectForm({ entry, onDone }: { entry: CatalogConnector; onDone: (id?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const set = (k: string) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }));
  const waitingConn = useStore(worldStore, (s) => (waiting ? s.world.connections[waiting] : undefined));
  useEffect(() => {
    if (waiting && waitingConn?.status === 'connected') onDone(waiting);
  }, [waiting, waitingConn?.status, onDone]);

  const domain = (f.address ?? '').split('@')[1]?.toLowerCase() ?? '';
  const outlook = /^(outlook|hotmail|live|msn)\./.test(domain);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    let input: AddConnectionInput;
    if (entry.kind === 'email') {
      input = {
        kind: 'email',
        address: (f.address ?? '').trim(),
        password: (f.password ?? '').replace(/\s+/g, ''),
        ...(f.imapHost ? { imapHost: f.imapHost.trim() } : {}),
        ...(f.imapPort ? { imapPort: Number(f.imapPort) } : {}),
        ...(f.smtpHost ? { smtpHost: f.smtpHost.trim() } : {}),
        ...(f.smtpPort ? { smtpPort: Number(f.smtpPort) } : {}),
        ...(f.username ? { username: f.username.trim() } : {}),
      };
    } else if (entry.kind === 'shopify') {
      input = {
        kind: 'shopify',
        shop: (f.shop ?? '').trim(),
        clientId: (f.clientId ?? '').trim(),
        clientSecret: (f.clientSecret ?? '').trim(),
      };
    } else if (entry.kind === 'composio') {
      input = { kind: 'composio', apiKey: (f.apiKey ?? '').trim() };
    } else if (entry.kind === 'calendar') {
      const server = f.server ?? 'icloud';
      input = {
        kind: 'calendar',
        name:
          server === 'icloud' ? 'iCloud Calendar' : server === 'fastmail' ? 'Fastmail Calendar' : 'Calendar',
        url:
          server === 'icloud'
            ? 'https://caldav.icloud.com'
            : server === 'fastmail'
              ? 'https://caldav.fastmail.com/'
              : (f.url ?? '').trim(),
        username: (f.username ?? '').trim(),
        password: (f.password ?? '').replace(/\s+/g, ''),
      };
    } else {
      const env = Object.fromEntries(
        (f.env ?? '')
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l))
          .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
      );
      input = {
        kind: 'mcp',
        catalogId: entry.id,
        ...(f.name ? { name: f.name.trim() } : {}),
        ...(f.url ? { url: f.url.trim() } : {}),
        ...(f.command ? { command: f.command.trim() } : {}),
        ...(Object.keys(env).length ? { env } : {}),
        ...(f.token ? { token: f.token.trim() } : {}),
        ...(f.header ? { header: f.header.trim() } : {}),
        ...(f.clientId ? { clientId: f.clientId.trim() } : {}),
        ...(f.clientSecret ? { clientSecret: f.clientSecret.trim() } : {}),
      };
    }
    try {
      let res: Awaited<ReturnType<typeof api.addConnector>> = {};
      const wantsSignIn =
        entry.kind === 'mcp' && !f.token && !f.command && !entry.command && entry.auth === 'oauth';
      if (wantsSignIn) {
        await signIn(async () => {
          res = await api.addConnector(input);
          return res;
        });
      } else {
        res = await api.addConnector(input);
      }
      const c = res.connection;
      if (!c) return onDone();
      if (c.status === 'connected') return onDone(c.id);
      if (c.status === 'needs-login') {
        setWaiting(c.id);
        return;
      }
      setError(c.error ?? t('Could not connect'));
      onDone(c.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const custom = entry.id === 'mcp';
  const local = entry.id === 'mcp_local';
  return (
    <form className="form connect-form" onSubmit={submit}>
      <h3>
        {icon(entry.id, 26)} {entry.name}
      </h3>
      <p className="lead">{entry.blurb}</p>
      {entry.note && (
        <p className="hint">
          <Icon name="info" size={13} /> {entry.note}
        </p>
      )}

      {entry.kind === 'email' && (
        <>
          <Field label={t('Email address')}>
            <input
              type="email"
              value={f.address ?? ''}
              onChange={set('address')}
              placeholder="you@gmail.com"
              required
            />
          </Field>
          {outlook ? (
            <p className="error">
              {t(
                'Outlook.com and Hotmail no longer allow app passwords (Microsoft ended them in 2024). Connect Outlook through Zapier or Composio in the list instead.',
              )}
            </p>
          ) : (
            <Field label={t('App password (not your normal password)')}>
              <input
                type="password"
                autoComplete="off"
                value={f.password ?? ''}
                onChange={set('password')}
                required
              />
            </Field>
          )}
          {!outlook && looksWrong(mailService(domain), f.password ?? '') && (
            <p className="hint warn">{looksWrong(mailService(domain), f.password ?? '')}</p>
          )}
          {mailService(domain) && <AppPasswordGuide service={mailService(domain) as MailService} />}
          {!mailService(domain) && APP_PASSWORD_HELP[domain] && (
            <p className="hint">
              {tr(
                domain.includes('gmail')
                  ? tx('Create one at {link} (needs 2-Step Verification).')
                  : tx('Create one at {link}.'),
                {
                  link: (
                    <a href={APP_PASSWORD_HELP[domain]} target="_blank" rel="noreferrer">
                      {new URL(APP_PASSWORD_HELP[domain] as string).host}
                    </a>
                  ),
                },
              )}
            </p>
          )}
          <details>
            <summary>{t('Other provider or own server')}</summary>
            <div className="row">
              <Field label={t('IMAP server')}>
                <input
                  value={f.imapHost ?? ''}
                  onChange={set('imapHost')}
                  placeholder={`imap.${domain || 'example.com'}`}
                />
              </Field>
              <Field label={t('Port')}>
                <input
                  value={f.imapPort ?? ''}
                  onChange={set('imapPort')}
                  placeholder="993"
                  inputMode="numeric"
                />
              </Field>
            </div>
            <div className="row">
              <Field label={t('SMTP server')}>
                <input
                  value={f.smtpHost ?? ''}
                  onChange={set('smtpHost')}
                  placeholder={`smtp.${domain || 'example.com'}`}
                />
              </Field>
              <Field label={t('Port')}>
                <input
                  value={f.smtpPort ?? ''}
                  onChange={set('smtpPort')}
                  placeholder="465"
                  inputMode="numeric"
                />
              </Field>
            </div>
            <Field label={t('Username (if not the address)')}>
              <input value={f.username ?? ''} onChange={set('username')} />
            </Field>
          </details>
        </>
      )}

      {entry.kind === 'calendar' && (
        <>
          <Field label={t('Calendar')}>
            <select value={f.server ?? 'icloud'} onChange={set('server')}>
              <option value="icloud">iCloud</option>
              <option value="fastmail">Fastmail</option>
              <option value="other">{t('Other CalDAV (Nextcloud, own server…)')}</option>
            </select>
          </Field>
          {f.server === 'other' && (
            <Field label={t('CalDAV address')}>
              <input
                value={f.url ?? ''}
                onChange={set('url')}
                placeholder="https://cloud.example.com/remote.php/dav"
              />
            </Field>
          )}
          <Field label={(f.server ?? 'icloud') === 'icloud' ? t('Apple Account email') : t('Username')}>
            <input value={f.username ?? ''} onChange={set('username')} required />
          </Field>
          <Field label={t('App password')}>
            <input
              type="password"
              autoComplete="off"
              value={f.password ?? ''}
              onChange={set('password')}
              required
            />
          </Field>
          {f.server === 'other' ? (
            <p className="hint">{t('Use an app password from your provider.')}</p>
          ) : (
            <AppPasswordGuide service={(f.server ?? 'icloud') === 'fastmail' ? 'fastmail' : 'icloud'} />
          )}
          <p className="hint">
            {t('Google Calendar needs Google sign-in instead — connect it through Zapier or Composio.')}
          </p>
        </>
      )}

      {entry.kind === 'mcp' && (custom || local) && (
        <Field label={t('Name')}>
          <input
            value={f.name ?? ''}
            onChange={set('name')}
            placeholder={custom ? t('e.g. Company wiki') : t('e.g. Files')}
          />
        </Field>
      )}
      {custom && (
        <>
          <Field label={t('Server address')}>
            <input value={f.url ?? ''} onChange={set('url')} placeholder="https://example.com/mcp" required />
          </Field>
          <p className="hint">
            {t(
              'Leave the key empty to sign in with your account in the browser (most servers). Or paste a key the service gave you.',
            )}
          </p>
          <div className="row">
            <Field label={t('Key (optional)')}>
              <input type="password" autoComplete="off" value={f.token ?? ''} onChange={set('token')} />
            </Field>
            <Field label={t('Header (default: Authorization)')}>
              <input value={f.header ?? ''} onChange={set('header')} placeholder="Authorization" />
            </Field>
          </div>
        </>
      )}
      {local && (
        <>
          <Field label={t('Program to run')}>
            <input
              value={f.command ?? ''}
              onChange={set('command')}
              placeholder="npx -y @modelcontextprotocol/server-filesystem ~/Documents/Shared"
              required
            />
          </Field>
          <Field label={t('Settings it needs (one KEY=value per line, kept secret)')}>
            <textarea value={f.env ?? ''} onChange={set('env')} rows={3} placeholder="API_KEY=…" />
          </Field>
          <p className="error">{t('It runs with your rights on this Mac. Only add programs you trust.')}</p>
        </>
      )}
      {entry.kind === 'shopify' && (
        <>
          <ol className="hint steps">
            <li>
              {tr('Open {link} and create an app (Start from Dev Dashboard).', {
                link: (
                  <a href="https://dev.shopify.com/dashboard" target="_blank" rel="noreferrer">
                    {t("Shopify's Dev Dashboard")}
                  </a>
                ),
              })}
            </li>
            <li>
              {t(
                'In its version, choose what it may do — e.g. read and write products, read orders and customers — and release it.',
              )}
            </li>
            <li>{t('Install the app on your store.')}</li>
            <li>{t('In its Settings, copy the Client ID and secret here.')}</li>
          </ol>
          <Field label={t('Store address')}>
            <input value={f.shop ?? ''} onChange={set('shop')} placeholder="mystore.myshopify.com" required />
          </Field>
          <div className="row">
            <Field label={t('Client ID')}>
              <input value={f.clientId ?? ''} onChange={set('clientId')} required />
            </Field>
            <Field label={t('Client secret')}>
              <input
                type="password"
                autoComplete="off"
                value={f.clientSecret ?? ''}
                onChange={set('clientSecret')}
                required
              />
            </Field>
          </div>
        </>
      )}

      {entry.kind === 'composio' && (
        <>
          <p className="hint">
            {t(
              'Each person uses their own free Composio account. Offivelle has no account of its own, and never sees your key or your apps.',
            )}
          </p>
          <ol className="hint steps">
            <li>
              {tr('Make a free account at {link} (no card needed).', {
                link: (
                  <a href="https://dashboard.composio.dev" target="_blank" rel="noreferrer">
                    dashboard.composio.dev
                  </a>
                ),
              })}
            </li>
            <li>
              {t('There, open Settings → Sessions & API Key and press Copy (its key starts with ck_).')}
            </li>
            <li>{t('Paste it here. Then you pick your apps, one click each.')}</li>
          </ol>
          <Field label={t('Your Composio key')}>
            <input
              type="password"
              autoComplete="off"
              value={f.apiKey ?? ''}
              onChange={set('apiKey')}
              minLength={8}
              required
            />
          </Field>
          <p className="hint">
            {t(
              'The key stays on this Mac, and your agents never see it. You can take it away again at any time.',
            )}
          </p>
        </>
      )}

      {entry.kind === 'mcp' && !custom && !local && entry.auth === 'token' && (
        <>
          <Field label={entry.tokenLabel ?? t('Key')}>
            <input
              type="password"
              autoComplete="off"
              value={f.token ?? ''}
              onChange={set('token')}
              required
            />
          </Field>
          {entry.help && (
            <p className="hint">
              {tr('Get it at {link}.', {
                link: (
                  <a href={entry.help} target="_blank" rel="noreferrer">
                    {new URL(entry.help).host}
                  </a>
                ),
              })}
            </p>
          )}
        </>
      )}
      {entry.kind === 'mcp' && (custom || entry.auth === 'oauth') && !local && (
        <details open={entry.ownApp}>
          <summary>
            {entry.ownApp
              ? t('Your own {app} app', { app: entry.name })
              : t("Use my own app keys (Google, Slack, HubSpot and others that don't let apps register)")}
          </summary>
          {entry.ownApp && entry.help && (
            <p className="hint">
              {tr('Make it in one step: {link}', {
                link: (
                  <a href={entry.help} target="_blank" rel="noreferrer">
                    {t('create the {app} app with Offivelle Bots’ settings', { app: entry.name })}
                  </a>
                ),
              })}
            </p>
          )}
          <p className="hint">
            {tr("Create an app in the service's developer settings with this redirect address: {url}", {
              url: <code>{`http://127.0.0.1:7420/v1/connectors/oauth/callback`}</code>,
            })}
          </p>
          <div className="row">
            <Field label={t('Client ID')}>
              <input value={f.clientId ?? ''} onChange={set('clientId')} required={entry.ownApp} />
            </Field>
            <Field label={entry.ownApp ? t('Client secret') : t('Client secret (if it has one)')}>
              <input
                type="password"
                autoComplete="off"
                value={f.clientSecret ?? ''}
                onChange={set('clientSecret')}
                required={entry.ownApp}
              />
            </Field>
          </div>
        </details>
      )}

      {waiting ? (
        <p className="lead">
          <Icon name="waiting" size={14} /> {t('Finish signing in in the new tab — this updates by itself.')}
        </p>
      ) : (
        error && <p className="error">{error}</p>
      )}
      <footer>
        <button type="button" className="btn ghost" onClick={() => onDone()}>
          {t('Back')}
        </button>
        <button type="submit" className="btn primary" disabled={busy || outlook}>
          {busy
            ? t('Connecting…')
            : entry.kind === 'mcp' && entry.auth === 'oauth' && !custom && !f.token
              ? t('Sign in to {app}', { app: entry.name })
              : t('Connect')}
        </button>
      </footer>
    </form>
  );
}

// ── The panel ─────────────────────────────────────────────────────────────

/** Link outside services (and MCP servers) for the agents; your phone through Telegram. */
export function ConnectorsPanel() {
  return (
    <Modal help="connecting-apps" title={t('Apps & connectors')} icon="apps" onClose={closeDialog} wide>
      <AppsBody />
    </Modal>
  );
}

/**
 * The apps: connected ones, the catalog, and each app's connect form and settings. In Apps &
 * connectors, and in the first-run setup, where `featured` shows a short list first.
 */
export function AppsBody({ featured }: { featured?: readonly string[] }) {
  const connections = useStore(worldStore, (s) => s.world.connections);
  const [all, setAll] = useState(!featured);
  const [info, setInfo] = useState<Info | null>(null);
  const [view, setView] = useState<View>({ at: 'list' });
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    () =>
      api
        .connectors()
        .then(setInfo)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const linked = useMemo(
    () => Object.values(connections).sort((a, b) => a.createdAt - b.createdAt),
    [connections],
  );
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (info?.catalog ?? []).filter((c) =>
      q
        ? c.name.toLowerCase().includes(q) ||
          c.blurb.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q)
        : all || featured?.includes(c.id),
    );
    const map = new Map<string, CatalogConnector[]>();
    for (const c of list) map.set(c.category, [...(map.get(c.category) ?? []), c]);
    return [...map.entries()];
  }, [info, query, all, featured]);

  const done = useCallback((id?: string) => setView(id ? { at: 'settings', id } : { at: 'list' }), []);

  return (
    <div className="work connectors">
      {error && <p className="error">{error}</p>}
      {view.at === 'connect' &&
        (view.entry.kind === 'telegram' && info ? (
          <>
            <button type="button" className="link" onClick={() => setView({ at: 'list' })}>
              <Icon name="back" size={14} /> {t('All apps')}
            </button>
            <h3>
              <Brand id="telegram" size={20} /> {t('Telegram — your phone')}
            </h3>
            <TelegramPanel info={info.telegram} onChange={() => void refresh()} />
          </>
        ) : (
          <ConnectForm entry={view.entry} onDone={done} />
        ))}
      {view.at === 'settings' &&
        (view.id === 'telegram' && info ? (
          <>
            <button type="button" className="link" onClick={() => setView({ at: 'list' })}>
              <Icon name="back" size={14} /> {t('All apps')}
            </button>
            <h3>
              <Brand id="telegram" size={20} /> {t('Telegram — your phone')}
            </h3>
            <TelegramPanel info={info.telegram} onChange={() => void refresh()} />
          </>
        ) : (
          <ConnectionSettings id={view.id} onBack={() => setView({ at: 'list' })} />
        ))}
      {view.at === 'list' && (
        <>
          <p className="lead">
            {t(
              'Link the services your company uses — once — and your agents can work in them. Reading runs on its own; anything that sends, posts, pays or deletes waits for your OK, here or on your phone. Keys stay on this Mac and agents never see them.',
            )}
          </p>
          {linked.length > 0 && (
            <>
              <h3>{t('Connected ({n})', { n: linked.length })}</h3>
              <ul className="conn-list">
                {linked.map((c) => (
                  <ConnectionRow key={c.id} c={c} onOpen={() => setView({ at: 'settings', id: c.id })} />
                ))}
              </ul>
            </>
          )}
          <input
            className="apps-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('Search apps (email, Notion, GitHub, payments…)')}
          />
          {groups.map(([category, entries]) => (
            <section key={category}>
              <h3>{category}</h3>
              <div className="apps-grid">
                {entries.map((e) => {
                  const has = linked.some((c) => c.catalogId === e.id);
                  return (
                    <button
                      type="button"
                      key={e.id}
                      className={`app-card${has ? ' has' : ''}`}
                      onClick={() =>
                        setView(
                          e.kind === 'telegram' && connections.telegram
                            ? { at: 'settings', id: 'telegram' }
                            : { at: 'connect', entry: e },
                        )
                      }
                    >
                      <span className="app-icon">{icon(e.id)}</span>
                      <span className="app-text">
                        <strong>
                          {e.name}
                          {has && <span className="badge">{t('connected')}</span>}
                        </strong>
                        <span className="muted">{e.blurb}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          {groups.length === 0 && info && (
            <p className="hint">
              {t(
                'Nothing matches. Any service with an MCP server can still be added under “MCP server (web address)”.',
              )}
            </p>
          )}
          {!all && !query.trim() && info && (
            <button type="button" className="btn small ghost" onClick={() => setAll(true)}>
              {tp(info.catalog.length, 'Show all {n} app', 'Show all {n} apps')}
            </button>
          )}
        </>
      )}
    </div>
  );
}
