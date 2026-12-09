import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chooseCrashReports, crashStatus, recordCrash } from './crashes.ts';

let home: string;
let server: Server;
let got: Array<Record<string, unknown>>;
const env = { home: process.env.OFFIVELLE_HOME, url: process.env.OFFIVELLE_REPORT_URL };
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 20));
};

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'mw-crash-'));
  process.env.OFFIVELLE_HOME = home;
  got = [];
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      got.push(JSON.parse(body) as Record<string, unknown>);
      res.end('{"ok":true}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.OFFIVELLE_REPORT_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1/report`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  if (env.home === undefined) delete process.env.OFFIVELLE_HOME;
  else process.env.OFFIVELLE_HOME = env.home;
  if (env.url === undefined) delete process.env.OFFIVELLE_REPORT_URL;
  else process.env.OFFIVELLE_REPORT_URL = env.url;
  rmSync(home, { recursive: true, force: true });
});

describe('crash reports', () => {
  it('sends nothing until the owner has said yes; then what was waiting and every later one', async () => {
    expect(crashStatus()).toEqual({ choice: 'ask', canSend: true, waiting: [] });
    expect(recordCrash('screen:panel', new Error('Cannot read properties of undefined'))).toBe('kept');
    // The same crash again is not kept twice.
    recordCrash('screen:panel', new Error('Cannot read properties of undefined'));
    recordCrash('daemon', new Error('disk full'));
    await new Promise((r) => setTimeout(r, 60));
    expect(got).toEqual([]);
    expect(crashStatus().waiting.map((c) => c.where)).toEqual(['screen:panel', 'daemon']);

    expect(await chooseCrashReports('on')).toEqual({ choice: 'on', sent: 2 });
    expect(got.map((r) => r.kind)).toEqual(['crash', 'crash']);
    expect(got[0]).toMatchObject({
      v: 1,
      message: 'screen:panel: Error: Cannot read properties of undefined',
    });
    expect(crashStatus()).toMatchObject({ choice: 'on', waiting: [] });
    // From now on: straight away, nothing kept.
    expect(recordCrash('daemon', new Error('again'))).toBe('sending');
    await until(() => got.length === 3);
    expect(got).toHaveLength(3);
    expect(crashStatus().waiting).toEqual([]);
  });

  it('after "no", drops what was waiting and keeps nothing again', async () => {
    recordCrash('daemon', new Error('one'));
    expect(await chooseCrashReports('off')).toEqual({ choice: 'off', sent: 0 });
    expect(recordCrash('daemon', new Error('two'))).toBe('dropped');
    await new Promise((r) => setTimeout(r, 60));
    expect(got).toEqual([]);
    expect(crashStatus()).toMatchObject({ choice: 'off', waiting: [] });
  });

  it('takes out what could identify the owner, and keeps only the newest few', () => {
    const err = new Error(
      `could not open ${homedir()}/secret-project/notes.md for dana@example.com with sk-ant-abcdefgh12345678`,
    );
    err.stack = `${err.name}: ${err.message}\n    at open (${homedir()}/app/file.js:10:5)`;
    recordCrash('daemon', err);
    const kept = readFileSync(join(home, 'runtime', 'crash-reports.json'), 'utf8');
    expect(kept).not.toContain(homedir());
    expect(kept).not.toContain('dana@example.com');
    expect(kept).not.toContain('abcdefgh12345678');
    expect(kept).toContain('~/app/file.js:10:5');
    for (let n = 0; n < 9; n += 1) recordCrash('daemon', new Error(`crash number ${n}`));
    expect(crashStatus().waiting).toHaveLength(5);
    expect(crashStatus().waiting.at(-1)?.what).toContain('crash number 8');
  });

  it('never throws, and says so when there is nowhere to send', () => {
    delete process.env.OFFIVELLE_REPORT_URL;
    expect(crashStatus().canSend).toBe(false);
    // A place nothing can be kept in, on any system: a folder "inside" a file.
    const file = join(mkdtempSync(join(tmpdir(), 'offivelle-nowhere-')), 'a-file');
    writeFileSync(file, 'x');
    process.env.OFFIVELLE_HOME = join(file, 'inside');
    expect(recordCrash('daemon', new Error('x'))).toBe('dropped');
  });
});
