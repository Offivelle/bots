import type { AgentEvent, AgentState } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import { deskShow, firstStyleSheet, pageSketch } from './deskScreen.ts';

let seq = 0;
const ev = (e: Partial<AgentEvent> & Pick<AgentEvent, 'kind'>): AgentEvent => {
  seq += 1;
  return { v: 1, id: `e${seq}`, seq, ts: seq * 1000, source: 'daemon', agentId: 'sam', ...e };
};
const sam = (status: AgentState['status']) => ({ id: 'sam', name: 'Sam', status }) as AgentState;
const asked = ev({ kind: 'message', data: { chat: { from: 'owner', content: 'Build the shop page' } } });
const wrote = (file: string) => [
  ev({ kind: 'tool.started', tool: { name: 'Write', summary: file, useId: file } }),
  ev({ kind: 'tool.finished', tool: { name: 'Write', summary: file, useId: file }, outcome: 'ok' }),
];

describe('what a desk’s monitor shows', () => {
  it('is off when nobody sits there or nothing is going on', () => {
    expect(deskShow(undefined, [])).toEqual({ kind: 'off' });
    expect(deskShow(sam('idle'), [asked])).toEqual({ kind: 'off' });
  });

  it('shows the step in plain words while there is nothing made yet, with how far the plan is', () => {
    const events = [
      asked,
      ev({
        kind: 'plan',
        data: {
          plan: [
            { text: 'Look at the brief', state: 'done' },
            { text: 'Write the page', state: 'doing' },
          ],
        },
      }),
      ev({ kind: 'tool.started', tool: { name: 'WebSearch', summary: 'coffee shop pages', useId: 's1' } }),
    ];
    expect(deskShow(sam('working'), events)).toEqual({
      kind: 'step',
      text: 'Searching the web for “coffee shop pages”',
      done: 1,
      all: 2,
    });
  });

  it('shows the thing being made as soon as there is one: the page, even when its styles came later', () => {
    const events = [asked, ...wrote('site/index.html'), ...wrote('site/style.css')];
    const shown = deskShow(sam('working'), events);
    expect(shown).toMatchObject({ kind: 'file', file: 'site/index.html', working: true });
    // It stays on show after the work is done, and is not fetched again for things that change no file…
    const done = [
      ...events,
      ev({ kind: 'turn.ended', outcome: 'ok' }),
      ev({ kind: 'message', data: { chat: { from: 'agent', content: 'Ready.' } } }),
    ];
    expect(deskShow(sam('idle'), done)).toEqual({ ...shown, working: false });
    // …but is when a file changes again.
    const changed = deskShow(sam('working'), [...done, ...wrote('site/style.css')]) as { version: number };
    expect(changed.version).toBeGreaterThan((shown as { version: number }).version);
  });
});

describe('a page in a few strokes', () => {
  const html = `<!doctype html><html><head><title>Northwind Coffee</title>
    <link rel="stylesheet" href="style.css"><style>h1 { color: var(--espresso); }</style></head>
    <body><header class="hero"><h1>Fresh coffee, <em>roasted</em> with care</h1>
    <p>Small-batch beans &amp; friendly prices.</p><a class="btn primary" href="#menu">See our coffees</a></header>
    <script>document.title = 'changed by a script'</script>
    <h2>Our coffees</h2><ul><li>House Blend — $12</li><li>Morning Sun — $14</li></ul></body></html>`;
  const css = `:root { --cream: #fbf5ec; --espresso: #3b2418; --caramel: #c8843f; }
    body { font-family: Georgia, 'Times New Roman', serif; background: var(--cream); color: var(--espresso); }
    .btn { background: var(--caramel); color: white; }`;

  it('keeps the page’s own headline, words, button and colours', () => {
    expect(pageSketch(html, css)).toEqual({
      title: 'Northwind Coffee',
      headline: 'Fresh coffee, roasted with care',
      lines: [
        'Small-batch beans & friendly prices.',
        'Our coffees',
        'House Blend — $12',
        'Morning Sun — $14',
      ],
      button: 'See our coffees',
      background: '#fbf5ec',
      text: '#3b2418',
      accent: '#c8843f',
      serif: true,
    });
  });

  it('never takes words from scripts, and has plain defaults for a page without styles', () => {
    const plain = pageSketch('<h2>Hello</h2><p>One line.</p><script>var secret = "no"</script>');
    expect(plain).toMatchObject({
      headline: 'Hello',
      lines: ['One line.'],
      button: '',
      background: '#ffffff',
      text: '#1f2328',
      serif: false,
    });
    expect(JSON.stringify(plain)).not.toContain('secret');
    expect(pageSketch('')).toMatchObject({ headline: '', lines: [] });
    // A background that names a picture and a colour: the colour.
    expect(pageSketch('<h1>x</h1>', 'body { background: url(bg.png) no-repeat #102030; }').background).toBe(
      '#102030',
    );
  });

  it('finds the style sheet beside the page, not one on the internet', () => {
    expect(firstStyleSheet(html)).toBe('style.css');
    expect(firstStyleSheet('<link href="css/site.css" rel="stylesheet">')).toBe('css/site.css');
    expect(firstStyleSheet('<link rel="stylesheet" href="https://cdn.example.com/x.css">')).toBeNull();
    expect(firstStyleSheet('<p>none</p>')).toBeNull();
  });
});
