import type { Approval, Automation } from '@offivelle/protocol';
import { checkCode } from '@offivelle/protocol';
import { here } from '@offivelle/runtime';
import { describe, expect, it } from 'vitest';
import { fingerprintOf, highRiskOf } from './approval-guard.ts';
import { highRiskCommand } from './policy.ts';

const base = { requestedBy: 'ceo', status: 'pending' as const, createdAt: 1, title: 't' };
const none = { automations: {} };
const action = (tool: string, extra: Partial<NonNullable<Approval['action']>> = {}): Approval => ({
  ...base,
  id: 'ask-1',
  kind: 'action',
  action: { connectionId: 'c1', connector: 'Mail', tool, args: { to: 'a@b.c', body: 'hi' }, ...extra },
});

describe('approval fingerprints', () => {
  it('are the same for the same action, whatever the key order, and change with the payload', () => {
    const a = action('send_mail');
    const b: Approval = {
      ...a,
      reason: 'other words from the agent',
      action: { ...(a.action as NonNullable<Approval['action']>), args: { body: 'hi', to: 'a@b.c' } },
    };
    expect(fingerprintOf(a, none)).toMatch(/^[0-9a-f]{12}$/);
    expect(fingerprintOf(b, none)).toBe(fingerprintOf(a, none));
    const c = action('send_mail', { args: { to: 'a@b.c', body: 'hi!' } });
    expect(fingerprintOf(c, none)).not.toBe(fingerprintOf(a, none));
    expect(fingerprintOf({ ...a, requestedBy: 'mia' }, none)).not.toBe(fingerprintOf(a, none));
    expect(checkCode('7f3a91c20b4d')).toBe('7f3a-91c2');
  });

  it('follow an automation’s script: a changed file gives another code', () => {
    const auto = {
      id: 'au1',
      command: 'node run.mjs',
      files: [{ path: 'run.mjs', sha256: 'aa', bytes: 3 }],
      trigger: { kind: 'manual' },
      internet: false,
    } as unknown as Automation;
    const a: Approval = { ...base, id: 'ask-2', kind: 'automation', automationId: 'au1' };
    const before = fingerprintOf(a, { automations: { au1: auto } });
    const changed = { ...auto, files: [{ path: 'run.mjs', sha256: 'bb', bytes: 3 }] };
    expect(fingerprintOf(a, { automations: { au1: changed } })).not.toBe(before);
    expect(fingerprintOf(a, none)).not.toBe(before);
  });
});

describe('high risk', () => {
  it('knows paying, deleting, sending, installing and publishing', () => {
    expect(highRiskOf(action('send_mail'), none)).toBe('sends to people outside');
    expect(highRiskOf(action('slackPostMessage'), none)).toBe('sends to people outside');
    expect(highRiskOf(action('create_draft_email'), none)).toBeUndefined();
    expect(highRiskOf(action('create_refund'), none)).toBe('pays or spends money');
    expect(highRiskOf(action('update_page', { destructive: true }), none)).toBe(
      'deletes or overwrites things',
    );
    expect(highRiskOf(action('delete_event'), none)).toBe('deletes or overwrites things');
    expect(highRiskOf(action('update_page'), none)).toBeUndefined();
    expect(highRiskOf({ ...base, id: 'i', kind: 'install' }, none)).toBe('installs something');
    expect(highRiskOf({ ...base, id: 'h', kind: 'memory', memory: { title: 'x', note: 'y' } }, none)).toBe(
      undefined,
    );
    const tool = (summary: string): Approval => ({
      ...base,
      id: 't',
      kind: 'tool',
      tool: { name: 'Bash', summary, risk: 'external', why: 'w' },
    });
    expect(highRiskOf(tool('git push origin main'), none)).toBe('pushes code');
    expect(highRiskOf(tool('cat ../notes.md'), none)).toBeUndefined();
  });

  it('reads shell commands the owner is asked about', () => {
    expect(highRiskCommand('git push --force origin main')).toBe('pushes code');
    expect(highRiskCommand('cd x && rm -rf ~/Documents/old')).toBe('deletes files');
    expect(highRiskCommand('npm publish')).toBe('publishes or changes accounts');
    expect(highRiskCommand('pnpm add left-pad')).toBe('installs software');
    expect(highRiskCommand('npx create-thing')).toBe('installs software');
    expect(highRiskCommand('curl -X POST https://example.com -d @data.json')).toBe(
      here('sends things outside this Mac'),
    );
    expect(highRiskCommand('node -e "require(1)"')).toBe('runs code that can’t be checked first');
    expect(highRiskCommand('echo $(cat x)')).toBe('runs a hidden command that can’t be checked first');
    expect(highRiskCommand('git status')).toBeUndefined();
    expect(highRiskCommand('open https://example.com')).toBeUndefined();
    expect(highRiskCommand('cp report.md ../shared/report.md')).toBeUndefined();
  });
});
