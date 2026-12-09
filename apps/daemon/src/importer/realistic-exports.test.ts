import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedCompany } from '../company.ts';
import { EventLog } from '../event-log.ts';
import { Hub } from '../hub.ts';
import { Vault } from '../vault.ts';
import {
  bigChatgptConversations,
  chatgptExport,
  claudeExport,
  NEVER_A_REPLY,
  NEVER_SHOWN,
} from './fake-exports-for-tests.ts';
import { importRoutes } from './routes.ts';
import { zip } from './zip-for-tests.ts';

/**
 * Made-up exports shaped like the real ones (fake-exports-for-tests.ts), through the import
 * screen's own routes: what the owner would see after dropping the .zip, and what is kept.
 */

const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const admin = { host: '127.0.0.1:7430', authorization: `Bearer ${tokens.admin}` };

type Preview = {
  previewId: string;
  source: string;
  pieces: Array<{
    id: string;
    kind: string;
    title: string;
    text: string;
    pick: boolean;
    warnings: string[];
    removed: number;
  }>;
  skipped: Array<{ path: string; why: string }>;
};

describe('an export shaped like the real ones', () => {
  let dir: string;
  let log: EventLog;
  let hub: Hub;
  let vault: Vault;
  let app: FastifyInstance;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'offivelle-real-exports-'));
    process.env.OFFIVELLE_HOME = join(dir, 'home');
    log = new EventLog(join(dir, 'world.db'));
    hub = new Hub();
    seedCompany(log, hub);
    vault = new Vault(join(dir, 'Offivelle Vault'), { git: false });
    vault.ensure('Test Co');
    app = Fastify();
    importRoutes(app, { tokens, log, hub, vault });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    hub.close();
    log.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const upload = async (body: Buffer) => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/import/inspect',
      headers: { ...admin, 'content-type': 'application/zip' },
      payload: body,
    });
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as Preview;
  };
  const everything = (p: Preview) => JSON.stringify(p);
  const chat = (p: Preview, title: RegExp) => p.pieces.find((x) => x.kind === 'chat' && title.test(x.title));

  it('ChatGPT: the kept branch, only the person’s and its words, and nothing about the account', async () => {
    const p = await upload(zip(chatgptExport()));
    expect(p.source).toBe('chatgpt');
    const all = everything(p);
    for (const secret of [NEVER_SHOWN.email, NEVER_SHOWN.phone, NEVER_SHOWN.key])
      expect(all).not.toContain(secret);
    for (const hidden of NEVER_A_REPLY) expect(all).not.toContain(hidden);

    // What the person told it, and what it remembered, are offered (ticked).
    const about = p.pieces.find((x) => x.title === 'What you told ChatGPT about yourself');
    expect(about?.text).toContain('Nan u Shir');
    expect(about?.pick).toBe(true);
    expect(p.pieces.find((x) => x.title === 'How you asked ChatGPT to answer')?.text).toContain(
      'plain words',
    );
    expect(p.pieces.find((x) => x.title === 'What ChatGPT remembered about you')?.text).toContain(
      'Owns a bakery',
    );

    // The bakery chat: the edited question and the regenerated answer, without citation marks.
    const bakery = chat(p, /^Opening hours/);
    expect(bakery?.text).toContain('When should we open on Fridays?');
    expect(bakery?.text).toContain('Open at 7:00 on Fridays.');
    expect(bakery?.text).not.toMatch(/[-]|【[^】]*】|turn0search/);
    expect(bakery?.pick).toBe(false);

    // A picture message keeps its words; the run, the thinking and the web page are not words.
    const menu = chat(p, /^Menu picture/);
    expect(menu?.text).toContain('add up the prices');
    expect(menu?.text).toContain('45,000 dinar');

    // Kurdish title and text survive; the key is taken out; the steering words are flagged.
    const mixed = chat(p, /نرخی نان/);
    expect(mixed?.text).toContain('نرخی نانی تازە');
    expect(mixed?.removed).toBeGreaterThan(0);
    expect(mixed?.warnings.length).toBeGreaterThan(0);

    // Nothing to list for a chat with only the system's words; a long one says it was cut.
    expect(chat(p, /^New chat/)).toBeUndefined();
    expect(chat(p, /^A very long planning chat/)?.text).toContain('left out: it is long');
  });

  it('Claude: the words, not the placeholder or its thinking; its own starter project is left out', async () => {
    const p = await upload(zip(claudeExport()));
    expect(p.source).toBe('claude');
    const all = everything(p);
    for (const secret of [NEVER_SHOWN.email, NEVER_SHOWN.phone, NEVER_SHOWN.fullName])
      expect(all).not.toContain(secret);
    expect(all).not.toContain('HIDDEN-THOUGHT-CHAIN');
    expect(all).not.toContain('not supported on your current device');
    expect(all).not.toContain('STARTER-GUIDE-NOT-YOURS');
    expect(p.pieces.some((x) => x.title.includes('How to use Claude'))).toBe(false);

    const logo = chat(p, /^Logo ideas/);
    expect(logo?.text).toContain('Here are three ideas.');
    expect(logo?.text).toContain('I drew the first one as a picture.');
    expect(chat(p, /^Untitled conversation/)?.text).toContain('kulicha');

    expect(p.pieces.find((x) => x.title === 'What Claude remembered about you')?.text).toContain(
      'bakery in Erbil',
    );
    expect(p.pieces.find((x) => x.title === 'What Claude remembered in “Bakery website”')).toBeTruthy();
    expect(p.pieces.find((x) => x.title === 'Project “Bakery website”: prices.md')?.text).toContain(
      'Bread 500',
    );
  });

  it('a big ChatGPT history (about 60 MB) is read without holding it whole, newest first', async () => {
    const big = bigChatgptConversations(3000, 20_000);
    expect(big.length).toBeGreaterThan(55_000_000);
    const p = await upload(zip(chatgptExport(big)));
    const chats = p.pieces.filter((x) => x.kind === 'chat');
    expect(chats).toHaveLength(200);
    expect(chats[0]?.title).toMatch(/^Conversation 2999 /);
    expect(p.skipped.some((s) => s.why.includes('2800 older conversations'))).toBe(true);
  }, 120_000);

  it('bringing the ticked parts over writes them into company memory, and nothing else', async () => {
    const p = await upload(zip(chatgptExport()));
    const picks = p.pieces.filter((x) => x.pick).map((x) => x.id);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/import/apply',
      headers: admin,
      payload: { previewId: p.previewId, picks },
    });
    expect(res.statusCode, res.body).toBe(200);
    const done = res.json() as { brief: boolean; notes: string[] };
    expect(done.brief).toBe(true);
    expect(JSON.stringify(done)).not.toContain(NEVER_SHOWN.email);
  });
});
