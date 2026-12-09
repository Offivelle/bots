import { describe, expect, it } from 'vitest';
import {
  claudeStepInput,
  claudeStepResult,
  type DetailPart,
  keep,
  planFromChecklist,
  planFromTodos,
} from './detail.ts';
import { normalizeClaudeStream, type StreamContext } from './normalize-claude-stream.ts';
import { type CodexContext, normalizeCodex } from './normalize-codex.ts';

describe('what is kept about a step', () => {
  it('shortens from the side that matters less, keeps line breaks, removes secrets', () => {
    expect(keep('one\ntwo', 100)).toBe('one\ntwo');
    expect(keep('abcdefghij', 5)).toBe('abcd…');
    expect(keep('abcdefghij', 5, [], 'tail')).toBe('…ghij');
    expect(keep('key sk-ant-abcdefgh12345678 and hunter2hunter2', 200, ['hunter2hunter2'])).toBe(
      'key [redacted] and [redacted]',
    );
  });

  it('reads what each kind of Claude tool was given', () => {
    const cwd = '/w/sam';
    expect(claudeStepInput('Bash', { command: 'pnpm test' }, cwd)).toEqual({ command: 'pnpm test' });
    expect(
      claudeStepInput('Write', { file_path: '/w/sam/site/a.html', content: '<h1>Hi</h1>' }, cwd),
    ).toEqual({
      file: 'site/a.html',
      content: '<h1>Hi</h1>',
    });
    expect(
      claudeStepInput('Edit', { file_path: '/w/sam/a.css', old_string: 'red', new_string: 'brown' }, cwd),
    ).toEqual({ file: 'a.css', before: 'red', after: 'brown' });
    expect(
      claudeStepInput(
        'MultiEdit',
        {
          file_path: '/w/sam/a.css',
          edits: [
            { old_string: 'a', new_string: 'b' },
            { old_string: 'c', new_string: 'd' },
          ],
        },
        cwd,
      ),
    ).toEqual({ file: 'a.css', before: 'a\n⋯\nc', after: 'b\n⋯\nd' });
    expect(claudeStepInput('Grep', { pattern: 'TODO', path: '/w/sam/src' }, cwd)).toEqual({
      query: 'TODO',
      file: 'src',
    });
    expect(claudeStepInput('WebFetch', { url: 'https://example.com/a' }, cwd)).toEqual({
      url: 'https://example.com/a',
    });
    // A company or app tool: what it was given, as text, without secrets.
    expect(
      claudeStepInput('mcp__offivelle__hire', { name: 'Ana', token: 'sk-ant-abcdefgh12345678' }, cwd)?.given,
    ).toBe('{\n  "name": "Ana",\n  "token": "[redacted]"\n}');
    expect(claudeStepInput('mcp__offivelle__team', {}, cwd)).toBeUndefined();
    // Long files are cut at the end, with a mark.
    const long = claudeStepInput('Write', { file_path: '/w/sam/big.txt', content: 'x'.repeat(9000) }, cwd);
    expect(long?.content).toHaveLength(8000);
    expect(long?.content?.endsWith('…')).toBe(true);
  });

  it('keeps an answer only where it is the point, and always the words of a failure', () => {
    expect(claudeStepResult('Bash', [{ type: 'text', text: 'ok\n3 passed' }], false)).toEqual({
      text: 'ok\n3 passed',
    });
    // What an agent read (a file, a page, mail from a connected app) is not copied.
    expect(claudeStepResult('Read', 'the whole file', false)).toBeUndefined();
    expect(claudeStepResult('mcp__offivelle__gmail__read', 'a private letter', false)).toBeUndefined();
    expect(claudeStepResult('Read', 'File does not exist.', true)).toEqual({
      text: 'File does not exist.',
      failed: true,
    });
    expect(claudeStepResult(undefined, undefined, true)).toEqual({ failed: true });
    // A long answer keeps its end, where a command says how it went.
    const long = claudeStepResult('Bash', `${'x'.repeat(7000)}\nFAILED 2 tests`, false);
    expect(long?.text?.endsWith('FAILED 2 tests')).toBe(true);
    expect(long?.text).toHaveLength(6000);
  });

  it('reads a plan from either brain’s to-do list', () => {
    expect(
      planFromTodos([
        { content: 'Write the page', status: 'completed', activeForm: 'Writing the page' },
        { content: 'Style   it\nnicely', status: 'in_progress' },
        { content: 'Check it', status: 'pending' },
        { content: '', status: 'pending' },
        'nonsense',
      ]),
    ).toEqual([
      { text: 'Write the page', state: 'done' },
      { text: 'Style it nicely', state: 'doing' },
      { text: 'Check it', state: 'todo' },
    ]);
    expect(planFromTodos('no list')).toBeNull();
    const items = [
      { text: 'Write the page', completed: true },
      { text: 'Style it', completed: false },
      { text: 'Check it', completed: false },
    ];
    expect(planFromChecklist(items, true)?.map((p) => p.state)).toEqual(['done', 'doing', 'todo']);
    // When the job is over nothing is "being done" any more.
    expect(planFromChecklist(items, false)?.map((p) => p.state)).toEqual(['done', 'todo', 'todo']);
    expect(planFromTodos(Array.from({ length: 50 }, (_, n) => ({ content: `step ${n}` })))).toHaveLength(30);
  });
});

