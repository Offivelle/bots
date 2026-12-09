import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { childPath, here, lanEnabled, lanHosts, paths, WEB_PORT } from '@offivelle/runtime';
import { allowHost, forgetHost } from './security.ts';

/**
 * Offivelle Bots on the owner's phone (Settings → Phone). Off until the owner turns it on; the
 * sign-in token protects it either way.
 * - Wi-Fi: the app also answers on this Mac's home-network addresses (plain http, so the phone
 *   can't install it as an app or get notifications).
 * - Tailscale: the owner's own private network gives this Mac an https name
 *   (<mac>.<tailnet>.ts.net) that only their devices can reach, from anywhere. Tailscale's
 *   `serve` forwards it to this Mac; with https the phone can install the app and get
 *   notifications.
 * The links (QR codes) sign a phone in with a one-time code, never with the Mac's own key: each
 * phone gets its own key, which the owner can sign out (devices.ts).
 */

export type TailscaleState = 'missing' | 'stopped' | 'ready' | 'on';

export interface PhoneStatus {
  /** Started from the source (`pnpm dev`): the page comes from Vite, so Wi-Fi needs `pnpm dev:phone`. */
  dev: boolean;
  wifi: { on: boolean; urls: string[] };
  tailscale: { state: TailscaleState; name?: string; url?: string; error?: string };
  /** Phones that get notifications. */
  push: { devices: number };
}

interface Saved {
  wifi: boolean;
  tailscale: boolean;
}

type Run = (cmd: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;

const defaultRun: Run = (cmd, args) =>
  new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: 15_000, env: { ...process.env, PATH: childPath() } },
      (err, stdout, stderr) => {
        if (err) reject(Object.assign(err, { stdout: String(stdout), stderr: String(stderr) }));
        else resolve({ stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });

/** Tailscale's command line: on the PATH, or inside the Mac app. */
function tailscaleCli(): string | null {
  for (const dir of childPath().split(':'))
    if (dir && existsSync(join(dir, 'tailscale'))) return join(dir, 'tailscale');
  const app = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
  return existsSync(app) ? app : null;
}

/** A short, safe line from a failed command (never the whole output). */
const why = (err: unknown) =>
  String((err as { stderr?: string }).stderr || (err as Error).message || err)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);

/** This Mac's addresses on the home network, with the sign-in part. */
export function wifiUrls(signIn: string): string[] {
  return lanHosts().map((h) => `http://${h}:${WEB_PORT}/${signIn}`);
}

/**
 * Tailscale's HTTPS port for this world: 443 for the first world; the desktop app gives every
 * other world on this computer its own (they all share one Tailscale name).
 */
const HTTPS_PORT = Number(process.env.OFFIVELLE_PHONE_HTTPS_PORT) || 443;
const tsHost = (name: string) => (HTTPS_PORT === 443 ? name : `${name}:${HTTPS_PORT}`);

export class Phone {
  private readonly file = join(paths().home, 'phone.json');
  private saved: Saved;
  private listen: ((host: string) => Promise<Server>) | null = null;
  private servers: Server[] = [];
  private wifiHosts: string[] = [];
  private tsName: string | null = null;

  constructor(
    /** The sign-in part of a link, e.g. "?pair=<one-time code>". */
    private readonly signIn: () => string,
    private readonly devices: () => number = () => 0,
    private readonly run: Run = defaultRun,
    private readonly cli: () => string | null = tailscaleCli,
  ) {
    this.saved = this.load();
  }

  private load(): Saved {
    try {
      const s = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Saved>;
      return { wifi: !!s.wifi, tailscale: !!s.tailscale };
    } catch {
      return { wifi: false, tailscale: false };
    }
  }

  private save() {
    writeFileSync(this.file, JSON.stringify(this.saved, null, 2), { mode: 0o600 });
  }

  /** The app's own web server (the Mac app, `pnpm start`): Wi-Fi can be switched while it runs. */
  attach(listen: (host: string) => Promise<Server>): void {
    this.listen = listen;
  }

