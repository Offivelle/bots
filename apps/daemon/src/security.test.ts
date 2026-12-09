import { describe, expect, it } from 'vitest';

// The allow-list is read once at start, so set it before loading the module.
process.env.OFFIVELLE_ALLOWED_HOSTS = 'offivelle.tail1234.ts.net, bad host!, ';
const { checkHostAndOrigin } = await import('./security.ts');

function check(host: string, origin?: string, localPort?: number) {
  let status = 0;
  const reply = {
    code(c: number) {
      status = c;
      return this;
    },
    send() {
      return this;
    },
  };
  const req = { headers: { host, ...(origin ? { origin } : {}) }, socket: { localPort } };
  // biome-ignore lint/suspicious/noExplicitAny: a minimal stand-in for Fastify's request and reply
  const ok = checkHostAndOrigin(req as any, reply as any);
  return { ok, status };
}

describe('who may talk to the daemon', () => {
  it('answers its own loopback names and the private server names the owner listed', () => {
    expect(check('127.0.0.1:7430').ok).toBe(true);
    expect(check('offivelle.tail1234.ts.net', 'https://offivelle.tail1234.ts.net').ok).toBe(true);
    // A world on another port: its own loopback address on the port the request arrived on.
    expect(check('127.0.0.1:9100', undefined, 9100).ok).toBe(true);
  });

  it('refuses every other name and origin (DNS rebinding)', () => {
    expect(check('evil.example').status).toBe(403);
    expect(check('offivelle.tail1234.ts.net.evil.example').status).toBe(403);
    expect(check('127.0.0.1:9100', undefined, 7430).status).toBe(403);
    expect(check('offivelle.tail1234.ts.net', 'https://evil.example').status).toBe(403);
    expect(check('bad host!').status).toBe(403);
  });
});
