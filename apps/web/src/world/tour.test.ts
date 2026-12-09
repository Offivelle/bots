import type { AgentEvent, AgentState, Approval, Task } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import {
  agentFraming,
  FRESH_MS,
  type LiveAgent,
  MIN_HOLD_MS,
  nearestAngle,
  pickShot,
  placeFraming,
  refreshShot,
  Spring,
  scoreShots,
  shouldCut,
  type TourInput,
} from './tour.ts';

const NOW = 1_800_000_000_000;

const agent = (id: string, name: string, extra: Partial<AgentState> = {}): AgentState =>
  ({
    id,
    name,
    role: 'Teammate',
    kind: 'managed',
    provider: 'claude',
    departmentId: 'eng',
    homeRoomId: 'engineering',
    deskSlotId: `desk-${id}`,
    status: 'idle',
    activity: 'idle',
    lastEventAt: NOW - 120_000,
    subagents: 0,
    stats: { tools: 0, errors: 0, linesAdded: 0, linesRemoved: 0, costUsd: 0 },
    ...extra,
  }) as AgentState;

let seq = 0;
const ev = (e: Partial<AgentEvent> & Pick<AgentEvent, 'kind' | 'agentId'>): AgentEvent => ({
  v: 1,
  id: `e${++seq}`,
  seq,
  ts: NOW - 5_000,
  source: 'daemon',
  ...e,
});

const task = (id: string, assigneeId: string, title: string, status: Task['status']): Task => ({
  id,
  title,
  assigneeId,
  createdBy: 'owner',
  status,
  createdAt: NOW - 60_000,
  updatedAt: NOW - 5_000,
});

const approval = (id: string, requestedBy: string, title: string): Approval => ({
  id,
  kind: 'tool',
  requestedBy,
  title,
  status: 'pending',
  createdAt: NOW - 20_000,
});

const ROOMS = [
  { id: 'engineering', name: 'Engineering' },
  { id: 'lab', name: 'Lab & Servers' },
  { id: 'lobby', name: 'Lobby & Front Desk' },
];

function input(
  agents: AgentState[],
  more: Partial<Omit<TourInput, 'live'>> & { live?: Record<string, Partial<LiveAgent>> } = {},
): TourInput {
  const live = new Map<string, LiveAgent>();
  for (const a of agents) {
    live.set(a.id, { walking: false, roomId: a.homeRoomId, to: null, ...more.live?.[a.id] });
  }
  return {
    now: NOW,
    agents: Object.fromEntries(agents.map((a) => [a.id, a])),
    tasks: {},
    approvals: {},
    recent: [],
    rooms: ROOMS,
    history: [],
    featured: new Set(),
    ...more,
    live,
  };
}