  /** On start: whatever the owner had on stays on. */
  async start(): Promise<void> {
    if (this.saved.wifi && this.listen) await this.openWifi().catch(() => undefined);
    if (this.saved.tailscale) {
      const ts = await this.tailscale();
      if (ts.state === 'on' && ts.name) this.allowTailscale(ts.name);
    }
  }

  async status(): Promise<PhoneStatus> {
    const dev = !this.listen;
    const wifiOn = dev ? lanEnabled() : this.servers.length > 0;
    return {
      dev,
      wifi: { on: wifiOn, urls: wifiOn ? wifiUrls(this.signIn()) : [] },
      tailscale: await this.tailscale(),
      push: { devices: this.devices() },
    };
  }

  async setWifi(on: boolean): Promise<void> {
    if (!this.listen) throw new Error('Started from the source: use `pnpm dev:phone` for Wi-Fi.');
    this.saved.wifi = on;
    this.save();
    if (on) await this.openWifi();
    else await this.closeWifi();
  }

  async setTailscale(on: boolean): Promise<PhoneStatus['tailscale']> {
    const cli = this.cli();
    if (!cli) throw new Error(here('Tailscale isn’t installed on this Mac.'));
    if (on) {
      const before = await this.tailscale();
      if (before.state === 'stopped') throw new Error(here('Open Tailscale on this Mac and sign in first.'));
      try {
        await this.run(cli, ['serve', '--bg', `--https=${HTTPS_PORT}`, `http://127.0.0.1:${WEB_PORT}`]);
      } catch (err) {
        throw new Error(`Tailscale said: ${why(err)}`);
      }
    } else {
      await this.run(cli, ['serve', `--https=${HTTPS_PORT}`, 'off']).catch(() => undefined);
      if (this.tsName) forgetHost(this.tsName);
      this.tsName = null;
    }
    this.saved.tailscale = on;
    this.save();
    const after = await this.tailscale();
    if (on && after.state === 'on' && after.name) this.allowTailscale(after.name);
    return after;
  }

  private allowTailscale(name: string) {
    this.tsName = tsHost(name);
    allowHost(this.tsName, true);
  }

  /** Where Tailscale is at on this Mac, and whether it forwards to Offivelle Bots. */
  private async tailscale(): Promise<PhoneStatus['tailscale']> {
    const cli = this.cli();
    if (!cli) return { state: 'missing' };
    let name: string | undefined;
    try {
      const st = JSON.parse((await this.run(cli, ['status', '--json'])).stdout) as {
        BackendState?: string;
        Self?: { DNSName?: string };
      };
      name = st.Self?.DNSName?.replace(/\.$/, '') || undefined;
      if (st.BackendState !== 'Running' || !name) return { state: 'stopped' };
    } catch {
      return { state: 'stopped' };
    }
    try {
      const serve = (await this.run(cli, ['serve', 'status', '--json'])).stdout;
      const ours = serve.includes(`127.0.0.1:${WEB_PORT}`) || serve.includes(`localhost:${WEB_PORT}`);
      if (ours) return { state: 'on', name, url: `https://${tsHost(name)}/${this.signIn()}` };
    } catch {
      // no serve config yet
    }
    return { state: 'ready', name };
  }

  private async openWifi() {
    await this.closeWifi();
    const listen = this.listen;
    if (!listen) return;
    // Each home-network address of this Mac (not 0.0.0.0, which the loopback server already shares).
    const ips = lanHosts().filter((h) => /^\d+\.\d+\.\d+\.\d+$/.test(h));
    for (const ip of ips) {
      try {
        this.servers.push(await listen(ip));
      } catch {
        // that address went away; the others still work
      }
    }
    this.wifiHosts = lanHosts().map((h) => `${h}:${WEB_PORT}`);
    for (const h of this.wifiHosts) allowHost(h);
  }

  private async closeWifi() {
    for (const s of this.servers) await new Promise((r) => s.close(() => r(null)));
    this.servers = [];
    for (const h of this.wifiHosts) forgetHost(h);
    this.wifiHosts = [];
  }

  async close(): Promise<void> {
    await this.closeWifi();
  }
}
