import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { alive, claimWorld, readClaim } from './claim.ts';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mw-claim-'));
  file = join(dir, 'runtime', 'daemon.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const me = { pid: process.pid, port: 7600, id: 'mine' };
const never = async () => false;
const always = async () => true;

describe('one daemon per company', () => {
  it('claims a free folder, and gives the claim up again', async () => {
    const claim = await claimWorld(file, me, never);
    expect(claim.ok).toBe(true);
    expect(readClaim(file)).toMatchObject({ pid: process.pid, port: 7600, id: 'mine' });
    expect(readFileSync(file, 'utf8')).toContain('"startedAt"');
    if (claim.ok) claim.release();
    expect(readClaim(file)).toBeNull();
  });

  it('steps back when another daemon really runs this company, and says which', async () => {
    await claimWorld(file, { pid: process.pid + 1, port: 7700, id: 'theirs' }, never);
    const second = await claimWorld(file, me, always);
    expect(second).toMatchObject({ ok: false, other: { port: 7700, id: 'theirs' } });
    // The other daemon's claim is untouched.
    expect(readClaim(file)?.id).toBe('theirs');
  });

  it('takes over a claim nobody answers for (a crash, or the process id is another program’s now)', async () => {
    await claimWorld(file, { pid: process.pid + 1, port: 7700, id: 'gone' }, never);
    const claim = await claimWorld(file, me, never);
    expect(claim.ok).toBe(true);
    expect(readClaim(file)?.id).toBe('mine');
    // Giving up a claim that is no longer ours leaves the new owner's alone.
    writeFileSync(file, JSON.stringify({ pid: 1, port: 1, id: 'newer' }));
    if (claim.ok) claim.release();
    expect(readClaim(file)?.id).toBe('newer');
  });

  it('starts when the claim file is damaged', async () => {
    await claimWorld(file, me, never);
    writeFileSync(file, '{"pid": 12');
    expect(readClaim(file)).toBeNull();
    expect((await claimWorld(file, me, always)).ok).toBe(true);
  });

  it('knows which processes exist', () => {
    expect(alive(process.pid)).toBe(true);
    expect(alive(0)).toBe(false);
    expect(alive(-5)).toBe(false);
    expect(alive(2 ** 30)).toBe(false);
  });
});
