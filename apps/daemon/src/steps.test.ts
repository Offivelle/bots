import { describe, expect, it } from 'vitest';
import { Steps } from './steps.ts';

describe('the details kept for each step', () => {
  it('joins what a step was given with what came back, per agent', () => {
    const steps = new Steps(':memory:');
    steps.add('sam', 'run1', { useId: 't1', tool: 'Bash', input: { command: 'pnpm test' } }, 10);
    steps.add('sam', 'run1', { useId: 't1', result: { text: '3 passed', exitCode: 0 } }, 20);
    expect(steps.get('sam', 't1')).toEqual({
      useId: 't1',
      agentId: 'sam',
      runId: 'run1',
      tool: 'Bash',
      at: 10,
      input: { command: 'pnpm test' },
      result: { text: '3 passed', exitCode: 0 },
    });
    // Another agent's step with the same id is its own, and an unknown one is nothing.
    expect(steps.get('kim', 't1')).toBeNull();
    steps.add('kim', undefined, { useId: 't1', tool: 'Write', input: { file: 'a.md' } });
    expect(steps.get('kim', 't1')?.tool).toBe('Write');
    expect(steps.get('sam', 't1')?.tool).toBe('Bash');
    steps.close();
  });

  it('keeps nothing for an empty piece, forgets an agent, and drops the oldest when full', () => {
    const steps = new Steps(':memory:');
    steps.add('sam', 'r', { useId: 'empty' });
    expect(steps.get('sam', 'empty')).toBeNull();
    for (let i = 0; i < 12; i += 1)
      steps.add('sam', 'r', { useId: `t${i}`, tool: 'Read', input: { file: `${i}.md` } });
    steps.trim(5);
    expect(steps.get('sam', 't0')).toBeNull();
    expect(steps.get('sam', 't6')).toBeNull();
    expect(steps.get('sam', 't7')?.input?.file).toBe('7.md');
    expect(steps.get('sam', 't11')?.input?.file).toBe('11.md');
    steps.forget('sam');
    expect(steps.get('sam', 't11')).toBeNull();
    steps.close();
  });
});
