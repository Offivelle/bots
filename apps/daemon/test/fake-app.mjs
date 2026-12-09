// A tiny web app for Library tests: installed like a real "app with a window" and run in its box.
// It serves a page, keeps notes in its data folder (HOME), answers live connections (an
// "upgrade"), has its own MCP address (POST /mcp, with a key), and can report what its box
// lets it do (listen on another port, reach another local port).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect, createServer as createTcp } from 'node:net';
import { join } from 'node:path';

const port = Number(process.env.PORT ?? process.argv[2]);
const home = process.env.HOME ?? '.';
// A broken new version: it changes the data ("a migration"), then dies before it answers.
if (process.env.FAIL_START) {
  writeFileSync(join(home, 'migrated.txt'), 'half done');
  process.exit(1);
}
const file = join(home, 'notes.json');
const notes = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);
let memory = []; // work kept only in memory (saved by Offivelle Bots when it stops)

const body = (req) =>
  new Promise((resolve) => {
    let s = '';
    req.on('data', (d) => {
      s += d;
    });
    req.on('end', () => resolve(s));
  });
const json = (res, code, value) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};

const tryListen = (p) =>
  new Promise((resolve) => {
    const s = createTcp();
    s.once('error', (e) => resolve(`listen blocked (${e.code})`));
    s.listen(p, '127.0.0.1', () => s.close(() => resolve('listen ok')));
  });
const tryConnect = (p) =>
  new Promise((resolve) => {
    const s = connect({ host: '127.0.0.1', port: p }, () => {
      s.end();
      resolve('connect ok');
    });
    s.on('error', (e) => resolve(`connect blocked (${e.code})`));
  });

const TOOLS = [
  {
    name: 'count_notes',
    description: 'How many notes there are.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
];

async function mcp(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  if (req.headers.authorization !== `Bearer ${process.env.FAKE_APP_KEY ?? 'agents-key'}`)
    return json(res, 401, { error: 'wrong key' });
  const msg = JSON.parse(await body(req));
  if (msg.id === undefined) {
    res.writeHead(202);
    return res.end();
  }
  const reply = (result) => json(res, 200, { jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'fake-app', version: '1.0.0' },
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call':
      return reply({ content: [{ type: 'text', text: `There are ${notes().length} notes.` }] });
    default:
      return json(res, 200, {
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: 'no such method' },
      });
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<title>Fake app</title><p>Fake app ${process.env.FAKE_APP_TITLE ?? ''}</p>`);
  }
  if (url.pathname === '/health') return json(res, 200, { ok: true });
  if (url.pathname === '/headers') return json(res, 200, req.headers);
  if (url.pathname === '/env')
    return json(res, 200, {
      home,
      secret: process.env.APP_SECRET ?? null,
      url: process.env.APP_URL ?? null,
      made: process.env.MADE_KEY ?? null,
    });
  if (url.pathname === '/config')
    return json(res, 200, { text: readFileSync(join(home, 'conf', 'app.ini'), 'utf8') });
  if (url.pathname === '/api/notes' && req.method === 'GET') return json(res, 200, notes());
  if (url.pathname === '/api/notes' && req.method === 'POST') {
    const list = [...notes(), JSON.parse(await body(req)).text];
    writeFileSync(file, JSON.stringify(list));
    return json(res, 201, list);
  }
  if (url.pathname === '/api/memory' && req.method === 'GET') return json(res, 200, { items: memory });
  if (url.pathname === '/api/memory' && req.method === 'POST') {
    memory = JSON.parse(await body(req)).items ?? [];
    return json(res, 200, { items: memory });
  }
  if (url.pathname === '/api/memory/add' && req.method === 'POST') {
    memory.push(JSON.parse(await body(req)).text);
    return json(res, 200, { items: memory });
  }
  if (url.pathname === '/probe') {
    const out = [];
    if (url.searchParams.get('listen')) out.push(await tryListen(Number(url.searchParams.get('listen'))));
    if (url.searchParams.get('connect')) out.push(await tryConnect(Number(url.searchParams.get('connect'))));
    if (url.searchParams.get('read')) {
      try {
        readFileSync(url.searchParams.get('read'));
        out.push('read ok');
      } catch (e) {
        out.push(`read blocked (${e.code})`);
      }
    }
    return json(res, 200, out);
  }
  if (url.pathname === '/mcp') return mcp(req, res);
  json(res, 404, { error: 'not found' });
});

// A live connection: answer the upgrade, then echo.
server.on('upgrade', (req, socket) => {
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: echo\r\nConnection: Upgrade\r\n\r\n');
  socket.write(`cookie=${req.headers.cookie ?? ''}\n`);
  socket.on('data', (d) => socket.write(d));
});

server.listen(port, '127.0.0.1', () => process.stdout.write(`fake app on ${port}\n`));
