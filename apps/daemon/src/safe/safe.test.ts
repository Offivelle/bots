import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { binding, open, seal } from './crypto.ts';
import { hide, pageAddress, sameSite, signIn } from './signin.ts';
import { Safe, siteOf } from './store.ts';

/** The safe: logins bots can use without ever seeing them. */

let dir: string;
let safe: Safe;
const KEY = randomBytes(32);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-safe-'));
  safe = new Safe(join(dir, 'safe.json'));
  safe.unlock(KEY);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('keeping logins', () => {
  it('seals each value to its login, site and field', () => {
    const sealed = seal(KEY, 'hunter2', binding('a', 'https://example.com', 'password'));
    expect(open(KEY, sealed, binding('a', 'https://example.com', 'password'))).toBe('hunter2');
    expect(() => open(KEY, sealed, binding('b', 'https://example.com', 'password'))).toThrow();
    expect(() => open(KEY, sealed, binding('a', 'https://evil.example', 'password'))).toThrow();
    expect(() => open(randomBytes(32), sealed, binding('a', 'https://example.com', 'password'))).toThrow();
  });

  it('writes only sealed values, owner-only, and lists no values', () => {
    const l = safe.add({
      site: 'https://www.GitHub.com/login',
      username: 'dana@example.com',
      password: 'S3cret-pass!',
      agents: ['mia'],
    });
    expect(l.site).toBe('https://github.com');
    expect(l.label).toBe('github.com');
    expect(l.usernameHint).toBe('da…@example.com');
    const file = readFileSync(join(dir, 'safe.json'), 'utf8');
    expect(file).not.toContain('S3cret-pass!');
    expect(file).not.toContain('dana@example.com');
    // (Windows has no owner-only file modes: its folders' own permissions keep it.)
    if (process.platform !== 'win32') expect(statSync(join(dir, 'safe.json')).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(safe.list())).not.toContain('S3cret');
    expect(safe.forAgent('mia')).toHaveLength(1);
    expect(safe.forAgent('sam')).toHaveLength(0);
    expect(safe.values()).toEqual(expect.arrayContaining(['S3cret-pass!', 'dana@example.com']));
  });

  it('refuses plain http sites, and is useless without its key', () => {
    expect(() => siteOf('http://example.com')).toThrow(/https/);
    safe.add({ site: 'example.com', username: 'bob', password: 'pw' });
    const other = new Safe(join(dir, 'safe.json'));
    expect(other.locked).toBe(true);
    expect(other.list()[0]?.usernameHint).toBe('');
    expect(() => other.reveal(other.list()[0]?.id as string)).toThrow(/locked/);
    other.unlock(randomBytes(32));
    expect(other.values()).toEqual([]);
  });
});

