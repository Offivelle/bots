import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statfsSync, statSync } from 'node:fs';
import { cpus, freemem, homedir, platform, release, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { Hardware, InternetSpeed } from '@offivelle/protocol';
import { cleanClaudeEnv, paths, resourcesRoot } from '@offivelle/runtime';

/**
 * The device check: chip, memory, graphics, storage and internet — what this computer can run.
 * Nothing here leaves the computer. Every probe has a fallback, so the check never fails.
 */

const run = promisify(execFile);
const GiB = 2 ** 30;
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

async function out(cmd: string, args: string[], timeout = 4000): Promise<string | undefined> {
  try {
    return (await run(cmd, args, { timeout, env: cleanClaudeEnv() })).stdout.trim();
  } catch {
    return undefined;
  }
}
const sysctl = async (name: string) => out('/usr/sbin/sysctl', ['-n', name], 1500);

/**
 * Memory bandwidth (GB/s) by chip — the main limit on how fast a local model writes.
 * Apple's published figures; Max chips differ by GPU size.
 */
const APPLE_BANDWIDTH: Array<[RegExp, number | ((gpuCores: number) => number)]> = [
  [/M1 Ultra/, 800],
  [/M1 Max/, 400],
  [/M1 Pro/, 200],
  [/M1/, 68],
  [/M2 Ultra/, 800],
  [/M2 Max/, 400],
  [/M2 Pro/, 200],
  [/M2/, 100],
  [/M3 Ultra/, 819],
  [/M3 Max/, (c) => (c >= 40 ? 400 : 300)],
  [/M3 Pro/, 150],
  [/M3/, 100],
  [/M4 Max/, (c) => (c >= 40 ? 546 : 410)],
  [/M4 Pro/, 273],
  [/M4/, 120],
  [/M5 Ultra/, 1229],
  [/M5 Max/, (c) => (c >= 40 ? 614 : 460)],
  [/M5 Pro/, 307],
  [/M5/, 154],
];
const NVIDIA_BANDWIDTH: Array<[RegExp, number]> = [
  [/5090/, 1792],
  [/5080/, 960],
  [/5070 Ti/, 896],
  [/5070/, 672],
  [/5060 Ti/, 448],
  [/4090/, 1008],
  [/4080/, 717],
  [/4070 Ti SUPER/, 672],
  [/4070 Ti/, 504],
  [/4070/, 504],
  [/4060 Ti/, 288],
  [/4060/, 272],
  [/3090/, 936],
  [/3080/, 760],
  [/3070/, 448],
  [/3060/, 360],
];
export function bandwidthFor(chip: string, gpuCores = 0): number | undefined {
  for (const [re, bw] of APPLE_BANDWIDTH)
    if (re.test(chip)) return typeof bw === 'function' ? bw(gpuCores) : bw;
  for (const [re, bw] of NVIDIA_BANDWIDTH) if (re.test(chip)) return bw;
  return undefined;
}

/** Where Ollama keeps models (for free disk space). */
function modelsDir(): string {
  return process.env.OLLAMA_MODELS ?? join(homedir(), '.ollama', 'models');
}
function freeDiskGb(dir: string): number {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(d)) {
      try {
        const s = statfsSync(d);
        return round((s.bavail * s.bsize) / 1e9, 0);
      } catch {
        return 0;
      }
    }
    if (dirname(d) === d) return 0;
  }
}

/** macOS counts cached files as "used"; what an app can actually get is free + inactive + purgeable. */
async function macFreeRam(): Promise<number> {
  const vm = await out('/usr/bin/vm_stat', []);
  if (!vm) return freemem() / GiB;
  const page = Number(/page size of (\d+)/.exec(vm)?.[1] ?? 16384);
  const pages = (label: string) => Number(new RegExp(`${label}:\\s+(\\d+)`).exec(vm)?.[1] ?? 0);
  return ((pages('Pages free') + pages('Pages inactive') + pages('Pages purgeable')) * page) / GiB;
}

