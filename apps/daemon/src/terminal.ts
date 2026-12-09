import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { createConnection, type Socket } from 'node:net';
import { join } from 'node:path';
import { cleanClaudeEnv, paths, REPO_ROOT } from '@offivelle/runtime';
import { HttpError } from './company.ts';
import { nodeRuntime } from './library/runtimes.ts';

/**
 * A terminal that outlives the daemon (like a tiny tmux), with nothing to install: a small bridge
 * runs the program in a terminal (Python's `pty` on Linux; on the Mac, SCRIPT_BRIDGE below),
 * listens on a private Unix socket, keeps the scrollback, and serves whoever connects. The daemon is just a client, so restarting Offivelle Bots (which happens
 * whenever its own code changes) never kills the owner's Builder session.
 *
 * Frames: 1 byte type + 4 byte big-endian length + payload.
 *   to bridge:   i = input bytes, r = "cols rows", k = kill
 *   from bridge: o = output bytes, x = exit code (text)
 */
const PTY_BRIDGE = String.raw`
import json, os, pty, select, signal, socket, struct, sys, fcntl, termios
sock_path, argv, cols, rows = sys.argv[1], json.loads(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
pid, fd = pty.fork()
if pid == 0:
    try:
        os.execvp(argv[0], argv)
    except Exception as e:
        sys.stderr.write("could not start %s: %s\n" % (argv[0], e))
        os._exit(127)
def resize(c, r):
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
    except OSError:
        pass
resize(cols, rows)
if os.path.exists(sock_path):
    os.unlink(sock_path)
server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
server.bind(sock_path)
os.chmod(sock_path, 0o600)
server.listen(4)
SCROLLBACK = 512 * 1024
history = b""
clients = {}
def frame(t, payload):
    return t + struct.pack(">I", len(payload)) + payload
def send(conn, data):
    try:
        conn.sendall(data)
    except OSError:
        drop(conn)
def drop(conn):
    clients.pop(conn, None)
    try:
        conn.close()
    except OSError:
        pass
exit_code = None
while exit_code is None:
    watch = [server] + list(clients.keys()) + ([fd] if fd is not None else [])
    try:
        ready, _, _ = select.select(watch, [], [], 1.0)
    except (InterruptedError, ValueError):
        continue
    for r in ready:
        if r is server:
            conn, _ = server.accept()
            clients[conn] = b""
            send(conn, frame(b"o", history))
        elif r is fd:
            try:
                data = os.read(fd, 65536)
            except OSError:
                data = b""
            if not data:
                fd = None
                _, status = os.waitpid(pid, 0)
                exit_code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else 1
                break
            history = (history + data)[-SCROLLBACK:]
            for c in list(clients):
                send(c, frame(b"o", data))
        else:
            try:
                data = r.recv(65536)
            except OSError:
                data = b""
            if not data:
                drop(r)
                continue
            buf = clients.get(r, b"") + data
            while len(buf) >= 5:
                t, n = buf[:1], struct.unpack(">I", buf[1:5])[0]
                if len(buf) < 5 + n:
                    break
                payload, buf = buf[5:5 + n], buf[5 + n:]
                if t == b"i" and fd is not None:
                    os.write(fd, payload)
                elif t == b"r":
                    try:
                        c, rr = payload.split()
                        resize(int(c), int(rr))
                    except ValueError:
                        pass
                elif t == b"k":
                    try:
                        os.kill(pid, signal.SIGHUP)
                    except OSError:
                        pass
            if r in clients:
                clients[r] = buf
for c in list(clients):
    send(c, frame(b"x", str(exit_code).encode()))
    drop(c)
server.close()
try:
    os.unlink(sock_path)
except OSError:
    pass
`;

/**
 * The same bridge with no Python, for the Mac: a fresh Mac has no python3 (/usr/bin/python3 only
 * offers to install Apple's developer tools, which would interrupt Claude's sign-in). Offivelle Bots'
 * own Node runs it, and macOS's `script` gives the program its terminal. The terminal's device
 * name is written to a file, so a resize is `stty -f <device> cols … rows …` (the program gets
 * SIGWINCH as usual). Same frames as PTY_BRIDGE. No backticks or dollar-braces in here.
 */
