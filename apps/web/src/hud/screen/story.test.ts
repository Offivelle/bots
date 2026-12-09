import type { AgentEvent } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import {
  explanation,
  fileName,
  filesMade,
  fileToShow,
  planNow,
  storySteps,
  stuck,
  toolPhrase,
} from './story.ts';

let seq = 0;
const ev = (e: Partial<AgentEvent> & Pick<AgentEvent, 'kind'>): AgentEvent => {
  seq += 1;
  return { v: 1, id: `e${seq}`, seq, ts: seq * 1000, source: 'daemon', agentId: 'sam', ...e };
};
const tool = (name: string, summary: string, useId: string, outcome?: 'ok' | 'error') => [
  ev({ kind: 'tool.started', tool: { name, summary, useId } }),
  ...(outcome ? [ev({ kind: 'tool.finished', tool: { name, summary, useId }, outcome })] : []),
];

describe('what a tool call is, in plain words', () => {
  it('names files by their own name and says what is done with them', () => {
    expect(toolPhrase('Write', 'site/pages/contact.html')).toBe('Writing contact.html');
    expect(toolPhrase('Edit', 'src/App.tsx')).toBe('Changing App.tsx');
    expect(toolPhrase('Read', 'notes/plan.md')).toBe('Reading plan.md');
    expect(fileName('C:\\Users\\dana\\site\\index.html')).toBe('index.html');
  });

  it('says what a command is for, never the command', () => {
    const cases: Array<[string, string]> = [
      ['pnpm test', 'Running the tests, to check the work'],
      ['npm install express', 'Installing what the project needs'],
      ['git commit -m "Autumn Blend"', 'Saving a version of the work'],
      ['git push origin main', 'Sending the work to the shared copy'],
      ['npm run dev', 'Starting a preview of the result'],
      ['pnpm build', 'Building the result'],
      ['ls -la', 'Looking at which files are there'],
      ['python3 scrape.py --all', 'Running a command on the computer'],
    ];
    for (const [command, want] of cases) {
      expect(toolPhrase('Bash', command), command).toBe(want);
      expect(toolPhrase('Bash', command)).not.toContain(command.split(' ')[0] ?? '');
    }
  });

  it('knows the web, the company’s own tools and connected apps', () => {
    expect(toolPhrase('WebSearch', 'coffee subscription market size')).toBe(
      'Searching the web for “coffee subscription market size”',
    );
    expect(toolPhrase('WebFetch', 'example.com')).toBe('Reading a page on example.com');
    expect(toolPhrase('mcp__offivelle__hire', 'myworld · hire')).toBe('Asking you to approve a new hire');
    expect(toolPhrase('mcp__offivelle__complete_task')).toBe('Handing in the finished work');
    expect(toolPhrase('mcp__offivelle__gmail__search', 'gmail · search')).toBe('Using gmail');
    expect(toolPhrase('SomethingNew')).toBe('Using a tool');
  });
});

