/**
 * Offivelle Bots for Mac (Electron). Opens your world in its own window, with no Terminal and nothing to
 * install by hand:
 *   - starts the Offivelle Bots daemon (bundled, in its own process), or uses one already running;
 *   - signs the window in with the owner's cookie (no token in any URL);
 *   - stays in the menu bar when the window closes: agents keep working, idle costs nothing;
 *   - tells the owner (notifications) when someone needs their OK.
 */
// First, before anything else is loaded: on Windows, programs start hidden and stop with their family.
import '@offivelle/runtime/quiet-windows';
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  Notification,
  nativeImage,
  nativeTheme,
  powerSaveBlocker,
  safeStorage,
  session,
  shell,
  systemPreferences,
  Tray,
  type UtilityProcess,
  utilityProcess,
  type WebContents,
} from 'electron';
import { linuxOpensAtLogin, setLinuxOpenAtLogin } from './autostart.ts';
import { Awake, offerMove } from './habits.ts';
import { appendLog } from './logfile.ts';
import { choosePorts, type Ports, portFree } from './ports.ts';
import { DAEMON_EXIT, newestBackup, restoreBackup } from './restore.ts';
import { safeKey } from './safe-key.ts';
import { previewAddress, reportUrl } from './service.ts';
import { type Child, WorldDaemons } from './world-daemons.ts';
import {
  addWorld,
  adoptLegacy,
  grouped,
  loadRegistry,
  phonePort,
  type Registry,
  saveRegistry,
  type WorldEntry,
} from './worlds.ts';

const NAME = 'Offivelle Bots';
// The app was called Offivelle, and MY-WORLD before that: an install from then keeps its settings
// and sign-in (the newest of the earlier folders wins).
if (!existsSync(join(app.getPath('appData'), NAME))) {
  const before = ['Offivelle', 'MY-WORLD']
    .map((name) => join(app.getPath('appData'), name))
    .find((dir) => existsSync(dir));
  if (before) app.setPath('userData', before);
}
const offivelleHome = () => process.env.OFFIVELLE_HOME ?? join(homedir(), '.offivelle');
const logFile = () => join(app.getPath('logs'), 'daemon.log');

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let daemon: UtilityProcess | null = null;
let ports: Ports | null = null;
let quitting = false;
/** The world page has been shown at least once (a daemon that moves ports must reopen it). */
let worldOpen = false;
const crashes: number[] = [];

/**
 * Several companies: every project is a world of its own (worlds.ts). The list lives in the
 * first world's data folder (a test world started with OFFIVELLE_HOME keeps its own list); the
 * world that was here before is its first project, started exactly as before.
 *
 * It is read only once the first daemon answers: that daemon moves an old ~/.my-world folder to
 * ~/.offivelle first, which creating ~/.offivelle any earlier would stop.
 */
const worldsFile = () => join(offivelleHome(), 'worlds.json');
let registry: Registry | null = null;

/** Saves the list; a disk that refuses only costs the log a line, never the app. */
function saveWorlds() {
  if (!registry) return;
  try {
    saveRegistry(worldsFile(), registry);
  } catch (err) {
    log(`worlds.json: ${(err as Error).message}`);
  }
}

/**
 * Remembers where the first world's daemon runs (its page keeps what it remembers at one
 * address). Only the first world: main.ts's own daemon is that one, whichever project is shown.
 */
function rememberPorts(p: Ports) {
  if (!registry) return;
  const id = registry.worlds.find((w) => w.legacy)?.id;
  if (!id) return;
  const now = registry.worlds.find((w) => w.id === id)?.ports;
  if (now?.daemon === p.daemon && now.web === p.web) return;
  registry = {
    ...registry,
    worlds: registry.worlds.map((w) => (w.id === id ? { ...w, ports: { daemon: p.daemon, web: p.web } } : w)),
  };
  saveWorlds();
}

/** The project the window shows (undefined before the list is read: the first world). */
const shown = (): WorldEntry | undefined => registry?.worlds.find((w) => w.id === registry?.active);
/** A project's ports: the first world's are wherever its daemon runs now. */
const portsOf = (w?: WorldEntry): { daemon: number; web: number } | null =>
  !w || w.legacy ? ports : (others.world(w.id)?.ports ?? w.ports);
const homeOf = (w?: WorldEntry): string => (!w || w.legacy || !w.home ? offivelleHome() : w.home);
/** Its sign-in cookie (the daemon names it the same way: packages/runtime world.ts). */
const cookieOf = (w?: WorldEntry): string => (!w || w.legacy ? 'mw_admin' : `mw_admin_${w.id}`);

/** "Company · Project", as the window title and the menu bar say it. */
const worldLabel = (w: WorldEntry): string =>
  `${registry?.companies.find((c) => c.id === w.companyId)?.name ?? ''} · ${w.project}`;

/** The PATH every daemon gets (asked of the login shell once, at start). */
let daemonPath = process.env.PATH ?? '';

/** The daemons of every project but the first (world-daemons.ts). */
const others = new WorldDaemons({
  fork: (w): Child => {
    const p = w.ports as { daemon: number; web: number };
    const company = registry?.companies.find((c) => c.id === w.companyId)?.name ?? 'Company';
    const env = {
      ...daemonEnv(p, daemonPath),
      OFFIVELLE_HOME: w.home as string,
      ...(w.vault ? { OFFIVELLE_VAULT: w.vault } : {}),
      OFFIVELLE_WORLD_ID: w.id,
      OFFIVELLE_PHONE_HTTPS_PORT: String(phonePort(w)),
    };
    log(`[${w.id}] starting ${company} · ${w.project} on ${p.daemon}/${p.web}`);
    const child = utilityProcess.fork(join(__dirname, 'daemon.mjs'), [], {
      env,
      stdio: 'pipe',
      serviceName: `${NAME} — ${company} · ${w.project}`,
    });
    child.on('message', (m: unknown) => {
      if ((m as { t?: string } | null)?.t !== 'safe-key?') return;
      try {
        child.postMessage({ t: 'safe-key', ...safeKey(app.getPath('userData'), safeStorage) });
      } catch (err) {
        log(`[${w.id}] safe key: ${(err as Error).message}`);
      }
    });
    child.stdout?.on('data', (d: Buffer) => log(`[${w.id}] [out] ${d.toString().trimEnd()}`));
    child.stderr?.on('data', (d: Buffer) => log(`[${w.id}] [err] ${d.toString().trimEnd()}`));
    return child;
  },
  healthy: (w) => (w.ports ? healthyAs(w.ports.daemon, w.id) : Promise.resolve(false)),
  freePorts: async (after) => {
    const used = new Set(registry?.worlds.flatMap((w) => (w.ports ? [w.ports.daemon] : [])) ?? []);
    for (let d = after; d < after + 300; d += 10)
      if (!used.has(d) && (await portFree(d)) && (await portFree(d + 1))) return { daemon: d, web: d + 1 };
    throw new Error('no free ports');
  },
  savePorts: (id, p) => {
    if (!registry) return;
    registry = { ...registry, worlds: registry.worlds.map((w) => (w.id === id ? { ...w, ports: p } : w)) };
    saveWorlds();
    // Shown: open it again at its new address once it answers there.
    if (registry.active === id) void switchTo(id);
  },
  log,
  notify: (w, why) => {
    const company = registry?.companies.find((c) => c.id === w.companyId)?.name ?? '';
    const body =
      why === 'damaged'
        ? 'Its data file can’t be opened. Its files are untouched; the log may say more.'
        : why === 'elsewhere'
          ? 'Another copy of the app runs this project. Close it, then resume the project here.'
          : 'It stopped several times in a row. The log may say why.';
    if (Notification.isSupported())
      new Notification({ title: `${company} · ${w.project} stopped`, body }).show();
  },
  changed: () => {
    void refreshTray();
    win?.webContents.send('offivelle:worlds-changed');
  },
});

/**
 * A project's ports, once free: right after the app restarts, that project's daemon from before
 * may still be closing there (up to 5 seconds), and would answer for the new one.
 */
async function portsFreed(w: WorldEntry): Promise<void> {
  const p = w.ports;
  if (!p || others.status(w.id) !== 'stopped') return;
  for (let i = 0; i < 20; i++) {
    if ((await portFree(p.daemon)) && (await portFree(p.web))) return;
    await new Promise((r) => setTimeout(r, 250));
  }
}

/**
 * Shows another project in the window: resumes it if it was paused, shows "Starting your world"
 * until it answers, then opens it signed in.
 */
