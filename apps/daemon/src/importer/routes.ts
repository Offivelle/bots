import { randomUUID } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { UpdateAgent } from '@offivelle/protocol';
import { here, paths, type Tokens } from '@offivelle/runtime';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { writeOwnBrief } from '../brief.ts';
import { CEO_AGENT_ID, HttpError, updateAgent } from '../company.ts';
import { catalogEntry } from '../connectors/catalog.ts';
import type { EventLog } from '../event-log.ts';
import type { Hub } from '../hub.ts';
import { ownBriefPath } from '../persona.ts';
import { isAdmin } from '../security.ts';
import type { Vault } from '../vault.ts';
import { planImport, SOURCE_NAMES, suggestApps } from './apply.ts';
import { type BigFiles, readChatExport } from './chats.ts';
import { type ExportFiles, type ImportPreview, type ImportSource, readExport } from './read.ts';
import { zipFile } from './zipfile.ts';

/**
 * "Bring your Muse / OpenClaw" (owner only):
 *   GET  /v1/import/found    another assistant's memory folder on this Mac (OpenClaw, Hermes)
 *   POST /v1/import/inspect  a data export (.zip as the body, or {path} of a .zip or folder on
 *                            this Mac) or {local: "openclaw"} → a preview
 *   POST /v1/import/apply    the owner's ticks → personality, brief, memory notes
 * Nothing is saved until "apply", and only what was ticked.
 */

/**
 * Where these apps keep their memory files on this Mac: their documented defaults and the same
 * settings they read (OpenClaw: OPENCLAW_WORKSPACE_DIR, OPENCLAW_STATE_DIR, OPENCLAW_PROFILE;
 * Hermes: HERMES_HOME). OFFIVELLE_IMPORT_* point tests elsewhere.
 */
const LOCAL: Partial<Record<ImportSource, () => string>> = {
  openclaw: () => {
    const env = process.env;
    if (env.OFFIVELLE_IMPORT_OPENCLAW) return env.OFFIVELLE_IMPORT_OPENCLAW;
    if (env.OPENCLAW_WORKSPACE_DIR) return env.OPENCLAW_WORKSPACE_DIR;
    if (env.OPENCLAW_STATE_DIR) return join(env.OPENCLAW_STATE_DIR, 'workspace');
    const profile = env.OPENCLAW_PROFILE?.replace(/[^\w-]/g, '');
    return join(homedir(), profile ? `.openclaw-${profile}` : '.openclaw', 'workspace');
  },
  hermes: () => process.env.OFFIVELLE_IMPORT_HERMES ?? process.env.HERMES_HOME ?? join(homedir(), '.hermes'),
};

const MAX_ZIP = 100 * 1024 * 1024;
const PREVIEW_TTL = 30 * 60_000;

/** A folder's files (no links followed, no hidden or key folders entered), read only when used. */
export function folderFiles(root: string, depth = 4): ExportFiles {
  const files: ExportFiles = new Map();
  const walk = (dir: string, rel: string, left: number) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (files.size >= 2000) return;
      const abs = join(dir, name);
      const path = rel ? `${rel}/${name}` : name;
      let st: ReturnType<typeof lstatSync>;
      try {
        st = lstatSync(abs);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (left > 0 && !/^(\.|node_modules$|sessions$|logs?$|cache$)/.test(name)) walk(abs, path, left - 1);
      } else if (st.isFile()) {
        files.set(path, () => readFileSync(abs));
      }
    }
  };
  walk(root, '', depth);
  return files;
}

/** The big files of an export that was unpacked into a folder (read a piece at a time). */
function folderBig(root: string, files: ExportFiles): BigFiles {
  const sizes = new Map<string, number>();
  for (const path of files.keys()) {
    if (!/\.json$/i.test(path)) continue;
    try {
      sizes.set(path, statSync(join(root, path)).size);
    } catch {
      // gone since it was listed
    }
  }
  return { sizes, stream: (name) => createReadStream(join(root, name)) };
}

