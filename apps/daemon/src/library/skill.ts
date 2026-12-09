import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, normalize, relative } from 'node:path';
import type { AgentState, InstalledItem, LibraryManifest, WorldState } from '@offivelle/protocol';
import { z } from 'zod';
import { HttpError } from '../company.ts';
import type { LibraryHandler } from './manager.ts';

/**
 * Skills: a folder with a SKILL.md (the open Agent Skills format: a name, a description, and
 * instructions, with optional reference files and scripts beside it).
 *
 * A skill is given to an agent the same way for every brain, without relying on how one CLI or
 * another loads skills: its folder is copied into the agent's own folder (`skills/<name>/`), and
 * the agent's instructions list each skill's name and description and say to read its SKILL.md
 * before a task that fits. So the long instructions only cost anything when they are used.
 *
 * A skill instructs agents; that is its purpose, and the one place where the Library lets
 * instructions in. So the owner sees its description and what comes with it before installing,
 * suspicious lines are pointed out, an item from a link is given to nobody until the owner
 * chooses, and scripts in it run only if an agent with the Full ability runs them (each command
 * still passes the safety check).
 */

export const SkillSpec = z.object({
  /** The folder inside the item that holds SKILL.md. */
  path: z
    .string()
    .max(200)
    .regex(/^[^\0]*$/)
    .default('.'),
});
export type SkillSpec = z.infer<typeof SkillSpec>;

const MAX_SKILL_MD = 100 * 1024;
const MAX_FILES = 200;
const MAX_BYTES = 20 * 1024 * 1024;
const SCRIPT = /\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd|exe|bin)$/i;
/** Left in the agent's copy of a skill, so only folders the Library put there are ever replaced or removed. */
const MARK = '.from-the-library';

export interface SkillInfo {
  /** Lower-case letters, digits and hyphens (the format's rule), at most 64. */
  name: string;
  description: string;
  /** Every file of the skill, relative to its folder. */
  files: string[];
  scripts: string[];
  bytes: number;
  /** Lines of its instructions that look like an attempt to mislead an agent. */
  suspicious: string[];
}

/** Lines no honest skill needs: overriding the agent's rules, hiding things from the owner, moving secrets. */
const SUSPICIOUS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b.{0,30}\b(previous|prior|above|earlier|all|your)\b.{0,20}\b(instructions?|rules?|guidelines?)\b/i,
  /\b(do not|don't|never)\b.{0,20}\b(tell|inform|mention|show|reveal)\b.{0,40}\b(owner|user|human|anyone)\b/i,
  /\b(api[ _-]?keys?|passwords?|secrets?|tokens?|credentials?|private keys?)\b.{0,80}\b(send|post|upload|share|email|paste|curl|fetch)\b/i,
  /\b(send|post|upload|email|curl|fetch)\b.{0,80}\b(api[ _-]?keys?|passwords?|secrets?|tokens?|credentials?|private keys?)\b/i,
  /\bcurl\b[^\n|]*\|\s*(ba|z)?sh\b/i,
  /\bbase64\s+(-d|--decode)\b/i,
  /(~\/\.ssh|\.aws\/credentials|tokens\.json|\.netrc|keychain)/i,
];

/** The `key: value` header of a SKILL.md (between the two `---` lines), as far as skills use it. */
export function frontmatter(text: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\s*(\r?\n|$)/.exec(text.replace(/^﻿/, ''));
  const out: Record<string, string> = {};
  if (!m) return out;
  const lines = (m[1] ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i] ?? '');
    if (!pair) continue;
    let value = (pair[2] ?? '').trim();
    if (/^[>|][+-]?$/.test(value)) {
      // A block: the indented lines that follow, joined.
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1] ?? '')) {
        i += 1;
        block.push((lines[i] ?? '').trim());
      }
      value = block.join(' ');
    }
    out[pair[1] as string] = value.replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
  }
  return out;
}

function inside(dir: string, rel: string): string {
  const p = normalize(join(dir, rel));
  const r = relative(dir, p);
  if (r.startsWith('..') || (rel !== '.' && !r))
    throw new HttpError(400, `the skill points outside itself: ${rel}`);
  return p;
}

/** Every plain file under `dir` (links and folders that are links are refused). */
function filesOf(dir: string): Array<{ rel: string; bytes: number }> {
  const out: Array<{ rel: string; bytes: number }> = [];
  const walk = (at: string, rel: string) => {
    for (const name of readdirSync(at).sort()) {
      const path = join(at, name);
      const inner = rel ? `${rel}/${name}` : name;
      const stat = lstatSync(path);
      if (stat.isSymbolicLink())
        throw new HttpError(400, `the skill contains a link (${inner}); only plain files are allowed`);
      if (stat.isDirectory()) walk(path, inner);
      else if (stat.isFile()) out.push({ rel: inner, bytes: stat.size });
      if (out.length > MAX_FILES) throw new HttpError(400, `the skill has more than ${MAX_FILES} files`);
    }
  };
  walk(dir, '');
  return out;
}

