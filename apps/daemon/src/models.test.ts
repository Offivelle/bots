import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Hardware, ModelCatalog, type ModelEntry } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import { modelShape, NeedMoreBytes, readGgufHeader } from './gguf.ts';
import { bandwidthFor } from './hardware.ts';
import { advise, estimateSpeed, memoryNeedGb, signedByUs, verdict } from './models.ts';

/** A tiny GGUF file: just the header, which is all the catalog builder reads. */
function gguf(meta: Array<[string, number, number | string | number[]]>, tensors: Array<[string, number[]]>) {
  const parts: Buffer[] = [];
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    parts.push(b);
  };
  const u64 = (n: number) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n));
    parts.push(b);
  };
  const str = (s: string) => {
    u64(Buffer.byteLength(s));
    parts.push(Buffer.from(s));
  };
  u32(0x46554747);
  u32(3);
  u64(tensors.length);
  u64(meta.length);
  for (const [key, type, value] of meta) {
    str(key);
    u32(type);
    if (type === 8) str(value as string);
    else if (type === 9) {
      u32(4);
      u64((value as number[]).length);
      for (const v of value as number[]) u32(v);
    } else u32(value as number);
  }
  for (const [name, dims] of tensors) {
    str(name);
    u32(dims.length);
    for (const d of dims) u64(d);
    u32(0);
    u64(0);
  }
  return Buffer.concat(parts);
}

const M4_PRO: Hardware = {
  os: 'mac',
  osVersion: '26.0',
  chip: 'Apple M4 Pro',
  appleSilicon: true,
  translated: false,
  cores: { total: 12, performance: 8, efficiency: 4 },
  ramGb: 24,
  freeRamGb: 10,
  gpu: { name: 'Apple M4 Pro', cores: 16, unified: true, budgetGb: 17.8, budgetSource: 'metal' },
  bandwidthGBs: 273,
  diskFreeGb: 50,
  checkedAt: 0,
};
const model = (over: Partial<ModelEntry> & { id: string }): ModelEntry => ({
  name: over.id,
  maker: 'Test',
  license: 'Apache-2.0',
  params: 8,
  activeParams: 8,
  sizeGb: 5,
  kvMibPer1k: 20,
  kvFixedMib: 0,
  contextMax: 131072,
  capabilities: ['tools'],
  kind: 'dense',
  quality: 3,
  reviewed: true,
  ...over,
});

describe('reading a model from its GGUF header', () => {
  it('counts the context memory of a plain model, and the active part of a mixture of experts', () => {
    const dense = modelShape(
      readGgufHeader(
        gguf(
          [
            ['general.architecture', 8, 'qwen3'],
            ['qwen3.block_count', 4, 36],
            ['qwen3.embedding_length', 4, 4096],
            ['qwen3.attention.head_count', 4, 32],
            ['qwen3.attention.head_count_kv', 4, 8],
            ['qwen3.attention.key_length', 4, 128],
            ['qwen3.attention.value_length', 4, 128],
          ],
          [['token_embd.weight', [4096, 1000]]],
        ),
      ),
    );
    // 36 layers × 8 KV heads × (128 + 128) × 2 bytes = 144 KiB per token (as Qwen3 8B measures).
    expect(dense.kvBytesPerToken).toBe(147_456);
    expect(dense.kind).toBe('dense');

    const moe = modelShape(
      readGgufHeader(
        gguf(
          [
            ['general.architecture', 8, 'gpt-oss'],
            ['gpt-oss.block_count', 4, 24],
            ['gpt-oss.attention.head_count', 4, 64],
            ['gpt-oss.attention.head_count_kv', 4, 8],
            ['gpt-oss.attention.key_length', 4, 64],
            ['gpt-oss.attention.value_length', 4, 64],
            ['gpt-oss.attention.sliding_window', 4, 128],
            ['gpt-oss.expert_count', 4, 32],
            ['gpt-oss.expert_used_count', 4, 4],
          ],
          [
            ['blk.0.attn_q.weight', [1000, 1000]],
            ['blk.0.ffn_gate_exps.weight', [1000, 1000, 32]],
          ],
        ),
      ),
    );
    // Every other layer slides over 128 tokens: 12 growing layers × 2 KiB = 24 KiB per token.
    expect(moe.kvBytesPerToken).toBe(24_576);
    expect(moe.kvFixedBytes).toBe(12 * 2048 * 128);
    expect(moe.kind).toBe('moe');
    expect(moe.activeParams).toBeCloseTo((1e6 + 32e6 / 8) / 1e9, 6);

    const hybrid = modelShape(
      readGgufHeader(
        gguf(
          [
            ['general.architecture', 8, 'qwen35'],
            ['qwen35.block_count', 4, 32],
            ['qwen35.embedding_length', 4, 4096],
            ['qwen35.attention.head_count', 4, 16],
            ['qwen35.attention.head_count_kv', 4, 4],
            ['qwen35.attention.key_length', 4, 256],
            ['qwen35.attention.value_length', 4, 256],
            ['qwen35.full_attention_interval', 4, 4],
          ],
          [],
        ),
      ),
    );
    // Only every 4th layer keeps a cache: 8 × 4 × 512 × 2 = 32 KiB per token.
    expect(hybrid.kvBytesPerToken).toBe(32_768);
    expect(hybrid.kind).toBe('hybrid');
  });

  it('asks for more bytes when the header is cut off', () => {
    const full = gguf([['general.architecture', 8, 'llama']], []);
    expect(() => readGgufHeader(full.subarray(0, full.length - 3))).toThrow(NeedMoreBytes);
  });
});

