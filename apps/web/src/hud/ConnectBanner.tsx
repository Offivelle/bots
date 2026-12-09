import { useStore } from 'zustand';
import { t } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import { worldStore } from '../state/worldStore.ts';

/** What the desktop app offers this page for getting back in. */
interface Bridge {
  desktop?: boolean;
  /** Signs the window in again and loads the world afresh. */
  reopen?: () => Promise<void>;
}

/**
 * Shown when the page has lost its world: not signed in, or the daemon isn't answering.
 * It speaks to whoever is looking: the desktop app repairs itself, a browser is told where the
 * sign-in link is, and only someone running from the source code sees commands.
 */
export function ConnectBanner() {
  const connection = useStore(worldStore, (s) => s.connection);
  if (connection === 'live' || connection === 'connecting') return null;
  const bridge = (window as unknown as { offivelle?: Bridge }).offivelle;
  const inApp = bridge?.desktop === true;
  const fromSource = import.meta.env.DEV;
  const signedOut = connection === 'unauthorized';
  return (
    <div className="banner glass" role="status">
      {signedOut ? (
        <>
          <strong>{t('Sign in to your world.')}</strong>{' '}
          {inApp
            ? t('This window lost its sign-in.')
            : t('Open it from the Offivelle Bots app — this page needs your private sign-in link.')}
        </>
      ) : (
        <>
          <strong>
            {inApp ? t('Offivelle Bots is starting again…') : t("Offivelle Bots isn't running.")}
          </strong>{' '}
          {inApp
            ? t('Your team picks up where it left off in a moment.')
            : t('Reconnecting… Open the Offivelle Bots app to start it.')}
        </>
      )}
      {inApp && bridge?.reopen && (
        <>
          {' '}
          <button type="button" className="btn small" onClick={() => void bridge.reopen?.()}>
            {signedOut ? t('Sign in again') : t('Try now')}
          </button>
        </>
      )}
      {fromSource && (
        <>
          {' '}
          <span className="muted">
            {tr('(From the source code: run {cmd}.)', {
              cmd: <code>{signedOut ? 'pnpm offivelle open' : 'pnpm start'}</code>,
            })}
          </span>
        </>
      )}
    </div>
  );
}
