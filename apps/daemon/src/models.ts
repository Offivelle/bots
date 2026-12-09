import { verify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type DeviceReport,
  type Hardware,
  type InternetSpeed,
  type ModelAdvice,
  ModelCatalog,
  type ModelEntry,
} from '@offivelle/protocol';
import { paths, resourcesRoot } from '@offivelle/runtime';
import { canonical, OFFICIAL_KEYS, publicKeyFromRaw } from './library/signing.ts';

/**
 * Which local AI models fit this computer, how fast they will be, and which one to pick.
 * The list of models is a signed catalog (built by scripts/models/build-catalog.ts): the copy
 * inside the app, replaced by a newer one from OFFIVELLE_CATALOG_URL when it is online and signed
 * by Offivelle Bots. Memory and speed are worked out here, on the device.
 */

const GiB = 2 ** 30;
/** The context agents work with (tokens): instructions, tools, the task and its files. */
export const AGENT_CONTEXT = 32_768;
const DAY = 86_400_000;

const builtIn = () => join(resourcesRoot(), 'world', 'models', 'catalog.json');
const cachedFile = () => join(paths().runtime, 'model-catalog.json');
const speedsFile = () => join(paths().runtime, 'model-speeds.json');

/** True when the catalog carries Offivelle Bots' own signature. */
export function signedByUs(catalog: ModelCatalog): boolean {
  const sig = catalog.signature;
  if (!sig || !OFFICIAL_KEYS.includes(sig.key)) return false;
  const { signature: _sig, ...rest } = catalog;
  try {
    return verify(
      null,
      Buffer.from(canonical(rest), 'utf8'),
      publicKeyFromRaw(sig.key),
      Buffer.from(sig.value, 'base64'),
    );
  } catch {
    return false;
  }
}

function readCatalog(file: string): ModelCatalog | undefined {
  try {
    return ModelCatalog.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return undefined;
  }
}

/** The newest catalog we trust: the online copy (signed, cached) or the one inside the app. */
export function loadCatalog(): { catalog: ModelCatalog; source: 'built-in' | 'online' } {
  const inside = readCatalog(builtIn()) ?? { version: 1 as const, generated: '1970-01-01', models: [] };
  const online = readCatalog(cachedFile());
  if (online && signedByUs(online) && online.generated > inside.generated)
    return { catalog: online, source: 'online' };
  return { catalog: inside, source: 'built-in' };
}

let lastRefresh = 0;
/** Fetch a newer catalog once a day (only kept when Offivelle Bots' signature checks out). */
export async function refreshCatalog(url = process.env.OFFIVELLE_CATALOG_URL): Promise<boolean> {
  if (!url || Date.now() - lastRefresh < DAY) return false;
  lastRefresh = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const catalog = ModelCatalog.parse(await res.json());
    if (!signedByUs(catalog) || catalog.generated <= loadCatalog().catalog.generated) return false;
    mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
    writeFileSync(cachedFile(), JSON.stringify(catalog));
    return true;
  } catch {
    return false;
  }
}

/** Speeds measured on this computer (tokens/s), which replace the estimate. */
export function measuredSpeeds(): Record<string, number> {
  try {
    return JSON.parse(readFileSync(speedsFile(), 'utf8')) as Record<string, number>;
  } catch {
    return {};
  }
}
export function saveSpeed(model: string, tokensPerSec: number): void {
  mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
  writeFileSync(
    speedsFile(),
    JSON.stringify({ ...measuredSpeeds(), [model]: Math.round(tokensPerSec * 10) / 10 }),
  );
}

/** Memory a model needs at the agents' context: its weights, the context cache, and the runtime. */
export function memoryNeedGb(model: ModelEntry, context = AGENT_CONTEXT): number {
  const weights = (model.sizeGb * 1e9) / GiB;
  const kv = (model.kvMibPer1k * (context / 1000) + model.kvFixedMib) / 1024;
  const overhead = 0.8 + 0.08 * weights;
  return weights + kv + overhead;
}

/**
 * Words-ish per second while writing: every token reads the active weights from memory, so
 * speed ≈ how efficiently × memory bandwidth ÷ active bytes. Efficiency was measured on this
 * kind of hardware (mixture-of-experts and hybrid models reach less of the bandwidth).
 */
export function estimateSpeed(model: ModelEntry, hw: Hardware): number {
  const active = model.sizeGb * (model.activeParams / Math.max(model.params, 0.1));
  const cpu = hw.gpu.budgetSource === 'cpu';
  const bandwidth = hw.bandwidthGBs ?? (cpu ? 40 : hw.appleSilicon ? 100 : 300);
  const efficiency = cpu
    ? 0.5
    : hw.appleSilicon
      ? model.kind === 'moe'
        ? 0.35
        : model.kind === 'hybrid'
          ? 0.28
          : 0.5
      : 0.65;
  return (efficiency * bandwidth) / Math.max(active, 0.1);
}