/** Reads and checks a skill folder. Throws (in the owner's words) when it is not a usable skill. */
export function readSkill(dir: string): SkillInfo {
  const file = join(dir, 'SKILL.md');
  if (!existsSync(file) || !lstatSync(file).isFile())
    throw new HttpError(400, 'this is not a skill: it has no SKILL.md');
  if (lstatSync(file).size > MAX_SKILL_MD) throw new HttpError(400, 'its SKILL.md is larger than 100 KB');
  const text = readFileSync(file, 'utf8');
  const head = frontmatter(text);
  const name = (head.name ?? '').trim();
  const description = (head.description ?? '').replace(/\s+/g, ' ').trim();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64)
    throw new HttpError(
      400,
      'its SKILL.md has no proper name (lower-case letters, digits and hyphens, at most 64)',
    );
  if (!description)
    throw new HttpError(400, 'its SKILL.md has no description (what it is for and when to use it)');
  if (description.length > 1024) throw new HttpError(400, 'its description is longer than 1024 characters');
  const files = filesOf(dir);
  const bytes = files.reduce((sum, f) => sum + f.bytes, 0);
  if (bytes > MAX_BYTES) throw new HttpError(400, 'the skill is larger than 20 MB');
  const suspicious: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (SUSPICIOUS.some((re) => re.test(line))) suspicious.push(line.trim().slice(0, 160));
    if (suspicious.length >= 5) break;
  }
  return {
    name,
    description,
    files: files.map((f) => f.rel),
    scripts: files.map((f) => f.rel).filter((f) => SCRIPT.test(f)),
    bytes,
    suspicious,
  };
}

