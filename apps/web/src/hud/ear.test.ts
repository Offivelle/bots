import { describe, expect, it } from 'vitest';
import { ack, forEar, sentencesOf, speakable, workingLine } from './ear.ts';

describe('forEar', () => {
  it('strips markdown like before', () => {
    expect(speakable('**Done.** See [the plan](https://x.io/p) and `pnpm test`.')).toBe(
      'Done. See the plan and pnpm test.',
    );
  });

  it('says money, percentages, versions and dates the way people do', () => {
    expect(forEar('It costs $42.50, up 12% from $1.')).toBe(
      'It costs 42 dollars and 50 cents, up 12 percent from 1 dollar.',
    );
    expect(forEar('We raised $1.2M.')).toBe('We raised 1.2 million dollars.');
    expect(forEar('Ship v2.1 on 2026-10-07.')).toBe('Ship version 2 point 1 on October 7, 2026.');
    expect(forEar('About 2–3 days, ~5 people.')).toBe('About 2 to 3 days, about 5 people.');
  });

  it('names links by their site and files by their name', () => {
    expect(forEar('Read https://docs.offivelle.app/setup?x=1 first.')).toBe(
      'Read docs dot offivelle dot app first.',
    );
    expect(forEar('I changed src/hud/ChatPanel.tsx and notes.md.')).toBe(
      'I changed the chat panel file and the notes file.',
    );
    expect(forEar('It is on github.com/ethan/jarvis.')).toBe('It is on github dot com.');
  });

  it('drops hashes and emoji, expands common abbreviations', () => {
    expect(forEar('Fixed in 999ad9c 🎉, e.g. the upload.')).toBe('Fixed in, for example the upload.');
    expect(forEar('Mac vs. Windows & Linux')).toBe('Mac versus Windows and Linux');
  });

  it('leaves plain speech alone', () => {
    const line = "I'd focus on the launch this week. Want the details?";
    expect(forEar(line)).toBe(line);
  });
});

describe('sentencesOf', () => {
  it('splits at sentence ends, not at abbreviations or decimals', () => {
    expect(sentencesOf('Dr. Lee said 3.5 is fine. Ship it! Really?')).toEqual([
      'Dr. Lee said 3.5 is fine.',
      'Ship it!',
      'Really?',
    ]);
  });

  it('keeps an unfinished tail and breaks very long sentences at a comma', () => {
    expect(sentencesOf('First. And then')).toEqual(['First.', 'And then']);
    const long = `${'word '.repeat(30).trim()}, ${'more '.repeat(30).trim()}, ${'end '.repeat(10).trim()}.`;
    const parts = sentencesOf(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join(' ')).toBe(long);
  });
});

describe('short spoken lines', () => {
  it('never says the same acknowledgement twice in a row', () => {
    const first = ack(() => 0);
    expect(ack(() => 0)).not.toBe(first);
  });

  it('describes the work by activity', () => {
    expect(workingLine('web')).toBe('Checking the web.');
    expect(workingLine(undefined)).toBe('Still on it.');
  });
});
