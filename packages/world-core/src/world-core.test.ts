import type { AgentEvent, NewAgentEvent } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import { classifyTool, isDispatch } from './classify.ts';
import { normalizeClaudeHook } from './normalize-claude-hook.ts';
import { redact } from './redact.ts';
import { initialWorldState, migrateState, pendingApprovals, reduce } from './reducer.ts';

let seq = 0;
function stamp(e: NewAgentEvent): AgentEvent {
  seq += 1;
  return { v: 1, id: `e${seq}`, seq, ts: 1_000 + seq, ...e };
}

describe('classifyTool', () => {
  it('maps file tools', () => {
    expect(classifyTool('Read', {})).toBe('read');
    expect(classifyTool('Grep', {})).toBe('search');
    expect(classifyTool('Edit', {})).toBe('edit');
    expect(classifyTool('WebSearch', {})).toBe('web');
    expect(classifyTool('Agent', {})).toBe('delegate');
    expect(classifyTool('mcp__gmail__send', {})).toBe('mcp');
    expect(classifyTool('mcp__claude-in-chrome__navigate', {})).toBe('web');
  });

  it('splits Bash into test / git / shell', () => {
    expect(classifyTool('Bash', { command: 'pnpm test' })).toBe('test');
    expect(classifyTool('Bash', { command: 'cd x && npx vitest run' })).toBe('test');
    expect(classifyTool('Bash', { command: 'git status' })).toBe('git');
    expect(classifyTool('Bash', { command: 'ls -la' })).toBe('shell');
    expect(isDispatch('Bash', { command: 'git push origin main' })).toBe(true);
    expect(isDispatch('Bash', { command: 'git status' })).toBe(false);
  });
});

describe('redact', () => {
  it('scrubs common secrets', () => {
    expect(redact('key sk-ant-abcdefghijklmnop end')).toBe('key [redacted] end');
    expect(redact('curl -H "Authorization: Bearer abcdefghijklmnopqrst"')).toContain('Bearer [redacted]');
    expect(redact('API_KEY=supersecretvalue123')).toBe('API_KEY=[redacted]');
    expect(redact('https://user:pw123@host.com/x')).toBe('https://user:[redacted]@host.com/x');
    expect(redact('token is MYTOKEN12345', ['MYTOKEN12345'])).toBe('token is [redacted]');
  });
});

describe('normalizeClaudeHook', () => {
  it('turns PreToolUse into tool.started with a relative path', () => {
    const e = normalizeClaudeHook(
      {
        hook_event_name: 'PreToolUse',
        session_id: 's1',
        cwd: '/p',
        tool_name: 'Edit',
        tool_use_id: 't1',
        tool_input: { file_path: '/p/src/a.ts', old_string: 'a', new_string: 'a\nb' },
      },
      'builder',
    );
    expect(e).toMatchObject({
      kind: 'tool.started',
      activity: 'edit',
      agentId: 'builder',
      sessionId: 's1',
      tool: { name: 'Edit', useId: 't1', summary: 'src/a.ts' },
    });
  });

  it('counts edited lines on PostToolUse', () => {
    const e = normalizeClaudeHook(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'a\nb\nc' },
      },
      'builder',
    );
    expect(e?.metrics).toEqual({ linesAdded: 3, linesRemoved: 1 });
  });

  it('marks git push as a dispatch', () => {
    const e = normalizeClaudeHook(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'git push -u origin main' },
      },
      'builder',
    );
    expect(e?.activity).toBe('git');
    expect(e?.tool?.target).toBe('push');
  });

  it('redacts secrets in commands and prompts', () => {
    const e = normalizeClaudeHook(
      { hook_event_name: 'UserPromptSubmit', prompt: 'use key sk-ant-xxxxxxxxxxxxxxxx please' },
      'builder',
    );
    expect(e?.text).toBe('use key [redacted] please');
  });

  it('ignores unknown events', () => {
    expect(normalizeClaudeHook({ hook_event_name: 'FileChanged' }, 'builder')).toBeNull();
  });
});

