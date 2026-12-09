import type { Tokens } from '@offivelle/runtime';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../company.ts';
import { patchSecret } from '../connectors/store.ts';
import { isAdmin } from '../security.ts';
import { AppSpec, type Apps, keysFor } from './app.ts';
import { type Library, librarySecretId } from './manager.ts';
import type { LibraryTools } from './tools.ts';

/**
 * Routes for apps with a window: open one (owner only — it starts the app and gives its
 * address), what it is doing, the key agents use with it, and Apple's container tool for the
 * bigger apps (installing it is the owner's click; macOS asks for the Mac password).
 */
export function libraryAppRoutes(
  app: FastifyInstance,
  deps: { tokens: Tokens; library: Library; apps: Apps; tools: LibraryTools },
): void {
  const { tokens, library, apps, tools } = deps;
  const idOf = (req: { params: unknown }) => (req.params as { id: string }).id;

  /** Start an installed app and get its address (the Mac app opens it in its own window). */
  app.post('/v1/library/:id/open', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return apps.open(idOf(req));
  });

  /** An app's state: running or not, its address, and whether agents can use it yet. */
  app.get('/v1/library/:id/app', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = idOf(req);
    const got = library.installedFiles(id);
    const spec = got ? AppSpec.safeParse(got.manifest.spec) : undefined;
    if (!got || !spec?.success) throw new HttpError(404, `“${id}” isn't an installed app`);
    const keys = keysFor(spec.data.mcp);
    return {
      runs: spec.data.runs,
      running: apps.isRunning(id),
      agents: !spec.data.mcp ? 'none' : apps.keysReady(id, got.manifest) ? 'ready' : 'needs-key',
      keys: keys.map((k) => {
        const o = got.manifest.options.find((x) => x.key === k);
        return { key: k, label: o?.label ?? k, ...(o?.help ? { help: o.help } : {}) };
      }),
      ...(spec.data.keyHelp ? { keyHelp: spec.data.keyHelp } : {}),
      data: apps.dataDir(id),
    };
  });

  /**
   * The owner adds or changes an item's keys after installing (an app's key is made in the app
   * itself, once it runs). They go to the key store; agents never see them. For an app, its
   * tools are then recorded (their fingerprints), as when a tool is installed.
   */
  app.post('/v1/library/:id/keys', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = idOf(req);
    const parsed = z
      .object({ secrets: z.record(z.string(), z.string().min(1).max(4000)) })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'give the keys to save' });
    const got = library.installedFiles(id);
    if (!got) throw new HttpError(404, `“${id}” isn't installed`);
    const allowed = new Set(got.manifest.options.filter((o) => o.type === 'secret').map((o) => o.key));
    const unknown = Object.keys(parsed.data.secrets).filter((k) => !allowed.has(k));
    if (unknown.length) return reply.code(400).send({ error: `it has no key called ${unknown.join(', ')}` });
    patchSecret(librarySecretId(id), parsed.data.secrets);
    // It starts again with the new key the next time it is used.
    await library.stop(id);
    const spec = AppSpec.safeParse(got.manifest.spec);
    if (got.manifest.kind === 'app' && spec.success && spec.data.mcp && apps.keysReady(id, got.manifest)) {
      try {
        await apps.recordTools(id);
      } catch (err) {
        return reply.code(400).send({
          error: `Saved, but agents can't use it with that key yet: ${(err as Error).message.slice(0, 300)}`,
        });
      }
      return { saved: Object.keys(parsed.data.secrets), tools: tools.describe(id) };
    }
    return { saved: Object.keys(parsed.data.secrets) };
  });

  /** Apple's container tool: installed? ready? (bigger apps need it). */
  app.get('/v1/library/container-tool', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return apps.containers.status();
  });

  /** The owner's click: download Apple's signed installer and let macOS ask for the Mac password. */
  app.post('/v1/library/container-tool/install', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return reply.code(202).send(apps.containers.install());
  });
}