export function advise(
  hw: Hardware,
  catalog: ModelCatalog,
  opts: {
    internet?: InternetSpeed;
    installed?: string[];
    measured?: Record<string, number>;
    context?: number;
  } = {},
): ModelAdvice[] {
  const context = opts.context ?? AGENT_CONTEXT;
  const installed = new Set(opts.installed ?? []);
  const measured = opts.measured ?? {};
  const budget = hw.gpu.budgetGb;
  const spare = hw.ramGb - 6;
  const list: ModelAdvice[] = catalog.models
    .filter((m) => m.capabilities.includes('tools'))
    .map((model) => {
      const need = memoryNeedGb(model, context);
      const u = need / Math.max(budget, 0.1);
      const fit: ModelAdvice['fit'] =
        u <= 0.9
          ? 'fits'
          : u <= 1
            ? 'tight'
            : hw.gpu.budgetSource !== 'cpu' && need <= spare
              ? 'slow'
              : 'too-big';
      const speed = measured[model.id];
      const tokensPerSec = speed ?? estimateSpeed(model, hw) * (fit === 'slow' ? 0.25 : 1);
      const downloadMin = opts.internet
        ? (model.sizeGb * 8000) / (opts.internet.mbps * 0.85) / 60
        : undefined;
      const score =
        0.45 * (model.quality / 5) +
        0.25 * Math.min(1, tokensPerSec / 40) +
        0.1 * Math.max(0, Math.min(1, 1 - u)) +
        0.15 +
        0.05 * (1 - Math.min(1, (downloadMin ?? 10) / 60));
      return {
        model,
        needGb: Math.round(need * 10) / 10,
        fit,
        tokensPerSec: Math.round(tokensPerSec),
        measured: speed !== undefined,
        ...(downloadMin !== undefined ? { downloadMin: Math.max(1, Math.round(downloadMin)) } : {}),
        installed: installed.has(model.id),
        score: Math.round(score * 1000) / 1000,
      };
    })
    .filter((a) => !(a.fit === 'too-big' || a.fit === 'slow') || a.needGb < hw.ramGb * 2.5);
  const room = (a: ModelAdvice) => a.fit === 'fits' || a.fit === 'tight';
  // Only models a person reviewed can be the main pick; disk space must be there too.
  const candidates = list.filter((a) => room(a) && a.model.reviewed && a.model.sizeGb < hw.diskFreeGb - 2);
  const usable = candidates.filter((a) => a.tokensPerSec >= 12);
  const best =
    [...usable].filter((a) => a.fit === 'fits').sort((a, b) => b.score - a.score)[0] ??
    [...usable].sort((a, b) => b.score - a.score)[0];
  if (best) best.label = 'best';
  const fast = candidates
    .filter(
      (a) =>
        a !== best &&
        a.fit === 'fits' &&
        a.model.quality >= 2 &&
        a.tokensPerSec >= (best?.tokensPerSec ?? 0) * 1.4,
    )
    .sort((a, b) => b.tokensPerSec - a.tokensPerSec)[0];
  if (fast) fast.label = 'fast';
  const smarter = candidates
    .filter(
      (a) => a !== best && a !== fast && a.model.quality > (best?.model.quality ?? 0) && a.tokensPerSec >= 5,
    )
    .sort((a, b) => b.model.quality - a.model.quality || b.score - a.score)[0];
  if (smarter) smarter.label = 'smarter';
  if (!best) {
    // Nothing runs well: offer the smallest decent one, honestly labelled.
    const small = list
      .filter((a) => room(a) && a.model.reviewed && a.model.quality >= 1.5)
      .sort((a, b) => b.tokensPerSec - a.tokensPerSec)[0];
    if (small) small.label = 'small';
  }
  const order = { best: 0, fast: 1, smarter: 2, small: 3 };
  const fitOrder = { fits: 0, tight: 1, slow: 2, 'too-big': 3 };
  return list.sort(
    (a, b) =>
      (a.label ? order[a.label] : 9) - (b.label ? order[b.label] : 9) ||
      fitOrder[a.fit] - fitOrder[b.fit] ||
      (a.fit === 'too-big' ? a.needGb - b.needGb : b.score - a.score),
  );
}

/**
 * For quick yes/no calls (System 1, the "reflex" hand) speed matters more than depth: the
 * installed model with the fewest active weights that is still good enough.
 */
export function reflexModel(installed: string[], catalog = loadCatalog().catalog): string | undefined {
  const active = (m: ModelEntry) => m.sizeGb * (m.activeParams / Math.max(m.params, 0.1));
  return catalog.models
    .filter((m) => installed.includes(m.id) && m.quality >= 1.5 && m.capabilities.includes('tools'))
    .sort((a, b) => active(a) - active(b))[0]?.id;
}

export function verdict(advice: ModelAdvice[]): DeviceReport['verdict'] {
  const best = advice.find((a) => a.label === 'best');
  if (!best) return advice.some((a) => a.label === 'small') ? 'small' : 'cloud';
  return best.model.quality >= 4 ? 'great' : best.model.quality >= 2.8 ? 'good' : 'small';
}

/** Measure a model already on this computer: a short answer, timed by Ollama itself. */
export async function benchmark(
  model: string,
  ollama = process.env.OFFIVELLE_OLLAMA_URL ?? 'http://127.0.0.1:11434',
) {
  const res = await fetch(`${ollama}/api/generate`, {
    method: 'POST',
    body: JSON.stringify({
      model,
      prompt: 'List twenty everyday office tasks, one per line.',
      stream: false,
      think: false,
      options: { num_predict: 96, temperature: 0 },
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`Ollama: ${res.status}`);
  const r = (await res.json()) as { eval_count?: number; eval_duration?: number };
  if (!r.eval_count || !r.eval_duration) throw new Error('Ollama did not report a speed');
  const tokensPerSec = r.eval_count / (r.eval_duration / 1e9);
  saveSpeed(model, tokensPerSec);
  return Math.round(tokensPerSec * 10) / 10;
}

export function catalogExists(): boolean {
  return existsSync(builtIn());
}