async function switchTo(id: string): Promise<void> {
  const w = registry?.worlds.find((x) => x.id === id);
  if (!registry || !w || !win) return;
  registry = {
    ...registry,
    active: id,
    worlds: registry.worlds.map((x) => (x.id === id ? { ...x, paused: false } : x)),
  };
  saveWorlds();
  void win.loadURL(SPLASH);
  if (!w.legacy) {
    await portsFreed(w);
    others.start({ ...w, paused: false });
  }
  // That project's own daemon, not just anything answering on its port — on both of its ports:
  // the page's port starts listening a moment after the daemon's.
  const isUp = async () => {
    const now = shown();
    const p = portsOf(now);
    if (!p) return false;
    const check = (port: number) => (now?.legacy ? healthy(port) : healthyAs(port, id));
    return (await check(p.daemon)) && (await check(p.web));
  };
  let up = false;
  for (const until = Date.now() + 90_000; !up && Date.now() < until; ) {
    up = await isUp();
    if (!up) await new Promise((r) => setTimeout(r, 250));
  }
  if (registry?.active !== id) return; // the owner switched again meanwhile
  if (up) await openWorld();
  else void win.loadURL(STUCK('This project didn’t start.'));
  void refreshTray();
  win.webContents.send('offivelle:worlds-changed');
}

/**
 * The company's name: a project still in its first setup takes the name from the list (a new
 * daemon starts with a default one); after that, a name the owner gives it in the app goes into
 * the list.
 */
function rememberCompany(name: string | undefined, onboarded: boolean) {
  const clean = name?.trim().slice(0, 60);
  const w = shown();
  if (!registry || !clean || !w) return;
  const companyId = w.companyId;
  const listed = registry.companies.find((c) => c.id === companyId)?.name;
  if (!listed || listed === clean) return;
  if (!w.legacy && !onboarded) {
    void call('PATCH', '/v1/company', { name: listed }, w);
    return;
  }
  registry = {
    ...registry,
    companies: registry.companies.map((c) => (c.id === companyId ? { ...c, name: clean } : c)),
  };
  saveWorlds();
}

/** The app's own preferences (Settings → Mac app), next to Electron's data. */
interface Prefs {
  notifications: boolean;
  /** Keep the computer from sleeping while someone on the team is working (off unless switched on). */
  keepAwake?: boolean;
  /** "Move to Applications" was offered and answered with "Not now": not asked again. */
  moveAsked?: boolean;
  /** Windows and Linux: the "still running" note was shown when the window was first closed. */
  closedOnce?: boolean;
}
const prefsFile = () => join(app.getPath('userData'), 'prefs.json');
function readPrefs(): Prefs {
  try {
    return { notifications: true, ...(JSON.parse(readFileSync(prefsFile(), 'utf8')) as Partial<Prefs>) };
  } catch {
    return { notifications: true };
  }
}
function writePrefs(p: Prefs) {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(prefsFile(), JSON.stringify(p, null, 2));
  } catch (err) {
    log(`prefs: ${(err as Error).message}`);
  }
}

function log(line: string) {
  try {
    appendLog(logFile(), line);
  } catch {
    // logging must never take the app down
  }
}

/** Where the files Offivelle Bots ships with are: inside the app, or the repo when run from source. */
function resources(): string {
  if (app.isPackaged) return join(process.resourcesPath, 'offivelle');
  return process.env.OFFIVELLE_RESOURCES ?? join(app.getAppPath(), '..', '..', '..'); // apps/desktop/stage → repo
}

/**
 * The PATH agents and tools need. An app opened from Finder gets only the system folders, so ask
 * the owner's login shell for theirs (Homebrew, node/npx, …) and add where the official CLIs install.
 */
function loginPath(): Promise<string> {
  const shellBin = process.env.SHELL || '/bin/zsh';
  return new Promise((resolve) => {
    execFile(shellBin, ['-ilc', 'printf "%s" "$PATH"'], { timeout: 3000 }, (err, stdout) => {
      const base =
        !err && stdout.trim() ? stdout.trim() : (process.env.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin');
      const parts = base.split(delimiter).filter(Boolean);
      const extra = [
        join(offivelleHome(), 'bin'),
        join(homedir(), '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
      ];
      resolve([...extra.filter((d) => !parts.includes(d)), ...parts].join(delimiter));
    });
  });
}

function adminToken(home = offivelleHome()): string | null {
  try {
    const t = JSON.parse(readFileSync(join(home, 'runtime', 'tokens.json'), 'utf8')) as {
      admin?: string;
    };
    return t.admin ?? null;
  } catch {
    return null;
  }
}

async function healthy(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/health`, { signal: AbortSignal.timeout(800) });
    return res.ok && ((await res.json()) as { ok?: boolean }).ok === true;
  } catch {
    return false;
  }
}

/** Another project's daemon answers on its ports — that project's, not one that took them. */
async function healthyAs(port: number, worldId: string): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/health`, { signal: AbortSignal.timeout(800) });
    const body = (await res.json()) as { ok?: boolean; world?: string };
    return res.ok && body.ok === true && body.world === worldId;
  } catch {
    return false;
  }
}

