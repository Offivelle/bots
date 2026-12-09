import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CompareData, checkData, comparePages } from './compare.ts';

const real = JSON.parse(readFileSync(join(import.meta.dirname, 'compare.json'), 'utf8')) as CompareData;

const sample = (): CompareData => ({
  checked: '2026-10-08',
  rows: [
    { key: 'price', label: 'Price', overview: true },
    { key: 'memory', label: 'Memory' },
  ],
  us: {
    name: 'Offivelle Bots',
    cells: { price: 'Free', memory: { text: 'Yours', ifSite: 'github', else: 'Soon' } },
  },
  products: [
    {
      id: 'other',
      name: 'Other <Agent>',
      maker: 'Some Co',
      is: 'An agent.',
      cells: { price: { text: '$20 a month', src: [1] }, memory: 'Hidden' },
      theyWin: ['You want errands'],
      weWin: ['You want a team'],
      sources: [{ title: 'Plans', url: 'https://example.com/plans' }],
    },
  ],
});

describe('comparison pages', () => {
  it('the real facts are complete: every product answers every row, with sources', () => {
    expect(checkData(real)).toEqual([]);
  });

  it('makes an overview and one page per product, with sources linked and text escaped', () => {
    const pages = comparePages(sample());
    expect(pages.map((p) => p.name)).toEqual(['compare.html', 'vs-other.html']);
    const [overview, vs] = pages;
    // The overview only shows overview rows; its source marks link to the product's own page.
    expect(overview?.html).toContain('Price');
    expect(overview?.html).not.toContain('>Memory<');
    expect(overview?.html).toContain('href="vs-other.html#src-1"');
    expect(vs?.html).toContain('Offivelle Bots vs Other &lt;Agent&gt;');
    expect(vs?.html).toContain('<li id="src-1"><a href="https://example.com/plans"');
    expect(vs?.html).toContain('<!--if:github-->Yours<!--else-->Soon<!--end-->');
    expect(vs?.html).toContain('Other &lt;Agent&gt; is a trademark of Some Co');
    expect(vs?.html).toContain('Pick Other &lt;Agent&gt; if…');
  });

  it('refuses facts with a missing answer, a missing source or no honest "pick them"', () => {
    const data = sample();
    const p = data.products[0];
    if (!p) throw new Error('no product');
    delete p.cells.memory;
    p.cells.price = { text: '$20', src: [3] };
    p.theyWin = [];
    p.sources.push({ title: 'Plain', url: 'http://example.com' });
    expect(checkData(data)).toEqual([
      'other: no answer for "memory"',
      "other.price: source 3 doesn't exist",
      'other: source "Plain" is not https',
      'other: say where it is the better pick',
    ]);
    expect(() => comparePages(data)).toThrow(/compare\.json/);
  });
});
