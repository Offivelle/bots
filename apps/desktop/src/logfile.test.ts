import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appendLog, LOG_MAX_BYTES, redact } from './logfile.ts';

describe('the app log', () => {
  it('hides the sign-in token of a world link', () => {
    const line =
      '[out] [daemon] open the world: http://localhost:7421/?token=4rXJAXgC2pN_Y_sHMpiXbSQMWp22uovj';
    expect(redact(line)).toBe('[out] [daemon] open the world: http://localhost:7421/?token=[hidden]');
  });

  it('hides keys in a query and bearer headers, and leaves ordinary lines alone', () => {
    expect(redact('GET /v1/x?a=1&key=sk-abc123456789&b=2')).toBe('GET /v1/x?a=1&key=[hidden]&b=2');
    expect(redact('authorization: Bearer abcDEF123456.789-xyz')).toBe('authorization: Bearer [hidden]');
    expect(redact('daemon exited (1)')).toBe('daemon exited (1)');
  });

  it('writes redacted lines to a file only the owner can read', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'mw-log-')), 'logs', 'daemon.log');
    appendLog(file, 'open http://127.0.0.1:7421/?token=SECRETSECRET', new Date('2026-11-15T00:00:00Z'));
    expect(readFileSync(file, 'utf8')).toBe(
      '2026-11-15T00:00:00.000Z open http://127.0.0.1:7421/?token=[hidden]\n',
    );
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('closes a log from an earlier version that everyone could read', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'mw-log-')), 'daemon.log');
    writeFileSync(file, 'old\n', { mode: 0o644 });
    appendLog(file, 'new');
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('starts a new log when the old one is too big, keeping the old one', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'mw-log-')), 'daemon.log');
    writeFileSync(file, 'x'.repeat(LOG_MAX_BYTES + 1));
    appendLog(file, 'fresh');
    expect(statSync(`${file}.1`).size).toBe(LOG_MAX_BYTES + 1);
    expect(readFileSync(file, 'utf8')).toMatch(/ fresh\n$/);
    expect(statSync(file).size).toBeLessThan(200);
  });
});
