import { useStore } from 'zustand';
import { t, tx } from '../i18n/index.ts';
import { dismissToast, reactionsStore, type Toast } from '../state/reactions.ts';
import { openDialog, openSettings, selectAgent } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';

const VIA: Record<string, string> = {
  wifi: tx('Wi-Fi'),
  tailscale: tx('Tailscale'),
  other: tx('Another network'),
};

/**
 * A safety notice: "New sign-in: iPhone · Safari (Tailscale)" with a way to see (and sign out) what
 * is signed in, or "Ava is paused" (asked too often) with a way to look at what they asked.
 */
function Notice({ toast }: { toast: Toast & { notice: NonNullable<Toast['notice']> } }) {
  const { kind, name, via = '', agentId } = toast.notice;
  const flood = kind === 'flood';
  return (
    <div className="toast glass notice" role="alert">
      <span className="toast-icon">
        <Icon name={flood ? 'pause' : 'phone'} size={18} />
      </span>
      <span className="toast-text">
        <strong className="toast-title">
          {flood
            ? t('{name} is paused: too many requests', { name })
            : t('New sign-in: {name} ({via})', { name, via: VIA[via] ? t(VIA[via]) : via })}
        </strong>
        <small className="toast-result">
          {flood
            ? t('They asked for your OK too often. Look at what they asked, then resume them.')
            : t('Not you? Sign it out now.')}
        </small>
      </span>
      <button
        type="button"
        className="btn small"
        onClick={() => {
          if (flood) {
            openDialog('approvals');
            if (agentId) selectAgent(agentId);
          } else openSettings('phone');
          dismissToast(toast.key);
        }}
      >
        {flood ? t('Look') : t('See devices')}
      </button>
      <button
        type="button"
        className="btn icon small ghost"
        aria-label={t('Dismiss')}
        onClick={() => dismissToast(toast.key)}
      >
        <Icon name="close" size={13} />
      </button>
    </div>
  );
}

/** "Kenji finished …": a short notice for each finished task, with a way to see the work. */
export function Toasts() {
  const toasts = useStore(reactionsStore, (s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) =>
        toast.notice ? (
          <Notice key={toast.key} toast={{ ...toast, notice: toast.notice }} />
        ) : (
          <div key={toast.key} className="toast glass" role="status">
            <span className="toast-icon">
              <Icon name="celebrate" size={18} />
            </span>
            <button
              type="button"
              className="toast-text"
              onClick={() => {
                selectAgent(toast.agentId);
                dismissToast(toast.key);
              }}
              title={t('Talk to {name}', { name: toast.name })}
            >
              <strong className="toast-title">
                {t('{name} finished “{title}”', { name: toast.name, title: toast.title })}
              </strong>
              {toast.result && <small className="toast-result">{toast.result}</small>}
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => {
                openDialog('tasks');
                dismissToast(toast.key);
              }}
            >
              {t('See it')}
            </button>
            <button
              type="button"
              className="btn icon small ghost"
              aria-label={t('Dismiss')}
              onClick={() => dismissToast(toast.key)}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        ),
      )}
    </div>
  );
}
