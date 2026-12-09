import { z } from 'zod';

/**
 * The device check: what this computer can run, and which local AI models fit it.
 * Hardware never leaves the computer; the model list comes from a signed catalog.
 */
export interface Hardware {
  os: 'mac' | 'windows' | 'linux';
  osVersion: string;
  /** "Apple M4 Pro", "Intel Core i7-9750H", … */
  chip: string;
  appleSilicon: boolean;
  /** An Intel build running on Apple silicon (Rosetta). */
  translated: boolean;
  cores: { total: number; performance?: number; efficiency?: number };
  ramGb: number;
  freeRamGb: number;
  gpu: {
    name: string;
    cores?: number;
    /** Dedicated graphics memory (NVIDIA etc.). Apple silicon shares RAM instead. */
    vramGb?: number;
    unified: boolean;
    /** How much memory local AI can use on the GPU. */
    budgetGb: number;
    budgetSource: 'metal' | 'wired-limit' | 'ollama-log' | 'estimate' | 'nvidia' | 'cpu';
  };
  /** Memory bandwidth (GB/s) from the chip, when known: the main limit on local AI speed. */
  bandwidthGBs?: number;
  /** Free space where local models are stored. */
  diskFreeGb: number;
  checkedAt: number;
}

export interface InternetSpeed {
  mbps: number;
  /** Bytes measured (a few MB from the real download source). */
  bytes: number;
  checkedAt: number;
}

export const ModelEntry = z.object({
  /** Ollama name, e.g. "gpt-oss:20b". */
  id: z.string(),
  name: z.string(),
  maker: z.string(),
  license: z.string(),
  /** Total and active parameters (billions). Active < total for mixture-of-experts models. */
  params: z.number(),
  activeParams: z.number(),
  /** Download size (GB, 1e9), largest platform variant. */
  sizeGb: z.number(),
  /** Memory for the context (KV cache), per 1,000 tokens, in MiB; plus a fixed part. */
  kvMibPer1k: z.number(),
  kvFixedMib: z.number().default(0),
  contextMax: z.number(),
  capabilities: z.array(z.enum(['tools', 'thinking', 'vision', 'audio'])),
  /** How it runs: dense, mixture of experts, or hybrid (some layers without attention). */
  kind: z.enum(['dense', 'moe', 'hybrid']),
  /** 1 (basic) … 5 (best local models). */
  quality: z.number().min(0).max(5),
  /** Quality was set by a person (true) or estimated from size (false). */
  reviewed: z.boolean(),
  note: z.string().optional(),
});
export type ModelEntry = z.infer<typeof ModelEntry>;

export const ModelCatalog = z.object({
  version: z.literal(1),
  generated: z.string(),
  models: z.array(ModelEntry),
  /** ed25519 over the catalog without this field (same scheme as the Library). */
  signature: z.object({ alg: z.literal('ed25519'), key: z.string(), value: z.string() }).optional(),
});
export type ModelCatalog = z.infer<typeof ModelCatalog>;

export type ModelFit = 'fits' | 'tight' | 'slow' | 'too-big';
export type ModelLabel = 'best' | 'fast' | 'smarter' | 'small';

export interface ModelAdvice {
  model: ModelEntry;
  /** Memory needed at the agents' context size (GB). */
  needGb: number;
  fit: ModelFit;
  /** Expected words-ish per second (tokens/s); measured when it has been tried here. */
  tokensPerSec: number;
  measured: boolean;
  /** Minutes to download at the measured internet speed. */
  downloadMin?: number;
  installed: boolean;
  label?: ModelLabel;
  score: number;
}

export interface DeviceReport {
  hardware: Hardware;
  internet?: InternetSpeed;
  catalog: { generated: string; source: 'built-in' | 'online'; count: number };
  /** Context the agents work with (tokens), used for the memory estimate. */
  contextTokens: number;
  advice: ModelAdvice[];
  /** One-line verdict for this computer. */
  verdict: 'great' | 'good' | 'small' | 'cloud';
}
