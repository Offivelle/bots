#!/usr/bin/env -S npx tsx
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  cleanClaudeEnv,
  DAEMON_HOST,
  DAEMON_PORT,
  loadOrCreateTokens,
  paths,
  REPO_ROOT,
  webUrl,
} from '@offivelle/runtime';
import QRCode from 'qrcode';
import { LibraryManifest } from '../../../packages/protocol/src/library.ts';
import { hashFolder } from '../../daemon/src/library/fetch.ts';
import {
  checkSignature,
  makePublisherKey,
  publisherKeyFile,
  signManifest,
  trustKey,
} from '../../daemon/src/library/signing.ts';
import { exportWorld, importWorld } from '../../daemon/src/transfer.ts';
import { builderHooksInstalled, installBuilderHooks, removeBuilderHooks } from './builder-hooks.ts';

/** Ask for a password without showing it (or take OFFIVELLE_EXPORT_PASSWORD, for scripts). */
async function askPassword(prompt: string): Promise<string> {
  if (process.env.OFFIVELLE_EXPORT_PASSWORD) return process.env.OFFIVELLE_EXPORT_PASSWORD;
  if (!process.stdin.isTTY) throw new Error('set OFFIVELLE_EXPORT_PASSWORD, or run this in a terminal');
  process.stdout.write(prompt);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolve) => {
    let pw = '';
    const onData = (d: Buffer) => {
      for (const ch of d.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          resolve(pw);
          return;
        }
        if (ch === '\u0003') process.exit(130);
        if (ch === '\u007f') pw = pw.slice(0, -1);
        else pw += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

function vaultPath(): string {
  if (process.env.OFFIVELLE_VAULT) return process.env.OFFIVELLE_VAULT;
  try {
    const known = readFileSync(join(paths().runtime, 'vault-path'), 'utf8').trim();
    if (known) return known;
  } catch {
    // not chosen yet
  }
  // From source the vault is in Documents; one made before the rename keeps its old name.
  const before = join(homedir(), 'Documents', 'MY-WORLD Vault');
  return existsSync(before) ? before : join(homedir(), 'Documents', 'Offivelle Vault');
}

const [command = 'help', ...args] = process.argv.slice(2);

async function daemonHealth(): Promise<{ ok: boolean; seq?: number; version?: string }> {
  try {
    const res = await fetch(`http://${DAEMON_HOST}:${DAEMON_PORT}/v1/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok ? ((await res.json()) as { ok: boolean; seq: number; version: string }) : { ok: false };
  } catch {
    return { ok: false };
  }
}

function version(bin: string): string | null {
  try {
    return execFileSync(bin, ['--version'], {
      encoding: 'utf8',
      timeout: 8000,
      env: cleanClaudeEnv(),
    }).trim();
  } catch {
    return null;
  }
}

function codexLogin(): string {
  // `codex login status` writes to stderr; read both.
  const r = spawnSync('codex', ['login', 'status'], {
    encoding: 'utf8',
    timeout: 8000,
    env: cleanClaudeEnv(),
  });
  return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() || 'not signed in';
}

async function admin(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
  return fetch(`http://${DAEMON_HOST}:${DAEMON_PORT}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${loadOrCreateTokens().admin}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60_000),
  });
}

const mark = (ok: boolean) => (ok ? '✔' : '✘');

switch (command) {
  case 'setup-builder': {
    if (args.includes('--remove')) {
      const removed = removeBuilderHooks(REPO_ROOT);
      console.log(removed ? 'Builder hooks removed.' : 'No Builder hooks found.');
      break;
    }
    const tokens = loadOrCreateTokens();
    const file = installBuilderHooks(REPO_ROOT, tokens.ingest);
    console.log(`Builder hooks written to ${file}`);
    console.log(
      'Claude Code picks up settings changes automatically; restart the session if the Builder stays still.',
    );
    break;
  }

  case 'remote': {
    // Start an agent (default: the CEO) as a Claude Code Remote Control session:
    // talk to it from claude.ai/code or the Claude mobile app, and watch it in the world.
    const agentId = args[0] ?? 'ceo';
    const tokens = loadOrCreateTokens();
    const health = await daemonHealth();
    if (!health.ok) {
      console.error('The Offivelle Bots daemon is not running. Start it with: pnpm dev');
      process.exit(1);
    }
    const res = await fetch(
      `http://${DAEMON_HOST}:${DAEMON_PORT}/v1/agents/${encodeURIComponent(agentId)}/remote`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${tokens.admin}` },
      },
    );
    const body = (await res.json()) as { name?: string; cwd?: string; args?: string[]; error?: string };
    if (!res.ok || !body.args || !body.cwd) {
      console.error(body.error ?? `could not prepare ${agentId} (${res.status})`);
      process.exit(1);
    }
    console.log(`Starting “${body.name}” as a Remote Control session.`);
    console.log('Open claude.ai/code or the Claude app → Remote Control, and pick it from the list.');
    console.log('The world mirrors everything. Keep this window open; press Ctrl+C twice (or /exit) to end.');
    console.log(`First time only: Claude asks whether you trust ${body.cwd}.`);
    console.log(
      'That is the agent’s own folder — press ↓ then Enter to choose “Yes, I trust this folder”.\n',
    );
    const child = spawn('claude', body.args, { cwd: body.cwd, stdio: 'inherit', env: cleanClaudeEnv(true) });
    child.on('exit', (code) => process.exit(code ?? 0));
    break;
  }

  case 'phone': {
    // Phone mode: scan the QR code with your phone (same Wi-Fi, or Tailscale) to open the world.
    const res = await fetch(`http://${DAEMON_HOST}:${DAEMON_PORT}/v1/phone`, {
      headers: { authorization: `Bearer ${loadOrCreateTokens().admin}` },
    }).catch(() => null);
    const info = res?.ok ? ((await res.json()) as { wifi?: { on: boolean; urls: string[] } }) : null;
    if (!info?.wifi?.on) {
      console.log('The world is not in phone mode. Stop it and start it with:  pnpm dev:phone');
      break;
    }
    const urls = info.wifi.urls;
    const first = urls[0];
    if (!first) {
      console.log('No home-network address found. Connect this Mac to Wi-Fi (or Tailscale) and try again.');
      break;
    }
    console.log(await QRCode.toString(first, { type: 'terminal', small: true }));
    console.log('Scan with your phone camera (same Wi-Fi as this Mac). Or open one of these:');
    for (const u of urls) console.log(`  ${u}`);
    console.log(
      '\nThis link signs one phone in, once, within 10 minutes. The phone then shows in Settings → Phone, where you can sign it out.',
    );
    break;
  }

  case 'open': {
    const url = webUrl(loadOrCreateTokens().admin);
    spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    console.log(`Opening ${webUrl()}`);
    break;
  }

  case 'url': {
    const token = loadOrCreateTokens().admin;
    console.log(webUrl(token));
    // On your own server: the private names it is reached by (OFFIVELLE_ALLOWED_HOSTS).
    for (const host of (process.env.OFFIVELLE_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean)) {
      console.log(`https://${host}/?token=${token}`);
    }
    break;
  }

  case 'library': {
    const [sub, target, name] = args;
    if (sub === 'keygen') {
      const k = makePublisherKey();
      console.log(
        `Your publisher key: ${k.publicKey}\nKept (owner-only) at ${k.file} — back it up; it never leaves this Mac otherwise.`,
      );
    } else if (sub === 'sign' && target) {
      // A folder with manifest.json: list every file with its hash, then sign.
      const file = join(target, 'manifest.json');
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      delete raw.signature;
      raw.files = hashFolder(target, (rel) => rel === 'manifest.json' || rel.endsWith('.DS_Store'));
      const manifest = LibraryManifest.parse(raw);
      const signed = signManifest(manifest, readFileSync(publisherKeyFile(), 'utf8'));
      writeFileSync(file, `${JSON.stringify(signed, null, 2)}\n`);
      console.log(
        `Signed ${signed.id} ${signed.version} (${signed.files?.length ?? 0} files) — ${checkSignature(signed).why}`,
      );
    } else if (sub === 'trust' && target) {
      trustKey(target, name ?? 'a publisher');
      console.log(`Trusting ${name ?? 'that publisher'} (${target.slice(0, 12)}…) for Library items.`);
    } else {
      console.log('offivelle library keygen | sign <folder> | trust <publicKey> [name]');
    }
    break;
  }

  case 'invite': {
    const [name, role = 'member', ...departments] = args;
    if (!name || !['viewer', 'member', 'manager', 'admin'].includes(role)) {
      console.log('Usage: offivelle invite <name> [viewer|member|manager|admin] [department ids…]');
      break;
    }
    const res = await admin('POST', '/v1/members', {
      name,
      role,
      ...(departments.length ? { departments } : {}),
    }).catch(() => null);
    if (!res?.ok) {
      console.error(
        res
          ? `Offivelle Bots said: ${((await res.json()) as { error?: string }).error}`
          : 'Offivelle Bots is not running — start it first.',
      );
      process.exitCode = 1;
      break;
    }
    const { link } = (await res.json()) as { link: string };
    console.log(`Send ${name} this link (it works once, for 7 days):\n${link}`);
    console.log('On another device, use your phone-mode or server address instead of 127.0.0.1.');
    break;
  }

  case 'export': {
    const flags = new Set(args.filter((a) => a.startsWith('--')));
    const stamp = new Date().toISOString().slice(0, 10);
    const out =
      args.find((a) => !a.startsWith('--')) ?? join(paths().home, 'exports', `offivelle-${stamp}.mwx`);
    // A consistent copy of the world: the daemon's own backup if it runs, else the file itself.
    let db = join(paths().home, 'world.db');
    if ((await daemonHealth()).ok) {
      const res = await admin('POST', '/v1/backup');
      if (!res.ok) throw new Error('the daemon could not make a backup');
      db = ((await res.json()) as { path: string }).path;
    } else if (existsSync(`${db}-wal`) && statSync(`${db}-wal`).size > 0) {
      // Stopped without a clean close: the newest events are still in the log file.
      console.error(
        'Offivelle Bots did not close cleanly. Start it once (pnpm start), then export (it can stay running).',
      );
      process.exitCode = 1;
      break;
    }
    const pw = await askPassword('Password for the export (at least 8 characters): ');
    const again = process.env.OFFIVELLE_EXPORT_PASSWORD ? pw : await askPassword('The same password again: ');
    if (pw !== again) {
      console.error('The passwords are different.');
      process.exitCode = 1;
      break;
    }
    const r = await exportWorld(out, pw, {
      db,
      home: paths().home,
      vault: vaultPath(),
      withKeys: flags.has('--with-keys'),
      withHistory: flags.has('--with-history'),
    });
    console.log(`Exported ${r.files} files → ${out} (${(r.bytes / 1e6).toFixed(1)} MB, encrypted).`);
    console.log(
      'Keep the password: without it the file cannot be opened. Your Claude/Codex sign-ins are not in it.',
    );
    if (flags.has('--with-keys')) {
      console.log(
        'It includes connector keys. If Telegram is linked, disconnect it on one of the two computers.',
      );
    }
    break;
  }

  case 'import': {
    const file = args.find((a) => !a.startsWith('--'));
    if (!file) {
      console.error('Usage: offivelle import <file.mwx> [--force]');
      process.exitCode = 1;
      break;
    }
    if ((await daemonHealth()).ok) {
      console.error('Stop Offivelle Bots first (the world is being replaced), then run this again.');
      process.exitCode = 1;
      break;
    }
    const pw = await askPassword('Password of the export: ');
    const r = await importWorld(file, pw, {
      home: paths().home,
      vault: vaultPath(),
      force: args.includes('--force'),
    });
    console.log(`Imported ${r.files} files into ${paths().home} and ${vaultPath()}.`);
    if (r.replaced) console.log(`What was there before is kept at: ${r.replaced}`);
    console.log('Start Offivelle Bots, then sign in to Claude/Codex on this computer if you have not yet.');
    break;
  }

  case 'doctor': {
    const node = process.versions.node;
    const nodeOk = Number(node.split('.')[0]) >= 24;
    const claude = version('claude');
    const codex = version('codex');
    const login = codex ? codexLogin() : '';
    const health = await daemonHealth();
    const hooks = builderHooksInstalled(REPO_ROOT);
    const blender = existsSync('/Applications/Blender.app/Contents/MacOS/Blender');
    const built = existsSync(join(REPO_ROOT, 'apps/web/public/assets/avatars/index.json'));
    const dist = existsSync(join(REPO_ROOT, 'apps/web/dist/index.html'));
    const vaultDir = vaultPath();
    const vault = ['.offivelle', '.myworld'].some((own) => existsSync(join(vaultDir, own, 'vault.json')));
    let backups = '';
    if (health.ok) {
      const res = await admin('GET', '/v1/backups').catch(() => null);
      const b = res?.ok
        ? ((await res.json()) as { backups: Array<{ name: string; at: number }> }).backups
        : [];
      backups = b[0]
        ? `${b.length} · newest ${new Date(b[0].at).toLocaleString()}`
        : 'none yet (one is made daily)';
    }
    console.log('Offivelle Bots doctor');
    console.log(`  ${mark(nodeOk)} Node ${node}${nodeOk ? '' : ' — needs 24 or newer'}`);
    console.log(`  ${mark(!!claude)} Claude CLI ${claude ?? 'not found — install Claude Code and sign in'}`);
    console.log(
      `  ${mark(!!codex && /chatgpt/i.test(login))} Codex ${codex ? `${codex} · ${login.split('\n')[0]}` : 'not installed (optional): npm i -g @openai/codex && codex login'}`,
    );
    console.log(
      `  ${mark(health.ok)} Daemon ${health.ok ? `running (v${health.version}, seq ${health.seq})` : `not reachable on ${DAEMON_HOST}:${DAEMON_PORT} — run: pnpm start`}`,
    );
    console.log(
      `  ${mark(vault)} Vault ${vault ? vaultDir : `${vaultDir} (created when the daemon starts)`}`,
    );
    console.log(
      `  ${mark(built)} People and building ${built ? 'built' : 'not built — run: pnpm assets:fetch && pnpm world:build'}`,
    );
    console.log(`  ${mark(dist)} Web app ${dist ? 'built' : 'not built (pnpm start builds it)'}`);
    console.log(
      `  ${mark(blender)} Blender ${blender ? 'found' : 'not found (only needed to rebuild the building)'}`,
    );
    console.log(
      `  ${mark(hooks)} Builder hooks ${hooks ? 'installed' : 'missing — run: pnpm setup-builder'}`,
    );
    if (backups) console.log(`  ✔ Backups ${backups}`);
    console.log(`  · data dir ${paths().home}`);
    break;
  }

  case 'backup': {
    const res = await admin('POST', '/v1/backup').catch(() => null);
    if (!res?.ok) {
      console.error('The daemon is not running — start it (pnpm start), then run this again.');
      process.exitCode = 1;
      break;
    }
    const b = (await res.json()) as { path: string; bytes: number };
    console.log(`Backed up the world → ${b.path} (${(b.bytes / 1e6).toFixed(1)} MB)`);
    break;
  }

  default:
    console.log(`offivelle [--company <name>] [--project <name or id>] <command>

  projects                  list your companies and their projects (each its own world);
                            --company / --project make any command below work on that one

  setup-builder [--remove]  connect this repo's Claude Code session to the world as "the Builder"
  remote [agent]            run an agent (default: ceo) as a Remote Control session — talk to it from the Claude app
  phone                     show a QR code to open the world on your phone (run \`pnpm dev:phone\` first)
  open                      open the world in your browser (signs you in)
  url                       print the sign-in link
  doctor                    check Node, Claude, Codex, the daemon, vault, build and backups
  backup                    back up the world now (one is also made every day)
  export [file] [--with-keys] [--with-history]
                            the whole world in one encrypted file (to move it to your server)
  import <file> [--force]   bring a world in from an export (stop Offivelle Bots first)
  invite <name> [role] [departments…]
                            invite someone (viewer, member, manager, admin) — prints their link
  library keygen|sign <dir>|trust <key> [name]
                            publish Library items: make your key, sign an item, trust a publisher`);
}
