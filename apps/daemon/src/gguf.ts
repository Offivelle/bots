/**
 * Reads what a local model needs from the header of its GGUF file (the first few MB are
 * enough): how many parameters it has and how many are active per token, and how much memory
 * its context (the KV cache) takes per token. Used by the model catalog builder.
 */

export class NeedMoreBytes extends Error {}

type Value = number | bigint | boolean | string | Value[] | { skipped: number };

class Reader {
  offset = 0;
  constructor(private readonly buf: Buffer) {}
  private need(n: number) {
    if (this.offset + n > this.buf.length)
      throw new NeedMoreBytes(`header is longer than ${this.buf.length}`);
  }
  u32() {
    this.need(4);
    const v = this.buf.readUInt32LE(this.offset);
    this.offset += 4;
    return v;
  }
  u64() {
    this.need(8);
    const v = this.buf.readBigUInt64LE(this.offset);
    this.offset += 8;
    return Number(v);
  }
  str() {
    const n = this.u64();
    this.need(n);
    const v = this.buf.toString('utf8', this.offset, this.offset + n);
    this.offset += n;
    return v;
  }
  scalar(type: number): number | bigint | boolean | string {
    const sizes: Record<number, number> = {
      0: 1,
      1: 1,
      2: 2,
      3: 2,
      4: 4,
      5: 4,
      6: 4,
      7: 1,
      10: 8,
      11: 8,
      12: 8,
    };
    if (type === 8) return this.str();
    const size = sizes[type];
    if (size === undefined) throw new Error(`unknown GGUF value type ${type}`);
    this.need(size);
    const at = this.offset;
    this.offset += size;
    switch (type) {
      case 0:
        return this.buf.readUInt8(at);
      case 1:
        return this.buf.readInt8(at);
      case 2:
        return this.buf.readUInt16LE(at);
      case 3:
        return this.buf.readInt16LE(at);
      case 4:
        return this.buf.readUInt32LE(at);
      case 5:
        return this.buf.readInt32LE(at);
      case 6:
        return this.buf.readFloatLE(at);
      case 7:
        return this.buf.readUInt8(at) !== 0;
      case 10:
        return this.buf.readBigUInt64LE(at);
      case 11:
        return this.buf.readBigInt64LE(at);
      default:
        return this.buf.readDoubleLE(at);
    }
  }
  value(type: number): Value {
    if (type !== 9) return this.scalar(type);
    const inner = this.u32();
    const count = this.u64();
    // Vocabularies are huge string arrays: skip them, keep small numeric arrays (per-layer settings).
    if (inner === 8 || count > 4096) {
      for (let i = 0; i < count; i++) this.value(inner);
      return { skipped: count };
    }
    return Array.from({ length: count }, () => this.value(inner));
  }
}

export interface GgufHeader {
  meta: Record<string, Value>;
  tensors: Array<{ name: string; elements: number }>;
}

export function readGgufHeader(buf: Buffer): GgufHeader {
  const r = new Reader(buf);
  if (r.u32() !== 0x46554747) throw new Error('not a GGUF file');
  const version = r.u32();
  if (version < 2) throw new Error(`GGUF version ${version} is too old`);
  const tensorCount = r.u64();
  const kvCount = r.u64();
  const meta: Record<string, Value> = {};
  for (let i = 0; i < kvCount; i++) {
    const key = r.str();
    meta[key] = r.value(r.u32());
  }
  const tensors: GgufHeader['tensors'] = [];
  for (let i = 0; i < tensorCount; i++) {
    const name = r.str();
    const dims = r.u32();
    let elements = 1;
    for (let d = 0; d < dims; d++) elements *= r.u64();
    r.u32(); // type
    r.u64(); // offset
    tensors.push({ name, elements });
  }
  return { meta, tensors };
}

const num = (v: Value | undefined): number | undefined =>
  typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : undefined;
const perLayer = (v: Value | undefined, layers: number): number[] | undefined => {
  if (Array.isArray(v)) return v.map((x) => num(x) ?? (x === true ? 1 : 0));
  const n = num(v);
  return n === undefined ? undefined : Array.from({ length: layers }, () => n);
};

export interface ModelShape {
  architecture: string;
  layers: number;
  params: number;
  activeParams: number;
  /** KV cache bytes per token of context (f16), counting only layers whose cache grows. */
  kvBytesPerToken: number;
  /** Fixed KV bytes from sliding-window layers (their cache stops at the window). */
  kvFixedBytes: number;
  kind: 'dense' | 'moe' | 'hybrid';
  contextLength?: number;
}

/** Parameters and memory per token from a GGUF header. */
export function modelShape({ meta, tensors }: GgufHeader): ModelShape {
  const arch = String(meta['general.architecture'] ?? 'llama');
  const k = (name: string) => meta[`${arch}.${name}`];
  const layers = num(k('block_count')) ?? 0;
  const embed = num(k('embedding_length')) ?? 0;
  const heads = perLayer(k('attention.head_count'), layers) ?? [];
  const kvHeads = perLayer(k('attention.head_count_kv'), layers) ?? heads;
  const headDim = (i: number) => (heads[i] ? embed / (heads[i] as number) : 0);
  const keyLen = num(k('attention.key_length'));
  const valueLen = num(k('attention.value_length'));
  const window = num(k('attention.sliding_window'));
  const swaKey = num(k('attention.key_length_swa'));
  const swaValue = num(k('attention.value_length_swa'));
  const pattern = k('attention.sliding_window_pattern');
  const interval = num(k('full_attention_interval'));
  // Which layers slide: an explicit per-layer list, "every Nth layer is global", or (gpt-oss) every other.
  const sliding = (i: number): boolean => {
    if (!window) return false;
    if (Array.isArray(pattern)) return !!pattern[i];
    const every = num(pattern) ?? (arch.startsWith('gpt-oss') || arch === 'gptoss' ? 2 : undefined);
    return every ? (i + 1) % every !== 0 : false;
  };
  let perToken = 0;
  let fixed = 0;
  let hybrid = false;
  for (let i = 0; i < layers; i++) {
    const kv = kvHeads[i] ?? 0;
    // Hybrid models keep attention on some layers only (the rest are linear / state-space).
    if (kv === 0 || (interval && (i + 1) % interval !== 0)) {
      hybrid = true;
      continue;
    }
    const swa = sliding(i);
    const kd = (swa ? swaKey : undefined) ?? keyLen ?? headDim(i);
    const vd = (swa ? swaValue : undefined) ?? valueLen ?? kd;
    const bytes = kv * (kd + vd) * 2;
    if (swa && window) fixed += bytes * window;
    else perToken += bytes;
  }
  const expertCount = num(k('expert_count')) ?? 0;
  const expertUsed = num(k('expert_used_count')) ?? 0;
  let params = 0;
  let active = 0;
  for (const t of tensors) {
    params += t.elements;
    // Routed experts (`…_exps`) are only partly used per token; shared experts always are.
    active += expertCount && /_exps\b/.test(t.name) ? (t.elements * expertUsed) / expertCount : t.elements;
  }
  return {
    architecture: arch,
    layers,
    params: params / 1e9,
    activeParams: active / 1e9,
    kvBytesPerToken: perToken,
    kvFixedBytes: fixed,
    kind: hybrid ? 'hybrid' : expertCount > 0 ? 'moe' : 'dense',
    ...(num(k('context_length')) ? { contextLength: num(k('context_length')) } : {}),
  };
}
