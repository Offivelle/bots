import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCb } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createGunzip, createGzip } from 'node:zlib';

/**
 * Move a whole world (history, agents' folders, automations, made objects and the company vault)
 * to another computer — from this Mac to your own server and back. The file is encrypted with a
 * password (scrypt → AES-256-GCM): without it, it is unreadable, and any change to it is caught.
 * Offivelle Bots' own access tokens never travel (each install has its own); connector keys only if
 * asked (--with-keys); the CLIs' logins (Claude, Codex) never — sign in again on the new computer.
 */

// The first bytes of every export file. Kept from before the rename on purpose: files people
// already exported must still open, and nobody sees these bytes.
const MAGIC = Buffer.from('MYWORLD-EXPORT\n');
const VERSION = 1;
const SALT = 16;
const IV = 12;
const TAG = 16;
const HEAD = MAGIC.length + 1 + SALT + IV;
const scrypt = promisify(scryptCb) as (
  pw: string,
  salt: Buffer,
  len: number,
  opts: object,
) => Promise<Buffer>;
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 512 * 1024 * 1024 };

type Area = 'home' | 'vault';
interface Entry {
  area: Area;
  path: string;
  size: number;
  mode: number;
}

const SKIP_DIRS = new Set(['.git', 'node_modules', '.tmp', '__pycache__', '.venv']);

/** Every file under `root` (relative paths), skipping caches and git. */
function walk(root: string, sub = ''): string[] {
  const dir = join(root, sub);
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = sub ? join(sub, e.name) : e.name;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) out.push(...walk(root, rel));
    } else if (e.isFile()) out.push(rel);
  }
  return out;
}

export interface ExportPlan {
  /** A consistent copy of world.db (from the daemon's backup, or the file itself when it is stopped). */
  db: string;
  home: string;
  vault?: string;
  withKeys?: boolean;
  /** Include the vault's own git history. */
  withHistory?: boolean;
}

/** What goes in: [area, relative path, absolute source]. */
export function exportFiles(plan: ExportPlan): Array<[Area, string, string]> {
  const files: Array<[Area, string, string]> = [['home', 'world.db', plan.db]];
  const home = plan.home;
  for (const f of walk(join(home, 'workspaces')))
    files.push(['home', join('workspaces', f), join(home, 'workspaces', f)]);
  for (const f of walk(join(home, 'props'))) files.push(['home', join('props', f), join(home, 'props', f)]);
  for (const f of walk(join(home, 'automations'))) {
    // Only what the owner approved (runs, inboxes and test copies are rebuilt).
    if (/^[^/]+\/approved\//.test(f.split(sep).join('/'))) {
      files.push(['home', join('automations', f), join(home, 'automations', f)]);
    }
  }
  if (existsSync(home)) {
    for (const e of readdirSync(home, { withFileTypes: true })) {
      if (e.isFile() && /\.(md|json|txt)$/.test(e.name)) files.push(['home', e.name, join(home, e.name)]);
    }
  }
  if (plan.withKeys) {
    for (const f of walk(join(home, 'runtime', 'connectors'))) {
      if (f.endsWith('.json'))
        files.push(['home', join('runtime', 'connectors', f), join(home, 'runtime', 'connectors', f)]);
    }
    if (existsSync(join(home, 'runtime', 'huggingface.json'))) {
      files.push(['home', join('runtime', 'huggingface.json'), join(home, 'runtime', 'huggingface.json')]);
    }
  }
  if (plan.vault && existsSync(plan.vault)) {
    const vault = plan.vault;
    const list = plan.withHistory ? walkWithGit(vault) : walk(vault);
    for (const f of list) {
      if (/^\.(offivelle|myworld)\/index\.db/.test(f.split(sep).join('/'))) continue; // rebuilt from the notes
      files.push(['vault', f, join(vault, f)]);
    }
  }
  return files;
}

function walkWithGit(root: string, sub = ''): string[] {
  const dir = join(root, sub);
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = sub ? join(sub, e.name) : e.name;
    if (e.isDirectory()) {
      if (e.name !== 'node_modules') out.push(...walkWithGit(root, rel));
    } else if (e.isFile()) out.push(rel);
  }
  return out;
}

