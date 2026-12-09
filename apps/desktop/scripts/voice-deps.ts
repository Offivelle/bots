/**
 * FluidAudio (Apache-2.0), the on-device speech library the voice helper is built on, made ready
 * for SwiftPM without it ever going to GitHub itself: SwiftPM's own download of FluidAudio's one
 * prebuilt binary asks the macOS keychain for github.com credentials (a password prompt for the
 * owner). Instead: a shallow clone of the pinned release with credential helpers off, the binary
 * over plain HTTPS checked against its published checksum, and the package pointed at that copy.
 *
 * `pnpm --filter @offivelle/desktop exec tsx scripts/voice-deps.ts` runs it alone; bundle.ts calls it.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FLUIDAUDIO = {
  repo: 'https://github.com/FluidInference/FluidAudio.git',
  tag: 'v0.17.5',
  commit: '0b1f46289fe27d95b5e66ad8be46e64f5ee02ae7',
  nemo: {
    url: 'https://github.com/FluidInference/text-processing-rs/releases/download/v0.3.1/NemoTextProcessing.xcframework.zip',
    sha256: '5fa8c10d4ec26c1bb2413125f351a7222a4c68a23b74476680fbada7e26fc6aa',
  },
};

const here = dirname(fileURLToPath(import.meta.url));
export const voicePackage = join(here, '..', 'native', 'voice');
const deps = join(voicePackage, '.deps');
const target = join(deps, 'FluidAudio');

/** No credential helper, no terminal prompt, no askpass: a public clone needs none of them. */
const quietGit = (args: string[], cwd?: string) =>
  execFileSync(
    'git',
    ['-c', 'credential.helper=', '-c', 'core.askPass=', '-c', 'advice.detachedHead=false', ...args],
    {
      cwd,
      stdio: ['ignore', 'pipe', 'inherit'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '' },
    },
  )
    .toString()
    .trim();

export async function ensureFluidAudio(): Promise<string> {
  const stamp = join(target, '.offivelle-ready');
  if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === FLUIDAUDIO.commit) return target;
  rmSync(target, { recursive: true, force: true });
  mkdirSync(deps, { recursive: true });
  quietGit(['clone', '--quiet', '--depth', '1', '--branch', FLUIDAUDIO.tag, FLUIDAUDIO.repo, target]);
  const head = quietGit(['rev-parse', 'HEAD'], target);
  if (head !== FLUIDAUDIO.commit)
    throw new Error(`FluidAudio ${FLUIDAUDIO.tag} is ${head}, expected ${FLUIDAUDIO.commit}`);

  const res = await fetch(FLUIDAUDIO.nemo.url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`couldn't download NemoTextProcessing (${res.status})`);
  const zip = Buffer.from(await res.arrayBuffer());
  const sum = createHash('sha256').update(zip).digest('hex');
  if (sum !== FLUIDAUDIO.nemo.sha256) throw new Error(`NemoTextProcessing checksum mismatch (${sum})`);
  const zipFile = join(deps, 'NemoTextProcessing.xcframework.zip');
  writeFileSync(zipFile, zip);
  mkdirSync(join(target, 'Binaries'), { recursive: true });
  execFileSync('ditto', ['-x', '-k', zipFile, join(target, 'Binaries')], { stdio: 'inherit' });
  rmSync(zipFile, { force: true });

  // The package names the binary by URL (SwiftPM would fetch it); point it at the local copy.
  for (const manifest of ['Package.swift', 'Package@swift-6.2.swift']) {
    const file = join(target, manifest);
    if (!existsSync(file)) continue;
    const before = readFileSync(file, 'utf8');
    const after = before.replace(
      /\.binaryTarget\(\s*name: "NemoTextProcessing",\s*url:[\s\S]*?checksum: "[0-9a-f]+"\s*\)/,
      '.binaryTarget(name: "NemoTextProcessing", path: "Binaries/NemoTextProcessing.xcframework")',
    );
    if (after === before) throw new Error(`couldn't point ${manifest} at the local NemoTextProcessing`);
    writeFileSync(file, after);
  }
  writeFileSync(stamp, `${FLUIDAUDIO.commit}\n`);
  return target;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`FluidAudio ready at ${await ensureFluidAudio()}`);
}
