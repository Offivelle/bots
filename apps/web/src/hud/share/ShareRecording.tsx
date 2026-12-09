import { useStore } from 'zustand';
import { t } from '../../i18n/index.ts';
import { SECONDS, shareStore, stopRecording } from './recorder.ts';

/** Shown while the timelapse records (the share window is closed so the office is in view). */
export function ShareRecording() {
  const { phase, progress } = useStore(shareStore);
  if (phase !== 'loading' && phase !== 'recording') return null;
  return (
    <div className="share-rec glass" role="status">
      <span className="rec-dot" aria-hidden="true" />
      {phase === 'loading'
        ? t('Getting today ready…')
        : t('Recording your timelapse · {n} s', { n: Math.ceil(SECONDS * (1 - progress)) })}
      <button type="button" className="btn small ghost" onClick={stopRecording}>
        {t('Stop')}
      </button>
    </div>
  );
}
