// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

// errors.ts reads a few window/navigator/document fields when building the details.
vi.stubGlobal('window', {
  location: { pathname: '/', search: '?token=SECRETSECRET' },
  innerWidth: 1440,
  innerHeight: 900,
  devicePixelRatio: 2,
  addEventListener: () => {},
});
vi.stubGlobal('navigator', { userAgent: 'TestBrowser/1.0', language: 'en' });
vi.stubGlobal('document', { documentElement: { lang: 'de' } });

const { clearErrors, errorDetails, hideSecrets, noteError, recentErrors } = await import('./errors.ts');

describe('what the window remembers about errors', () => {
  beforeEach(() => clearErrors());

  it('keeps the last 20, newest last', () => {
    for (let i = 0; i < 25; i++) noteError('window', new Error(`boom ${i}`));
    expect(recentErrors()).toHaveLength(20);
    expect(recentErrors()[0]?.message).toBe('boom 5');
    expect(recentErrors()[19]?.message).toBe('boom 24');
  });

  it('takes anything that was thrown, not only errors', () => {
    noteError('promise', 'plain text');
    noteError('promise', { code: 7 });
    expect(recentErrors().map((e) => e.message)).toEqual(['plain text', '{"code":7}']);
  });

  it('never keeps a sign-in token, a key or a bearer header', () => {
    noteError('window', new Error('GET http://127.0.0.1:7421/?token=abc123SECRET failed'));
    noteError('window', new Error('header Authorization: Bearer abcdefgh12345678 refused'));
    const all = JSON.stringify(recentErrors());
    expect(all).not.toContain('abc123SECRET');
    expect(all).not.toContain('abcdefgh12345678');
    expect(hideSecrets('x?key=sk-123456789&y=1')).toBe('x?key=[hidden]&y=1');
  });

  it('builds details without the page link’s query', () => {
    noteError('screen:office', new Error('could not draw'), 'at Scene');
    const text = errorDetails(Date.now() + 5000);
    expect(text).toContain('page: /');
    expect(text).not.toContain('SECRETSECRET');
    expect(text).toContain('language: de');
    expect(text).toMatch(/\[screen:office\] 5s ago: could not draw/);
    expect(text).toContain('at Scene');
  });

  it('says so when nothing went wrong', () => {
    expect(errorDetails()).toContain('(no errors recorded)');
  });
});
