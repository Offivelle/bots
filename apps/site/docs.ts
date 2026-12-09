import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type DocsFound, markdown } from './markdown.ts';

/**
 * The documentation: docs/site/<product>/<slug>.md, in the order of that folder's toc.json,
 * becomes /docs/<product>/<slug>.html — a sidebar of every section, the page, its parts ("On
 * this page"), the pages before and after it — plus a hub (/docs/index.html), a section overview
 * per product and a search index (/docs/search.json) the pages search on this computer, with no
 * tracker. A link to a page or a part that doesn't exist, or a missing picture, stops the build.
 */

export interface Toc {
  title: string;
  sections: Array<{ title: string; pages: string[] }>;
}

export interface DocPage {
  slug: string;
  section: string;
  title: string;
  summary: string;
  html: string;
  found: DocsFound;
  words: number;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Text without tags (summaries, search). */
const plain = (html: string) =>
  html
    .replace(/<a class="anchor"[^>]*>#<\/a>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** Every page of one product, rendered; pages not written yet are left out (and listed). */
export function readDocs(dir: string): { toc: Toc; pages: DocPage[]; missing: string[] } {
  const toc = JSON.parse(readFileSync(join(dir, 'toc.json'), 'utf8')) as Toc;
  const pages: DocPage[] = [];
  const missing: string[] = [];
  for (const section of toc.sections) {
    for (const slug of section.pages) {
      const file = join(dir, `${slug}.md`);
      if (!existsSync(file)) {
        missing.push(slug);
        continue;
      }
      const found: DocsFound = { headings: [], links: [], images: [] };
      const { title, html } = markdown(readFileSync(file, 'utf8'), { docs: true, found });
      const first = /<p>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '';
      const text = plain(html);
      pages.push({
        slug,
        section: section.title,
        title: title || slug,
        summary: plain(first).slice(0, 220),
        html,
        found,
        words: text.split(' ').length,
      });
    }
  }
  return { toc, pages, missing };
}

/**
 * Every link and picture on every page, checked: another page (and its part), a part of the same
 * page, a page of the website, a picture in the docs' own folder. Returns what is wrong.
 */
export function checkDocs(pages: DocPage[], opts: { sitePages: Set<string>; images: Set<string> }): string[] {
  const bySlug = new Map(pages.map((p) => [p.slug, p]));
  const parts = (p: DocPage) => new Set(p.found.headings.map((h) => h.id));
  const problems: string[] = [];
  for (const p of pages) {
    for (const link of p.found.links) {
      const [path = '', part] = link.split('#');
      if (!path) {
        if (part && !parts(p).has(part)) problems.push(`${p.slug}: no part "#${part}" on this page`);
        continue;
      }
      if (path.startsWith('/')) {
        const name = path.replace(/^\//, '');
        if (!opts.sitePages.has(name)) problems.push(`${p.slug}: no website page ${path}`);
        continue;
      }
      const target = bySlug.get(path.replace(/\.html$/, ''));
      if (!target) problems.push(`${p.slug}: no docs page ${path}`);
      else if (part && !parts(target).has(part)) problems.push(`${p.slug}: ${path} has no part "#${part}"`);
    }
    for (const img of p.found.images)
      if (!opts.images.has(img.replace(/^\/docs\/img\//, ''))) problems.push(`${p.slug}: no picture ${img}`);
  }
  return problems;
}

/** The sidebar: every section and its pages, the shown one marked. */
function sidebar(toc: Toc, pages: DocPage[], here: string | null): string {
  const have = new Map(pages.map((p) => [p.slug, p]));
  return toc.sections
    .map((s) => {
      const items = s.pages
        .map((slug) => have.get(slug))
        .filter((p): p is DocPage => !!p)
        .map(
          (p) =>
            `<li><a href="${p.slug}.html"${p.slug === here ? ' aria-current="page"' : ''}>${esc(p.title)}</a></li>`,
        )
        .join('');
      return items ? `<h4>${esc(s.title)}</h4><ul>${items}</ul>` : '';
    })
    .join('\n          ');
}

const SEARCH = `<form class="docs-search" role="search" onsubmit="return false">
            <input type="search" placeholder="Search the docs" aria-label="Search the docs" data-docs-search />
          </form>
          <ol class="docs-results" hidden></ol>`;

function shell(opts: {
  title: string;
  description: string;
  url: string;
  side: string;
  body: string;
  toc?: string;
}): string {
  return `<!doctype html>
<html lang="en">
  <head>
<!--head-->
    <title>${esc(opts.title)}</title>
    <meta name="description" content="${esc(opts.description)}" />
    <meta property="og:title" content="${esc(opts.title)}" />
    <meta property="og:url" content="{{url}}${opts.url}" />
  </head>
  <body>
<!--nav-->
    <main class="docs wrap">
      <aside class="docs-side">
        ${SEARCH}
        <nav aria-label="Documentation">
          ${opts.side}
        </nav>
      </aside>
      <article class="prose docs-page">
        ${opts.body}
      </article>
      ${opts.toc ? `<aside class="docs-toc" aria-label="On this page">${opts.toc}</aside>` : ''}
    </main>
<!--footer-->
    <script src="/site.js"></script>
    <script src="/docs.js"></script>
  </body>
</html>
`;
}

/**
 * Writes one product's docs into <out>/docs/<product>/ and returns its pages (the caller adds
 * them to the search index). `wrap` puts the site's head, navigation and footer around a page.
 */
export function writeDocs(opts: {
  product: string;
  dir: string;
  out: string;
  wrap: (html: string) => string;
  sitePages: Set<string>;
  imgDir: string;
}): { pages: DocPage[]; toc: Toc; missing: string[] } {
  const { toc, pages, missing } = readDocs(opts.dir);
  const images = new Set(existsSync(opts.imgDir) ? readdirSync(opts.imgDir) : []);
  const problems = checkDocs(pages, { sitePages: opts.sitePages, images });
  if (problems.length) throw new Error(`the docs have broken links:\n  ${problems.join('\n  ')}`);
  const dest = join(opts.out, 'docs', opts.product);
  mkdirSync(dest, { recursive: true });
  pages.forEach((p, n) => {
    const prev = pages[n - 1];
    const next = pages[n + 1];
    const parts = p.found.headings.filter((h) => h.level === 2);
    const body = `<p class="eyebrow"><a href="index.html">${esc(toc.title)} docs</a> · ${esc(p.section)}</p>
        <h1>${esc(p.title)}</h1>
        ${p.html}
        <nav class="docs-pager" aria-label="Pages">
          ${prev ? `<a class="prev" href="${prev.slug}.html"><small>Before</small>${esc(prev.title)}</a>` : '<span></span>'}
          ${next ? `<a class="next" href="${next.slug}.html"><small>Next</small>${esc(next.title)}</a>` : '<span></span>'}
        </nav>`;
    const toc2 = parts.length
      ? `<h4>On this page</h4><ul>${parts.map((h) => `<li><a href="#${h.id}">${esc(h.text.replace(/`|\*\*/g, ''))}</a></li>`).join('')}</ul>`
      : '';
    writeFileSync(
      join(dest, `${p.slug}.html`),
      opts.wrap(
        shell({
          title: `${p.title} — ${toc.title} docs`,
          description: p.summary,
          url: `/docs/${opts.product}/${p.slug}.html`,
          side: sidebar(toc, pages, p.slug),
          body,
          toc: toc2,
        }),
      ),
    );
  });
  // The product's overview: every section with its pages and what each is about.
  const overview = toc.sections
    .map((s) => {
      const list = pages.filter((p) => p.section === s.title);
      if (!list.length) return '';
      return `<h2>${esc(s.title)}</h2><ul class="docs-list">${list
        .map((p) => `<li><a href="${p.slug}.html">${esc(p.title)}</a><span>${esc(p.summary)}</span></li>`)
        .join('')}</ul>`;
    })
    .join('\n        ');
  writeFileSync(
    join(dest, 'index.html'),
    opts.wrap(
      shell({
        title: `${toc.title} docs`,
        description: `How to use ${toc.title}, step by step, and how it is built.`,
        url: `/docs/${opts.product}/index.html`,
        side: sidebar(toc, pages, null),
        body: `<p class="eyebrow"><a href="/docs/index.html">Docs</a></p><h1>${esc(toc.title)} docs</h1>
        <p class="section-lead" style="margin-left:0">How to use ${esc(toc.title)}, step by step, and how it is built.</p>
        ${overview}`,
      }),
    ),
  );
  for (const name of existsSync(opts.imgDir) ? readdirSync(opts.imgDir) : []) {
    mkdirSync(join(opts.out, 'docs', 'img'), { recursive: true });
    copyFileSync(join(opts.imgDir, name), join(opts.out, 'docs', 'img', name));
  }
  return { pages, toc, missing };
}

/** The search index: each page's address, title, section, parts and words. */
export function searchIndex(product: string, pages: DocPage[]): object[] {
  return pages.map((p) => ({
    u: `/docs/${product}/${p.slug}.html`,
    t: p.title,
    s: p.section,
    h: p.found.headings.map((h) => h.text.replace(/`|\*\*/g, '')),
    x: plain(p.html).slice(0, 4000),
  }));
}