/**
 * Claude Code's notes on this Mac: its instructions file and each project's memory folder, and
 * nothing else. The rest of that folder is never listed or opened (on some computers Claude
 * keeps its sign-in there).
 */
export function claudeNotes(): ExportFiles {
  const root = process.env.OFFIVELLE_IMPORT_CLAUDE ?? join(homedir(), '.claude');
  const files: ExportFiles = new Map();
  const plain = (abs: string) => {
    try {
      const st = lstatSync(abs);
      return st.isFile() && !st.isSymbolicLink();
    } catch {
      return false;
    }
  };
  if (plain(join(root, 'CLAUDE.md'))) files.set('CLAUDE.md', () => readFileSync(join(root, 'CLAUDE.md')));
  let projects: string[] = [];
  try {
    projects = readdirSync(join(root, 'projects'));
  } catch {
    projects = [];
  }
  for (const project of projects) {
    const dir = join(root, 'projects', project, 'memory');
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (files.size >= 600) return files;
      if (/\.md$/i.test(name) && plain(join(dir, name)))
        files.set(`projects/${project}/memory/${name}`, () => readFileSync(join(dir, name)));
    }
  }
  return files;
}

/** The notes of an export, and (for a ChatGPT or Claude export) what its big files hold. */
async function readAll(files: ExportFiles, big?: BigFiles): Promise<ImportPreview> {
  const preview = readExport(files);
  const chats = big ? await readChatExport(big) : null;
  if (!chats) return preview;
  const whole = chats.pieces.filter((p) => p.kind === 'chat');
  return {
    ...preview,
    source: chats.source,
    pieces: [...chats.pieces.filter((p) => p.kind !== 'chat'), ...preview.pieces, ...whole],
    skipped: [...preview.skipped, ...chats.skipped],
  };
}

