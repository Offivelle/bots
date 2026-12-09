import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent, WorldState } from '@offivelle/protocol';
import { initialWorldState } from '@offivelle/world-core';
import { afterAll, describe, expect, it } from 'vitest';

const home = mkdtempSync(join(tmpdir(), 'offivelle-push-'));
process.env.OFFIVELLE_HOME = home;
const { encrypt, noteFor, Push, vapidHeader } = await import('./push.ts');
afterAll(() => rmSync(home, { recursive: true, force: true }));

const u = (s: string) => Buffer.from(s, 'base64url');

describe('notifications on the phone (Web Push)', () => {
  it('encrypts exactly like the example in RFC 8291 (Appendix A)', () => {
    const body = encrypt(
      Buffer.from('When I grow up, I want to be a watermelon'),
      {
        p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      { salt: u('DGv6ra1nlYgDCS1FRnbzlw'), privateKey: u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') },
    );
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('a phone can read what was sent to it (and only that phone)', () => {
    const phone = createECDH('prime256v1');
    phone.generateKeys();
    const auth = Buffer.from('0123456789abcdef');
    const sent = encrypt(Buffer.from('{"title":"Sam needs your OK"}'), {
      p256dh: phone.getPublicKey().toString('base64url'),
      auth: auth.toString('base64url'),
    });
    // What the phone's browser does (RFC 8291 §3.4 from the receiving side).
    const salt = sent.subarray(0, 16);
    const keyLength = sent.readUInt8(20);
    const asPublic = sent.subarray(21, 21 + keyLength);
    const shared = phone.computeSecret(asPublic);
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), phone.getPublicKey(), asPublic]);
    const ikm = Buffer.from(hkdfSync('sha256', shared, auth, info, 32));
    const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
    const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
    const data = sent.subarray(21 + keyLength);
    const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
    decipher.setAuthTag(data.subarray(-16));
    const record = Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]);
    expect(record.subarray(0, -1).toString()).toBe('{"title":"Sam needs your OK"}');
    expect(record.at(-1)).toBe(2);
  });

  it('signs as this Offivelle Bots (VAPID), for the push service it sends to', () => {
    const push = new Push('https://offivelle.com');
    const header = vapidHeader(
      'https://web.push.apple.com/abc',
      JSON.parse(
        // the stored key pair
        Buffer.from(JSON.stringify(Reflect.get(push, 'data').vapid)).toString(),
      ),
      'https://offivelle.com',
      1_000_000_000_000,
    );
    const [, token = '', key = ''] = /^vapid t=([^,]+), k=(.+)$/.exec(header) ?? [];
    expect(key).toBe(push.publicKey);
    const [h = '', c = '', s = ''] = token.split('.');
    expect(JSON.parse(u(c).toString())).toEqual({
      aud: 'https://web.push.apple.com',
      exp: 1_000_000_000 + 12 * 3600,
      sub: 'https://offivelle.com',
    });
    const pub = u(key);
    const jwk = {
      kty: 'EC',
      crv: 'P-256',
      x: pub.subarray(1, 33).toString('base64url'),
      y: pub.subarray(33).toString('base64url'),
    };
    const ok = verify(
      'sha256',
      Buffer.from(`${h}.${c}`),
      { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
      u(s),
    );
    expect(ok).toBe(true);
    // Its keys are the owner's alone.
    if (process.platform !== 'win32')
      expect(statSync(join(home, 'runtime', 'push.json')).mode & 0o777).toBe(0o600); // (Windows has no such permission bits)
  });

  it('tells the phone about requests, questions, and work the owner asked for — nothing else', () => {
    const state = initialWorldState() as WorldState;
    state.agents = { sam: { name: 'Sam' } as WorldState['agents'][string] };
    const ev = (e: Partial<AgentEvent>) =>
      ({ v: 1, id: 'e', seq: 1, ts: 1, source: 'daemon', agentId: 'sam', ...e }) as AgentEvent;
    const approval = {
      id: 'a1',
      kind: 'tool',
      requestedBy: 'sam',
      title: 'Sam wants to: git push',
      status: 'pending',
      createdAt: 1,
    };
    expect(noteFor(ev({ kind: 'approval.created', data: { approval } }), state)).toMatchObject({
      title: 'Sam needs your OK',
      body: 'Sam wants to: git push',
      approvalId: 'a1',
      urgent: true,
    });
    expect(
      noteFor(
        ev({
          kind: 'message',
          data: { chat: { from: 'agent', content: '❓ **Monday** or Tuesday?' }, ask: true },
        }),
        state,
      ),
    ).toMatchObject({ title: 'Sam asks', body: 'Monday or Tuesday?' });
    const task = { id: 't1', title: 'Fix checkout', assigneeId: 'sam', status: 'done', createdBy: 'owner' };
    expect(noteFor(ev({ kind: 'task.state', data: { task } }), state)?.title).toBe('Sam finished');
    expect(
      noteFor(ev({ kind: 'task.state', data: { task: { ...task, createdBy: 'ceo' } } }), state),
    ).toBeNull();
    expect(noteFor(ev({ kind: 'tool.started' }), state)).toBeNull();
    expect(
      noteFor(ev({ kind: 'message', data: { chat: { from: 'agent', content: 'Done.' } } }), state),
    ).toBeNull();
  });

  it('sends to every phone and forgets the ones that are gone', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fakeFetch = (async (url: string, init: { headers: Record<string, string> }) => {
      calls.push({ url, headers: init.headers });
      return new Response(null, { status: url.includes('gone') ? 410 : 201 });
    }) as unknown as typeof fetch;
    const push = new Push('https://offivelle.com', fakeFetch);
    const phone = createECDH('prime256v1');
    phone.generateKeys();
    const keys = {
      p256dh: phone.getPublicKey().toString('base64url'),
      auth: Buffer.alloc(16, 7).toString('base64url'),
    };
    push.subscribe({ endpoint: 'https://fcm.googleapis.com/fcm/send/ok', keys }, 'Pixel');
    push.subscribe({ endpoint: 'https://web.push.apple.com/gone', keys }, 'iPhone');
    expect(() => push.subscribe({ endpoint: 'http://evil.example/x', keys })).toThrow();
    expect(push.devices).toBe(2);
    const delivered = await push.notify({
      title: 'Sam needs your OK',
      body: 'git push',
      tag: 'approval-a1',
      url: '/',
      urgent: true,
    });
    expect(delivered).toBe(1);
    expect(push.devices).toBe(1);
    expect(calls[0]?.headers).toMatchObject({
      'Content-Encoding': 'aes128gcm',
      TTL: '86400',
      Urgency: 'high',
    });
  });
});