async function* entries(files: Array<[Area, string, string]>): AsyncGenerator<Buffer> {
  for (const [area, path, from] of files) {
    let st: ReturnType<typeof statSync>;
    try {
      st = statSync(from);
    } catch {
      continue; // gone meanwhile
    }
    const head = Buffer.from(
      JSON.stringify({
        area,
        path: path.split(sep).join('/'),
        size: st.size,
        mode: st.mode & 0o777,
      } satisfies Entry),
    );
    const len = Buffer.alloc(4);
    len.writeUInt32BE(head.length);
    yield Buffer.concat([len, head]);
    let sent = 0;
    for await (const chunk of createReadStream(from)) {
      const b = chunk as Buffer;
      const take = b.subarray(0, Math.max(0, st.size - sent));
      sent += take.length;
      if (take.length) yield take;
      if (sent >= st.size) break;
    }
    // A file that shrank while reading: pad, so the archive stays readable.
    if (sent < st.size) yield Buffer.alloc(st.size - sent);
  }
  yield Buffer.alloc(4); // end
}

/** Write the encrypted world to `out`. Returns how many files and bytes went in. */
export async function exportWorld(
  out: string,
  passphrase: string,
  plan: ExportPlan,
): Promise<{ files: number; bytes: number }> {
  if (passphrase.length < 8) throw new Error('use a password of at least 8 characters');
  const files = exportFiles(plan);
  const salt = randomBytes(SALT);
  const iv = randomBytes(IV);
  const key = await scrypt(passphrase, salt, 32, SCRYPT);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  mkdirSync(dirname(out), { recursive: true });
  const tmp = `${out}.partial`;
  const file = createWriteStream(tmp, { mode: 0o600 });
  file.write(Buffer.concat([MAGIC, Buffer.from([VERSION]), salt, iv]));
  await pipeline(Readable.from(entries(files)), createGzip({ level: 6 }), cipher, file, { end: false });
  await new Promise<void>((resolve, reject) =>
    file.end(cipher.getAuthTag(), () => resolve()).on('error', reject),
  );
  renameSync(tmp, out);
  return { files: files.length, bytes: statSync(out).size };
}

/** Reads entries from the decrypted, unzipped stream and writes them under the staging folders. */
class Unpacker extends Writable {
  private buf = Buffer.alloc(0);
  private current?: { entry: Entry; left: number; out: ReturnType<typeof createWriteStream> };
  count = 0;
  done = false;

  constructor(private readonly roots: Record<Area, string>) {
    super();
  }

  private target(e: Entry): string {
    const root = this.roots[e.area];
    if (!root) throw new Error(`unknown area ${e.area}`);
    const p = normalize(join(root, e.path));
    const rel = relative(root, p);
    if (!rel || rel.startsWith('..') || rel.includes(`..${sep}`)) throw new Error(`refusing path ${e.path}`);
    return p;
  }

  override _write(chunk: Buffer, _enc: BufferEncoding, cb: (err?: Error | null) => void) {
    this.buf = Buffer.concat([this.buf, chunk]);
    this.drain()
      .then(() => cb())
      .catch((err: Error) => cb(err));
  }

  private async drain() {
    for (;;) {
      if (this.done) {
        this.buf = Buffer.alloc(0);
        return;
      }
      if (this.current) {
        const take = this.buf.subarray(0, this.current.left);
        if (take.length) {
          const out = this.current.out;
          if (!out.write(take)) await new Promise((r) => out.once('drain', r));
          this.current.left -= take.length;
          this.buf = this.buf.subarray(take.length);
        }
        if (this.current.left > 0) return;
        const out = this.current.out;
        await new Promise<void>((r) => out.end(() => r()));
        this.current = undefined;
        this.count++;
        continue;
      }
      if (this.buf.length < 4) return;
      const len = this.buf.readUInt32BE(0);
      if (len === 0) {
        this.done = true;
        continue;
      }
      if (len > 64 * 1024) throw new Error('damaged export');
      if (this.buf.length < 4 + len) return;
      const entry = JSON.parse(this.buf.subarray(4, 4 + len).toString('utf8')) as Entry;
      this.buf = this.buf.subarray(4 + len);
      const to = this.target(entry);
      mkdirSync(dirname(to), { recursive: true });
      const out = createWriteStream(to, { mode: entry.mode || 0o600 });
      if (entry.size === 0) {
        await new Promise<void>((r) => out.end(() => r()));
        this.count++;
        continue;
      }
      this.current = { entry, left: entry.size, out };
    }
  }
}

