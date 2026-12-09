import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chooseCluster, clusterFiles, releaseId, saveLiveCluster } from './cluster-files.ts';

/** Offivelle Cluster's install files are published only as a complete, matching set. */
describe("publishing Offivelle Cluster's install files", () => {
  let dir: string;
  const wheel = 'orchard_mlx-0.0.1-py3-none-any.whl';
  const body = 'not really a wheel';
  const sha = createHash('sha256').update(body).digest('hex');
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'site-cluster-'));
    writeFileSync(join(dir, 'install.sh'), '#!/bin/sh\necho installing\n');
    writeFileSync(join(dir, 'latest.txt'), `${wheel} ${sha}\n`);
    writeFileSync(join(dir, wheel), body);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('no folder named: nothing to publish (the page says "being built")', () => {
    expect(clusterFiles(undefined)).toEqual([]);
  });

  it('a complete set: the installer, latest.txt and the wheel it names', () => {
    expect(clusterFiles(dir)).toEqual(['install.sh', 'latest.txt', wheel]);
  });

  it('refuses a wheel that does not match its fingerprint', () => {
    writeFileSync(join(dir, wheel), 'changed');
    expect(() => clusterFiles(dir)).toThrow(/does not match its fingerprint/);
  });

  it('refuses a set with a file missing or a broken latest.txt', () => {
    writeFileSync(join(dir, 'latest.txt'), 'just-a-name\n');
    expect(() => clusterFiles(dir)).toThrow(/must be one line/);
    writeFileSync(join(dir, 'latest.txt'), `other.whl ${sha}\n`);
    expect(() => clusterFiles(dir)).toThrow(/is not in/);
    rmSync(join(dir, 'install.sh'));
    expect(() => clusterFiles(dir)).toThrow(/needs install.sh/);
  });

  it('refuses an installer that is not a shell script', () => {
    writeFileSync(join(dir, 'install.sh'), '<html>error page</html>');
    expect(() => clusterFiles(dir)).toThrow(/not a shell script/);
  });

  it('a release is told apart by its wheel and by its installer', () => {
    const first = releaseId(dir);
    expect(first).toContain(`${wheel} ${sha}`);
    writeFileSync(join(dir, 'install.sh'), '#!/bin/sh\necho installing, with other words\n');
    expect(releaseId(dir)).not.toBe(first);
  });
});

/**
 * The installer is fetched by people's install line and by Offivelle Bots' one-click install, so a
 * deploy of the website never takes it down or swaps it unless it is told to.
 */
describe('a deploy of the website and the Cluster release it offers', () => {
  it('no folder named: the release that is live is kept', () => {
    expect(chooseCluster({ offered: true, live: 'a', allowNew: false })).toBe('live');
    expect(chooseCluster({ offered: false, live: 'a', allowNew: false })).toBe('live');
  });

  it('a folder with the same release, or the first release ever: that folder', () => {
    expect(chooseCluster({ offered: true, live: 'a', folder: 'a', allowNew: false })).toBe('folder');
    expect(chooseCluster({ offered: false, folder: 'a', allowNew: false })).toBe('folder');
  });

  it('a folder with another release: only when a new release is meant', () => {
    expect(() => chooseCluster({ offered: true, live: 'a', folder: 'b', allowNew: false })).toThrow(
      /SITE_CLUSTER_NEW=yes/,
    );
    expect(chooseCluster({ offered: true, live: 'a', folder: 'b', allowNew: true })).toBe('folder');
  });

  it('the website should offer Cluster but none is found: stops instead of taking it down', () => {
    expect(() => chooseCluster({ offered: true, allowNew: false })).toThrow(/no release is live/);
    expect(chooseCluster({ offered: false, allowNew: false })).toBe('none');
  });
});

describe('the Cluster release the website offers now', () => {
  let from: string;
  let to: string;
  const wheel = 'offivelle_cluster-0.0.1-py3-none-any.whl';
  const body = 'not really a wheel';
  const sha = createHash('sha256').update(body).digest('hex');
  /** A website that serves the files of `from` under /cluster/, except the ones in `missing`. */
  const site =
    (missing: string[] = []) =>
    async (address: string) => {
      const name = address.replace('https://example.test/cluster/', '');
      return missing.includes(name) ? undefined : readFileSync(join(from, name));
    };
  beforeEach(() => {
    from = mkdtempSync(join(tmpdir(), 'site-cluster-live-'));
    to = mkdtempSync(join(tmpdir(), 'site-cluster-kept-'));
    writeFileSync(join(from, 'install.sh'), '#!/bin/sh\necho installing\n');
    writeFileSync(join(from, 'latest.txt'), `${wheel} ${sha}\n`);
    writeFileSync(join(from, wheel), body);
  });
  afterEach(() => {
    rmSync(from, { recursive: true, force: true });
    rmSync(to, { recursive: true, force: true });
  });

  it('is saved whole, and is the same release as the one it was made from', async () => {
    expect(await saveLiveCluster('https://example.test', to, site())).toBe(true);
    expect(readdirSync(to).sort()).toEqual(['install.sh', 'latest.txt', wheel]);
    expect(releaseId(to)).toBe(releaseId(from));
  });

  it('none on the website: says so, saves nothing', async () => {
    expect(await saveLiveCluster('https://example.test', to, site(['latest.txt']))).toBe(false);
    expect(readdirSync(to)).toEqual([]);
  });

  it('half of it on the website (a deploy still spreading): stops', async () => {
    await expect(saveLiveCluster('https://example.test', to, site(['install.sh']))).rejects.toThrow(
      /still be spreading/,
    );
    await expect(saveLiveCluster('https://example.test', to, site([wheel]))).rejects.toThrow(
      /still be spreading/,
    );
  });

  it('a wheel that does not match its fingerprint, or a name with a folder in it: refuses', async () => {
    writeFileSync(join(from, wheel), 'changed on the way');
    await expect(saveLiveCluster('https://example.test', to, site())).rejects.toThrow(
      /does not match its fingerprint/,
    );
    writeFileSync(join(from, 'latest.txt'), `../outside.whl ${sha}\n`);
    await expect(saveLiveCluster('https://example.test', to, site())).rejects.toThrow(
      /does not name a wheel/,
    );
  });
});