describe('reduce', () => {
  it('auto-creates agents and tracks status through a turn', () => {
    let s = initialWorldState();
    s = reduce(
      s,
      stamp({ source: 'daemon', kind: 'agent.registered', agentId: 'builder', data: { name: 'Builder' } }),
    );
    expect(s.agents.builder?.name).toBe('Builder');
    expect(s.agents.builder?.status).toBe('offline');

    s = reduce(s, stamp({ source: 'hook', kind: 'session.started', agentId: 'builder', sessionId: 's1' }));
    expect(s.agents.builder?.status).toBe('idle');
    expect(s.agents.builder?.remote).toBeUndefined();

    s = reduce(
      s,
      stamp({
        source: 'hook',
        kind: 'tool.started',
        agentId: 'builder',
        activity: 'edit',
        tool: { name: 'Edit' },
      }),
    );
    expect(s.agents.builder?.status).toBe('working');
    expect(s.agents.builder?.activity).toBe('edit');

    s = reduce(
      s,
      stamp({
        source: 'hook',
        kind: 'tool.finished',
        agentId: 'builder',
        activity: 'edit',
        outcome: 'ok',
        metrics: { linesAdded: 4, linesRemoved: 1 },
      }),
    );
    expect(s.agents.builder?.stats).toMatchObject({ tools: 1, linesAdded: 4, linesRemoved: 1 });
    expect(s.totals.tools).toBe(1);

    s = reduce(s, stamp({ source: 'hook', kind: 'turn.ended', agentId: 'builder' }));
    expect(s.agents.builder?.status).toBe('idle');
    expect(s.seq).toBe(seq);
  });

  it('marks a managed agent in Remote Control while its hook session is open', () => {
    let s = initialWorldState();
    s = reduce(
      s,
      stamp({ source: 'daemon', kind: 'agent.registered', agentId: 'ceo', data: { kind: 'managed' } }),
    );
    s = reduce(s, stamp({ source: 'hook', kind: 'session.started', agentId: 'ceo' }));
    expect(s.agents.ceo?.remote).toBe(true);
    s = reduce(s, stamp({ source: 'hook', kind: 'session.ended', agentId: 'ceo' }));
    expect(s.agents.ceo?.remote).toBe(false);
  });

  it('tracks an open permission prompt until the agent moves on', () => {
    let s = initialWorldState();
    s = reduce(
      s,
      stamp({ source: 'hook', kind: 'permission.requested', agentId: 'a', tool: { name: 'Bash' } }),
    );
    expect(s.agents.a?.status).toBe('waiting');
    expect(pendingApprovals(s)).toBe(1);
    s = reduce(s, stamp({ source: 'hook', kind: 'tool.finished', agentId: 'a', outcome: 'ok' }));
    expect(pendingApprovals(s)).toBe(0);
  });

  it('is deterministic: folding the same log twice gives the same state', () => {
    const log = [
      stamp({ source: 'hook', kind: 'session.started', agentId: 'x' }),
      stamp({ source: 'hook', kind: 'tool.started', agentId: 'x', activity: 'read' }),
      stamp({ source: 'hook', kind: 'subagent.started', agentId: 'x' }),
    ];
    const a = log.reduce(reduce, initialWorldState());
    const b = log.reduce(reduce, initialWorldState());
    expect(a).toEqual(b);
    expect(a.agents.x?.subagents).toBe(1);
  });
  it('never makes a person out of world notices, and drops one left by older versions', () => {
    let s = reduce(
      initialWorldState(),
      stamp({ source: 'daemon', kind: 'message', agentId: 'system', text: 'Claude Code updated' }),
    );
    expect(s.agents.system).toBeUndefined();
    s = migrateState({ ...s, agents: { ...s.agents, system: { id: 'system' } as never } });
    expect(s.agents.system).toBeUndefined();
  });

  it('tracks tasks, approvals and the safety switches', () => {
    const task = {
      id: 't1',
      title: 'Do it',
      assigneeId: 'mia',
      createdBy: 'ceo',
      status: 'running',
      createdAt: 1,
      updatedAt: 1,
    };
    let s = reduce(
      initialWorldState(),
      stamp({ source: 'daemon', kind: 'task.state', agentId: 'mia', data: { task } }),
    );
    expect(s.tasks.t1?.status).toBe('running');
    const approval = {
      id: 'a1',
      kind: 'hire',
      requestedBy: 'ceo',
      title: 'Hire Hana',
      status: 'pending',
      createdAt: 1,
    };
    s = reduce(s, stamp({ source: 'daemon', kind: 'approval.created', agentId: 'ceo', data: { approval } }));
    expect(pendingApprovals(s)).toBe(1);
    s = reduce(s, stamp({ source: 'user', kind: 'killswitch', agentId: 'system', data: { paused: true } }));
    expect(s).toMatchObject({ paused: true, killswitch: false });
    s = reduce(s, stamp({ source: 'user', kind: 'killswitch', agentId: 'system', data: { engaged: true } }));
    expect(s).toMatchObject({ paused: true, killswitch: true });
  });

  it('keeps the ChatGPT plan figures apart from Claude’s (which decide when background work waits)', () => {
    let s = initialWorldState();
    s = reduce(
      s,
      stamp({
        source: 'claude_stream',
        kind: 'quota',
        agentId: 'ceo',
        data: {
          provider: 'claude',
          status: 'allowed',
          windows: { five_hour: { utilization: 0.4, resetsAt: 9 } },
        },
      }),
    );
    s = reduce(
      s,
      stamp({
        source: 'daemon',
        kind: 'quota',
        agentId: 'sam',
        data: {
          provider: 'codex',
          status: 'rejected',
          plan: 'free',
          windows: { '30_day': { utilization: 1 } },
        },
      }),
    );
    expect(s.quota).toMatchObject({ status: 'allowed', windows: { five_hour: { utilization: 0.4 } } });
    expect(s.codexQuota).toMatchObject({
      status: 'rejected',
      plan: 'free',
      windows: { '30_day': { utilization: 1 } },
    });
    // A Codex report without figures changes nothing.
    const before = s.codexQuota;
    s = reduce(
      s,
      stamp({
        source: 'daemon',
        kind: 'quota',
        agentId: 'sam',
        data: { provider: 'codex', status: 'allowed' },
      }),
    );
    expect(s.codexQuota).toEqual(before);
    expect(s.quota?.status).toBe('allowed');
  });
});
