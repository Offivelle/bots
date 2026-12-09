import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TAR } from './library/npm-lock.ts';
import {
  CODEX_RELEASE,
  codexTriple,
  ownCodex,
  parseDeviceAuth,
  plain,
  Setup,
  type SetupJob,
} from './setup.ts';

const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const saved = { ...process.env };
let dir: string;
let server: Server | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mw-setup-'));
  process.env.OFFIVELLE_HOME = join(dir, 'home');
});

afterEach(async () => {
  process.env = { ...saved };
  server?.closeAllConnections(); // one test leaves a download hanging on purpose
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function finished(setup: Setup, job: SetupJob): Promise<SetupJob> {
  for (let i = 0; i < 400; i++) {
    const now = setup.get(job.id);
    if (now && now.status !== 'running') return now;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('job never finished');
}

/** A local web server answering `path` with `body` (and anything else with 404). */
async function serve(
  routes: Record<string, (res: import('node:http').ServerResponse) => void>,
): Promise<string> {
  server = createServer((req, res) => {
    const route = routes[req.url ?? ''];
    if (route) route(res);
    else res.writeHead(404).end();
  });
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('setup helpers', () => {
  it("reads Codex's device sign-in link and code", () => {
    const out =
      'Follow these steps\n1. Open this link\n   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m\n' +
      '2. Enter this one-time code \u001b[90m(expires in 15 minutes)\u001b[0m\n   \u001b[94mQ7RT-9XK2P\u001b[0m\n';
    expect(parseDeviceAuth(out)).toEqual({ url: 'https://auth.openai.com/codex/device', code: 'Q7RT-9XK2P' });
    expect(plain('\u001b[94mhi\u001b[0m\r')).toBe('hi');
  });

  it('knows which Codex package fits each computer', () => {
    expect(codexTriple('darwin', 'arm64')).toBe('aarch64-apple-darwin');
    expect(codexTriple('darwin', 'x64')).toBe('x86_64-apple-darwin');
    expect(codexTriple('win32', 'x64')).toBe('x86_64-pc-windows-msvc');
    expect(codexTriple('linux', 'arm64')).toBe('aarch64-unknown-linux-musl');
    expect(codexTriple('aix', 'ppc64')).toBeUndefined();
    for (const triple of ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc'])
      expect(CODEX_RELEASE.sha256[triple]).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('installing Claude Code', () => {
  it('runs the installer and reports success', async () => {
    const setup = new Setup({
      claudeInstaller: [
        process.execPath,
        '-e',
        "console.log('Setting up Claude Code...'); console.log('Done')",
      ],
    });
    const job = await finished(setup, setup.installClaude());
    expect(job.status).toBe('done');
    expect(job.lines).toContain('Setting up Claude Code...');
  });

  it("reports the installer's last line when it fails", async () => {
    const setup = new Setup({
      claudeInstaller: [
        process.execPath,
        '-e',
        "console.error('curl: could not resolve host'); process.exit(6)",
      ],
    });
    const job = await finished(setup, setup.installClaude());
    expect(job.status).toBe('failed');
    expect(job.error).toContain('could not resolve host');
  });

  it('runs one install at a time', () => {
    const setup = new Setup({ claudeInstaller: [process.execPath, '-e', 'setTimeout(() => {}, 300)'] });
    expect(setup.installClaude().id).toBe(setup.installClaude().id);
  });
});

// (The stand-in installer is a shell script; Windows gets Anthropic's PowerShell one.)
describe.skipIf(process.platform === 'win32')('installing Claude Code from Anthropic’s own installer', () => {
  const tmp = () => join(process.env.OFFIVELLE_HOME as string, 'tmp');

  it('saves the installer first, runs it only when all of it arrived, and keeps no copy', async () => {
    const marker = join(dir, 'installed.txt');
    const script = `#!/bin/bash\n# ${'x'.repeat(200)}\necho "Setting up Claude Code..."\necho done > '${marker}'\n`;
    const base = await serve({ '/install.sh': (res) => res.end(script) });
    const setup = new Setup({ claudeInstallUrl: `${base}/install.sh` });
    const job = await finished(setup, setup.installClaude());
    expect(job.status, job.error).toBe('done');
    expect(job.lines).toContain('Setting up Claude Code...');
    expect(readFileSync(marker, 'utf8')).toBe('done\n');
    expect(readdirSync(tmp())).toEqual([]);
  });

  it('never runs a page that is not the installer (a Wi-Fi sign-in page, an error page)', async () => {
    const base = await serve({
      '/install.sh': (res) =>
        res.end(`<html><body>${'Please sign in to this network. '.repeat(20)}</body></html>`),
    });
    const setup = new Setup({ claudeInstallUrl: `${base}/install.sh` });
    const job = await finished(setup, setup.installClaude());
    expect(job.status).toBe('failed');
    expect(job.error).toContain("not Anthropic's installer");
    expect(readdirSync(tmp())).toEqual([]);
  });

  it('gives up on a download that stops moving, and says so', async () => {
    process.env.OFFIVELLE_DOWNLOAD_STALL_MS = '300';
    try {
      const base = await serve({
        // The first part arrives, then nothing more (a connection that dropped without closing).
        '/install.sh': (res) => {
          res.writeHead(200, { 'content-length': '5000' });
          res.write('#!/bin/bash\n');
        },
      });
      const setup = new Setup({ claudeInstallUrl: `${base}/install.sh` });
      const job = await finished(setup, setup.installClaude());
      expect(job.status).toBe('failed');
      expect(job.error).toMatch(/The download did not finish: it stopped moving for \d+ seconds/);
      expect(readdirSync(tmp())).toEqual([]);
    } finally {
      delete process.env.OFFIVELLE_DOWNLOAD_STALL_MS;
    }
  });
});

// (The stand-in Codex is a shell script and the old copy is a link: a Mac and Linux check.)
describe.skipIf(process.platform === 'win32')('installing Codex on demand', () => {
  /** A Codex package (tar.gz with bin/codex) like OpenAI's, and its SHA-256. */
  function fakePackage(): { file: string; sha: string } {
    const src = join(dir, 'pkg');
    mkdirSync(join(src, 'bin'), { recursive: true });
    writeFileSync(join(src, 'bin', 'codex'), '#!/bin/sh\necho codex-cli 0.160.1\n');
    chmodSync(join(src, 'bin', 'codex'), 0o755);
    const file = join(dir, 'pkg.tar.gz');
    execFileSync(TAR, ['-czf', file, '-C', src, 'bin']);
    return { file, sha: createHash('sha256').update(readFileSync(file)).digest('hex') };
  }

  const triple = codexTriple() as string;

  it('downloads, checks the checksum, unpacks and links ~/.offivelle/bin/codex', async () => {
    const pkg = fakePackage();
    const base = await serve({
      [`/codex-package-${triple}.tar.gz`]: (res) => res.end(readFileSync(pkg.file)),
    });
    const setup = new Setup({ codexBaseUrl: base, codexSha256: { [triple]: pkg.sha } });
    const job = await finished(setup, setup.installCodex());
    expect(job.status).toBe('done');
    const link = join(process.env.OFFIVELLE_HOME as string, 'bin', 'codex');
    expect(readlinkSync(link)).toContain(join('codex', CODEX_RELEASE.version, 'bin', 'codex'));
    expect(execFileSync(link).toString()).toContain('codex-cli');
  });

  it('knows when its own Codex is older than the one this version brings, and replaces it on request', async () => {
    const home = process.env.OFFIVELLE_HOME as string;
    expect(ownCodex()).toBeUndefined(); // nothing installed by the app: the owner's own Codex is never touched
    // An older copy this app installed before.
    mkdirSync(join(home, 'codex', '0.150.0', 'bin'), { recursive: true });
    mkdirSync(join(home, 'bin'), { recursive: true });
    writeFileSync(join(home, 'codex', '0.150.0', 'bin', 'codex'), '#!/bin/sh\necho codex-cli 0.150.0\n');
    symlinkSync(join(home, 'codex', '0.150.0', 'bin', 'codex'), join(home, 'bin', 'codex'));
    expect(ownCodex()).toEqual({ version: '0.150.0', update: CODEX_RELEASE.version });

    const pkg = fakePackage();
    const base = await serve({
      [`/codex-package-${triple}.tar.gz`]: (res) => res.end(readFileSync(pkg.file)),
    });
    const setup = new Setup({ codexBaseUrl: base, codexSha256: { [triple]: pkg.sha } });
    expect((await finished(setup, setup.installCodex())).status).toBe('done');
    expect(ownCodex()).toEqual({ version: CODEX_RELEASE.version });
    expect(existsSync(join(home, 'codex', '0.150.0'))).toBe(false);
  });

  it('throws away a download that does not match its checksum', async () => {
    const pkg = fakePackage();
    const base = await serve({
      [`/codex-package-${triple}.tar.gz`]: (res) => res.end(readFileSync(pkg.file)),
    });
    const setup = new Setup({ codexBaseUrl: base, codexSha256: { [triple]: '0'.repeat(64) } });
    const job = await finished(setup, setup.installCodex());
    expect(job.status).toBe('failed');
    expect(job.error).toContain('checksum');
    expect(existsSync(join(process.env.OFFIVELLE_HOME as string, 'bin', 'codex'))).toBe(false);
  });
});

describe('signing in to ChatGPT through Codex', () => {
  it("shows Codex's link and code, then reports the sign-in", async () => {
    const setup = new Setup({ codexCommand: [process.execPath, FAKE_CODEX] });
    const job = await finished(setup, setup.loginCodex());
    expect(job.status).toBe('done');
    expect(job.result).toMatchObject({ url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' });
  });

  it('reports a sign-in that did not finish', async () => {
    const setup = new Setup({ codexCommand: [process.execPath, FAKE_CODEX, '--auth=none'] });
    const job = await finished(setup, setup.loginCodex());
    expect(job.status).toBe('failed');
  });
});

describe('downloading a local model', () => {
  it("follows Ollama's progress to the end", async () => {
    const base = await serve({
      '/api/pull': (res) => {
        res.write('{"status":"pulling manifest"}\n');
        res.write('{"status":"pulling abc","total":1000,"completed":500}\n');
        res.end('{"status":"success"}\n');
      },
    });
    const setup = new Setup({ ollamaUrl: base });
    const job = await finished(setup, setup.pullModel('qwen3:4b'));
    expect(job.status).toBe('done');
    expect(job.lines).toContain('success');
  });

  it("reports Ollama's error", async () => {
    const base = await serve({ '/api/pull': (res) => res.end('{"error":"model not found"}\n') });
    const setup = new Setup({ ollamaUrl: base });
    const job = await finished(setup, setup.pullModel('nope:1b'));
    expect(job.status).toBe('failed');
    expect(job.error).toContain('model not found');
  });
});
