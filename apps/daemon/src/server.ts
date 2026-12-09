import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import websocket from '@fastify/websocket';
import {
  AddConnection,
  AppearanceCommand,
  BUILDER_AGENT_ID,
  ClientMessage,
  CreateAgent,
  CreateDepartment,
  CreateTask,
  DecideApproval,
  type DeviceReport,
  HANDS,
  InspectLibrary,
  InstallLibrary,
  type InternetSpeed,
  InviteMember,
  MakeProp,
  OWNER,
  SendChat,
  type ServerMessage,
  SetupProfile,
  SYSTEM_AGENT_ID,
  UpdateAgent,
  UpdateAutomation,
  UpdateCompany,
  UpdateConnection,
  UpdateInstalledSettings,
  UpdateMember,
  UpdateProp,
  VoiceMode,
} from '@offivelle/protocol';
import {
  appVersion,
  DAEMON_PORT,
  here,
  lanEnabled,
  packaged,
  paths,
  REPO_ROOT,
  type Tokens,
  WEB_PORT,
  worldId,
} from '@offivelle/runtime';
import {
  BRIEFING_KINDS,
  BriefingBuilder,
  type ClaudeHookPayload,
  normalizeClaudeHook,
} from '@offivelle/world-core';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  accessFor,
  actorOf,
  allowed,
  macOnly,
  mainKeyCookie,
  memberCookieHeader,
  resolveActor,
} from './access.ts';
import { AppearanceError, changeAppearance } from './appearance.ts';
import { Automations } from './automations/manager.ts';
import { canSandbox, noBoxReason } from './automations/sandbox.ts';
import { backupDir, backupNow, listBackups, requestRestore } from './backup.ts';
import { brainKeyStatus, removeBrainKey, setBrainKey } from './brain-keys.ts';
import { testBrain } from './brain-test.ts';
import { renderBrief, writeOwnBrief } from './brief.ts';
import {
  addCharacter,
  characterExists,
  characterFile,
  listCharacters,
  removeCharacter,
} from './characters.ts';
import { clusterInfo, clusterSupported } from './cluster.ts';
import {
  createAgent,
  createDepartment,
  floorplan,
  HttpError,
  starterJobs,
  updateAgent,
  updateCompany,
} from './company.ts';
import { claudeCompat, codexCompat } from './compat.ts';
import { Computers } from './computer/computers.ts';
import { CONNECTOR_CATALOG, catalogEntry } from './connectors/catalog.ts';
import { composioApps, composioSignInLink, composioSignOut } from './connectors/composio.ts';
import { Connectors } from './connectors/manager.ts';
import { OAUTH_CALLBACK_PATH, oauthRedirectUrl } from './connectors/mcp-driver.ts';
import { TELEGRAM_ID, Telegram, type TelegramShows } from './connectors/telegram.ts';
import { chooseCrashReports, crashStatus, recordCrash } from './crashes.ts';
import { type DeviceSession, Devices, deviceCookieHeader, deviceName, viaOf } from './devices.ts';
import { buildDiagnostics, redact } from './diagnostics.ts';
import type { EventLog } from './event-log.ts';
import { handsStatus } from './hands.ts';
import { detectHardware, measureInternet } from './hardware.ts';
import type { Hub } from './hub.ts';
import { connectHf, disconnectHf, hfAccount } from './huggingface.ts';
import { importRoutes } from './importer/routes.ts';
import { Apps, appHandler } from './library/app.ts';
import { libraryAppRoutes } from './library/app-routes.ts';
import { cliHandler, Programs } from './library/cli.ts';
import { Library } from './library/manager.ts';
import { mcpHandler } from './library/mcp.ts';
import { PackSpec, packHandler } from './library/pack.ts';
import { McpRegistry } from './library/registry.ts';
import { libraryToolRoutes } from './library/routes.ts';
import { skillHandler, skillsFor } from './library/skill.ts';
import { exportTeam } from './library/teamfile.ts';
import { templateHandler } from './library/template.ts';
import { LibraryTools } from './library/tools.ts';
import { CompanyMaps } from './map/index.ts';
import { handleMcp } from './mcp.ts';
import { type Actor, Members } from './members.ts';
import {
  AGENT_CONTEXT,
  advise,
  benchmark,
  loadCatalog,
  measuredSpeeds,
  refreshCatalog,
  verdict,
} from './models.ts';
import { note, recentNotes } from './notes.ts';
import { Office } from './office.ts';
import { briefPath } from './persona.ts';
import { type Phone, wifiUrls } from './phone.ts';
import { PREVIEW_HEADERS, Previews, previewFile } from './preview.ts';
import { PropMaker, propDir } from './props.ts';
import { noteFor, type Push, type PushSubscriptionJSON } from './push.ts';
import { mirrorRemote, remoteLaunch } from './remote.ts';
import { type AgentRunner, receiptLine } from './runner.ts';
import { Safe } from './safe/store.ts';
import { unlockSafe } from './safe/unlock.ts';
import { Scribe } from './scribe.ts';
import {
  ADMIN_COOKIE,
  adminCookieHeader,
  checkHostAndOrigin,
  isAdmin,
  isIngest,
  safeEqual,
} from './security.ts';
import { machine, ownCodex, Setup } from './setup.ts';
import { openSignInWindow } from './signin-window.ts';
import { ollamaInfo, systemInfo, updateClaude, updateCodex } from './system.ts';
import { isLocalRequest, TERMINAL_KINDS, type TerminalKind, Terminals } from './terminal.ts';
import { Usage } from './usage.ts';
import type { Vault } from './vault.ts';

export const VERSION = appVersion();

