import type { Tokens } from '@offivelle/runtime';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isAdmin } from '../security.ts';
import type { Library } from './manager.ts';
import type { McpRegistry } from './registry.ts';
import type { LibraryTools } from './tools.ts';

/**
 * Library routes for installed tools: their actions (with the owner's access and anything paused
 * for review), the review itself, the activity log, and searching the MCP Registry copy.
 */
export function libraryToolRoutes(
  app: FastifyInstance,
  deps: { tokens: Tokens; library: Library; tools: LibraryTools; registry: McpRegistry },
): void {
  const { tokens, library, tools, registry } = deps;

  /** Search the daily copy of the official MCP Registry (results are unverified). */
  app.get('/v1/library/registry', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const q = String((req.query as { q?: unknown }).q ?? '').slice(0, 200);
    const found = registry.search(q);
    return {
      ...found,
      results: found.results.map((r) => ({ ...r, unverified: true })),
    };
  });

  /** Check one registry server like any link: the plan to show before installing. */
  app.post('/v1/library/registry/inspect', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = z.object({ name: z.string().min(3).max(200) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'give the server name' });
    return library.inspect({ manifest: await registry.manifest(parsed.data.name) });
  });

  /** An installed tool's actions: what each does, its access, and anything paused for review. */
  app.get('/v1/library/:id/tools', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    return { tools: tools.describe(id), review: tools.pendingReview(id), running: tools.isRunning(id) };
  });

  /** The owner looked at what changed and accepts it (accepted new actions start off). */
  app.post('/v1/library/:id/tools/review', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = z
      .object({ accept: z.union([z.literal('all'), z.array(z.string().max(200)).max(200)]) })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'say which actions to accept' });
    return { tools: tools.review((req.params as { id: string }).id, parsed.data.accept) };
  });

  /** Every use of an installed tool: who, which brain, which action, and what happened. */
  app.get('/v1/library/:id/activity', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return { activity: tools.activity((req.params as { id: string }).id) };
  });

  /** Stop an installed tool or app now (it starts again when used). */
  app.post('/v1/library/:id/stop', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    await tools.stop(id);
    if (library.installedFiles(id)) await library.stop(id);
    return { stopped: true };
  });
}
