import { useProgress } from '@react-three/drei';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { DEMO } from '../demo/mode.ts';
import { t } from '../i18n/index.ts';
import { SITE } from '../site/mode.ts';
import { loadingStore, markOfficeShown } from '../state/loading.ts';
import { setSetting } from '../state/settings.ts';
import { hasWebGL } from '../ui/webgl.ts';

/** Gives up waiting after this long: the office shows with whatever has arrived. */
const MAX_WAIT_MS = 25_000;

/**
 * The opening screen: takes over from the page's splash and shows real progress while the
 * office's models and sky download, then fades out. It never comes back for later downloads
 * (a new hire's look, decorations).
 */
export function Loader() {
  const { active, progress, loaded, total } = useProgress();
  const [done, setDone] = useState(!hasWebGL());
  const [gone, setGone] = useState(false);
  // The office can also be declared open from outside: when it failed to draw, there is nothing to wait for.
  const shown = useStore(loadingStore, (s) => s.officeShown);
  useEffect(() => {
    if (shown) setDone(true);
  }, [shown]);
  useEffect(() => {
    document.getElementById('splash')?.remove();
    const t = setTimeout(() => setDone(true), MAX_WAIT_MS);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (done || active || total === 0 || loaded < total) return;
    // A moment's grace: the next model may already be queued.
    const t = setTimeout(() => setDone(true), 350);
    return () => clearTimeout(t);
  }, [active, loaded, total, done]);
  useEffect(() => {
    if (!done) return;
    markOfficeShown();
    const t = setTimeout(() => setGone(true), 500);
    return () => clearTimeout(t);
  }, [done]);
  if (gone) return null;
  const pct = Math.round(progress);
  return (
    <div className={`loader${done ? ' out' : ''}`}>
      <svg width="64" height="64" viewBox="0 0 1024 1024" aria-hidden="true">
        <defs>
          <linearGradient id="ldn" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#2b313d" />
            <stop offset="1" stopColor="#0f1116" />
          </linearGradient>
          <linearGradient id="ldg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffe09a" />
            <stop offset=".55" stopColor="#f2bd57" />
            <stop offset="1" stopColor="#d98e2f" />
          </linearGradient>
          <linearGradient id="lds" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f2bd57" stopOpacity=".55" />
            <stop offset="1" stopColor="#f2bd57" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect width="1024" height="1024" rx="230" fill="url(#ldn)" />
        <polygon points="375,776 649,776 860,969 164,969" fill="url(#lds)" />
        <path d="M353 776V398a159 159 0 0 1 318 0V776Z" fill="#2c313c" />
        <path d="M378 776V398a134 134 0 0 1 268 0V776Z" fill="url(#ldg)" />
        <circle cx="512" cy="579" r="32" fill="#1a1d24" />
        <path d="M467 776V666a45 45 0 0 1 90 0V776Z" fill="#1a1d24" />
      </svg>
      <span className="loader-name">Offivelle Bots</span>
      <div
        className="loader-bar"
        role="progressbar"
        aria-label={t('Opening your office')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <i className="loader-fill" style={{ width: `${Math.max(4, pct)}%` }} />
      </div>
      <small className="loader-note">{t('Opening your office…')}</small>
    </div>
  );
}

/** The way on when the office can't be shown: the same company as a messenger. */
function ChatInstead() {
  if (DEMO || SITE) return null;
  return (
    <button type="button" className="btn" onClick={() => setSetting('view', 'chat')}>
      {t('Open the Chat view instead')}
    </button>
  );
}

/** Instead of the 3D office, when this browser can't draw it. */
export function NoWebGL() {
  return (
    <div className="no-webgl">
      <strong>{t('Your browser can’t show the 3D office')}</strong>
      <p className="no-webgl-help">
        {t(
          'Turn on hardware acceleration (Chrome: Settings → System → “Use graphics acceleration”), or open Offivelle Bots in Chrome, Safari or the Mac app. Your team keeps working either way — the panels still work.',
        )}
      </p>
      <ChatInstead />
    </div>
  );
}

/**
 * Instead of the 3D office, on a computer without a graphics card (a virtual machine, a remote
 * desktop): there the office draws a few pictures a second at best, and starting it holds the
 * whole page up for a while. So it is only started when the owner asks for it.
 */
export function SlowOffice() {
  useEffect(() => markOfficeShown(), []);
  return (
    <div className="no-webgl">
      <strong>{t('The 3D office would be slow on this computer')}</strong>
      <p className="no-webgl-help">
        {t(
          'This computer draws without a graphics card, which is usual in a virtual machine or over remote desktop. Your team keeps working either way, and the Chat view shows everything and stays quick.',
        )}
      </p>
      <ChatInstead />
      <button type="button" className="btn" onClick={() => setSetting('slowOffice', true)}>
        {t('Show the office anyway')}
      </button>
    </div>
  );
}

/** Instead of the 3D office, when drawing it failed: the panels still work, and it can be tried again. */
export function OfficeFailed({ retry, onShown }: { retry: () => void; onShown?: (shown: boolean) => void }) {
  useEffect(() => markOfficeShown(), []);
  // While this is up there is no office to pin name labels to.
  useEffect(() => {
    onShown?.(true);
    return () => onShown?.(false);
  }, [onShown]);
  return (
    <div className="no-webgl" role="alert">
      <strong>{t('The 3D office couldn’t be drawn')}</strong>
      <p className="no-webgl-help">
        {t(
          'Your team keeps working either way — the panels still work. You can try to open the office again.',
        )}
      </p>
      <button type="button" className="btn primary" onClick={retry}>
        {t('Try again')}
      </button>
      <ChatInstead />
    </div>
  );
}
