import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { appVersion, paths, resourcesRoot, worldScoped } from '@offivelle/runtime';
import { HttpError } from '../company.ts';
import type { CallResult } from '../connectors/driver.ts';
import { readResult } from '../connectors/mcp-driver.ts';
import { type Guard, startGuard } from '../library/guard.ts';
import browserTools from './browser-tools.json' with { type: 'json' };
import { type BoxRuntime, findRuntime, NO_RUNTIME } from './runtime.ts';

/**
 * A computer of its own for a bot: a small separate Linux machine with a screen and one real
 * browser (computer/image). Nothing of the owner's computer is in it: no files, no logins. The
 * bot drives the browser through a fixed set of actions; the owner can watch the screen live
 * and take it over. The machine starts when the bot first uses it and stops when nobody has
 * used or watched it for a while.
 *
 * Two doors lead into the machine, both only on this computer's 127.0.0.1: the screen (through
 * the same guarded door apps use, so no website can reach it) and the browser's controls.
 */

/** One action of the bot's browser, as the bot sees it. */
export interface ComputerTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** It clicks, types or chooses (the others only look and move around). */
  acts: boolean;
  /** It goes to another page or tab. */
  moves: boolean;
}

/** The header the machine's own door asks for, with a key made for this one start. */
export const BOX_KEY_HEADER = 'x-box-key';

export const COMPUTER_TOOLS = browserTools.tools as ComputerTool[];

export interface ComputerStatus {
  state: 'off' | 'starting' | 'ready' | 'error';
  /** Plain words: what is happening, or what went wrong. */
  detail: string;
  /** The screen's address on this computer (only while ready). */
  view?: string;
  /** The owner is using it right now (the bot waits). */
  takenOver?: boolean;
}

interface Live {
  agentId: string;
  box: string;
  runtime: BoxRuntime;
  door: Guard;
  client: Client;
  transport: StreamableHTTPClientTransport;
  lastUsed: number;
  busy: number;
  takenOver: boolean;
}

/** A published release pins the image here (name@sha256:…); until then it is built on this computer. */
const IMAGE_PIN: string | undefined = undefined;
const SCREEN_PORT = 6080;
const CONTROLS_PORT = 8931;
const IDLE_MS = Number(process.env.OFFIVELLE_BOX_IDLE_MS) || 15 * 60_000;
const START_MS = Number(process.env.OFFIVELLE_BOX_START_MS) || 90_000;
const CALL_MS = 120_000;

/** (Another world on this computer has its own boxes: its id goes into the name.) */
const boxName = (agentId: string) =>
  worldScoped('offivelle-computer', agentId.replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 40));

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => done(port));
    });
  });
}

