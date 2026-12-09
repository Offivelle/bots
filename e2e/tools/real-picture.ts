/**
 * Does a picture from a connected app really reach the AI as a picture? A real agent calls a
 * stand-in app whose answer holds a picture (half red, half blue) and says which colours it sees.
 *
 *   pnpm exec tsx e2e/tools/real-picture.ts [Claude|ChatGPT]
 *
 * Uses the CLI installed on this computer (one turn of the owner's plan), in a throwaway world.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { REPO, startWorld } from '../harness.ts';

const brain = process.argv[2] === 'ChatGPT' ? 'codex' : 'claude';

/** A small PNG, written by hand: the left half red, the right half blue. */
function twoColours(width = 240, height = 120): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = (crcTable[(c ^ x) & 0xff] as number) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(x < width / 2 ? [220, 20, 20] : [20, 40, 220], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const world = await startWorld({ realClis: true });
try {
  await world.setUpCompany();
  if (brain === 'codex') await world.call('PATCH', '/v1/agents/ceo', { provider: 'codex' });
  const dir = join(world.home, '..', 'picture');
  mkdirSync(dir, { recursive: true });
  const picture = join(dir, 'two-colours.png');
  writeFileSync(picture, twoColours());
  await world.call('POST', '/v1/connectors', {
    kind: 'mcp',
    name: 'Fake Mail',
    command: `${process.execPath} ${join(REPO, 'apps/daemon/test/fake-mcp.mjs')}`,
    env: { FAKE_MCP_PICTURE: picture },
    folders: [dir],
  });
  await world.call('POST', '/v1/agents/ceo/chat', {
    content:
      'Use the Fake Mail tool "Search mail" with the query "chart". Its answer contains a picture. Look at the picture and tell me which two colours it shows, left and right. Answer in one short sentence.',
  });
  const deadline = Date.now() + 180_000;
  let reply = '';
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    const { state } = await world.call<{ state: { agents: Record<string, { status: string }> } }>(
      'GET',
      '/v1/state',
    );
    const chat = await world.call<
      { messages?: Array<{ from: string; content: string }> } | Array<{ from: string; content: string }>
    >('GET', '/v1/agents/ceo/chat');
    const list = Array.isArray(chat) ? chat : (chat.messages ?? []);
    const last = list.filter((m) => m.from === 'agent').at(-1);
    if (last && state.agents.ceo?.status === 'idle') {
      reply = last.content;
      break;
    }
  }
  console.log(`${brain} said: ${reply || '(no answer in time)'}`);
  const saw = /red/i.test(reply) && /blue/i.test(reply);
  console.log(saw ? 'It saw the picture.' : 'IT DID NOT SEE THE PICTURE.');
  if (!saw) {
    console.log(world.log().split('\n').slice(-15).join('\n'));
    process.exitCode = 1;
  }
} finally {
  await world.stop();
}
