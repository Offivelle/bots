/**
 * Publishes Offivelle's website — `pnpm site:deploy`: the build (build.ts), then `wrangler deploy`.
 *
 * Offivelle Cluster's install files are served by this website (<url>/cluster/, cluster-files.ts) but
 * come from Cluster's own releases; its install line and Offivelle Bots' one-click install fetch
 * them. So a deploy of the website never takes them down or swaps them by accident:
 *   - without SITE_CLUSTER_DIR, the release the website offers now is kept: its three files are
 *     fetched, checked against the fingerprint in latest.txt, and published again unchanged;
 *   - SITE_CLUSTER_DIR=<Cluster's dist/site> publishes that release. If the website offers another
 *     one, SITE_CLUSTER_NEW=yes has to say that a new Cluster release is meant;
 *   - if the website should offer Cluster (site.config.json: "cluster": "yes") and no release is
 *     found, or the website cannot be read, nothing is published.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chooseCluster, releaseId, saveLiveCluster } from './cluster-files.ts';

const ROOT = import.meta.dirname;
const REPO = join(ROOT, '../..');

/** One file of the live website: its bytes, or undefined when the website has no such file. */
async function get(address: string): Promise<Buffer | undefined> {
  let why = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 3000));
    try {
      const res = await fetch(address, { signal: AbortSignal.timeout(60_000) });
      if (res.status === 404) return undefined;
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      why = `it answered ${res.status}`;
    } catch (err) {
      why = (err as Error).message;
    }
  }
  throw new Error(`${address} could not be read (${why})`);
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv): void {
  const done = spawnSync(command, args, { cwd: REPO, stdio: 'inherit', env });
  if (done.status !== 0) throw new Error(`"${command} ${args.join(' ')}" failed`);
}

const file = JSON.parse(readFileSync(join(ROOT, 'site.config.json'), 'utf8')) as {
  url: string;
  cluster?: string;
};
const url = (process.env.SITE_URL ?? file.url).replace(/\/$/, '');
const { SITE_CLUSTER_DIR: named, ...rest } = process.env;
const kept = mkdtempSync(join(tmpdir(), 'offivelle-site-cluster-'));
try {
  const live = (await saveLiveCluster(url, kept, get)) ? releaseId(kept) : undefined;
  const folder = named ? releaseId(named) : undefined;
  const choice = chooseCluster({
    offered: (process.env.SITE_CLUSTER ?? file.cluster ?? '') === 'yes',
    live,
    folder,
    allowNew: process.env.SITE_CLUSTER_NEW === 'yes',
  });
  const wheel = (id: string | undefined) => id?.split(' ')[0] ?? '';
  console.log(
    choice === 'live'
      ? `· Offivelle Cluster: the release that is live is kept (${wheel(live)})`
      : choice === 'none'
        ? '· Offivelle Cluster: none on the website'
        : !live
          ? `· Offivelle Cluster: its first release on the website (${wheel(folder)})`
          : live === folder
            ? `· Offivelle Cluster: SITE_CLUSTER_DIR holds the release that is live (${wheel(folder)})`
            : `· Offivelle Cluster: a NEW release replaces the live one (${wheel(live)} → ${wheel(folder)})`,
  );
  const dir = choice === 'folder' ? named : choice === 'live' ? kept : undefined;
  const env = dir ? { ...rest, SITE_CLUSTER_DIR: dir } : rest;
  run('pnpm', ['site:build'], env);
  run('npx', ['-y', 'wrangler', 'deploy', '--config', 'apps/site/wrangler.jsonc'], env);
} catch (err) {
  console.error(`\nThe website was not published: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  rmSync(kept, { recursive: true, force: true });
}
