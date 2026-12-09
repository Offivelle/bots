import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Offivelle Cluster's install files, made by its own release script (`sh scripts/release.sh` in its
 * repository writes them to dist/site/): install.sh, latest.txt ("<wheel> <sha256>") and the wheel.
 * They are published side by side at <url>/cluster/ — Offivelle Bots' one-click install downloads
 * install.sh from there. They are never kept in this repository: SITE_CLUSTER_DIR names the folder
 * when publishing; without it the Cluster page says it is being built.
 */
export function clusterFiles(dir: string | undefined): string[] {
  if (!dir) return [];
  const latest = join(dir, 'latest.txt');
  if (!existsSync(join(dir, 'install.sh')) || !existsSync(latest))
    throw new Error(`SITE_CLUSTER_DIR (${dir}) needs install.sh and latest.txt`);
  const [wheel = '', sha = ''] = readFileSync(latest, 'utf8').trim().split(/\s+/);
  if (!/^[\w.+-]+\.whl$/.test(wheel) || !/^[0-9a-f]{64}$/.test(sha))
    throw new Error(`${latest} must be one line: "<wheel name> <sha256>"`);
  const file = join(dir, wheel);
  if (!existsSync(file)) throw new Error(`${wheel}, named in latest.txt, is not in ${dir}`);
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (actual !== sha) throw new Error(`${wheel} does not match its fingerprint in latest.txt`);
  if (!readFileSync(join(dir, 'install.sh'), 'utf8').startsWith('#!'))
    throw new Error(`${dir}/install.sh is not a shell script`);
  return ['install.sh', 'latest.txt', wheel];
}