const SCRIPT_BRIDGE = `
const cp = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const [sockPath, argvJson, cols, rows, ttyFile] = process.argv.slice(1);
const argv = JSON.parse(argvJson);
const SCROLLBACK = 512 * 1024;
const env = Object.assign({}, process.env, { MW_TTY: ttyFile, MW_COLS: cols, MW_ROWS: rows });
delete env.ELECTRON_RUN_AS_NODE;
const start = 'tty > "$MW_TTY"; stty cols "$MW_COLS" rows "$MW_ROWS" 2>/dev/null; ' +
  'unset MW_TTY MW_COLS MW_ROWS; exec "$@"';
// script refuses a socket as its input (Node's pipes are sockets on the Mac, and so are FIFOs):
// zsh's <(cat) hands it a real pipe, then becomes script itself.
const relay = 'exec /usr/bin/script -q /dev/null "$@" < <(exec cat 2>/dev/null)';
const child = cp.spawn('/bin/zsh', ['-f', '-c', relay, 'zsh', '/bin/sh', '-c', start, 'sh'].concat(argv), {
  stdio: ['pipe', 'pipe', 'pipe'],
  env,
});
let history = Buffer.alloc(0);
let tty = '';
const clients = new Map();
const frame = (t, payload) => {
  const head = Buffer.alloc(5);
  head.write(t, 0, 'latin1');
  head.writeUInt32BE(payload.length, 1);
  return Buffer.concat([head, payload]);
};
const send = (conn, data) => {
  if (!conn.destroyed) conn.write(data);
};
const resize = (c, r) => {
  if (!tty) {
    try {
      tty = fs.readFileSync(ttyFile, 'utf8').trim();
    } catch {}
  }
  if (tty.startsWith('/dev/')) cp.execFile('/bin/stty', ['-f', tty, 'cols', String(c), 'rows', String(r)], () => {});
};
const output = (data) => {
  history = Buffer.concat([history, data]);
  if (history.length > SCROLLBACK) history = history.subarray(history.length - SCROLLBACK);
  for (const conn of clients.keys()) send(conn, frame('o', data));
};
child.stdout.on('data', output);
child.stderr.on('data', output);
child.stdin.on('error', () => {});
child.on('exit', () => child.stdin.destroy()); // lets the cat go
let ended = null;
const finish = (conn) => {
  send(conn, frame('x', ended));
  conn.end();
};
const server = net.createServer((conn) => {
  clients.set(conn, Buffer.alloc(0));
  send(conn, frame('o', history));
  if (ended) {
    finish(conn);
    shutdown();
    return;
  }
  conn.on('data', (chunk) => {
    let buf = Buffer.concat([clients.get(conn) || Buffer.alloc(0), chunk]);
    while (buf.length >= 5) {
      const n = buf.readUInt32BE(1);
      if (buf.length < 5 + n) break;
      const t = buf.toString('latin1', 0, 1);
      const body = buf.subarray(5, 5 + n);
      buf = buf.subarray(5 + n);
      if (t === 'i') child.stdin.write(body);
      else if (t === 'r') {
        const [c, r] = body.toString().split(' ').map(Number);
        if (c > 0 && r > 0) resize(c, r);
      } else if (t === 'k') child.kill('SIGHUP');
    }
    if (clients.has(conn)) clients.set(conn, buf);
  });
  conn.on('error', () => {});
  conn.on('close', () => clients.delete(conn));
});
try {
  fs.unlinkSync(sockPath);
} catch {}
process.umask(0o077);
server.listen(sockPath);
let closing = false;
const shutdown = () => {
  if (closing) return;
  closing = true;
  server.close();
  for (const f of [sockPath, ttyFile]) {
    try {
      fs.unlinkSync(f);
    } catch {}
  }
  setTimeout(() => process.exit(0), 200);
};
child.on('close', (code) => {
  ended = Buffer.from(String(code == null ? 1 : code));
  if (clients.size === 0) {
    // Ended before anyone looked (e.g. "command not found"): wait a little to tell them.
    setTimeout(shutdown, 5000);
    return;
  }
  for (const conn of clients.keys()) finish(conn);
  shutdown();
});
`;

/**
 * Starts a bridge for one program, detached (its own process group, so a daemon restart doesn't
 * take it down): Node + `script` on the Mac, Python's pty elsewhere.
 */
export async function startBridge(
  socket: string,
  argv: string[],
  cols: number,
  rows: number,
  env: NodeJS.ProcessEnv,
): Promise<ChildProcess> {
  const size = [String(clamp(cols, 20, 400)), String(clamp(rows, 5, 200))];
  const opts = { cwd: REPO_ROOT, stdio: 'ignore', detached: true } as const;
  if (process.platform === 'darwin') {
    const node = await nodeRuntime();
    return spawn(
      node.command,
      ['-e', SCRIPT_BRIDGE, socket, JSON.stringify(argv), ...size, `${socket}.tty`],
      {
        ...opts,
        env: { ...env, ...node.env },
      },
    );
  }
  return spawn('python3', ['-c', PTY_BRIDGE, socket, JSON.stringify(argv), ...size], { ...opts, env });
}

