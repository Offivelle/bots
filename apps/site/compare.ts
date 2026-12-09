/**
 * The comparison pages: compare.html (Offivelle Bots next to every product people ask about) and one
 * vs-<id>.html each. The facts live in compare.json, each with its sources, and say when they were
 * checked: these pages name other companies' products, so they only say what a public source shows,
 * say plainly where the other product is the better pick, and use names only (no logos).
 */

/**
 * One answer in the table; `src` numbers point into the product's sources (1-based). `ifSite` shows
 * `text` only when that site setting is filled in (e.g. "github"), and `else` until then. `null`: no
 * public source we could check says (shown as "Not published" — never guessed).
 */
export type Cell = string | null | { text: string; src?: number[]; ifSite?: string; else?: string };

export interface Row {
  key: string;
  label: string;
  /** Also shown in the overview table on compare.html (the rest only on the vs pages). */
  overview?: boolean;
}

export interface Product {
  id: string;
  name: string;
  maker: string;
  /** One line: what it is. */
  is: string;
  cells: Record<string, Cell>;
  /** Plain honesty: where this product is the better pick. */
  theyWin: string[];
  /** Where Offivelle Bots is, for someone choosing between the two. */
  weWin: string[];
  /** Moving over from this product, step by step (optional). */
  switching?: string[];
  sources: Array<{ title: string; url: string }>;
}

export interface CompareData {
  /** When the facts were last checked (YYYY-MM-DD). */
  checked: string;
  rows: Row[];
  us: { name: string; cells: Record<string, Cell> };
  products: Product[];
}

export interface Page {
  name: string;
  html: string;
}

const esc = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const day = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** A cell's text with its source marks; on the overview page they link to that product's page. */
function cell(c: Cell | undefined, sourcesAt = ''): string {
  if (c === undefined || c === null) return '<span class="unknown">Not published</span>';
  const { text, src = [], ifSite, else: otherwise = '' } = typeof c === 'string' ? { text: c } : c;
  const marks = src.map((n) => `<a href="${sourcesAt}#src-${n}">${n}</a>`).join(', ');
  const shown = ifSite ? `<!--if:${ifSite}-->${esc(text)}<!--else-->${esc(otherwise)}<!--end-->` : esc(text);
  return `${shown}${marks ? `<sup class="src">${marks}</sup>` : ''}`;
}

/** Every product names every row, so a missing fact is a choice (null), never a typo. */
export function checkData(data: CompareData): string[] {
  const problems: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.checked)) problems.push(`checked: "${data.checked}" is not a date`);
  const keys = new Set(data.rows.map((r) => r.key));
  const seen = new Set<string>();
  for (const p of [{ id: 'offivelle', ...data.us, sources: [] as Product['sources'] }, ...data.products]) {
    if (seen.has(p.id)) problems.push(`${p.id}: listed twice`);
    seen.add(p.id);
    if (!/^[a-z0-9-]+$/.test(p.id)) problems.push(`${p.id}: id must be a-z, 0-9 and -`);
    for (const k of keys) if (!(k in p.cells)) problems.push(`${p.id}: no answer for "${k}"`);
    for (const [k, c] of Object.entries(p.cells)) {
      if (!keys.has(k)) problems.push(`${p.id}: "${k}" is not a row`);
      for (const n of typeof c === 'string' || c === null ? [] : (c.src ?? []))
        if (!Number.isInteger(n) || n < 1 || n > p.sources.length)
          problems.push(`${p.id}.${k}: source ${n} doesn't exist`);
    }
  }
  for (const p of data.products) {
    if (!p.sources.length) problems.push(`${p.id}: no sources`);
    for (const s of p.sources)
      if (!s.url.startsWith('https://')) problems.push(`${p.id}: source "${s.title}" is not https`);
    if (!p.theyWin.length) problems.push(`${p.id}: say where it is the better pick`);
  }
  return problems;
}

const head = (title: string, description: string, path: string) => `<!doctype html>
<html lang="en">
  <head>
<!--head-->
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:url" content="{{url}}/${path}" />
  </head>
  <body>
<!--nav-->`;

const foot = `<!--footer-->
  </body>
</html>
`;

function fairNote(data: CompareData, p?: Product): string {
  return `<p class="fair">
        Facts checked on ${day(data.checked)} from the public sources listed ${p ? 'above' : 'on each product’s page'}.
        Products change quickly: if something here is out of date, tell us<!--if:email--> at
        <a href="mailto:{{email}}">{{email}}</a><!--end--> and we’ll fix it.
        ${
          p
            ? `${esc(p.name)} is a trademark of ${esc(p.maker)}; Offivelle Bots isn’t affiliated with ${esc(p.maker)}.`
            : 'Product names are trademarks of their owners; Offivelle Bots isn’t affiliated with any of them.'
        }
      </p>`;
}

