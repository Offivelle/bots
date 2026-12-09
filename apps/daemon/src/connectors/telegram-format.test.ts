import { describe, expect, it } from 'vitest';
import { pieces, tgHtml } from './telegram-format.ts';

describe('tgHtml (a reply formatted for Telegram)', () => {
  it('bold, italics, code and links look like they do in the app', () => {
    expect(tgHtml('**Done.** The *plan* is in `plan.md` — see [the doc](https://x.io/a?b=1&c=2).')).toBe(
      '<b>Done.</b> The <i>plan</i> is in <code>plan.md</code> — see <a href="https://x.io/a?b=1&amp;c=2">the doc</a>.',
    );
  });

  it('headings, lists and quotes', () => {
    expect(tgHtml('## This week\n- Launch\n- Hire\n\n> Ship it')).toBe(
      '<b>This week</b>\n• Launch\n• Hire\n\n<blockquote>Ship it</blockquote>',
    );
  });

  it('escapes what Telegram would read as tags, and leaves code alone', () => {
    expect(tgHtml('a < b & c > d')).toBe('a &lt; b &amp; c &gt; d');
    expect(tgHtml('```ts\nconst x = a**2 < 3;\n```')).toBe('<pre>const x = a**2 &lt; 3;</pre>');
    expect(tgHtml('snake_case_name and 2*3*4')).toBe('snake_case_name and 2*3*4');
  });

  it('keeps tables in columns', () => {
    expect(tgHtml('| Name | Cost |\n|---|---|\n| A | $1 |')).toBe('<pre>| Name | Cost |\n| A | $1 |</pre>');
  });
});

describe('pieces', () => {
  it('splits long replies between paragraphs', () => {
    const para = 'word '.repeat(150).trim();
    const parts = pieces(`${para}\n\n${para}\n\n${para}`, 1000);
    expect(parts).toHaveLength(3);
    expect(parts.every((p) => p === para)).toBe(true);
    expect(pieces('short')).toEqual(['short']);
  });
});