/** Waits for the daemon to answer. The port is asked for each time: it can move while we wait. */
async function waitHealthy(port: () => number, ms = 30_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await healthy(port())) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/** Where signed releases live (from app-update.yml); the model list is published next to them. */
function updateSite(): string | undefined {
  try {
    const yml = readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8');
    return /^url:\s*['"]?([^'"\s]+)/m.exec(yml)?.[1]?.replace(/\/$/, '');
  } catch {
    return undefined;
  }
}

/** Where anonymous usage counts go (set at release; they are only sent after the owner says yes). */
function usageUrl(): string | undefined {
  try {
    const meta = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as {
      usageUrl?: string;
    };
    return meta.usageUrl || undefined;
  } catch {
    return undefined;
  }
}

/** The environment every daemon starts with (the first world's exactly as before). */
function daemonEnv(p: { daemon: number; web: number }, path: string): Record<string, string> {
  return {
    ...(process.env as Record<string, string>),
    PATH: path,
    LANG: process.env.LANG || 'en_US.UTF-8',
    OFFIVELLE_RESOURCES: resources(),
    OFFIVELLE_SERVE_WEB: '1',
    OFFIVELLE_DAEMON_PORT: String(p.daemon),
    OFFIVELLE_WEB_PORT: String(p.web),
    OFFIVELLE_GPU_HELPER: join(
      __dirname.replace(/app\.asar$/, 'app.asar.unpacked'),
      'native',
      'offivelle-gpu',
    ),
    // Telegram voice notes are heard with the same on-device helper as voice conversations.
    OFFIVELLE_VOICE_HELPER: voiceHelper(),
    ...(updateSite() ? { OFFIVELLE_CATALOG_URL: `${updateSite()}/models/catalog.json` } : {}),
    ...(usageUrl() ? { OFFIVELLE_USAGE_URL: usageUrl() as string } : {}),
    // Problem reports, ideas and crash reports go to the same service (only when the owner sends them).
    ...(reportUrl(usageUrl()) ? { OFFIVELLE_REPORT_URL: reportUrl(usageUrl()) as string } : {}),
    OFFIVELLE_APP_VERSION: app.getVersion(),
  };
}

/** Start the bundled daemon; restart it if it stops unexpectedly (at most 3 times a minute). */
async function startDaemon(p: Ports, path: string) {
  const env = daemonEnv(p, path);
  log(`starting daemon on ${p.daemon}/${p.web} (resources ${env.OFFIVELLE_RESOURCES})`);
  const child = utilityProcess.fork(join(__dirname, 'daemon.mjs'), [], {
    env,
    stdio: 'pipe',
    serviceName: `${NAME} daemon`,
  });
  // The saved-logins safe asks for its key: from the system's own safe, as a message only.
  child.on('message', (m: unknown) => {
    if ((m as { t?: string } | null)?.t !== 'safe-key?') return;
    try {
      child.postMessage({ t: 'safe-key', ...safeKey(app.getPath('userData'), safeStorage) });
    } catch (err) {
      log(`safe key: ${(err as Error).message}`);
    }
  });
  child.stdout?.on('data', (d: Buffer) => log(`[out] ${d.toString().trimEnd()}`));
  child.stderr?.on('data', (d: Buffer) => log(`[err] ${d.toString().trimEnd()}`));
  child.on('exit', (code) => {
    log(`daemon exited (${code})`);
    if (daemon === child) daemon = null;
    if (quitting) return;
    // Two endings the daemon chose itself: neither is a crash, and starting it again as it was
    // would only repeat them.
    if (code === DAEMON_EXIT.portBusy) return void movePorts(p, path);
    if (code === DAEMON_EXIT.worldUnreadable) return void offerBackup(p, path);
    if (code === DAEMON_EXIT.alreadyRunning) return void alreadyRunning(p, path);
    // It asked to be started again (going back to a backup): not a crash, no waiting.
    if (code === DAEMON_EXIT.restart) return void startDaemon(p, path);
    const now = Date.now();
    crashes.push(now);
    while (crashes.length && now - (crashes[0] ?? 0) > 60_000) crashes.shift();
    if (crashes.length > 3) {
      void dialog
        .showMessageBox({
          type: 'error',
          message: `${NAME} stopped unexpectedly`,
          detail: 'It stopped several times in a row. The log may say why.',
          buttons: ['Open the log', 'Quit'],
        })
        .then(({ response }) => {
          if (response === 0) void shell.openPath(logFile());
          app.quit();
        });
      return;
    }
    setTimeout(() => void startDaemon(p, path), 1000 * crashes.length);
  });
  daemon = child;
}

let daemonClosed = false;
/** Asks the daemon to stop and waits up to 4 seconds; after that it is ended the hard way. */
function closeDaemon(): Promise<void> {
  const child = daemon;
  daemonClosed = true;
  if (!child) return Promise.resolve();
  return new Promise((done) => {
    const hard = setTimeout(() => {
      child.kill();
      done();
    }, 4000);
    child.once('exit', () => {
      clearTimeout(hard);
      done();
    });
    try {
      child.postMessage({ t: 'shutdown' });
    } catch {
      child.kill();
    }
  });
}

let runningTries = 0;
/**
 * Another daemon already runs this company. Right after a restart that is our own old one still
 * closing: wait a moment and try again. Otherwise it is another copy of the app (or one started
 * from the source): two must never write the same data, so say so and stop.
 */
async function alreadyRunning(p: Ports, path: string): Promise<void> {
  runningTries += 1;
  if (runningTries <= 3) {
    await new Promise((r) => setTimeout(r, 1500));
    if (!quitting) await startDaemon(p, path);
    return;
  }
  await dialog.showMessageBox({
    type: 'info',
    message: `${NAME} is already open`,
    detail:
      'Another copy of the app is running with this company’s data. Only one can at a time, so nothing gets mixed up. Close the other one, then open this again.',
    buttons: ['Quit'],
  });
  app.quit();
}

let portMoves = 0;
/** Another program took the daemon's port between our check and its start: use the next free pair. */
async function movePorts(was: Ports, path: string): Promise<void> {
  portMoves += 1;
  if (portMoves > 3) {
    await dialog.showMessageBox({
      type: 'error',
      message: `${NAME} couldn't start`,
      detail: 'Other programs keep taking the ports it needs. Restart this computer and try again.',
    });
    app.quit();
    return;
  }
  const next = await choosePorts(async () => false, undefined, was.daemon + 10);
  log(`ports ${was.daemon}/${was.web} are taken: moving to ${next.daemon}/${next.web}`);
  ports = next;
  rememberPorts(next);
  await startDaemon(next, path);
  // A world that was already showing has to be opened again at its new address.
  if (worldOpen && (await waitHealthy(() => next.daemon))) await openWorld();
}

let backupOffered = false;
/** The company's data file can't be read: offer the newest backup instead of failing again and again. */
async function offerBackup(p: Ports, path: string): Promise<void> {
  const home = offivelleHome();
  const backup = newestBackup(home);
  // OFFIVELLE_RESTORE_BACKUP=1 answers "use the backup" without asking (a computer nobody sits at,
  // and the release check, which has nobody to click).
  const unattended = process.env.OFFIVELLE_RESTORE_BACKUP === '1' && !backupOffered && backup !== null;
  if (unattended && backup) {
    backupOffered = true;
    const aside = restoreBackup(home, backup);
    log(`restored ${backup.name} without asking (OFFIVELLE_RESTORE_BACKUP); the damaged file is at ${aside}`);
    await startDaemon(p, path);
    return;
  }
  if (backupOffered || process.env.OFFIVELLE_SMOKE) {
    // Asked already (the backup didn't open either), or nobody is there to answer: stop here.
    if (!process.env.OFFIVELLE_SMOKE) {
      await dialog.showMessageBox({
        type: 'error',
        message: 'The backup could not be opened either',
        detail: `Your files are untouched in ${home}. The log may say more.`,
      });
    }
    app.exit(1);
    return;
  }
  backupOffered = true;
  const when = backup
    ? new Date(backup.at).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })
    : '';
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message: "Your company's data can't be opened",
    detail: backup
      ? `The file that holds what your team did is damaged. The newest backup is from ${when}. ` +
        'Using it brings your company back as it was then; the damaged file is kept beside it, nothing is deleted.'
      : 'The file that holds what your team did is damaged, and there is no backup yet to put in its place.',
    buttons: backup ? [`Use the backup from ${when}`, 'Show the files', 'Quit'] : ['Show the files', 'Quit'],
    defaultId: 0,
    cancelId: backup ? 2 : 1,
  });
  const choice = backup
    ? (['restore', 'show', 'quit'] as const)[response]
    : (['show', 'quit'] as const)[response];
  if (choice === 'restore' && backup) {
    try {
      const aside = restoreBackup(home, backup);
      log(`restored ${backup.name}; the damaged file is at ${aside}`);
      await startDaemon(p, path);
      return;
    } catch (err) {
      log(`restore failed: ${(err as Error).message}`);
      await dialog.showMessageBox({
        type: 'error',
        message: 'The backup could not be put in place',
        detail: (err as Error).message,
      });
    }
  }
  if (choice === 'show') void shell.openPath(home);
  app.quit();
}

const SPLASH = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;height:100%;background:#121419;color:#f5f5f7;font:15px -apple-system,system-ui,sans-serif;display:grid;place-items:center;-webkit-app-region:drag}
.box{text-align:center}.logo{display:inline-flex;gap:6px;margin-bottom:18px}.logo i{width:16px;height:16px;border-radius:5px;display:block}
.dots::after{content:'';animation:d 1.2s steps(4) infinite}@keyframes d{0%{content:''}25%{content:'.'}50%{content:'..'}75%{content:'...'}}
p{color:#9ba1a8;font-size:13px}</style></head><body><div class="box">
<div class="logo"><i style="background:#5b7aa6"></i><i style="background:#c0704f"></i><i style="background:#7f9c7a"></i></div>
<div>Starting your world<span class="dots"></span></div><p>Your team is getting to their desks.</p></div></body></html>`)}`;

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: NAME,
    backgroundColor: '#121419',
    // On a Mac the traffic lights sit inside the world's glass top bar (the page leaves room for
    // them). Windows and Linux keep their own window frame, with the buttons people expect there.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 28, y: 33 } }
      : { autoHideMenuBar: true }),
    show: false,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.once('ready-to-show', () => win?.show());
  watchWindow(win);
  void win.loadURL(SPLASH);
  // Links to the web open in the owner's browser; the world stays in the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    const p = portsOf(shown());
    if (p && url.startsWith(`http://localhost:${p.web}/`)) return { action: 'allow' };
    if (/^(https?|mailto|obsidian):/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const p = portsOf(shown());
    if (url.startsWith('data:') || (p && url.startsWith(`http://localhost:${p.web}/`))) return;
    event.preventDefault();
    if (/^(https?|mailto|obsidian):/.test(url)) void shell.openExternal(url);
  });
  // Right-click: Electron shows no menu by itself, so pasting a key into a box had no "Paste".
  // In a text box: spelling suggestions, then Undo, Cut, Copy, Paste, Select All; on selected
  // text elsewhere: Copy.
  win.webContents.on('context-menu', (_event, params) => {
    const items: MenuItemConstructorOptions[] = [];
    if (params.isEditable) {
      for (const word of params.dictionarySuggestions.slice(0, 4))
        items.push({ label: word, click: () => win?.webContents.replaceMisspelling(word) });
      if (items.length) items.push({ type: 'separator' });
      items.push(
        { role: 'undo', enabled: params.editFlags.canUndo },
        { role: 'redo', enabled: params.editFlags.canRedo },
        { type: 'separator' },
        { role: 'cut', enabled: params.editFlags.canCut },
        { role: 'copy', enabled: params.editFlags.canCopy },
        { role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll' },
      );
    } else if (params.selectionText.trim()) {
      items.push({ role: 'copy' });
    }
    if (items.length && win) Menu.buildFromTemplate(items).popup({ window: win });
  });
  // Closing the window keeps Offivelle Bots running (agents keep working): in the menu bar on a
  // Mac, in the tray near the clock on Windows and Linux. Quit is in the tray's menu and under File.
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    win?.hide();
    sayStillRunning();
  });
}