export function importRoutes(
  app: FastifyInstance,
  deps: { tokens: Tokens; log: EventLog; hub: Hub; vault?: Vault },
): void {
  const { tokens, log, hub, vault } = deps;
  const previews = new Map<string, { preview: ImportPreview; at: number }>();
  const keep = (preview: ImportPreview) => {
    const now = Date.now();
    for (const [id, p] of previews) if (now - p.at > PREVIEW_TTL) previews.delete(id);
    const id = randomUUID();
    previews.set(id, { preview, at: now });
    return {
      previewId: id,
      ...preview,
      sourceName: SOURCE_NAMES[preview.source],
      apps: suggestApps(preview).flatMap((id) => {
        const entry = catalogEntry(id);
        return entry ? [{ id, name: entry.name }] : [];
      }),
    };
  };

  app.addContentTypeParser(
    ['application/zip', 'application/x-zip-compressed'],
    { parseAs: 'buffer', bodyLimit: MAX_ZIP },
    (_req, body, done) => done(null, body),
  );

  app.get('/v1/import/found', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const found = Object.entries(LOCAL)
      .map(([source, dir]) => ({ source: source as ImportSource, path: dir() }))
      .filter((f) => existsSync(f.path))
      .map((f) => ({ ...f, name: SOURCE_NAMES[f.source], path: f.path.replace(homedir(), '~') }));
    const notes = claudeNotes().size;
    if (notes > 0)
      found.push({
        source: 'claude',
        name: 'Claude Code',
        path: `${notes} ${notes === 1 ? 'note' : 'notes'} it keeps about your projects`,
      });
    return { found };
  });

  app.post('/v1/import/inspect', { bodyLimit: MAX_ZIP }, async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    if (Buffer.isBuffer(req.body)) {
      // Kept in a file while it is read, so a big conversations file is never held whole.
      const tmp = join(paths().home, 'tmp');
      mkdirSync(tmp, { recursive: true, mode: 0o700 });
      const file = join(tmp, `import-${randomUUID()}.zip`);
      writeFileSync(file, req.body, { mode: 0o600 });
      let zip: ReturnType<typeof zipFile> | undefined;
      try {
        zip = zipFile(file);
        return keep(await readAll(zip.files, zip));
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(400, `That file couldn't be opened: ${(err as Error).message}.`);
      } finally {
        zip?.close();
        rmSync(file, { force: true });
      }
    }
    const parsed = z
      .union([
        z.object({ local: z.enum(['openclaw', 'hermes', 'claude']) }),
        z.object({ path: z.string().min(1).max(1024) }),
      ])
      .safeParse(req.body);
    if (!parsed.success)
      throw new HttpError(400, here('Send a .zip export, a {"path"} on this Mac, or {"local": "openclaw"}.'));
    if ('local' in parsed.data) {
      const which = parsed.data.local;
      if (which === 'claude') {
        const notes = claudeNotes();
        if (notes.size === 0) throw new HttpError(404, here('Claude Code has no notes on this Mac.'));
        return keep({ ...readExport(notes), source: 'claude' });
      }
      const dir = LOCAL[which]?.();
      if (!dir || !existsSync(dir))
        throw new HttpError(404, here(`${SOURCE_NAMES[which]} isn't on this Mac.`));
      return keep({ ...readExport(folderFiles(dir)), source: which });
    }
    // A file or folder on this Mac (the Mac app passes a dropped file's path): a big export is
    // read in place instead of being uploaded.
    const path = resolve(parsed.data.path.replace(/^~(?=\/|$)/, homedir()));
    if (path.startsWith(paths().home)) throw new HttpError(400, 'That’s Offivelle Bots’ own folder.');
    let st: ReturnType<typeof statSync>;
    try {
      st = statSync(path);
    } catch {
      throw new HttpError(404, 'That file isn’t there any more.');
    }
    if (st.isDirectory()) {
      const files = folderFiles(path);
      return keep(await readAll(files, folderBig(path, files)));
    }
    if (!/\.zip$/i.test(path)) throw new HttpError(400, 'Choose the .zip file of the export, or its folder.');
    let zip: ReturnType<typeof zipFile>;
    try {
      zip = zipFile(path);
    } catch (err) {
      throw new HttpError(400, `That file couldn't be opened: ${(err as Error).message}.`);
    }
    try {
      return keep(await readAll(zip.files, zip));
    } finally {
      zip.close();
    }
  });

  app.post('/v1/import/apply', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = z
      .object({
        previewId: z.string().max(64),
        picks: z.array(z.string().max(32)).max(900),
        agentId: z.string().max(64).optional(),
        useName: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    const kept = previews.get(parsed.data.previewId);
    if (!kept) throw new HttpError(410, 'This preview has expired — open the export again.');
    const agent = log.state.agents[parsed.data.agentId ?? CEO_AGENT_ID];
    if (!agent) throw new HttpError(404, 'No such agent.');
    let brief = '';
    try {
      brief = existsSync(ownBriefPath()) ? readFileSync(ownBriefPath(), 'utf8') : '';
    } catch {
      brief = '';
    }
    const plan = planImport(
      kept.preview,
      new Set(parsed.data.picks),
      { agent, brief },
      {
        ...(parsed.data.useName !== undefined ? { useName: parsed.data.useName } : {}),
        today: new Date().toLocaleDateString('sv'),
      },
    );
    if (plan.notes.length && !vault) throw new HttpError(409, 'The memory folder isn’t set up yet.');

    if (plan.instructions !== undefined || plan.name)
      updateAgent(
        log,
        hub,
        agent.id,
        UpdateAgent.parse({
          ...(plan.instructions !== undefined ? { instructions: plan.instructions } : {}),
          ...(plan.name ? { name: plan.name } : {}),
        }),
      );
    if (plan.brief !== undefined) writeOwnBrief(plan.brief);
    const source = SOURCE_NAMES[kept.preview.source];
    const notes: string[] = [];
    for (const n of plan.notes)
      if (vault) notes.push(await vault.create(n.path, n.content, `Brought from ${source}`));
    previews.delete(parsed.data.previewId);
    return {
      personality: plan.instructions !== undefined,
      ...(plan.name ? { name: plan.name } : {}),
      brief: plan.brief !== undefined,
      notes,
    };
  });
}
