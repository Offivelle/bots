import { PHONE_APPROVAL_HOURS } from '@offivelle/protocol';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t, tp, tx } from '../../i18n/index.ts';
import { tr } from '../../i18n/rich.tsx';
import { api, type PhoneStatus, type SignedIn, type TelegramInfo } from '../../net/api.ts';
import { useMe } from '../../net/useMe.ts';
import { worldStore } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { canNotify, notificationsOn, turnOnNotifications } from '../../ui/phoneApp.ts';
import { ago } from '../format.ts';
import { Group, Row, Seg, Switch } from './Settings.tsx';

/** What Telegram may show, and what each choice means. */
const SHOWS = {
  full: { label: tx('Everything'), hint: tx('Like the app: commands, emails, notes and replies.') },
  titles: { label: tx('Titles only'), hint: tx('Short lines: titles, but no commands, emails or notes.') },
  waiting: {
    label: tx('Only “something is waiting”'),
    hint: tx(
      'No work details go through Telegram: you open Offivelle Bots to see them. From Telegram you can still decline, but not approve.',
    ),
  },
} as const;

/**
 * "Telegram shows": everything (as before), titles only, or only that something is waiting.
 * Telegram can read bot chats. Changed only on the Mac.
 */
export function TelegramShows({
  info,
  onPhone,
  onChange,
}: {
  info: TelegramInfo;
  onPhone: boolean;
  onChange?: () => void;
}) {
  const [shows, setShows] = useState(info.shows);
  const [error, setError] = useState<string | null>(null);
  return (
    <Row label={t('Telegram shows')} hint={error ?? t(SHOWS[shows].hint)}>
      <Seg
        label={t('Telegram shows')}
        value={shows}
        disabled={onPhone}
        options={(['full', 'titles', 'waiting'] as const).map((v) => ({
          value: v,
          label: t(SHOWS[v].label),
        }))}
        onChange={(v) => {
          setError(null);
          setShows(v);
          api
            .updateConnector('telegram', { shows: v })
            .then(() => onChange?.())
            .catch((e: Error) => {
              setError(e.message);
              setShows(info.shows);
            });
        }}
      />
    </Row>
  );
}

/** Telegram's privacy, when a Telegram bot is linked. */
function TelegramPrivacy({ onPhone }: { onPhone: boolean }) {
  const [info, setInfo] = useState<TelegramInfo | null>(null);
  useEffect(() => {
    api
      .connectors()
      .then((c) => setInfo(c.telegram))
      .catch(() => setInfo(null));
  }, []);
  if (!info?.connected) return null;
  return (
    <Group
      title={t('Telegram')}
      foot={t(
        'Telegram can read what its bots send and receive: bot chats are not end-to-end encrypted. Choose how much it may see.',
      )}
    >
      <TelegramShows info={info} onPhone={onPhone} />
    </Group>
  );
}

/** How a phone or browser reached this Mac. */
const VIA_LABEL = { wifi: tx('Wi-Fi'), tailscale: tx('Tailscale'), other: tx('Another network') } as const;

/** A QR code a phone camera opens (the link signs the phone in, so it's shown only here). */
function Qr({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    void QRCode.toDataURL(url, { margin: 1, width: 220 }).then(setSrc);
  }, [url]);
  return src ? (
    <img className="phone-qr" src={src} alt={t('QR code: open Offivelle Bots on your phone')} />
  ) : null;
}

const iPhone = () => /iPhone|iPad/.test(navigator.userAgent);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches;