describe('the story of a job', () => {
  it('starts at what was asked and tells each step once it is known how it went', () => {
    const events = [
      ev({ kind: 'message', data: { chat: { from: 'owner', content: 'An older question' } } }),
      ...tool('Read', 'old.md', 'u0', 'ok'),
      ev({
        kind: 'message',
        data: { chat: { from: 'owner', content: '**Build a contact page**\nwith a form' } },
      }),
      ev({ kind: 'turn.started' }),
      ...tool('Read', 'brief.md', 'u1', 'ok'),
      ...tool('Write', 'site/contact.html', 'u2', 'ok'),
      ...tool('Bash', 'pnpm test', 'u3', 'error'),
      ...tool('Edit', 'site/contact.html', 'u4'),
    ];
    const steps = storySteps(events);
    expect(steps.map((s) => [s.state, s.text])).toEqual([
      ['done', 'You asked: Build a contact page'],
      ['done', 'Reading brief.md'],
      ['done', 'Writing contact.html'],
      ['failed', 'Running the tests, to check the work'],
      ['now', 'Changing contact.html'],
    ]);
    // The technical line is kept for "Show the real thing".
    expect(steps[3]?.real).toBe('Bash · pnpm test');
  });

  it('shows the same step repeated as one, counted', () => {
    const steps = storySteps([
      ev({ kind: 'message', data: { chat: { from: 'owner', content: 'Tidy up' } } }),
      ...tool('Bash', 'ls', 'a', 'ok'),
      ...tool('Bash', 'ls src', 'b', 'ok'),
      ...tool('Bash', 'ls docs', 'c', 'ok'),
    ]);
    expect(steps.map((s) => [s.text, s.times])).toEqual([
      ['You asked: Tidy up', 1],
      ['Looking at which files are there', 3],
    ]);
  });

  it('marks what is waiting for the owner, and what came of it', () => {
    const approval = { id: 'ask-1', title: 'Hire Wren as Content Writer', status: 'pending' };
    const waiting = storySteps([
      ev({ kind: 'message', data: { chat: { from: 'owner', content: 'A welcome note' } } }),
      ev({ kind: 'approval.created', data: { approval } }),
    ]);
    expect(waiting.at(-1)).toMatchObject({
      state: 'waiting',
      text: 'Waiting for your OK: Hire Wren as Content Writer',
    });
    const after = storySteps([
      ev({ kind: 'message', data: { chat: { from: 'owner', content: 'A welcome note' } } }),
      ev({ kind: 'approval.created', data: { approval } }),
      ev({ kind: 'approval.resolved', data: { approval: { ...approval, status: 'approved' } } }),
      ev({ kind: 'task.state', text: 'x', data: { task: { status: 'done', title: 'A welcome note' } } }),
    ]);
    expect(after.map((s) => s.state)).toEqual(['done', 'done', 'done']);
    expect(after.at(-1)?.text).toBe('Finished: A welcome note');
  });

  it('closes what was running when the turn was stopped', () => {
    const steps = storySteps([
      ev({ kind: 'message', data: { chat: { from: 'owner', content: 'Go' } } }),
      ...tool('Bash', 'pnpm build', 'x'),
      ev({ kind: 'turn.ended', outcome: 'interrupted' }),
    ]);
    expect(steps.map((s) => [s.state, s.text])).toEqual([
      ['done', 'You asked: Go'],
      ['failed', 'Building the result'],
      ['failed', 'Stopped before finishing'],
    ]);
  });

  it('lists the files it made, newest last, and only ones in its own folder', () => {
    const events = [
      ...tool('Write', 'site/index.html', 'a', 'ok'),
      ...tool('Write', 'site/style.css', 'b', 'ok'),
      ...tool('Edit', 'site/index.html', 'c', 'ok'),
      ...tool('Write', '/etc/hosts', 'd', 'ok'),
      ...tool('Write', '../other/file.md', 'e', 'ok'),
      ...tool('Write', 'broken.md', 'f', 'error'),
      ...tool('Read', 'notes.md', 'g', 'ok'),
    ];
    expect(filesMade(events)).toEqual(['site/style.css', 'site/index.html']);
    // The page is what is shown, also when its styles were touched last.
    expect(fileToShow(['site/index.html', 'site/style.css'])).toBe('site/index.html');
    expect(fileToShow(['notes.md', 'plan.md'])).toBe('plan.md');
    expect(fileToShow([])).toBeNull();
  });
});

describe('the agent’s plan', () => {
  const plan = (...states: Array<'todo' | 'doing' | 'done'>) =>
    ev({ kind: 'plan', data: { plan: states.map((state, n) => ({ text: `Step ${n + 1}`, state })) } });
  const asked = (content: string) => ev({ kind: 'message', data: { chat: { from: 'owner', content } } });

  it('is the newest list of the current job, and each step can be asked about', () => {
    const events = [
      asked('An older job'),
      plan('done', 'done'),
      ev({ kind: 'turn.ended', outcome: 'ok' }),
      asked('Build a page'),
      plan('doing', 'todo', 'todo'),
      ...tool('Write', 'site/index.html', 'w1', 'ok'),
      plan('done', 'doing', 'todo'),
    ];
    expect(planNow(events).map((p) => p.state)).toEqual(['done', 'doing', 'todo']);
    expect(planNow(events)[1]?.text).toBe('Step 2');
    // The plan is not a step of the story; the steps know their tool call.
    const steps = storySteps(events);
    expect(steps.map((s) => s.text)).toEqual(['You asked: Build a page', 'Writing index.html']);
    expect(steps[1]?.useId).toBe('w1');
  });

  it('has nothing "in progress" once the turn is over, and is empty when none was made', () => {
    const events = [asked('Build a page'), plan('done', 'doing'), ev({ kind: 'turn.ended', outcome: 'ok' })];
    expect(planNow(events).map((p) => p.state)).toEqual(['done', 'todo']);
    // A new job without a plan shows none (not the last job's).
    expect(planNow([...events, asked('Thanks, one more thing')])).toEqual([]);
    expect(planNow([])).toEqual([]);
    // Lines that aren't plan lines are left out.
    expect(
      planNow([asked('x'), ev({ kind: 'plan', data: { plan: [{ text: '', state: 'todo' }, null] } })]),
    ).toEqual([]);
  });
});