export const TERMINAL_KINDS = {
  claude: { title: 'Builder · Claude Code', argv: ['claude'] },
  codex: { title: 'Builder · Codex', argv: ['codex'] },
  shell: { title: 'Terminal', argv: [] as string[] },
  /** Onboarding: Claude Code's own sign-in (it opens claude.ai in the browser). */
  'claude-login': { title: 'Sign in to Claude', argv: ['claude', 'auth', 'login', '--claudeai'] },
} as const;
export type TerminalKind = keyof typeof TERMINAL_KINDS;

const MAX_SESSIONS = 4;
const SCROLLBACK = 512 * 1024;

interface Client {
  send(data: string): void;
}

interface Meta {
  id: string;
  kind: TerminalKind;
  title: string;
  pid: number;
  socket: string;
  startedAt: number;
}

interface Session extends Meta {
  conn: Socket | null;
  buffer: string;
  clients: Set<Client>;
  exitCode: number | null;
  pending: Buffer;
}

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+|localhost)$/;

/**
 * The terminal only opens on this Mac: the browser must be on localhost, and the request must
 * really come from this machine (the dev proxy passes the client's address on).
 */
export function isLocalRequest(req: IncomingMessage): boolean {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (!LOOPBACK.test(host)) return false;
  const forwarded = req.headers['x-forwarded-for'];
  const chain = (Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? ''))
    .split(',')
    .map((s) => s.trim());
  const client = chain.filter(Boolean).at(-1) ?? req.socket.remoteAddress ?? '';
  return LOOPBACK.test(client);
}