export class Computers {
  private readonly live = new Map<string, Live>();
  private readonly starting = new Map<string, Promise<Live>>();
  private readonly note = new Map<string, ComputerStatus>();
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly opts: { max?: number } = {}) {
    this.timer = setInterval(() => void this.sweep(), 60_000);
    this.timer.unref();
  }

  private max = () => this.opts.max ?? (Number(process.env.OFFIVELLE_BOX_MAX) || 2);
  private data = (agentId: string) =>
    join(paths().home, 'computers', agentId.replace(/[^a-zA-Z0-9_.-]/g, '-'));

  /** Is there a container program to run a computer with? */
  async runtime(fresh = false): Promise<{ ok: boolean; name?: string; detail: string }> {
    const r = await findRuntime(fresh);
    return r ? { ok: true, name: r.name, detail: `Runs with ${r.name}.` } : { ok: false, detail: NO_RUNTIME };
  }

  status(agentId: string): ComputerStatus {
    const l = this.live.get(agentId);
    if (l)
      return {
        state: 'ready',
        detail: l.takenOver ? 'You are using it.' : 'Running.',
        view: `http://127.0.0.1:${l.door.port}/vnc.html?autoconnect=1&resize=scale&reconnect=1${l.takenOver ? '' : '&view_only=1'}`,
        ...(l.takenOver ? { takenOver: true } : {}),
      };
    if (this.starting.has(agentId))
      return this.note.get(agentId) ?? { state: 'starting', detail: 'Starting its computer…' };
    return this.note.get(agentId) ?? { state: 'off', detail: 'Off. It starts when it is needed.' };
  }

  /** The image to start: the pinned one, or one built here from the files that come with the app. */
  private async image(runtime: BoxRuntime, agentId: string): Promise<string> {
    if (process.env.OFFIVELLE_BOX_IMAGE) return process.env.OFFIVELLE_BOX_IMAGE;
    if (IMAGE_PIN) return IMAGE_PIN;
    const dir = process.env.OFFIVELLE_BOX_IMAGE_DIR ?? join(resourcesRoot(), 'computer', 'image');
    if (!existsSync(join(dir, 'Dockerfile')))
      throw new HttpError(
        500,
        'The files to build a bot’s computer are missing from this copy of Offivelle Bots.',
      );
    const hash = createHash('sha256');
    for (const name of readdirSync(dir).sort()) hash.update(name).update(readFileSync(join(dir, name)));
    const tag = `offivelle-bot-computer:${hash.digest('hex').slice(0, 12)}`;
    try {
      await runtime.run(['image', 'inspect', tag], 30_000);
      return tag;
    } catch {
      // not built yet
    }
    this.note.set(agentId, {
      state: 'starting',
      detail:
        'Getting its computer ready for the first time. This downloads a small Linux system and a browser and takes about five minutes.',
    });
    try {
      await runtime.run(['build', '--tag', tag, dir], 30 * 60_000);
    } catch (err) {
      throw new HttpError(
        502,
        `Its computer could not be put together: ${(err as Error).message.slice(-300)}`,
      );
    }
    return tag;
  }

  /** Start the bot's computer (or hand back the running one). */
  start(agentId: string): Promise<Live> {
    const running = this.live.get(agentId);
    if (running) return Promise.resolve(running);
    const pending = this.starting.get(agentId);
    if (pending) return pending;
    this.note.set(agentId, { state: 'starting', detail: 'Starting its computer…' });
    const job = this.boot(agentId);
    this.starting.set(agentId, job);
    job.then(
      (l) => {
        this.starting.delete(agentId);
        this.note.delete(agentId);
        this.live.set(agentId, l);
      },
      (err: Error) => {
        this.starting.delete(agentId);
        this.note.set(agentId, { state: 'error', detail: err.message.slice(0, 400) });
      },
    );
    return job;
  }

  private async boot(agentId: string): Promise<Live> {
    const runtime = await findRuntime(true);
    if (!runtime) throw new HttpError(503, NO_RUNTIME);
    // Room for one more? The one nobody has used for the longest gives way.
    if (this.live.size >= this.max()) {
      const idle = [...this.live.values()]
        .filter((l) => l.busy === 0 && !l.takenOver && l.door.active() === 0)
        .sort((a, b) => a.lastUsed - b.lastUsed)[0];
      if (!idle)
        throw new HttpError(
          429,
          `${this.max()} bots are using their computers right now, and this computer runs no more than that at once. Try again when one is done.`,
        );
      await this.stop(idle.agentId);
    }
    const image = await this.image(runtime, agentId);
    const box = boxName(agentId);
    await runtime.remove(box);
    const [screen, controls, doorPort] = [await freePort(), await freePort(), await freePort()];
    // A key made for this one start. The machine's two doors answer nobody without it, so
    // another program on this computer, or a website open in the owner's own browser, that finds
    // the ports gets nothing. Only this daemon and its guarded door for the screen have it.
    const key = randomBytes(32).toString('base64url');
    const data = this.data(agentId);
    for (const sub of ['profile', 'files']) mkdirSync(join(data, sub), { recursive: true });
    this.note.set(agentId, { state: 'starting', detail: 'Starting its computer…' });
    try {
      await runtime.run(
        [
          'run',
          '--detach',
          '--rm',
          '--name',
          box,
          // Both doors on this computer only.
          '--publish',
          `127.0.0.1:${screen}:${SCREEN_PORT}`,
          '--publish',
          `127.0.0.1:${controls}:${CONTROLS_PORT}`,
          '--memory',
          '2g',
          '--cpus',
          '2',
          // The browser keeps what it remembers (a sign-in the owner made there) and what it saves.
          '--volume',
          `${join(data, 'profile')}:/home/bot/profile`,
          '--volume',
          `${join(data, 'files')}:/home/bot/files`,
          '--env',
          `BOX_KEY=${key}`,
          ...(runtime.kind === 'apple' ? [] : ['--shm-size', '1g']),
          image,
        ],
        10 * 60_000,
      );
    } catch (err) {
      throw new HttpError(502, `Its computer did not start: ${(err as Error).message.slice(-300)}`);
    }
    let door: Guard | undefined;
    let transport: StreamableHTTPClientTransport | undefined;
    try {
      const url = new URL(`http://127.0.0.1:${controls}/mcp`);
      const client = new Client({ name: 'offivelle', version: appVersion() });
      const until = Date.now() + START_MS;
      for (;;) {
        transport = new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { [BOX_KEY_HEADER]: key } },
        });
        try {
          await client.connect(transport);
          break;
        } catch (err) {
          await transport.close().catch(() => undefined);
          if (Date.now() > until)
            throw new HttpError(
              502,
              `Its computer started but its browser did not answer within ${Math.round(START_MS / 1000)} seconds (${(err as Error).message.slice(0, 120)}).`,
            );
          await new Promise((r) => setTimeout(r, 700));
        }
      }
      const live: Live = {
        agentId,
        box,
        runtime,
        door: undefined as unknown as Guard,
        client,
        transport,
        lastUsed: Date.now(),
        busy: 0,
        takenOver: false,
      };
      door = await startGuard({
        port: doorPort,
        target: screen,
        used: () => (live.lastUsed = Date.now()),
        add: { [BOX_KEY_HEADER]: key },
      });
      live.door = door;
      return live;
    } catch (err) {
      await door?.close().catch(() => undefined);
      await transport?.close().catch(() => undefined);
      await runtime.remove(box);
      throw err;
    }
  }

  /** One action in the bot's browser. Starts the computer when it is off. */
  async call(agentId: string, tool: string, args: Record<string, unknown>): Promise<CallResult> {
    if (!COMPUTER_TOOLS.some((t) => t.name === tool))
      throw new HttpError(404, `its computer has no action “${tool}”`);
    const l = await this.start(agentId);
    const def = COMPUTER_TOOLS.find((t) => t.name === tool);
    if (l.takenOver && (def?.acts || def?.moves))
      throw new HttpError(
        409,
        'The owner is using your computer right now, so you can look but not open pages, click or type. Wait until they give it back, or continue with something else.',
      );
    l.busy++;
    try {
      const res = await l.client.callTool({ name: tool, arguments: args }, { timeout: CALL_MS });
      const got = readResult(res as Parameters<typeof readResult>[0]);
      return {
        text: got.text,
        ...(res.isError ? { isError: true } : {}),
        ...(got.images.length ? { images: got.images } : {}),
      };
    } catch (err) {
      throw new HttpError(502, `Its computer: ${(err as Error).message.slice(0, 300)}`);
    } finally {
      l.busy--;
      l.lastUsed = Date.now();
    }
  }

  /**
   * What kind of box a ref is, read in the page by the daemon itself (never a bot tool: bots
   * cannot run scripts in their browser). For saved logins: a password goes only into a real
   * password box of the page itself.
   */
  async inspectField(
    agentId: string,
    ref: string,
  ): Promise<{ type: string; tag: string; top: boolean; origin: string } | null> {
    if (!/^e\d{1,8}$/.test(ref)) return null;
    const l = await this.start(agentId);
    try {
      const res = await l.client.callTool(
        {
          name: 'browser_evaluate',
          arguments: {
            element: 'the box to sign in with',
            target: ref,
            function:
              '(el) => { let top = false; try { top = el.ownerDocument === window.top.document; } catch {} return JSON.stringify({ type: String(el.type || ""), tag: String(el.tagName || ""), top, origin: el.ownerDocument.location.origin }); }',
          },
        },
        { timeout: CALL_MS },
      );
      if (res.isError) return null;
      const text = readResult(res as Parameters<typeof readResult>[0]).text;
      const json = text.match(/\{\\?"type\\?".*\}/)?.[0];
      if (!json) return null;
      const parsed = JSON.parse(json.includes('\\"') ? JSON.parse(`"${json}"`) : json) as Record<
        string,
        unknown
      >;
      return {
        type: String(parsed.type ?? '').toLowerCase(),
        tag: String(parsed.tag ?? '').toLowerCase(),
        top: parsed.top === true,
        origin: String(parsed.origin ?? ''),
      };
    } catch {
      return null;
    } finally {
      l.lastUsed = Date.now();
    }
  }

  /** The owner takes the mouse and keyboard (the bot may only look meanwhile), or gives them back. */
  takeOver(agentId: string, on: boolean): ComputerStatus {
    const l = this.live.get(agentId);
    if (!l) throw new HttpError(409, 'Its computer is not running.');
    l.takenOver = on;
    l.lastUsed = Date.now();
    return this.status(agentId);
  }

  async stop(agentId: string): Promise<void> {
    const l = this.live.get(agentId);
    this.live.delete(agentId);
    this.note.delete(agentId);
    if (!l) return;
    await l.client.close().catch(() => undefined);
    await l.transport.close().catch(() => undefined);
    await l.door.close().catch(() => undefined);
    await l.runtime.remove(l.box);
  }

  async stopAll(): Promise<void> {
    clearInterval(this.timer);
    await Promise.all([...this.live.keys()].map((id) => this.stop(id)));
  }

  /** Computers nobody has used or watched for a while are switched off. */
  private async sweep(): Promise<void> {
    const now = Date.now();
    for (const l of [...this.live.values()])
      if (l.busy === 0 && l.door.active() === 0 && now - l.lastUsed > IDLE_MS) await this.stop(l.agentId);
  }

  /** For tests: run the idle check now. */
  sweepNow = () => this.sweep();
}