describe('the Tour picks where the action is', () => {
  it('prefers a fresh finish, then a fresh start, then someone waiting, working, walking, then places', () => {
    const ava = agent('ava', 'Ava', { status: 'idle' });
    const ben = agent('ben', 'Ben', { status: 'working', activity: 'edit' });
    const sam = agent('sam', 'Sam', { status: 'waiting', activity: 'wait' });
    const kai = agent('kai', 'Kai', { status: 'working', activity: 'web', lastEventAt: NOW - 1000 });
    const zoe = agent('zoe', 'Zoe', { status: 'idle' });
    const shots = scoreShots(
      input([ava, ben, sam, kai, zoe], {
        tasks: {
          t1: task('t1', 'ava', 'Competitor research', 'done'),
          t2: task('t2', 'ben', 'Launch post', 'running'),
        },
        approvals: { a1: approval('a1', 'sam', 'Send the newsletter') },
        recent: [
          ev({
            kind: 'task.state',
            agentId: 'ben',
            data: { task: task('t2', 'ben', 'Launch post', 'running') },
          }),
          ev({
            kind: 'task.state',
            agentId: 'ava',
            data: { task: task('t1', 'ava', 'Competitor research', 'done') },
          }),
        ],
        live: { zoe: { walking: true, to: 'lab' } },
      }),
    );
    expect(shots.map((s) => `${s.reason}:${s.agentId ?? s.roomId ?? ''}`).slice(0, 5)).toEqual([
      'finished:ava',
      'started:ben',
      'waiting:sam',
      'working:kai',
      'walking:zoe',
    ]);
    expect(shots.slice(5).every((s) => s.reason === 'room' || s.reason === 'overview')).toBe(true);
  });

  it('never shows the same person twice in a row while someone else has something going on', () => {
    const ava = agent('ava', 'Ava', { status: 'working', activity: 'edit', lastEventAt: NOW });
    const ben = agent('ben', 'Ben', { status: 'working', activity: 'read' });
    const shot = pickShot(input([ava, ben], { history: ['agent:ava'] }));
    expect(shot.agentId).toBe('ben');
  });

  it('stays with the only busy person, then steps back for a wide shot', () => {
    const ava = agent('ava', 'Ava', { status: 'working', activity: 'edit' });
    const quiet = agent('ben', 'Ben');
    expect(pickShot(input([ava, quiet], { history: ['agent:ava'] })).agentId).toBe('ava');
    const third = pickShot(input([ava, quiet], { history: ['agent:ava', 'agent:ava'] }));
    expect(third.agentId).toBeUndefined();
  });

  it('never repeats a place right away, and moves around the rooms', () => {
    const people = [agent('ava', 'Ava'), agent('ben', 'Ben', { homeRoomId: 'lab' })];
    const history: string[] = [];
    for (let i = 0; i < 6; i++) {
      const shot = pickShot(input(people, { history }));
      expect(shot.key).not.toBe(history.at(-1));
      history.push(shot.key);
    }
    expect(new Set(history).size).toBeGreaterThanOrEqual(3);
  });

  it('features a moment once', () => {
    const ava = agent('ava', 'Ava');
    const done = ev({
      kind: 'task.state',
      agentId: 'ava',
      data: { task: task('t1', 'ava', 'Competitor research', 'done') },
    });
    const first = pickShot(input([ava], { recent: [done] }));
    expect(first.reason).toBe('finished');
    expect(first.event).toBe('finished:t1');
    const later = scoreShots(input([ava], { recent: [done], featured: new Set(['finished:t1']) }));
    expect(later.some((s) => s.reason === 'finished')).toBe(false);
  });

  it('lets old news go', () => {
    const ava = agent('ava', 'Ava');
    const old = ev({
      kind: 'task.state',
      agentId: 'ava',
      ts: NOW - FRESH_MS - 1000,
      data: { task: task('t1', 'ava', 'Competitor research', 'done') },
    });
    expect(scoreShots(input([ava], { recent: [old] })).some((s) => s.agentId === 'ava')).toBe(false);
  });

  it('holds each shot for about 8 to 14 seconds', () => {
    const ava = agent('ava', 'Ava', { status: 'working', activity: 'edit' });
    for (let n = 0; n < 6; n++) {
      for (const shot of scoreShots(input([ava], { history: Array(n).fill('overview') }))) {
        expect(shot.hold).toBeGreaterThanOrEqual(8000);
        expect(shot.hold).toBeLessThanOrEqual(14_000);
      }
    }
  });
});

describe('captions', () => {
  it('names the person and says what they are doing, in plain words', () => {
    const ava = agent('ava', 'Ava', { status: 'working', activity: 'web' });
    const shot = pickShot(
      input([ava], { tasks: { t1: task('t1', 'ava', 'Research competitors', 'running') } }),
    );
    expect(shot.caption).toEqual({
      agentId: 'ava',
      text: 'Ava · browsing the web',
      detail: 'Research competitors',
      tone: 'work',
    });
  });

  it('says who is waiting for the owner, and for what', () => {
    const sam = agent('sam', 'Sam', { status: 'waiting', activity: 'wait' });
    const withApproval = pickShot(
      input([sam], { approvals: { a1: approval('a1', 'sam', 'Hire a designer') } }),
    );
    expect(withApproval.caption.text).toBe('Sam is waiting for your OK');
    expect(withApproval.caption.detail).toBe('Hire a designer');
    expect(withApproval.caption.tone).toBe('warn');
    const permission = pickShot(
      input([
        agent('sam', 'Sam', {
          status: 'working',
          pendingPermission: { since: NOW, tool: { name: 'Bash', summary: 'git push' } },
        }),
      ]),
    );
    expect(permission.caption).toMatchObject({
      text: 'Sam is waiting for your OK',
      detail: 'Wants to: git push',
    });
  });

  it('celebrates a finish with the job’s name, or what they said', () => {
    const ava = agent('ava', 'Ava', { lastText: '**Done!** The plan is in the vault. More below.' });
    const turn = pickShot(
      input([ava], { recent: [ev({ kind: 'turn.ended', agentId: 'ava', outcome: 'ok' })] }),
    );
    expect(turn.caption).toMatchObject({ text: 'Ava just finished', detail: 'Done!', tone: 'good' });
  });

  it('shortens a file path to the file’s name', () => {
    const ben = agent('ben', 'Ben', {
      status: 'working',
      activity: 'edit',
      tool: { name: 'Edit', summary: 'apps/web/src/hud/CameraHud.tsx' },
    });
    expect(pickShot(input([ben])).caption.detail).toBe('CameraHud.tsx');
  });

  it('leaves commands out, and shows the website or the search', () => {
    const run = agent('ben', 'Ben', {
      status: 'working',
      activity: 'shell',
      tool: { name: 'Bash', summary: "python3 - <<'EOF' p='x.ts'" },
    });
    // No command: who they are instead.
    expect(pickShot(input([run])).caption).toEqual({
      agentId: 'ben',
      text: 'Ben · running a command',
      detail: 'Teammate',
      tone: 'work',
    });
    const site = agent('ava', 'Ava', {
      status: 'working',
      activity: 'web',
      tool: { name: 'WebFetch', summary: 'https://example.com/pricing' },
    });
    expect(pickShot(input([site])).caption.detail).toBe('example.com');
    const search = agent('ava', 'Ava', {
      status: 'working',
      activity: 'web',
      tool: { name: 'WebSearch', summary: 'best CRM for small teams' },
    });
    expect(pickShot(input([search])).caption.detail).toBe('“best CRM for small teams”');
  });

  it('describes places by who is there', () => {
    const shots = scoreShots(
      input([agent('ava', 'Ava'), agent('ben', 'Ben'), agent('kai', 'Kai'), agent('zoe', 'Zoe')]),
    );
    const eng = shots.find((s) => s.roomId === 'engineering');
    expect(eng?.caption).toEqual({
      text: 'Engineering',
      detail: 'Ava, Ben and 2 others are here',
      tone: 'place',
    });
    expect(shots.find((s) => s.roomId === 'lab')?.caption.detail).toBe('Quiet right now');
    expect(shots.find((s) => s.key === 'overview')?.caption).toMatchObject({
      text: 'The whole office',
      detail: 'All quiet',
    });
  });

  it('follows news about the person on screen without cutting away', () => {
    const working = agent('ava', 'Ava', { status: 'working', activity: 'edit' });
    const shot = pickShot(input([working]));
    expect(refreshShot(shot, input([working]))).toBeNull();
    const asking = agent('ava', 'Ava', { status: 'waiting', activity: 'wait' });
    const fresh = refreshShot(
      shot,
      input([asking], { approvals: { a1: approval('a1', 'ava', 'Buy a domain') } }),
    );
    expect(fresh?.caption.text).toBe('Ava is waiting for your OK');
    expect(fresh?.key).toBe(shot.key);
  });
});

