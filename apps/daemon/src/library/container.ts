import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { paths } from '@offivelle/runtime';
import { fetchFile } from './fetch.ts';

/**
 * Apple's own container tool (github.com/apple/container, Apache-2.0) for the bigger apps —
 * the ones that need a database server or a Linux program. Each app runs in its own small
 * Linux machine, from an image pinned by its digest.
 *
 * It isn't on a Mac by default. Installing it is the owner's click: Offivelle Bots downloads Apple's
 * signed installer (pinned by its sha256), checks Apple's signature and notarization, and then
 * macOS itself asks for the Mac password (an administrator's OK) — Offivelle Bots never sees it.
 * Needs a Mac with Apple silicon and macOS 26 or later.
 */

export const CONTAINER_TOOL = {
  version: '1.5.0',
  url: 'https://github.com/apple/container/releases/download/1.5.0/container-1.5.0-installer-signed.pkg',
  sha256: 'a24808cb202318fa1c3bbee0c6c6887fe1225fe899d7b687a0ddd939bd6573f8',
  /** Apple's Developer ID team for the tool's installer (pkgutil --check-signature). */
  team: 'UPBK2H6LZM',
} as const;

/** What the plan says when the tool isn't installed yet (the owner's exact words to read). */
export const NEEDS_TOOL = "Uses Apple's free container tool; installing it asks for your Mac password once";

export type ToolState =
  | 'unsupported'
  | 'missing'
  | 'downloading'
  | 'checking'
  | 'waiting-for-password'
  | 'starting'
  | 'ready'
  | 'error';

export interface ToolStatus {
  state: ToolState;
  /** Plain words for the owner. */
  detail: string;
  version?: string;
}

/** How commands run (tests swap in a fake). */
export type Exec = (
  file: string,
  args: string[],
  opts?: { timeout?: number },
) => Promise<{ stdout: string; stderr: string }>;

const execFileP = promisify(execFile);
const realExec: Exec = async (file, args, opts) => {
  const r = await execFileP(file, args, {
    timeout: opts?.timeout ?? 120_000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin' },
  });
  return { stdout: String(r.stdout), stderr: String(r.stderr) };
};

/** The macOS dialog that asks for the Mac password, then runs Apple's installer. */
export function adminInstallScript(pkg: string): string {
  // AppleScript string: backslashes and quotes escaped; the shell gets it via "quoted form of".
  const s = pkg.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return [
    `do shell script "/usr/sbin/installer -pkg " & quoted form of "${s}" & " -target /"`,
    'with administrator privileges',
    `with prompt "Offivelle Bots is installing Apple's free container tool for your bigger apps."`,
  ].join(' ');
}

export class ContainerTool {
  private job?: Promise<void>;
  private last: ToolStatus | undefined;

  constructor(
    private readonly exec: Exec = realExec,
    private readonly download: (url: string, sha256: string, dest: string) => Promise<number> = fetchFile,
  ) {}

  /** The `container` program (OFFIVELLE_CONTAINER_BIN for tests). */
  bin(): string {
    return process.env.OFFIVELLE_CONTAINER_BIN ?? '/usr/local/bin/container';
  }

  /** Apple silicon and macOS 26 (Darwin 25) or later. */
  supported(): boolean {
    if (process.env.OFFIVELLE_CONTAINER_BIN) return true;
    const darwin = Number(release().split('.')[0]);
    return process.platform === 'darwin' && process.arch === 'arm64' && darwin >= 25;
  }

  installed(): boolean {
    return existsSync(this.bin());
  }

  /** Run the tool (it is Apple's own program; each app is boxed in its own Linux machine). */
  run(args: string[], timeout = 120_000): Promise<{ stdout: string; stderr: string }> {
    return this.exec(this.bin(), args, { timeout });
  }

  /** Where things stand, in plain words. */
  async status(): Promise<ToolStatus> {
    if (this.job && this.last) return this.last;
    if (!this.supported())
      return {
        state: 'unsupported',
        detail: 'Bigger apps need a Mac with Apple silicon and macOS 26 or later.',
      };
    if (!this.installed())
      return this.last?.state === 'error' ? this.last : { state: 'missing', detail: `${NEEDS_TOOL}.` };
    try {
      await this.run(['system', 'status'], 20_000);
      return { state: 'ready', detail: "Apple's container tool is ready.", version: await this.version() };
    } catch {
      return {
        state: 'starting',
        detail: "Apple's container tool is installed; it starts the first time a bigger app opens.",
      };
    }
  }