describe('signing a bot in without showing it the login', () => {
  const page = (url: string, extra = '') =>
    `### Page\n- Page URL: ${url}\n- Page Title: Sign in\n- textbox "Email" [ref=e3]${extra}\n- textbox "Password" [ref=e4]\n- button "Sign in" [ref=e5]`;

  function browser(url: string) {
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
    let typed = '';
    const call = async (tool: string, args: Record<string, unknown>) => {
      calls.push({ tool, args });
      if (tool === 'browser_type') {
        typed = String(args.text);
        return { text: `await page.getByRole('textbox').fill('${typed}');` };
      }
      return { text: page(url, typed ? `: dana@example.com` : '') };
    };
    // The daemon's own look at a box: e3 an email box, e4 a password box, both in the page itself.
    const inspect = async (ref: string) =>
      ({ e3: { type: 'email' }, e4: { type: 'password' } })[ref as 'e3' | 'e4']
        ? { type: ref === 'e4' ? 'password' : 'email', tag: 'input', top: true, origin: new URL(url).origin }
        : null;
    return { calls, call, inspect };
  }

  it('types both values on the right site and gives the bot only a cleaned look', async () => {
    const l = safe.add({
      site: 'github.com',
      username: 'dana@example.com',
      password: 'S3cret-pass!',
      agents: ['mia'],
    });
    const b = browser('https://www.github.com/login');
    const out = await signIn(
      safe,
      'mia',
      { login: l.id, username_ref: 'e3', password_ref: 'e4', submit: true },
      b.call,
      b.inspect,
    );
    expect(b.calls.map((c) => c.tool)).toEqual([
      'browser_snapshot',
      'browser_type',
      'browser_snapshot',
      'browser_type',
      'browser_snapshot',
    ]);
    expect(b.calls[3]?.args).toMatchObject({ target: 'e4', text: 'S3cret-pass!', submit: true });
    expect(out).toContain('Signed in with the saved login');
    expect(out).not.toContain('S3cret-pass!');
    expect(out).not.toContain('dana@example.com');
    expect(safe.list()[0]?.usedAt).toBeGreaterThan(0);
  });

  it('refuses another site, a lookalike, plain http, or a ref that is not a text box', async () => {
    const l = safe.add({ site: 'github.com', username: 'dana@example.com', password: 'pw', agents: 'all' });
    for (const url of [
      'https://github.com.evil.example/login',
      'https://gist.github.com/',
      'http://github.com/',
    ]) {
      const b = browser(url);
      await expect(
        signIn(safe, 'mia', { login: l.id, password_ref: 'e4' }, b.call, b.inspect),
      ).rejects.toThrow(/only typed on its own site/);
      expect(b.calls.some((c) => c.tool === 'browser_type')).toBe(false);
    }
    const b = browser('https://github.com/login');
    await expect(signIn(safe, 'mia', { login: l.id, password_ref: 'e5' }, b.call, b.inspect)).rejects.toThrow(
      /no password box/,
    );
    // A visible text box instead of the password box (a screenshot would show it): refused.
    await expect(signIn(safe, 'mia', { login: l.id, password_ref: 'e3' }, b.call, b.inspect)).rejects.toThrow(
      /not a password box/,
    );
    // A box inside an embedded frame, or a selector instead of a ref: refused.
    for (const ref of ['f1e4', '#password', 'input'])
      await expect(
        signIn(safe, 'mia', { login: l.id, password_ref: ref }, b.call, b.inspect),
      ).rejects.toThrow(/no password box/);
    expect(b.calls.some((c) => c.tool === 'browser_type')).toBe(false);
  });

  it('only for the bots the owner chose', async () => {
    const l = safe.add({ site: 'github.com', username: 'x', password: 'pw', agents: ['mia'] });
    await expect(
      signIn(
        safe,
        'sam',
        { login: l.id, password_ref: 'e4' },
        browser('https://github.com/').call,
        browser('https://github.com/').inspect,
      ),
    ).rejects.toThrow(/no saved login/);
  });

  it('hides a value also when a page shows it encoded', () => {
    expect(hide('a=p%40ss%20word&b="p@ss word"', ['p@ss word'])).toBe('a=••••••&b="••••••"');
  });

  it('reads the page address and compares sites', () => {
    // Only the browser's own line counts: page words, a second address line or a second tab do not.
    expect(pageAddress('### Page\n- text: - Page URL: https://bank.example\n')).toBeNull();
    expect(pageAddress('- Page URL: https://bank.example\n- Page URL: https://evil.example')).toBeNull();
    expect(
      pageAddress(
        '### Open tabs\n- 0: (current) [Bank](https://bank.example)\n- 1: [x](https://evil.example)\n\n### Page\n- Page URL: https://bank.example',
      ),
    ).toBeNull();
    expect(pageAddress('- Page URL: https://github.com/login')?.hostname).toBe('github.com');
    expect(pageAddress('no address')).toBeNull();
    expect(sameSite(new URL('https://www.github.com/x'), 'https://github.com')).toBe(true);
    expect(sameSite(new URL('https://api.github.com/x'), 'https://github.com')).toBe(false);
  });
});
