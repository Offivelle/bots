// First, before anything else is loaded: on Windows, programs start hidden and stop with their family.
import '@offivelle/runtime/quiet-windows';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { BUILDER_AGENT_ID } from '@offivelle/protocol';
import {
  claimWorld,
  DAEMON_EXIT,
  DAEMON_HOST,
  DAEMON_PORT,
  lanEnabled,
  loadOrCreateTokens,
  packaged,
  paths,
  resourcesRoot,
  WEB_PORT,
  webUrl,
} from '@offivelle/runtime';
import { applyPendingRestore, scheduleBackups } from './backup.ts';
import { Checkpoints } from './checkpoints.ts';
import { seedCompany } from './company.ts';
import { recordCrash } from './crashes.ts';
import { Devices } from './devices.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { Phone } from './phone.ts';
import { Push } from './push.ts';
import { AgentRunner } from './runner.ts';
import { buildServer } from './server.ts';
import { Steps } from './steps.ts';
import { gitReady, Vault } from './vault.ts';
import { listenWeb, serveWeb } from './web.ts';

// One promise that fails with nobody listening must not stop every working agent: note it, carry on.
process.on('unhandledRejection', (reason) => {
  const what = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
  console.error(`[daemon] a promise failed with nobody listening: ${what}`);
});

/** Say why in one plain line and stop with a code the desktop app understands (not a crash). */
function stopBecause(code: number, why: string): never {
  console.error(`[daemon] ${why}`);
  process.exit(code);
}

const tokens = loadOrCreateTokens();
// One daemon per company: its data file has one writer. Another copy of the app (or a daemon
// started from the source) already running here means this one must not start.
const instance = randomUUID();
const claim = await claimWorld(join(paths().runtime, 'daemon.json'), {
  pid: process.pid,
  port: DAEMON_PORT,
  id: instance,
});
if (!claim.ok) {
  stopBecause(
    DAEMON_EXIT.alreadyRunning,
    `another copy of Offivelle Bots is already running this company (process ${claim.other.pid}, port ${claim.other.port})`,
  );
}
process.on('exit', () => claim.release());
// The owner chose to go back to a backup (Settings → Your data): swap the file before opening it.
try {
  const restored = applyPendingRestore();
  if (restored)
    console.log(`[daemon] went back to the backup ${restored}; the state before is kept as a backup too`);
} catch (err) {
  console.error(`[daemon] could not go back to the backup: ${(err as Error).message}`);
}
let log: EventLog;
try {
  log = new EventLog(paths().db);
} catch (err) {
  stopBecause(
    DAEMON_EXIT.worldUnreadable,
    `the company's data file can't be opened (${paths().db}): ${(err as Error).message}`,
  );
}
const hub = new Hub();

// The Builder (the Claude Code session building Offivelle Bots) is the first resident of a world run
// from the source. The desktop app is for running a company, not building Offivelle Bots: no Builder.
if (!packaged() && !log.state.agents[BUILDER_AGENT_ID]) {
  log.append({
    source: 'daemon',
    kind: 'agent.registered',
    agentId: BUILDER_AGENT_ID,
    data: {
      name: 'Builder',
      role: 'Builds Offivelle Bots itself',
      kind: 'external',
      provider: 'claude',
      departmentId: 'engineering',
      homeRoomId: 'engineering',
      deskSlotId: 'eng-1',
    },
  });
} else if (log.state.agents[BUILDER_AGENT_ID]?.role === 'Builds MY-WORLD itself') {
  // The app was renamed: the Builder registered before says the new name.
  log.append({
    source: 'daemon',
    kind: 'agent.updated',
    agentId: BUILDER_AGENT_ID,
    data: { role: 'Builds Offivelle Bots itself' },
  });
}

seedCompany(log, hub);

