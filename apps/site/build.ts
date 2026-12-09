/**
 * Builds Offivelle Bots' website — `pnpm site:build` → apps/site/dist (plain static files).
 *
 * The pages in src/ share a head, nav and footer (<!--head-->, <!--nav-->, <!--footer-->) and read
 * site.config.json (or SITE_* environment variables, e.g. in CI):
 *   url        the site's address, e.g. https://offivelle.com (links in previews)
 *   downloads  the downloads host's root (the R2 bucket release.yml publishes to: latest-mac.yml,
 *              and the stable DMGs under /download/), e.g. https://downloads.offivelle.com
 *   demo       the web demo (pnpm demo:build), e.g. https://demo.offivelle.com
 *   github     the public repository, once it is public
 *   email      a contact address
 *   windows, linux  "yes" once the downloads host has that system's files (release.yml puts them
 *              there); until then the download page says that version is being tested
 *   cluster    "yes" once the website offers Offivelle Cluster's installer at <url>/cluster/ (deploy.ts
 *              puts it there); until then, and in a build with no such files and no "yes", its page
 *              says it is being built
 *   clusterDocs  Offivelle Cluster's documentation (its repository's docs for now)
 * An empty value hides what needs it: <!--if:downloads-->…<!--else-->…<!--end-->.
 *
 * The home page is the live office: the app's own world code (apps/web/src/site, built by Vite in
 * its "site" mode into dist/office) and the world files it shows (office-assets.ts → dist/assets).
 * Its still pictures (public/media/scene-*.webp) come from `pnpm site:stills`.
 */
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { clusterFiles } from './cluster-files.ts';
import { type CompareData, comparePages } from './compare.ts';
import { searchIndex, writeDocs } from './docs.ts';
import { markdown } from './markdown.ts';
import { officeAssets, SITE_SKY } from './office-assets.ts';

const ROOT = import.meta.dirname;
const REPO = join(ROOT, '../..');
/** The one-command install (`curl -fsSL <url>/install | sh`), published with the site. */
const INSTALL = join(ROOT, '../../scripts/install/install.sh');
/** Offivelle Cluster's install files, published at <url>/cluster/ (cluster-files.ts). */
const CLUSTER_DIR = process.env.SITE_CLUSTER_DIR;
const SRC = join(ROOT, 'src');
const OUT = join(ROOT, 'dist');

/**
 * The site's top-level pages, in this order in the nav (top of every page) and the footer. A new
 * page (Community, Marketplace…) is one line here plus its src/<name>.html.
 */
const PAGES: Array<{ href: string; label: string; nav?: boolean; footer?: boolean }> = [
  { href: 'bots.html', label: 'Offivelle Bots', nav: true },
  { href: 'bots.html#ceo', label: 'How it works', nav: true },
  { href: 'compare.html', label: 'Compare', nav: true, footer: true },
  { href: 'docs/index.html', label: 'Docs', nav: true, footer: true },
  { href: 'help.html', label: 'Help', nav: true, footer: true },
  { href: 'whats-new.html', label: 'What’s new', footer: true },
  { href: 'security.html', label: 'Security', footer: true },
  { href: 'privacy.html', label: 'Privacy', footer: true },
  { href: 'terms.html', label: 'Terms', footer: true },
  { href: 'contact.html', label: 'Contact', footer: true },
];

