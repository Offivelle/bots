import { existsSync } from 'node:fs';
import { arch, homedir, platform } from 'node:os';
import { join } from 'node:path';
import { onPath } from './system.ts';

/**
 * Offivelle Cluster, the makers' sister app: local AI on the person's own Macs with an Apple chip
 * (one Mac, or several linked by a cable). It serves an OpenAI-style API on this Mac at
 * 127.0.0.1:7420 (the reason Offivelle Bots moved to 7430). A bot thinks with it through Codex's
 * "responses" connection (checked with Codex 0.160, 2026-11-30: its older "chat" connection is gone).
 *
 * Its own code still says "Orchard" (its folder, its `orchard` command); both names are looked for.
 */

export const clusterUrl = () =>
  (process.env.OFFIVELLE_CLUSTER_URL ?? 'http://127.0.0.1:7420').replace(/\/+$/, '');

/** Where it can run: a Mac with an Apple chip (tests may say otherwise). */
export function clusterSupported(): boolean {
  if (process.env.OFFIVELLE_CLUSTER_ANY === '1') return true;
  return platform() === 'darwin' && arch() === 'arm64';
}

export interface ClusterModel {
  id: string;
  /** Which of the person's Macs has it. */
  mac?: string;
}

/** One of the owner's Macs in Cluster (from its /api/cluster). */
export interface ClusterMac {
  name: string;
  /** Its address for Cluster's own forwarding; null = this Mac. */
  url: string | null;
  memoryGb: number;
  /** Memory free right now, roughly (Cluster's own reading). */
  freeGb?: number;
}

export interface ClusterInfo {
  supported: boolean;
  installed: boolean;
  running: boolean;
  models: ClusterModel[];
  /** The owner's Macs that answer, the one with the most free memory first. */
  macs?: ClusterMac[];
  /** The one a bot thinks with when it has no model of its own (see pickClusterModel). */
  best?: string;
}

/** Models that only turn text into numbers (search), which no bot can think with. */
const NOT_FOR_TALKING = /embed|rerank|whisper|tts|kokoro|flux|diffusion/i;

/**
 * How long Cluster gets to answer one of its lists. It asks the owner's other Macs first: its
 * first release waited about 5 seconds for one that was switched off, and the next one still takes
 * over a second now and then (both measured on 9 December 2026). Offivelle Bots 0.2.0 gave it 1.5
 * seconds and then told the owner "Offivelle Cluster is not running" while it was. When nothing
 * listens on its port the answer is "no" at once, so this wait is only spent on a Cluster that is
 * there.
 */
const ANSWER_MS = 10_000;

let cache: { at: number; key: string; info: ClusterInfo } | null = null;

export async function clusterInfo(fresh = false): Promise<ClusterInfo> {
  const supported = clusterSupported();
  const key = `${clusterUrl()} ${supported}`;
  if (!fresh && cache?.key === key && Date.now() - cache.at < 15_000) return cache.info;
  const support = join(homedir(), 'Library', 'Application Support');
  const installed =
    supported &&
    (existsSync(join(support, 'Offivelle Cluster')) ||
      existsSync(join(support, 'Orchard')) ||
      !!onPath('cluster') ||
      !!onPath('orchard'));
  let info: ClusterInfo = { supported, installed, running: false, models: [] };
  if (supported || process.env.OFFIVELLE_CLUSTER_URL) {
    // Its Macs are asked for at the same moment as its models: each list can wait for the same Mac
    // that is switched off, and one after the other would double what the owner waits.
    const macsSoon = clusterMacs();
    try {
      const res = await fetch(`${clusterUrl()}/v1/models`, { signal: AbortSignal.timeout(ANSWER_MS) });
      const body = (await res.json()) as {
        object?: string;
        data?: Array<{ id?: unknown; owned_by?: unknown }>;
      };
      // Only Cluster's own answer counts (another program on this port says something else).
      if (res.ok && body.object === 'list' && Array.isArray(body.data)) {
        const models = body.data
          .filter((m): m is { id: string; owned_by?: unknown } => typeof m.id === 'string')
          .filter((m) => !NOT_FOR_TALKING.test(m.id))
          .map((m) => ({ id: m.id, ...(typeof m.owned_by === 'string' ? { mac: m.owned_by } : {}) }));
        info = { supported, installed: true, running: true, models };
        const macs = await macsSoon;
        if (macs.length) info.macs = macs;
        const best = pickClusterModel(info);
        if (best) info.best = best;
      }
    } catch {
      // not running
    }
  }
  cache = { at: Date.now(), key, info };
  return info;
}

