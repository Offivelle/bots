import type { LibrarySource } from '@offivelle/protocol';

/**
 * Known malware and security problems, from the open OSV database (osv.dev): npm and PyPI
 * versions, and git commits it tracks. Checked before the owner decides. Malware stops the
 * install; other problems are warnings. When the database can't be reached, the plan says so;
 * that alone never blocks an install.
 */

const OSV = () => process.env.OFFIVELLE_OSV_URL ?? 'https://api.osv.dev';

export interface OsvFindings {
  /** Reported as malicious (OSV ids MAL-…). */
  malware: string[];
  /** Known vulnerabilities in this exact version. */
  problems: string[];
  /** Why it couldn't be checked. */
  unchecked?: string;
}

const query = (source: LibrarySource) => {
  switch (source.type) {
    case 'npm':
      return { package: { name: source.name, ecosystem: 'npm' }, version: source.version };
    case 'pypi':
      return { package: { name: source.name, ecosystem: 'PyPI' }, version: source.version };
    case 'git':
      return { commit: source.commit };
    default:
      return null;
  }
};

/** What OSV knows about this exact version; null for sources it doesn't cover (inline, releases…). */
export async function osvCheck(source: LibrarySource): Promise<OsvFindings | null> {
  const body = query(source);
  if (!body) return null;
  try {
    const res = await fetch(`${OSV()}/v1/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok)
      return { malware: [], problems: [], unchecked: `the malware database answered ${res.status}` };
    const found = (await res.json()) as { vulns?: Array<{ id?: string; summary?: string }> };
    const out: OsvFindings = { malware: [], problems: [] };
    for (const v of found.vulns ?? []) {
      if (!v.id) continue;
      const line = `${v.id}${v.summary ? ` (${v.summary})` : ''}`.slice(0, 200);
      (v.id.startsWith('MAL-') ? out.malware : out.problems).push(line);
    }
    return out;
  } catch {
    return { malware: [], problems: [], unchecked: "the malware database couldn't be reached" };
  }
}
