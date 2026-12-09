import type { Activity, AgentEvent, AgentState, Approval, Task } from '@offivelle/protocol';
import { bubbleText } from '../state/reactionRules.ts';

/**
 * The Tour's director (pure, so it is tested without a browser): like a TV director it cuts to
 * where the action is — someone who just finished or started something, then whoever waits for
 * the owner, then anyone at work, anyone walking, and otherwise slow shots of the rooms and the
 * whole office. It also says what each shot shows (the caption) and how long to hold it.
 */

/** What the director sees of an agent besides the world state: their live place in the office. */
export interface LiveAgent {
  walking: boolean;
  roomId: string | null;
  /** The room they are walking to. */
  to?: string | null;
}

export type ShotReason = 'finished' | 'started' | 'waiting' | 'working' | 'walking' | 'room' | 'overview';

export interface Caption {
  /** The person on screen (absent for places). */
  agentId?: string;
  /** "Ava · browsing the web", "Sam is waiting for your OK", "Engineering". */
  text: string;
  /** A quieter second line: the job, the request, who is around. */
  detail?: string;
  tone: 'good' | 'warn' | 'work' | 'place';
}

export interface Shot {
  /** "agent:<id>", "room:<id>" or "overview". */
  key: string;
  reason: ShotReason;
  score: number;
  agentId?: string;
  roomId?: string;
  /** The start or finish this shot features, so the same moment is not shown twice. */
  event?: string;
  /** How long to hold it, in ms. */
  hold: number;
  caption: Caption;
}

export interface TourInput {
  /** Wall-clock ms (event times are wall-clock). */
  now: number;
  agents: Readonly<Record<string, AgentState>>;
  tasks: Readonly<Record<string, Task>>;
  approvals: Readonly<Record<string, Approval>>;
  /** Recent events, oldest first (the activity feed). */
  recent: readonly AgentEvent[];
  live: ReadonlyMap<string, LiveAgent>;
  rooms: readonly { id: string; name: string }[];
  /** Keys of the shots shown so far, oldest first. */
  history: readonly string[];
  /** Moments already featured (Shot.event). */
  featured: ReadonlySet<string>;
}

/** A start or a finish this recent is news. */
export const FRESH_MS = 45_000;
/** A shot holds at least this long before news may cut it short. */
export const MIN_HOLD_MS = 5_000;

const BASE: Record<ShotReason, number> = {
  finished: 100,
  started: 90,
  waiting: 75,
  working: 55,
  walking: 35,
  room: 15,
  overview: 14,
};

const HOLD: Record<ShotReason, number> = {
  finished: 10_000,
  started: 10_000,
  waiting: 9_000,
  working: 11_000,
  walking: 8_000,
  room: 9_000,
  overview: 11_000,
};

/** What someone is doing, in plain words, for the caption. */
export const DOING: Record<Activity, string> = {
  read: 'reading',
  search: 'looking things up',
  edit: 'writing',
  shell: 'running a command',
  test: 'testing their work',
  git: 'saving their work',
  web: 'browsing the web',
  mcp: 'using an app',
  delegate: 'handing out work',
  memory: 'filing a memory',
  think: 'thinking',
  wait: 'waiting for you',
  idle: 'taking a break',
};

const AGENT_REASONS = new Set<ShotReason>(['finished', 'started', 'waiting', 'working', 'walking']);
const NEWS = new Set<ShotReason>(['finished', 'started', 'waiting']);

interface Moment {
  kind: 'finished' | 'started';
  key: string;
  at: number;
  /** Task moments outrank a plain turn of chat. */
  weight: number;
  detail?: string;
}

const short = (text: string | undefined) => (text ? bubbleText(text) || undefined : undefined);

const clip = (text: string) => (text.length > 60 ? `${text.slice(0, 59)}…` : text);

/**
 * What a tool is working on, when it reads well in a caption: the file's name (not its path),
 * the website, or the web search. Commands and code searches are left out.
 */
