/**
 * License and safety audit — fails (exit 1) if anything is off:
 *   - every third-party file is CC0-1.0 or MIT, pinned by sha256, from an allowed source
 *   - nothing from sources whose licenses forbid redistribution
 *   - every shipped asset traces back to the manifest; MIT license texts ship with them
 *   - ASSETS.md credits every source
 *   - the code never talks to the Anthropic API directly or touches CLI login files
 *     (outside the policy that blocks agents from them)
 *
 *   pnpm assets:check
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { REPO_ROOT } from '../packages/runtime/src/index.ts';

const ALLOWED = new Set(['CC0-1.0', 'MIT']);
const DENY = /mixamo|reallusion|character.?creator|avaturn|limezu|readyplayer|sketchfab|turbosquid|cgtrader/i;
const problems: string[] = [];
const fail = (msg: string) => problems.push(msg);

const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'assets-src/assets.manifest.json'), 'utf8')) as {
  textures: { items: Array<{ id: string }> };
  hdris: { items: Array<{ id: string }> };
  models: { items: Array<{ id: string }> };
  rocketbox: { avatars: string[]; license: string };
};
const lock = JSON.parse(readFileSync(join(REPO_ROOT, 'assets-src/assets.lock.json'), 'utf8')) as Array<{
  path: string;
  sha256: string;
  url: string;
  license: string;
}>;

// 1. Every pinned file: allowed license, allowed source, checksum (when cached).
const cache = join(REPO_ROOT, 'assets-src/cache');
let verified = 0;
for (const e of lock) {
  if (!ALLOWED.has(e.license)) fail(`${e.path}: license ${e.license} is not CC0-1.0 or MIT`);
  if (DENY.test(e.url) || DENY.test(e.path))
    fail(`${e.path}: comes from a source whose license forbids redistribution`);
  if (!/^[0-9a-f]{64}$/.test(e.sha256)) fail(`${e.path}: missing sha256`);
  const file = join(cache, e.path);
  if (existsSync(file)) {
    const sha = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (sha !== e.sha256) fail(`${e.path}: checksum does not match the lock`);
    else verified++;
  }
}

// 2. Shipped assets trace back to the manifest.
const shipped = join(REPO_ROOT, 'apps/web/public/assets');
const avatars = new Set(manifest.rocketbox.avatars.map((a) => a.split('/').at(-1)));
const hdris = new Set(manifest.hdris.items.map((h) => h.id));
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
for (const file of walk(shipped)) {
  const rel = relative(shipped, file);
  const [folder, name = ''] = rel.split('/');
  if (name.startsWith('.')) continue;
  if (folder === 'avatars') {
    const id = name.replace(/\.(glb|meta\.json|png)$/, '');
    // Derived looks (<ManifestAvatar>_<Variant>, e.g. Business_Male_04_Strong) are modified Rocketbox.
    const base = id.replace(/_[A-Z][A-Za-z]*$/, '');
    if (name !== 'index.json' && !avatars.has(id) && !(base !== id && avatars.has(base)))
      fail(`shipped ${rel}: not a Rocketbox avatar in the manifest`);
  } else if (folder === 'hdri') {
    if (![...hdris].some((h) => name.startsWith(h))) fail(`shipped ${rel}: HDRI not in the manifest`);
  } else if (folder === 'world') {
    // The office built by scripts/build-world.ts: its shell, its furniture, and the decorations
    // that load after the office shows.
    if (!/^(shell|furniture|decor)\.glb$/.test(name)) fail(`shipped ${rel}: unexpected world file`);
  } else if (folder === 'basis') {
    // The decoder three's KTX2Loader needs for the models' compressed textures (Basis Universal,
    // Apache-2.0, copied from three/examples/jsm/libs/basis).
    if (!/^basis_transcoder\.(js|wasm)$/.test(name)) fail(`shipped ${rel}: unexpected decoder file`);
  } else if (folder !== 'licenses') {
    fail(`shipped ${rel}: unknown asset folder`);
  }
  if (DENY.test(rel)) fail(`shipped ${rel}: name points at a forbidden source`);
}
if (
  lock.some((e) => e.license === 'MIT') &&
  !existsSync(join(shipped, 'licenses/Microsoft-Rocketbox-LICENSE.md'))
) {
  fail('MIT assets ship without their license text (licenses/Microsoft-Rocketbox-LICENSE.md)');
}

// 3. ASSETS.md credits every source.
const credits = readFileSync(join(REPO_ROOT, 'ASSETS.md'), 'utf8');
for (const source of ['ambientCG', 'Poly Haven', 'Rocketbox']) {
  if (!credits.includes(source)) fail(`ASSETS.md does not credit ${source}`);
}
for (const id of [...manifest.textures.items, ...manifest.models.items, ...manifest.hdris.items].map(
  (i) => i.id,
)) {
  if (!credits.includes(id)) fail(`ASSETS.md does not list ${id}`);
}

// 4. Code: never the Anthropic API directly; login files only in the policy that blocks them.
const CODE_DIRS = ['apps', 'packages', 'scripts'];
const POLICY_FILES = new Set([
  'apps/daemon/src/policy.ts',
  'apps/daemon/src/policy.test.ts',
  'scripts/check-assets.ts',
  // Plants a login file next to Claude Code's notes to prove the importer leaves it unread.
  'apps/daemon/src/importer/chats.test.ts',
]);
for (const d of CODE_DIRS) {
  for (const file of walk(join(REPO_ROOT, d))) {
    const rel = relative(REPO_ROOT, file);
    if (!/\.(ts|tsx|mjs|js|py)$/.test(rel) || rel.includes('node_modules') || rel.includes('/dist/'))
      continue;
    const text = readFileSync(file, 'utf8');
    if (/api\.anthropic\.com/.test(text) && rel !== 'scripts/check-assets.ts') {
      fail(`${rel}: talks to api.anthropic.com — agents must go through the official CLI`);
    }
    if (/\.credentials\.json|codex\/auth\.json|['"/]auth\.json/.test(text) && !POLICY_FILES.has(rel)) {
      fail(`${rel}: mentions a CLI login file — Offivelle Bots never reads them`);
    }
  }
}

if (problems.length) {
  console.error(`✘ ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `✔ ${lock.length} third-party files: CC0-1.0/MIT only, pinned${verified ? ` (${verified} checksums verified)` : ''}; shipped assets trace to the manifest; credits complete; no direct API or login-file access.`,
);
