import { useCallback, useEffect, useState } from 'react';
import { t } from '../../i18n/index.ts';
import { Icon } from '../../ui/icons.tsx';
import { appsApi, type ContainerToolStatus } from './apps-api.ts';

const BUSY = new Set<ContainerToolStatus['state']>([
  'downloading',
  'checking',
  'waiting-for-password',
  'starting',
]);

/** What the owner reads for each step (the daemon's own words only for an error). */
function words(s: ContainerToolStatus): string {
  switch (s.state) {
    case 'unsupported':
      return t('Bigger apps need a Mac with Apple silicon and macOS 26 or later.');
    case 'missing':
      return t(
        'Bigger apps run with Apple’s free container tool. Installing it asks for your Mac password once — macOS asks, not Offivelle Bots.',
      );
    case 'downloading':
      return t('Downloading Apple’s installer…');
    case 'checking':
      return t('Checking Apple’s signature…');
    case 'waiting-for-password':
      return t('macOS is asking for your Mac password.');
    case 'starting':
      return t('Starting the container tool (the first time takes a minute)…');
    case 'ready':
      return t('Apple’s container tool is ready.');
    default:
      return s.detail;
  }
}

/**
 * Apple's container tool, for apps that need a database server or a Linux program: whether it is
 * there, and the owner's one click to install it (macOS asks for the Mac password).
 * Shown with a container app (its "before you install" sheet, and its page once installed).
 */
export function ContainerToolCard({ quietWhenReady = true }: { quietWhenReady?: boolean }) {
  const [status, setStatus] = useState<ContainerToolStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    appsApi
      .containerTool()
      .then(setStatus)
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  // While it installs: look again every two seconds.
  useEffect(() => {
    if (!status || !BUSY.has(status.state)) return;
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [status, load]);

  if (!status) return error ? <p className="error">{error}</p> : null;
  if (status.state === 'ready' && quietWhenReady) return null;
  const install = async () => {
    setError(null);
    try {
      setStatus(await appsApi.installContainerTool());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section className="lib-group lib-container-tool" aria-live="polite">
      <p className={status.state === 'error' ? 'error' : 'lib-hint'}>
        <Icon
          name={status.state === 'ready' ? 'done' : status.state === 'error' ? 'error' : 'info'}
          size={13}
        />{' '}
        {words(status)}
      </p>
      {(status.state === 'missing' || status.state === 'error') && (
        <button type="button" className="btn small primary" onClick={() => void install()}>
          {status.state === 'error' ? t('Try again') : t('Install Apple’s container tool')}
        </button>
      )}
      {BUSY.has(status.state) && <span className="lib-health muted">{t('Working on it…')}</span>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
