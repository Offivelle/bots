import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clusterFiles } from './cluster-files.ts';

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
});