describe('advice for this computer', () => {
  it("ships a catalog signed by Offivelle Bots, and refuses one that's been changed", () => {
    const catalog = ModelCatalog.parse(
      JSON.parse(readFileSync(join(import.meta.dirname, '../../../world/models/catalog.json'), 'utf8')),
    );
    expect(catalog.models.length).toBeGreaterThan(10);
    expect(signedByUs(catalog)).toBe(true);
    const tampered = { ...catalog, models: catalog.models.map((m) => ({ ...m, sizeGb: m.sizeGb / 2 })) };
    expect(signedByUs(tampered)).toBe(false);
    expect(signedByUs({ ...catalog, signature: undefined })).toBe(false);
  });

  it('picks the best model that fits, a faster one, and says what is too big', () => {
    const catalog = {
      version: 1 as const,
      generated: '2026-10-07',
      models: [
        model({
          id: 'gpt-oss:20b',
          params: 20.9,
          activeParams: 4.2,
          sizeGb: 13.8,
          kvMibPer1k: 23.4,
          kvFixedMib: 3,
          kind: 'moe',
          quality: 4,
        }),
        model({
          id: 'lfm2.5:8b',
          params: 8.5,
          activeParams: 1.7,
          sizeGb: 5.2,
          kvMibPer1k: 11.7,
          kind: 'hybrid',
          quality: 2.6,
        }),
        model({
          id: 'qwen3.8:27b',
          params: 27.3,
          activeParams: 27.3,
          sizeGb: 17.7,
          kvMibPer1k: 62.5,
          kind: 'hybrid',
          quality: 4.6,
        }),
        model({ id: 'new:9b', params: 9, activeParams: 9, sizeGb: 5.6, quality: 3.9, reviewed: false }),
        model({ id: 'no-tools:7b', capabilities: [] }),
      ],
    };
    const advice = advise(M4_PRO, catalog, {
      internet: { mbps: 160, bytes: 0, checkedAt: 0 },
      installed: ['lfm2.5:8b'],
    });
    const by = (id: string) => advice.find((a) => a.model.id === id);
    expect(advice[0]?.model.id).toBe('gpt-oss:20b');
    expect(by('gpt-oss:20b')).toMatchObject({ label: 'best', fit: 'fits' });
    expect(by('gpt-oss:20b')?.needGb).toBeCloseTo(15.5, 0);
    expect(by('gpt-oss:20b')?.downloadMin).toBe(14);
    expect(by('lfm2.5:8b')).toMatchObject({ label: 'fast', installed: true });
    expect(by('qwen3.8:27b')?.fit).toBe('too-big');
    // A model nobody reviewed may be listed, but is never the main pick.
    expect(by('new:9b')?.label).toBeUndefined();
    expect(by('no-tools:7b')).toBeUndefined();
    expect(verdict(advice)).toBe('great');
  });

  it('is honest on a small Intel Mac: local models run on the processor, so it points to the cloud', () => {
    const intel: Hardware = {
      ...M4_PRO,
      chip: 'Intel(R) Core(TM) i5-8257U',
      appleSilicon: false,
      ramGb: 8,
      gpu: { name: 'Intel Iris Plus', unified: false, budgetGb: 1.6, budgetSource: 'cpu' },
    };
    delete intel.bandwidthGBs;
    const catalog = {
      version: 1 as const,
      generated: '2026-10-07',
      models: [
        model({ id: 'gpt-oss:20b', sizeGb: 13.8, quality: 4 }),
        model({ id: 'qwen3.5:2b', sizeGb: 2.7, quality: 1.6 }),
      ],
    };
    const advice = advise(intel, catalog);
    expect(advice.every((a) => a.fit === 'too-big' || a.label !== 'best')).toBe(true);
    expect(verdict(advice)).toBe('cloud');
  });

  it('uses speeds measured on this computer instead of the estimate', () => {
    const m = model({ id: 'gpt-oss:20b', params: 20.9, activeParams: 4.2, sizeGb: 13.8, kind: 'moe' });
    expect(estimateSpeed(m, M4_PRO)).toBeGreaterThan(25);
    const advice = advise(
      M4_PRO,
      { version: 1, generated: 'x', models: [m] },
      { measured: { 'gpt-oss:20b': 41.3 } },
    );
    expect(advice[0]).toMatchObject({ tokensPerSec: 41, measured: true });
    expect(memoryNeedGb(m, 4096)).toBeLessThan(memoryNeedGb(m, 32_768));
  });

  it('knows memory bandwidth by chip', () => {
    expect(bandwidthFor('Apple M4 Pro')).toBe(273);
    expect(bandwidthFor('Apple M4 Max', 40)).toBe(546);
    expect(bandwidthFor('Apple M4 Max', 32)).toBe(410);
    expect(bandwidthFor('Apple M1')).toBe(68);
    expect(bandwidthFor('NVIDIA GeForce RTX 4090')).toBe(1008);
    expect(bandwidthFor('Intel(R) Core(TM) i7')).toBeUndefined();
  });
});
