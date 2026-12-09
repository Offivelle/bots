import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkDocs, readDocs, searchIndex } from './docs.ts';
import { inline, markdown } from './markdown.ts';

const REPO = join(import.meta.dirname, '../..');

describe('the docs as web pages', () => {
  it('gives headings anchors, makes notes and commands, and links inside the site', () => {
    const found = { headings: [], links: [], images: [] };
    const { title, html } = markdown(
      [
        '# Claude',
        '',
        'Uses your plan.',
        '',
        '## The office is slow {#slow-office}',
        '## Sign in',
        '## Sign in',
        '> **Tip:** it waits',
        '> for you.',
        '',
        '```sh',
        'curl -fsSL https://offivelle.com/install | sh',
        '```',
        '',
        'See [the kill switch](kill-switch.html#pause), [above](#sign-in), [download](/download.html).',
        '',
        'A picture: ![The cards](/docs/img/your-ai.png)',
      ].join('\n'),
      { docs: true, found },
    );
    expect(title).toBe('Claude');
    expect(html).toContain('<h2 id="slow-office">The office is slow<a class="anchor" href="#slow-office"');
    expect(html).toContain('<h2 id="sign-in">');
    expect(html).toContain('<h2 id="sign-in-2">');
    expect(html).toContain('<div class="note"><b>Tip:</b> it waits for you.</div>');
    expect(html).toContain('<pre data-command>curl -fsSL https://offivelle.com/install | sh</pre>');
    expect(html).toContain('data-copy>Copy</button>');
    expect(html).toContain('<a href="kill-switch.html#pause">the kill switch</a>');
    expect(html).toContain('<img src="/docs/img/your-ai.png" alt="The cards" loading="lazy" />');
    expect(found).toMatchObject({
      links: ['kill-switch.html#pause', '#sign-in', '/download.html'],
      images: ['/docs/img/your-ai.png'],
    });
  });

  it('never turns anything else into a link or a picture', () => {
    const o = { docs: true };
    expect(inline('[x](javascript:alert(1))', o)).toBe('[x](javascript:alert(1))');
    expect(inline('[x](../../etc/passwd)', o)).toBe('[x](../../etc/passwd)');
    expect(inline('![x](https://evil.example/a.png)', o)).toBe('![x](https://evil.example/a.png)');
    expect(inline('![x](/docs/img/a.png" onerror="x)', o)).not.toContain('<img');
    // Outside the docs, only web and mail links, as before.
    expect(inline('[x](kill-switch.html)')).toBe('[x](kill-switch.html)');
  });
});

describe('checking the docs', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'site-docs-'));
    writeFileSync(
      join(dir, 'toc.json'),
      JSON.stringify({ title: 'Offivelle Bots', sections: [{ title: 'Start', pages: ['a', 'b', 'c'] }] }),
    );
    writeFileSync(
      join(dir, 'a.md'),
      '# A\n\nAbout a.\n\n## Part one\n\nSee [b](b.html#two) and [b again](b.html#nope).',
    );
    writeFileSync(
      join(dir, 'b.md'),
      '# B\n\n## Two\n\n[missing](zzz.html), [site](/nope.html), ![p](/docs/img/x.png)',
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('finds every broken link and missing picture, and pages not written yet', () => {
    const { pages, missing } = readDocs(dir);
    expect(missing).toEqual(['c']);
    expect(checkDocs(pages, { sitePages: new Set(['download.html']), images: new Set() })).toEqual([
      'a: b.html has no part "#nope"',
      'b: no docs page zzz.html',
      'b: no website page /nope.html',
      'b: no picture /docs/img/x.png',
    ]);
    expect(searchIndex('bots', pages)[0]).toMatchObject({
      u: '/docs/bots/a.html',
      t: 'A',
      s: 'Start',
      h: ['Part one'],
    });
  });
});

describe("Offivelle Bots' own docs", () => {
  it('has every page of its table of contents, and every link leads somewhere', () => {
    const { pages, missing } = readDocs(join(REPO, 'docs/site/bots'));
    expect(missing).toEqual([]);
    const sitePages = new Set([
      ...readdirSync(join(REPO, 'apps/site/src')).filter((n) => n.endsWith('.html') && !n.startsWith('_')),
      'docs/index.html',
      'docs/bots/index.html',
      'compare.html',
    ]);
    const img = join(REPO, 'docs/site/img');
    const images = new Set(existsSync(img) ? readdirSync(img) : []);
    expect(checkDocs(pages, { sitePages, images })).toEqual([]);
  });
});

describe('the app\'s "?" links', () => {
  it('each opens a docs page that exists', () => {
    const toc = JSON.parse(readFileSync(join(REPO, 'docs/site/bots/toc.json'), 'utf8')) as {
      sections: Array<{ pages: string[] }>;
    };
    const known = new Set(toc.sections.flatMap((s) => s.pages));
    const used: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, name.name);
        if (name.isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name.name)) {
          const text = readFileSync(path, 'utf8');
          for (const m of text.matchAll(/help="([a-z0-9-]+)"|docsUrl\('([a-z0-9-]+)'/g))
            used.push((m[1] ?? m[2]) as string);
        }
      }
    };
    walk(join(REPO, 'apps/web/src'));
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((slug) => !known.has(slug))).toEqual([]);
  });
});
