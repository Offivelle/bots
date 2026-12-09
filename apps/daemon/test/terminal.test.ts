import { mkdtempSync, rmSync } from 'node:fs';
import { createConnection, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { startBridge } from '../src/terminal.ts';

// A short folder: a Unix socket's path must stay under 104 bytes on the Mac (TMPDIR can be long).
const dir = mkdtempSync(process.platform === 'darwin' ? '/tmp/mw-term-' : join(tmpdir(), 'mw-term-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const frame = (type: string, payload: string) => {
  const body = Buffer.from(payload);
  const head = Buffer.alloc(5);
  head.write(type, 0, 'latin1');
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
};

/** Connects to a bridge (it may still be starting) and collects its output and exit code. */
async function attach(socket: string) {
  let conn: Socket | null = null;
  for (let i = 0; i < 50 && !conn; i++) {
    conn = await new Promise<Socket | null>((done) => {
      const c = createConnection(socket);
      c.once('connect', () => done(c));
      c.once('error', () => setTimeout(() => done(null), 100));
    });
  }
  if (!conn) throw new Error('the bridge never listened');
  const seen = { out: '', exit: null as string | null };
  let pending = Buffer.alloc(0);
  conn.on('data', (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 5) {
      const n = pending.readUInt32BE(1);
      if (pending.length < 5 + n) break;
      const body = pending.subarray(5, 5 + n).toString();
      if (pending.toString('latin1', 0, 1) === 'o') seen.out += body;
      else seen.exit = body;
      pending = pending.subarray(5 + n);
    }
  });
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 50));
    return ok();
  };
  return { conn, seen, until };
}

// The Mac's bridge needs no Python: Node + macOS's `script` (what a fresh Mac has).
describe.skipIf(process.platform !== 'darwin')('terminal bridge on the Mac', () => {
  it('runs a program in a real terminal: input, resize and its exit code', async () => {
    const socket = join(dir, 'a.sock');
    const proc = await startBridge(
      socket,
      ['/bin/sh', '-c', 'test -t 0 && echo IS-A-TTY; stty size; read a; echo "got:$a"; stty size; exit 3'],
      100,
      30,
      { PATH: '/usr/bin:/bin', HOME: dir },
    );
    expect(proc.pid).toBeGreaterThan(0);
    const { conn, seen, until } = await attach(socket);
    expect(await until(() => seen.out.includes('30 100'))).toBe(true);
    expect(seen.out).toContain('IS-A-TTY');
    conn.write(frame('r', '120 44'));
    await new Promise((r) => setTimeout(r, 400));
    conn.write(frame('i', 'hello\n'));
    expect(await until(() => seen.exit !== null)).toBe(true);
    expect(seen.out).toContain('got:hello');
    expect(seen.out).toContain('44 120');
    expect(seen.exit).toBe('3');
  }, 20_000);

  it('a program that does not exist ends with an error, not a hang', async () => {
    const socket = join(dir, 'b.sock');
    await startBridge(socket, ['no-such-program-xyz'], 80, 24, { PATH: '/usr/bin:/bin', HOME: dir });
    const { seen, until } = await attach(socket);
    expect(await until(() => seen.exit !== null)).toBe(true);
    expect(seen.exit).toBe('127');
  }, 20_000);
});
