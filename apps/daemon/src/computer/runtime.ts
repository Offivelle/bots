import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ContainerTool } from '../library/container.ts';

/**
 * The program that runs a bot's computer: a container program already on this computer.
 * Apple's own (the one Offivelle Bots can install for the bigger apps), Docker, or Podman,
 * in that order. All three understand the few commands used here (run, stop, rm, build, image).
 * Offivelle Bots never installs Docker or Podman itself and never starts them: if none answers,
 * bots simply have no computer and the screen says why.
 */

const run = promisify(execFile);

export interface BoxRuntime {
  kind: 'apple' | 'docker' | 'podman' | 'test';
  /** Its name for the owner. */
  name: string;
  run(args: string[], timeout?: number): Promise<{ stdout: string; stderr: string }>;
  /** Removing a machine by name is spelled differently by Apple's tool. */
  remove(name: string): Promise<void>;
}

const PATH = [
  '/usr/local/bin',
  '/opt/homebrew/bin',
  join(homedir(), '.docker', 'bin'),
  '/usr/bin',
  '/bin',
  '/usr/sbin',
  '/sbin',
].join(':');

function cli(kind: 'docker' | 'podman', name: string): BoxRuntime {
  const call = (args: string[], timeout = 120_000) =>
    run(kind, args, { timeout, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PATH } });
  return {
    kind,
    name,
    run: call,
    remove: async (box) => {
      await call(['rm', '--force', box], 60_000).catch(() => undefined);
    },
  };
}

let cached: { at: number; runtime: BoxRuntime | null } | undefined;

/** The container program to use right now, or null when none answers. Asked again after a minute. */
export async function findRuntime(fresh = false): Promise<BoxRuntime | null> {
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached.runtime;
  const found = await look();
  cached = { at: Date.now(), runtime: found };
  return found;
}

async function look(): Promise<BoxRuntime | null> {
  // Tests: a stand-in program ("node /path/fake-box-runtime.mjs").
  const test = process.env.OFFIVELLE_BOX_RUNTIME;
  if (test === 'none') return null;
  if (test) {
    const [bin = '', ...first] = test.split(' ');
    const call = (args: string[], timeout = 60_000) =>
      run(bin, [...first, ...args], { timeout, maxBuffer: 16 * 1024 * 1024 });
    return {
      kind: 'test',
      name: 'a stand-in',
      run: call,
      remove: async (box) => {
        await call(['rm', '--force', box]).catch(() => undefined);
      },
    };
  }
  const apple = new ContainerTool();
  if (apple.supported() && apple.installed()) {
    return {
      kind: 'apple',
      name: "Apple's container tool",
      run: async (args, timeout) => {
        await apple.ensureRunning();
        return apple.run(args, timeout);
      },
      remove: async (box) => {
        await apple.run(['delete', '--force', box], 60_000).catch(() => undefined);
      },
    };
  }
  for (const [kind, name] of [
    ['docker', 'Docker'],
    ['podman', 'Podman'],
  ] as const) {
    const candidate = cli(kind, name);
    try {
      // Installed is not enough: its background part has to answer.
      await candidate.run(['version', '--format', '{{.Server.Version}}'], 8000);
      return candidate;
    } catch {
      // not installed, or not running
    }
  }
  return null;
}

/** What to tell the owner when no container program answers. */
export const NO_RUNTIME =
  'A bot’s own computer needs a container program on this computer: Apple’s container tool (free; Offivelle Bots can install it from Settings, it asks for your Mac password once), or Docker or Podman if you already use one (it has to be running).';
