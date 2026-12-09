/**
 * The public skills directory (skills.sh, run by Vercel; its search is what `npx skills find` uses):
 * the CEO looks there for a skill a colleague needs. Only a search: installing still goes through
 * the Library, checked and pinned, and only after the owner says yes.
 */

/** Publishers whose skills are widely used and maintained by the company itself. */
const KNOWN = new Set([
  'anthropics',
  'vercel-labs',
  'openai',
  'microsoft',
  'google',
  'github',
  'cloudflare',
  'supabase',
]);

interface Found {
  id: string;
  name: string;
  source: string;
  installs: number;
}

const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/[^\w ./@-]/g, '').slice(0, 120) : '');

export async function findSkills(
  query: string,
  base = process.env.OFFIVELLE_SKILLS_URL ?? 'https://skills.sh',
): Promise<string> {
  const q = query.trim().slice(0, 200);
  if (!q) return 'Say in a few words what the skill should do.';
  let skills: Found[] = [];
  try {
    const res = await fetch(`${base}/api/search?${new URLSearchParams({ q })}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok)
      return `The skills directory did not answer (${res.status}). Try again later, or look in \`library\`.`;
    const data = (await res.json()) as { skills?: Array<Record<string, unknown>> };
    skills = (data.skills ?? [])
      .map((x) => ({
        id: clean(x.id),
        name: clean(x.name),
        source: clean(x.source),
        installs: typeof x.installs === 'number' ? x.installs : 0,
      }))
      .filter((x) => /^\w[\w.-]*\/\w[\w.-]*\/\w[\w.-]*$/.test(x.id));
  } catch {
    return 'The skills directory could not be reached. Try again later, or look in `library`.';
  }
  if (skills.length === 0) return `Nothing in the skills directory matches “${q}”.`;
  const lines = skills.slice(0, 8).map((x) => {
    const owner = x.source.split('/')[0] ?? '';
    const known = KNOWN.has(owner.toLowerCase());
    return `- ${x.name}: skill \`${x.id}\`, ${x.installs.toLocaleString('en')} installs${known ? ', from the maker itself' : ''} (https://skills.sh/${x.id})`;
  });
  return [
    `Skills for “${q}” in the public directory (written by strangers unless marked):`,
    ...lines,
    '',
    'To give one to a colleague: request_install with skill (as written above), for (who needs it) and reason. The owner reads the whole skill before anyone gets it. Prefer the maker itself and many installs; under 1,000 installs, say so in the reason.',
  ].join('\n');
}