/** A problem report or an idea, as the report screen sends it. */
const ProblemReport = z.object({
  kind: z.enum(['problem', 'idea']),
  /** What the owner wrote. */
  message: z.string().trim().min(3).max(4000),
  /** The diagnostics the owner saw and chose to include (already built by /v1/diagnostics). */
  diagnostics: z.record(z.string(), z.unknown()).optional(),
  /** What the window remembered going wrong (already stripped of tokens by the page). */
  pageErrors: z.string().max(12_000).optional(),
});
/** Clears the Mac's main key from a phone that had it as a cookie. */
const CLEAR_MAIN_KEY = `${ADMIN_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
const SAFE_AGENT_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export async function buildServer(
  log: EventLog,
  hub: Hub,
  tokens: Tokens,
  runner: AgentRunner,
  opts: {
    vault?: Vault;
    terminals?: Terminals;
    connectors?: Connectors;
    library?: Library;
    setup?: Setup;
    /** Usage counts (tests point it at a fake counter). */
    usage?: Usage;
    /** Phone access (Wi-Fi, Tailscale) and notifications on the owner's phone. */
    phone?: Phone;
    push?: Push;
    /** Phones and browsers signed in as the owner, each with its own key. */
    devices?: Devices;
    /** This daemon's own mark for this start: /v1/health repeats it (see runtime/claim.ts). */
    instance?: string;
    /** Stop so that whoever started the daemon starts it again (after choosing a backup to go back to). */
    restart?: () => void;
    /** Saved website logins (tests pass an unlocked one). */
    safe?: Safe;
  } = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: 'warn' }, bodyLimit: 32 * 1024 * 1024 });
  const secrets = [tokens.admin, tokens.ingest];
  const connectors = opts.connectors ?? new Connectors(log, hub);
  const office = new Office(log, hub, runner, opts.vault, connectors, secrets);
  // The Map: built from what is on this computer; agents ask it, the owner looks at it.
  const maps = new CompanyMaps(log, opts.vault);
  // OFFIVELLE_MAP=off keeps the Map's tools from the agents: for measuring what the Map saves
  // (e2e/tools/map-bench.ts). The owner's picture of it still works.
  if (process.env.OFFIVELLE_MAP !== 'off') office.maps = maps;
  office.startDreamSchedule();
  connectors.startAll();
  // The owner's phone (Telegram): approvals, questions, status and the kill switch.
  const telegram = new Telegram(log, hub, {
    decideCard: (card, decision) => office.decideCard(card, decision, 'telegram'),
    card: (a) => office.cards.issue(a, 'telegram'),
    setKillswitch: (engaged, via) => office.setKillswitch(engaged, via),
    setPaused: (paused, via) => office.setPaused(paused, via),
    // Photos and files from the phone reach the agent like the chat's attachments.
    send: (agentId, text, files) => runner.send(agentId, text, files),
  });
  // Work that repeats, as scripts that run with no AI (schedules, files, webhooks).
  const automations = new Automations(log, hub, runner, opts.vault);
  office.automations = automations;
  // The Library: company templates, packs — and the Install section's tools, skills and apps.
  const library = opts.library ?? new Library(log, hub);
  library.register(templateHandler({ log, hub, office, ...(opts.vault ? { vault: opts.vault } : {}) }));
  library.register(packHandler());
  library.register(skillHandler());
  runner.skills = (agent) => skillsFor(log.state, agent, (id) => library.installedFiles(id));
  office.library = library;
  // Tools for agents (MCP servers): installed in a box, reached only through the gateway.
  const libraryTools = new LibraryTools(log, hub, library);
  library.register(mcpHandler(libraryTools));
  office.libraryTools = libraryTools;
  // Apps with a window: run only while used, reached through their door; agents use their own tools.
  const apps = new Apps(log, hub, library, libraryTools);
  libraryTools.addSource('app', apps);
  library.register(appHandler(apps, libraryTools));
  // Programs: run only in a closed box, in the folder of the agent that runs them.
  const programs = new Programs(
    library,
    (agentId) => {
      const agent = log.state.agents[agentId];
      if (!agent) return undefined;
      const home = join(paths().home, 'workspaces', agentId);
      if (!agent.project) return home;
      try {
        return runner.worktree(agentId, agent.project).path;
      } catch {
        return home;
      }
    },
    libraryTools.dataDir,
  );
  libraryTools.addSource('cli', programs);
  library.register(cliHandler(programs, libraryTools));
  // The bots' own computers: a separate small machine each, started when first used.
  const computers = new Computers();
  office.computers = computers;
  // Saved logins: the key comes from the desktop app (or, without it, a key file).
  const safe = opts.safe ?? new Safe();
  if (!opts.safe) unlockSafe(safe);
  office.safe = safe;
  const mcpRegistry = new McpRegistry();
  automations.start();
  // Anonymous usage counts — only after the owner says yes (nothing is sent before that).
  const usage = opts.usage ?? new Usage(log);
  usage.start();
  // People besides the owner, and the windows each has open.
  const members = new Members(log, hub);
  const memberSockets = new Map<string, Set<{ close(code?: number, reason?: string): void }>>();
  // The owner's phones and other browsers (each its own key), and the windows each has open.
  const devices = opts.devices ?? new Devices();
  const deviceSockets = new Map<string, Set<{ close(code?: number, reason?: string): void }>>();
  // On your own server (OFFIVELLE_ALLOWED_HOSTS) every browser is remote: the main key works as before.
  const serverMode = !!process.env.OFFIVELLE_ALLOWED_HOSTS?.trim();
  /** A phone (or another computer) holding the Mac's main key as a cookie, from before phones had their own keys. */
  const oldPhoneKey = (req: FastifyRequest) =>
    !serverMode && !isLocalRequest(req.raw) && mainKeyCookie(req, tokens);
  const VIA = { wifi: 'Wi-Fi', tailscale: 'Tailscale', other: 'another network' } as const;
  /** A new sign-in shows on the Mac (and in Telegram): the owner can sign it out if it wasn't them. */
  const announce = (device: DeviceSession) =>
    hub.publish(
      log.append({
        source: 'daemon',
        kind: 'alert',
        agentId: SYSTEM_AGENT_ID,
        text: `New sign-in: ${device.name} (${VIA[device.via]}). Not you? Sign it out in Settings → Phone.`,
        data: { notice: 'device', device },
      }),
    );
  const feedLine = (text: string) =>
    hub.publish(log.append({ source: 'daemon', kind: 'message', agentId: SYSTEM_AGENT_ID, text }));
  const closeDevice = (id: string) => {
    for (const sock of deviceSockets.get(id) ?? []) sock.close(4401, 'signed out');
    deviceSockets.delete(id);
  };
  const terminals = opts.terminals ?? new Terminals();
  const setup = opts.setup ?? new Setup();
  /** Passes for the frames that show what an agent is making (preview.ts). */
  const previews = new Previews();
  const props = new PropMaker(
    log,
    hub,
    () =>
      new Map(
        [...floorplan.rooms, ...Object.values(log.state.customRooms)].map((r) => [r.id, r.rect] as const),
      ),
  );
  props.recover();
  // Terminals outlive the daemon: on shutdown just let go (they're picked up again on start).
  app.addHook('onClose', async () => {
    terminals.detachAll();
    setup.stopAll();
    telegram.close();
    automations.stop();
    usage.stop();
    await connectors.closeAll();
    await libraryTools.stopAll();
    await computers.stopAll();
    await apps.stopAll();
  });
  if (opts.vault) new Scribe(log, hub, opts.vault);

  app.addHook('onRequest', async (req, reply) => {
    if (!checkHostAndOrigin(req, reply)) return reply;
    // One access table for every route: who is asking, and may their role do this?
    const need = accessFor(req.method, req.routeOptions?.url);
    let actor = resolveActor(req, tokens, members, devices);
    // A phone that still holds the Mac's main key (signed in before phones had their own keys).
    if (actor?.role === 'owner' && !actor.device && oldPhoneKey(req)) {
      if (devices.mainKeyClosed) {
        return reply
          .code(401)
          .header('set-cookie', CLEAR_MAIN_KEY)
          .send({
            error: here('Signed out. Scan the QR code in Settings → Phone on the Mac to sign in again.'),
          });
      }
      const via = viaOf(req.headers.host);
      if (req.method === 'GET' && req.routeOptions?.url === '/v1/state') {
        // The app's first call: from now on it has its own key (listed in Settings → Phone).
        const { token, device } = devices.signIn(req.headers['user-agent'], via, true);
        reply.header('set-cookie', [deviceCookieHeader(token), CLEAR_MAIN_KEY]);
        actor = { ...actor, device: { id: device.id, name: device.name, via } };
        feedLine(`${device.name} now has its own sign-in (Settings → Phone)`);
      } else {
        // Still a phone, not this Mac.
        actor = { ...actor, device: { id: 'main-key', name: deviceName(req.headers['user-agent']), via } };
      }
    }
    if (actor) (req as FastifyRequest & { actor?: Actor }).actor = actor;
    if (actor?.device && macOnly(req.method, req.routeOptions?.url)) {
      return reply.code(403).send({
        error: here(
          'For safety, this can only be done on your Mac. From a phone you can approve, ask, check and stop.',
        ),
      });
    }
    if (!allowed(actor, need)) {
      return reply
        .code(actor ? 403 : 401)
        .send({ error: actor ? `Your role (${actor.role}) can't do that — ask the owner.` : 'unauthorized' });
    }
  });

  // The audit log: every change a person makes, who made it, and how it went (no bodies: no secrets).
  app.addHook('onResponse', async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD') return;
    const actor = actorOf(req);
    const route = req.routeOptions?.url;
    if (!actor || !route || accessFor(req.method, route) === 'self') return;
    hub.publish(
      log.append({
        source: 'user',
        kind: 'audit',
        agentId: SYSTEM_AGENT_ID,
        text: `${actor.role === 'owner' ? 'You' : actor.name}: ${req.method} ${route} → ${reply.statusCode}`.slice(
          0,
          300,
        ),
        data: {
          actor: { id: actor.id, name: actor.name, role: actor.role },
          method: req.method,
          route,
          params: req.params ?? {},
          status: reply.statusCode,
        },
      }),
    );
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError || err instanceof AppearanceError)
      return reply.code(err.status).send({ error: err.message });
    reply.log.error(err);
    return reply.code(500).send({ error: 'internal error' });
  });

  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  app.get('/v1/health', async () => ({
    ok: true,
    version: VERSION,
    // Which kind of computer this is (the screens say "this Mac" or "this PC").
    platform: process.platform,
    seq: log.seq,
    clients: hub.size,
    ...(opts.instance ? { instance: opts.instance } : {}),
    // Which world this is when several run on this computer (the desktop app checks it).
    ...(worldId() ? { world: worldId() } : {}),
  }));

  /** One-time exchange of the admin token (from the printed link) for an HttpOnly cookie. */
  app.get('/v1/auth/exchange', async (req, reply) => {
    const token = (req.query as { token?: string }).token;
    if (!safeEqual(token, tokens.admin)) return reply.code(401).send({ error: 'bad token' });
    // A phone opening a link with the Mac's main key gets its own key instead (it can be signed out).
    if (!serverMode && !isLocalRequest(req.raw)) {
      if (devices.mainKeyClosed) {
        return reply
          .code(401)
          .send({ error: 'This link no longer signs in a phone. Scan the QR code in Settings → Phone.' });
      }
      const { token: key, device } = devices.signIn(req.headers['user-agent'], viaOf(req.headers.host));
      announce(device);
      return reply
        .header('set-cookie', [deviceCookieHeader(key), CLEAR_MAIN_KEY])
        .code(204)
        .send();
    }
    reply.header('set-cookie', adminCookieHeader(tokens.admin)).code(204).send();
  });

  /** A phone scanned the QR code in Settings → Phone: a one-time code (10 minutes) for its own key. */
  app.get('/v1/auth/pair', async (req, reply) => {
    const code = (req.query as { code?: string }).code ?? '';
    const { token, device } = devices.pair(code, req.headers['user-agent'], viaOf(req.headers.host));
    announce(device);
    return reply.header('set-cookie', deviceCookieHeader(token)).code(204).send();
  });

  app.get('/v1/state', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return { seq: log.seq, state: log.state };
  });

  app.post('/v1/appearance', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = AppearanceCommand.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid appearance command.' });
    return changeAppearance(log, hub, parsed.data);
  });

  app.get('/v1/events', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const q = req.query as { since?: string; limit?: string };
    return log.since(Number(q.since ?? 0), Math.min(Number(q.limit ?? 500), 5000));
  });

  /** The morning briefing: what happened since a seq (the owner's last visit) or the last few hours. */
  app.get('/v1/briefing', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const q = req.query as { since?: string; hours?: string };
    const hours = Math.min(Math.max(Number(q.hours) || 24, 1), 24 * 14);
    const since =
      q.since !== undefined
        ? Math.max(0, Number(q.since) || 0)
        : log.seqBefore(Date.now() - hours * 3600_000);
    const b = new BriefingBuilder(since);
    for (const ev of log.sinceOf(since, BRIEFING_KINDS)) b.add(ev);
    return { ...b.result(log.state), sinceAt: log.since(since, 1)[0]?.ts ?? null, until: log.state.seq };
  });

  /** Open a new department: the building grows a room for it along the corridor. */
  app.post('/v1/departments', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = CreateDepartment.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return reply.code(201).send(createDepartment(log, hub, parsed.data));
  });

  /**
   * Hire an agent for a catalog position. Opening a department builds its room; a full
   * department gets an overflow room.
   */
  app.post('/v1/agents', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = CreateAgent.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return reply.code(201).send(createAgent(log, hub, parsed.data));
  });

  /** Rename an agent, or change its style, brain (Claude/Codex), model, effort or abilities. */
  app.patch('/v1/agents/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = UpdateAgent.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    const id = (req.params as { id: string }).id;
    const { held, ...patch } = parsed.data;
    // Resuming an agent the flood guard paused is done on the Mac, where its requests can be looked at.
    if (held === '' && actorOf(req)?.device) {
      return reply
        .code(403)
        .send({ error: here('Resume them on the Mac, after looking at what they asked.') });
    }
    if (Object.keys(patch).length > 0) updateAgent(log, hub, id, patch);
    if (held === '') office.resumeAgent(id);
    else if (held !== undefined) {
      // Pausing one agent is always fine (stopping is safe).
      updateAgent(log, hub, id, { held });
      runner.pause(id, 'Paused by the owner.');
    }
    return reply.code(204).send();
  });

  /** The owner gives an agent a task directly (agents use the assign_task tool). */
  app.post('/v1/tasks', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = CreateTask.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    const actor = actorOf(req);
    return reply
      .code(201)
      .send(office.createTask(parsed.data, actor && actor.role !== 'owner' ? actor.id : OWNER));
  });

  app.post('/v1/tasks/:id/cancel', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return office.cancelTask((req.params as { id: string }).id, OWNER);
  });

  /** Approve or decline one request (e.g. a hire the CEO asked for). */
  app.post('/v1/approvals/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = DecideApproval.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    // Approve / Deny on a phone notification: the one-time card it carried says what was shown, and when.
    if (parsed.data.card) {
      return office.decideCard(
        parsed.data.card,
        parsed.data.decision,
        'push',
        (req.params as { id: string }).id,
        actorOf(req),
      );
    }
    return office.decide(
      (req.params as { id: string }).id,
      parsed.data.decision,
      parsed.data.note,
      parsed.data.args,
      actorOf(req),
      parsed.data.install,
      {
        ...(parsed.data.fingerprint ? { fingerprint: parsed.data.fingerprint } : {}),
        // The owner on a phone (its own key): high-risk requests then wait for the Mac.
        ...(actorOf(req)?.device ? { phone: 'web' as const } : {}),
      },
    );
  });

  /** Approve (or decline) everything that is waiting. */
  app.post('/v1/approvals', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = DecideApproval.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return office.decideAll(
      parsed.data.decision === 'deny' ? 'deny' : 'approve',
      actorOf(req)?.device ? 'web' : undefined,
    );
  });

  /**
   * The policy check (Claude PreToolUse hook) for agents with the Full ability. The run's own
   * token identifies it; a risky action holds this request open until the owner decides.
   * Without an answer from here, Claude's own permissions deny commands (fail closed).
   */
  app.post('/v1/runs/hook', async (req, reply) => {
    const who = runner.tokens.lookup(req.headers.authorization);
    if (!who) return reply.code(401).send({ error: 'unauthorized' });
    const gone = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableFinished) gone.abort();
    });
    const result = await office.gate(
      who,
      (req.body ?? {}) as { tool_name?: string; tool_input?: Record<string, unknown> },
      gone.signal,
    );
    if (!result.decision) return {};
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: result.decision,
        permissionDecisionReason: result.reason,
      },
    };
  });

  /** Kill switch: stop every run now and decline everything waiting. Released with engaged: false. */
  app.post('/v1/killswitch', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const engaged = (req.body as { engaged?: unknown } | undefined)?.engaged === true;
    // Anyone from manager up can stop everything; only an admin or the owner starts it again.
    const actor = actorOf(req);
    if (!engaged && actor && actor.role !== 'owner' && actor.role !== 'admin') {
      return reply.code(403).send({ error: 'Only an admin or the owner can release the kill switch.' });
    }
    return office.setKillswitch(engaged, actor && actor.role !== 'owner' ? `by ${actor.name}` : undefined);
  });

  /** Pause all: running turns finish; tasks and updates wait until resumed. */
  app.post('/v1/pause', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const paused = (req.body as { paused?: unknown } | undefined)?.paused === true;
    return office.setPaused(paused);
  });

  /** Stop what one agent is doing right now. */
  app.post('/v1/agents/:id/stop', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    if (!log.state.agents[id]) return reply.code(404).send({ error: 'unknown agent' });
    office.declineWaiting('Stopped by the owner', id);
    return { stopped: runner.stopAgent(id) };
  });

  /**
   * The company tools for agents, over MCP (Streamable HTTP, JSON replies only). Each agent
   * run gets its own token, valid only while that run is going; it decides who is calling.
   */
  app.post('/mcp', async (req, reply) => {
    const who = runner.tokens.lookup(req.headers.authorization);
    if (!who) return reply.code(401).send({ error: 'unauthorized' });
    const res = await handleMcp(req.body, who, office);
    return reply.code(res.status).send(res.body);
  });
  app.get('/mcp', async (_req, reply) => reply.code(405).header('allow', 'POST').send());
  app.delete('/mcp', async (_req, reply) => reply.code(405).header('allow', 'POST').send());

  /** The Offivelle Bots vault: where it is, an Obsidian link, and the latest notes. */
  app.get('/v1/vault', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const vault = opts.vault;
    if (!vault) return { enabled: false };
    const recent = vault.notes().slice(0, 60);
    return {
      enabled: true,
      path: vault.root,
      obsidian: `obsidian://open?path=${encodeURIComponent(vault.root)}`,
      recent,
    };
  });

  /** System 1's recent answers, how often the owner agreed, and the owner's ratings. */
  app.get('/v1/decisions', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return office.decisions();
  });

  app.post('/v1/decisions/:id/feedback', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const agree = (req.body as { agree?: unknown } | undefined)?.agree;
    if (typeof agree !== 'boolean') return reply.code(400).send({ error: 'agree must be true or false' });
    office.rateDecision((req.params as { id: string }).id, agree);
    return reply.code(204).send();
  });

  /** Tidy up company memory now (also runs nightly when switched on in company settings). */
  app.post('/v1/dream', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return reply.code(202).send(office.dream());
  });

  app.get('/v1/vault/note', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const path = (req.query as { path?: string }).path ?? '';
    let text: string | null = null;
    try {
      text = opts.vault?.read(path) ?? null;
    } catch {
      text = null;
    }
    if (text === null) return reply.code(404).send({ error: 'no such note' });
    return {
      path,
      text,
      obsidian: `obsidian://open?path=${encodeURIComponent(join(opts.vault?.root ?? '', path))}`,
    };
  });

  /** Back up the world now (also happens daily on its own). */
  app.post('/v1/backup', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return backupNow(log);
  });

  app.get('/v1/backups', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return { dir: backupDir(), backups: listBackups() };
  });

  /**
   * Go back to a backup. The data file can't be swapped while it is open: the choice is written
   * down, and the daemon stops so that it is started again with that backup (the state of just
   * before is kept as a backup of its own).
   */
  app.post('/v1/backups/restore', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const name = (req.body as { name?: unknown } | null)?.name;
    if (typeof name !== 'string') return reply.code(400).send({ error: 'Which backup?' });
    try {
      requestRestore(name);
    } catch (err) {
      return reply.code(404).send({ error: (err as Error).message });
    }
    // After the answer is on its way.
    if (opts.restart) setTimeout(opts.restart, 400);
    return { restarts: !!opts.restart };
  });

  /** The company brief every agent reads (see briefPath(): the owner's own, or Offivelle Bots' in a checkout). */
  app.get('/v1/company/brief', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const path = briefPath();
    const text = path ? await readFile(path, 'utf8').catch(() => null) : null;
    if (text === null) return reply.code(404).send({ error: 'no brief yet' });
    return reply.type('text/markdown; charset=utf-8').send(text);
  });

  /** Talk to an agent. The reply arrives as events over the WebSocket. */
  app.post('/v1/agents/:id/chat', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = SendChat.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    const { content, attachments, voice } = parsed.data;
    // A member's message says who it's from (agents answer the right person).
    const actor = actorOf(req);
    const said = actor && actor.role !== 'owner' ? `[${actor.name}, ${actor.role}] ${content}` : content;
    return reply.code(202).send(runner.send((req.params as { id: string }).id, said, attachments, { voice }));
  });

  /** A voice conversation opened or closed: while open, the agent's next turn is started ahead. */
  app.post('/v1/agents/:id/voice', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = VoiceMode.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    runner.voice((req.params as { id: string }).id, parsed.data.on);
    return reply.code(204).send();
  });

  /** The conversation so far with an agent. */
  app.get('/v1/agents/:id/chat', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    if (!log.state.agents[id]) return reply.code(404).send({ error: `unknown agent "${id}"` });
    return { messages: log.chat(id), busy: runner.isBusy(id) };
  });

  /** The company Map, for the owner's picture of it (see map/index.ts). */
  app.get('/v1/map', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return maps.get();
  });

  /** "Explain simply": the agent tells in everyday words what its last job was (see runner.explain). */
  app.post('/v1/agents/:id/explain', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return reply.code(202).send(runner.explain((req.params as { id: string }).id));
  });

  /** An agent's newest events, oldest first: its Screen tells them as the story of its work. */
  app.get('/v1/agents/:id/story', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    if (!log.state.agents[id]) return reply.code(404).send({ error: `unknown agent "${id}"` });
    return { events: log.forAgent(id), busy: runner.isBusy(id) };
  });

  /**
   * Undo a job: put the agent's own folders back as they were before it started. The state just
   * before the undo is remembered too, so the undo can itself be undone.
   */
  app.post('/v1/agents/:id/undo', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    const agent = log.state.agents[id];
    if (!agent) return reply.code(404).send({ error: `unknown agent "${id}"` });
    const runId = (req.body as { runId?: unknown } | null)?.runId;
    if (typeof runId !== 'string' || !runner.checkpoints?.has(id, runId))
      return reply.code(404).send({ error: 'These changes can no longer be undone.' });
    // Files changing under a job in progress would confuse the agent and the undo alike.
    if (runner.isBusy(id))
      return reply.code(409).send({ error: `${agent.name} is working. Stop it first, then undo.` });
    const receipt = runner.checkpoints.restore(id, runId, `undo-${randomUUID()}`);
    if (!receipt) return { receipt: null };
    const undone = { ...receipt, undid: runId };
    hub.publish(
      log.append({
        source: 'user',
        kind: 'receipt',
        agentId: id,
        runId: receipt.runId,
        text: receiptLine(undone),
        data: { receipt: undone },
      }),
    );
    return { receipt: undone };
  });

  /** What one step was given and what came back: "the real thing" behind a line of the story. */
  app.get('/v1/agents/:id/steps/:useId', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const { id, useId } = req.params as { id: string; useId: string };
    if (!log.state.agents[id]) return reply.code(404).send({ error: `unknown agent "${id}"` });
    const step = runner.steps?.get(id, useId);
    if (!step) return reply.code(404).send({ error: 'Nothing more was kept about this step.' });
    return step;
  });

  /** Where the owner's window can look at an agent's own files (see preview.ts). */
  app.get('/v1/agents/:id/preview', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    if (!log.state.agents[id]) return reply.code(404).send({ error: `unknown agent "${id}"` });
    return { base: `/v1/preview/${previews.passFor(id)}/` };
  });

  /** One of an agent's own files, for the preview frame. The pass in the address is the key. */
  app.get('/v1/preview/:pass/*', async (req, reply) => {
    const { pass, '*': path } = req.params as { pass: string; '*': string };
    const agent = log.state.agents[previews.agentOf(pass) ?? ''];
    const file = agent ? previewFile(agent, decodeURIComponent(path ?? '')) : null;
    // The same answer for a wrong pass and a missing file: nothing to learn by guessing.
    if (!file)
      return reply.code(404).headers(PREVIEW_HEADERS).type('text/plain; charset=utf-8').send('Not here.');
    return reply
      .headers(PREVIEW_HEADERS)
      .header('access-control-allow-origin', '*')
      .type(file.type)
      .send(file.body);
  });

  /** A file the owner attached in a chat (images are shown back in the conversation). */
  app.get('/v1/agents/:id/files/:name', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const { id, name } = req.params as { id: string; name: string };
    const file = runner.inboxFile(id, name);
    const bytes = file ? await readFile(file).catch(() => null) : null;
    if (!bytes) return reply.code(404).send({ error: 'not found' });
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    const type =
      {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        gif: 'image/gif',
        webp: 'image/webp',
        pdf: 'application/pdf',
      }[ext] ?? 'application/octet-stream';
    return reply.type(type).header('cache-control', 'private, max-age=86400').send(bytes);
  });

  /** Start a fresh conversation with an agent (the old one stays in the log). */
  app.post('/v1/agents/:id/reset', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    if (!log.state.agents[id]) return reply.code(404).send({ error: `unknown agent "${id}"` });
    runner.reset(id);
    hub.publish(
      log.append({
        source: 'user',
        kind: 'message',
        agentId: id,
        text: 'started a new conversation',
        data: { reset: true },
      }),
    );
    return reply.code(204).send();
  });

  /** What `offivelle remote <agent>` runs: the agent as a Remote Control session, reporting to the world. */
  app.post('/v1/agents/:id/remote', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return remoteLaunch(log, runner, tokens, (req.params as { id: string }).id);
  });

  /** Unlock the in-world chat if a Remote Control session ended without reporting it (window force-closed). */
  app.post('/v1/agents/:id/remote/end', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    if (!log.state.agents[id]?.remote) return reply.code(204).send();
    hub.publish(
      log.append({ source: 'daemon', kind: 'session.ended', agentId: id, text: 'Remote Control ended' }),
    );
    return reply.code(204).send();
  });

  /** Phone mode: addresses (with the sign-in link) a phone on the same network can open. */
  /** Settings → Phone: how the owner's phone reaches Offivelle Bots (owner-only: the links sign in). */
  app.get('/v1/phone', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    if (opts.phone) return opts.phone.status();
    const wifi = lanEnabled();
    return {
      dev: true,
      wifi: { on: wifi, urls: wifi ? wifiUrls(`?pair=${devices.pairingCode()}`) : [] },
      tailscale: { state: 'missing' },
      push: { devices: opts.push?.devices ?? 0 },
    };
  });

  app.put('/v1/phone', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const phone = opts.phone;
    if (!phone) return reply.code(404).send({ error: 'phone access isn’t available here' });
    const body = (req.body ?? {}) as { wifi?: unknown; tailscale?: unknown };
    try {
      if (typeof body.wifi === 'boolean') await phone.setWifi(body.wifi);
      if (typeof body.tailscale === 'boolean') await phone.setTailscale(body.tailscale);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    return phone.status();
  });

  /** Notifications on the phone: the key it subscribes with, its subscription, and a test. */
  app.get('/v1/push/key', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    if (!opts.push) return reply.code(404).send({ error: 'notifications aren’t available here' });
    return { key: opts.push.publicKey };
  });

  app.post('/v1/push/subscribe', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    if (!opts.push) return reply.code(404).send({ error: 'notifications aren’t available here' });
    const body = (req.body ?? {}) as { subscription?: PushSubscriptionJSON; device?: string };
    try {
      if (!body.subscription?.endpoint || !body.subscription.keys) throw new Error('not a push subscription');
      opts.push.subscribe(body.subscription, typeof body.device === 'string' ? body.device : undefined);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    return reply.code(201).send({ devices: opts.push.devices });
  });

  app.delete('/v1/push/subscribe', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const endpoint = (req.body as { endpoint?: unknown } | undefined)?.endpoint;
    if (typeof endpoint === 'string') opts.push?.unsubscribe(endpoint);
    return reply.code(204).send();
  });

  app.post('/v1/push/test', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    if (!opts.push) return reply.code(404).send({ error: 'notifications aren’t available here' });
    const delivered = await opts.push.notify({
      title: 'Offivelle Bots',
      body: 'Notifications work. Requests and questions from your team will show up here.',
      tag: 'test',
      url: '/',
    });
    return { delivered };
  });

  /** "Send me a test approval": a harmless request to Telegram and notifications (answering does nothing). */
  app.post('/v1/phone/test-approval', async () => {
    const approval = office.testApproval();
    return { approval, telegram: telegram.info().paired, push: opts.push?.devices ?? 0 };
  });

  // Requests, questions and finished work reach the owner's phone as they happen.
  if (opts.push) {
    const push = opts.push;
    hub.subscribe((ev) => {
      if (!push.devices) return;
      const note = noteFor(ev, log.state, (a) => office.cards.issue(a, 'push'));
      if (note) void push.notify(note);
    });
  }

  /** Installed agent CLIs, versions and available updates. */
  app.get('/v1/system', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const [system, cluster] = await Promise.all([systemInfo(), clusterInfo(true)]);
    return { ...system, cluster };
  });

  /**
   * What a problem report would carry about this computer and company: versions, counts and
   * yes/no answers only (see diagnostics.ts). `canSend` says whether this build knows where
   * reports go; without it the owner can still copy or save the report.
   */
  app.get('/v1/diagnostics', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const system = await systemInfo();
    return {
      canSend: !!process.env.OFFIVELLE_REPORT_URL,
      diagnostics: {
        ...buildDiagnostics({
          version: VERSION,
          packaged: packaged(),
          state: log.state,
          seq: log.seq,
          system,
          notes: recentNotes(),
        }),
        // Which options, if any, the installed tools no longer accept.
        compat: {
          claude: await claudeCompat(runner.commands.claude),
          codex: await codexCompat(runner.commands.codex),
        },
      },
    };
  });

  /**
   * Sends a problem report or an idea the owner wrote, with exactly what the page showed them
   * (the report screen shows the whole text first). Nothing is ever sent without this call.
   */
  app.post('/v1/report', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = ProblemReport.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'This report is not complete.' });
    const url = process.env.OFFIVELLE_REPORT_URL;
    if (!url) {
      return reply.code(503).send({
        error: 'This copy of Offivelle Bots has no address to send reports to.',
        code: 'no-report-address',
      });
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ v: 1, ...parsed.data, message: redact(parsed.data.message) }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`the report service answered ${res.status}`);
    } catch (err) {
      note('report', err);
      return reply.code(502).send({
        error: 'The report could not be sent. Check your internet connection, or save it and send it later.',
        code: 'report-not-sent',
      });
    }
    return { ok: true };
  });

  /** Crash reports: the owner's answer so far, whether there is anywhere to send, and what is waiting for it. */
  app.get('/v1/crashes', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return crashStatus();
  });

  /** A screen of the app failed to draw: kept, sent or dropped according to the owner's answer. */
  app.post('/v1/crashes', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const { where, what } = (req.body ?? {}) as { where?: unknown; what?: unknown };
    if (typeof where !== 'string' || typeof what !== 'string' || !what.trim())
      return reply.code(400).send({ error: 'What crashed?' });
    return { done: recordCrash(`screen:${where.slice(0, 60)}`, what.slice(0, 6000)) };
  });

  /** The owner's answer to "send crash reports?" (asked once; changeable in Settings → Privacy). */
  app.post('/v1/crashes/choice', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const choice = (req.body as { choice?: unknown } | null)?.choice;
    if (choice !== 'on' && choice !== 'off') return reply.code(400).send({ error: 'Yes or no?' });
    return chooseCrashReports(choice);
  });

  /** Owner-initiated CLI update: the official `claude update`, or npm for Codex. */
  app.post('/v1/system/:cli/update', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const cli = (req.params as { cli: string }).cli;
    if (cli !== 'claude' && cli !== 'codex') return reply.code(404).send({ error: 'unknown CLI' });
    const label = cli === 'claude' ? 'Claude Code' : 'Codex';
    const result = await (cli === 'claude' ? updateClaude() : updateCodex());
    hub.publish(
      log.append({
        source: 'daemon',
        kind: result.ok ? 'message' : 'alert',
        agentId: SYSTEM_AGENT_ID,
        text: result.ok
          ? `${label} updated${result.version ? ` to ${result.version}` : ''}`
          : `${label} update failed`,
      }),
    );
    return result;
  });

  /** Company name, what the business does, and whether onboarding is done. */
  app.patch('/v1/company', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = UpdateCompany.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    // A lost phone must not be able to loosen what keeps a lost phone safe.
    if (
      actorOf(req)?.device &&
      (parsed.data.phoneApprovalHours !== undefined || parsed.data.phoneConfirmHighRisk !== undefined)
    ) {
      return reply.code(403).send({ error: here('Phone safety settings can only be changed on the Mac.') });
    }
    updateCompany(log, hub, parsed.data);
    runner.resume(); // a new budget may let waiting work start
    return reply.code(204).send();
  });

  /**
   * Claude Code hook ingest for the Builder. Always answers `{}` straight away: no decision,
   * so the Builder's own permission flow is never changed and never slowed down.
   */
  app.post('/v1/ingest/claude-hook', async (req, reply) => {
    if (!isIngest(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const headerAgent = req.headers['x-offivelle-agent'] ?? req.headers['x-myworld-agent'];
    const agentId =
      typeof headerAgent === 'string' && SAFE_AGENT_ID.test(headerAgent) ? headerAgent : BUILDER_AGENT_ID;
    const payload = (req.body ?? {}) as ClaudeHookPayload;
    try {
      const normalized = normalizeClaudeHook(payload, agentId, secrets);
      if (normalized) hub.publish(log.append(normalized));
      const agent = log.state.agents[agentId];
      if (agent) mirrorRemote(log, hub, runner, agent, payload, secrets);
    } catch (err) {
      req.log.warn({ err }, 'dropped malformed hook payload');
    }
    return {};
  });

  /** Only from this Mac (not over Wi-Fi or the phone link): terminals and local programs. */
  const localOnly = (req: FastifyRequest, reply: FastifyReply) => {
    if (!isAdmin(req, tokens)) {
      reply.code(401).send({ error: 'unauthorized' });
      return false;
    }
    if (!isLocalRequest(req.raw)) {
      reply
        .code(403)
        .send({ error: here('This only works on this Mac (not over Wi-Fi or the phone link).') });
      return false;
    }
    return true;
  };

  // ── Setup: getting a brain ready from inside the app (no Terminal) ───────────
  /** Which brains are ready, this computer's size (for a local model) and the setup jobs. */
  app.get('/v1/setup', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const info = await systemInfo();
    const own = ownCodex();
    return {
      brains: {
        claude: { installed: info.claude.installed, version: info.claude.version, auth: info.claude.auth },
        codex: {
          installed: info.codex.installed,
          version: info.codex.version,
          auth: info.codex.auth,
          // The copy this app installed is in use, and this version of the app brings a newer one.
          ...(own?.update && own.version === info.codex.version ? { update: own.update } : {}),
        },
        ollama: {
          installed: info.ollama.installed,
          running: info.ollama.running,
          models: info.ollama.models.map((m) => m.id),
          /** The ones an agent can work with (they can use tools). */
          toolModels: info.ollama.models.filter((m) => m.tools).map((m) => m.id),
        },
        // Offivelle Cluster, the makers' local-AI app (Macs with an Apple chip).
        cluster: await clusterInfo(),
      },
      machine: machine(),
      jobs: setup.list(),
      starterJobs,
      // Whether each installed tool still lists every option Offivelle Bots passes to it.
      compat: {
        claude: await claudeCompat(runner.commands.claude),
        codex: await codexCompat(runner.commands.codex),
      },
    };
  });

  /** "About you": the owner's company brief (every agent reads it), name and language. */
  app.post('/v1/setup/profile', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const parsed = SetupProfile.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    const p = parsed.data;
    const owner = p.ownerName?.trim();
    const name =
      p.companyName ?? (owner ? `${owner}'s ${p.personal ? 'World' : 'Company'}` : log.state.company.name);
    updateCompany(log, hub, { name, mission: p.business, ...(p.language ? { language: p.language } : {}) });
    writeOwnBrief(renderBrief(p, name));
    return reply.code(204).send();
  });

  /** A first job: the CEO does it alone in one quick turn, and it lands in company memory. */
  app.post('/v1/setup/starter', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const body = (req.body ?? {}) as { jobId?: unknown; note?: unknown };
    const job = starterJobs.find((j) => j.id === body.jobId);
    if (!job) return reply.code(400).send({ error: 'jobId: one of the starter jobs' });
    const ceo = Object.values(log.state.agents).find((a) => a.positionId === 'ceo' && a.kind === 'managed');
    if (!ceo) return reply.code(409).send({ error: 'there is no CEO yet' });
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 2000) : '';
    const detail = note ? `${job.detail}\n\nFrom the owner: ${note}` : job.detail;
    return reply
      .code(201)
      .send(office.createTask({ assigneeId: ceo.id, title: job.title, detail }, OWNER, { quick: true }));
  });

  app.get('/v1/setup/jobs/:id', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const job = setup.get((req.params as { id: string }).id);
    if (!job) return reply.code(404).send({ error: 'no such job' });
    return job;
  });

  /** Claude Code through Anthropic's official installer (the owner agreed on screen first). */
  app.post('/v1/setup/claude/install', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    return reply.code(202).send(setup.installClaude());
  });

  /**
   * Claude Code's own sign-in; it opens claude.ai. On a Mac and on Linux in a terminal on the
   * setup screen; on Windows in a console window of its own (signin-window.ts).
   */
  app.post('/v1/setup/claude/login', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const body = (req.body ?? {}) as { cols?: number; rows?: number };
    if (process.platform === 'win32') {
      await openSignInWindow().catch(() => {
        throw new HttpError(500, 'The sign-in window could not be opened. Please try again.');
      });
      return reply.code(201).send({ window: true });
    }
    return reply.code(201).send(await terminals.open('claude-login', body.cols ?? 90, body.rows ?? 16));
  });

  /** Codex (OpenAI's open-source agent), fetched only when the owner picks ChatGPT. */
  app.post('/v1/setup/codex/install', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    return reply.code(202).send(setup.installCodex());
  });

  /** "Sign in with ChatGPT" through Codex's device sign-in: a link and a one-time code. */
  app.post('/v1/setup/codex/login', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    return reply.code(202).send(setup.loginCodex());
  });

  /** Download a free local model through Ollama. */
  // ── Saved logins (safe/): bots sign in with them without seeing them ─────────────
  const agentList = z.union([z.literal('all'), z.array(z.string().max(64)).max(200)]);
  /** The logins, without their values; whether the safe is open and how its key is kept. */
  app.get('/v1/safe', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return { locked: safe.locked, weak: safe.weak, logins: safe.list() };
  });
  app.post('/v1/safe', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = z
      .object({
        site: z.string().min(1).max(500),
        label: z.string().max(80).optional(),
        username: z.string().max(300),
        password: z.string().min(1).max(1000),
        agents: agentList.optional(),
      })
      .safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'Give the site, the username and the password.' });
    try {
      return safe.add(parsed.data);
    } catch (err) {
      return reply.code(safe.locked ? 423 : 400).send({ error: (err as Error).message });
    }
  });
  app.patch('/v1/safe/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = z
      .object({
        label: z.string().max(80).optional(),
        agents: agentList.optional(),
        // Bots that sign in with it without asking ("Always allow"); an empty list asks again.
        trusted: z.array(z.string().max(64)).max(200).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid' });
    try {
      return safe.update((req.params as { id: string }).id, parsed.data);
    } catch (err) {
      return reply.code(404).send({ error: (err as Error).message });
    }
  });
  app.delete('/v1/safe/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return safe.remove((req.params as { id: string }).id)
      ? reply.code(204).send()
      : reply.code(404).send({ error: 'No such login.' });
  });

  // ── The bots' own computers (computer/computers.ts) ──────────────────────────
  /** Whether this computer can run them, and how each bot's computer is doing. */
  app.get('/v1/computers', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const fresh = (req.query as { fresh?: string }).fresh === '1';
    const agents: Record<string, ReturnType<Computers['status']>> = {};
    for (const a of Object.values(log.state.agents))
      if (a.computer === 'box' || a.computer === 'box-ask') agents[a.id] = computers.status(a.id);
    return { runtime: await computers.runtime(fresh), agents };
  });

  /** Start or stop one bot's computer, take it over, or give it back. */
  app.post('/v1/agents/:id/computer', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    const agent = log.state.agents[id];
    if (!agent) return reply.code(404).send({ error: 'No such agent.' });
    const parsed = z
      .object({ action: z.enum(['start', 'stop', 'take-over', 'give-back']) })
      .safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'Say what to do: start, stop, take-over or give-back.' });
    if (agent.computer !== 'box' && agent.computer !== 'box-ask')
      return reply
        .code(409)
        .send({ error: `${agent.name} has no computer of its own. Switch it on in its settings first.` });
    switch (parsed.data.action) {
      case 'start':
        if (log.state.killswitch)
          return reply.code(423).send({ error: 'Everything is stopped (the kill switch is on).' });
        // Starting can take minutes the first time: the answer is "starting", the rest is asked again.
        void computers.start(id).catch(() => undefined);
        break;
      case 'stop':
        await computers.stop(id);
        break;
      case 'take-over':
        computers.takeOver(id, true);
        // From now on there may be a sign-in of the owner's in there: clicking and typing ask first.
        if (agent.computer === 'box') updateAgent(log, hub, id, { computer: 'box-ask' });
        break;
      case 'give-back':
        computers.takeOver(id, false);
        break;
    }
    return computers.status(id);
  });

  /** "Test it": one tiny real turn with Claude or ChatGPT (brain-test.ts). One at a time per brain. */
  const brainTests = new Map<string, ReturnType<typeof testBrain>>();
  app.post('/v1/setup/:brain/test', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const brain = (req.params as { brain: string }).brain;
    if (brain !== 'claude' && brain !== 'codex')
      return reply.code(404).send({ error: 'There is no test for that brain.' });
    let job = brainTests.get(brain);
    if (!job) {
      job = testBrain(brain, { claude: runner.commands.claude, codex: runner.commands.codex });
      brainTests.set(brain, job);
      void job.finally(() => brainTests.delete(brain)).catch(() => undefined);
    }
    return job;
  });

  /** Offivelle Cluster with one click (its own installer), and a model for it from Hugging Face. */
  app.post('/v1/setup/cluster/install', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    if (!clusterSupported())
      return reply.code(409).send({ error: 'Offivelle Cluster runs only on a Mac with an Apple chip.' });
    return reply.code(202).send(setup.installCluster());
  });
  app.post('/v1/setup/cluster/model', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const raw = (req.body as { link?: unknown } | undefined)?.link;
    // "owner/name" (optionally @revision), from its Hugging Face address or as typed.
    const link =
      typeof raw === 'string'
        ? raw
            .trim()
            .replace(/^https?:\/\/(www\.)?(huggingface\.co|hf\.co)\//i, '')
            .replace(/\/(tree|blob|resolve)\/.*$/, '')
            .replace(/\/+$/, '')
        : '';
    if (!/^[\w.-]+\/[\w.-]+(@[\w.-]+)?$/.test(link) || link.length > 120)
      return reply
        .code(400)
        .send({ error: 'link: a Hugging Face model, like "mlx-community/Qwen3-8B-4bit"' });
    // Another of the owner's Macs: only an address Cluster itself lists.
    const node = (req.body as { node?: unknown } | undefined)?.node;
    if (node !== undefined && node !== null) {
      const macs = (await clusterInfo(true)).macs ?? [];
      if (typeof node !== 'string' || !macs.some((m) => m.url === node))
        return reply.code(400).send({ error: 'node: one of the Macs Offivelle Cluster lists' });
      return reply.code(202).send(setup.clusterModel(link, node));
    }
    return reply.code(202).send(setup.clusterModel(link));
  });

  app.post('/v1/setup/ollama/pull', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const model = (req.body as { model?: unknown } | undefined)?.model;
    if (typeof model !== 'string' || !/^[\w.:/-]{1,80}$/.test(model))
      return reply.code(400).send({ error: 'model: a model name like "qwen3:4b"' });
    return reply.code(202).send(setup.pullModel(model));
  });

  // ── Device check: what this computer can run, and which local models fit it ──
  let internet: InternetSpeed | undefined;
  const deviceReport = async (fresh: boolean): Promise<DeviceReport> => {
    void refreshCatalog();
    // (Only the local models matter here: asking Claude Code and Codex about themselves as well
    // made the first screen wait for programs it does not need.)
    const [hardware, ollama] = await Promise.all([detectHardware(fresh), ollamaInfo(fresh)]);
    const { catalog, source } = loadCatalog();
    const advice = advise(hardware, catalog, {
      ...(internet ? { internet } : {}),
      installed: ollama.models.map((m) => m.id),
      measured: measuredSpeeds(),
    });
    return {
      hardware,
      ...(internet ? { internet } : {}),
      catalog: { generated: catalog.generated, source, count: catalog.models.length },
      contextTokens: AGENT_CONTEXT,
      advice,
      verdict: verdict(advice),
    };
  };
  /** This computer and the local models that fit it (nothing here leaves the computer). */
  app.get('/v1/device', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    return deviceReport((req.query as { fresh?: string }).fresh === '1');
  });
  /** Measure the internet speed (a few MB from where models download), then advise again. */
  app.post('/v1/device/internet', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    try {
      internet = await measureInternet();
    } catch (err) {
      return reply.code(503).send({ error: (err as Error).message });
    }
    return deviceReport(false);
  });
  /** Hands: what the team can do now, and the one step that would add each missing ability. */
  app.get('/v1/hands', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const info = await systemInfo();
    const device = isLocalRequest(req.raw) ? await deviceReport(false).catch(() => undefined) : undefined;
    return {
      hands: HANDS,
      status: handsStatus({
        cloudBrain:
          (!!info.claude.auth?.loggedIn && info.claude.auth.authMethod === 'claude.ai') ||
          (info.codex.installed && info.codex.auth === 'chatgpt'),
        connected: Object.values(log.state.connections)
          .filter((c) => c.status === 'connected')
          .map((c) => c.catalogId),
        huggingface: hfAccount().connected,
        vault: !!opts.vault,
        installed: info.ollama.models,
        ...(device ? { device } : {}),
        system1: log.state.company.system1 ?? 'off',
      }),
    };
  });
  /** Anonymous usage counts: the owner's answer and the exact next ping (shown before they decide). */
  app.get('/v1/usage', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return usage.status();
  });
  app.post('/v1/usage', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
    if (typeof enabled !== 'boolean') return reply.code(400).send({ error: 'enabled: true or false' });
    await usage.set(enabled);
    return usage.status();
  });
  /** Ask Reflex (System 1) one question now, whatever its mode: nothing is recorded or acted on. */
  app.post('/v1/system1/try', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const body = req.body as { kind?: unknown; text?: unknown } | undefined;
    if (
      (body?.kind !== 'risk' && body?.kind !== 'done') ||
      typeof body.text !== 'string' ||
      !body.text.trim()
    )
      return reply.code(400).send({ error: 'kind (risk or done) and text' });
    try {
      return await office.trySystem1(body.kind, body.text.slice(0, 4000));
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message });
    }
  });
  /** Time a model that is already on this computer; later advice uses the real speed. */
  app.post('/v1/device/benchmark', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const model = (req.body as { model?: unknown } | undefined)?.model;
    if (typeof model !== 'string' || !/^[\w.:/-]{1,80}$/.test(model))
      return reply.code(400).send({ error: 'model: a model name like "gpt-oss:20b"' });
    try {
      return { model, tokensPerSec: await benchmark(model) };
    } catch (err) {
      return reply.code(502).send({ error: `Could not time ${model}: ${(err as Error).message}` });
    }
  });

  // ── Connectors: outside services the owner links for the agents ──────────────
  app.get('/v1/connectors', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return { catalog: CONNECTOR_CATALOG, telegram: telegram.info(), redirectUrl: oauthRedirectUrl() };
  });

  /** Link something. Keys and passwords go in once and are never sent back. */
  app.post('/v1/connectors', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = AddConnection.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    const input = parsed.data;
    if (input.kind === 'telegram') {
      try {
        return reply.code(201).send(await telegram.connect(input.token));
      } catch (err) {
        return reply.code(400).send({ error: (err as Error).message });
      }
    }
    // A program on this Mac runs with the owner's rights: only from this Mac.
    const runsHere =
      input.kind === 'mcp' && (input.command || (!input.url && catalogEntry(input.catalogId)?.command));
    if (runsHere && !localOnly(req, reply)) return reply;
    return reply.code(201).send(await connectors.add(input));
  });

  /** Connect again (or sign in again): returns a sign-in address when one is needed. */
  app.post('/v1/connectors/:id/connect', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return connectors.connect((req.params as { id: string }).id);
  });

  app.patch('/v1/connectors/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    if (id === TELEGRAM_ID) {
      const body = (req.body ?? {}) as { short?: unknown; shows?: unknown };
      const shows = ['full', 'titles', 'waiting'].includes(String(body.shows))
        ? (body.shows as TelegramShows)
        : undefined;
      // What Telegram may show is decided on the Mac, so a lost phone can't change it.
      if ((shows || typeof body.short === 'boolean') && actorOf(req)?.device) {
        return reply.code(403).send({ error: here('What Telegram shows can only be changed on the Mac.') });
      }
      if (shows) telegram.setShows(shows);
      else if (typeof body.short === 'boolean') telegram.setShort(body.short);
      return telegram.info();
    }
    const parsed = UpdateConnection.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return connectors.update(id, parsed.data);
  });

  app.delete('/v1/connectors/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    if (id === TELEGRAM_ID) telegram.disconnect();
    else connectors.remove(id);
    return reply.code(204).send();
  });

  /** A new one-time link that pairs the owner's Telegram chat (valid 15 minutes). */
  app.post('/v1/connectors/telegram/pair', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    try {
      return { link: telegram.newPairing() };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  /**
   * Where a service's sign-in page sends the owner back (?code&state&iss). No cookie here: the
   * one-time `state` this daemon created for that sign-in is what proves it.
   */
  app.get(OAUTH_CALLBACK_PATH, async (req, reply) => {
    const params = new URLSearchParams(req.query as Record<string, string>);
    const page = (ok: boolean, text: string) =>
      reply
        .type('text/html; charset=utf-8')
        .header(
          'content-security-policy',
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
        )
        .header('cache-control', 'no-store')
        .send(
          `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offivelle Bots</title><body style="font:16px system-ui;background:#111;color:#eee;display:grid;place-items:center;height:90vh;margin:0"><div style="text-align:center;max-width:28rem;padding:1rem"><div style="font-size:2.5rem">${ok ? '✅' : '⚠️'}</div><p>${text.replace(/[<>&]/g, '')}</p><p style="color:#999">You can close this tab and go back to Offivelle Bots.</p></div>${ok ? '<script>setTimeout(()=>window.close(),1500)</script>' : ''}</body>`,
        );
    try {
      const c = await connectors.finishSignIn(params);
      return page(true, `${c.name} is connected (${c.tools.length} tools).`);
    } catch (err) {
      return page(false, (err as Error).message);
    }
  });

  // ── Automations: agents' work repeated by scripts, with no AI ────────────────
  /** The approved script files, the inbox folder (file trigger) and the private web address (webhook). */
  app.get('/v1/automations/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = (req.params as { id: string }).id;
    const a = automations.get(id);
    return {
      files: automations.files(id),
      ...(a.trigger.kind === 'file' ? { inbox: automations.inboxDir(id) } : {}),
      ...(a.trigger.kind === 'webhook'
        ? {
            webhook: `http://127.0.0.1:${req.socket.localPort ?? DAEMON_PORT}/v1/hooks/${id}/${automations.webhookSecret(id)}`,
          }
        : {}),
    };
  });

  app.post('/v1/automations/:id/run', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return automations.run((req.params as { id: string }).id, 'owner');
  });

  app.patch('/v1/automations/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = UpdateAutomation.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return automations.update((req.params as { id: string }).id, parsed.data);
  });

  app.delete('/v1/automations/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    automations.remove((req.params as { id: string }).id);
    return reply.code(204).send();
  });

  /** A webhook automation's private address: the secret in the path is the key. The body is its input. */
  app.post('/v1/hooks/:id/:secret', { bodyLimit: 1024 * 1024 }, async (req, reply) => {
    const { id, secret } = req.params as { id: string; secret: string };
    if (!automations.checkWebhook(id, secret)) return reply.code(404).send({ error: 'not found' });
    const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    void automations.run(id, 'webhook', { body }).catch(() => undefined);
    return reply.code(202).send({ started: true });
  });

  // ── The Library: templates, packs, tools, skills, programs and apps ──────────
  app.get('/v1/library', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    // Where this computer has no safety box, the Library says so before anyone tries to install.
    return { catalog: library.catalog(), ...(canSandbox() ? {} : { noBox: noBoxReason() }) };
  });

  /** Check an item (catalog id, manifest or git link) and get the plan to show. Nothing installs. */
  app.post('/v1/library/inspect', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = InspectLibrary.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return library.inspect(parsed.data);
  });

  app.get('/v1/library/plans/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return library.plan((req.params as { id: string }).id);
  });

  /** The owner's yes to an exact plan (with their settings; keys go to the key store). */
  app.post('/v1/library/install', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = InstallLibrary.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return reply
      .code(201)
      .send(await library.install(parsed.data.planId, parsed.data.settings, parsed.data.secrets));
  });

  app.patch('/v1/library/:id/settings', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = UpdateInstalledSettings.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return library.updateSettings((req.params as { id: string }).id, parsed.data);
  });

  app.get('/v1/library/:id/health', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return library.health((req.params as { id: string }).id);
  });

  /** Remove an item; its data stays unless the owner says `?data=delete`. */
  app.delete('/v1/library/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const deleteData = (req.query as { data?: string }).data === 'delete';
    return library.uninstall((req.params as { id: string }).id, { deleteData });
  });

  libraryToolRoutes(app, { tokens, library, tools: libraryTools, registry: mcpRegistry });
  libraryAppRoutes(app, { tokens, library, apps, tools: libraryTools });
  // "Bring your Muse / OpenClaw": another assistant's memory files, previewed, then what the owner ticks.
  importRoutes(app, { tokens, log, hub, ...(opts.vault ? { vault: opts.vault } : {}) });

  // ── Art packs: looks for people and objects for rooms, from installed packs ──
  const packs = () =>
    Object.values(log.state.installed)
      .filter((i) => i.kind === 'pack' && i.status === 'ready')
      .flatMap((i) => {
        const got = library.installedFiles(i.id);
        const spec = got ? PackSpec.safeParse(got.manifest.spec) : undefined;
        return got && spec?.success ? [{ item: i, spec: spec.data, dir: got.dir }] : [];
      });

  /** Everything installed packs offer, with the addresses the world loads them from. */
  app.get('/v1/packs', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const url = (id: string, file: string) =>
      `/v1/packs/${encodeURIComponent(id)}/files/${file.split('/').map(encodeURIComponent).join('/')}`;
    const all = packs();
    return {
      looks: all.flatMap(({ item, spec }) =>
        spec.looks.map((l) => ({
          id: `pack:${item.id}/${l.id}`,
          name: l.name,
          pack: item.name,
          url: url(item.id, l.file),
          ...(l.thumbnail ? { thumbnail: url(item.id, l.thumbnail) } : {}),
        })),
      ),
      decor: all.flatMap(({ item, spec }) =>
        spec.decor.map((d) => ({
          id: `${item.id}/${d.id}`,
          name: d.name,
          pack: item.name,
          height: d.height,
          ...(d.category ? { category: d.category } : {}),
          url: url(item.id, d.file),
          ...(d.thumbnail ? { thumbnail: url(item.id, d.thumbnail) } : {}),
        })),
      ),
    };
  });

  /** A file of an installed pack (only files its checked manifest lists). */
  app.get('/v1/packs/:item/files/*', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const { item } = req.params as { item: string; '*': string };
    const rel = (req.params as { '*': string })['*'];
    const got = library.installedFiles(item);
    const listed = got?.manifest.files?.some((f) => f.path === rel);
    if (!got || !listed) return reply.code(404).send({ error: 'not found' });
    const data = await readFile(join(got.dir, rel));
    return reply
      .type(
        rel.endsWith('.glb')
          ? 'model/gltf-binary'
          : rel.endsWith('.png')
            ? 'image/png'
            : rel.endsWith('.webp')
              ? 'image/webp'
              : 'application/octet-stream',
      )
      .header('cache-control', 'private, max-age=86400')
      .send(data);
  });

  /** Put a copy of a pack's object in a room. */
  app.post('/v1/packs/:item/decor/:decor/place', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const { item, decor } = req.params as { item: string; decor: string };
    const roomId = (req.body as { roomId?: unknown } | undefined)?.roomId;
    if (typeof roomId !== 'string') return reply.code(400).send({ error: 'choose a room' });
    const found = packs().find((p) => p.item.id === item);
    const d = found?.spec.decor.find((x) => x.id === decor);
    if (!found || !d) return reply.code(404).send({ error: 'no such object in your packs' });
    return reply.code(201).send(
      props.placeFromPack({
        name: d.name,
        glb: join(found.dir, d.file),
        ...(d.thumbnail ? { thumbnail: join(found.dir, d.thumbnail) } : {}),
        height: d.height,
        roomId,
        pack: `${item}/${decor}`,
      }),
    );
  });

  // ── Brains on an API key (the owner's opt-in; plans stay the default) ─────────
  app.get('/v1/brains/keys', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return { keys: brainKeyStatus(), billing: log.state.company.billing ?? {} };
  });

  /** The key goes in once and is never sent back (only its last four characters). */
  app.post('/v1/brains/keys', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const body = (req.body ?? {}) as { provider?: unknown; key?: unknown };
    if ((body.provider !== 'anthropic' && body.provider !== 'openai') || typeof body.key !== 'string') {
      return reply.code(400).send({ error: 'give provider (anthropic or openai) and key' });
    }
    try {
      setBrainKey(body.provider, body.key);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    return { keys: brainKeyStatus() };
  });

  app.delete('/v1/brains/keys/:provider', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const provider = (req.params as { provider: string }).provider;
    if (provider !== 'anthropic' && provider !== 'openai')
      return reply.code(404).send({ error: 'unknown provider' });
    const brain = provider === 'anthropic' ? 'claude' : 'codex';
    if (log.state.company.billing?.[brain] === 'api') {
      return reply
        .code(409)
        .send({ error: `Switch ${brain === 'claude' ? 'Claude' : 'Codex'} back to your plan first` });
    }
    removeBrainKey(provider);
    return reply.code(204).send();
  });

  // ── People: the owner invites; members join with a one-time link ─────────────
  /** Who is asking (the web app shows only what their role can do). */
  app.get('/v1/me', async (req, reply) => {
    const actor = actorOf(req);
    if (!actor) return reply.code(401).send({ error: 'unauthorized' });
    return actor;
  });

  /** The address the invited person opens: the server's private name if set, else the world's own. */
  const inviteLink = (req: FastifyRequest, code: string) => {
    const path = `/v1/members/join?code=${code}`;
    const named = (process.env.OFFIVELLE_ALLOWED_HOSTS ?? '').split(',')[0]?.trim();
    if (named) return `https://${named}${path}`;
    const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0] ?? 'http';
    let where =
      (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host ?? `127.0.0.1:${WEB_PORT}`;
    // Asked straight at the daemon (the CLI): point at the world's page instead.
    if (where.endsWith(`:${DAEMON_PORT}`)) where = where.replace(/:\d+$/, `:${WEB_PORT}`);
    return `${proto}://${where}${path}`;
  };

  app.post('/v1/members', async (req, reply) => {
    const parsed = InviteMember.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    const { member, code } = members.invite(parsed.data);
    return reply.code(201).send({ member, link: inviteLink(req, code) });
  });

  app.post('/v1/members/:id/invite', async (req) => {
    return { link: inviteLink(req, members.reinvite((req.params as { id: string }).id)) };
  });

  app.patch('/v1/members/:id', async (req, reply) => {
    const parsed = UpdateMember.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return members.update((req.params as { id: string }).id, parsed.data);
  });

  app.delete('/v1/members/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    members.remove(id);
    for (const s of memberSockets.get(id) ?? []) s.close(4401, 'removed');
    memberSockets.delete(id);
    return reply.code(204).send();
  });

  /** The invite link itself: sets their own key as a cookie, then opens the world. */
  app.get('/v1/members/join', async (req, reply) => {
    const code = (req.query as { code?: string }).code ?? '';
    try {
      const { token } = members.join(code);
      return reply.header('set-cookie', memberCookieHeader(token)).redirect('/');
    } catch (err) {
      return reply
        .code(err instanceof HttpError ? err.status : 400)
        .type('text/html; charset=utf-8')
        .send(
          `<!doctype html><meta charset="utf-8"><body style="font:16px system-ui;padding:2rem">${(err as Error).message.replace(/[<>&]/g, '')}</body>`,
        );
    }
  });

  /** One department as a team file to pass on (its people and their instructions; see library/teamfile.ts). */
  app.get('/v1/departments/:id/team-file', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return exportTeam(log.state, (req.params as { id: string }).id);
  });

  // ── Composio: the owner's apps, one click each (connectors/composio.ts) ──
  /** The connection made with the owner's Composio key, if there is one. */
  const composioId = () => Object.values(log.state.connections).find((c) => c.kind === 'composio')?.id;

  /** The apps Composio offers, most used first, each with the owner's sign-in to it if any. */
  app.get('/v1/composio/apps', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = composioId();
    if (!id) return reply.code(409).send({ error: 'Connect Composio first (paste your key).' });
    const { search, cursor } = req.query as { search?: string; cursor?: string };
    return composioApps(id, { ...(search ? { search } : {}), ...(cursor ? { cursor } : {}) });
  });

  /** The page where the owner signs in to one app (on Composio's site; opened in their browser). */
  app.post('/v1/composio/apps/:slug/connect', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = composioId();
    if (!id) return reply.code(409).send({ error: 'Connect Composio first (paste your key).' });
    return composioSignInLink(id, (req.params as { slug: string }).slug);
  });

  /** Takes the owner's sign-in to one app away again. */
  app.delete('/v1/composio/accounts/:account', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const id = composioId();
    if (!id) return reply.code(409).send({ error: 'Connect Composio first (paste your key).' });
    await composioSignOut(id, (req.params as { account: string }).account);
    return reply.code(204).send();
  });

  /** What people changed: the newest records of the audit log, oldest first (the owner's to read). */
  app.get('/v1/audit', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return { events: log.sinceOf(Math.max(0, log.seq - 50_000), ['audit']).slice(-400) };
  });

  // ── Signed-in phones and browsers (Settings → Phone) ─────────────────────────
  /** Who is signed in away from this Mac: the owner's phones and browsers, people invited, Telegram. */
  app.get('/v1/devices', async (req) => {
    const me = actorOf(req)?.device?.id;
    return {
      devices: devices.list().map((d) => (d.id === me ? { ...d, current: true } : d)),
      members: Object.values(log.state.members)
        .filter((m) => m.status === 'active')
        .map((m) => ({
          id: m.id,
          name: m.name,
          role: m.role,
          online: m.online,
          ...(m.lastSeenAt ? { lastSeenAt: m.lastSeenAt } : {}),
        })),
      telegram: telegram.info(),
    };
  });

  /** Signs one phone or browser out: its key stops working and its windows close at once. */
  app.post('/v1/devices/:id/sign-out', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const device = devices.get(id);
    if (!device || !devices.signOut(id)) return reply.code(404).send({ error: 'no such device' });
    closeDevice(id);
    feedLine(`Signed out ${device.name}`);
    return reply.code(204).send();
  });

  /** Signs out every phone and browser except the one asking (from the Mac: all of them). */
  app.post('/v1/devices/sign-out-all', async (req) => {
    const gone = devices.signOutAll(actorOf(req)?.device?.id);
    for (const id of gone) closeDevice(id);
    feedLine(`Signed out every other phone and browser (${gone.length})`);
    return { signedOut: gone.length };
  });

  /** Signs an invited person out everywhere (they stay in the company; a new link brings them back). */
  app.post('/v1/members/:id/sign-out', async (req) => {
    const id = (req.params as { id: string }).id;
    const member = members.signOut(id);
    for (const sock of memberSockets.get(id) ?? []) sock.close(4401, 'signed out');
    memberSockets.delete(id);
    return member;
  });

  /** Lets go of the linked Telegram chat (the bot stays; a new link pairs a chat again). */
  app.post('/v1/connectors/telegram/unlink', async () => {
    await telegram.unlink();
    return telegram.info();
  });

  // ── Hugging Face (free GPU time) and objects made for the world ─────────────
  app.get('/v1/integrations', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return { huggingface: hfAccount() };
  });

  /** The token goes in once and is never sent back (only "connected as …"). */
  app.post('/v1/integrations/huggingface', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const token = (req.body as { token?: unknown } | undefined)?.token;
    if (typeof token !== 'string') return reply.code(400).send({ error: 'paste your Hugging Face token' });
    try {
      return { connected: true, ...(await connectHf(token)) };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  app.delete('/v1/integrations/huggingface', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    disconnectHf();
    return reply.code(204).send();
  });

  app.post('/v1/props', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = MakeProp.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return reply.code(202).send(props.make(parsed.data));
  });

  app.post('/v1/props/:id/retry', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return reply.code(202).send(props.retry((req.params as { id: string }).id));
  });

  app.patch('/v1/props/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = UpdateProp.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid' });
    return props.update((req.params as { id: string }).id, parsed.data);
  });

  app.delete('/v1/props/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    props.remove((req.params as { id: string }).id);
    return reply.code(204).send();
  });

  // ── The owner's own 3D files: characters agents can wear, and objects for the rooms ──
  // A .glb is sent as the raw request body (up to 150 MB), not as JSON.
  app.addContentTypeParser(
    ['model/gltf-binary', 'application/octet-stream'],
    { parseAs: 'buffer', bodyLimit: 150 * 1024 * 1024 },
    (_req, body, done) => done(null, body),
  );
  const upload = (req: FastifyRequest) => {
    const body = req.body;
    if (!Buffer.isBuffer(body)) throw new HttpError(400, 'Send the .glb file itself as the request body.');
    const q = req.query as { name?: string; height?: string; turn?: string; roomId?: string };
    const name = (q.name ?? '').trim().slice(0, 60) || 'My model';
    const height = Math.min(6, Math.max(0.05, Number(q.height) || 0));
    return { body, name, height, turn: q.turn === '1', roomId: q.roomId ?? '' };
  };
  app.get('/v1/characters', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    return { characters: listCharacters() };
  });
  /** A figure becomes a character: rigged for walking, sitting, typing and waving. */
  app.post('/v1/characters', { bodyLimit: 150 * 1024 * 1024 }, async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const u = upload(req);
    const meta = await addCharacter(u.body, { name: u.name, height: u.height || 1.75, turn: u.turn });
    return reply.code(201).send(meta);
  });
  app.get('/v1/characters/:id/model.glb', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const { id } = req.params as { id: string };
    if (!characterExists(id)) return reply.code(404).send({ error: 'not found' });
    // A new upload gets a new id, so a file never changes under its address.
    return reply
      .type('model/gltf-binary')
      .header('cache-control', 'private, max-age=31536000, immutable')
      .send(await readFile(characterFile(id)));
  });
  app.delete('/v1/characters/:id', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    removeCharacter((req.params as { id: string }).id);
    return reply.code(204).send();
  });
  /** The owner's own 3D object (.glb), placed in a room. */
  app.post('/v1/props/upload', { bodyLimit: 150 * 1024 * 1024 }, async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const u = upload(req);
    return reply
      .code(201)
      .send(await props.placeFromFile(u.body, { name: u.name, roomId: u.roomId, height: u.height || 1 }));
  });

  app.get('/v1/props/:id/:file', async (req, reply) => {
    if (!isAdmin(req, tokens)) return reply.code(401).send({ error: 'unauthorized' });
    const { id, file } = req.params as { id: string; file: string };
    if (!/^prop-[0-9a-f]{8}$/.test(id) || !['model.glb', 'image.png'].includes(file)) {
      return reply.code(404).send({ error: 'not found' });
    }
    const data = await readFile(join(propDir(id), file)).catch(() => null);
    if (!data) return reply.code(404).send({ error: 'not ready' });
    return reply
      .type(file.endsWith('.glb') ? 'model/gltf-binary' : 'image/png')
      .header('cache-control', 'private, max-age=31536000, immutable')
      .send(data);
  });

  // ── The owner's terminal (Builder: Claude Code / Codex, or a shell) in the Offivelle Bots source ──

  app.get('/v1/terminals', async (req, reply) => {
    if (!localOnly(req, reply)) return reply;
    return { terminals: terminals.list(), cwd: REPO_ROOT };
  });

  app.post('/v1/terminals', async (req, reply) => {
    if (!localOnly(req, reply)) return reply;
    const body = (req.body ?? {}) as { kind?: string; cols?: number; rows?: number };
    const kind = (body.kind ?? 'claude') as TerminalKind;
    if (!(kind in TERMINAL_KINDS))
      return reply.code(400).send({ error: 'kind must be claude, codex or shell' });
    return reply.code(201).send(await terminals.open(kind, body.cols ?? 100, body.rows ?? 30));
  });

  app.delete('/v1/terminals/:id', async (req, reply) => {
    if (!localOnly(req, reply)) return reply;
    terminals.close((req.params as { id: string }).id);
    return reply.code(204).send();
  });

  app.get(
    '/v1/terminals/:id/ws',
    {
      websocket: true,
      preValidation: async (req, reply) => {
        if (!localOnly(req, reply)) return reply;
      },
    },
    (socket, req) => {
      let link: ReturnType<Terminals['attach']>;
      try {
        link = terminals.attach((req.params as { id: string }).id, {
          send: (data) => {
            if (socket.readyState === socket.OPEN) socket.send(data);
          },
        });
      } catch {
        socket.close(4404, 'no such terminal');
        return;
      }
      socket.on('message', (raw) => link.onMessage(String(raw)));
      socket.on('close', () => link.detach());
    },
  );

  app.get(
    '/v1/ws',
    {
      websocket: true,
      preValidation: async (req, reply) => {
        if (!isAdmin(req, tokens)) await reply.code(401).send({ error: 'unauthorized' });
      },
    },
    (socket, req) => {
      hub.add(socket);
      const actor = actorOf(req);
      // A phone's windows close at once when it is signed out.
      if (actor?.device) {
        const set = deviceSockets.get(actor.device.id) ?? new Set();
        set.add(socket);
        deviceSockets.set(actor.device.id, set);
        socket.on('close', () => set.delete(socket));
      }
      if (actor && actor.role !== 'owner') {
        const set = memberSockets.get(actor.id) ?? new Set();
        set.add(socket);
        memberSockets.set(actor.id, set);
        members.presence(actor.id, 1);
        socket.on('close', () => {
          set.delete(socket);
          members.presence(actor.id, -1);
        });
      }
      const send = (msg: ServerMessage) => hub.send(socket, msg);
      send({ t: 'hello', v: 1, serverTime: Date.now(), seq: log.seq });
      send({ t: 'snapshot', seq: log.seq, state: log.state, recent: log.recent(60) });
      socket.on('message', (raw) => {
        let parsed: ClientMessage;
        try {
          parsed = ClientMessage.parse(JSON.parse(String(raw)));
        } catch {
          send({ t: 'error', message: 'bad message' });
          return;
        }
        if (parsed.t === 'subscribe') {
          const items = log.since(parsed.sinceSeq, 5000);
          const first = items[0];
          const last = items.at(-1);
          if (first && last) send({ t: 'events', from: first.seq, to: last.seq, items });
        }
      });
    },
  );

  return app;
}
