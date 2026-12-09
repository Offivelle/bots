/**
 * A real piece of teamwork, with the CLIs installed on this computer: the CEO gets a job that
 * needs a hire and a file, the owner's approvals are given as they come, and everything that
 * happens is printed as a timeline. For finding what only real agents do wrong.
 *
 *   pnpm exec tsx e2e/tools/real-work.ts [minutes=6]
 *
 * Uses the owner's plan (a handful of turns). The world lives in a temporary folder.
 */
import { startWorld } from '../harness.ts';

const minutes = Number(process.argv[2]) || 6;
interface Ev {
  seq: number;
  ts: number;
  kind: string;
  agentId: string;
  text?: string;
  outcome?: string;
  tool?: { name: string; summary?: string };
  data?: {
    chat?: { from: string; content: string };
    approval?: { id: string; kind: string; title: string; status: string };
  };
}
interface State {
  tasks: Record<
    string,
    { status: string; title: string; assigneeId: string; result?: string; files?: string[] }
  >;
  agents: Record<
    string,
    { id: string; name: string; kind?: string; positionId?: string; status?: string; toolTier?: string }
  >;
  approvals: Record<
    string,
    {
      id: string;
      kind: string;
      title: string;
      status: string;
      reason?: string;
      tool?: { summary?: string; why?: string };
    }
  >;
}

const world = await startWorld({ realClis: true });
const started = Date.now();
const at = () => `${String(Math.round((Date.now() - started) / 1000)).padStart(4)}s`;
try {
  await world.setUpCompany();
  await world.call('POST', '/v1/tasks', {
    assigneeId: 'ceo',
    title: 'A welcome note for new customers',
    detail:
      'Hire one writer for this (pick a fitting position) and have them write a three-line welcome note for new customers, saved as a file. When it is done, tell me in two sentences what was made and where it is.',
  });
  let seen = 0;
  const decided = new Set<string>();
  const deadline = started + minutes * 60_000;
  let quiet = 0;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2500));
    const events = await world.call<Ev[]>('GET', `/v1/events?since=${seen}`).catch(() => [] as Ev[]);
    for (const e of events) {
      seen = Math.max(seen, e.seq);
      if (['usage', 'quota', 'audit'].includes(e.kind)) continue;
      const what =
        e.kind === 'message'
          ? `${e.data?.chat?.from}: ${(e.data?.chat?.content ?? '').replace(/\s+/g, ' ').slice(0, 220)}`
          : e.tool
            ? `${e.tool.name} · ${e.tool.summary ?? ''}${e.outcome ? ` → ${e.outcome}` : ''}`
            : (e.text ?? '').replace(/\s+/g, ' ').slice(0, 200);
      console.log(`${at()} ${e.agentId.padEnd(10)} ${e.kind.padEnd(20)} ${what}`);
    }
    const { state } = await world.call<{ state: State }>('GET', '/v1/state');
    for (const a of Object.values(state.approvals)) {
      if (a.status !== 'pending' || decided.has(a.id)) continue;
      decided.add(a.id);
      console.log(
        `${at()} OWNER      approves [${a.kind}] ${a.title} — ${a.tool?.summary ?? a.reason ?? ''} (why: ${a.tool?.why ?? '-'})`,
      );
      await world
        .call('POST', `/v1/approvals/${a.id}`, { decision: 'approve' })
        .catch((err: Error) => console.log(`${at()} approval failed: ${err.message}`));
    }
    const tasks = Object.values(state.tasks);
    const open = tasks.filter((t) => !['done', 'failed', 'cancelled'].includes(t.status));
    const busy = Object.values(state.agents).some((a) => a.status && !['idle', 'offline'].includes(a.status));
    quiet = open.length === 0 && !busy && events.length === 0 ? quiet + 1 : 0;
    if (quiet >= 4) break;
  }
  const { state } = await world.call<{ state: State }>('GET', '/v1/state');
  console.log('\n=== after', at().trim(), '===');
  console.log(
    'team:',
    Object.values(state.agents)
      .filter((a) => a.kind === 'managed')
      .map((a) => `${a.name} (${a.positionId}, ${a.toolTier})`)
      .join('; '),
  );
  for (const t of Object.values(state.tasks)) {
    console.log(
      `\n[${t.status}] ${t.title} — ${state.agents[t.assigneeId]?.name}\n  files: ${(t.files ?? []).join(', ') || '-'}\n  ${(t.result ?? '').replace(/\s+/g, ' ').slice(0, 500)}`,
    );
  }
  console.log(
    '\napprovals:',
    Object.values(state.approvals)
      .map((a) => `${a.kind}:${a.status}`)
      .join(', ') || 'none',
  );
  console.log(
    '\ndaemon log (no token lines):\n',
    world
      .log()
      .split('\n')
      .filter((l) => l && !l.includes('token=') && !l.includes('listening on'))
      .slice(-12)
      .join('\n')
      .slice(0, 1500),
  );
} finally {
  await world.stop();
}