/** The small Swift helper that asks Metal (shipped in the Mac app; built once on demand in development). */
async function gpuHelper(): Promise<string | undefined> {
  const shipped = process.env.OFFIVELLE_GPU_HELPER;
  if (shipped && existsSync(shipped)) return shipped;
  const built = join(paths().home, 'bin', 'offivelle-gpu');
  const source = join(resourcesRoot(), 'apps', 'desktop', 'native', 'gpu.swift');
  if (existsSync(built) && (!existsSync(source) || statSync(built).mtimeMs >= statSync(source).mtimeMs))
    return built;
  if (!existsSync(source) || !(await out('/usr/bin/which', ['swiftc']))) return undefined;
  mkdirSync(dirname(built), { recursive: true });
  await out('swiftc', ['-O', source, '-o', built], 120_000);
  return existsSync(built) ? built : undefined;
}

/** Ollama logs Metal's budget when it starts; a good second source. */
function ollamaLogBudget(): number | undefined {
  const dir = join(homedir(), '.ollama', 'logs');
  try {
    for (const file of readdirSync(dir)
      .filter((f) => f.startsWith('server'))
      .sort()) {
      const m = /recommendedMaxWorkingSetSize\s*=\s*([\d.]+)\s*MB/.exec(
        readFileSync(join(dir, file), 'utf8'),
      );
      if (m) return (Number(m[1]) * 1e6) / GiB;
    }
  } catch {
    // no Ollama logs
  }
  return undefined;
}

async function mac(): Promise<Hardware> {
  const [brand, arm64, translated, perf, eff, wired, osVersion, profile] = await Promise.all([
    sysctl('machdep.cpu.brand_string'),
    sysctl('hw.optional.arm64'),
    sysctl('sysctl.proc_translated'),
    sysctl('hw.perflevel0.physicalcpu'),
    sysctl('hw.perflevel1.physicalcpu'),
    sysctl('iogpu.wired_limit_mb'),
    out('/usr/bin/sw_vers', ['-productVersion']),
    out('/usr/sbin/system_profiler', ['SPDisplaysDataType', '-json'], 8000),
  ]);
  const appleSilicon = arm64 === '1';
  const ramGb = totalmem() / GiB;
  let gpuName = brand ?? 'Mac';
  let gpuCores: number | undefined;
  let vramGb: number | undefined;
  try {
    const card = (JSON.parse(profile ?? '{}') as { SPDisplaysDataType?: Array<Record<string, string>> })
      .SPDisplaysDataType?.[0];
    if (card) {
      gpuName = card.sppci_model ?? gpuName;
      if (card.sppci_cores) gpuCores = Number(card.sppci_cores);
      const vram = /(\d+)\s*(GB|MB)/.exec(card.spdisplays_vram ?? card.spdisplays_vram_shared ?? '');
      if (vram && !appleSilicon) vramGb = Number(vram[1]) / (vram[2] === 'MB' ? 1024 : 1);
    }
  } catch {
    // keep the CPU name
  }
  let budgetGb: number;
  let budgetSource: Hardware['gpu']['budgetSource'];
  if (!appleSilicon) {
    // Ollama runs on the CPU on Intel Macs.
    budgetGb = Math.max(0, (ramGb - 6) * 0.8);
    budgetSource = 'cpu';
  } else if (wired && Number(wired) > 0) {
    budgetGb = Number(wired) / 1024;
    budgetSource = 'wired-limit';
  } else {
    const helper = await gpuHelper();
    const metal = helper ? await out(helper, [], 4000) : undefined;
    const size = metal
      ? Number((JSON.parse(metal) as { recommendedMaxWorkingSetSize?: number }).recommendedMaxWorkingSetSize)
      : 0;
    const logged = size ? undefined : ollamaLogBudget();
    if (size) {
      budgetGb = size / GiB;
      budgetSource = 'metal';
    } else if (logged) {
      budgetGb = logged;
      budgetSource = 'ollama-log';
    } else {
      // macOS lets the GPU use about two thirds of small Macs' memory and three quarters of larger ones.
      budgetGb = ramGb * (ramGb >= 24 ? 0.74 : 0.66);
      budgetSource = 'estimate';
    }
  }
  const chip = brand ?? 'Mac';
  return {
    os: 'mac',
    osVersion: osVersion ?? release(),
    chip,
    appleSilicon,
    translated: translated === '1',
    cores: {
      total: cpus().length,
      ...(perf ? { performance: Number(perf) } : {}),
      ...(eff ? { efficiency: Number(eff) } : {}),
    },
    ramGb: round(ramGb, 0),
    freeRamGb: round(await macFreeRam()),
    gpu: {
      name: gpuName,
      ...(gpuCores ? { cores: gpuCores } : {}),
      ...(vramGb ? { vramGb: round(vramGb) } : {}),
      unified: appleSilicon,
      budgetGb: round(budgetGb),
      budgetSource,
    },
    ...(appleSilicon && bandwidthFor(chip, gpuCores) ? { bandwidthGBs: bandwidthFor(chip, gpuCores) } : {}),
    diskFreeGb: freeDiskGb(modelsDir()),
    checkedAt: Date.now(),
  };
}