describe('the normalizers hand over plans and details', () => {
  it('Claude: a plan is a plan event, never a tool step; details go to the side', () => {
    const kept: DetailPart[] = [];
    const ctx: StreamContext = {
      agentId: 'sam',
      cwd: '/w/sam',
      tools: new Map(),
      detail: (p) => kept.push(p),
    };
    const say = (content: unknown[], type = 'assistant') =>
      normalizeClaudeStream({ type, message: { content } }, ctx);
    const plan = say([
      {
        type: 'tool_use',
        id: 'p1',
        name: 'TodoWrite',
        input: { todos: [{ content: 'Write', status: 'in_progress' }] },
      },
    ]);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ kind: 'plan', data: { plan: [{ text: 'Write', state: 'doing' }] } });
    expect(say([{ type: 'tool_result', tool_use_id: 'p1' }], 'user')).toEqual([]);

    const started = say([{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }]);
    expect(started[0]).toMatchObject({ kind: 'tool.started', tool: { name: 'Bash', useId: 'b1' } });
    const finished = say([{ type: 'tool_result', tool_use_id: 'b1', content: 'a.txt' }], 'user');
    expect(finished[0]).toMatchObject({ kind: 'tool.finished', outcome: 'ok' });
    // The events themselves carry none of it.
    expect(JSON.stringify([...started, ...finished])).not.toContain('a.txt');
    expect(kept).toEqual([
      { useId: 'b1', tool: 'Bash', input: { command: 'ls' } },
      { useId: 'b1', result: { text: 'a.txt' } },
    ]);
  });

  it('Claude’s newer task tools build the same plan, one call at a time', () => {
    const ctx: StreamContext = { agentId: 'sam', cwd: '/w/sam', tools: new Map() };
    const use = (id: string, name: string, input: Record<string, unknown>) =>
      normalizeClaudeStream(
        { type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } },
        ctx,
      );
    const result = (id: string, content: unknown, is_error = false) =>
      normalizeClaudeStream(
        { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } },
        ctx,
      );
    const plans = (events: ReturnType<typeof use>) => events.map((e) => [e.kind, e.data?.plan]);

    // A line joins the plan when its number is known (it comes with the result).
    expect(
      use('c1', 'TaskCreate', { subject: 'Write the  page', description: 'x', activeForm: 'Writing' }),
    ).toEqual([]);
    expect(plans(result('c1', 'Task #1 created successfully: Write the page'))).toEqual([
      ['plan', [{ text: 'Write the page', state: 'todo' }]],
    ]);
    use('c2', 'TaskCreate', { subject: 'Style it' });
    result('c2', [{ type: 'text', text: 'Task #2 created successfully: Style it' }]);
    // One that could not be made is not a step.
    use('c3', 'TaskCreate', { subject: 'Never made' });
    expect(result('c3', 'error', true)).toEqual([]);

    expect(plans(use('u1', 'TaskUpdate', { taskId: '1', status: 'in_progress' }))).toEqual([
      [
        'plan',
        [
          { text: 'Write the page', state: 'doing' },
          { text: 'Style it', state: 'todo' },
        ],
      ],
    ]);
    expect(result('u1', 'Updated task #1 status')).toEqual([]);
    const done = use('u2', 'TaskUpdate', { taskId: 1, status: 'completed', subject: 'Write the home page' });
    expect(plans(done)).toEqual([
      [
        'plan',
        [
          { text: 'Write the home page', state: 'done' },
          { text: 'Style it', state: 'todo' },
        ],
      ],
    ]);
    // An earlier event keeps the plan as it was then.
    expect(plans(use('u3', 'TaskUpdate', { taskId: '2', status: 'deleted' }))).toEqual([
      ['plan', [{ text: 'Write the home page', state: 'done' }]],
    ]);
    expect(done[0]?.data?.plan).toHaveLength(2);
    // A task of an earlier job, looking at the list, a helper's own tasks: no plan change, no tool step.
    expect(use('u4', 'TaskUpdate', { taskId: '99', status: 'completed' })).toEqual([]);
    expect(use('l1', 'TaskList', {})).toEqual([]);
    expect(result('l1', '#1 [completed] Write the home page')).toEqual([]);
    expect(
      normalizeClaudeStream(
        {
          type: 'assistant',
          parent_tool_use_id: 'toolu_helper',
          message: {
            content: [{ type: 'tool_use', id: 'h1', name: 'TaskCreate', input: { subject: 'Helper step' } }],
          },
        },
        ctx,
      ),
    ).toEqual([]);
    expect(result('h1', 'Task #7 created successfully')).toEqual([]);
  });

  it('Codex: the to-do list is a plan; a command keeps what it printed and how it ended', () => {
    const kept: DetailPart[] = [];
    const ctx: CodexContext = {
      agentId: 'sam',
      cwd: '/w/sam',
      started: new Map(),
      detail: (p) => kept.push(p),
    };
    const items = [
      { text: 'Write the page', completed: true },
      { text: 'Check it', completed: false },
    ];
    expect(
      normalizeCodex({ type: 'item.updated', item: { id: 'i1', type: 'todo_list', items } }, ctx),
    ).toEqual([
      expect.objectContaining({
        kind: 'plan',
        data: {
          plan: [
            { text: 'Write the page', state: 'done' },
            { text: 'Check it', state: 'doing' },
          ],
        },
      }),
    ]);
    normalizeCodex(
      {
        type: 'item.started',
        item: { id: 'c1', type: 'command_execution', command: "/bin/zsh -lc 'pnpm test'" },
      },
      ctx,
    );
    const done = normalizeCodex(
      {
        type: 'item.completed',
        item: {
          id: 'c1',
          type: 'command_execution',
          command: "/bin/zsh -lc 'pnpm test'",
          aggregated_output: '2 failed\n',
          exit_code: 1,
          status: 'failed',
        },
      },
      ctx,
    );
    expect(done[0]).toMatchObject({ kind: 'tool.finished', outcome: 'error' });
    normalizeCodex(
      {
        type: 'item.completed',
        item: {
          id: 'f1',
          type: 'file_change',
          status: 'completed',
          changes: [{ path: '/w/sam/site/a.html', kind: 'add' }],
        },
      },
      ctx,
    );
    expect(kept).toEqual([
      {
        useId: 'c1',
        tool: 'Bash',
        input: { command: 'pnpm test' },
        result: { text: '2 failed', exitCode: 1, failed: true },
      },
      { useId: 'f1', tool: 'Edit', input: { files: [{ path: 'site/a.html', kind: 'add' }] } },
    ]);
  });
});
