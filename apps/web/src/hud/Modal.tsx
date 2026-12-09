import { type ReactNode, useEffect, useRef } from 'react';
import { t } from '../i18n/index.ts';
import { docsUrl } from '../ui/docs.ts';
import { Icon, type IconName } from '../ui/icons.tsx';

/** A centered dialog: Esc or a click outside closes it; focus starts in its first field. */
export function Modal({
  title,
  children,
  onClose,
  wide = false,
  icon,
  className = '',
  help,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** A symbol before the title. */
  icon?: IconName;
  className?: string;
  /** The docs page about this (its slug): a "?" beside the title opens it in the browser. */
  help?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Move focus into the dialog so typing starts in its first field.
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('input, textarea, select')?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        className={`modal glass${wide ? ' wide' : ''}${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>
            {icon && (
              <span className="modal-icon">
                <Icon name={icon} size={17} />
              </span>
            )}
            {title}
          </h2>
          <span className="modal-actions">
            {help && (
              <a
                className="btn icon small help-link"
                href={docsUrl(help)}
                target="_blank"
                rel="noreferrer"
                title={t('How this works')}
                aria-label={t('How this works')}
              >
                ?
              </a>
            )}
            <button type="button" className="btn icon small" onClick={onClose} aria-label={t('Close')}>
              <Icon name="close" size={15} />
            </button>
          </span>
        </header>
        {children}
      </div>
    </div>
  );
}
