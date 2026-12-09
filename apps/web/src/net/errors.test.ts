import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, ask, refused, unreachable } from './errors.ts';

afterEach(() => vi.unstubAllGlobals());

describe('what the owner reads when a request fails', () => {
  it('passes on the sentence the service gave, with its code', () => {
    const err = refused(503, {
      error: 'This copy has no address to send reports to.',
      code: 'no-report-address',
    });
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe('This copy has no address to send reports to.');
    expect(err).toMatchObject({ status: 503, code: 'no-report-address' });
  });

  it('never shows a bare status: each kind of failure has a plain sentence', () => {
    const seen = new Set<string>();
    for (const status of [400, 401, 403, 404, 413, 429, 500, 502]) {
      const err = refused(status, {});
      expect(err.message).not.toMatch(/request failed|\d{3}/);
      expect(err.message.length).toBeGreaterThan(20);
      expect(err.detail).toBe(`request failed (${status})`);
      seen.add(err.message);
    }
    expect(seen.size).toBeGreaterThanOrEqual(6);
    // An empty or odd `error` counts as none.
    expect(refused(500, { error: '   ' }).message).toContain('Something went wrong inside Offivelle Bots');
    expect(refused(500, { error: 42 }).message).toContain('Something went wrong inside Offivelle Bots');
  });

  it('says the app isn’t answering when it can’t be reached, and keeps the technical reason aside', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    const err = await ask('/v1/state').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toContain('isn’t answering right now');
    expect((err as ApiError).message).not.toContain('Failed to fetch');
    expect(err).toMatchObject({ status: 0, detail: 'Failed to fetch' });
    expect(unreachable('boom').detail).toBe('boom');
  });

  it('hands back the reply when the service answers', async () => {
    vi.stubGlobal('fetch', (_path: string, init: RequestInit) =>
      Promise.resolve(new Response(JSON.stringify({ sent: init.credentials }), { status: 200 })),
    );
    const res = await ask('/v1/state', { method: 'POST' });
    expect(await res.json()).toEqual({ sent: 'same-origin' });
  });
});
