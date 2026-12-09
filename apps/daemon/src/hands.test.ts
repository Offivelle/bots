import { HANDS } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import { type HandsInput, handsStatus } from './hands.ts';

const base: HandsInput = {
  cloudBrain: false,
  connected: [],
  huggingface: false,
  vault: true,
  installed: [],
  system1: 'off',
};
const statusOf = (input: Partial<HandsInput>) => {
  const all = handsStatus({ ...base, ...input });
  return (id: string) => all.find((s) => s.id === id);
};

describe('Hands: what the team can do', () => {
  it('has a status for every hand, each with a plain explanation', () => {
    const all = handsStatus(base);
    expect(all.map((s) => s.id)).toEqual(HANDS.map((h) => h.id));
    for (const s of all) expect(s.detail.length, s.id).toBeGreaterThan(5);
    // Ready on any computer, with nothing connected: building, memory, automations, voices.
    const ready = all.filter((s) => s.state === 'ready').map((s) => s.id);
    expect(ready).toEqual(expect.arrayContaining(['code', 'remember', 'schedule', 'speak', 'listen']));
    // Never-built hands say so honestly.
    expect(all.find((s) => s.id === 'computer')?.state).toBe('soon');
  });

  it('counts the brain’s own skills, connected apps and Hugging Face', () => {
    const before = statusOf({});
    expect(before('search')).toMatchObject({ state: 'setup', action: { kind: 'brains' } });
    expect(before('mail')).toMatchObject({ state: 'setup', action: { kind: 'apps' } });
    expect(before('draw')).toMatchObject({ state: 'setup', action: { kind: 'huggingface' } });
    const after = statusOf({ cloudBrain: true, connected: ['email', 'stripe'], huggingface: true });
    expect(after('search')?.state).toBe('ready');
    expect(after('mail')).toMatchObject({ state: 'ready', provider: 'Your email' });
    expect(after('pay')).toMatchObject({ state: 'ready', provider: 'Stripe' });
    expect(after('draw')?.state).toBe('ready');
  });

  it('suggests a local model that fits for seeing, and sets up Reflex in watch-only first', () => {
    const device = {
      advice: [
        {
          fit: 'fits',
          score: 0.7,
          model: {
            id: 'qwen3-vl:8b',
            name: 'Qwen3 VL 8B',
            sizeGb: 6.1,
            quality: 3,
            reviewed: true,
            capabilities: ['tools', 'vision'],
          },
        },
      ],
    } as unknown as HandsInput['device'];
    const none = statusOf({ device });
    expect(none('see')).toMatchObject({ state: 'setup', action: { kind: 'pull', model: 'qwen3-vl:8b' } });
    expect(none('reflex')).toMatchObject({ state: 'setup', action: { kind: 'brains' } });

    const installed = statusOf({ device, installed: [{ id: 'qwen3.5:2b', tools: true }] });
    expect(installed('reflex')).toMatchObject({ state: 'setup', action: { kind: 'reflex' } });
    expect(
      statusOf({ installed: [{ id: 'qwen3.5:2b', tools: true }], system1: 'shadow' })('reflex'),
    ).toMatchObject({
      state: 'ready',
      detail: expect.stringContaining('Watching only'),
    });
    expect(statusOf({ installed: [{ id: 'qwen3-vl:8b', vision: true }] })('see')?.state).toBe('ready');
  });

  it('is honest when this computer can’t run local models', () => {
    const device = {
      advice: [{ fit: 'too-big', score: 0.5, model: { quality: 4 } }],
    } as unknown as HandsInput['device'];
    expect(statusOf({ device })('reflex')?.state).toBe('too-big');
  });
});
