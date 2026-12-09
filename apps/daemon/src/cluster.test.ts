import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clusterCodexArgs, clusterInfo, localTrouble, pickClusterModel } from './cluster.ts';
import { codexArgs } from './runner.ts';
import { Setup, type SetupJob } from './setup.ts';

/**
 * Offivelle Cluster, the makers' local-AI app: found by itself, installed with one click, a model
 * added from Hugging Face, and a bot that thinks with it through Codex. A stand-in answers like
 * Cluster does (GET /v1/models, POST /api/install, GET /api/jobs).
 */

const saved = { ...process.env };
let dir: string;
const servers: Server[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mw-cluster-'));
  process.env.OFFIVELLE_HOME = join(dir, 'home');
  // A stand-in Cluster on any computer (it runs only on a Mac with an Apple chip).
  process.env.OFFIVELLE_CLUSTER_ANY = '1';
  process.env.OFFIVELLE_CLUSTER_URL = 'http://127.0.0.1:9';
});

afterEach(async () => {
  process.env = { ...saved };
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
  rmSync(dir, { recursive: true, force: true });
});

async function serve(handle: (req: IncomingMessage, res: ServerResponse, body: string) => void) {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => {
      body += d.toString();
    });
    req.on('end', () => handle(req, res, body));
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/**
 * A stand-in Cluster with these models on two Macs: this one (24 GB, 10 free) and a Studio
 * (32 GB, 29 free). POST /api/install adds the model after a few job reports, on the Mac it names.
 */