  private async version(): Promise<string | undefined> {
    try {
      const { stdout } = await this.run(['--version'], 10_000);
      return /(\d+\.\d+\.\d+)/.exec(stdout)?.[1];
    } catch {
      return undefined;
    }
  }

  /** Make sure its services run (the first time it also fetches its Linux kernel, from Apple's settings). */
  async ensureRunning(): Promise<void> {
    if (!this.supported())
      throw new Error('Bigger apps need a Mac with Apple silicon and macOS 26 or later.');
    if (!this.installed()) throw new Error(`${NEEDS_TOOL} — install it from the Library first.`);
    try {
      await this.run(['system', 'status'], 20_000);
    } catch {
      await this.run(['system', 'start', '--enable-kernel-install'], 600_000);
    }
  }

  /**
   * The owner's click: download Apple's installer, check it, and let macOS ask for the password.
   * Runs in the background; `status()` tells how it goes.
   */
  install(): ToolStatus {
    if (this.job && this.last) return this.last;
    if (!this.supported())
      return {
        state: 'unsupported',
        detail: 'Bigger apps need a Mac with Apple silicon and macOS 26 or later.',
      };
    if (this.installed() && this.last?.state !== 'error') {
      this.job = this.startServices().finally(() => {
        this.job = undefined;
      });
      return this.last ?? { state: 'starting', detail: 'Starting it…' };
    }
    this.set('downloading', `Downloading Apple's installer (${CONTAINER_TOOL.version}, about 120 MB)…`);
    this.job = this.installNow().finally(() => {
      this.job = undefined;
    });
    return this.last as ToolStatus;
  }

  private set(state: ToolState, detail: string) {
    this.last = { state, detail };
  }

  private async installNow(): Promise<void> {
    const dir = join(paths().home, 'runtimes', 'container-installer');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const pkg = join(dir, `container-${CONTAINER_TOOL.version}.pkg`);
    try {
      await this.download(CONTAINER_TOOL.url, CONTAINER_TOOL.sha256, pkg);
      this.set('checking', "Checking Apple's signature…");
      await this.checkSignature(pkg);
      this.set('waiting-for-password', 'macOS is asking for your Mac password (an administrator’s OK)…');
      try {
        await this.exec('/usr/bin/osascript', ['-e', adminInstallScript(pkg)], { timeout: 900_000 });
      } catch (err) {
        const text = String((err as { stderr?: string }).stderr ?? (err as Error).message);
        throw new Error(
          /-128|cancel/i.test(text)
            ? 'You cancelled the password prompt — nothing was installed.'
            : `Apple's installer didn't finish: ${text.trim().slice(0, 200)}`,
        );
      }
      if (!this.installed())
        throw new Error("Apple's installer finished, but the container tool isn't there.");
      await this.startServices();
    } catch (err) {
      this.set('error', (err as Error).message.slice(0, 300));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  private async startServices(): Promise<void> {
    this.set('starting', 'Starting the container tool (the first time it fetches its Linux kernel)…');
    try {
      await this.ensureRunning();
      this.last = {
        state: 'ready',
        detail: "Apple's container tool is ready.",
        version: await this.version(),
      };
    } catch (err) {
      this.set('error', `The container tool didn't start: ${(err as Error).message.slice(0, 200)}`);
    }
  }

  /** Apple's Developer ID signature, notarized, from the tool's own team. */
  async checkSignature(pkg: string): Promise<void> {
    const { stdout } = await this.exec('/usr/sbin/pkgutil', ['--check-signature', pkg], { timeout: 60_000 });
    const signed = /Status: signed by a developer certificate issued by Apple for distribution/.test(stdout);
    const notarized = /Notarization: trusted by the Apple notary service/.test(stdout);
    const team =
      stdout.includes(`Developer ID Installer: Apple Inc.`) && stdout.includes(`(${CONTAINER_TOOL.team})`);
    if (!signed || !notarized || !team)
      throw new Error("The installer isn't signed and notarized by Apple — Offivelle Bots won't run it.");
  }

  /** For tests: forget a finished install's result. */
  reset(): void {
    this.last = undefined;
  }

  /** Wait for a running install (tests). */
  async settle(): Promise<void> {
    await this.job;
  }
}