async function openWorld() {
  const w = shown();
  const p = portsOf(w);
  if (!p || !win) return;
  const token = adminToken(homeOf(w));
  if (token) {
    await session.defaultSession.cookies.set({
      url: `http://localhost:${p.web}`,
      name: cookieOf(w),
      value: token,
      httpOnly: true,
      sameSite: 'strict',
      expirationDate: Math.floor(Date.now() / 1000) + 365 * 24 * 3600,
    });
  }
  win.setTitle(w && registry && registry.worlds.length > 1 ? `${NAME} — ${worldLabel(w)}` : NAME);
  try {
    await win.loadURL(`http://localhost:${p.web}/`);
  } catch (err) {
    // did-fail-load shows the "couldn't open" page; this only keeps the rejection from going unhandled.
    log(`the world page didn't load: ${(err as Error).message}`);
  }
}

/** Shown in the window when the world page can't be loaded or its drawing process died. */
const STUCK = (why: string) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;height:100%;background:#121419;color:#f5f5f7;font:15px -apple-system,system-ui,"Segoe UI",sans-serif;display:grid;place-items:center;-webkit-app-region:drag}
.box{text-align:center;max-width:420px;padding:24px}p{color:#9ba1a8;font-size:13px;line-height:1.5}
a{display:inline-block;margin-top:14px;padding:9px 18px;border-radius:10px;background:#f2bd57;color:#1a1d24;text-decoration:none;font-weight:600;-webkit-app-region:no-drag}</style></head>
<body><div class="box"><strong>${NAME} couldn't open its window</strong><p>${why} Your team keeps working in the background.</p>
<a href="offivelle-retry:">Try again</a></div></body></html>`)}`;

let stuckReloads = 0;
let loadRetries = 0;
/** A window that fails to load or whose page dies shows a way out instead of staying blank. */
function watchWindow(w: BrowserWindow): void {
  w.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || url.startsWith('data:')) return; // -3: a load we replaced ourselves
    log(`window failed to load ${url}: ${description} (${code})`);
    void w.loadURL(STUCK('The page did not load.'));
    // Once a minute by itself (a daemon just restarting answers a moment later).
    if (loadRetries === 0) {
      loadRetries = 1;
      setTimeout(() => {
        loadRetries = 0;
      }, 60_000);
      const id = registry?.active;
      setTimeout(() => void (id && !shown()?.legacy ? switchTo(id) : openWorld()), 2000);
    }
  });
  w.webContents.on('render-process-gone', (_e, details) => {
    log(`the window's page stopped: ${details.reason}`);
    if (details.reason === 'clean-exit' || quitting) return;
    // Once by itself; if it dies again within a minute, ask instead of looping.
    stuckReloads += 1;
    setTimeout(() => {
      stuckReloads = Math.max(0, stuckReloads - 1);
    }, 60_000);
    if (stuckReloads <= 1) void openWorld();
    else void w.loadURL(STUCK('The page stopped twice in a row.'));
  });
  w.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('offivelle-retry:')) return;
    event.preventDefault();
    void openWorld();
  });
}

/** Calls to the daemon as the owner (bearer token). */
async function call<T>(method: string, path: string, body?: unknown, w = shown()): Promise<T | null> {
  const token = adminToken(homeOf(w));
  const p = portsOf(w);
  if (!p || !token) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${p.daemon}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(4000),
    });
    return res.ok ? ((await res.json().catch(() => null)) as T) : null;
  } catch {
    return null;
  }
}

interface WorldSummary {
  working: number;
  waiting: number;
  paused: boolean;
  /** `phone`: approved on the phone, high risk, waiting for a confirm here. */
  approvals: Array<{ id: string; title: string; phone: boolean }>;
}

/** One project's state for the menu bar (the shown one when none is named). */
async function summary(w = shown()): Promise<WorldSummary | null> {
  const res = await call<{
    state: {
      company?: { name?: string; onboarded?: boolean };
      paused?: boolean;
      agents: Record<string, { status?: string }>;
      approvals: Record<
        string,
        { id: string; status?: string; title?: string; summary?: string; phone?: unknown }
      >;
    };
  }>('GET', '/v1/state', undefined, w);
  if (!res) return null;
  if (!w || w.id === registry?.active)
    rememberCompany(res.state.company?.name, !!res.state.company?.onboarded);
  const agents = Object.values(res.state.agents);
  const approvals = Object.values(res.state.approvals)
    .filter((a) => a.status === 'pending')
    .map((a) => ({ id: a.id, title: a.title ?? a.summary ?? 'A request', phone: !!a.phone }));
  return {
    working: agents.filter((a) => a.status === 'working' || a.status === 'thinking').length,
    waiting: approvals.length,
    paused: !!res.state.paused,
    approvals,
  };
}

/**
 * Windows and Linux, the first time the window is closed: people there expect a closed window
 * to end the program, so say once that it is still running and where it is.
 */
function sayStillRunning() {
  if (process.platform === 'darwin' || readPrefs().closedOnce) return;
  writePrefs({ ...readPrefs(), closedOnce: true });
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: `${NAME} is still running`,
    body: 'Your team keeps working. Open it again from its icon near the clock; “Quit” is in that icon’s menu.',
  });
  n.on('click', showWindow);
  n.show();
}

function showWindow() {
  if (!win) createWindow();
  win?.show();
  win?.focus();
}

const seenApprovals = new Set<string>();

/** Holds sleep back while the team works, when the owner switched that on (the screen may still turn off). */
const awake = new Awake({
  start: () => powerSaveBlocker.start('prevent-app-suspension'),
  stop: (id) => powerSaveBlocker.stop(id),
});

/** Every project whose daemon runs: the first world always, the others once they answer. */
function runningWorlds(): WorldEntry[] {
  if (!registry) return [];
  return registry.worlds.filter((w) => w.legacy || others.status(w.id) === 'running');
}

async function refreshTray() {
  if (!tray) return;
  // Every running project: its requests reach the owner whichever project the window shows.
  const worlds = registry ? runningWorlds() : [];
  const all = registry
    ? (await Promise.all(worlds.map(async (w) => ({ w, s: await summary(w) })))).filter(
        (x): x is { w: WorldEntry; s: WorldSummary } => x.s !== null,
      )
    : [];
  const s: WorldSummary | null = registry
    ? all.length
      ? {
          working: all.reduce((n, x) => n + x.s.working, 0),
          waiting: all.reduce((n, x) => n + x.s.waiting, 0),
          paused: all.some((x) => x.s.paused),
          approvals: [],
        }
      : null
    : await summary();
  waitingIn = new Map(all.map((x) => [x.w.id, x.s.waiting]));
  awake.set(!!readPrefs().keepAwake, s?.working ?? 0);
  const status = !s
    ? 'Starting…'
    : s.waiting > 0
      ? `${s.waiting} need${s.waiting === 1 ? 's' : ''} your OK · ${s.working} working`
      : s.working > 0
        ? `${s.working} working`
        : 'Everyone is idle';
  tray.setTitle(s && s.waiting > 0 ? ` ${s.waiting}` : '');
  tray.setToolTip(`${NAME} — ${status}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: status, enabled: false },
      { type: 'separator' },
      ...(updateReady
        ? [
            { label: `Restart to update to ${updateReady}`, click: () => void restartToUpdate() },
            { type: 'separator' as const },
          ]
        : []),
      { label: `Open ${NAME}`, click: showWindow },
      ...projectsMenu(),
      // Every project: "Pause all" and the kill switch mean all of the owner's companies.
      {
        label: s?.paused ? 'Resume all' : 'Pause all',
        enabled: !!s,
        click: () =>
          void Promise.all(
            (registry ? runningWorlds() : [undefined]).map((w) =>
              call('POST', '/v1/pause', { paused: !s?.paused }, w),
            ),
          ).then(refreshTray),
      },
      {
        label: 'Stop everything (kill switch)',
        enabled: !!s,
        click: () =>
          void Promise.all(
            (registry ? runningWorlds() : [undefined]).map((w) =>
              call('POST', '/v1/killswitch', { engaged: true }, w),
            ),
          ).then(refreshTray),
      },
      { type: 'separator' },
      {
        label: 'Open in browser',
        enabled: !!portsOf(shown()),
        click: () => {
          const p = portsOf(shown());
          if (p) void shell.openExternal(`http://localhost:${p.web}/`);
        },
      },
      { label: 'Show log', click: () => void shell.openPath(logFile()) },
      { type: 'separator' },
      { label: `Quit ${NAME}`, click: () => app.quit() },
    ]),
  );
  // Someone needs the owner's OK while they aren't looking at it: say so — in any project; in the
  // shown one only while the window is in the background. A high-risk request approved on the
  // phone waits for a confirm here: say that too. A click opens that project.
  const one = !registry || registry.worlds.length < 2;
  const lists: Array<{ w?: WorldEntry; s: WorldSummary }> = registry ? all : s ? [{ s }] : [];
  for (const { w, s: ws } of lists) {
    for (const a of ws.approvals) {
      const own = !w || w.legacy ? a.id : `${w.id}:${a.id}`;
      const key = a.phone ? `${own}:phone` : own;
      if (seenApprovals.has(key)) continue;
      seenApprovals.add(key);
      const looking = !!win?.isFocused() && (!w || w.id === registry?.active);
      if (looking || !readPrefs().notifications) continue;
      const where = one || !w ? NAME : worldLabel(w);
      const n = new Notification({
        title: a.phone ? `${where} — approved on your phone, confirm here` : `${where} — your OK is needed`,
        body: a.title,
      });
      n.on('click', () => {
        showWindow();
        if (w && w.id !== registry?.active) void switchTo(w.id);
      });
      n.show();
    }
  }
}