describe('cutting away', () => {
  it('cuts to news elsewhere only after the shot has been on screen a moment', () => {
    const quiet = scoreShots(input([agent('ava', 'Ava')])).find((s) => s.reason === 'room');
    const news = pickShot(
      input([agent('ben', 'Ben')], {
        recent: [
          ev({ kind: 'task.state', agentId: 'ben', data: { task: task('t9', 'ben', 'Logo', 'done') } }),
        ],
      }),
    );
    if (!quiet) throw new Error('expected a room shot');
    expect(shouldCut(quiet, MIN_HOLD_MS - 1, news)).toBe(false);
    expect(shouldCut(quiet, MIN_HOLD_MS + 1, news)).toBe(true);
    // Someone at work isn't news enough to cut a shot short.
    const work = pickShot(input([agent('kai', 'Kai', { status: 'working', activity: 'edit' })]));
    expect(shouldCut(quiet, MIN_HOLD_MS + 1, work)).toBe(false);
  });
});

describe('camera motion', () => {
  it('glides the same at any frame rate, without overshooting', () => {
    const fast = new Spring(1);
    const slow = new Spring(1);
    for (let i = 0; i < 120; i++) fast.step(10, 1 / 120);
    for (let i = 0; i < 30; i++) slow.step(10, 1 / 30);
    expect(Math.abs(fast.value - slow.value)).toBeLessThan(0.15);
    expect(fast.value).toBeLessThanOrEqual(10);
    for (let i = 0; i < 600; i++) fast.step(10, 1 / 60);
    expect(fast.value).toBeCloseTo(10, 3);
  });

  it('starts gently (no jump on the first frame)', () => {
    const s = new Spring(1);
    s.step(10, 1 / 60);
    expect(s.value).toBeLessThan(0.05);
  });

  it('turns the short way round', () => {
    expect(nearestAngle(0.1, Math.PI * 2 - 0.1)).toBeCloseTo(-0.1);
    expect(nearestAngle(Math.PI * 4, 0.2)).toBeCloseTo(Math.PI * 4 + 0.2);
  });

  it('frames people from the front, three-quarters, alternating sides', () => {
    const a = agentFraming(90, 0);
    const b = agentFraming(90, 1);
    expect(a.theta).toBeCloseTo(Math.PI / 2 + 0.65);
    expect(b.theta).toBeCloseTo(Math.PI / 2 - 0.65);
    expect(Math.sign(a.drift)).toBe(-Math.sign(b.drift));
    // High enough that the walls stay cut away (camera above 4 m).
    expect(a.radius * Math.cos(a.phi) + 0.9).toBeGreaterThan(4);
  });

  it('turns a camera position into angles around its target', () => {
    const f = placeFraming([0, 10, 10], [0, 0, 0], 0);
    expect(f.theta).toBeCloseTo(0);
    expect(f.phi).toBeCloseTo(Math.PI / 4);
    expect(f.radius).toBeCloseTo(Math.hypot(10, 10));
  });
});
