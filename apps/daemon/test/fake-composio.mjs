// A stand-in for Composio in tests: its REST API (v3.1) and the MCP side of a session, on one
// port, as its public documentation describes them (docs.composio.dev, read 2026-11-16).
//   node fake-composio.mjs --port PORT --key KEY
// Every tools/call is appended to $FAKE_COMPOSIO_LOG. Opening a sign-in page finishes that sign-in.
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';

const args = process.argv.slice(2);
const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const PORT = Number(flag('--port'));
const KEY = flag('--key');
const CONSUMER_KEY = 'ck_test_consumer_key_123456';
const here = `http://127.0.0.1:${PORT}`;

const TOOLKITS = [
  {
    slug: 'gmail',
    name: 'Gmail',
    no_auth: false,
    meta: {
      logo: 'https://logos.example/gmail.svg',
      description: 'Read and send email.',
      categories: [{ name: 'Email' }],
    },
  },
  {
    slug: 'notion',
    name: 'Notion',
    no_auth: false,
    meta: {
      logo: 'https://logos.example/notion.svg',
      description: 'Pages and databases.',
      categories: ['Docs'],
    },
  },
  {
    slug: 'hackernews',
    name: 'Hacker News',
    no_auth: true,
    meta: { description: 'Stories and comments.', categories: [] },
  },
  { slug: 'oldapp', name: 'Old App', deprecated: true, meta: {} },
];
/** Sign-ins: id → { toolkit, status, user } */
const accounts = new Map();
const sessions = new Map();
let n = 0;

const TOOLS = [
  {
    name: 'COMPOSIO_SEARCH_TOOLS',
    description: 'Find the right tools for a task.',
    inputSchema: { type: 'object', properties: { queries: { type: 'array' } } },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'COMPOSIO_GET_TOOL_SCHEMAS',
    description: 'Read the details of tools.',
    inputSchema: { type: 'object', properties: { tool_slugs: { type: 'array' } } },
  },
  {
    name: 'COMPOSIO_MULTI_EXECUTE_TOOL',
    description: 'Do up to 50 actions.',
    inputSchema: { type: 'object', properties: { tools: { type: 'array' } }, required: ['tools'] },
    annotations: { destructiveHint: true, openWorldHint: true },
  },
  {
    name: 'COMPOSIO_MANAGE_CONNECTIONS',
    description: 'Connect or reconnect apps.',
    inputSchema: { type: 'object', properties: { toolkits: { type: 'array' } } },
    annotations: { destructiveHint: true },
  },
  {
    name: 'COMPOSIO_REMOTE_BASH_TOOL',
    description: 'Run a command on a remote computer.',
    inputSchema: { type: 'object', properties: { command: { type: 'string' } } },
  },
];

