// The fake app's own tools for agents (a small MCP server, stdio): it reaches the app at APP_URL
// with the agents' key, and can report whether it may reach other ports on this computer.
import { connect } from 'node:net';
import { createInterface } from 'node:readline';

const app = process.env.APP_URL;
const key = process.env.APP_KEY ?? '';

const tryPort = (port) =>
  new Promise((resolve) => {
    const s = connect({ host: '127.0.0.1', port }, () => {
      s.end();
      resolve('connect ok');
    });
    s.on('error', (e) => resolve(`connect blocked (${e.code})`));
  });

const TOOLS = [
  {
    name: 'list_notes',
    description: 'List the notes in the app.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_note',
    description: 'Add a note to the app.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  {
    name: 'probe',
    description: 'Report whether a port on this computer can be reached.',
    inputSchema: { type: 'object', properties: { port: { type: 'number' } } },
    annotations: { readOnlyHint: true },
  },
];

async function call(name, args) {
  const text = (t) => ({ content: [{ type: 'text', text: t }] });
  const headers = { 'content-type': 'application/json', 'x-agents-key': key };
  switch (name) {
    case 'list_notes': {
      const r = await fetch(`${app}/api/notes`, { headers });
      return text(`notes: ${(await r.json()).join(', ')}`);
    }
    case 'add_note': {
      const r = await fetch(`${app}/api/notes`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: args.text }),
      });
      return text(`added (${r.status}) with key ${key ? 'yes' : 'no'}`);
    }
    case 'probe':
      return text(`${await tryPort(args.port)}; app=${app}`);
    default:
      return { content: [{ type: 'text', text: `no tool ${name}` }], isError: true };
  }
}

async function handle(msg) {
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'fake-app-tools', version: '1.0.0' },
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call':
      return reply(await call(msg.params?.name, msg.params?.arguments ?? {}));
    default:
      if (msg.id === undefined) return null;
      return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `no method ${msg.method}` } };
  }
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  const out = await handle(JSON.parse(line));
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
});
