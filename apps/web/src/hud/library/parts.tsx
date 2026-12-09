import type { InstalledItem, LibraryKind, Trust } from '@offivelle/protocol';
import { useStore } from 'zustand';
import { t, tx } from '../../i18n/index.ts';
import { Icon, type IconName } from '../../ui/icons.tsx';
import { type LicenseVerdict, licenseVerdict, TRUST_LABEL } from './model.ts';
import { libraryStore } from './store.ts';

const KIND_ICON: Record<LibraryKind, IconName> = {
  template: 'building',
  pack: 'palette',
  mcp: 'mcp',
  skill: 'skill',
  cli: 'shell',
  app: 'app',
};

/** A colored tile with the kind's symbol (like the tiles in System Settings). */
export function KindTile({ kind, size = 34 }: { kind: LibraryKind; size?: number }) {
  return (
    <span className={`lib-tile k-${kind}`} style={{ width: size, height: size }} aria-hidden>
      <Icon name={KIND_ICON[kind]} size={Math.round(size * 0.5)} />
    </span>
  );
}

const TRUST_ICON: Record<Trust, IconName> = {
  official: 'verified',
  trusted: 'verified',
  unsigned: 'unverified',
};

export function TrustBadge({ trust }: { trust: Trust }) {
  return (
    <span className={`lib-badge trust-${trust}`}>
      <Icon name={TRUST_ICON[trust]} size={12} /> {t(TRUST_LABEL[trust])}
    </span>
  );
}

/** The license id, and "Fair-code" / "Open source" / "Not open source" when known. */
export function LicenseTag({
  spdx,
  osi,
  verdict,
}: {
  spdx: string;
  osi?: boolean;
  verdict?: LicenseVerdict;
}) {
  const v = verdict ?? licenseVerdict(spdx, osi);
  return (
    <span className="lib-license">
      <span className="lib-spdx">{spdx}</span>
      {v.label && <span className={`lib-badge tone-${v.tone}`}>{v.label}</span>}
    </span>
  );
}

const STATUS: Record<InstalledItem['status'], { label: string; cls: string }> = {
  ready: { label: tx('Ready'), cls: 'done' },
  installing: { label: tx('Installing…'), cls: 'queued' },
  error: { label: tx('Problem'), cls: 'failed' },
  stopped: { label: tx('Stopped'), cls: '' },
};

export function StatusTag({ status }: { status: InstalledItem['status'] }) {
  const s = STATUS[status];
  return <span className={`tag ${s.cls}`}>{t(s.label)}</span>;
}

/** A note at the top of the Library (installed, removed and what was kept on purpose). */
export function Notice() {
  const notice = useStore(libraryStore, (s) => s.notice);
  if (!notice) return null;
  return (
    <div className="lib-notice" role="status">
      <Icon name="done" size={16} className="i-good" />
      <div>
        <p>{notice.text}</p>
        {notice.kept && notice.kept.length > 0 && (
          <>
            <p className="muted">{t('Kept on purpose:')}</p>
            <ul>
              {notice.kept.map((k) => (
                <li key={k}>{k}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      <button
        type="button"
        className="btn ghost icon small"
        aria-label={t('Dismiss')}
        onClick={() => libraryStore.setState({ notice: null })}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
