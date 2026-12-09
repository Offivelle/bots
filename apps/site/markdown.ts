/**
 * The small part of Markdown the project's own documents use, as HTML for the website: headings,
 * paragraphs, lists (with lines that continue an item), tables, fenced code, **bold**, `code` and
 * [links](https://…). Everything else is shown as the text it is. Nothing here trusts its input:
 * every character is escaped, and only http(s) and mailto links become links.
 *
 * The documentation (`{ docs: true }`, apps/site/docs.ts) adds a little: links inside the site
 * (`page.html`, `page.html#part`, `#part`, `/x.html`), pictures from /docs/img/, heading anchors
 * (`## Title {#id}`, or made from the words), notes (`> ` lines), and commands (a ```sh block)
 * with a Copy button. It also reports the headings, links and pictures it found, so the build
 * can list a page's parts and check that every link leads somewhere.
 */

export interface DocsFound {
  headings: Array<{ level: number; id: string; text: string }>;
  links: string[];
  images: string[];
}

export interface MarkdownOptions {
  /** The documentation's own extras (see above). */
  docs?: boolean;
  /** Filled with what the page holds (docs only). */
  found?: DocsFound;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A link inside the site the docs may make: another page, a part of one, or a site page. */
const SITE_LINK = /^(?:[a-z0-9-]+\.html(?:#[a-z0-9-]+)?|#[a-z0-9-]+|\/[a-z0-9/_.-]*(?:#[a-z0-9-]+)?)$/;
/** A picture the docs may show: only the docs' own. */
const DOCS_IMAGE = /^\/docs\/img\/[a-z0-9-]+\.(?:png|jpg|jpeg|webp|svg)$/;

/** An anchor made from a heading's words: "The office is slow!" → "the-office-is-slow". */
export function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/`|\*\*/g, '')
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'part'
  );
}

/** Bold, code and links inside one line of text. */
export function inline(text: string, opts: MarkdownOptions = {}): string {
  let out = '';
  let rest = text;
  const next = opts.docs
    ? /(`[^`]+`)|(\*\*[^*]+\*\*)|(!\[[^\]]*\]\([^)\s]+\))|(\[[^\]]+\]\([^)\s]+\))/
    : /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\((?:https?:\/\/|mailto:)[^)\s]+\))/;
  for (let m = next.exec(rest); m; m = next.exec(rest)) {
    out += esc(rest.slice(0, m.index));
    const hit = m[0];
    if (hit.startsWith('`')) out += `<code>${esc(hit.slice(1, -1))}</code>`;
    else if (hit.startsWith('**')) out += `<b>${inline(hit.slice(2, -2), opts)}</b>`;
    else if (hit.startsWith('![')) {
      const close = hit.indexOf('](');
      const src = hit.slice(close + 2, -1);
      const alt = hit.slice(2, close);
      if (DOCS_IMAGE.test(src)) {
        opts.found?.images.push(src);
        out += `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" />`;
      } else out += esc(hit);
    } else {
      const close = hit.indexOf('](');
      const href = hit.slice(close + 2, -1);
      const web = /^(?:https?:\/\/|mailto:)/.test(href);
      if (web || (opts.docs && SITE_LINK.test(href))) {
        if (!web) opts.found?.links.push(href);
        out += `<a href="${esc(href)}">${inline(hit.slice(1, close), { ...opts, docs: false })}</a>`;
      } else out += esc(hit);
    }
    rest = rest.slice(m.index + hit.length);
  }
  return out + esc(rest);
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

/** A whole document. The first `# ` heading is returned apart (the page shows it its own way). */
export function markdown(source: string, opts: MarkdownOptions = {}): { title: string; html: string } {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  const ids = new Set<string>();
  const line1 = (s: string) => inline(s, opts);
  let title = '';
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = (heading[1] as string).length;
      let text = heading[2] as string;
      if (level === 1 && !title) title = text;
      else if (opts.docs) {
        // An anchor of its own ("{#slow-office}"), or one made from the words; never twice.
        const own = /\s*\{#([a-z0-9-]+)\}\s*$/.exec(text);
        if (own) text = text.slice(0, own.index);
        let id = own?.[1] ?? slug(text);
        for (let n = 2; ids.has(id); n++) id = `${own?.[1] ?? slug(text)}-${n}`;
        ids.add(id);
        opts.found?.headings.push({ level, id, text });
        out.push(
          `<h${level} id="${id}">${line1(text)}<a class="anchor" href="#${id}" aria-hidden="true">#</a></h${level}>`,
        );
      } else out.push(`<h${level}>${line1(text)}</h${level}>`);
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const body: string[] = [];
      for (i++; i < lines.length && !(lines[i] as string).startsWith('```'); i++)
        body.push(lines[i] as string);
      i++;
      if (opts.docs && /^(sh|bash|shell|zsh|console)$/.test(lang))
        out.push(
          `<div class="command"><pre data-command>${esc(body.join('\n'))}</pre><button type="button" class="btn small" data-copy>Copy</button></div>`,
        );
      else out.push(`<pre>${esc(body.join('\n'))}</pre>`);
      continue;
    }
    if (opts.docs && line.startsWith('>')) {
      const note: string[] = [];
      for (; i < lines.length && (lines[i] as string).startsWith('>'); i++)
        note.push((lines[i] as string).replace(/^>\s?/, ''));
      out.push(`<div class="note">${line1(note.join(' ').trim())}</div>`);
      continue;
    }
    if (line.startsWith('|') && /^\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1] ?? '')) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && (lines[i] as string).startsWith('|'); i++)
        rows.push(cells(lines[i] as string));
      out.push(
        `<table><tr>${head.map((h) => `<th>${line1(h)}</th>`).join('')}</tr>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${line1(c)}</td>`).join('')}</tr>`)
          .join('')}</table>`,
      );
      continue;
    }
    const bullet = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (bullet) {
      const ordered = /\d/.test(bullet[2] as string);
      const items: string[] = [];
      while (i < lines.length) {
        const item = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[i] as string);
        if (item) {
          items.push(item[3] as string);
          i++;
        } else if (/^\s{2,}\S/.test(lines[i] as string) && items.length) {
          // A line that goes on with the item above it.
          items[items.length - 1] += ` ${(lines[i] as string).trim()}`;
          i++;
        } else break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((x) => `<li>${line1(x)}</li>`).join('')}</${tag}>`);
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      (lines[i] as string).trim() &&
      !/^(#{1,4}\s|```|\||\s*([-*]|\d+\.)\s)/.test(lines[i] as string) &&
      !(opts.docs && (lines[i] as string).startsWith('>'))
    ) {
      para.push((lines[i] as string).trim());
      i++;
    }
    out.push(`<p>${line1(para.join(' '))}</p>`);
  }
  return { title, html: out.join('\n      ') };
}
