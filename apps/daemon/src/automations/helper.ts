/** The helper scripts import as './offivelle.mjs' (written next to the script on every run; kept here as text so it ships inside the daemon). */
export const HELPER = `// Offivelle Bots helper for automation scripts (copied next to the script on every run).
//
//   import { tool } from './offivelle.mjs';
//   const text = await tool('stripe__list_payments', { limit: 20 });
//
// Calls a connected app's tool (or \`recall\` / \`read_note\` for company memory) through
// Offivelle Bots, as the agent who wrote the script. Reading runs at once; anything that changes
// the outside world waits for the owner and returns a "waiting" message instead.
// Input from a webhook or a dropped file: \`input()\` (text) or process.env.OFFIVELLE_INPUT_FILE.
import { readFileSync } from 'node:fs';
import { request } from 'node:http';

export async function tool(name, args = {}) {
  const url = process.env.OFFIVELLE_MCP_URL;
  const token = process.env.OFFIVELLE_RUN_TOKEN;
  if (!url || !token) throw new Error('Run this inside Offivelle Bots (test_automation or the automation itself)');
  const payload = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  const headers = { 'content-type': 'application/json', authorization: \`Bearer \${token}\` };
  // On a Linux server a script without internet reaches Offivelle Bots through a socket file instead.
  const socket = process.env.OFFIVELLE_MCP_SOCKET;
  const { ok, status, body } = socket ? await viaSocket(socket, url, headers, payload) : await viaFetch(url, headers, payload);
  if (!ok || body.error) throw new Error(body.error?.message ?? body.error ?? \`Offivelle Bots said \${status}\`);
  const text = (body.result?.content ?? []).map((c) => c.text ?? '').join('\\n');
  if (body.result?.isError) throw new Error(text);
  return text;
}

async function viaFetch(url, headers, payload) {
  const res = await fetch(url, { method: 'POST', headers, body: payload });
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
}

function viaSocket(socketPath, url, headers, payload) {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path: target.pathname + target.search,
        method: 'POST',
        headers: { ...headers, host: target.host, 'content-length': Buffer.byteLength(payload) },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => {
          let body = {};
          try {
            body = JSON.parse(text);
          } catch {}
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, body });
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

export function input() {
  const file = process.env.OFFIVELLE_INPUT_FILE;
  return file ? readFileSync(file, 'utf8') : '';
}
`;