/** Turn on notifications — shown on the phone itself, where they'd arrive. */
function NotifyHere({ devices }: { devices: number }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    void notificationsOn().then(setOn);
  }, []);
  const desktop = !!window.offivelle?.desktop;
  if (desktop) return null;
  if (!import.meta.env.PROD) {
    return (
      <Row
        label={t('Notifications on this device')}
        hint={t('Started from the source: notifications need the built app ({cmd}, or the Mac app).', {
          cmd: 'pnpm start',
        })}
      />
    );
  }
  if (!canNotify()) {
    return (
      <Row
        label={t('Notifications on this device')}
        hint={
          !window.isSecureContext
            ? t('Need secure access: open Offivelle Bots through Tailscale (below).')
            : iPhone() && !standalone()
              ? t(
                  'On iPhone: tap Share → Add to Home Screen, open Offivelle Bots from there, then come back here.',
                )
              : t('This browser can’t get notifications.')
        }
      />
    );
  }
  return (
    <Row
      label={t('Notifications on this device')}
      hint={
        note ??
        (on
          ? `${t('On — requests, questions and finished work arrive here.')}${devices > 1 ? ` ${tp(devices, '{n} device gets them.', '{n} devices get them.')}` : ''}`
          : t('Requests, questions and finished work, with Approve / Deny right on a request.'))
      }
    >
      {on ? (
        <button
          type="button"
          className="btn small"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await api.testNotification();
              setNote(
                r.delivered
                  ? t('Sent — it should arrive in a moment.')
                  : t('Not delivered — try turning it on again.'),
              );
            } catch (e) {
              setNote((e as Error).message);
            }
            setBusy(false);
          }}
        >
          {t('Send a test')}
        </button>
      ) : (
        <button
          type="button"
          className="btn small primary"
          disabled={busy || on === null}
          onClick={async () => {
            setBusy(true);
            setNote(null);
            try {
              await turnOnNotifications();
              setOn(true);
            } catch (e) {
              setNote((e as Error).message);
            }
            setBusy(false);
          }}
        >
          {t('Turn on')}
        </button>
      )}
    </Row>
  );
}

/** Phones, browsers, invited people and the Telegram chat signed in away from this Mac — each can be signed out. */
function SignedInList({ onPhone }: { onPhone: boolean }) {
  const [data, setData] = useState<SignedIn | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    api
      .devices()
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    refresh();
    // A phone that scans the QR code shows up here by itself.
    const timer = window.setInterval(refresh, 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
    refresh();
  };
  if (!data) return error ? <p className="error">{error}</p> : null;
  const nobody = data.devices.length === 0 && data.members.length === 0 && !data.telegram.paired;
  return (
    <Group
      title={t('Signed in away from this Mac')}
      foot={
        error ??
        t(
          'Lost a phone? Sign it out here — it stops working at once. Unused sign-ins end by themselves after 30 days.',
        )
      }
    >
      {nobody && <Row label={t('No phones or other browsers are signed in.')} />}
      {data.devices.map((d) => (
        <Row
          key={d.id}
          label={
            <>
              {d.name} {d.current && <span className="tag">{t('This one')}</span>}
            </>
          }
          hint={`${t(VIA_LABEL[d.via])} · ${
            d.legacy ? t('signed in before this update') : t('signed in {when}', { when: ago(d.createdAt) })
          } · ${t('last seen {when}', { when: ago(d.lastSeenAt) })}`}
        >
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => void act(() => api.signOutDevice(d.id))}
          >
            {t('Sign out')}
          </button>
        </Row>
      ))}
      {data.members.map((m) => (
        <Row
          key={m.id}
          label={m.name}
          hint={`${t('Invited person ({role})', { role: m.role })} · ${
            m.online > 0
              ? t('online now')
              : m.lastSeenAt
                ? t('last seen {when}', { when: ago(m.lastSeenAt) })
                : t('not seen yet')
          }`}
        >
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => {
              if (
                !window.confirm(
                  t('Sign {name} out everywhere? They need a new link to come back.', { name: m.name }),
                )
              )
                return;
              void act(() => api.signOutMember(m.id));
            }}
          >
            {t('Sign out')}
          </button>
        </Row>
      ))}
      {data.telegram.paired && (
        <Row
          label={t('Telegram chat')}
          hint={t('Linked to {name}. Requests and their buttons go there.', {
            name: data.telegram.owner ?? '',
          })}
        >
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => {
              if (
                !window.confirm(
                  t(
                    'Unlink the Telegram chat? Nothing more is sent there and its buttons stop working. You can link a chat again later.',
                  ),
                )
              )
                return;
              void act(() => api.telegramUnlink());
            }}
          >
            {t('Unlink')}
          </button>
        </Row>
      )}
      <Row
        label={t('Sign out all other devices')}
        hint={
          onPhone
            ? t('Every phone and browser except this one. Each signs in again with a new QR code.')
            : t(
                'Every phone and browser. Each signs in again with a new QR code. This Mac, Telegram and people you invited stay.',
              )
        }
      >
        <button
          type="button"
          className="btn small danger"
          disabled={busy}
          onClick={() => {
            if (!window.confirm(t('Sign out every other phone and browser now?'))) return;
            void act(() => api.signOutAll());
          }}
        >
          {t('Sign out all')}
        </button>
      </Row>
    </Group>
  );
}

