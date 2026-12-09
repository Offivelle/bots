import type { AgentState } from '@offivelle/protocol';
import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { Modal } from '../hud/Modal.tsx';
import { t } from '../i18n/index.ts';
import { closeDialog } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';
import { Markdown } from '../ui/Markdown.tsx';
import { DOWNLOAD_URL } from './mode.ts';
import { demoStore } from './source.ts';

/** "Get Offivelle Bots": to the download page, or "coming soon" until it has one. */
export function GetButton({ small = false }: { small?: boolean }) {
  const cls = `btn primary${small ? ' small' : ''}`;
  if (!DOWNLOAD_URL)
    return (
      <span className={`${cls} demo-soon`} aria-disabled="true">
        <Icon name="download" size={small ? 14 : 16} /> {t('Offivelle Bots — coming soon')}
      </span>
    );
  return (
    <a className={cls} href={DOWNLOAD_URL} target="_blank" rel="noreferrer">
      <Icon name="download" size={small ? 14 : 16} /> {t('Get Offivelle Bots')}
    </a>
  );
}

/** What the visitor is looking at, and the way to the real thing. */
export function DemoBanner() {
  return (
    <aside className="demo-banner glass" aria-label={t('About this demo')}>
      <strong>{t('A day at {company}', { company: 'Northwind Coffee' })}</strong>
      <p className="demo-about">
        {t('A sample company run by an Offivelle Bots team. Tap anyone to see what they’re doing.')}
      </p>
      <GetButton small />
    </aside>
  );
}

/** An agent's conversation in the demo: what was said today, read-only. */
export function DemoChat({ agent }: { agent: AgentState }) {
  const lines = useStore(demoStore, (s) => s.chats[agent.id]) ?? [];
  const list = useRef<HTMLOListElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever the conversation grows
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [lines.length]);
  return (
    <section className="chat">
      <div className="chat-head">
        <h3>{t('{name}’s conversation', { name: agent.name })}</h3>
      </div>
      <ol ref={list} className="chat-lines">
        {lines.length === 0 && (
          <li className="chat-empty">{t('Nothing said yet today — watch for a moment.')}</li>
        )}
        {lines.map((l) => (
          <li key={l.seq} className={`bubble ${l.from}`}>
            {l.from === 'colleague' && <span className="from">{l.name ?? t('Colleague')}</span>}
            {l.from === 'owner' ? (
              l.content
            ) : (
              <div className="markdown">
                <Markdown>{l.content}</Markdown>
              </div>
            )}
          </li>
        ))}
      </ol>
      <div className="demo-composer">
        <span className="demo-composer-note">
          {t('In Offivelle Bots you talk to your own team here — by text or voice.')}
        </span>
        <GetButton small />
      </div>
    </section>
  );
}

/** Instead of a window that needs the real app (hiring, apps, approvals…). */
export function DemoInvite() {
  return (
    <Modal title={t('That’s in the full app')} icon="info" onClose={closeDialog}>
      <div className="demo-invite">
        <p className="demo-invite-text">
          {t(
            'This is a demo of a sample company. With Offivelle Bots on your Mac you hire your own team, give them work, connect your email and calendar, and approve what they do — all on your own computer, with your own ChatGPT or Claude plan.',
          )}
        </p>
        <GetButton />
      </div>
    </Modal>
  );
}
