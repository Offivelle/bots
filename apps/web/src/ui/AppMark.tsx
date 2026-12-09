import { useId } from 'react';

/**
 * Offivelle Bots' mark: a lit gold doorway with someone standing in it, on night glass. The same
 * drawing as the Mac icon (apps/desktop/build/AppIcon.icon) and assets-src/brand/offivelle-icon.svg.
 */
export function AppMark({ size = 24, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}n`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2b313d" />
          <stop offset="1" stopColor="#0f1116" />
        </linearGradient>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe09a" />
          <stop offset=".55" stopColor="#f2bd57" />
          <stop offset="1" stopColor="#d98e2f" />
        </linearGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f2bd57" stopOpacity=".55" />
          <stop offset="1" stopColor="#f2bd57" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="230" fill={`url(#${id}n)`} />
      <polygon points="375,776 649,776 860,969 164,969" fill={`url(#${id}s)`} />
      <path d="M353 776V398a159 159 0 0 1 318 0V776Z" fill="#2c313c" />
      <path d="M378 776V398a134 134 0 0 1 268 0V776Z" fill={`url(#${id}g)`} />
      <circle cx="512" cy="579" r="32" fill="#1a1d24" />
      <path d="M467 776V666a45 45 0 0 1 90 0V776Z" fill="#1a1d24" />
      <rect
        x="2"
        y="2"
        width="1020"
        height="1020"
        rx="228"
        fill="none"
        stroke="#ffffff"
        strokeOpacity=".12"
        strokeWidth="6"
      />
    </svg>
  );
}
