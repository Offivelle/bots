import type { LibrarySource } from '@offivelle/protocol';

/**
 * How new a version is. Hijacked packages (npm worms, a maintainer's stolen login) are usually
 * caught and pulled within days, so a version younger than a week gets a warning.
 */

export const FRESH_DAYS = 7;
const NPM = () => process.env.OFFIVELLE_NPM_REGISTRY ?? 'https://registry.npmjs.org';
const PYPI = () => process.env.OFFIVELLE_PYPI_URL ?? 'https://pypi.org';

/** When this exact version was published; null when unknown or not a registry package. */
export async function publishedAt(source: LibrarySource): Promise<Date | null> {
  try {
    if (source.type === 'npm') {
      const res = await fetch(`${NPM()}/${source.name.replace('/', '%2f')}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;
      const at = ((await res.json()) as { time?: Record<string, string> }).time?.[source.version];
      return at ? new Date(at) : null;
    }
    if (source.type === 'pypi') {
      const res = await fetch(
        `${PYPI()}/pypi/${encodeURIComponent(source.name)}/${encodeURIComponent(source.version)}/json`,
        {
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!res.ok) return null;
      const files = ((await res.json()) as { urls?: Array<{ upload_time_iso_8601?: string }> }).urls ?? [];
      const at = files.map((f) => f.upload_time_iso_8601).find(Boolean);
      return at ? new Date(at) : null;
    }
  } catch {
    // unknown
  }
  return null;
}

/** A warning for a version published less than a week ago, or null. */
export async function freshnessWarning(source: LibrarySource, now = Date.now()): Promise<string | null> {
  const at = await publishedAt(source);
  if (!at || Number.isNaN(at.getTime())) return null;
  const days = (now - at.getTime()) / 86_400_000;
  if (days >= FRESH_DAYS) return null;
  const age = days < 1 ? 'today' : `${Math.floor(days)} day${Math.floor(days) === 1 ? '' : 's'} ago`;
  return `This version came out ${age}. Hijacked packages usually show up in their first days — waiting until it is a week old is safer.`;
}
