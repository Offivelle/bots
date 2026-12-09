import type { AgentEvent, Member } from '@offivelle/protocol';
import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { t, tx } from '../../i18n/index.ts';
import { api } from '../../net/api.ts';
import { worldStore } from '../../state/worldStore.ts';
import { ago } from '../format.ts';
import { activityLines } from './activity.ts';
import { Group, Row } from './Settings.tsx';

type MemberRole = Member['role'];

/** What each role may do, in the words of protocol/members.ts. */
const ROLE: Record<MemberRole, { name: string; can: string }> = {
  viewer: { name: tx('Viewer'), can: tx('Watches everything, changes nothing') },
  member: { name: tx('Member'), can: tx('Also talks to agents and gives them tasks') },
  manager: {
    name: tx('Manager'),
    can: tx('Also answers everyday requests, stops agents, and can pause or stop everything'),
  },
  admin: { name: tx('Admin'), can: tx('Everything except people, keys, money and backups') },
};
const ROLES = Object.keys(ROLE) as MemberRole[];

/**
 * People: the others who may come into this company besides the owner. Each is invited with a
 * link that works once, has a role, and can be signed out or removed at any time.
 */
function Members() {
  const members = useStore(worldStore, (s) => s.world.members);
  const [name, setName] = useState('');
  const [role, setRole] = useState<MemberRole>('viewer');
  const [link, setLink] = useState<{ who: string; link: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const list = useMemo(
    () =>
      Object.values(members ?? {})
        .filter((m) => m.status !== 'removed')
        .sort((a, b) => a.name.localeCompare(b.name)),
    [members],
  );
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    void work()
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  const invite = () =>
    run(async () => {
      const made = await api.inviteMember({ name: name.trim(), role });
      setLink({ who: made.member.name, link: made.link });
      setCopied(false);
      setName('');
    });
  return (
    <>
      <Group
        title={t('Invite someone')}
        foot={t(
          'They open the link once, on the same network as this computer (or over your private network), and get their own key. Nothing is sent by email: you pass the link on yourself.',
        )}
      >
        <Row label={t('Name')}>
          <input
            type="text"
            value={name}
            maxLength={40}
            aria-label={t('Name of the person to invite')}
            placeholder={t('For example: Mia')}
            onChange={(e) => setName(e.target.value)}
          />
        </Row>
        <Row label={t('What they may do')} hint={t(ROLE[role].can)}>
          <select value={role} aria-label={t('Role')} onChange={(e) => setRole(e.target.value as MemberRole)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(ROLE[r].name)}
              </option>
            ))}
          </select>
        </Row>
        <Row label="">
          <button
            type="button"
            className="btn small primary"
            disabled={busy || !name.trim()}
            onClick={invite}
          >
            {t('Make the invitation link')}
          </button>
        </Row>
      </Group>
      {link && (
        <output className="invite-link">
          <span>{t('The link for {name} (it works once):', { name: link.who })}</span>
          <code>{link.link}</code>
          <button
            type="button"
            className="btn small"
            onClick={() =>
              void navigator.clipboard
                ?.writeText(link.link)
                .then(() => setCopied(true))
                .catch(() => undefined)
            }
          >
            {copied ? t('Copied') : t('Copy the link')}
          </button>
        </output>
      )}
      {error && (
        <p className="setup-warn" role="alert">
          {error}
        </p>
      )}
      <h3 className="backup-title">{t('People in this company')}</h3>
      {list.length === 0 ? (
        <p className="hint">{t('Only you so far.')}</p>
      ) : (
        <ul className="backup-list people-list">
          {list.map((m) => (
            <li key={m.id}>
              <span>
                <strong>{m.name}</strong>
                <span className="muted">
                  {' · '}
                  {m.status === 'invited'
                    ? t('invited, has not opened the link yet')
                    : m.online > 0
                      ? t('here now')
                      : m.lastSeenAt
                        ? t('last here {when}', { when: ago(m.lastSeenAt) })
                        : t('joined')}
                </span>
              </span>
              <span className="row">
                <select
                  value={m.role}
                  disabled={busy}
                  aria-label={t('Role of {name}', { name: m.name })}
                  onChange={(e) => run(() => api.updateMember(m.id, { role: e.target.value as MemberRole }))}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {t(ROLE[r].name)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn small ghost"
                  disabled={busy}
                  title={t('A fresh link: the old one stops working, and they are signed out everywhere')}
                  onClick={() =>
                    run(async () => {
                      const fresh = await api.reinviteMember(m.id);
                      setLink({ who: m.name, link: fresh.link });
                      setCopied(false);
                    })
                  }
                >
                  {t('New link')}
                </button>
                {asking === m.id ? (
                  <>
                    <button
                      type="button"
                      className="btn small danger"
                      disabled={busy}
                      onClick={() => run(() => api.removeMember(m.id).then(() => setAsking(null)))}
                    >
                      {t('Yes, remove {name}', { name: m.name })}
                    </button>
                    <button type="button" className="btn small ghost" onClick={() => setAsking(null)}>
                      {t('No')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn small ghost"
                    disabled={busy}
                    onClick={() => setAsking(m.id)}
                  >
                    {t('Remove')}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** What people changed, newest first, in plain words. Messages are left out unless asked for. */
function Activity() {
  const [events, setEvents] = useState<AgentEvent[] | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void api
      .audit()
      .then((r) => setEvents(r.events))
      .catch((e: Error) => setError(e.message));
  }, []);
  const lines = useMemo(() => activityLines(events ?? []), [events]);
  const shown = all ? lines : lines.filter((l) => !l.everyday);
  return (
    <>
      <h3 className="backup-title">{t('What was changed, and by whom')}</h3>
      {error && (
        <p className="setup-warn" role="alert">
          {error}
        </p>
      )}
      {events && shown.length === 0 && <p className="hint">{t('Nothing has been changed yet.')}</p>}
      <ul className="backup-list activity-list">
        {shown.slice(0, 200).map((l) => (
          <li key={l.id} className={l.failed ? 'failed' : ''}>
            <span>
              <strong>{l.who}</strong> {l.what}
              {l.failed && <span className="muted"> · {t('it was refused or did not work')}</span>}
            </span>
            <time className="muted" dateTime={new Date(l.at).toISOString()}>
              {new Date(l.at).toLocaleString()}
            </time>
          </li>
        ))}
      </ul>
      {lines.some((l) => l.everyday) && (
        <button
          type="button"
          className="btn small ghost"
          aria-pressed={all}
          onClick={() => setAll((v) => !v)}
        >
          {all ? t('Hide the everyday messages') : t('Show the everyday messages too')}
        </button>
      )}
    </>
  );
}

export function PeoplePane() {
  return (
    <>
      <Members />
      <Activity />
    </>
  );
}