async function fakeCluster(
  models: Array<{ id: string; owned_by?: string }>,
  /** `slowMs`: its lists take this long, as when it waits for a linked Mac that is switched off. */
  opts: { fail?: string; slowMs?: number } = {},
) {
  const installs: Array<{ link: string; node?: string }> = [];
  let polls = 0;
  const STUDIO = 'http://studio.local:7420';
  const job = () => {
    polls++;
    const last = installs.at(-1);
    const done = polls >= 3;
    if (done && last && !opts.fail && !models.some((m) => m.id === last.link))
      models.push({ id: last.link, owned_by: last.node ? 'Studio' : 'This Mac' });
    return {
      id: 'job1',
      status: done ? (opts.fail ? 'failed' : 'done') : 'running',
      bytes_done: polls * 100,
      bytes_total: 300,
      error: done && opts.fail ? opts.fail : null,
    };
  };
  const answer = (req: IncomingMessage, res: ServerResponse, body: string) => {
    res.setHeader('content-type', 'application/json');
    const onStudio = !!installs.at(-1)?.node;
    if (req.url === '/v1/models') {
      res.end(JSON.stringify({ object: 'list', data: models.map((m) => ({ ...m, object: 'model' })) }));
    } else if (req.url === '/api/install' && req.method === 'POST') {
      const asked = JSON.parse(body) as { link: string; node?: string };
      if (models.some((m) => m.id === asked.link)) {
        res.statusCode = 409;
        res.end(JSON.stringify({ error: `${asked.link} is already on this Mac` }));
        return;
      }
      installs.push(asked);
      res.end(JSON.stringify({ job: { id: 'job1', kind: 'install', name: asked.link, status: 'running' } }));
    } else if (req.url === '/api/jobs') {
      res.end(JSON.stringify({ jobs: installs.length && !onStudio ? [job()] : [] }));
    } else if (req.url === '/api/cluster') {
      const mac = (name: string, gb: number, free: number) => ({
        name,
        hardware: { memory_bytes: gb * 2 ** 30 },
        health: { memory_free_percent: free },
      });
      res.end(
        JSON.stringify({
          nodes: [
            { url: null, self: true, reachable: true, node: mac('This Mac', 24, 42), jobs: [] },
            {
              url: STUDIO,
              self: false,
              reachable: true,
              node: mac('Studio', 32, 91),
              jobs: installs.length && onStudio ? [job()] : [],
            },
            { url: 'http://gone.local:7420', reachable: false, node: mac('Gone', 64, 99), jobs: [] },
          ],
        }),
      );
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  };
  // How many of its slow lists were being waited for at the same moment, at most.
  let waiting = 0;
  let atOnce = 0;
  const url = await serve((req, res, body) => {
    if (opts.slowMs && (req.url === '/v1/models' || req.url === '/api/cluster')) {
      atOnce = Math.max(atOnce, ++waiting);
      setTimeout(() => {
        waiting--;
        answer(req, res, body);
      }, opts.slowMs);
    } else answer(req, res, body);
  });
  process.env.OFFIVELLE_CLUSTER_URL = url;
  return { url, installs, STUDIO, atOnce: () => atOnce };
}

async function finished(setup: Setup, job: SetupJob): Promise<SetupJob> {
  for (let i = 0; i < 400; i++) {
    const now = setup.get(job.id);
    if (now && now.status !== 'running') return now;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('job never finished');
}

describe('finding Offivelle Cluster', () => {
  it('sees it running, with the models on each Mac (not the ones that only index files)', async () => {
    await fakeCluster([
      { id: 'mlx-community/Qwen3-8B-4bit', owned_by: 'Studio' },
      { id: 'mlx-community/Qwen3-Embedding-0.6B-4bit', owned_by: 'Studio' },
      { id: 'mlx-community/gpt-oss-20b-MXFP4-Q8', owned_by: 'Mac mini' },
    ]);
    const info = await clusterInfo(true);
    expect(info).toMatchObject({
      supported: true,
      installed: true,
      running: true,
      best: 'mlx-community/Qwen3-8B-4bit',
    });
    expect(info.models).toEqual([
      { id: 'mlx-community/Qwen3-8B-4bit', mac: 'Studio' },
      { id: 'mlx-community/gpt-oss-20b-MXFP4-Q8', mac: 'Mac mini' },
    ]);
  });

  it('is not fooled by another program on its port', async () => {
    process.env.OFFIVELLE_CLUSTER_URL = await serve((_req, res) => res.end('{"models":[]}'));
    const info = await clusterInfo(true);
    expect(info.running).toBe(false);
    expect(info.models).toEqual([]);
  });

  it('nothing answering: not running', async () => {
    expect((await clusterInfo(true)).running).toBe(false);
  });

  // Measured on 9 December 2026: while a linked Mac is switched off, Cluster takes 5 seconds for
  // its model list and for its list of Macs (it waits for that Mac). It is running all the same;
  // the first release gave it 1.5 seconds and then told the owner it was not running.
  it('slow to answer because a linked Mac is off: still running, with its models and Macs', async () => {
    const cluster = await fakeCluster([{ id: 'mlx-community/Qwen3-8B-4bit', owned_by: 'This Mac' }], {
      slowMs: 1800,
    });
    const info = await clusterInfo(true);
    expect(info.running).toBe(true);
    expect(info.models).toEqual([{ id: 'mlx-community/Qwen3-8B-4bit', mac: 'This Mac' }]);
    expect(info.macs?.map((m) => m.name)).toEqual(['Studio', 'This Mac']);
    // Both lists were asked for together: one after the other would double what the owner waits.
    expect(cluster.atOnce()).toBe(2);
  });

  it("keeps a bot's own model when Cluster still has it, else picks one made for tools", () => {
    const info = {
      supported: true,
      installed: true,
      running: true,
      models: [{ id: 'converted/Qwen3-0.6B-4bit' }, { id: 'mlx-community/Qwen3-8B-4bit' }, { id: 'x/other' }],
    };
    expect(pickClusterModel(info, 'x/other')).toBe('x/other');
    expect(pickClusterModel(info, 'gone/model')).toBe('mlx-community/Qwen3-8B-4bit');
    expect(pickClusterModel(info, 'default')).toBe('mlx-community/Qwen3-8B-4bit');
    expect(pickClusterModel({ ...info, models: [] })).toBeUndefined();
    // A real list from two Macs: not the 27B or 35B one, not the tiny ones.
    const real = [
      'JonathanColetti/Qwen3.8-27B-Uncensored-GGUF:Q5_K_M',
      'converted/Qwen3-0.6B-4bit',
      'lmstudio-community/Muse-Glimmer-30B-GGUF',
      'mlx-community/Llama-3.2-1B-Instruct-4bit',
      'mlx-community/Llama-3.2-3B-Instruct-4bit',
      'mlx-community/Qwen3.6-35B-A3B-4bit',
    ].map((id) => ({ id }));
    expect(pickClusterModel({ ...info, models: real })).toBe('mlx-community/Llama-3.2-3B-Instruct-4bit');
    expect(pickClusterModel({ ...info, models: [{ id: 'some/odd-model' }] })).toBe('some/odd-model');
  });
});

describe('a bot that thinks with Offivelle Cluster', () => {
  it("talks to Cluster through Codex's responses connection, with no web search", () => {
    process.env.OFFIVELLE_CLUSTER_URL = 'http://127.0.0.1:7420/';
    expect(clusterCodexArgs()).toContain(
      'model_providers.offivelle-cluster.base_url="http://127.0.0.1:7420/v1"',
    );
    expect(clusterCodexArgs()).toContain('model_providers.offivelle-cluster.wire_api="responses"');
    const args = codexArgs(
      { id: 'a1', name: 'Ada', provider: 'ollama', engine: 'cluster', model: 'default' } as never,
      { local: { model: 'mlx-community/Qwen3-8B-4bit', engine: 'cluster' } },
    );
    expect(args.join(' ')).toContain('model_provider="offivelle-cluster"');
    expect(args.join(' ')).not.toContain('model_provider="ollama"');
    expect(args.join(' ')).not.toContain('web_search');
    expect(args).toContain('mlx-community/Qwen3-8B-4bit');
  });
});

describe("the owner's Macs in Cluster", () => {
  it('lists the Macs that answer, the one with the most free memory first', async () => {
    const cluster = await fakeCluster([{ id: 'mlx-community/Qwen3-4B-4bit', owned_by: 'This Mac' }]);
    const info = await clusterInfo(true);
    expect(info.macs).toEqual([
      { name: 'Studio', url: cluster.STUDIO, memoryGb: 32, freeGb: 29 },
      { name: 'This Mac', url: null, memoryGb: 24, freeGb: 10 },
    ]);
  });

  it('between equal models, a bot uses the one on the Mac with more free memory', async () => {
    await fakeCluster([
      { id: 'mlx-community/Qwen3-4B-4bit', owned_by: 'This Mac' },
      { id: 'mlx-community/Qwen3-8B-4bit', owned_by: 'Studio' },
    ]);
    expect((await clusterInfo(true)).best).toBe('mlx-community/Qwen3-8B-4bit');
  });
});

describe('adding a model to Offivelle Cluster', () => {
  it("on another of the owner's Macs: Cluster forwards it, and its progress comes from that Mac", async () => {
    const cluster = await fakeCluster([]);
    const setup = new Setup({ clusterPollMs: 10 });
    const job = await finished(setup, setup.clusterModel('mlx-community/Qwen3-8B-4bit', cluster.STUDIO));
    expect(job.status, job.error).toBe('done');
    expect(cluster.installs).toEqual([{ link: 'mlx-community/Qwen3-8B-4bit', node: cluster.STUDIO }]);
    expect((await clusterInfo(true)).models).toEqual([{ id: 'mlx-community/Qwen3-8B-4bit', mac: 'Studio' }]);
  });

  it('asks Cluster to download it and follows its progress until it is there', async () => {
    const cluster = await fakeCluster([]);
    const setup = new Setup({ clusterPollMs: 10 });
    const job = await finished(setup, setup.clusterModel('mlx-community/Qwen3-8B-4bit'));
    expect(job.status, job.error).toBe('done');
    expect(job.progress).toBe(1);
    expect(cluster.installs).toEqual([{ link: 'mlx-community/Qwen3-8B-4bit' }]);
    expect((await clusterInfo(true)).models.map((m) => m.id)).toEqual(['mlx-community/Qwen3-8B-4bit']);
  });

  it("says why when Cluster can't", async () => {
    await fakeCluster([], { fail: 'not enough free space' });
    const setup = new Setup({ clusterPollMs: 10 });
    const job = await finished(setup, setup.clusterModel('mlx-community/Qwen3-8B-4bit'));
    expect(job.status).toBe('failed');
    expect(job.error).toContain('not enough free space');
  });

  it('a model Cluster already has is simply ready', async () => {
    await fakeCluster([{ id: 'mlx-community/Qwen3-8B-4bit' }]);
    const setup = new Setup({ clusterPollMs: 10 });
    expect((await finished(setup, setup.clusterModel('mlx-community/Qwen3-8B-4bit'))).status).toBe('done');
  });
});

// (The installer is a shell script: Macs only, where Cluster runs.)
describe.skipIf(process.platform === 'win32')('installing Offivelle Cluster with one click', () => {
  const tmp = () => join(process.env.OFFIVELLE_HOME as string, 'tmp');

  it('runs its installer and waits until Cluster answers', async () => {
    const cluster = await fakeCluster([]);
    const site = await serve((req, res) =>
      req.url === '/install.sh'
        ? res.end('#!/bin/sh\necho "Installing Offivelle Cluster"\n')
        : res.writeHead(404).end(),
    );
    process.env.OFFIVELLE_CLUSTER_URL = cluster.url;
    const setup = new Setup({ clusterInstallUrl: `${site}/install.sh` });
    const job = await finished(setup, setup.installCluster());
    expect(job.status, job.error).toBe('done');
    expect(job.lines).toContain('Installing Offivelle Cluster');
    expect(readdirSync(tmp())).toEqual([]);
  });

  it('says so plainly while the installer is not online yet', async () => {
    const site = await serve((_req, res) => res.writeHead(404).end());
    const setup = new Setup({ clusterInstallUrl: `${site}/install.sh` });
    const job = await finished(setup, setup.installCluster());
    expect(job.status).toBe('failed');
    expect(job.error).toBe('Offivelle Cluster can’t be downloaded yet — it is not online.');
  });

  it('never runs a page that is not the installer', async () => {
    const site = await serve((_req, res) => res.end('<html>Sign in to the Wi-Fi</html>'));
    const setup = new Setup({ clusterInstallUrl: `${site}/install.sh` });
    const job = await finished(setup, setup.installCluster());
    expect(job.status).toBe('failed');
    expect(job.error).toContain('not Offivelle Cluster’s installer');
    expect(readdirSync(tmp())).toEqual([]);
  });

  // What Cluster's installer prints, word for word, on a Mac without Apple's Command Line Tools
  // (most Macs that were never used for programming): it opens Apple's own window and stops.
  it('a Mac without Apple’s developer tools: says to click Install there, then Try again', async () => {
    const site = await serve((_req, res) =>
      res.end(
        [
          '#!/bin/sh',
          "printf '\\nOffivelle Cluster could not be installed: %s\\n' \"this Mac first needs Apple's developer tools (free, about 1 GB). A macOS window has opened:",
          'click Install, wait for it to finish (a few minutes), then paste the same line again."',
          'exit 1',
          '',
        ].join('\n'),
      ),
    );
    const setup = new Setup({ clusterInstallUrl: `${site}/install.sh` });
    const job = await finished(setup, setup.installCluster());
    expect(job.status).toBe('failed');
    expect(job.error).toBe(
      'Apple’s installer for its Command Line Tools opened. Click Install in that window, wait until it finishes, then press Try again.',
    );
  });
});

/** What the owner reads when a local model can't do the turn (both seen for real on 2026-11-30). */
describe('a local model in trouble, in plain words', () => {
  it("Cluster's memory guard refusing the turn", () => {
    const said =
      'oMLX prefill memory guard rejected this prompt: Prefill would require ~5.21 GB peak (current 3.24 GB + KV+SDPA 1.97 GB) but the prefill limit is 4.74 GB';
    const plain = localTrouble(said, 'cluster', 'lmstudio-community/Qwen3-VL-4B-Instruct-MLX-4bit');
    expect(plain).toContain(
      'Offivelle Cluster doesn’t have enough free memory for Qwen3-VL-4B-Instruct-MLX-4bit',
    );
    expect(plain).not.toContain('prefill');
  });

  it('a model too small for tools writing its tool call out as text', () => {
    const said =
      '<|python_tag|>{"name": "write_stdin", "parameters": {"session_id": "", "chars": "The Coffee Spot"}}';
    expect(localTrouble(said, 'cluster', 'mlx-community/Llama-3.2-3B-Instruct-4bit')).toContain(
      'Llama-3.2-3B-Instruct-4bit wrote its tool call out as text',
    );
    expect(localTrouble('{"name": "shell", "arguments": {}}', 'ollama')).toContain('too small');
  });

  it('leaves ordinary answers alone', () => {
    expect(localTrouble('Done — coffee-names.md has three ideas.', 'cluster')).toBeNull();
    expect(localTrouble('{"ideas": ["Bean There"]}', 'ollama')).toBeNull();
  });
});
