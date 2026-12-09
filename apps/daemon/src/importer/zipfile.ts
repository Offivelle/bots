import { closeSync, createReadStream, fstatSync, openSync, readSync } from 'node:fs';
import { createInflateRaw, inflateRawSync } from 'node:zlib';
import type { ExportFiles } from './read.ts';

/**
 * A zip file read in place: only its list of files and the few notes we use are read, so a Muse
 * export of several gigabytes never has to fit in memory (or be uploaded). Handles zip64 (archives
 * over 4 GB). Each entry is read on demand and refused above `maxEntry` bytes before unpacking.
 */
export function zipFile(
  path: string,
  maxEntry = 512 * 1024,
): {
  files: ExportFiles;
  /** Each entry's unpacked size. */
  sizes: Map<string, number>;
  /** One entry, unpacked a piece at a time (for the big ones that must not be held whole). */
  stream: (name: string) => AsyncIterable<Buffer>;
  close: () => void;
} {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const read = (at: number, length: number) => {
      const buf = Buffer.alloc(length);
      const got = readSync(fd, buf, 0, length, at);
      return buf.subarray(0, got);
    };
    const tailAt = Math.max(0, size - 65_557);
    const tail = read(tailAt, size - tailAt);
    let end = -1;
    for (let i = tail.length - 22; i >= 0; i--)
      if (tail.readUInt32LE(i) === 0x06054b50) {
        end = i;
        break;
      }
    if (end < 0) throw new Error('it is not a zip file');
    let count = tail.readUInt16LE(end + 10);
    let cdSize = tail.readUInt32LE(end + 12);
    let cdAt = tail.readUInt32LE(end + 16);
    // Zip64: the real numbers are in the zip64 end record, found through its locator.
    if (cdAt === 0xffffffff || count === 0xffff || cdSize === 0xffffffff) {
      const loc = end - 20;
      if (loc < 0 || tail.readUInt32LE(loc) !== 0x07064b50) throw new Error('the file is damaged');
      const rec = read(Number(tail.readBigUInt64LE(loc + 8)), 56);
      if (rec.readUInt32LE(0) !== 0x06064b50) throw new Error('the file is damaged');
      count = Number(rec.readBigUInt64LE(32));
      cdSize = Number(rec.readBigUInt64LE(40));
      cdAt = Number(rec.readBigUInt64LE(48));
    }
    if (cdSize > 256 * 1024 * 1024) throw new Error('its list of files is too big');
    const cd = read(cdAt, cdSize);
    const files: ExportFiles = new Map();
    const sizes = new Map<string, number>();
    const where = new Map<string, { method: number; packed: number; local: number }>();
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const method = cd.readUInt16LE(p + 10);
      let packed = cd.readUInt32LE(p + 20);
      let unpacked = cd.readUInt32LE(p + 24);
      const nameLength = cd.readUInt16LE(p + 28);
      const extraLength = cd.readUInt16LE(p + 30);
      let local = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nameLength);
      // Zip64 sizes and offset live in the extra field (id 0x0001), in this order, when maxed out.
      let x = p + 46 + nameLength;
      const xEnd = x + extraLength;
      while (x + 4 <= xEnd) {
        const id = cd.readUInt16LE(x);
        const len = cd.readUInt16LE(x + 2);
        if (id === 0x0001) {
          let q = x + 4;
          if (unpacked === 0xffffffff) {
            unpacked = Number(cd.readBigUInt64LE(q));
            q += 8;
          }
          if (packed === 0xffffffff) {
            packed = Number(cd.readBigUInt64LE(q));
            q += 8;
          }
          if (local === 0xffffffff) local = Number(cd.readBigUInt64LE(q));
        }
        x += 4 + len;
      }
      p = xEnd + cd.readUInt16LE(p + 32);
      sizes.set(name, unpacked);
      where.set(name, { method, packed, local });
      files.set(name, () => {
        if (unpacked > maxEntry) throw new Error(`bigger than ${Math.round(maxEntry / 1024)} KB`);
        const head = read(local, 30);
        if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50) throw new Error('the file is damaged');
        const raw = read(local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), packed);
        if (method === 0) return raw;
        if (method === 8) return inflateRawSync(raw, { maxOutputLength: Math.max(unpacked, 1) });
        throw new Error(`it uses a zip compression Offivelle Bots doesn't read (${method})`);
      });
    }
    const stream = (name: string): AsyncIterable<Buffer> => {
      const e = where.get(name);
      if (!e) throw new Error(`no “${name}” in the file`);
      const head = read(e.local, 30);
      if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50) throw new Error('the file is damaged');
      const start = e.local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      if (e.packed === 0) return (async function* () {})();
      const raw = createReadStream(path, { start, end: start + e.packed - 1 });
      if (e.method === 0) return raw;
      if (e.method === 8) return raw.pipe(createInflateRaw());
      raw.destroy();
      throw new Error(`it uses a zip compression Offivelle Bots doesn't read (${e.method})`);
    };
    return { files, sizes, stream, close: () => closeSync(fd) };
  } catch (err) {
    closeSync(fd);
    throw err;
  }
}