/** Windows and Linux: an NVIDIA card through nvidia-smi, else the CPU. */
async function pc(os: 'windows' | 'linux'): Promise<Hardware> {
  const ramGb = totalmem() / GiB;
  const smi = await out('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
  const [name, memMb] = (smi?.split('\n')[0] ?? '').split(',').map((s) => s.trim());
  const chip = cpus()[0]?.model.trim() ?? 'PC';
  const vramGb = memMb ? Number(memMb) / 1024 : undefined;
  return {
    os,
    osVersion: release(),
    chip,
    appleSilicon: false,
    translated: false,
    cores: { total: cpus().length },
    ramGb: round(ramGb, 0),
    freeRamGb: round(freemem() / GiB),
    gpu: name
      ? {
          name,
          ...(vramGb ? { vramGb: round(vramGb) } : {}),
          unified: false,
          budgetGb: round(Math.max(0, (vramGb ?? 0) - 0.5)),
          budgetSource: 'nvidia',
        }
      : { name: chip, unified: false, budgetGb: round(Math.max(0, (ramGb - 6) * 0.8)), budgetSource: 'cpu' },
    ...(name && bandwidthFor(name) ? { bandwidthGBs: bandwidthFor(name) } : {}),
    diskFreeGb: freeDiskGb(modelsDir()),
    checkedAt: Date.now(),
  };
}

let cached: Hardware | undefined;
/** This computer, measured (cached for a minute; free memory changes). */
export async function detectHardware(fresh = false): Promise<Hardware> {
  if (!fresh && cached && Date.now() - cached.checkedAt < 60_000) return cached;
  const os = platform();
  cached = os === 'darwin' ? await mac() : await pc(os === 'win32' ? 'windows' : 'linux');
  return cached;
}

/**
 * Internet speed, measured against where local models really come from: a few MB read in four
 * parallel pieces (as Ollama downloads) from a public model file, then thrown away.
 */
export async function measureInternet(
  registry = process.env.OFFIVELLE_OLLAMA_REGISTRY ?? 'https://registry.ollama.ai',
  family = 'gpt-oss',
  tag = '20b',
): Promise<InternetSpeed> {
  const res = await fetch(`${registry}/v2/library/${family}/manifests/${tag}`, {
    headers: { accept: 'application/vnd.docker.distribution.manifest.v2+json' },
    signal: AbortSignal.timeout(5000),
  });
  const layers = (
    (await res.json()) as { layers: Array<{ digest: string; size: number; mediaType: string }> }
  ).layers;
  const blob = layers.find((l) => l.mediaType.endsWith('.model')) ?? layers[0];
  if (!blob) throw new Error('no model file to measure with');
  const url = `${registry}/v2/library/${family}/blobs/${blob.digest}`;
  const piece = 6 * 1_048_576;
  const started = performance.now();
  const deadline = AbortSignal.timeout(6000);
  let bytes = 0;
  await Promise.all(
    [0, 1, 2, 3].map(async (i) => {
      try {
        const part = await fetch(url, {
          headers: { range: `bytes=${i * piece}-${(i + 1) * piece - 1}` },
          signal: deadline,
        });
        const reader = part.body?.getReader();
        while (reader) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
        }
      } catch {
        // the time limit: count what arrived
      }
    }),
  );
  const seconds = (performance.now() - started) / 1000;
  if (bytes < 256 * 1024) throw new Error('the internet is too slow or offline right now');
  return { mbps: round((bytes * 8) / seconds / 1e6, 0), bytes, checkedAt: Date.now() };
}
