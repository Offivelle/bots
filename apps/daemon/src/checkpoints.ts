import { createHash } from 'node:crypto';
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { Receipt } from '@offivelle/protocol';
import { paths } from '@offivelle/runtime';

/**
 * Undo for an agent's work. Before a job starts, the agent's own folders are remembered: every
 * file's content is kept once under its fingerprint (so an unchanged file costs nothing the
 * second time, and on a Mac the copy shares the disk space of the original). When the job ends,
 * the difference is the receipt ("2 new files, 1 changed"); "Undo" puts the folders back exactly
 * as they were.
 *
 * No git needed and none touched: an agent working on a project keeps its commits; only the
 * files in its folders go back. Folders that are other programs' business (node_modules, .git,
 * build output) are neither remembered nor put back.
 */

/** Folders that are not the agent's work: fetched or built from it, or another tool's records. */
const SKIP = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'build',
  '.next',
  '.cache',
  'target',
  '.DS_Store',
]);
/** More than this and the folder isn't remembered at all (the receipt says so). */
const MAX_FILES = 5000;
/** A bigger file is noted but not copied: it can't be put back. */
const MAX_FILE = 25 * 1024 * 1024;
/** A file's time must be this much older than a look for that look to vouch for it (see scan). */
const SETTLED_MS = 2500;
/** How many jobs back an agent's work can be undone. */
const KEEP = 20;

interface Kept {
  /** The content's fingerprint; missing for a file too big to keep. */
  h?: string;
  size: number;
  mtime: number;
  mode: number;
}
interface Manifest {
  v: 1;
  agentId: string;
  runId: string;
  ts: number;
  /** One entry per folder, in the order given: path inside the folder → what was there. */
  folders: Array<{ root: string; files: Record<string, Kept> }>;
}

/**
 * Make `root/rel` safe to write: every folder on the way is a real folder, and the place itself
 * is free. A link found where the checkpoint had a folder or a file is something the job put
 * there (a link can point anywhere on the computer): the link is removed, never written through.
 */
function clearWay(root: string, rel: string): string {
  const parts = rel.split('/');
  let at = root;
  parts.forEach((part, n) => {
    at = join(at, part);
    const last = n === parts.length - 1;
    let stat: ReturnType<typeof lstatSync> | undefined;
    try {
      stat = lstatSync(at);
    } catch {
      stat = undefined;
    }
    if (stat?.isSymbolicLink()) {
      unlinkSync(at);
      stat = undefined;
    }
    if (last) {
      if (stat?.isDirectory()) rmSync(at, { recursive: true, force: true });
    } else if (!stat) mkdirSync(at);
    else if (!stat.isDirectory()) {
      rmSync(at, { force: true });
      mkdirSync(at);
    }
  });
  return at;
}

/** Remove the folders a removed file leaves empty, up to (not including) `root`. */
function tidyUp(root: string, rel: string): void {
  let dir = dirname(rel);
  while (dir && dir !== '.') {
    try {
      rmdirSync(join(root, dir)); // fails, and stops us, as soon as a folder still holds something
    } catch {
      return;
    }
    dir = dirname(dir);
  }
}

const fingerprint = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

export class Checkpoints {
  /** The checkpoint of the job in progress, per agent. */
  private readonly open = new Map<string, Manifest>();

  constructor(private readonly root: string = join(paths().home, 'checkpoints')) {}

  private object(hash: string): string {
    return join(this.root, 'objects', hash.slice(0, 2), hash);
  }
  private manifestFile(agentId: string, runId: string): string {
    return join(this.root, 'agents', agentId, `${runId}.json`);
  }