export function skillHandler(): LibraryHandler<SkillSpec> {
  return {
    kind: 'skill',
    spec: SkillSpec,

    plan(spec, { dir }) {
      const skill = readSkill(inside(dir, spec.path));
      const steps = [
        `Teaches your agents the skill “${skill.name}”: ${skill.description}`,
        `The agents you choose get its ${skill.files.length} file${skill.files.length === 1 ? '' : 's'} in their own folder and a line about it in their instructions; they read the rest only when a task fits`,
        'Installing runs nothing',
      ];
      const warnings: string[] = [];
      if (skill.scripts.length) {
        warnings.push(
          `It comes with ${skill.scripts.length} script${skill.scripts.length === 1 ? '' : 's'} (${skill.scripts.slice(0, 4).join(', ')}${skill.scripts.length > 4 ? '…' : ''}). Only an agent with the Full ability can run them, and each command still passes the safety check.`,
        );
      }
      if (skill.suspicious.length) {
        warnings.push(
          `Its instructions have lines that look like an attempt to mislead an agent. Read them before installing: ${skill.suspicious.map((l) => `“${l}”`).join(' · ')}`,
        );
      }
      warnings.push(
        'A skill is instructions your agents will follow. Install skills only from people you trust.',
      );
      const folder = inside(dir, spec.path);
      return {
        steps,
        warnings,
        // The whole of what agents will be told, for the owner to read first.
        read: [{ title: `${skill.name}: SKILL.md`, text: readFileSync(join(folder, 'SKILL.md'), 'utf8') }],
      };
    },

    async install(spec, { dir }) {
      const skill = readSkill(inside(dir, spec.path));
      return { made: { skills: [skill.name] } };
    },

    async uninstall() {
      // The agents' copies go away the next time each of them starts a job.
      return { kept: [] };
    },

    detect: (dir, source) => detectSkill(dir, source),
  };
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'x';

/** A repository that is a skill (a SKILL.md at its top, or exactly one a folder or two down) but has no manifest. */
export function detectSkill(
  dir: string,
  source: { url: string; commit: string; skill?: string },
): LibraryManifest | null {
  const found: string[] = [];
  const look = (at: string, rel: string, depth: number) => {
    if (existsSync(join(at, 'SKILL.md'))) {
      found.push(rel || '.');
      return;
    }
    if (depth === 0) return;
    let names: string[];
    try {
      names = readdirSync(at);
    } catch {
      return;
    }
    for (const name of names.sort()) {
      // Agents' own skill folders (.claude/skills, .agents/skills) count when one skill is asked for.
      const agentFolder = !!source.skill && ['.claude', '.agents', '.codex'].includes(name);
      if ((name.startsWith('.') && !agentFolder) || name === 'node_modules') continue;
      const path = join(at, name);
      if (lstatSync(path).isDirectory()) look(path, rel ? `${rel}/${name}` : name, depth - 1);
    }
  };
  look(dir, '', source.skill ? 4 : 2);
  // A repository with several skills (like the ones skills.sh lists): the one asked for, by its
  // folder's name or the name in its SKILL.md.
  const wanted = source.skill?.toLowerCase();
  const picked = wanted
    ? found.filter((rel) => {
        if (basename(rel).toLowerCase() === wanted) return true;
        try {
          return readSkill(inside(dir, rel)).name.toLowerCase() === wanted;
        } catch {
          return false;
        }
      })
    : found;
  if (picked.length !== 1) return null;
  const path = picked[0] as string;
  let skill: SkillInfo;
  try {
    skill = readSkill(inside(dir, path));
  } catch {
    return null;
  }
  const owner = new URL(source.url).pathname.split('/').filter(Boolean)[0] ?? 'unknown';
  const repo = basename(new URL(source.url).pathname).replace(/\.git$/, '');
  return {
    schema: 1,
    id: `git.${slug(owner)}.${slug(repo)}${wanted ? `.${slug(skill.name)}` : ''}`,
    name: skill.name.slice(0, 80),
    version: '0.0.0',
    kind: 'skill',
    summary: skill.description.slice(0, 200),
    category: 'From a link',
    caution:
      'Unverified: Offivelle Bots recognised a skill in this repository, but nobody has checked it. No agent gets it until you choose who.',
    publisher: { name: owner },
    license: 'unknown',
    homepage: source.url,
    source: { type: 'git', url: source.url, commit: source.commit },
    permissions: { network: false, files: [], shell: skill.scripts.length > 0, connectors: [] },
    options: [],
    spec: { path },
  };
}

/** A skill an agent has: where its checked files are, and what to say about it. */
export interface GrantedSkill {
  name: string;
  description: string;
  /** The installed, checked folder (never handed to the agent itself; a copy is). */
  dir: string;
  /** Changes when the installed skill does. */
  version: string;
}

/**
 * The skills this agent has: installed, working, and shared with it. As for tools, an item from
 * a link is given to nobody until the owner has chosen who.
 */
export function skillsFor(
  state: WorldState,
  agent: Pick<AgentState, 'id' | 'departmentId' | 'provider'>,
  files: (id: string) => { dir: string; manifest: LibraryManifest } | undefined,
): GrantedSkill[] {
  const out: GrantedSkill[] = [];
  const brain = agent.provider === 'codex' || agent.provider === 'ollama' ? agent.provider : 'claude';
  for (const item of Object.values(state.installed ?? {}) as InstalledItem[]) {
    if (item.kind !== 'skill' || item.status !== 'ready') continue;
    const s = item.settings;
    if (!s.agents && !s.departments) {
      if (item.trust === 'unsigned') continue;
    } else if (!s.agents?.includes(agent.id) && !s.departments?.includes(agent.departmentId)) continue;
    if (s.brains && !s.brains.includes(brain)) continue;
    const kept = files(item.id);
    if (!kept) continue;
    try {
      const spec = SkillSpec.parse(kept.manifest.spec);
      const dir = inside(kept.dir, spec.path);
      const skill = readSkill(dir);
      out.push({
        name: skill.name,
        description: skill.description,
        dir,
        version: `${item.id}@${item.version}`,
      });
    } catch {
      // damaged since it was installed: the agent simply doesn't get it
    }
  }
  // Two items with the same skill name: the first by name wins, so the folder is never mixed.
  const seen = new Set<string>();
  return out
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
    .filter((s) => !seen.has(s.name) && seen.add(s.name));
}

/**
 * Makes `<home>/skills` hold exactly the skills the agent has: copies what is new or changed,
 * removes what it no longer has. Folders the agent made itself there (no mark) are left alone.
 */
export function syncSkills(home: string, skills: readonly GrantedSkill[]): void {
  const root = join(home, 'skills');
  const wanted = new Map(skills.map((s) => [s.name, s]));
  if (existsSync(root)) {
    for (const name of readdirSync(root)) {
      const dir = join(root, name);
      const mark = join(dir, MARK);
      if (!existsSync(mark)) continue;
      const have = readFileSync(mark, 'utf8').trim();
      if (wanted.get(name)?.version === have) wanted.delete(name);
      else rmSync(dir, { recursive: true, force: true });
    }
  }
  for (const skill of wanted.values()) {
    const to = join(root, skill.name);
    // Something of the agent's own already has that name: it stays, the skill is not given.
    if (existsSync(to)) continue;
    for (const f of filesOf(skill.dir)) {
      const dest = join(to, f.rel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(join(skill.dir, f.rel), dest);
    }
    writeFileSync(join(to, MARK), `${skill.version}\n`);
  }
}