/** How answers from the phone are kept safe: high risk needs the Mac, and they expire. Changed only on the Mac. */
function PhoneSafety({ onPhone }: { onPhone: boolean }) {
  const hours = useStore(worldStore, (s) => s.world.company.phoneApprovalHours ?? PHONE_APPROVAL_HOURS);
  const macConfirm = useStore(worldStore, (s) => s.world.company.phoneConfirmHighRisk !== false);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const sendTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      const r = await api.testApproval();
      setTest(
        r.telegram && r.push > 0
          ? tp(
              r.push,
              'Sent to Telegram and to {n} phone. Check that it arrived.',
              'Sent to Telegram and to {n} phones. Check that it arrived.',
            )
          : r.telegram
            ? t('Sent to Telegram. Check that it arrived.')
            : r.push > 0
              ? tp(
                  r.push,
                  'Sent to {n} phone. Check that it arrived.',
                  'Sent to {n} phones. Check that it arrived.',
                )
              : t(
                  'Nothing to send to yet: turn on notifications below, or link Telegram (Apps & connectors).',
                ),
      );
    } catch (e) {
      setTest((e as Error).message);
    }
    setTesting(false);
  };
  const save = (patch: Parameters<typeof api.updateCompany>[0]) => {
    setError(null);
    api.updateCompany(patch).catch((e: Error) => setError(e.message));
  };
  return (
    <Group
      title={t('Phone safety')}
      foot={
        error ??
        (onPhone
          ? t('These can only be changed on the Mac, so a lost phone can’t turn them off.')
          : undefined)
      }
    >
      <Row
        label={t('Send me a test approval')}
        hint={
          test ??
          t(
            'A harmless request goes to Telegram and to notifications, so you can check they arrive. Answering it does nothing.',
          )
        }
      >
        <button type="button" className="btn small" disabled={testing} onClick={() => void sendTest()}>
          {t('Send test')}
        </button>
      </Row>
      <Row
        label={t('High-risk requests need the Mac')}
        hint={t(
          'Paying or spending, deleting, pushing or publishing code, sending to customers or other people outside, installing. When you approve one on the phone, it waits until you confirm it here. Other requests work from the phone as before.',
        )}
      >
        <Switch
          label={t('High-risk requests need the Mac')}
          checked={macConfirm}
          disabled={onPhone}
          onChange={(v) => save({ phoneConfirmHighRisk: v })}
        />
      </Row>
      <Row
        label={t('Phone buttons can approve for')}
        hint={t(
          'An Approve on an older Telegram message or notification is refused. The request keeps waiting for you here. Decline always works.',
        )}
      >
        <Seg
          label={t('Phone buttons can approve for')}
          value={hours}
          options={[1, 4, 12, 24, 72].map((n) => ({ value: n, label: tp(n, '{n} hour', '{n} hours') }))}
          disabled={onPhone}
          onChange={(v) => save({ phoneApprovalHours: v })}
        />
      </Row>
    </Group>
  );
}

