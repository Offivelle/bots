/**
 * An agent's reply is markdown (the app shows it formatted). Telegram reads a small HTML subset,
 * so the same reply looks the same on the phone: bold, italics, code, links, quotes, lists and
 * tables (kept in columns). Anything Telegram still can't read is sent as plain text instead.
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function tgHtml(markdown: string): string {
  const kept: string[] = [];
  const keep = (html: string) => `\uE000${kept.push(html) - 1}\uE000`;
  let s = markdown.replace(/\r\n?/g, '\n');

  // Code first: nothing inside it is formatting.
  s = s.replace(/```[^\n]*\n?([\s\S]*?)(?:\n?```|$)/g, (_, code: string) =>
    keep(`<pre>${esc(code.replace(/\n+$/, ''))}</pre>`),
  );
  s = s.replace(/`([^`\n]+)`/g, (_, code: string) => keep(`<code>${esc(code)}</code>`));
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, text: string, url: string) =>
    keep(`<a href="${esc(url).replace(/"/g, '&quot;')}">${esc(text)}</a>`),
  );

  // Line by line: tables stay in columns, quotes become a quote, rules disappear.
  const out: string[] = [];
  const lines = s.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[] = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i] ?? ''); i++) {
        const row = (lines[i] ?? '').trim();
        if (!/^\|[\s:|-]+\|$/.test(row)) rows.push(row);
      }
      i--;
      out.push(keep(`<pre>${esc(rows.join('\n'))}</pre>`));
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i] ?? ''); i++)
        quoted.push((lines[i] ?? '').replace(/^\s*>\s?/, ''));
      i--;
      out.push(`\uE001${quoted.join('\n')}\uE002`);
      continue;
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue;
    out.push(line);
  }
  s = esc(out.join('\n'));

  s = s
    .replace(/^#{1,6}\s+(.+?)\s*#*$/gm, '<b>$1</b>')
    .replace(/^(\s*)[-*+]\s+/gm, '$1• ')
    .replace(/\*\*(?!\s)([^\n]+?)\*\*/g, '<b>$1</b>')
    .replace(/__(?!\s)([^\n]+?)__/g, '<b>$1</b>')
    .replace(/~~(?!\s)([^\n]+?)~~/g, '<s>$1</s>')
    .replace(/(^|[^\w*])\*(?![\s*])([^*\n]+?)\*(?![\w*])/g, '$1<i>$2</i>')
    .replace(/(^|[^\w])_(?![\s_])([^_\n]+?)_(?!\w)/g, '$1<i>$2</i>')
    .replace(/\uE001([\s\S]*?)\uE002/g, '<blockquote>$1</blockquote>')
    .replace(/\n{3,}/g, '\n\n');
  return s.replace(/\uE000(\d+)\uE000/g, (_, i: string) => kept[Number(i)] ?? '').trim();
}

/** A long reply in phone-sized pieces, split between paragraphs (then lines) where possible. */
export function pieces(text: string, max = 3500): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const end =
      [window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf(' ')].find(
        (at) => at > max / 2,
      ) ?? max;
    out.push(rest.slice(0, end).trimEnd());
    rest = rest.slice(end).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}
