/**
 * Brand logos for the apps, AI brains and connectors Offivelle Bots works with:
 * `pnpm tsx scripts/brand-icons.ts` → apps/web/src/ui/brands.generated.ts.
 *
 * Sources (downloaded at pinned versions, nothing added to the app's dependencies):
 *   - Gilbarbara's logos (@iconify-json/logos, CC0-1.0): full-color logos — the default.
 *   - Simple Icons (CC0-1.0): one-color marks in the brand's color, where only a wordmark exists
 *     elsewhere; also the one-color "mono" versions used on dark glass.
 *   - LobeHub Icons (@lobehub/icons-static-svg, MIT): one-color AI marks (OpenAI, Codex).
 *   - svgl (MIT): Ollama, light and dark.
 *   - Composio's own website: its logo.
 * The logos are trademarks of their owners, used unmodified only to show which service is meant.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../packages/runtime/src/index.ts';

const VERSIONS = {
  logos: '@iconify-json/logos@1.2.15',
  simple: 'simple-icons@16.34.0',
  lobe: '@lobehub/icons-static-svg@1.95.1',
};
const SVGL = 'https://svgl.app/library';
const COMPOSIO = 'https://composio.dev/logos/composio-black.svg';

const work = mkdtempSync(join(tmpdir(), 'brand-icons-'));
function unpack(spec: string): string {
  const file = execFileSync('npm', ['pack', spec, '--silent'], { cwd: work, encoding: 'utf8' }).trim();
  const dir = join(work, file.replace(/\.tgz$/, ''));
  execFileSync('mkdir', ['-p', dir]);
  execFileSync('tar', ['-xzf', join(work, file), '-C', dir]);
  return join(dir, 'package');
}
async function download(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.text();
}

const logosDir = unpack(VERSIONS.logos);
const simpleDir = unpack(VERSIONS.simple);
const lobeDir = unpack(VERSIONS.lobe);
const logos = JSON.parse(readFileSync(join(logosDir, 'icons.json'), 'utf8')) as {
  width: number;
  height: number;
  icons: Record<string, { body: string; width?: number; height?: number }>;
};
const simpleData = JSON.parse(readFileSync(join(simpleDir, 'data', 'simple-icons.json'), 'utf8')) as
  | { slug?: string; title: string; hex: string }[]
  | { icons: { slug?: string; title: string; hex: string }[] };
const simpleList = Array.isArray(simpleData) ? simpleData : simpleData.icons;

const tidy = (svg: string) =>
  svg
    .replace(/<\?xml[^>]*>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<title>[^<]*<\/title>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/> </g, '><')
    .trim();

/** A full-color logo from Gilbarbara's set. */
function logo(name: string): string {
  const icon = logos.icons[name];
  if (!icon) throw new Error(`logos: no ${name}`);
  const w = icon.width ?? logos.width;
  const h = icon.height ?? logos.height;
  return tidy(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${icon.body}</svg>`);
}

/** A Simple Icons mark, in the brand's color (or `color`). */
function simple(slug: string, color?: string): string {
  const raw = readFileSync(join(simpleDir, 'icons', `${slug}.svg`), 'utf8');
  const entry = simpleList.find(
    (i) =>
      (i.slug ??
        i.title
          .toLowerCase()
          .replace(/\+/g, 'plus')
          .replace(/\./g, 'dot')
          .replace(/&/g, 'and')
          .replace(/[^a-z0-9]/g, '')) === slug,
  );
  const fill = color ?? `#${entry?.hex ?? '000000'}`;
  return tidy(raw.replace(/ role="img"/, '').replace('<path ', `<path fill="${fill}" `));
}

/** A LobeHub one-color mark. */
function lobe(name: string, color = '#000'): string {
  const raw = readFileSync(join(lobeDir, 'icons', `${name}.svg`), 'utf8');
  return tidy(
    raw
      .replace(/ fill="currentColor"/, ` fill="${color}"`)
      .replace(/ (height|width)="1em"/g, '')
      .replace(/ style="[^"]*"/, ''),
  );
}

const ollamaLight = tidy(await download(`${SVGL}/ollama_light.svg`));
const ollamaDark = tidy(await download(`${SVGL}/ollama_dark.svg`));
const composio = tidy(await download(COMPOSIO));

interface Art {
  name: string;
  /** Full-color logo (light backgrounds). */
  light: string;
  /** For dark glass, when the light logo is (nearly) black. */
  dark?: string;
  /** One color, used as a mask in the text color. */
  mono?: string;
}

/** Every brand Offivelle Bots shows, by the id the app uses. */
const BRANDS: Record<string, Art> = {
  // AI brains
  claude: { name: 'Claude', light: logo('claude-icon'), mono: simple('claude', '#000') },
  chatgpt: { name: 'ChatGPT', light: lobe('openai'), dark: lobe('openai', '#fff'), mono: lobe('openai') },
  codex: { name: 'Codex', light: logo('codex'), dark: logo('codex-dark'), mono: lobe('codex') },
  ollama: { name: 'Ollama', light: ollamaLight, dark: ollamaDark, mono: simple('ollama', '#000') },
  // Apps & connectors (apps/daemon/src/connectors/catalog.ts ids)
  telegram: { name: 'Telegram', light: logo('telegram') },
  gmail: { name: 'Gmail', light: logo('google-gmail') },
  icloud: { name: 'iCloud', light: simple('icloud') },
  notion: { name: 'Notion', light: logo('notion-icon') },
  linear: { name: 'Linear', light: logo('linear-icon'), dark: simple('linear', '#fff') },
  atlassian: { name: 'Atlassian', light: logo('atlassian') },
  airtable: { name: 'Airtable', light: logo('airtable') },
  todoist: { name: 'Todoist', light: logo('todoist-icon') },
  calendly: { name: 'Calendly', light: simple('calendly') },
  monday: { name: 'monday.com', light: logo('monday-icon') },
  intercom: { name: 'Intercom', light: logo('intercom-icon') },
  stripe: { name: 'Stripe', light: simple('stripe') },
  paypal: { name: 'PayPal', light: logo('paypal'), dark: simple('paypal', '#fff') },
  square: { name: 'Square', light: logo('square'), dark: simple('square', '#fff') },
  shopify: { name: 'Shopify', light: logo('shopify') },
  slack: { name: 'Slack', light: logo('slack-icon') },
  wix: { name: 'Wix', light: simple('wix', '#000'), dark: simple('wix', '#fff') },
  webflow: { name: 'Webflow', light: simple('webflow') },
  github: { name: 'GitHub', light: logo('github-icon'), dark: simple('github', '#fff') },
  sentry: { name: 'Sentry', light: logo('sentry-icon'), dark: simple('sentry', '#fff') },
  cloudflare: { name: 'Cloudflare', light: logo('cloudflare-icon') },
  supabase: { name: 'Supabase', light: logo('supabase-icon') },
  netlify: { name: 'Netlify', light: logo('netlify-icon'), dark: simple('netlify') },
  huggingface: { name: 'Hugging Face', light: logo('hugging-face-icon') },
  zapier: { name: 'Zapier', light: logo('zapier-icon') },
  composio: { name: 'Composio', light: composio, dark: composio.replace(/black/g, 'white') },
  playwright: { name: 'Playwright', light: logo('playwright') },
  mcp: {
    name: 'Model Context Protocol',
    light: logo('model-context-protocol-icon'),
    dark: simple('modelcontextprotocol', '#fff'),
  },
  // Elsewhere in the app
  obsidian: { name: 'Obsidian', light: logo('obsidian-icon') },
  tailscale: { name: 'Tailscale', light: simple('tailscale', '#000'), dark: simple('tailscale', '#fff') },
};

const ids = Object.keys(BRANDS);
const out = `/* Generated by scripts/brand-icons.ts — do not edit. Brand logos are trademarks of their owners,
 * shown unmodified only to say which service is meant. Sources and licenses: ASSETS.md. */

export type BrandId = ${ids.map((id) => `'${id}'`).join(' | ')};

export interface BrandArt {
  name: string;
  /** Full-color logo for light backgrounds (an SVG document). */
  light: string;
  /** For dark glass, when the light logo is (nearly) black. */
  dark?: string;
  /** One color, used as a mask in the text color. */
  mono?: string;
}

export const BRAND_ART: Record<BrandId, BrandArt> = ${JSON.stringify(BRANDS, null, 2)};
`;
const file = join(REPO_ROOT, 'apps/web/src/ui/brands.generated.ts');
writeFileSync(file, out);
console.log(`wrote ${ids.length} brands → ${file} (${Math.round(out.length / 1024)} KB)`);