/** The owner's Macs in Cluster, most free memory first (empty when Cluster doesn't say). */
async function clusterMacs(): Promise<ClusterMac[]> {
  try {
    const res = await fetch(`${clusterUrl()}/api/cluster`, { signal: AbortSignal.timeout(ANSWER_MS) });
    const body = (await res.json()) as {
      nodes?: Array<{
        url?: string | null;
        reachable?: boolean;
        node?: {
          name?: string;
          hardware?: { memory_bytes?: number };
          health?: { memory_free_percent?: number };
        };
      }>;
    };
    return (body.nodes ?? [])
      .filter((n) => n.reachable !== false && typeof n.node?.name === 'string')
      .map((n) => {
        const memoryGb = Math.round((n.node?.hardware?.memory_bytes ?? 0) / 2 ** 30);
        const free = n.node?.health?.memory_free_percent;
        return {
          name: n.node?.name ?? '',
          url: typeof n.url === 'string' ? n.url : null,
          memoryGb,
          ...(typeof free === 'number' ? { freeGb: Math.round((memoryGb * free) / 100) } : {}),
        };
      })
      .sort((a, b) => (b.freeGb ?? b.memoryGb / 2) - (a.freeGb ?? a.memoryGb / 2));
  } catch {
    return [];
  }
}

/** A model's size in billions of parameters, read from its name ("Qwen3-8B-4bit" → 8). */
export function modelBillions(id: string): number | undefined {
  const m = /(?:^|[-_/])(\d+(?:\.\d+)?)b(?![a-z])/i.exec(id);
  return m ? Number(m[1]) : undefined;
}

/**
 * The model a bot thinks with on Cluster: its own choice if Cluster still has it, else one that
 * looks made for following instructions and using tools, of a size most Macs run well (3–14
 * billion; then up to 32; tiny and huge ones last), else the first one.
 */
export function pickClusterModel(info: ClusterInfo, wanted?: string): string | undefined {
  if (wanted && wanted !== 'default' && info.models.some((m) => m.id === wanted)) return wanted;
  const good = /qwen3|qwen2\.5|gpt-oss|llama-3\.[123]|mistral|devstral|gemma-3|glm|deepseek/i;
  const tier = (id: string) => {
    if (!good.test(id)) return 4;
    const b = modelBillions(id);
    if (b === undefined) return 1;
    return b >= 3 && b <= 14 ? 0 : b > 14 && b <= 32 ? 2 : 3;
  };
  // Between equals, the one on the Mac with the most free memory (Cluster refuses a turn that
  // doesn't fit, and a bot's instructions are long).
  const room = (m: ClusterModel) => info.macs?.find((x) => x.name === m.mac)?.freeGb ?? 0;
  let pick = info.models[0];
  for (const m of info.models)
    if (pick && (tier(m.id) < tier(pick.id) || (tier(m.id) === tier(pick.id) && room(m) > room(pick))))
      pick = m;
  return pick?.id;
}

/** Codex's settings for one turn on Cluster (no account: it answers this Mac without a key). */
export function clusterCodexArgs(): string[] {
  return [
    '-c',
    'model_providers.offivelle-cluster.name="Offivelle Cluster"',
    '-c',
    `model_providers.offivelle-cluster.base_url="${clusterUrl()}/v1"`,
    '-c',
    'model_providers.offivelle-cluster.wire_api="responses"',
    '-c',
    'model_provider="offivelle-cluster"',
  ];
}

/**
 * A local model's trouble, in the owner's words: Cluster refusing a turn for lack of free memory,
 * or a model too small to use tools writing its tool call out as text. Null when it is neither.
 */
export function localTrouble(text: string, engine: 'ollama' | 'cluster', model?: string): string | null {
  const name = model ? model.split('/').at(-1) : 'this model';
  if (/memory guard|prefill would require|not enough (free )?memory|out of memory/i.test(text))
    return engine === 'cluster'
      ? `Offivelle Cluster doesn’t have enough free memory for ${name} right now (your team’s instructions are long). Close some apps on that Mac, or choose a model on a Mac with more free memory in this bot’s settings.`
      : `There isn’t enough free memory for ${name} right now. Close some apps, or choose a smaller model in this bot’s settings.`;
  if (/^\s*(<\|python_tag\|>|\{\s*"name"\s*:\s*"[\w.-]+"\s*,\s*"(parameters|arguments)")/.test(text))
    return `${name} wrote its tool call out as text instead of using the tool — it is too small for your team’s work. Choose a bigger model (about 8B or more) in this bot’s settings.`;
  return null;
}