describe('a job’s receipt', () => {
  const receipt = (r: Partial<import('@offivelle/protocol').Receipt> & { runId: string }) =>
    ev({ kind: 'receipt', data: { receipt: { created: [], changed: [], removed: [], total: 0, ...r } } });

  it('is a step that names what changed, and knows when it was undone', () => {
    const events = [
      ev({ kind: 'message', data: { chat: { from: 'owner', content: 'Build a page' } } }),
      ...tool('Write', 'site/index.html', 'w1', 'ok'),
      ...tool('Write', 'site/style.css', 'w2', 'ok'),
      ev({ kind: 'turn.ended', outcome: 'ok' }),
      receipt({
        runId: 'run1',
        created: ['site/index.html', 'site/style.css'],
        changed: ['notes.md'],
        total: 3,
      }),
    ];
    const steps = storySteps(events);
    expect(steps.at(-1)).toMatchObject({
      text: 'Files changed: 2 new, 1 changed',
      receipt: { runId: 'run1' },
    });
    expect(steps.at(-1)?.undone).toBeUndefined();
    expect(filesMade(events)).toEqual(['site/index.html', 'site/style.css']);

    // The owner undoes the job: the receipt is marked, the files are no longer shown…
    const undone = [
      ...events,
      receipt({
        runId: 'undo1',
        undid: 'run1',
        removed: ['site/index.html', 'site/style.css'],
        changed: ['notes.md'],
        total: 3,
      }),
    ];
    const after = storySteps(undone);
    expect(after.at(-2)).toMatchObject({ undone: true });
    expect(after.at(-1)).toMatchObject({
      text: 'You undid that: 1 changed, 2 removed',
      receipt: { undid: 'run1' },
    });
    expect(filesMade(undone)).toEqual(['notes.md']);
    // …and bringing the changes back returns them.
    const back = [
      ...undone,
      receipt({ runId: 'undo2', undid: 'undo1', created: ['site/index.html', 'site/style.css'], total: 2 }),
    ];
    expect(storySteps(back).at(-2)).toMatchObject({ undone: true });
    expect(filesMade(back)).toEqual(['notes.md', 'site/index.html', 'site/style.css']);
  });

  it('gives only the number when there are more files than it lists', () => {
    const many = receipt({ runId: 'r', created: ['a', 'b'], total: 250 });
    expect(storySteps([many]).at(-1)?.text).toBe('Files changed: 250 files');
  });
});