  /** Every file under `root` that is the agent's work. Null: too many to remember. */
  /**
   * `before` and `beforeAt`: what an earlier look found, and when. A file is taken as unchanged
   * (and not read again) only if its size and time are the same AND its time lies clearly before
   * that earlier look: a file written in the same moment could have changed again without its
   * time moving on (clocks on some disks only count whole seconds).
   */
  private scan(root: string, before?: Record<string, Kept>, beforeAt = 0): Record<string, Kept> | null {
    const files: Record<string, Kept> = {};
    let count = 0;
    const walk = (dir: string, rel: string): boolean => {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return true; // gone, or not ours to read
      }
      for (const name of names.sort()) {
        if (SKIP.has(name)) continue;
        const path = join(dir, name);
        const inside = rel ? `${rel}/${name}` : name;
        let stat: ReturnType<typeof lstatSync>;
        try {
          stat = lstatSync(path);
        } catch {
          continue;
        }
        if (stat.isSymbolicLink()) continue; // never followed: a link can point anywhere
        if (stat.isDirectory()) {
          if (!walk(path, inside)) return false;
        } else if (stat.isFile()) {
          count += 1;
          if (count > MAX_FILES) return false;
          const kept: Kept = { size: stat.size, mtime: Math.round(stat.mtimeMs), mode: stat.mode & 0o777 };
          if (stat.size <= MAX_FILE) {
            // Same size and time as last time, and settled well before it: the same content.
            const was = before?.[inside];
            try {
              kept.h =
                was?.h &&
                was.size === kept.size &&
                was.mtime === kept.mtime &&
                kept.mtime < beforeAt - SETTLED_MS
                  ? was.h
                  : fingerprint(path);
            } catch {
              continue; // unreadable: leave it alone
            }
          }
          files[inside] = kept;
        }
      }
      return true;
    };
    return walk(root, '') ? files : null;
  }

  /** The newest manifest kept for this agent (its hashes save re-reading unchanged files). */
  private newest(agentId: string): Manifest | null {
    const dir = join(this.root, 'agents', agentId);
    let best: Manifest | null = null;
    try {
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.json')) continue;
        const m = JSON.parse(readFileSync(join(dir, name), 'utf8')) as Manifest;
        if (!best || m.ts > best.ts) best = m;
      }
    } catch {
      return null;
    }
    return best;
  }

  /**
   * Remember the folders as they are now, before a job. A job already in progress for this agent
   * keeps its first checkpoint (a retry on another brain is the same job). False: the folders
   * are too big to remember, so this job can't be undone.
   */
  take(agentId: string, runId: string, folders: readonly string[], ts = Date.now()): boolean {
    if (this.open.has(agentId)) return true;
    const last = this.newest(agentId);
    const manifest: Manifest = { v: 1, agentId, runId, ts, folders: [] };
    for (const root of folders) {
      const before = last?.folders.find((f) => f.root === root)?.files;
      const files = existsSync(root) ? this.scan(root, before, last?.ts) : {};
      if (!files) return false;
      for (const [rel, kept] of Object.entries(files)) {
        if (!kept.h) continue;
        const to = this.object(kept.h);
        if (existsSync(to)) continue;
        mkdirSync(dirname(to), { recursive: true });
        try {
          // Shares disk space with the original where the file system can (APFS, btrfs).
          copyFileSync(join(root, rel), to, constants.COPYFILE_FICLONE);
        } catch {
          delete files[rel]; // changed under us: not remembered
        }
      }
      manifest.folders.push({ root, files });
    }
    const file = this.manifestFile(agentId, runId);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(manifest));
    this.open.set(agentId, manifest);
    return true;
  }

  private load(agentId: string, runId: string): Manifest | null {
    if (!/^[\w-]+$/.test(runId) || !/^[\w.-]+$/.test(agentId)) return null;
    try {
      return JSON.parse(readFileSync(this.manifestFile(agentId, runId), 'utf8')) as Manifest;
    } catch {
      return null;
    }
  }

  /** What is different now from a checkpoint. Null when nothing is. */
  private difference(manifest: Manifest): Receipt | null {
    const created: string[] = [];
    const changed: string[] = [];
    const removed: string[] = [];
    let lost = 0;
    for (const folder of manifest.folders) {
      const now = this.scan(folder.root, folder.files, manifest.ts);
      if (!now) return null;
      for (const [rel, kept] of Object.entries(now)) {
        const was = folder.files[rel];
        if (!was) created.push(rel);
        else if (was.h !== kept.h || (!was.h && (was.size !== kept.size || was.mtime !== kept.mtime))) {
          changed.push(rel);
          if (!was.h) lost += 1;
        }
      }
      for (const [rel, was] of Object.entries(folder.files)) {
        if (now[rel]) continue;
        removed.push(rel);
        if (!was.h) lost += 1;
      }
    }
    const total = created.length + changed.length + removed.length;
    if (total === 0) return null;
    const some = (list: string[]) => list.slice(0, 40);
    return {
      runId: manifest.runId,
      created: some(created),
      changed: some(changed),
      removed: some(removed),
      total,
      ...(lost > 0 ? { lost } : {}),
    };
  }

  /**
   * The job is over: what it changed, for the receipt. Null when it changed nothing (its
   * checkpoint is dropped), or when no checkpoint was taken.
   */
  finish(agentId: string): Receipt | null {
    const manifest = this.open.get(agentId);
    if (!manifest) return null;
    this.open.delete(agentId);
    const receipt = this.difference(manifest);
    if (!receipt) rmSync(this.manifestFile(agentId, manifest.runId), { force: true });
    this.prune(agentId);
    return receipt;
  }

  /** Whether this job's changes can still be undone. */
  has(agentId: string, runId: string): boolean {
    return this.load(agentId, runId) !== null;
  }

  /**
   * Put the agent's folders back as they were before job `runId`. The state just before the undo
   * is remembered under `safetyId`, so the undo itself can be undone. Returns what was put back.
   */
  restore(agentId: string, runId: string, safetyId: string): Receipt | null {
    const manifest = this.load(agentId, runId);
    if (!manifest) return null;
    this.open.delete(agentId);
    this.take(
      agentId,
      safetyId,
      manifest.folders.map((f) => f.root),
    );
    for (const folder of manifest.folders) {
      const now = this.scan(folder.root, folder.files, manifest.ts) ?? {};
      // What the job made goes away…
      for (const rel of Object.keys(now)) {
        if (folder.files[rel]) continue;
        rmSync(join(folder.root, rel), { force: true });
        tidyUp(folder.root, rel);
      }
      // …and what it changed or removed comes back.
      for (const [rel, was] of Object.entries(folder.files)) {
        if (!was.h || now[rel]?.h === was.h) continue;
        const from = this.object(was.h);
        if (!existsSync(from)) continue;
        const to = clearWay(folder.root, rel);
        copyFileSync(from, to);
        chmodSync(to, was.mode);
      }
    }
    // The safety checkpoint, compared with now, is exactly what the undo did.
    return this.finish(agentId);
  }

  /** Keep the newest checkpoints of an agent; drop the rest and any content nothing refers to. */
  prune(agentId: string, keep = KEEP): void {
    const dir = join(this.root, 'agents', agentId);
    let manifests: Manifest[];
    try {
      manifests = readdirSync(dir)
        .filter((n) => n.endsWith('.json'))
        .map((n) => JSON.parse(readFileSync(join(dir, n), 'utf8')) as Manifest)
        .sort((a, b) => b.ts - a.ts);
    } catch {
      return;
    }
    if (manifests.length <= keep) return;
    for (const old of manifests.slice(keep)) rmSync(this.manifestFile(agentId, old.runId), { force: true });
    this.sweep();
  }

  /** Remove kept content that no checkpoint of any agent refers to any more. */
  private sweep(): void {
    const used = new Set<string>();
    const agents = join(this.root, 'agents');
    try {
      for (const agent of readdirSync(agents)) {
        for (const name of readdirSync(join(agents, agent))) {
          if (!name.endsWith('.json')) continue;
          const m = JSON.parse(readFileSync(join(agents, agent, name), 'utf8')) as Manifest;
          for (const folder of m.folders)
            for (const kept of Object.values(folder.files)) if (kept.h) used.add(kept.h);
        }
      }
      const objects = join(this.root, 'objects');
      for (const shard of readdirSync(objects)) {
        for (const hash of readdirSync(join(objects, shard))) {
          if (!used.has(hash)) rmSync(join(objects, shard, hash), { force: true });
        }
      }
    } catch {
      // nothing kept yet, or a file went away meanwhile: the next sweep gets it
    }
  }
}
