import { Component, type ErrorInfo, type ReactNode } from 'react';
import { t } from '../i18n/index.ts';
import { openDialog } from '../state/worldStore.ts';
import { reportCrash } from './crashes.ts';
import { errorDetails, noteError } from './errors.ts';

interface Props {
  /** What this is, for the details: `app`, `office`, `panel`, `agent card`… */
  name: string;
  /** `app` takes the whole window; `part` is one piece, and the rest keeps working. */
  scope?: 'app' | 'part';
  /** Shown instead of the standard card (the 3D office uses its own picture-less backdrop). */
  fallback?: (retry: () => void) => ReactNode;
  /** Lets the owner put the broken part away (a panel that can be closed). */
  onClose?: () => void;
  children: ReactNode;
}

interface State {
  failed: boolean;
  copied: boolean;
}

/**
 * A screen that fails to draw no longer takes the whole window with it: the broken part shows a
 * small card (try again, close, copy details) and everything else stays usable.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, copied: false };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    noteError(`screen:${this.props.name}`, error, info.componentStack ?? undefined);
    reportCrash(this.props.name, error, info.componentStack ?? undefined);
    // The page's opening picture sits above everything until the app takes over: it must not hide this.
    if (this.props.scope === 'app') document.getElementById('splash')?.remove();
  }

  private retry = (): void => this.setState({ failed: false, copied: false });

  private copy = (): void => {
    void navigator.clipboard
      ?.writeText(errorDetails())
      .then(() => this.setState({ copied: true }))
      .catch(() => {
        // no clipboard here (an old browser, or the page isn't focused): nothing to copy to
      });
  };

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback) return this.props.fallback(this.retry);
    const whole = this.props.scope === 'app';
    return (
      <div className={whole ? 'oops whole' : 'oops'} role="alert">
        <strong>{whole ? t('Something went wrong') : t('This part stopped working')}</strong>
        <p>
          {whole
            ? t('Your team keeps working in the background. Reload to open it again.')
            : t('The rest keeps working. You can try again or close it.')}
        </p>
        <div className="oops-actions">
          {whole ? (
            <button type="button" className="btn primary" onClick={() => window.location.reload()}>
              {t('Reload')}
            </button>
          ) : (
            <button type="button" className="btn small primary" onClick={this.retry}>
              {t('Try again')}
            </button>
          )}
          {!whole && this.props.onClose && (
            <button type="button" className="btn small" onClick={this.props.onClose}>
              {t('Close')}
            </button>
          )}
          {!whole && (
            <button type="button" className="btn small ghost" onClick={() => openDialog('report')}>
              {t('Report this')}
            </button>
          )}
          <button type="button" className={whole ? 'btn ghost' : 'btn small ghost'} onClick={this.copy}>
            {this.state.copied ? t('Copied') : t('Copy details')}
          </button>
        </div>
      </div>
    );
  }
}
