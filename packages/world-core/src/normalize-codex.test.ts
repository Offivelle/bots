import { describe, expect, it } from 'vitest';
import { type CodexContext, normalizeCodex, unwrapShell } from './normalize-codex.ts';

const ctx = (): CodexContext => ({ agentId: 'mia', runId: 'r', cwd: '/w', started: new Map() });

describe('normalizeCodex', () => {
  it('unwraps the shell wrapper Codex puts around commands', () => {
    expect(unwrapShell('/bin/zsh -lc ls')).toBe('ls');
    expect(unwrapShell("/bin/zsh -lc 'pnpm test'")).toBe('pnpm test');
    expect(unwrapShell('bash -lc "git push origin main"')).toBe('git push origin main');
    expect(unwrapShell('node x.js')).toBe('node x.js');
  });

  it('turns agent messages into chat', () => {
    const [ev] = normalizeCodex(
      { type: 'item.completed', item: { id: 'i0', type: 'agent_message', text: '1 file.' } },
      ctx(),
    );
    expect(ev).toMatchObject({
      kind: 'message',
      source: 'codex',
      data: { chat: { from: 'agent', content: '1 file.' } },
    });
  });

  it('maps a command from start to finish, classifying tests', () => {
    const c = ctx();
    const [start] = normalizeCodex(
      {
        type: 'item.started',
        item: { id: 'i1', type: 'command_execution', command: "/bin/zsh -lc 'pnpm test'" },
      },
      c,
    );
    expect(start).toMatchObject({
      kind: 'tool.started',
      activity: 'test',
      tool: { name: 'Bash', summary: 'pnpm test' },
    });
    const [done] = normalizeCodex(
      {
        type: 'item.completed',
        item: { id: 'i1', type: 'command_execution', command: 'x', exit_code: 1, status: 'completed' },
      },
      c,
    );
    expect(done).toMatchObject({ kind: 'tool.finished', activity: 'test', outcome: 'error' });
  });

  it('emits a start for items that only report completion (file changes)', () => {
    const evs = normalizeCodex(
      {
        type: 'item.completed',
        item: { id: 'f', type: 'file_change', changes: [{ path: '/w/src/a.ts', kind: 'update' }] },
      },
      ctx(),
    );
    expect(evs.map((e) => e.kind)).toEqual(['tool.started', 'tool.finished']);
    expect(evs[0]?.tool?.summary).toBe('src/a.ts');
  });

  it('takes the web search query from the completed item', () => {
    const c = ctx();
    normalizeCodex({ type: 'item.started', item: { id: 'w', type: 'web_search', query: '' } }, c);
    const [done] = normalizeCodex(
      { type: 'item.completed', item: { id: 'w', type: 'web_search', query: 'codex npm' } },
      c,
    );
    expect(done).toMatchObject({
      kind: 'tool.finished',
      activity: 'web',
      tool: { name: 'WebSearch', summary: 'codex npm' },
    });
  });

  it('reports usage and ends the turn; failures raise an alert', () => {
    expect(
      normalizeCodex({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } }, ctx()).map(
        (e) => e.kind,
      ),
    ).toEqual(['usage', 'turn.ended']);
    const failed = normalizeCodex({ type: 'turn.failed', error: { message: 'usage limit reached' } }, ctx());
    expect(failed.map((e) => e.kind)).toEqual(['alert', 'turn.ended']);
    expect(failed[1]?.outcome).toBe('error');
  });

  it('shows the sentence, not the service’s raw JSON, when Codex passes an error through', () => {
    const raw =
      '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-old\' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found"}}';
    const [alert] = normalizeCodex({ type: 'error', message: raw }, ctx());
    expect(alert?.text).toBe("The 'gpt-old' model is not supported when using Codex with a ChatGPT account.");
    // Text that only looks like JSON, or has no message inside, is left as it is.
    expect(normalizeCodex({ type: 'error', message: '{not json' }, ctx())[0]?.text).toBe('{not json');
    expect(normalizeCodex({ type: 'error', message: '{"status":500}' }, ctx())[0]?.text).toBe(
      '{"status":500}',
    );
  });
});