/** The Offivelle family (products.json): the start page shows one card for each. */
interface Product {
  id: string;
  name: string;
  page: string;
  line: string;
  points: string[];
  ready: boolean;
  button: string;
}
const products = (JSON.parse(readFileSync(join(ROOT, 'products.json'), 'utf8')) as { products: Product[] })
  .products;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const productCards = products
  .map(
    (p) => `<a class="product${p.ready ? '' : ' soon'}" href="${p.page}">
          <h2>${esc(p.name)}</h2>
          <p>${esc(p.line)}</p>
          ${p.points.length ? `<ul>${p.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          <span class="btn ${p.ready ? 'gold' : ''} small">${esc(p.button)}</span>
          ${p.ready ? '' : '<span class="product-state">Being built</span>'}
        </a>`,
  )
  .join('\n        ');

type Config = Record<
  'url' | 'downloads' | 'demo' | 'github' | 'email' | 'windows' | 'linux' | 'cluster' | 'clusterDocs',
  string
>;
const file = JSON.parse(readFileSync(join(ROOT, 'site.config.json'), 'utf8')) as Partial<Config> &
  Record<'url' | 'downloads' | 'demo' | 'github' | 'email', string>;
const config: Config & { year: string; install: string; clusterInstall: string } = {
  url: (process.env.SITE_URL ?? file.url).replace(/\/$/, ''),
  downloads: (process.env.SITE_DOWNLOADS ?? file.downloads).replace(/\/$/, ''),
  demo: process.env.SITE_DEMO ?? file.demo,
  github: (process.env.SITE_GITHUB ?? file.github).replace(/\/$/, ''),
  email: process.env.SITE_EMAIL ?? file.email,
  // "yes" once that system's first release is on the downloads host; empty shows "being tested".
  windows: process.env.SITE_WINDOWS ?? file.windows ?? '',
  linux: process.env.SITE_LINUX ?? file.linux ?? '',
  // "yes" once the website offers Offivelle Cluster's installer (deploy.ts keeps it there).
  cluster: process.env.SITE_CLUSTER ?? file.cluster ?? '',
  // Offivelle Cluster's documentation (its repository's docs for now); empty hides the link.
  clusterDocs: process.env.SITE_CLUSTER_DOCS ?? file.clusterDocs ?? '',
  year: String(new Date().getFullYear()),
  install: '',
  clusterInstall: '',
};
config.install = config.downloads && existsSync(INSTALL) ? 'yes' : '';
const cluster = clusterFiles(CLUSTER_DIR);
// The install line shows when this build holds the installer, or when the website is said to offer
// it (a preview build holds no such files; `pnpm site:deploy` never publishes without them).
config.clusterInstall = cluster.length || config.cluster === 'yes' ? 'yes' : '';

const part = (name: string) => readFileSync(join(SRC, `_${name}.html`), 'utf8');

/** <!--if:key-->yes<!--else-->no<!--end--> (no nesting of the same kind), then {{key}}. */
export function render(html: string, values: Record<string, string>): string {
  let out = html;
  const block = /<!--if:(\w+)-->((?:(?!<!--if:)[\s\S])*?)(?:<!--else-->((?:(?!<!--if:)[\s\S])*?))?<!--end-->/;
  for (let m = block.exec(out); m; m = block.exec(out)) {
    const [whole, key = '', yes = '', no = ''] = m;
    out = out.replace(whole, values[key] ? yes : no);
  }
  return out.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? '');
}

/** The nav's (or footer's) links; the page they are on is marked for screen readers. */
function links(name: string, where: 'nav' | 'footer'): string {
  return PAGES.filter((p) => p[where])
    .map((p) => {
      const here = p.href === name ? ' aria-current="page"' : '';
      return `<a href="${p.href}"${here}>${p.label}</a>`;
    })
    .join('\n      ');
}

const page = (html: string, name: string, extra: Record<string, string> = {}) =>
  render(
    html
      .replace('<!--head-->', part('head'))
      .replace('<!--nav-->', part('nav'))
      .replace('<!--footer-->', part('footer')),
    { ...config, navLinks: links(name, 'nav'), footerLinks: links(name, 'footer'), ...extra },
  );

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// The live office: Vite builds apps/web/src/site/page.ts (and the 3D office it loads) into dist/office.
const office = join(OUT, 'office');
execFileSync(
  'pnpm',
  [
    '--filter',
    '@offivelle/web',
    'exec',
    'vite',
    'build',
    '--mode',
    'site',
    '--outDir',
    office,
    '--emptyOutDir',
  ],
  { cwd: REPO, stdio: ['ignore', 'ignore', 'inherit'] },
);
const manifest = JSON.parse(readFileSync(join(office, '.vite/manifest.json'), 'utf8')) as Record<
  string,
  { file: string; isEntry?: boolean }
>;
const entry = manifest['src/site/page.ts'];
if (!entry) throw new Error('site build: no src/site/page.ts in the Vite manifest');
rmSync(join(office, '.vite'), { recursive: true, force: true });
const assets = await officeAssets(OUT);

// Compare: a link to each product, for the home page's short comparison.
const compare = JSON.parse(readFileSync(join(ROOT, 'compare.json'), 'utf8')) as CompareData;
const home = {
  officeScript: `<script type="module" src="/office/${entry.file}"></script>`,
  people: [...assets.people].map(([id, look]) => `${id}:${look}`).join(' '),
  sky: `/assets/${SITE_SKY}`,
  compareLinks: compare.products
    .map((p) => `<a class="chip" href="vs-${p.id}.html">${p.name}</a>`)
    .join('\n            '),
};

for (const name of readdirSync(SRC)) {
  if (name.startsWith('_')) continue;
  const from = join(SRC, name);
  if (name.endsWith('.html'))
    writeFileSync(
      join(OUT, name),
      page(
        readFileSync(from, 'utf8'),
        name,
        // The Bots page is the live office; the start page lists the family.
        name === 'bots.html'
          ? home
          : name === 'index.html'
            ? { productCards }
            : name === 'privacy.html'
              ? { privacyBody: markdown(readFileSync(join(REPO, 'docs/privacy.md'), 'utf8')).html }
              : {},
      ),
    );
  else copyFileSync(from, join(OUT, name));
}

// Offivelle Bots next to the products people ask about (compare.json, checked facts with sources).
const compared = comparePages(compare);
for (const p of compared) writeFileSync(join(OUT, p.name), page(p.html, p.name));

// The documentation (docs/site): /docs/<product>/<page>.html, a hub, and a search index. Its pages
// sit one folder down, so the shared head, navigation and footer link from the site's root.
const rootLinks = (s: string) => s.replace(/(href|src)="(?!https?:|mailto:|#|\/|data:|\{\{)/g, '$1="/');
const docsWrap = (html: string) =>
  render(
    html
      .replace('<!--head-->', rootLinks(part('head')))
      .replace('<!--nav-->', rootLinks(part('nav')))
      .replace('<!--footer-->', rootLinks(part('footer'))),
    {
      ...config,
      navLinks: rootLinks(links('docs/index.html', 'nav')),
      footerLinks: rootLinks(links('docs/index.html', 'footer')),
    },
  );
const sitePages = new Set([
  ...readdirSync(SRC).filter((n) => n.endsWith('.html') && !n.startsWith('_')),
  ...compared.map((p) => p.name),
  'docs/index.html',
  'docs/bots/index.html',
]);
const bots = writeDocs({
  product: 'bots',
  dir: join(REPO, 'docs/site/bots'),
  out: OUT,
  wrap: docsWrap,
  sitePages,
  imgDir: join(REPO, 'docs/site/img'),
});
writeFileSync(join(OUT, 'docs', 'search.json'), JSON.stringify(searchIndex('bots', bots.pages)));
const clusterCard = config.clusterDocs
  ? `<a class="product" href="${config.clusterDocs}"><h2>Offivelle Cluster</h2><p>Its documentation, in its own repository.</p><span class="btn small">Open</span></a>`
  : '<a class="product soon" href="/cluster.html"><h2>Offivelle Cluster</h2><p>Its documentation comes with its public repository.</p><span class="btn small">About Offivelle Cluster</span></a>';
writeFileSync(
  join(OUT, 'docs', 'index.html'),
  docsWrap(`<!doctype html>
<html lang="en">
  <head>
<!--head-->
    <title>Docs — Offivelle</title>
    <meta name="description" content="How to use the Offivelle apps, step by step, and how they are built." />
    <meta property="og:title" content="Offivelle docs" />
    <meta property="og:url" content="{{url}}/docs/index.html" />
  </head>
  <body>
<!--nav-->
    <main class="page wrap">
      <h1>Docs</h1>
      <p class="section-lead" style="margin-left: 0">How to use the Offivelle apps, step by step, and how they are built.</p>
      <div class="products">
        <a class="product" href="/docs/bots/index.html"><h2>Offivelle Bots</h2><p>${bots.toc.sections.length} sections, ${bots.pages.length} pages: from installing it to building it yourself.</p><span class="btn gold small">Open the Offivelle Bots docs</span></a>
        ${clusterCard}
      </div>
    </main>
<!--footer-->
    <script src="/site.js"></script>
  </body>
</html>
`),
);
if (bots.missing.length)
  console.log(`· docs: ${bots.missing.length} pages not written yet (${bots.missing.join(', ')})`);

if (config.install) {
  const script = readFileSync(INSTALL, 'utf8').replaceAll('@@DOWNLOADS@@', config.downloads);
  for (const name of ['install', 'install.sh']) writeFileSync(join(OUT, name), script);
}
if (CLUSTER_DIR && cluster.length) {
  mkdirSync(join(OUT, 'cluster'), { recursive: true });
  for (const name of cluster) copyFileSync(join(CLUSTER_DIR, name), join(OUT, 'cluster', name));
}

const media = join(ROOT, 'public', 'media');
mkdirSync(join(OUT, 'media'), { recursive: true });
let bytes = 0;
for (const name of readdirSync(media)) {
  copyFileSync(join(media, name), join(OUT, 'media', name));
  bytes += statSync(join(media, name)).size;
}
let code = 0;
for (const name of readdirSync(office)) code += statSync(join(office, name)).size;
console.log(
  `· site → ${OUT} (media ${(bytes / 1e6).toFixed(1)} MB, office code ${(code / 1e6).toFixed(1)} MB, ` +
    `office files ${(assets.bytes / 1e6).toFixed(1)} MB)` +
    `${config.downloads ? '' : ' · downloads: "opening soon"'}${config.demo ? '' : ' · no demo link'}` +
    `${config.clusterInstall && !cluster.length ? ' · without Cluster’s install files (a preview: pnpm site:deploy adds them)' : ''}`,
);