/** How many requests wait in each running project (the menu bar's project list says so). */
let waitingIn = new Map<string, number>();

/**
 * The menu bar's list of companies and their projects (once there is more than one): a check on
 * the one shown; each project opens it, and another project can be paused or resumed there.
 */
function projectsMenu(): MenuItemConstructorOptions[] {
  if (!registry) return [];
  if (registry.worlds.length < 2) return [{ label: 'Add a company or project…', click: openSwitcher }];
  const STATE: Record<string, string> = {
    starting: ' — starting',
    paused: ' — paused',
    crashed: ' — stopped',
    damaged: ' — can’t open',
    elsewhere: ' — open elsewhere',
    stopped: ' — paused',
  };
  const items: MenuItemConstructorOptions[] = [{ type: 'separator' }];
  for (const g of grouped(registry)) {
    items.push({ label: g.company.name, enabled: false });
    for (const w of g.worlds) {
      const waiting = waitingIn.get(w.id) ?? 0;
      const state =
        waiting > 0
          ? ` — ${waiting} need${waiting === 1 ? 's' : ''} your OK`
          : w.legacy
            ? ''
            : (STATE[others.status(w.id)] ?? '');
      items.push({
        label: `${w.project}${state}`,
        type: 'checkbox',
        checked: w.id === registry.active,
        submenu: [
          {
            label: 'Open',
            click: () => {
              showWindow();
              void switchTo(w.id);
            },
          },
          ...(w.legacy
            ? []
            : others.status(w.id) === 'running' || others.status(w.id) === 'starting'
              ? [{ label: 'Pause this project', click: () => void pauseWorld(w.id) }]
              : [{ label: 'Resume this project', click: () => resumeWorld(w.id) }]),
        ],
      });
    }
  }
  items.push({ label: 'Add a company or project…', click: openSwitcher }, { type: 'separator' });
  return items;
}

/** Shows the window with the page's company switcher open (a menu can't take typing). */
function openSwitcher(): void {
  showWindow();
  win?.webContents.send('offivelle:open-switcher');
}

/** Stops another project's daemon until resumed (the one shown can't be paused). */
async function pauseWorld(id: string): Promise<void> {
  if (!registry || registry.active === id) return;
  registry = { ...registry, worlds: registry.worlds.map((w) => (w.id === id ? { ...w, paused: true } : w)) };
  saveWorlds();
  await others.stop(id, true);
}

function resumeWorld(id: string): void {
  const w = registry?.worlds.find((x) => x.id === id);
  if (!registry || !w || w.legacy) return;
  registry = { ...registry, worlds: registry.worlds.map((x) => (x.id === id ? { ...x, paused: false } : x)) };
  saveWorlds();
  others.start({ ...w, paused: false });
}

function createTray() {
  // A Mac's menu bar tints a "template" picture itself; Windows and Linux show the app's own icon.
  const mac = process.platform === 'darwin';
  let icon = nativeImage.createFromPath(join(__dirname, mac ? 'trayTemplate.png' : 'icon.png'));
  if (mac) icon.setTemplateImage(true);
  else icon = icon.resize({ width: 24, height: 24 });
  tray = new Tray(icon);
  // A Mac's menu-bar icon opens its menu on a click. On Windows and Linux the menu is on the
  // right button, and a plain click is expected to bring the window back.
  tray.on('click', () => {
    if (!mac) showWindow();
    void refreshTray();
  });
  void refreshTray();
  setInterval(() => void refreshTray(), 8000);
}

// The page lost its sign-in or its daemon: sign the window in again and load the world afresh.
ipcMain.handle('offivelle:reopen', () => openWorld());

// ── Small pictures of agents' pages, for the monitors on their desks ──
/** The newest pictures, by address (the address changes whenever the page may have). */
const thumbnails = new Map<string, string>();
let thumbnailQueue: Promise<unknown> = Promise.resolve();

/**
 * Draws one of an agent's own pages in a hidden window and returns a small picture of it. The
 * window is as closed as the frame the page is shown in on the agent's Screen, and more: its
 * own empty session, no way to open windows or go elsewhere, no permissions, and nothing is
 * loaded from the internet (a picture made by itself must not make the page call home).
 */
