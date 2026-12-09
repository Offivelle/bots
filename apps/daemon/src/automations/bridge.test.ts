import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HELPER } from './helper.ts';
import { socketBridge } from './sandbox.ts';

/** Linux, no internet: a script reaches Offivelle Bots through a socket file in its run folder. */

let dir: string;
let server: Server;
let port: number;
const seen: Array<{ host?: string; auth?: string; body: string }> = [];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-bridge-'));
  seen.length = 0;
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      seen.push({ host: req.headers.host, auth: req.headers.authorization, body });
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'pong' }] } }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as { port: number }).port;
});

afterEach(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')(
  'the socket bridge (automations on Linux without internet)',
  () => {
    it("carries the helper's tool calls to Offivelle Bots' address, token and all", async () => {
      const url = `http://127.0.0.1:${port}/mcp`;
      const bridge = await socketBridge(dir, url);
      expect(bridge?.path).toBe(join(dir, '.offivelle.sock'));
      writeFileSync(join(dir, 'offivelle.mjs'), HELPER);
      writeFileSync(
        join(dir, 'run.mjs'),
        "import { tool } from './offivelle.mjs';\nconsole.log(await tool('recall', { query: 'prices' }));\n",
      );
      // Run it the way the box does: a separate process, while this one answers on the socket.
      const run = await new Promise<{ stdout: string; stderr: string }>((resolve) => {
        const child = spawn(process.execPath, ['run.mjs'], {
          cwd: dir,
          env: {
            ...process.env,
            OFFIVELLE_MCP_URL: url,
            OFFIVELLE_RUN_TOKEN: 'run-token',
            OFFIVELLE_MCP_SOCKET: bridge?.path ?? '',
          },
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => {
          stdout += d;
        });
        child.stderr.on('data', (d) => {
          stderr += d;
        });
        child.on('close', () => resolve({ stdout, stderr }));
      });
      bridge?.close();
      expect(run.stderr).toBe('');
      expect(run.stdout.trim()).toBe('pong');
      expect(seen[0]?.host).toBe(`127.0.0.1:${port}`);
      expect(seen[0]?.auth).toBe('Bearer run-token');
      expect(JSON.parse(seen[0]?.body ?? '{}').params).toEqual({
        name: 'recall',
        arguments: { query: 'prices' },
      });
    });

    it('only ever leads to this machine', async () => {
      expect(await socketBridge(dir, 'https://example.com:443/mcp')).toBeUndefined();
      expect(await socketBridge(dir, 'not a url')).toBeUndefined();
    });

    it('is gone after the run', async () => {
      const bridge = await socketBridge(dir, `http://127.0.0.1:${port}/mcp`);
      bridge?.close();
      expect(spawnSync('test', ['-e', join(dir, '.offivelle.sock')]).status).not.toBe(0);
    });
  },
);