describe('explaining a job', () => {
  const owner = (content: string, explain = false) =>
    ev({
      kind: 'message',
      data: { chat: { from: 'owner', content }, ...(explain ? { explain: true } : {}) },
    });
  const agent = (content: string) => ev({ kind: 'message', data: { chat: { from: 'agent', content } } });
  const job = () => [
    owner('Build a page'),
    ev({ kind: 'turn.started' }),
    agent('I’ll start with the page itself, then make it look warm.'),
    ...tool('Write', 'site/index.html', 'w1', 'ok'),
    ...tool('Write', 'site/style.css', 'w2', 'ok'),
    ev({ kind: 'turn.ended', outcome: 'ok' }),
  ];

  it('keeps the agent’s own words as the "why" of the step that follows them', () => {
    const steps = storySteps(job());
    expect(steps.map((s) => s.text)).toEqual([
      'You asked: Build a page',
      'Writing index.html',
      'Writing style.css',
    ]);
    expect(steps[1]?.why).toBe('I’ll start with the page itself, then make it look warm.');
    expect(steps[2]?.why).toBeUndefined();
  });

  it('is a question about the job, not a new job: the steps stay, the answer has its own place', () => {
    expect(explanation(job())).toEqual({ state: 'none' });
    const asking = [...job(), owner('Explain that simply, please.', true), ev({ kind: 'turn.started' })];
    expect(explanation(asking)).toEqual({ state: 'asking' });
    expect(storySteps(asking).map((s) => s.text)).toEqual(storySteps(job()).map((s) => s.text));

    const answered = [
      ...asking,
      agent('I made a small page for your shop.'),
      ev({ kind: 'turn.ended', outcome: 'ok' }),
      ev({
        kind: 'receipt',
        data: { receipt: { runId: 'r', created: ['site/index.html'], changed: [], removed: [], total: 1 } },
      }),
    ];
    expect(explanation(answered)).toEqual({ state: 'done', text: 'I made a small page for your shop.' });
    // The explanation is not a step, and a receipt that arrives later still is.
    expect(storySteps(answered).map((s) => s.text)).toEqual([
      'You asked: Build a page',
      'Writing index.html',
      'Writing style.css',
      'Files changed: 1 new',
    ]);
    expect(planNow(answered)).toEqual([]);
    // Asked again: the newest answer counts. A new job starts without one.
    const again = [
      ...answered,
      owner('Explain that simply, please.', true),
      agent('Shorter: your page is ready.'),
    ];
    expect(explanation(again)).toEqual({ state: 'done', text: 'Shorter: your page is ready.' });
    expect(explanation([...again, owner('Now add a menu')])).toEqual({ state: 'none' });
  });

  it('says so when the agent could not answer', () => {
    const failed = [
      ...job(),
      owner('Explain that simply, please.', true),
      ev({ kind: 'turn.ended', outcome: 'error' }),
    ];
    expect(explanation(failed)).toEqual({ state: 'failed', text: '' });
    const limit = [
      ...job(),
      owner('Explain that simply, please.', true),
      ev({ kind: 'alert', text: 'Plan limit reached' }),
    ];
    expect(explanation(limit)).toEqual({ state: 'failed', text: 'Plan limit reached' });
  });
});

describe('noticing an agent that is stuck', () => {
  const step = (
    state: 'done' | 'failed' | 'now',
    times = 1,
    real = 'Bash · x',
  ): import('./story.ts').Step => ({
    id: `s${Math.random()}`,
    state,
    text: 'Running a command on the computer',
    real,
    at: 0,
    times,
  });
  const asked = { ...step('done'), real: undefined, text: 'You asked: build it' };
  const t0 = 1_000_000;

  it('says so when the last steps all failed, the same step repeats, or nothing happens', () => {
    expect(
      stuck([asked, step('done'), step('failed'), step('failed'), step('failed')], true, t0, t0),
    ).toEqual({
      why: 'failing',
      n: 3,
    });
    // One step tried three times and failing counts the same.
    expect(stuck([asked, step('failed', 3)], true, t0, t0)).toEqual({ why: 'failing', n: 3 });
    expect(stuck([asked, step('done', 6)], true, t0, t0)).toEqual({ why: 'repeating', n: 6 });
    expect(stuck([asked, step('now')], true, t0, t0 + 6 * 60_000)).toEqual({ why: 'silent', minutes: 6 });
  });

  it('stays quiet for ordinary work, and for an agent that is not working', () => {
    expect(stuck([asked, step('failed'), step('failed'), step('done')], true, t0, t0)).toBeNull();
    expect(
      stuck([asked, step('failed'), step('done'), step('failed'), step('failed')], true, t0, t0),
    ).toBeNull();
    expect(stuck([asked, step('done', 5)], true, t0, t0 + 60_000)).toBeNull();
    // What it was told and its receipts are not its steps.
    expect(stuck([{ ...asked, state: 'failed', times: 9 }], true, t0, t0)).toBeNull();
    // Finished or stopped: whatever went wrong is over.
    expect(stuck([asked, step('failed', 4)], false, t0, t0 + 60 * 60_000)).toBeNull();
    expect(stuck([], true, 0, t0)).toBeNull();
  });
});