function toolDetail(activity: Activity, summary: string | undefined): string | undefined {
  const one = summary?.trim();
  if (!one) return undefined;
  const word = !/\s/.test(one);
  if (activity === 'web') {
    if (!word) return clip(`“${one}”`);
    return clip(one.replace(/^https?:\/\//, '').split('/')[0] ?? one);
  }
  if ((activity === 'read' || activity === 'edit') && word)
    return clip(one.split('/').filter(Boolean).at(-1) ?? one);
  return undefined;
}

function runningTask(input: TourInput, agentId: string): Task | undefined {
  let best: Task | undefined;
  for (const t of Object.values(input.tasks)) {
    if (t.assigneeId !== agentId || t.status !== 'running') continue;
    if (!best || t.updatedAt > best.updatedAt) best = t;
  }
  return best;
}

/** Each agent's best fresh moment (a start or a finish) not featured yet. */
function moments(input: TourInput): Map<string, Moment> {
  const out = new Map<string, Moment>();
  const keep = (agentId: string, m: Moment) => {
    if (input.featured.has(m.key)) return;
    const had = out.get(agentId);
    if (!had || m.weight > had.weight || (m.weight === had.weight && m.at > had.at)) out.set(agentId, m);
  };
  for (let i = input.recent.length - 1; i >= 0; i--) {
    const ev = input.recent[i];
    if (!ev) continue;
    if (input.now - ev.ts > FRESH_MS) break;
    if (ev.kind === 'task.state') {
      const task = ev.data?.task as Task | undefined;
      if (!task) continue;
      if (task.status === 'done' || task.status === 'running') {
        const kind = task.status === 'done' ? 'finished' : 'started';
        keep(task.assigneeId, { kind, key: `${kind}:${task.id}`, at: ev.ts, weight: 2, detail: task.title });
      }
    } else if (ev.kind === 'turn.ended' && ev.outcome !== 'error' && ev.outcome !== 'interrupted') {
      const detail = short(input.agents[ev.agentId]?.lastText);
      keep(ev.agentId, {
        kind: 'finished',
        key: `finished:${ev.agentId}:${ev.seq}`,
        at: ev.ts,
        weight: 1,
        detail,
      });
    } else if (ev.kind === 'turn.started') {
      const detail = runningTask(input, ev.agentId)?.title ?? short(ev.text);
      keep(ev.agentId, {
        kind: 'started',
        key: `started:${ev.agentId}:${ev.seq}`,
        at: ev.ts,
        weight: 1,
        detail,
      });
    }
  }
  return out;
}

function waitingFor(input: TourInput): Map<string, Approval> {
  const out = new Map<string, Approval>();
  for (const a of Object.values(input.approvals)) {
    if (a.status !== 'pending') continue;
    const had = out.get(a.requestedBy);
    if (!had || a.createdAt < had.createdAt) out.set(a.requestedBy, a);
  }
  return out;
}

function list(names: string[]): string {
  if (names.length <= 2) return names.join(' and ');
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

/** What one agent shot is about, or null when nothing is going on with them. */
function agentShot(
  input: TourInput,
  a: AgentState,
  news: Moment | undefined,
  approval?: Approval,
): Shot | null {
  const live = input.live.get(a.id);
  if (!live) return null;
  const base = { key: `agent:${a.id}`, agentId: a.id };
  const busy = a.status === 'working' || a.status === 'thinking';
  if (news && (news.kind === 'finished' || busy)) {
    const age = Math.max(0, input.now - news.at);
    const reason = news.kind;
    const text = reason === 'finished' ? `${a.name} just finished` : `${a.name} started something new`;
    return {
      ...base,
      reason,
      event: news.key,
      score: BASE[reason] + news.weight * 3 + 8 * (1 - Math.min(1, age / FRESH_MS)),
      hold: HOLD[reason],
      caption: {
        agentId: a.id,
        text,
        ...(news.detail ? { detail: news.detail } : {}),
        tone: reason === 'finished' ? 'good' : 'work',
      },
    };
  }
  if (a.pendingPermission || approval || a.status === 'waiting') {
    const ok = !!(a.pendingPermission || approval);
    const tool = a.pendingPermission?.tool;
    const detail =
      approval?.title ??
      (tool ? `Wants to: ${clip(tool.summary?.trim() || tool.name)}` : undefined) ??
      short(a.lastText);
    return {
      ...base,
      reason: 'waiting',
      score: BASE.waiting,
      hold: HOLD.waiting,
      caption: {
        agentId: a.id,
        text: ok ? `${a.name} is waiting for your OK` : `${a.name} is waiting for you`,
        ...(detail ? { detail } : {}),
        tone: 'warn',
      },
    };
  }
  if (busy) {
    const doing = a.status === 'thinking' ? DOING.think : DOING[a.activity];
    // Their job, else what the tool is on, else who they are.
    const detail = runningTask(input, a.id)?.title ?? toolDetail(a.activity, a.tool?.summary) ?? a.role;
    const lively = input.now - a.lastEventAt < 10_000 ? 4 : 0;
    return {
      ...base,
      reason: 'working',
      score: BASE.working + lively,
      hold: HOLD.working,
      caption: { agentId: a.id, text: `${a.name} · ${doing}`, ...(detail ? { detail } : {}), tone: 'work' },
    };
  }
  if (live.walking && a.status !== 'offline') {
    const to = input.rooms.find((r) => r.id === live.to)?.name;
    return {
      ...base,
      reason: 'walking',
      score: BASE.walking,
      hold: HOLD.walking,
      caption: {
        agentId: a.id,
        text: to ? `${a.name} · on the way to ${to}` : `${a.name} · on the move`,
        detail: a.role,
        tone: 'work',
      },
    };
  }
  return null;
}

function placeShots(input: TourInput): Shot[] {
  const here = new Map<string, string[]>();
  let working = 0;
  let waiting = 0;
  for (const a of Object.values(input.agents)) {
    const roomId = input.live.get(a.id)?.roomId;
    if (roomId) here.set(roomId, [...(here.get(roomId) ?? []), a.name]);
    if (a.status === 'working' || a.status === 'thinking') working++;
    if (a.status === 'waiting' || a.pendingPermission) waiting++;
  }
  const rooms = input.rooms.map((room): Shot => {
    const names = here.get(room.id) ?? [];
    return {
      key: `room:${room.id}`,
      reason: 'room',
      roomId: room.id,
      score: names.length ? BASE.room + Math.min(4, names.length) * 2 : BASE.room - 7,
      hold: HOLD.room,
      caption: {
        text: room.name,
        detail: names.length ? `${list(names)} ${names.length === 1 ? 'is' : 'are'} here` : 'Quiet right now',
        tone: 'place',
      },
    };
  });
  const parts = [working ? `${working} at work` : '', waiting ? `${waiting} waiting for you` : ''].filter(
    Boolean,
  );
  const overview: Shot = {
    key: 'overview',
    reason: 'overview',
    score: BASE.overview + Math.min(4, working),
    hold: HOLD.overview,
    caption: {
      text: 'The whole office',
      detail: parts.length ? parts.join(' · ') : 'All quiet',
      tone: 'place',
    },
  };
  return [...rooms, overview];
}

/** How many of the last shots in a row showed this key. */
function streak(history: readonly string[], key: string): number {
  let n = 0;
  for (let i = history.length - 1; i >= 0 && history[i] === key; i--) n++;
  return n;
}

/** Shown recently (but not just now): a little less interesting, so the Tour moves around. */
function seenPenalty(history: readonly string[], key: string): number {
  const idx = history.lastIndexOf(key);
  if (idx < 0) return 0;
  const ago = history.length - 1 - idx;
  return ago <= 1 ? 22 : ago <= 3 ? 12 : ago <= 6 ? 5 : 0;
}

/** Every shot worth taking now, best first. */
export function scoreShots(input: TourInput): Shot[] {
  const news = moments(input);
  const asks = waitingFor(input);
  const people: Shot[] = [];
  for (const a of Object.values(input.agents)) {
    const shot = agentShot(input, a, news.get(a.id), asks.get(a.id));
    if (shot) people.push(shot);
  }
  const all = [...people, ...placeShots(input)];
  // Someone else has something going on: never the same person twice in a row.
  const othersBusy = (key: string) => people.some((p) => p.key !== key);
  const out: Shot[] = [];
  for (const shot of all) {
    const run = streak(input.history, shot.key);
    if (run > 0) {
      if (!AGENT_REASONS.has(shot.reason) || othersBusy(shot.key)) continue;
      // Nothing else is going on: stay with them, but now and then step back for a wide shot.
      out.push({ ...shot, score: shot.score - 30 * run });
      continue;
    }
    const penalty = seenPenalty(input.history, shot.key) * (NEWS.has(shot.reason) ? 0.3 : 1);
    out.push({ ...shot, score: shot.score - penalty });
  }
  // A small rhythm in the hold times (8–14 s), so cuts don't feel like a metronome.
  const swing = (input.history.length % 3) * 1000;
  return out
    .map((s) => ({ ...s, hold: s.hold + swing }))
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
}

/** The next shot. There is always one: the whole office at least. */
export function pickShot(input: TourInput): Shot {
  const best = scoreShots(input)[0];
  if (best) return best;
  return placeShots({ ...input, rooms: [] })[0] as Shot;
}

/** News elsewhere cuts a shot short once it has been on screen for a moment. */
export function shouldCut(current: Shot, elapsedMs: number, best: Shot | undefined): boolean {
  if (!best || best.key === current.key || elapsedMs < MIN_HOLD_MS) return false;
  return NEWS.has(best.reason) && best.score >= current.score + 30;
}

/**
 * The current subject again, when what they're doing changed (they finished, now wait for the
 * owner, moved on to something else): the caption follows without cutting away.
 */
export function refreshShot(current: Shot, input: TourInput): Shot | null {
  if (!current.agentId) return null;
  const a = input.agents[current.agentId];
  if (!a) return null;
  const fresh = agentShot(input, a, moments(input).get(a.id), waitingFor(input).get(a.id));
  if (!fresh) return null;
  // A new file every few seconds isn't news; a new activity, a finish or a request is.
  const same = fresh.caption.text === current.caption.text && fresh.event === current.event;
  return same ? null : fresh;
}

/* ── Framing and camera motion ─────────────────────────────────────── */

/** Where the camera sits around what it looks at (camera-controls' spherical angles, radians). */
export interface Framing {
  /** Azimuth: 0 looks from the south (+z). */
  theta: number;
  /** Polar angle from straight above. */
  phi: number;
  radius: number;
  /** Slow orbit while the shot holds, radians per second. */
  drift: number;
  /** Share of the distance closed by a slow push-in over the shot. */
  push: number;
}

const DEG = Math.PI / 180;

/**
 * A person, in 3/4 from the front (their face, not their back), from high enough that the walls
 * stay cut away. Shots alternate sides and orbit directions.
 */
export function agentFraming(headingDeg: number, turn: number): Framing {
  const side = turn % 2 === 0 ? 1 : -1;
  return { theta: headingDeg * DEG + side * 0.65, phi: 0.95, radius: 9.5, drift: -side * 0.018, push: 0.14 };
}

/** A place from a given camera position: spherical angles around its target. */
export function placeFraming(
  pos: readonly [number, number, number],
  target: readonly [number, number, number],
  turn: number,
): Framing {
  const dx = pos[0] - target[0];
  const dy = pos[1] - target[1];
  const dz = pos[2] - target[2];
  const radius = Math.hypot(dx, dy, dz);
  const side = turn % 2 === 0 ? 1 : -1;
  return {
    theta: Math.atan2(dx, dz),
    phi: Math.acos(Math.min(1, Math.max(-1, dy / radius))),
    radius,
    drift: side * 0.012,
    push: 0.08,
  };
}

/** `to`, moved by whole turns to within half a turn of `from` (the short way round). */
export function nearestAngle(from: number, to: number): number {
  const turn = Math.PI * 2;
  return to + Math.round((from - to) / turn) * turn;
}

/** 0…1 → 0…1, gentle at both ends. */
export const easeInOut = (t: number) => t * t * (3 - 2 * t);

/**
 * A value that glides toward a goal like a critically damped spring (Unity's SmoothDamp): it
 * starts and stops gently, never overshoots, and moves the same at any frame rate.
 */
export class Spring {
  value = 0;
  velocity = 0;

  constructor(
    public smoothTime: number,
    public maxSpeed = Number.POSITIVE_INFINITY,
  ) {}

  /** Jump straight to a value (a cut). */
  set(value: number): void {
    this.value = value;
    this.velocity = 0;
  }

  step(goal: number, dt: number): number {
    if (dt <= 0) return this.value;
    const omega = 2 / Math.max(1e-4, this.smoothTime);
    const x = omega * dt;
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const limit = this.maxSpeed * this.smoothTime;
    const change = Math.max(-limit, Math.min(limit, this.value - goal));
    const temp = (this.velocity + omega * change) * dt;
    this.velocity = (this.velocity - omega * temp) * decay;
    let next = this.value - change + (change + temp) * decay;
    // Never overshoot the goal.
    if (goal - this.value > 0 === next > goal) {
      next = goal;
      this.velocity = 0;
    }
    this.value = next;
    return next;
  }
}
