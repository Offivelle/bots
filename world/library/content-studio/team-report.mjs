// A team's weekly report, made with no AI: what the team delivered in the last 7 days,
// read from the company vault (Deliverables/ and Journal/). Prints Markdown.
//   node team-report.mjs --department marketing --title "Weekly content report"
import fs from 'node:fs';
import path from 'node:path';

const arg = (name, fallback = '') => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const DEPT = arg('department').toLowerCase();
const TITLE = arg('title', 'Weekly team report');
const VAULT = process.env.OFFIVELLE_VAULT ?? process.env.MYWORLD_VAULT;
if (!VAULT || !fs.existsSync(VAULT)) {
  console.log(`# ${TITLE}\n\nThe company vault was not found, so there is nothing to report.`);
  process.exit(1);
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = new Date();
const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7);
const FROM = ymd(from);
const TO = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1));
const inWeek = (d) => d >= FROM && d <= TO;
const read = (p) => {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return '';
  }
};
const field = (text, key) => (text.match(new RegExp(`^${key}:\\s*"?([^"\\n]*)"?`, 'm')) || [])[1] || '';

// Deliverables: front matter says who, which department and when.
const delivered = [];
const walk = (dir) => {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.md')) {
      const text = read(p);
      if (field(text, 'type') !== 'deliverable') continue;
      const date = field(text, 'date');
      const dept = field(text, 'department').toLowerCase();
      if (!date || !inWeek(date)) continue;
      if (DEPT && !dept.includes(DEPT)) continue;
      const title = (text.match(/^#\s+(.+)$/m) || [])[1] || e.name.replace(/\.md$/, '');
      delivered.push({ date, who: field(text, 'agent') || 'someone', title, note: path.relative(VAULT, p).replace(/\.md$/, '') });
    }
  }
};
walk(path.join(VAULT, 'Deliverables'));
delivered.sort((a, b) => a.date.localeCompare(b.date));

const people = [...new Set(delivered.map((d) => d.who))];
const out = [`# ${TITLE}: ${FROM} – ${TO}`, ''];
out.push(`**${delivered.length} delivered${people.length ? ` by ${people.join(', ')}` : ''}.**`, '');
out.push('## Delivered');
if (delivered.length === 0) out.push('- Nothing this week.');
for (const d of delivered) out.push(`- ${d.date} · ${d.who}: [[${d.note}|${d.title}]]`);
out.push('', '_Made by a script (no AI) from the company vault._');
console.log(out.join('\n'));