async function thumbnailOf(address: URL): Promise<string | null> {
  const own = session.fromPartition('thumbnail');
  own.webRequest.onBeforeRequest((details, done) => {
    let ok = false;
    try {
      const u = new URL(details.url);
      ok = u.protocol === 'data:' || u.protocol === 'blob:' || u.host === address.host;
    } catch {
      ok = false;
    }
    done({ cancel: !ok });
  });
  own.setPermissionRequestHandler((_wc, _permission, answer) => answer(false));
  const shot = new BrowserWindow({
    show: false,
    width: 960,
    height: 560,
    webPreferences: {
      session: own,
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  shot.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  shot.webContents.on('will-navigate', (e) => e.preventDefault());
  shot.webContents.setAudioMuted(true);
  try {
    await Promise.race([
      shot.loadURL(address.href),
      new Promise((_, fail) => setTimeout(() => fail(new Error('too slow')), 6000)),
    ]);
    // A moment for styles, fonts and the page's own first script to settle.
    await new Promise((r) => setTimeout(r, 350));
    const image = await shot.webContents.capturePage();
    if (image.isEmpty()) return null;
    return image.resize({ width: 480 }).toDataURL();
  } catch (err) {
    log(`thumbnail: ${(err as Error).message}`);
    return null;
  } finally {
    shot.destroy();
  }
}

ipcMain.handle('offivelle:thumbnail', (_e, url: unknown) => {
  const address = previewAddress(url, portsOf(shown()));
  if (!address) return null;
  const known = thumbnails.get(address.href);
  if (known) return known;
  // One at a time: a hidden window each is cheap, twenty at once is not.
  const next = thumbnailQueue.then(async () => {
    const picture = await thumbnailOf(address);
    if (picture) {
      thumbnails.set(address.href, picture);
      if (thumbnails.size > 40) thumbnails.delete(thumbnails.keys().next().value as string);
    }
    return picture;
  });
  thumbnailQueue = next.catch(() => null);
  return next;
});

ipcMain.handle('offivelle:open-external', (_e, url: unknown) => {
  if (typeof url === 'string' && /^(https?|mailto|obsidian):/.test(url)) void shell.openExternal(url);
});

/** The Mac's accent color as #rrggbb (Electron gives RRGGBBAA). */
function accentColor(): string | null {
  try {
    const c = systemPreferences.getAccentColor();
    return /^[0-9a-f]{6}/i.test(c) ? `#${c.slice(0, 6)}` : null;
  } catch {
    return null;
  }
}
ipcMain.handle('offivelle:accent', () => accentColor());
ipcMain.on('offivelle:theme-source', (_e, source: unknown) => {
  if (source === 'system' || source === 'light' || source === 'dark') nativeTheme.themeSource = source;
});

function appPrefs() {
  return {
    // (A Linux desktop has no switch the app can set: there it is a small file, see autostart.ts.)
    openAtLogin: process.platform === 'linux' ? linuxOpensAtLogin() : app.getLoginItemSettings().openAtLogin,
    notifications: readPrefs().notifications,
    keepAwake: !!readPrefs().keepAwake,
    version: app.getVersion(),
  };
}
ipcMain.handle('offivelle:app-prefs', () => appPrefs());
ipcMain.handle('offivelle:set-app-pref', (_e, key: unknown, value: unknown) => {
  if (typeof value !== 'boolean') return appPrefs();
  if (key === 'openAtLogin') {
    if (process.platform === 'linux') {
      try {
        setLinuxOpenAtLogin(value);
      } catch (err) {
        log(`open at login: ${(err as Error).message}`);
      }
    } else app.setLoginItemSettings({ openAtLogin: value });
  }
  if (key === 'notifications') writePrefs({ ...readPrefs(), notifications: value });
  if (key === 'keepAwake') {
    writePrefs({ ...readPrefs(), keepAwake: value });
    void refreshTray();
  }
  return appPrefs();
});
// ── Updates: signed releases only (electron-builder.yml `publish`); off when run from source ──
/** The version downloaded and waiting for a restart, if any. */
let updateReady: string | null = null;
const UPDATE_EVERY_MS = 4 * 3_600_000;

async function updater() {
  if (!app.isPackaged || !existsSync(join(process.resourcesPath, 'app-update.yml'))) return null;
  return (await import('electron-updater')).autoUpdater;
}

/**
 * Check at start and every few hours (the app lives in the menu bar for days). An update
 * downloads in the background, installs on quit, or right away with "Restart to update".
 */
async function startUpdates() {
  let u: Awaited<ReturnType<typeof updater>>;
  try {
    u = await updater();
  } catch (err) {
    log(`updates: ${(err as Error).message}`);
    return;
  }
  if (!u) return;
  const autoUpdater = u;
  // A beta build (0.3.0-beta.1) follows the beta channel; everyone else gets stable releases.
  autoUpdater.allowPrerelease = app.getVersion().includes('-');
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = {
    info: (m?: unknown) => log(`updates: ${String(m)}`),
    warn: (m?: unknown) => log(`updates: ${String(m)}`),
    error: (m?: unknown) => log(`updates: ${String(m)}`),
  };
  autoUpdater.on('update-downloaded', (info) => {
    updateReady = info.version;
    void refreshTray();
    win?.webContents.send('offivelle:update-ready', info.version);
    if (!readPrefs().notifications) return;
    const n = new Notification({
      title: `${NAME} ${info.version} is ready`,
      body: 'Click to restart now — or it installs the next time you quit.',
    });
    n.on('click', () => restartToUpdate());
    n.show();
  });
  const check = () =>
    void autoUpdater.checkForUpdates().catch((err: Error) => log(`updates: ${err.message}`));
  check();
  setInterval(check, UPDATE_EVERY_MS);
}

function restartToUpdate(): boolean {
  if (!updateReady) return false;
  // Close the daemon properly first: the update replaces the files it is running from.
  quitting = true;
  void Promise.all([closeDaemon(), others.stopAll()])
    .then(() => updater())
    .then((u) => u?.quitAndInstall());
  return true;
}

ipcMain.handle('offivelle:check-updates', async () => {
  if (updateReady) return `Offivelle Bots ${updateReady} is ready — restart to update.`;
  const u = await updater().catch(() => null);
  if (!u) return 'Updates come with the signed Offivelle Bots app from the website.';
  try {
    const r = await u.checkForUpdates();
    const next = r?.updateInfo?.version;
    return next && next !== app.getVersion()
      ? `Offivelle Bots ${next} is downloading — it installs when you quit.`
      : 'You have the newest Offivelle Bots.';
  } catch (err) {
    log(`updates: ${(err as Error).message}`);
    return 'Could not check right now — try again later.';
  }
});
ipcMain.handle('offivelle:update-ready', () => updateReady);
ipcMain.handle('offivelle:restart-to-update', () => restartToUpdate());

// ── Installed apps (Library → Apps), each in its own window ─────────────────────
const appWindows = new Map<string, BrowserWindow>();

/**
 * An app's window: its own session (its sign-ins stay apart from the world's and other apps'),
 * no Node, it stays on its own address (other links open in the browser), no camera,
 * microphone, location or notifications, and with its internet off it reaches nothing else.
 */
function guardAppContents(contents: WebContents, sameApp: (u: string) => boolean, partition: string) {
  contents.setWindowOpenHandler(({ url }) => {
    if (sameApp(url))
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          webPreferences: {
            partition,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webviewTag: false,
          },
        },
      };
    if (/^(https?|mailto):/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  const leave = (event: { preventDefault(): void }, url: string) => {
    if (sameApp(url)) return;
    event.preventDefault();
    if (/^(https?|mailto):/.test(url)) void shell.openExternal(url);
  };
  contents.on('will-navigate', leave);
  contents.on('will-redirect', leave);
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('did-create-window', (child) => guardAppContents(child.webContents, sameApp, partition));
}

/**
 * `key`: the app's id, with the project's in front for any project but the first — two projects'
 * copies of one app keep their own window and their own sign-ins (`partition`).
 */
function createAppWindow(key: string, name: string, url: URL, internet: boolean): BrowserWindow {
  const id = key;
  const partition = `persist:app-${key.replace(/[^a-z0-9.-]/gi, '_')}`;
  const sameApp = (u: string) => {
    try {
      const x = new URL(u);
      return x.host === url.host && (x.protocol === 'http:' || x.protocol === 'ws:');
    } catch {
      return false;
    }
  };
  const ses = session.fromPartition(partition);
  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen']);
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  ses.webRequest.onBeforeRequest((details, callback) => {
    const local = sameApp(details.url) || /^(data|blob|devtools|about):/.test(details.url);
    callback({ cancel: !internet && !local });
  });
  const w = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 600,
    minHeight: 400,
    title: name,
    show: false,
    backgroundColor: '#ffffff',
    webPreferences: {
      partition,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
      navigateOnDragDrop: false,
      safeDialogs: true,
    },
  });
  guardAppContents(w.webContents, sameApp, partition);
  w.once('ready-to-show', () => w.show());
  w.on('closed', () => appWindows.delete(id));
  appWindows.set(id, w);
  return w;
}

/** Start an installed app (the daemon gives its address) and show it in its own window. */
async function openAppWindow(id: string): Promise<{ ok: boolean; error?: string }> {
  const world = shown();
  const ports = portsOf(world);
  const token = adminToken(homeOf(world));
  if (!ports || !token) return { ok: false, error: `${NAME} is still starting.` };
  let opened: { url: string; name: string; internet: boolean };
  try {
    const res = await fetch(`http://127.0.0.1:${ports.daemon}/v1/library/${encodeURIComponent(id)}/open`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{}',
      // A bigger app's first start can take minutes.
      signal: AbortSignal.timeout(15 * 60_000),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string } & Partial<typeof opened>;
    if (!res.ok || !body.url) return { ok: false, error: body.error ?? `It didn't open (${res.status}).` };
    opened = { url: body.url, name: body.name ?? id, internet: !!body.internet };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  const url = new URL(opened.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1')
    return { ok: false, error: 'Not an app address.' };
  // The first world keeps its windows' old names (and their sign-ins); another project its own.
  const key = !world || world.legacy ? id : `${world.id}-${id}`;
  let w = appWindows.get(key);
  if (w && !w.isDestroyed()) {
    if (new URL(w.webContents.getURL() || 'about:blank').host !== url.host) void w.loadURL(opened.url);
    w.show();
    w.focus();
    return { ok: true };
  }
  w = createAppWindow(key, opened.name, url, opened.internet);
  try {
    await w.loadURL(opened.url);
  } catch (err) {
    w.show();
    return { ok: false, error: (err as Error).message };
  }
  return { ok: true };
}

// ── Several companies: what the page's switcher may ask (only the world's own window) ──

const WORLD_ID = /^[a-z0-9]{6}$/;
const fromWindow = (event: { sender: WebContents }) => !!win && event.sender === win.webContents;
const cleanName = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 60) : '');

/** Where a new project's vault goes: next to the first world's (or where vaults go here). */
function vaultBase(): string {
  if (process.env.OFFIVELLE_VAULT) return dirname(process.env.OFFIVELLE_VAULT);
  try {
    const known = readFileSync(join(offivelleHome(), 'runtime', 'vault-path'), 'utf8').trim();
    if (known) return dirname(known);
  } catch {
    // the first world never chose one: the daemon's own rule
  }
  return app.isPackaged ? homedir() : join(homedir(), 'Documents');
}

/** The companies and projects for the switcher: names and states, never a path or a key. */
function worldsList() {
  if (!registry) return { active: null, companies: [] };
  return {
    active: registry.active,
    companies: grouped(registry).map((g) => ({
      id: g.company.id,
      name: g.company.name,
      projects: g.worlds.map((w) => ({
        id: w.id,
        name: w.project,
        first: !!w.legacy,
        status: w.legacy ? 'running' : others.status(w.id),
      })),
    })),
  };
}

ipcMain.handle('offivelle:worlds', (event) => (fromWindow(event) ? worldsList() : null));

ipcMain.handle('offivelle:worlds-open', async (event, id: unknown) => {
  if (!fromWindow(event) || typeof id !== 'string' || !WORLD_ID.test(id)) return false;
  if (!registry?.worlds.some((w) => w.id === id)) return false;
  await switchTo(id);
  return true;
});

/**
 * A new project: in an existing company (`companyId`) or a new one (`company`). Its folder and
 * vault are made, its daemon starts, and the window shows its first-run setup.
 */
ipcMain.handle('offivelle:worlds-add', async (event, input: unknown) => {
  if (!fromWindow(event) || !registry) return { ok: false, error: 'Not allowed.' };
  const { company, companyId, project } = (input ?? {}) as Record<string, unknown>;
  try {
    const made = addWorld(registry, {
      company:
        typeof companyId === 'string' && WORLD_ID.test(companyId)
          ? { id: companyId }
          : { name: cleanName(company) },
      project: cleanName(project),
      homeBase: offivelleHome(),
      vaultBase: vaultBase(),
    });
    const home = made.world.home as string;
    mkdirSync(join(home, 'runtime'), { recursive: true, mode: 0o700 });
    writeFileSync(
      join(home, 'runtime', 'world.json'),
      `${JSON.stringify({ id: made.world.id, company: made.company.name, project: made.world.project }, null, 2)}\n`,
      { mode: 0o600 },
    );
    // The owner's answers about usage counts and crash reports hold for every project.
    for (const name of ['usage.json', 'crash-reports.json']) {
      const from = join(offivelleHome(), 'runtime', name);
      if (existsSync(from)) copyFileSync(from, join(home, 'runtime', name));
    }
    registry = made.reg;
    saveWorlds();
    log(`[${made.world.id}] new project: ${made.company.name} · ${made.world.project}`);
    void switchTo(made.world.id);
    return { ok: true, id: made.world.id };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
});

ipcMain.handle('offivelle:worlds-pause', async (event, id: unknown) => {
  if (!fromWindow(event) || typeof id !== 'string' || !WORLD_ID.test(id)) return false;
  if (registry?.active === id || registry?.worlds.find((w) => w.id === id)?.legacy) return false;
  await pauseWorld(id);
  return true;
});

ipcMain.handle('offivelle:worlds-resume', (event, id: unknown) => {
  if (!fromWindow(event) || typeof id !== 'string' || !WORLD_ID.test(id)) return false;
  resumeWorld(id);
  return true;
});

/** Renames a company (every one of its projects is told) or a project. */
ipcMain.handle('offivelle:worlds-rename', (event, id: unknown, names: unknown) => {
  if (!fromWindow(event) || !registry || typeof id !== 'string' || !WORLD_ID.test(id)) return false;
  const { company, project } = (names ?? {}) as Record<string, unknown>;
  const w = registry.worlds.find((x) => x.id === id);
  if (!w) return false;
  const newCompany = cleanName(company);
  const newProject = cleanName(project);
  registry = {
    ...registry,
    companies: registry.companies.map((c) =>
      c.id === w.companyId && newCompany ? { ...c, name: newCompany } : c,
    ),
    worlds: registry.worlds.map((x) => (x.id === id && newProject ? { ...x, project: newProject } : x)),
  };
  saveWorlds();
  if (newCompany)
    for (const x of registry.worlds.filter((x) => x.companyId === w.companyId))
      void call('PATCH', '/v1/company', { name: newCompany }, x);
  void refreshTray();
  win?.webContents.send('offivelle:worlds-changed');
  return true;
});

/** Library → Open: only the world's own window may ask. */
ipcMain.handle('offivelle:app-open', (event, id: unknown) => {
  if (!win || event.sender !== win.webContents) return { ok: false, error: 'Not allowed.' };
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,300}$/.test(id))
    return { ok: false, error: 'Not an app.' };
  return openAppWindow(id);
});

/** Dictation (the chat's mic): macOS's own, on the focused message box. */
ipcMain.handle('offivelle:dictate', () => {
  if (process.platform !== 'darwin') return false;
  win?.webContents.focus();
  Menu.sendActionToFirstResponder('startDictation:');
  return true;
});

/** The on-device speech helper (native/speech.swift), unpacked from the app archive. */
function speechHelper(): string {
  return join(__dirname.replace(/app\.asar$/, 'app.asar.unpacked'), 'native', 'offivelle-speech');
}
let listening: ChildProcess | null = null;
ipcMain.handle(
  'offivelle:speech-available',
  () => process.platform === 'darwin' && existsSync(speechHelper()),
);
/** Speak: listen for one thing said; partial and final words go to the page as they come. */
ipcMain.handle('offivelle:speech-start', (_e, lang: unknown) => {
  listening?.kill();
  const child = spawn(speechHelper(), [typeof lang === 'string' ? lang.replace(/[^\w-]/g, '') : 'en-US'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  listening = child;
  let buffer = '';
  child.stdout?.on('data', (d: Buffer) => {
    buffer += d.toString();
    let nl = buffer.indexOf('\n');
    while (nl >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf('\n');
      if (!line) continue;
      try {
        win?.webContents.send('offivelle:speech', JSON.parse(line));
      } catch {
        log(`speech: ${line}`);
      }
    }
  });
  child.stderr?.on('data', (d: Buffer) => log(`speech: ${d.toString().trimEnd()}`));
  child.on('error', (err) =>
    win?.webContents.send('offivelle:speech', { type: 'error', message: err.message }),
  );
  child.on('exit', () => {
    if (listening === child) listening = null;
  });
});
ipcMain.handle('offivelle:speech-stop', () => {
  listening?.stdin?.write('stop\n');
});

/**
 * The natural voice for conversations (native/voice): hears the owner with echo cancelling, so
 * they can talk over an agent, and speaks replies in Kokoro voices, on this Mac. One process while
 * a conversation is open. Apple silicon and macOS 14+ only; elsewhere Speak works as before.
 */
function voiceHelper(): string {
  return join(__dirname.replace(/app\.asar$/, 'app.asar.unpacked'), 'native', 'offivelle-voice');
}
let talking: ChildProcess | null = null;
const toVoice = (command: object) => talking?.stdin?.write(`${JSON.stringify(command)}\n`);
const VOICE_ID = /^[a-z]{2}_[a-z]+$/;
ipcMain.handle(
  'offivelle:voice-available',
  // Darwin 23 is macOS 14.
  () =>
    process.platform === 'darwin' &&
    process.arch === 'arm64' &&
    Number(release().split('.')[0]) >= 23 &&
    existsSync(voiceHelper()),
);
/** Opens the conversation: loads the models (downloading them the first time) and listens. */
ipcMain.handle('offivelle:voice-start', (_e, voices: unknown) => {
  if (!talking) {
    const child = spawn(voiceHelper(), [], { stdio: ['pipe', 'pipe', 'pipe'] });
    talking = child;
    let buffer = '';
    child.stdout?.on('data', (d: Buffer) => {
      buffer += d.toString();
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf('\n');
        if (!line) continue;
        try {
          win?.webContents.send('offivelle:voice', JSON.parse(line));
        } catch {
          log(`voice: ${line}`);
        }
      }
    });
    child.stderr?.on('data', (d: Buffer) => log(`voice: ${d.toString().trimEnd()}`));
    child.stdin?.on('error', () => {});
    child.on('error', (err) =>
      win?.webContents.send('offivelle:voice', { type: 'error', message: err.message, fatal: true }),
    );
    child.on('exit', (code) => {
      if (talking !== child) return;
      talking = null;
      win?.webContents.send('offivelle:voice', { type: 'exit', code });
    });
  }
  const list = Array.isArray(voices) ? voices.filter((v) => typeof v === 'string' && VOICE_ID.test(v)) : [];
  toVoice({ cmd: 'listen' });
  toVoice({ cmd: 'prepare', dir: join(offivelleHome(), 'models', 'voice'), voices: list.slice(0, 8) });
});
/** One sentence to say, stop saying, or stop/start listening; nothing else reaches the helper. */
ipcMain.handle('offivelle:voice-send', (_e, command: unknown) => {
  const c = command as { cmd?: unknown; id?: unknown; text?: unknown; voice?: unknown; speed?: unknown };
  if (c?.cmd === 'hush' || c?.cmd === 'listen' || c?.cmd === 'pause') return void toVoice({ cmd: c.cmd });
  if (c?.cmd !== 'say' || typeof c.text !== 'string' || !c.text.trim()) return;
  toVoice({
    cmd: 'say',
    id: typeof c.id === 'string' ? c.id.slice(0, 60) : '',
    text: c.text.slice(0, 2000),
    ...(typeof c.voice === 'string' && VOICE_ID.test(c.voice) ? { voice: c.voice } : {}),
    speed: typeof c.speed === 'number' && c.speed >= 0.5 && c.speed <= 2 ? c.speed : 1,
  });
});
/** "Hear it": one sentence in a voice (choosing an agent's voice). A new one stops the last. */
let previewing: ChildProcess | null = null;
ipcMain.handle('offivelle:voice-preview', (_e, voice: unknown, text: unknown) => {
  if (typeof voice !== 'string' || !VOICE_ID.test(voice) || typeof text !== 'string' || !text.trim())
    return false;
  previewing?.kill();
  const child = spawn(
    voiceHelper(),
    ['--say', text.slice(0, 200), '--voice', voice, '--models', join(offivelleHome(), 'models', 'voice')],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  previewing = child;
  child.stderr?.on('data', (d: Buffer) => log(`voice: ${d.toString().trimEnd()}`));
  let out = '';
  child.stdout?.on('data', (d: Buffer) => {
    out += d.toString();
  });
  return new Promise<boolean>((resolve) => {
    child.on('error', () => resolve(false));
    child.on('exit', (code) => {
      if (previewing === child) previewing = null;
      resolve(code === 0 && out.includes('"said"'));
    });
  });
});
ipcMain.handle('offivelle:voice-stop', () => {
  const child = talking;
  if (!child) return;
  toVoice({ cmd: 'quit' });
  setTimeout(() => {
    if (child.exitCode === null) child.kill();
  }, 2000).unref();
});

/** The menu bar: Offivelle Bots → Settings… (⌘,) opens the world's Settings; the usual Edit/View/Window. */
function setMenu() {
  const openSettings = () => {
    showWindow();
    win?.webContents.send('offivelle:open-settings');
  };
  const mac = process.platform === 'darwin';
  const settings: MenuItemConstructorOptions = {
    label: 'Settings…',
    accelerator: 'CmdOrCtrl+,',
    click: openSettings,
  };
  const template: MenuItemConstructorOptions[] = [
    // A Mac has the app's own menu (About, Services, Hide…). Windows and Linux have no such
    // menu: there Settings and Quit are under File, and About is under Help.
    mac
      ? {
          label: NAME,
          submenu: [
            { role: 'about', label: `About ${NAME}` },
            { type: 'separator' },
            settings,
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit', label: `Quit ${NAME}` },
          ],
        }
      : {
          label: 'File',
          submenu: [
            settings,
            { type: 'separator' },
            { role: 'quit', label: `Quit ${NAME}`, accelerator: 'CmdOrCtrl+Q' },
          ],
        },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        ...(app.isPackaged ? [] : ([{ role: 'toggleDevTools' }] as MenuItemConstructorOptions[])),
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: `${NAME} Help`, click: () => void shell.openExternal('https://offivelle.com/help') },
        {
          label: 'Report a Problem or Send an Idea…',
          click: () => {
            showWindow();
            win?.webContents.send('offivelle:open-report');
          },
        },
        { type: 'separator' },
        { label: 'Show the Log', click: () => void shell.showItemInFolder(logFile()) },
        { label: 'Privacy', click: () => void shell.openExternal('https://offivelle.com/privacy.html') },
        ...(mac
          ? []
          : ([
              { type: 'separator' },
              { role: 'about', label: `About ${NAME}` },
            ] as MenuItemConstructorOptions[])),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('before-quit', (event) => {
    quitting = true;
    listening?.kill();
    talking?.kill();
    // The daemon is asked to close (it records turns in progress as interrupted and stops the
    // CLIs it started) and the app waits a moment for it, instead of cutting it off.
    if ((daemon && !daemonClosed) || others.anyRunning()) {
      event.preventDefault();
      void Promise.all([closeDaemon(), others.stopAll()]).then(() => app.quit());
    }
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  void app.whenReady().then(async () => {
    app.setName(NAME);
    // Windows shows notifications under this name only when the app says which installed app it
    // is (the same id the installer gives its shortcut).
    if (process.platform === 'win32') app.setAppUserModelId('com.theorist.offivelle');
    setMenu();
    // A new accent color in System Settings reaches the world right away.
    if (process.platform === 'darwin') {
      systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', () =>
        win?.webContents.send('offivelle:accent-changed', accentColor()),
      );
    }
    // Started from Downloads or straight from the disk image: offer once to move into Applications
    // (only there can it update itself). A yes moves the app and starts it again from there.
    if (
      offerMove({
        packaged: app.isPackaged,
        platform: process.platform,
        inApplications: process.platform === 'darwin' && app.isInApplicationsFolder(),
        path: app.getAppPath(),
        asked: !!readPrefs().moveAsked,
        unattended: !!process.env.OFFIVELLE_SMOKE,
      })
    ) {
      const { response } = await dialog.showMessageBox({
        type: 'question',
        message: `Move ${NAME} to your Applications folder?`,
        detail:
          'It is running from another place (for example Downloads). In Applications it can update itself and open when your Mac starts.',
        buttons: ['Move to Applications', 'Not now'],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) {
        try {
          // On success the app quits here and starts again from Applications.
          if (app.moveToApplicationsFolder()) return;
        } catch (err) {
          log(`move to Applications: ${(err as Error).message}`);
        }
      } else writePrefs({ ...readPrefs(), moveAsked: true });
    }
    createWindow();
    createTray();
    const first = Number(process.env.OFFIVELLE_DAEMON_PORT) || 7430;
    const [path, chosen] = await Promise.all([loginPath(), choosePorts(healthy, undefined, first)]);
    daemonPath = path;
    ports = chosen;
    rememberPorts(chosen);
    if (!chosen.attach) await startDaemon(chosen, path);
    else log(`using the Offivelle Bots already running on ${chosen.daemon}/${chosen.web}`);
    // The owner may be reading the backup question for a while; the wait starts over until answered.
    let up = await waitHealthy(() => ports?.daemon ?? chosen.daemon);
    while (!up && backupOffered && !quitting) up = await waitHealthy(() => ports?.daemon ?? chosen.daemon);
    if (!up && quitting) return; // the owner chose to quit at the backup question
    if (!up) {
      // A smoke test has nobody to click the dialog: the log says why, and the test fails now.
      if (process.env.OFFIVELLE_SMOKE) {
        log(`smoke test: the daemon didn't answer on ${ports?.daemon ?? chosen.daemon} within 30 s`);
        app.exit(1);
        return;
      }
      await dialog.showMessageBox({
        type: 'error',
        message: `${NAME} couldn't start`,
        detail: `The log may say why: ${logFile()}`,
      });
      app.quit();
      return;
    }
    try {
      registry = loadRegistry(worldsFile()) ?? adoptLegacy();
    } catch (err) {
      log(`worlds.json: ${(err as Error).message}`);
      registry = adoptLegacy();
    }
    saveWorlds();
    if (ports) rememberPorts(ports);
    // Every other project starts too, one after another (they all keep working).
    const rest = registry.worlds.filter((w) => !w.legacy && !w.paused);
    void (async () => {
      for (const w of rest) {
        await portsFreed(w);
        others.start(w);
        await new Promise((r) => setTimeout(r, 1500));
      }
    })();
    const showing = shown();
    if (showing && !showing.legacy) await switchTo(showing.id);
    else await openWorld();
    worldOpen = true;
    void refreshTray();
    // Smoke test (CI, release checks): open the world, save a picture of the window, quit.
    const smoke = process.env.OFFIVELLE_SMOKE;
    if (smoke) {
      const wait = Number(process.env.OFFIVELLE_SMOKE_WAIT) || 8000;
      // OFFIVELLE_SMOKE_ROOM: look at one room in the picture (to check what its desks' monitors show).
      const room = process.env.OFFIVELLE_SMOKE_ROOM;
      if (room && /^[\w-]+$/.test(room)) {
        setTimeout(
          () =>
            void win?.webContents
              .executeJavaScript(
                // A key press first: it ends the idle camera tour, which would otherwise wander off.
                `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })); setTimeout(() => window.__world?.store.setState((s) => ({ focusRoomId: ${JSON.stringify(room)}, camera: 'free', autopilot: false, dialog: null, selectedAgentId: null, cameraNonce: s.cameraNonce + 1 })), 400)`,
              )
              .catch(() => undefined),
          Math.max(0, wait - 9000),
        );
      }
      setTimeout(() => {
        void (async () => {
          // What the window itself says: connected to its service, which view, any error it kept.
          const seen = await win?.webContents
            .executeJavaScript(
              // (`noBox`: why this computer cannot run tools in the safety box, or null when it can.)
              `fetch('/v1/library', { credentials: 'same-origin' }).then((r) => r.json()).then((l) => l.noBox ?? null, () => 'not asked').then((noBox) => JSON.stringify({ connection: window.__world ? window.__world.store.getState().connection : 'no app', errors: window.__world ? window.__world.errors().length : -1, view: document.querySelector('.app.view-chat') ? 'chat' : 'office', drawing: !!document.querySelector('canvas'), noBox, text: document.body.innerText.slice(0, 300) }))`,
            )
            .catch((err: Error) => JSON.stringify({ connection: 'no answer', error: err.message }));
          try {
            writeFileSync(`${smoke}.json`, `${seen ?? '{"connection":"no window"}'}\n`);
            const image = await win?.capturePage();
            if (image) writeFileSync(smoke, image.toPNG());
          } catch (err) {
            log(`smoke test: ${(err as Error).message}`);
          }
          app.quit();
        })();
      }, wait);
    }
    void startUpdates();
  });
}
