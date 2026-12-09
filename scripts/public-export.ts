/**
 * A clean copy of the project for the public repository.
 *
 *   pnpm public:export <empty folder>     makes the copy and checks it
 *   pnpm public:export --check            checks only (in a throwaway folder), for CI or a quick look
 *
 * The copy is what `git archive` gives for the newest commit: only files that are committed,
 * without the ones marked `export-ignore` in .gitattributes (internal research, launch drafts,
 * early screenshots, research notes). No history comes along: the public repository starts with
 * one first commit, made by hand under a no-reply author (see the end of the output).
 *
 * Then it reads every text file of the copy and stops with an error if it finds something that
 * must not be published: a private email address, a home folder path, a session link, or
 * anything shaped like a key. Mentions of the old repository address are listed (not an error):
 * they are changed when the code moves.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { REPO_ROOT } from '../packages/runtime/src/index.ts';

/** Names and values that are made up on purpose (examples in guides, stand-ins in tests). */
const MADE_UP_PEOPLE = /^(me|you|jo|sara|dana|name|someone|johnappleseed)@/i;
const MADE_UP_KEY = /abcdefgh|AAAAAAAA|0123456789|-test-/;

const NEVER: Array<{ what: string; find: RegExp; unless?: (hit: string, line: string) => boolean }> = [
  {
    what: 'a private email address',
    find: /[\w.+-]+@(gmail|icloud|yahoo|hotmail|outlook|proton|protonmail|me)\.[a-z.]+/i,
    unless: (hit) => MADE_UP_PEOPLE.test(hit),
  },
  {
    what: 'a home folder path',
    find: /\/Users\/(?!x\/|me\/|you\/|dana\/|runner\/|Public\/|<)[a-z][\w.-]*\//i,
  },
  { what: 'a Claude session link', find: /claude\.ai\/code\/session_/i },
  {
    what: 'a private key',
    find: /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/,
    // (A test that checks keys are caught writes the first line of one, and nothing after it.)
    unless: (_hit, line) => /PRIVATE KEY-----(\\n|['"`])/.test(line),
  },
  {
    what: 'something shaped like an API key',
    find: /\b(sk-ant-[\w-]{20,}|sk-[A-Za-z0-9]{32,}|ghp_[A-Za-z0-9]{30,}|xox[bp]-[\w-]{20,})/,
    unless: (hit) => MADE_UP_KEY.test(hit),
  },
];
// The private repository this copy is made from is named "Offivelle", under a personal account:
// any github.com/<someone>/Offivelle address still in the code is that old address.
const OLD_ADDRESS = /github\.com\/[\w.-]+\/Offivelle(?![\w-])/g;
const TEXT =
  /\.(ts|tsx|js|mjs|cjs|json|md|html|css|yml|yaml|toml|txt|sh|ps1|swift|py|svg|plist|gitignore|gitattributes|dockerignore)$|(^|\/)(Dockerfile|LICENSE|NOTICE)$/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.error('Give an empty folder for the copy, or --check.');
    process.exit(2);
  }
  const checking = arg === '--check';
  const out = checking ? mkdtempSync(join(tmpdir(), 'offivelle-public-')) : arg;
  if (!checking) {
    if (existsSync(out) && readdirSync(out).length > 0) {
      console.error(`${out} is not empty. Give a new or empty folder.`);
      process.exit(2);
    }
    mkdirSync(out, { recursive: true });
  }
  try {
    // Only what is committed, minus what .gitattributes marks export-ignore.
    const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
    if (dirty)
      console.log('Note: there are changes that are not committed; the copy is of the last commit.\n');
    const archive = join(out, '.export.tar');
    execFileSync('git', ['archive', '--worktree-attributes', '--format=tar', '-o', archive, 'HEAD'], {
      cwd: REPO_ROOT,
    });
    execFileSync('tar', ['-xf', archive, '-C', out]);
    rmSync(archive);

    const all = files(out);
    const bad: string[] = [];
    const old: string[] = [];
    let read = 0;
    for (const file of all) {
      const name = relative(out, file);
      if (!TEXT.test(name) || name === 'pnpm-lock.yaml' || statSync(file).size > 2_000_000) continue;
      const lines = readFileSync(file, 'utf8').split('\n');
      read += 1;
      lines.forEach((line, i) => {
        for (const { what, find, unless } of NEVER) {
          const hit = find.exec(line)?.[0];
          if (hit && !unless?.(hit, line))
            bad.push(`${name}:${i + 1}  ${what}: ${line.trim().slice(0, 120)}`);
        }
        if (OLD_ADDRESS.test(line)) old.push(`${name}:${i + 1}`);
        OLD_ADDRESS.lastIndex = 0;
      });
    }
    const top = [...new Set(all.map((f) => relative(out, f).split('/')[0]))].sort();
    console.log(`${all.length} files (${read} text files read). At the top: ${top.join(', ')}`);
    for (const must of [
      'LICENSE',
      'NOTICE',
      'README.md',
      'CONTRIBUTING.md',
      'SECURITY.md',
      'docs/privacy.md',
    ]) {
      if (!existsSync(join(out, must))) bad.push(`${must} is missing from the copy`);
    }
    for (const mustNot of [
      'CLAUDE.md',
      'research',
      'graphify-out',
      '.remember',
      'docs/shots',
      'docs/compare-notes',
      'docs/bugs',
      'launch/show-hn.md',
      'launch/github',
    ]) {
      if (existsSync(join(out, mustNot))) bad.push(`${mustNot} is in the copy and must not be`);
    }
    if (old.length > 0) {
      console.log(
        `\nThe old repository address is in ${old.length} places (change them when the code moves):`,
      );
      for (const line of old) console.log(`  ${line}`);
    }
    if (bad.length > 0) {
      console.log(`\n✗ ${bad.length} things must not be published:`);
      for (const line of bad) console.log(`  ${line}`);
      process.exit(1);
    }
    console.log('\n✓ Nothing private found.');
    if (!checking) {
      console.log(
        `\nThe copy is in ${out}. To make it the public repository's first commit:\n` +
          `  cd "${out}"\n  git init -b main\n  git add -A\n` +
          '  git -c user.name="Offivelle" -c user.email="<the no-reply address GitHub gives the account>" commit -m "Offivelle Bots, open source"\n' +
          '  git remote add origin https://github.com/offivelle/bots.git\n  git push -u origin main',
      );
    }
  } finally {
    if (checking) rmSync(out, { recursive: true, force: true });
  }
}

main();