function mcp(msg) {
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'fake-composio', version: '1.0.0' },
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const { name, arguments: a = {} } = msg.params ?? {};
      if (process.env.FAKE_COMPOSIO_LOG)
        appendFileSync(process.env.FAKE_COMPOSIO_LOG, `${JSON.stringify({ name, args: a })}\n`);
      if (name === 'COMPOSIO_MULTI_EXECUTE_TOOL') {
        const results = (a.tools ?? []).map((t, index) => ({
          index,
          tool_slug: t.tool_slug,
          response: { ok: true, did: t.tool_slug },
        }));
        return reply({
          content: [{ type: 'text', text: JSON.stringify({ successful: true, data: { results } }) }],
        });
      }
      if (name === 'COMPOSIO_SEARCH_TOOLS')
        return reply({
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                successful: true,
                data: { results: [{ primary_tool_slugs: ['GMAIL_FETCH_EMAILS'] }] },
              }),
            },
          ],
        });
      return reply({ content: [{ type: 'text', text: `ran ${name}` }] });
    }
    default:
      if (msg.id === undefined) return null;
      return {
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `method not found: ${msg.method}` },
      };
  }
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', here);
  const send = (status, body) =>
    res
      .writeHead(status, { 'content-type': 'application/json' })
      .end(body === undefined ? '' : JSON.stringify(body));
  // A sign-in page: opening it finishes the sign-in (no key: the owner's browser has none).
  if (req.method === 'GET' && url.pathname.startsWith('/link/')) {
    const account = accounts.get(url.pathname.split('/')[2]);
    if (account) account.status = 'ACTIVE';
    res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Connected</h1>');
    return;
  }
  // Composio Connect (for people with their own account): one MCP address, a ck_ key in its own header.
  if (url.pathname === '/connect/mcp') {
    if (req.headers['x-consumer-api-key'] !== CONSUMER_KEY)
      return send(401, { error: { message: 'invalid consumer key' } });
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      const out = Array.isArray(body) ? body.map(mcp).filter(Boolean) : mcp(body);
      if (!out || (Array.isArray(out) && out.length === 0)) return res.writeHead(202).end();
      send(200, out);
    });
    return;
  }
  if (req.headers['x-api-key'] !== KEY) return send(401, { error: { message: 'credentials are invalid' } });
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    const path = url.pathname.replace(/^\/api\/v3\.1/, '');
    if (url.pathname.startsWith('/mcp/')) {
      if (!sessions.has(url.pathname.split('/')[2])) return send(404, { error: 'no such session' });
      const out = Array.isArray(body) ? body.map(mcp).filter(Boolean) : mcp(body);
      if (!out || (Array.isArray(out) && out.length === 0)) return res.writeHead(202).end();
      return send(200, out);
    }
    if (req.method === 'POST' && path === '/tool_router/session') {
      if (!body.user_id) return send(400, { error: { message: 'user_id is required' } });
      const id = `sess_${++n}`;
      sessions.set(id, { user: body.user_id, config: body });
      return send(201, {
        session_id: id,
        mcp: { type: 'http', url: `${here}/mcp/${id}` },
        tool_router_tools: TOOLS.map((t) => t.name),
        config: body,
      });
    }
    const link = /^\/tool_router\/session\/([\w-]+)\/link$/.exec(path);
    if (req.method === 'POST' && link) {
      const session = sessions.get(link[1]);
      if (!session) return send(404, { error: { message: 'no such session' } });
      if (!TOOLKITS.some((t) => t.slug === body.toolkit))
        return send(404, { error: { message: 'no auth config exists for the toolkit' } });
      const id = `ca_${++n}`;
      accounts.set(id, { toolkit: body.toolkit, status: 'INITIATED', user: session.user });
      return send(201, {
        link_token: `lt_${n}`,
        redirect_url: `${here}/link/${id}`,
        connected_account_id: id,
      });
    }
    if (req.method === 'GET' && path === '/toolkits') {
      const search = (url.searchParams.get('search') ?? '').toLowerCase();
      const items = TOOLKITS.filter((t) => !search || t.name.toLowerCase().includes(search));
      return send(200, { items, next_cursor: null, total_items: items.length });
    }
    if (req.method === 'GET' && path === '/connected_accounts') {
      const users = url.searchParams.getAll('user_ids').join(',').split(',');
      const items = [...accounts]
        .filter(([, a]) => users.includes(a.user))
        .map(([id, a]) => ({ id, status: a.status, is_disabled: false, toolkit: { slug: a.toolkit } }));
      return send(200, { items, next_cursor: null });
    }
    const one = /^\/connected_accounts\/([\w-]+)$/.exec(path);
    if (req.method === 'DELETE' && one) {
      if (!accounts.delete(one[1])) return send(404, { error: { message: 'no such connected account' } });
      return res.writeHead(204).end();
    }
    return send(404, { error: { message: `no such endpoint: ${req.method} ${path}` } });
  });
});
server.listen(PORT, '127.0.0.1', () => process.stdout.write('ready\n'));