function overview(data: CompareData): Page {
  const rows = data.rows.filter((r) => r.overview);
  const cards = data.products
    .map(
      (p) => `
          <a class="vs-card" href="vs-${p.id}.html">
            <span class="vs-name">${esc(p.name)}</span>
            <span class="vs-maker">${esc(p.maker)}</span>
            <span class="vs-is">${esc(p.is)}</span>
            <span class="vs-go">Offivelle Bots vs ${esc(p.name)} →</span>
          </a>`,
    )
    .join('');
  const header = `<tr><th scope="col"><span class="sr">Question</span></th><th scope="col" class="us">${esc(data.us.name)}</th>${data.products
    .map((p) => `<th scope="col"><a href="vs-${p.id}.html">${esc(p.name)}</a></th>`)
    .join('')}</tr>`;
  const body = rows
    .map(
      (r) =>
        `<tr><th scope="row">${esc(r.label)}</th><td class="us">${cell(data.us.cells[r.key])}</td>${data.products
          .map((p) => `<td>${cell(p.cells[r.key], `vs-${p.id}.html`)}</td>`)
          .join('')}</tr>`,
    )
    .join('\n            ');
  return {
    name: 'compare.html',
    html: `${head(
      'Offivelle Bots compared with Muse, Dots and other AI agents',
      'An honest side-by-side of Offivelle Bots and the AI agents people ask about: price, countries, privacy, memory, teams and setup, with sources.',
      'compare.html',
    )}
    <main class="page wrap">
      <h1>Offivelle Bots compared</h1>
      <p class="section-lead" style="margin-left: 0">
        How Offivelle Bots stands next to the AI agents people ask us about — where each one is the better
        pick, with a source for every fact.
      </p>
      <div class="vs-cards">${cards}
      </div>
      <h2 class="compare-h">Side by side</h2>
      <div class="compare-scroll" tabindex="0" role="region" aria-label="Comparison table">
        <table class="compare">
          <thead>
            ${header}
          </thead>
          <tbody>
            ${body}
          </tbody>
        </table>
      </div>
      ${fairNote(data)}
    </main>
${foot}`,
  };
}

function versus(data: CompareData, p: Product): Page {
  const list = (items: string[]) => items.map((i) => `<li>${esc(i)}</li>`).join('\n          ');
  const rows = data.rows
    .map(
      (r) =>
        `<tr><th scope="row">${esc(r.label)}</th><td class="us">${cell(data.us.cells[r.key])}</td><td>${cell(p.cells[r.key])}</td></tr>`,
    )
    .join('\n            ');
  const sources = p.sources
    .map(
      (s, i) =>
        `<li id="src-${i + 1}"><a href="${esc(s.url)}" rel="nofollow noopener">${esc(s.title)}</a></li>`,
    )
    .join('\n          ');
  return {
    name: `vs-${p.id}.html`,
    html: `${head(
      `Offivelle Bots vs ${p.name}`,
      `Offivelle Bots and ${p.maker}'s ${p.name} side by side: price, countries, privacy, memory, teams and setup — and when ${p.name} is the better pick.`,
      `vs-${p.id}.html`,
    )}
    <main class="page wrap">
      <p class="eyebrow"><a href="compare.html">Compare</a></p>
      <h1>Offivelle Bots vs ${esc(p.name)}</h1>
      <p class="section-lead" style="margin-left: 0">${esc(p.name)} (${esc(p.maker)}): ${esc(p.is)}</p>
      <div class="verdicts">
        <div class="verdict">
          <h2>Pick ${esc(p.name)} if…</h2>
          <ul>
          ${list(p.theyWin)}
          </ul>
        </div>
        <div class="verdict ours">
          <h2>Pick Offivelle Bots if…</h2>
          <ul>
          ${list(p.weWin)}
          </ul>
        </div>
      </div>
      <div class="compare-scroll" tabindex="0" role="region" aria-label="Offivelle Bots and ${esc(p.name)} side by side">
        <table class="compare two">
          <thead>
            <tr><th scope="col"><span class="sr">Question</span></th><th scope="col" class="us">${esc(data.us.name)}</th><th scope="col">${esc(p.name)}</th></tr>
          </thead>
          <tbody>
            ${rows}
          </tbody>
        </table>
      </div>${
        p.switching?.length
          ? `
      <div class="prose">
        <h2>Moving from ${esc(p.name)}</h2>
        <ol>
          ${list(p.switching)}
        </ol>
      </div>`
          : ''
      }
      <div class="prose sources">
        <h2>Sources</h2>
        <ol>
          ${sources}
        </ol>
      </div>
      ${fairNote(data, p)}
      <div class="cta">
        <a class="btn gold" href="download.html">Download Offivelle Bots — free</a>
        <a class="btn" href="compare.html">Compare with others</a>
      </div>
    </main>
${foot}`,
  };
}

/** compare.html and a vs-<id>.html per product (still to go through the site's head/nav/footer). */
export function comparePages(data: CompareData): Page[] {
  const problems = checkData(data);
  if (problems.length) throw new Error(`compare.json:\n  ${problems.join('\n  ')}`);
  return [overview(data), ...data.products.map((p) => versus(data, p))];
}
