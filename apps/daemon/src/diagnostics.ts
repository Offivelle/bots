import { arch, cpus, homedir, platform, release, totalmem, userInfo } from 'node:os';
import type { WorldState } from '@offivelle/protocol';

/**
 * What the app knows about itself, for a problem report: enough to find a bug, nothing private.
 *
 * Built from a list of things that are allowed in (versions, counts, yes/no answers), never by
 * taking everything and removing secrets. It holds no chat, task, note or file text, no names of
 * people or companies, no addresses, tokens or keys. Free text that does go in (error messages,
 * log lines) passes through redact().
 */
export interface Diagnostics {
  made: string;
  app: { version: string; packaged: boolean; platform: string; arch: string; os: string; node: string };
  computer: { cpu: string; cores: number; memoryGb: number };
  ai: {
    claude: { installed: boolean; version?: string; signedIn?: boolean; plan?: string };
    codex: { installed: boolean; version?: string; signedIn?: string };
    local: { installed: boolean; running: boolean; models: number };
  };
  company: {
    events: number;
    agents: number;
    agentsByBrain: Record<string, number>;
    tasks: Record<string, number>;
    waitingApprovals: number;
    apps: Record<string, number>;
    automations: number;
    onboarded: boolean;
    paused: boolean;
    stopped: boolean;
  };
  /** Things that went wrong inside the daemon recently (see notes.ts). */
  notes: Array<{ at: string; area: string; message: string }>;
}

const HOME = (() => {
  try {
    return homedir();
  } catch {
    return '';
  }
})();
const USER = (() => {
  try {
    return userInfo().username;
  } catch {
    return '';
  }
})();

/**
 * Takes what could identify the person or open their accounts out of a line of free text:
 * sign-in tokens, keys, bearer headers, e-mail addresses, the home folder and account name, and
 * everything after a `?` in a web address.
 */
export function redact(text: string, home: string = HOME, user: string = USER): string {
  let out = text;
  if (home) out = out.split(home).join('~');
  out = out
    // Web addresses keep where they point, not what was asked of them.
    .replace(/(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/g, '$1?[hidden]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [hidden]')
    // Keys by their well-known beginnings, and anything labelled as a secret.
    .replace(
      /\b(sk|pk|rk|ak|ck|ghp|gho|ghs|github_pat|xox[abprs]|AKIA|AIza)[-_A-Za-z0-9]{12,}/g,
      '[key hidden]',
    )
    .replace(
      /((?:token|secret|password|passwd|api[-_]?key|authorization|cookie)["']?\s*[:=]\s*["']?)(?!Bearer\b|Basic\b|\[)[^\s"',;}]{4,}/gi,
      '$1[hidden]',
    )
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email hidden]');
  if (user && user.length >= 3)
    out = out.replace(new RegExp(`\\b${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), '[user]');
  return out;
}

export interface DiagnosticsSources {
  version: string;
  packaged: boolean;
  state: WorldState;
  seq: number;
  system: {
    claude: { installed: boolean; version?: string; auth?: { loggedIn: boolean; subscriptionType?: string } };
    codex: { installed: boolean; version?: string; auth?: string };
    ollama: { installed: boolean; running: boolean; models: unknown[] };
  };
  notes: Array<{ at: number; area: string; message: string }>;
  now?: Date;
}

function count<T>(items: T[], key: (item: T) => string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    const k = key(item) ?? 'unknown';
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export function buildDiagnostics(src: DiagnosticsSources): Diagnostics {
  const { state, system } = src;
  const agents = Object.values(state.agents).filter((a) => a.kind === 'managed');
  return {
    made: (src.now ?? new Date()).toISOString(),
    app: {
      version: src.version,
      packaged: src.packaged,
      platform: platform(),
      arch: arch(),
      os: release(),
      node: process.versions.node,
    },
    computer: {
      cpu: cpus()[0]?.model.trim() ?? 'unknown',
      cores: cpus().length,
      memoryGb: Math.round(totalmem() / 1024 ** 3),
    },
    ai: {
      claude: {
        installed: system.claude.installed,
        ...(system.claude.version ? { version: system.claude.version } : {}),
        ...(system.claude.auth ? { signedIn: system.claude.auth.loggedIn } : {}),
        ...(system.claude.auth?.subscriptionType ? { plan: system.claude.auth.subscriptionType } : {}),
      },
      codex: {
        installed: system.codex.installed,
        ...(system.codex.version ? { version: system.codex.version } : {}),
        ...(system.codex.auth ? { signedIn: system.codex.auth } : {}),
      },
      local: {
        installed: system.ollama.installed,
        running: system.ollama.running,
        models: system.ollama.models.length,
      },
    },
    company: {
      events: src.seq,
      agents: agents.length,
      agentsByBrain: count(agents, (a) => a.provider),
      tasks: count(Object.values(state.tasks), (t) => t.status),
      waitingApprovals: Object.values(state.approvals).filter((a) => a.status === 'pending').length,
      apps: count(Object.values(state.connections ?? {}), (c) => c.kind),
      automations: Object.keys(state.automations ?? {}).length,
      onboarded: state.company.onboarded === true,
      paused: state.paused === true,
      stopped: state.killswitch === true,
    },
    notes: src.notes.slice(-30).map((n) => ({
      at: new Date(n.at).toISOString(),
      area: n.area,
      message: redact(n.message).slice(0, 400),
    })),
  };
}