const frame = (type: string, payload: Buffer | string) => {
  const body = typeof payload === 'string' ? Buffer.from(payload) : payload;
  const head = Buffer.alloc(5);
  head.write(type, 0, 'latin1');
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** The owner's terminals: a Builder (Claude Code or Codex) or a shell, in the Offivelle Bots source. */
export class Terminals {
  private readonly sessions = new Map<string, Session>();
  private readonly dir: string;
  private readonly registry: string;

  constructor(dir = join(paths().runtime, 'terminals')) {
    this.dir = dir;
    this.registry = join(dir, 'sessions.json');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Terminals from before a restart are still running: reconnect to them.
    let saved: Meta[] = [];
    try {
      saved = JSON.parse(readFileSync(this.registry, 'utf8')) as Meta[];
    } catch {
      saved = [];
    }
    for (const m of saved) {
      if (!alive(m.pid) || !existsSync(m.socket)) continue;
      const s: Session = {
        ...m,
        conn: null,
        buffer: '',
        clients: new Set(),
        exitCode: null,
        pending: Buffer.alloc(0),
      };
      this.sessions.set(m.id, s);
      this.connect(s);
    }
    this.save();
  }

  private save() {
    const metas: Meta[] = [...this.sessions.values()]
      .filter((s) => s.exitCode === null)
      .map(({ id, kind, title, pid, socket, startedAt }) => ({ id, kind, title, pid, socket, startedAt }));
    try {
      writeFileSync(this.registry, `${JSON.stringify(metas, null, 2)}\n`, { mode: 0o600 });
    } catch {
      // best effort
    }
  }

  private broadcast(s: Session, msg: object) {
    const text = JSON.stringify(msg);
    for (const c of s.clients) c.send(text);
  }

  private connect(s: Session, attempt = 0) {
    const conn = createConnection(s.socket);
    conn.on('connect', () => {
      s.conn = conn;
      s.buffer = ''; // the bridge replays its scrollback first
    });
    conn.on('data', (chunk: Buffer) => {
      s.pending = Buffer.concat([s.pending, chunk]);
      while (s.pending.length >= 5) {
        const type = s.pending.toString('latin1', 0, 1);
        const n = s.pending.readUInt32BE(1);
        if (s.pending.length < 5 + n) break;
        const body = s.pending.subarray(5, 5 + n);
        s.pending = s.pending.subarray(5 + n);
        if (type === 'o') {
          const text = body.toString('utf8');
          s.buffer = (s.buffer + text).slice(-SCROLLBACK);
          this.broadcast(s, { t: 'out', d: text });
        } else if (type === 'x') {
          s.exitCode = Number(body.toString()) || 0;
          this.broadcast(s, { t: 'exit', code: s.exitCode });
          this.save();
        }
      }
    });
    conn.on('error', () => {
      // The bridge may still be starting: try again briefly.
      if (s.exitCode === null && attempt < 40 && alive(s.pid))
        setTimeout(() => this.connect(s, attempt + 1), 100);
    });
    conn.on('close', () => {
      if (s.conn === conn) s.conn = null;
      if (s.exitCode === null && !alive(s.pid)) {
        s.exitCode = 0;
        this.broadcast(s, { t: 'exit', code: 0 });
        this.save();
      }
    });
  }

  list() {
    return [...this.sessions.values()].map((s) => ({
      id: s.id,
      kind: s.kind,
      title: s.title,
      running: s.exitCode === null,
      exitCode: s.exitCode,
      startedAt: s.startedAt,
    }));
  }

  async open(kind: TerminalKind, cols: number, rows: number): Promise<{ id: string }> {
    const live = [...this.sessions.values()].filter((s) => s.exitCode === null);
    if (live.length >= MAX_SESSIONS)
      throw new HttpError(429, `close a terminal first (at most ${MAX_SESSIONS})`);
    const spec = TERMINAL_KINDS[kind];
    const shell = process.env.SHELL ?? '/bin/zsh';
    const argv = kind === 'shell' ? [shell, '-l'] : [...spec.argv];
    // Agent CLIs get the clean environment (subscription login, no API keys); the shell is the
    // owner's own, minus API keys.
    const base =
      kind === 'shell'
        ? Object.fromEntries(
            Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|OPENAI_API_KEY|OFFIVELLE_)/.test(k)),
          )
        : cleanClaudeEnv(true);
    const env = {
      ...base,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      LANG: process.env.LANG ?? 'en_US.UTF-8',
    };
    const id = randomBytes(6).toString('hex');
    const socket = join(this.dir, `${id}.sock`);
    const proc = await startBridge(socket, argv, cols, rows, env).catch(() => null);
    proc?.unref();
    if (!proc?.pid) throw new HttpError(500, 'could not start the terminal');
    const s: Session = {
      id,
      kind,
      title: spec.title,
      pid: proc.pid,
      socket,
      startedAt: Date.now(),
      conn: null,
      buffer: '',
      clients: new Set(),
      exitCode: null,
      pending: Buffer.alloc(0),
    };
    this.sessions.set(id, s);
    this.save();
    this.connect(s);
    return { id };
  }

  /** A browser attaches: it gets the scrollback, then live output. Returns the input handler. */
  attach(id: string, client: Client): { onMessage: (raw: string) => void; detach: () => void } {
    const s = this.sessions.get(id);
    if (!s) throw new HttpError(404, 'no such terminal');
    client.send(JSON.stringify({ t: 'out', d: s.buffer }));
    if (s.exitCode !== null) client.send(JSON.stringify({ t: 'exit', code: s.exitCode }));
    s.clients.add(client);
    return {
      onMessage: (raw) => {
        let msg: { t?: string; d?: string; cols?: number; rows?: number };
        try {
          msg = JSON.parse(raw);
        } catch {
          return;
        }
        if (s.exitCode !== null || !s.conn) return;
        if (msg.t === 'in' && typeof msg.d === 'string') s.conn.write(frame('i', msg.d));
        if (msg.t === 'resize' && msg.cols && msg.rows) {
          s.conn.write(frame('r', `${clamp(msg.cols, 20, 400)} ${clamp(msg.rows, 5, 200)}`));
        }
      },
      detach: () => {
        s.clients.delete(client);
      },
    };
  }

  /** The owner closes a terminal: end the program and forget the session. */
  close(id: string): void {
    const s = this.sessions.get(id);
    if (!s) return;
    if (s.exitCode === null) {
      s.conn?.write(frame('k', ''));
      setTimeout(() => {
        if (alive(s.pid)) {
          try {
            process.kill(-s.pid, 'SIGTERM');
          } catch {
            // already gone
          }
        }
      }, 1500).unref?.();
    }
    s.conn?.destroy();
    this.sessions.delete(id);
    rmSync(s.socket, { force: true });
    rmSync(`${s.socket}.tty`, { force: true });
    this.save();
  }

  /** The daemon is stopping: let go of the terminals — they keep running and we reconnect later. */
  detachAll(): void {
    for (const s of this.sessions.values()) s.conn?.destroy();
  }
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(n) || lo));
}
