import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, platform } from 'node:os';
import { join } from 'node:path';
import { bandAgents, bandJobs, type UsagePing } from '@offivelle/protocol';
import { packaged, paths, resourcesRoot } from '@offivelle/runtime';
import type { EventLog } from './event-log.ts';

/**
 * Anonymous usage counts, only after the owner says yes. Once a day, at most, one small ping:
 * the app version, the computer type, which AI brains the team uses, and how many agents and
 * finished tasks — in rough bands. Never messages, files, names, keys or paths. The owner sees
 * the exact next ping before deciding, and saying no later deletes what was sent.
 */

interface Saved {
  enabled: boolean;
  /** The owner has answered (yes or no): don't ask again. */
  asked: boolean;
  id?: string;
  /** UTC day of the last ping that arrived. */
  lastDay?: string;
}

const DAY_MS = 86_400_000;
/** Run from source: the repo's version. */
function sourceVersion(): string {
  try {
    return (
      (JSON.parse(readFileSync(join(resourcesRoot(), 'package.json'), 'utf8')) as { version?: string })
        .version ?? '0.0.0'
    );
  } catch {
    return '0.0.0';
  }
}
const today = () => new Date().toISOString().slice(0, 10);

export class Usage {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly log: EventLog,
    private readonly opts: { url?: string; version?: string } = {},
  ) {}

  private file = () => join(paths().runtime, 'usage.json');
  private read(): Saved {
    try {
      return {
        enabled: false,
        asked: false,
        ...(JSON.parse(readFileSync(this.file(), 'utf8')) as Partial<Saved>),
      };
    } catch {
      return { enabled: false, asked: false };
    }
  }
  private write(s: Saved) {
    mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
    writeFileSync(this.file(), JSON.stringify(s), { mode: 0o600 });
  }

  private get url() {
    return this.opts.url ?? process.env.OFFIVELLE_USAGE_URL;
  }

  /** Exactly what the next ping would be (with a placeholder id until the owner says yes). */
  preview(): UsagePing {
    const s = this.read();
    const agents = Object.values(this.log.state.agents).filter((a) => a.kind === 'managed');
    const since = Date.now() - DAY_MS;
    const finished = Object.values(this.log.state.tasks).filter(
      (t) => t.status === 'done' && t.updatedAt >= since,
    ).length;
    const brains = [...new Set(agents.map((a) => a.provider ?? 'claude'))].filter(
      (b): b is UsagePing['brains'][number] => b === 'claude' || b === 'codex' || b === 'ollama',
    );
    return {
      v: 1,
      id: s.id ?? '00000000-0000-4000-8000-000000000000',
      version: (this.opts.version ?? process.env.OFFIVELLE_APP_VERSION ?? sourceVersion()).slice(0, 32),
      app: packaged() ? 'desktop' : 'source',
      os: platform() === 'darwin' ? 'mac' : platform() === 'win32' ? 'windows' : 'linux',
      arch: arch() === 'arm64' ? 'arm64' : 'x64',
      brains: brains.sort(),
      agents: bandAgents(agents.length),
      jobs: bandJobs(finished),
    };
  }

  status() {
    const s = this.read();
    return {
      enabled: s.enabled,
      asked: s.asked,
      preview: this.preview(),
      ...(s.lastDay ? { lastSent: s.lastDay } : {}),
    };
  }

  /**
   * Yes: a fresh random id, and the first ping goes out. No: the id is forgotten here, and the
   * counter is asked to delete everything it got from this install.
   */
  async set(enabled: boolean): Promise<void> {
    const s = this.read();
    if (enabled) {
      this.write({ enabled: true, asked: true, id: s.id ?? randomUUID() });
      await this.sendIfDue();
      return;
    }
    if (s.id && this.url) {
      await fetch(`${this.url.replace(/\/$/, '')}/v1/ping/${s.id}`, {
        method: 'DELETE',
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined);
    }
    this.write({ enabled: false, asked: true });
  }

  /** Send today's ping if the owner said yes and it hasn't gone yet. */
  async sendIfDue(): Promise<boolean> {
    const s = this.read();
    const url = this.url;
    if (!s.enabled || !s.id || !url || s.lastDay === today()) return false;
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}/v1/ping`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(this.preview()),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return false;
      this.write({ ...this.read(), lastDay: today() });
      return true;
    } catch {
      return false;
    }
  }

  /** Check a minute after start, then every few hours (the day rolls over while it runs). */
  start(): void {
    const tick = () => void this.sendIfDue();
    setTimeout(tick, 60_000).unref();
    this.timer = setInterval(tick, 6 * 3_600_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
