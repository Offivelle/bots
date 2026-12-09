import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../i18n/index.ts';
import { api } from '../net/api.ts';
import { worldStore } from '../state/worldStore.ts';
import { crashStore } from '../ui/crashes.ts';

type Status = Awaited<ReturnType<typeof api.crashes>>;

/**
 * The one question about crash reports, asked the first time something has crashed (and only
 * if this copy of the app can send reports at all). Until it is answered nothing is sent; the
 * answer can be changed in Settings → Privacy.
 */
export function CrashAsk() {
  const [status, setStatus] = useState<Status | null>(null);
  const [showing, setShowing] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = useStore(worldStore, (s) => s.connection === 'live');
  const seen = useStore(crashStore, (s) => s.seen);
  // Looked at when the app connects (the daemon may have crashed last time) and after a crash here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `seen` is the signal to look again
  useEffect(() => {
    if (!live) return;
    void api
      .crashes()
      .then(setStatus)
      .catch(() => undefined);
  }, [live, seen]);
  if (!status || status.choice !== 'ask' || !status.canSend || status.waiting.length === 0) return null;
  const answer = (choice: 'on' | 'off') => {
    setBusy(true);
    void api
      .chooseCrashReports(choice)
      .then(() => setStatus({ ...status, choice, waiting: [] }))
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  return (
    <aside className="crash-ask glass" role="alertdialog" aria-label={t('Send crash reports?')}>
      <strong>{t('Offivelle Bots ran into a problem')}</strong>
      <p>
        {t(
          'It has recovered. May it tell its makers when this happens, so they can fix it? Only the error itself is sent: no messages, files, names or keys. You are asked once; you can change it in Settings → Privacy.',
        )}
      </p>
      {showing && (
        <pre className="crash-what">{status.waiting.map((c) => `${c.where}\n${c.what}`).join('\n\n')}</pre>
      )}
      <div className="row">
        <button type="button" className="btn small primary" disabled={busy} onClick={() => answer('on')}>
          {t('Yes, send crash reports')}
        </button>
        <button type="button" className="btn small" disabled={busy} onClick={() => answer('off')}>
          {t('No')}
        </button>
        <button
          type="button"
          className="btn small ghost"
          aria-expanded={showing}
          onClick={() => setShowing((v) => !v)}
        >
          {showing ? t('Hide what would be sent') : t('See what would be sent')}
        </button>
      </div>
    </aside>
  );
}
