/**
 * Writes the manifests of the Library's own skills (world/library/skill-*): each folder has a
 * SKILL.md (and maybe more files); the manifest lists every file with its hash, so what installs
 * is exactly what is here.
 *
 *   pnpm exec tsx scripts/library/build-skill-items.ts
 *
 * The manifests come out unsigned. Signing them as Offivelle's own is the publisher's step
 * (`offivelle library sign world/library/<item>` with the publisher's key).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frontmatter } from '../../apps/daemon/src/library/skill.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'world', 'library');

const ITEMS: Record<string, { name: string; category: string }> = {
  'skill-plain-words': { name: 'Plain words', category: 'Writing' },
  'skill-page-check': { name: 'Page check', category: 'Web' },
  'skill-careful-research': { name: 'Careful research', category: 'Research' },
};

function files(dir: string, rel = ''): Array<{ path: string; sha256: string; bytes: number }> {
  return readdirSync(join(dir, rel))
    .sort()
    .flatMap((name) => {
      const inner = rel ? `${rel}/${name}` : name;
      if (name === 'manifest.json') return [];
      const stat = statSync(join(dir, inner));
      if (stat.isDirectory()) return files(dir, inner);
      const bytes = readFileSync(join(dir, inner));
      return [{ path: inner, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }];
    });
}

for (const [folder, item] of Object.entries(ITEMS)) {
  const dir = join(root, folder);
  const head = frontmatter(readFileSync(join(dir, 'SKILL.md'), 'utf8'));
  const manifest = {
    schema: 1,
    id: `offivelle.${folder}`,
    name: item.name,
    version: '1.0.0',
    kind: 'skill',
    summary: (head.description ?? '').split('. ')[0]?.slice(0, 199).replace(/\.?$/, '.') ?? '',
    description: head.description ?? '',
    category: item.category,
    publisher: { name: 'Offivelle', url: 'https://github.com/Offivelle/bots' },
    license: 'Apache-2.0',
    source: { type: 'inline' },
    files: files(dir),
    permissions: { network: false, files: [], shell: false, connectors: [] },
    options: [],
    spec: { path: '.' },
  };
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`${folder}: ${manifest.files.length} file(s) · ${manifest.summary}`);
}