const runner = new AgentRunner(log, hub, [tokens.admin, tokens.ingest]);
// Agents reach the company tools here, each run with its own short-lived token.
runner.mcpUrl = `http://${DAEMON_HOST}:${DAEMON_PORT}/mcp`;
// Undo: an agent's folders as they were before each job (apps/daemon/src/checkpoints.ts).
runner.checkpoints = new Checkpoints();
// What each step was given and what came back, for the Screen. Without it the app still works.
try {
  runner.steps = new Steps(join(paths().home, 'steps.db'));
} catch (err) {
  console.warn(`[daemon] step details are off: ${(err as Error).message}`);
}
// The Offivelle Bots Obsidian vault (never one of the owner's own vaults).
let vault: Vault | undefined;
try {
  // Its own git history only where git won't pop up Apple's "install developer tools" dialog.
  vault = new Vault(undefined, { git: gitReady() });
} catch (err) {
  console.warn(`[daemon] vault disabled: ${(err as Error).message}`);
}
// The owner's phone: notifications (Web Push) and how it reaches this Mac (Wi-Fi, Tailscale).
// A phone signs in with a one-time code from Settings → Phone and gets its own key (devices.ts).
const push = new Push();
const devices = new Devices();
const phone = new Phone(
  () => `?pair=${devices.pairingCode()}`,
  () => push.devices,
);
const app = await buildServer(log, hub, tokens, runner, {
  instance,
  // Going back to a backup needs a fresh start; whoever started us (the app) starts us again.
  restart: () => void shutdown('restart', DAEMON_EXIT.restart),
  ...(vault ? { vault } : {}),
  phone,
  push,
  devices,
});
// `pnpm start`: the daemon also serves the built world on the web port (one process).
const serving = process.env.OFFIVELLE_SERVE_WEB === '1';
if (serving) serveWeb(app, join(resourcesRoot(), 'apps/web/dist'));
/** A port another program already uses is not a crash: stop with a clear line and a code. */
const busy = (port: number) => (err: unknown) => {
  if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
  return stopBecause(DAEMON_EXIT.portBusy, `port ${port} is already used by another program`);
};
await app.listen({ host: DAEMON_HOST, port: DAEMON_PORT }).catch(busy(DAEMON_PORT));
if (serving) {
  await listenWeb(app, WEB_PORT, lanEnabled() ? '0.0.0.0' : DAEMON_HOST).catch(busy(WEB_PORT));
  // "localhost" may mean the IPv6 side of this computer. Listening there too makes sure the
  // owner's window reaches this app, even when another program listens on every address with
  // the same port number (a Mac allows that). A computer without IPv6 has no such side.
  await listenWeb(app, WEB_PORT, '::1').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') return busy(WEB_PORT)(err);
    return undefined;
  });
  // Settings → Phone → Wi-Fi opens (and closes) the same page on this Mac's home-network addresses.
  if (!lanEnabled()) phone.attach((host) => listenWeb(app, WEB_PORT, host));
}
await phone.start();
scheduleBackups(log);
const recovered = [...runner.recover(), ...runner.settleWatched()];
if (recovered.length) console.log(`[daemon] closed interrupted turns: ${recovered.join(', ')}`);
// A watched session that goes silent mid-step later on is noticed too.
setInterval(() => runner.settleWatched(), 10 * 60_000).unref();

console.log(`[daemon] listening on http://${DAEMON_HOST}:${DAEMON_PORT} · seq ${log.seq} · db ${paths().db}`);
// The link carries the admin token. From source it is how the owner opens the world; the desktop
// app signs its own window in and copies this output into a log people send for help.
if (!packaged()) console.log(`[daemon] open the world: ${webUrl(tokens.admin)}`);

let closing = false;
async function shutdown(signal: string, code = 0) {
  if (closing) return;
  closing = true;
  console.log(`[daemon] ${signal} — closing`);
  try {
    runner.shutdown();
    await phone.close();
    hub.close();
    await app.close();
    log.close();
    runner.steps?.close();
  } catch (err) {
    console.error(`[daemon] while closing: ${(err as Error).message}`);
    code = code || 1;
  }
  process.exit(code);
}
// An error nobody caught leaves things in an unknown state: close properly (turns in progress are
// recorded as interrupted) and exit with an error, so the desktop app starts a fresh daemon.
process.on('uncaughtException', (err) => {
  console.error(`[daemon] stopped by an error: ${err.stack ?? err.message}`);
  // Kept for the owner's "send crash reports?" answer (sent only after a yes).
  recordCrash('daemon', err);
  void shutdown('error', 1);
  setTimeout(() => process.exit(1), 5000).unref();
});
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
// The desktop app runs the daemon as its child and asks it to stop this way (no signals on Windows).
const parentPort = (
  process as { parentPort?: { on(event: 'message', cb: (m: { data: unknown }) => void): void } }
).parentPort;
parentPort?.on('message', (m) => {
  if ((m.data as { t?: string } | undefined)?.t === 'shutdown') void shutdown('app quit');
});
