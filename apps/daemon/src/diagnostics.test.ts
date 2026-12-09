import { describe, expect, it } from 'vitest';
import { buildDiagnostics, type DiagnosticsSources, redact } from './diagnostics.ts';
import { clearNotes, note, recentNotes } from './notes.ts';

describe('what a problem report may carry', () => {
  it('takes tokens, keys, addresses and the person’s folder out of free text', () => {
    const home = '/Users/dana';
    const cases: Array<[string, string]> = [
      ['open http://localhost:7421/?token=abcDEF123456', 'open http://localhost:7421/?[hidden]'],
      [
        'GET https://api.example.com/v1/x?key=sk-123&user=42 failed',
        'GET https://api.example.com/v1/x?[hidden] failed',
      ],
      ['Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig', 'Authorization: Bearer [hidden]'],
      ['using sk-ant-api03-abcdefghijklmnop to call', 'using [key hidden] to call'],
      ['ghp_abcdefghijklmnopqrstuvwxyz0123 leaked', '[key hidden] leaked'],
      ['password = hunter2secret', 'password = [hidden]'],
      ['"apiKey":"zzzzyyyyxxxx"', '"apiKey":"[hidden]"'],
      ['mail from dana@example.com bounced', 'mail from [email hidden] bounced'],
      ['ENOENT /Users/dana/.offivelle/world.db', 'ENOENT ~/.offivelle/world.db'],
      ['dana ran out of disk', '[user] ran out of disk'],
    ];
    for (const [text, want] of cases) expect(redact(text, home, 'dana')).toBe(want);
  });

  it('leaves ordinary lines alone', () => {
    for (const line of [
      'daemon exited (1)',
      'port 7420 is already used by another program',
      'model gpt-6-luna',
    ]) {
      expect(redact(line, '/Users/dana', 'dana')).toBe(line);
    }
  });

  const sources = (): DiagnosticsSources => ({
    version: '0.2.0',
    packaged: true,
    seq: 120,
    now: new Date('2026-11-15T00:00:00Z'),
    state: {
      agents: {
        ceo: { id: 'ceo', kind: 'managed', name: 'Nora Secretname', provider: 'claude' },
        dev: { id: 'dev', kind: 'managed', name: 'Lina', provider: 'codex' },
        builder: { id: 'builder', kind: 'watched', name: 'Builder', provider: 'claude' },
      },
      tasks: {
        a: {
          id: 'a',
          status: 'done',
          title: 'Email dana@example.com the secret plan',
          result: 'private result',
        },
        b: { id: 'b', status: 'failed', title: 'Private title' },
        c: { id: 'c', status: 'done', title: 'Another' },
      },
      approvals: {
        x: { id: 'x', status: 'pending', title: 'Pay invoice 9931' },
        y: { id: 'y', status: 'approved' },
      },
      connections: {
        g: { id: 'g', kind: 'email', name: 'dana@example.com' },
        n: { id: 'n', kind: 'mcp', name: 'Notion' },
      },
      automations: { one: { id: 'one' } },
      company: { name: 'Secret Coffee Ltd', mission: 'We sell secret beans', onboarded: true },
      paused: false,
      killswitch: true,
    } as unknown as DiagnosticsSources['state'],
    system: {
      claude: { installed: true, version: '2.1.322', auth: { loggedIn: true, subscriptionType: 'max' } },
      codex: { installed: true, version: '0.160.1', auth: 'chatgpt' },
      ollama: { installed: false, running: false, models: [] },
    },
    notes: [
      {
        at: Date.parse('2026-11-14T23:00:00Z'),
        area: 'vault',
        message: 'could not write /Users/x/notes for dana@example.com',
      },
    ],
  });

  it('counts things, and never carries a name, a title, a note or an address', () => {
    const d = buildDiagnostics(sources());
    expect(d.company).toEqual({
      events: 120,
      agents: 2,
      agentsByBrain: { claude: 1, codex: 1 },
      tasks: { done: 2, failed: 1 },
      waitingApprovals: 1,
      apps: { email: 1, mcp: 1 },
      automations: 1,
      onboarded: true,
      paused: false,
      stopped: true,
    });
    expect(d.ai.claude).toEqual({ installed: true, version: '2.1.322', signedIn: true, plan: 'max' });
    expect(d.ai.codex).toEqual({ installed: true, version: '0.160.1', signedIn: 'chatgpt' });
    expect(d.app.version).toBe('0.2.0');
    const all = JSON.stringify(d);
    for (const secret of [
      'Secretname',
      'Lina',
      'secret plan',
      'private result',
      'Private title',
      'invoice',
      'Secret Coffee',
      'secret beans',
      'dana@example.com',
      'Notion',
    ]) {
      expect(all, `the report carries "${secret}"`).not.toContain(secret);
    }
    expect(d.notes[0]?.message).toContain('[email hidden]');
  });
});

describe('quiet failures', () => {
  it('are kept (the last 60) instead of vanishing', () => {
    clearNotes();
    for (let i = 0; i < 70; i++) note('vault', new Error(`write failed ${i}`));
    note('telegram', 'plain text');
    const kept = recentNotes();
    expect(kept).toHaveLength(60);
    expect(kept.at(-1)).toMatchObject({ area: 'telegram', message: 'plain text' });
    expect(kept[0]?.message).toBe('write failed 11');
  });
});