/**
 * Restore an export into `home` (and the vault into `vault`). Everything is unpacked into a
 * staging folder first and only moved into place once the password and the file check out.
 */
export async function importWorld(
  file: string,
  passphrase: string,
  target: { home: string; vault: string; force?: boolean },
): Promise<{ files: number; replaced?: string }> {
  const size = statSync(file).size;
  if (size < HEAD + TAG) throw new Error('not an Offivelle Bots export');
  const head = Buffer.alloc(HEAD);
  const tag = Buffer.alloc(TAG);
  const fd = openSync(file, 'r');
  try {
    readSync(fd, head, 0, HEAD, 0);
    readSync(fd, tag, 0, TAG, size - TAG);
  } finally {
    closeSync(fd);
  }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('not an Offivelle Bots export');
  if (head[MAGIC.length] !== VERSION)
    throw new Error('made by a newer Offivelle Bots — update this one first');
  const salt = head.subarray(MAGIC.length + 1, MAGIC.length + 1 + SALT);
  const iv = head.subarray(MAGIC.length + 1 + SALT, HEAD);
  if (existsSync(join(target.home, 'world.db')) && !target.force) {
    throw new Error(
      `there is already a world in ${target.home} — stop it and use --force to replace it (it is kept aside)`,
    );
  }
  const key = await scrypt(passphrase, salt, 32, SCRYPT);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const stage = join(dirname(target.home), `.offivelle-import-${Date.now()}`);
  const roots = { home: join(stage, 'home'), vault: join(stage, 'vault') };
  mkdirSync(roots.home, { recursive: true, mode: 0o700 });
  mkdirSync(roots.vault, { recursive: true });
  const unpack = new Unpacker(roots);
  try {
    await pipeline(
      createReadStream(file, { start: HEAD, end: size - TAG - 1 }),
      decipher,
      createGunzip(),
      unpack,
    );
  } catch (err) {
    rmSync(stage, { recursive: true, force: true });
    const msg = (err as Error).message;
    throw new Error(
      /auth|unable to authenticate|bad decrypt/i.test(msg)
        ? 'wrong password, or the file was changed'
        : `could not read the export: ${msg}`,
    );
  }
  if (!unpack.done) {
    rmSync(stage, { recursive: true, force: true });
    throw new Error('the export is incomplete');
  }
  // Move into place; what was there is kept aside, never deleted.
  let replaced: string | undefined;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  mkdirSync(target.home, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(roots.home)) {
    const dest = join(target.home, name);
    if (existsSync(dest)) {
      replaced ??= join(target.home, `replaced-${stamp}`);
      mkdirSync(replaced, { recursive: true });
      renameSync(dest, join(replaced, name));
    }
    renameSync(join(roots.home, name), dest);
  }
  for (const wal of ['world.db-wal', 'world.db-shm']) {
    if (existsSync(join(target.home, wal))) {
      replaced ??= join(target.home, `replaced-${stamp}`);
      mkdirSync(replaced, { recursive: true });
      renameSync(join(target.home, wal), join(replaced, wal));
    }
  }
  if (readdirSync(roots.vault).length > 0) {
    if (existsSync(target.vault)) {
      const aside = `${target.vault} (before import ${stamp})`;
      renameSync(target.vault, aside);
      replaced ??= aside;
    }
    mkdirSync(dirname(target.vault), { recursive: true });
    renameSync(roots.vault, target.vault);
  }
  rmSync(stage, { recursive: true, force: true });
  return { files: unpack.count, ...(replaced ? { replaced } : {}) };
}
