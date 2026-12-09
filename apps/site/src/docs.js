// The docs' search: the index (/docs/search.json) is read once, and everything happens on this
// page — no search service, nothing about what you type leaves your computer.
(() => {
  const box = document.querySelector('[data-docs-search]');
  const list = document.querySelector('.docs-results');
  if (!box || !list) return;
  let index = null;
  const load = () => {
    if (!index)
      index = fetch('/docs/search.json')
        .then((r) => r.json())
        .catch(() => []);
    return index;
  };
  const esc = (s) =>
    s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  /** A page's score for these words: in the title counts most, then a part's name, then the text. */
  const score = (page, words) => {
    let total = 0;
    const title = page.t.toLowerCase();
    const parts = page.h.join(' ').toLowerCase();
    const text = page.x.toLowerCase();
    for (const w of words) {
      const inTitle = title.includes(w) ? 8 : 0;
      const inParts = parts.includes(w) ? 4 : 0;
      const inText = text.split(w).length - 1;
      if (!inTitle && !inParts && !inText) return 0;
      total += inTitle + inParts + Math.min(inText, 5);
    }
    return total;
  };
  /** A few words around the first place the text says it. */
  const around = (text, word) => {
    const at = text.toLowerCase().indexOf(word);
    if (at < 0) return text.slice(0, 120);
    const start = Math.max(0, at - 50);
    return `${start > 0 ? '…' : ''}${text.slice(start, at + 90)}…`;
  };
  let timer = 0;
  box.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const words = box.value
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length > 1);
      if (!words.length) {
        list.hidden = true;
        list.innerHTML = '';
        return;
      }
      const pages = await load();
      const found = pages
        .map((p) => ({ p, s: score(p, words) }))
        .filter((r) => r.s > 0)
        .sort((a, b) => b.s - a.s)
        .slice(0, 8);
      list.innerHTML = found.length
        ? found
            .map(
              ({ p }) =>
                `<li><a href="${esc(p.u)}"><strong>${esc(p.t)}</strong><small>${esc(p.s)}</small><span>${esc(around(p.x, words[0]))}</span></a></li>`,
            )
            .join('')
        : '<li class="none">Nothing found. Try other words.</li>';
      list.hidden = false;
    }, 120);
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      box.value = '';
      list.hidden = true;
    }
  });
})();
