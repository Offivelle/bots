import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Offivelle Cluster's install files, made by its own release script (`sh scripts/release.sh` in its
 * repository writes them to dist/site/): install.sh, latest.txt ("<wheel> <sha256>") and the wheel.
 * They are published side by side at <url>/cluster/ — Cluster's own install line and Offivelle Bots'
 * one-click install download install.sh from there. They are never kept in this repository:
 * SITE_CLUSTER_DIR names the folder for a build, and `pnpm site:deploy` (deploy.ts) keeps the ones
 * the website already offers when no folder is named.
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

/**
 * What tells one Cluster release from another: latest.txt (the wheel and its fingerprint) and the
 * installer's own fingerprint. Throws if `dir` is not a complete, matching set.
 */
export function releaseId(dir: string): string {
  clusterFiles(dir);
  const installer = createHash('sha256')
    .update(readFileSync(join(dir, 'install.sh')))
    .digest('hex');
  return `${readFileSync(join(dir, 'latest.txt'), 'utf8').trim()} install.sh:${installer}`;
}

/**
 * Which release a deploy of the website publishes: 'folder' (the one SITE_CLUSTER_DIR names), 'live'
 * (the one the website offers now, published again unchanged) or 'none'. `live` and `folder` are
 * release ids. Throws, saying what to do, where a deploy would take the installer down or swap it
 * without being told to: people's install line and Offivelle Bots' one-click install fetch it.
 */
export function chooseCluster(o: {
  /** site.config.json says the website offers Cluster ("cluster": "yes"). */
  offered: boolean;
  live?: string;
  folder?: string;
  /** SITE_CLUSTER_NEW=yes: a new Cluster release is meant. */
  allowNew: boolean;
}): 'folder' | 'live' | 'none' {
  if (o.folder) {
    if (o.live && o.live !== o.folder && !o.allowNew)
      throw new Error(
        'SITE_CLUSTER_DIR holds another Offivelle Cluster release than the website offers now. ' +
          'To publish it, add SITE_CLUSTER_NEW=yes; to keep the one that is live, leave SITE_CLUSTER_DIR out.',
      );
    return 'folder';
  }
  if (o.live) return 'live';
  if (o.offered)
    throw new Error(
      'The website should offer Offivelle Cluster (site.config.json: "cluster"), but no release is live ' +
        'now and SITE_CLUSTER_DIR names none. Name the folder (Cluster’s dist/site), or try again in a ' +
        'minute if a deploy is still spreading.',
    );
  return 'none';
}

/**
 * Saves the Cluster release the website offers now into `dir` (install.sh, latest.txt, the wheel)
 * and checks it like any other set; false when the website offers none. `get` fetches one address:
 * the file's bytes, or undefined when the website has no such file.
 */
export async function saveLiveCluster(
  url: string,
  dir: string,
  get: (address: string) => Promise<Buffer | undefined>,
): Promise<boolean> {
  const latest = await get(`${url}/cluster/latest.txt`);
  if (!latest) return false;
  const wheel = latest.toString('utf8').trim().split(/\s+/)[0] ?? '';
  // (A name that came over the network: no folders in it.)
  if (!/^[\w.+-]+\.whl$/.test(wheel)) throw new Error(`${url}/cluster/latest.txt does not name a wheel`);
  writeFileSync(join(dir, 'latest.txt'), latest);
  for (const name of ['install.sh', wheel]) {
    const body = await get(`${url}/cluster/${name}`);
    if (!body)
      throw new Error(
        `${url}/cluster/ has latest.txt but not ${name}: a deploy may still be spreading. Try again in a minute.`,
      );
    writeFileSync(join(dir, name), body);
  }
  clusterFiles(dir);
  return true;
}