/** Settings → Phone: Offivelle Bots on the owner's phone — at home over Wi-Fi, or anywhere through Tailscale. */
export function PhonePane() {
  const me = useMe();
  const onPhone = !!me?.device;
  const [status, setStatus] = useState<PhoneStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => {
    api
      .phone()
      .then(setStatus)
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    refresh();
    // The QR code is a one-time code for 10 minutes: a fresh one replaces it once used or old.
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  const change = async (patch: { wifi?: boolean; tailscale?: boolean }) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await api.setPhone(patch));
    } catch (e) {
      setError((e as Error).message);
      refresh();
    }
    setBusy(false);
  };
  if (!status) return error ? <p className="error">{error}</p> : null;
  const ts = status.tailscale;

  return (
    <>
      <Group
        title={t('Anywhere, with Tailscale')}
        foot={t(
          'Tailscale is a free app that links your own devices privately. Offivelle Bots gets a secure address only your phone can reach — so you can install it as an app and get notifications.',
        )}
      >
        {ts.state === 'missing' && (
          <Row
            label={t('Get Tailscale')}
            hint={t('Install it on this Mac and on your phone, and sign in with the same account on both.')}
          >
            <a className="btn small" href="https://tailscale.com/download" target="_blank" rel="noreferrer">
              {t('Download')} <Icon name="external" size={13} />
            </a>
          </Row>
        )}
        {ts.state === 'stopped' && (
          <Row
            label={t('Sign in to Tailscale')}
            hint={t('Open Tailscale on this Mac and sign in, then check again.')}
          >
            <button type="button" className="btn small" onClick={refresh}>
              {t('Check again')}
            </button>
          </Row>
        )}
        {(ts.state === 'ready' || ts.state === 'on') && (
          <Row
            label={t('Secure access')}
            hint={ts.state === 'on' ? `https://${ts.name}` : t('Ready on {name}', { name: ts.name ?? '' })}
          >
            <Switch
              label={t('Secure access through Tailscale')}
              checked={ts.state === 'on'}
              disabled={busy}
              onChange={(v) => void change({ tailscale: v })}
            />
          </Row>
        )}
        {ts.state === 'on' && ts.url && (
          <div className="phone-link">
            <Qr url={ts.url} />
            <ol className="phone-steps">
              <li>
                {t(
                  'Scan with your phone’s camera (Tailscale on, on the phone too). The code works once, for 10 minutes.',
                )}
              </li>
              <li>
                {tr('Install it: {iphone} — Share → Add to Home Screen. {android} — ⋮ → Install app.', {
                  iphone: <b>iPhone</b>,
                  android: <b>Android</b>,
                })}
              </li>
              <li>{t('Open it from the home screen and turn on notifications under Settings → Phone.')}</li>
            </ol>
          </div>
        )}
      </Group>

      <SignedInList onPhone={onPhone} />

      <PhoneSafety onPhone={onPhone} />

      <TelegramPrivacy onPhone={onPhone} />

      <Group title={t('Notifications')}>
        <NotifyHere devices={status.push.devices} />
        {status.push.devices > 0 && (
          <Row
            label={t('Phones that get notifications')}
            hint={t('Each phone turns them off in its own settings.')}
          >
            <b>{status.push.devices}</b>
          </Row>
        )}
      </Group>

      <Group
        title={t('At home, on Wi-Fi')}
        foot={t(
          'Same Wi-Fi as this Mac. Plain http: fine for a look, but the phone can’t install it as an app or get notifications.',
        )}
      >
        <Row
          label={t('On this Wi-Fi')}
          hint={
            status.dev && !status.wifi.on
              ? t('Started from the source: run {cmd} instead.', { cmd: 'pnpm dev:phone' })
              : undefined
          }
        >
          <Switch
            label={t('Open Offivelle Bots on this Wi-Fi')}
            checked={status.wifi.on}
            disabled={busy || status.dev}
            onChange={(v) => void change({ wifi: v })}
          />
        </Row>
        {status.wifi.on && status.wifi.urls[0] && (
          <div className="phone-link">
            <Qr url={status.wifi.urls[0]} />
            <ul className="phone-steps">
              {status.wifi.urls.map((u) => (
                <li key={u}>
                  <code>{u.replace(/\?(token|pair)=.*/, '')}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Group>
      {error && <p className="error">{error}</p>}
      <p className="set-foot">
        {t(
          'Each QR code signs in one phone, once, within 10 minutes. The phone then shows in the list above, where you can sign it out. Telegram (Settings → Company → Apps) also works for requests and questions, without any of this.',
        )}
      </p>
    </>
  );
}
