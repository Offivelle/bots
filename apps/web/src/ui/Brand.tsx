import type { CSSProperties } from 'react';
import { useStore } from 'zustand';
import { lookStore } from './appearance.ts';
import { BRAND_ART, type BrandId } from './brands.generated.ts';
import { Icon, type IconName } from './icons.tsx';

export type { BrandId } from './brands.generated.ts';

/** Which logo stands for each agent brain (the CLI it runs on). */
export const PROVIDER_BRAND = {
  claude: 'claude',
  codex: 'codex',
  ollama: 'ollama',
} as const satisfies Record<string, BrandId>;

const urls = new Map<string, string>();
/** Each logo is its own little image: no shared SVG ids, nothing injected into the page. */
function src(svg: string): string {
  let url = urls.get(svg);
  if (!url) {
    url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    urls.set(svg, url);
  }
  return url;
}

export function brandName(id: BrandId): string {
  return BRAND_ART[id].name;
}

/**
 * A company's own logo — bare (`<Brand id="claude" />`, inline with text) or as an app-icon tile
 * (`tile`): white in light mode, dark glass in dark mode, the logo's light or dark version to match.
 */
export function Brand({
  id,
  size = 16,
  tile = false,
  className = '',
  title,
}: {
  id: BrandId;
  /** The mark's size, or the tile's when `tile`. */
  size?: number;
  tile?: boolean;
  className?: string;
  /** Says the brand's name to screen readers (otherwise the logo is decoration). */
  title?: string;
}) {
  const scheme = useStore(lookStore, (l) => l.scheme);
  const art = BRAND_ART[id];
  const svg = scheme === 'dark' && art.dark ? art.dark : art.light;
  const img = (
    <img
      src={src(svg)}
      alt={title ?? ''}
      draggable={false}
      width={tile ? Math.round(size * 0.62) : size}
      height={tile ? Math.round(size * 0.62) : size}
    />
  );
  if (!tile) return <span className={`brand-mark ${className}`}>{img}</span>;
  return (
    <span className={`brand-tile ${className}`} style={{ '--tile': `${size}px` } as CSSProperties}>
      {img}
    </span>
  );
}

/** An app tile for something with no company logo (email, calendar, any MCP server): a symbol on color. */
export function SymbolTile({
  icon,
  size = 34,
  tint = 'blue',
  className = '',
}: {
  icon: IconName;
  size?: number;
  tint?: 'blue' | 'red' | 'green' | 'gray' | 'accent';
  className?: string;
}) {
  return (
    <span
      className={`brand-tile symbol ${tint} ${className}`}
      style={{ '--tile': `${size}px` } as CSSProperties}
      aria-hidden
    >
      <Icon name={icon} size={Math.round(size * 0.52)} strokeWidth={2} />
    </span>
  );
}
