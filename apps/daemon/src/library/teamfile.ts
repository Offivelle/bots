import { createHash } from 'node:crypto';
import type { LibraryManifest, WorldState } from '@offivelle/protocol';
import { load as yaml } from 'js-yaml';
import { HttpError } from '../company.ts';
import { TemplateSpec } from './template.ts';

/**
 * Team files: a whole team in one file, to pass on or to bring in.
 *
 * Read here:
 * - OpenMausBot's team package (`*.openmaus.json`, format "openmaus.package", versions 1–3);
 * - BotMRR Markdown v1 (one `.md` file whose header says `botmrr: 1`);
 * - Offivelle Bots' own team file (what "Export this team" writes).
 *
 * Whatever its origin, a team file becomes an ordinary company template: the owner sees the
 * plan first, and installing opens one department and hires its people. What a file can bring
 * is a team's shape and words: names, roles, standing instructions, playbooks, starter notes.
 * What it can never bring, because nothing here reads it: keys or passwords, chat history,
 * which model or computer to use, commands to run, connections that are switched on. Routines
 * and connections are written into a note for the owner to set up; nothing starts by itself.
 */

/** A team file is at most this big (the same limit OpenMausBot's packages have). */
export const TEAM_FILE_MAX = 4 * 1024 * 1024;
const MAX_AGENTS = 20;
const MAX_INSTRUCTIONS = 6000;

export interface TeamFile {
  manifest: LibraryManifest;
  /** The template's files (starter notes), by path. */
  files: Record<string, string>;
  /** What the file had that was not brought over, in the owner's words. */
  leftOut: string[];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown, max: number): string =>
  typeof v === 'string'
    ? v.replace(/\r\n/g, '\n').trim().slice(0, max)
    : typeof v === 'number'
      ? String(v)
      : '';
const oneLine = (v: unknown, max: number) =>
  text(v, max * 2)
    .replace(/\s+/g, ' ')
    .slice(0, max)
    .trim();
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'team';
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** Looks like a key or password: never carried into instructions or notes. */
const SECRET =
  /(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
const clean = (s: string) => s.replace(new RegExp(SECRET.source, 'g'), '[removed]');

/** When a routine would run, in words. */
function scheduleWords(schedule: unknown): string {
  const s = obj(schedule);
  const days = list(s.weekdays).length ? ` on weekdays ${list(s.weekdays).join(', ')}` : '';
  if (s.type === 'daily') return `every day at ${text(s.time, 10)}${days}`;
  if (s.type === 'interval') return `every ${text(s.everyMinutes, 6)} minutes${days}`;
  if (s.type === 'cron') return `on the schedule "${text(s.expression, 60)}"`;
  if (s.type === 'once') return `once, at ${text(s.at, 40)}`;
  return 'on a schedule';
}

/** The package inside an OpenMausBot or BotMRR file, as a template of ours. */
function fromPackage(pkg: Obj, origin: string): TeamFile {
  const leftOut: string[] = [];
  const files: Record<string, string> = {};
  const team = obj(pkg.team);
  const teamName = oneLine(team.name ?? pkg.name, 40) || 'Imported team';
  if (teamName.length < 2) throw new HttpError(400, 'This team file has no usable name.');
  const playbooks = new Map(list(pkg.playbooks).map((p) => [text(obj(p).key, 60), obj(p)]));
  const agents = list(pkg.agents).map(obj);
  if (agents.length === 0) throw new HttpError(400, 'This team file has no people in it.');
  if (agents.length > MAX_AGENTS)
    leftOut.push(
      `${agents.length - MAX_AGENTS} of its ${agents.length} people (a team here has at most ${MAX_AGENTS})`,
    );
  const leader = text(team.leader ?? pkg.chiefOfStaff, 60);

  const hires: TemplateSpec['hires'] = [];
  const memories: TemplateSpec['memories'] = [];
  const usedNames = new Set<string>();
  for (const a of agents.slice(0, MAX_AGENTS)) {
    let name = oneLine(a.name, 32) || oneLine(a.key, 32) || 'Teammate';
    while (usedNames.has(name.toLowerCase())) name = `${name.slice(0, 29)} 2`;
    usedNames.add(name.toLowerCase());
    const parts: string[] = [];
    if (text(a.key, 60) && text(a.key, 60) === leader)
      parts.push(
        'You lead this team: you hand out the work, bring the results together and give the final answer.',
      );
    if (text(a.description, 400)) parts.push(text(a.description, 400));
    if (text(a.soul, 24_000)) parts.push(text(a.soul, 24_000));
    for (const key of list(a.playbooks)) {
      const p = playbooks.get(text(key, 60));
      if (!p) continue;
      const when = list(p.triggers)
        .map((t) => oneLine(t, 80))
        .filter(Boolean)
        .join('; ');
      parts.push(
        `## How to: ${oneLine(p.name, 80)}\n${text(p.summary, 400)}${when ? `\nUse it when: ${when}` : ''}\n${text(p.instructions, 4000)}`,
      );
    }
    let instructions = clean(parts.join('\n\n'));
    if (instructions.length > MAX_INSTRUCTIONS) {
      instructions = `${instructions.slice(0, MAX_INSTRUCTIONS - 1)}…`;
      leftOut.push(`the end of ${name}’s instructions (they are longer than fits here)`);
    }
    hires.push({
      name,
      department: teamName,
      role: oneLine(a.title, 80) || 'Team member',
      brain: 'claude',
      abilities: 'workspace',
      ...(instructions ? { instructions } : {}),
    });
    // Starter notes the team was shared with become company memories (the owner sees each first).
    for (const [path, body] of Object.entries(obj(obj(a.seed).memory))) {
      const note = clean(text(body, 20_000));
      if (!note || memories.length >= 18) continue;
      const file = `notes/${slug(name)}-${slug(path.replace(/\.md$/i, ''))}.md`;
      if (files[file]) continue;
      files[file] = `${note}\n`;
      memories.push({
        title:
          `${name}: ${oneLine(path.replace(/\.md$/i, '').replace(/^memory\//, ''), 60) || 'notes'}`.slice(
            0,
            120,
          ),
        file,
      });
    }
  }

  // Routines, connections and skills are not switched on or installed: the owner gets a note.
  const todo: string[] = [];
  const routines = list(pkg.routines).map(obj);
  if (routines.length) {
    todo.push('## Routines this team came with (none is running)');
    for (const r of routines.slice(0, 30)) {
      const who = agents.find((a) => text(a.key, 60) === text(r.agent, 60));
      todo.push(
        `- **${oneLine(r.name, 80)}** (${oneLine(who?.name ?? r.agent, 40)}, ${scheduleWords(r.schedule)}): ${clean(text(r.prompt, 1500))}`,
      );
    }
    leftOut.push(
      `${routines.length} routine${routines.length === 1 ? '' : 's'}: written into a note, not started`,
    );
  }
  const apps = [
    ...list(pkg.connections).map((c) => `${oneLine(obj(c).label, 60)}: ${oneLine(obj(c).reason, 200)}`),
    ...list(obj(pkg.requirements).apps).map(
      (c) => `${oneLine(obj(c).label ?? obj(c).slug, 60)}: ${oneLine(obj(c).reason, 200)}`,
    ),
  ].filter((line) => line.replace(/[: ]/g, ''));
  if (apps.length) {
    todo.push('## Apps this team expects (connect them yourself in Apps; nothing was connected)');
    for (const line of [...new Set(apps)].slice(0, 30)) todo.push(`- ${line}`);
    leftOut.push(
      `${apps.length} app connection${apps.length === 1 ? '' : 's'}: listed in a note, not connected`,
    );
  }
  const skills = list(obj(pkg.skills).entries).map(obj);
  if (skills.length) {
    todo.push('## Skills it came with (install the ones you want from the Library)');
    for (const s of skills.slice(0, 60))
      todo.push(`- ${oneLine(s.name, 64)}: ${oneLine(s.description, 300)}`);
    leftOut.push(`${skills.length} skill${skills.length === 1 ? '' : 's'}: listed in a note, not installed`);
  }
  const rooms = list(pkg.rooms).length;
  if (rooms)
    leftOut.push(`${rooms} shared room${rooms === 1 ? '' : 's'} (a team here shares one department)`);
  if (todo.length) {
    files['notes/set-up-by-hand.md'] = `# ${teamName}: what to set up by hand\n\n${todo.join('\n')}\n`;
    memories.push({
      title: `${teamName}: what to set up by hand`.slice(0, 120),
      file: 'notes/set-up-by-hand.md',
    });
  }

  const summary = oneLine(pkg.tagline ?? pkg.summary, 200) || `A team of ${hires.length}.`;
  const spec: TemplateSpec = {
    departments: [{ name: teamName, charter: clean(oneLine(team.brief ?? pkg.summary, 400)) || undefined }],
    hires,
    automations: [],
    memories,
  };
  const author = oneLine(obj(pkg.author).name, 80) || 'unknown';
  const release = /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(text(pkg.release, 30)) ? text(pkg.release, 30) : '1.0.0';
  return {
    manifest: {
      schema: 1,
      id: `team.${slug(text(pkg.id, 60) || teamName)}`,
      name: oneLine(pkg.name, 80) || teamName,
      version: release,
      kind: 'template',
      summary,
      description: clean(text(pkg.summary, 3000)) || undefined,
      category: 'From a team file',
      caution: `Unverified: this team came from a file (${origin}). Read each person’s instructions in the plan before installing.`,
      publisher: { name: author },
      license: oneLine(pkg.license, 80) || 'unknown',
      source: { type: 'inline' },
      files: Object.entries(files).map(([path, body]) => ({
        path,
        sha256: sha256(body),
        bytes: Buffer.byteLength(body),
      })),
      permissions: { network: false, files: [], shell: false, connectors: [] },
      options: [],
      spec: spec as unknown as Record<string, unknown>,
    },
    files,
    leftOut,
  };
}

/** Our own team file: a template's manifest with its files, as "Export this team" writes it. */
function fromOwn(doc: Obj): TeamFile {
  const m = obj(doc.manifest);
  if (m.kind !== 'template') throw new HttpError(400, 'This file is not a team.');
  const parsed = TemplateSpec.safeParse(m.spec);
  if (!parsed.success)
    throw new HttpError(400, 'This team file is damaged (its list of people can’t be read).');
  const leftOut: string[] = [];
  const files: Record<string, string> = {};
  for (const [path, body] of Object.entries(obj(doc.files))) {
    if (typeof body !== 'string' || !/^[\w./ -]{1,200}$/.test(path) || path.includes('..')) continue;
    files[path] = clean(body);
  }
  // A file is only ever a team's shape and words, whoever wrote it: nothing that runs, no
  // "run commands" ability, no choice of model. (Signed templates in the Library may carry more.)
  if (parsed.data.automations.length)
    leftOut.push(
      `${parsed.data.automations.length} repeating job${parsed.data.automations.length === 1 ? '' : 's'} (a team file can’t carry programs)`,
    );
  const spec: TemplateSpec = {
    departments: parsed.data.departments,
    hires: parsed.data.hires.map((h) => ({
      name: h.name,
      department: h.department,
      ...(h.position ? { position: h.position } : {}),
      ...(h.role ? { role: h.role } : {}),
      brain: h.brain,
      abilities: h.abilities === 'full' ? 'workspace' : h.abilities,
      ...(h.instructions ? { instructions: clean(h.instructions) } : {}),
      ...(h.instructionsFile && files[h.instructionsFile] ? { instructionsFile: h.instructionsFile } : {}),
      ...(h.look ? { look: h.look } : {}),
    })),
    automations: [],
    memories: parsed.data.memories.filter((x) => files[x.file]),
  };
  if (parsed.data.hires.some((h) => h.abilities === 'full'))
    leftOut.push('the ability to run commands (you can give it to an agent yourself afterwards)');
  const name = oneLine(m.name, 80) || 'Team';
  return {
    manifest: {
      schema: 1,
      id: `team.${slug(text(m.id, 80).replace(/^team\./, '') || name)}`,
      name,
      version: /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(text(m.version, 30)) ? text(m.version, 30) : '1.0.0',
      kind: 'template',
      summary: oneLine(m.summary, 200) || `A team of ${spec.hires.length}.`,
      category: 'From a team file',
      caution:
        'Unverified: this team came from a file (exported from Offivelle Bots). Read each person’s instructions in the plan before installing.',
      publisher: { name: oneLine(obj(m.publisher).name, 80) || 'unknown' },
      license: oneLine(m.license, 80) || 'unknown',
      source: { type: 'inline' },
      files: Object.entries(files).map(([path, body]) => ({
        path,
        sha256: sha256(body),
        bytes: Buffer.byteLength(body),
      })),
      permissions: { network: false, files: [], shell: false, connectors: [] },
      options: [],
      spec: spec as unknown as Record<string, unknown>,
    },
    files,
    leftOut,
  };
}

/**
 * One department as a team file to pass on: its people (name, role, standing instructions,
 * abilities, look) and its charter. Never in it: keys, conversations, files the agents made,
 * memories, which model each uses, the company's name or brief.
 */
export function exportTeam(state: WorldState, departmentId: string): { fileName: string; text: string } {
  const dept = state.departments[departmentId];
  if (!dept) throw new HttpError(404, 'No such department.');
  const people = Object.values(state.agents)
    .filter((a) => a.kind === 'managed' && a.departmentId === departmentId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, MAX_AGENTS);
  if (people.length === 0)
    throw new HttpError(400, `Nobody works in ${dept.name} yet, so there is no team to export.`);
  const spec: TemplateSpec = {
    departments: [
      {
        name: dept.name.slice(0, 40),
        ...(dept.charter ? { charter: clean(dept.charter).slice(0, 400) } : {}),
      },
    ],
    hires: people.map((a) => ({
      name: a.name.slice(0, 32),
      department: dept.name.slice(0, 40),
      // The CEO's post exists once per company: elsewhere this person is a team member with that title.
      ...(a.positionId && a.positionId !== 'ceo' ? { position: a.positionId } : {}),
      role: a.role.slice(0, 80),
      brain: a.provider === 'codex' || a.provider === 'ollama' ? a.provider : 'claude',
      abilities: a.toolTier === 'talk' ? 'talk' : 'workspace',
      ...(a.instructions ? { instructions: clean(a.instructions).slice(0, MAX_INSTRUCTIONS) } : {}),
      ...(a.appearance && /^[A-Za-z0-9_]{1,40}$/.test(a.appearance) ? { look: a.appearance } : {}),
    })),
    automations: [],
    memories: [],
  };
  const doc = {
    format: 'offivelle.team',
    version: 1,
    manifest: {
      schema: 1,
      id: `team.${slug(dept.name)}`,
      name: dept.name.slice(0, 80),
      version: '1.0.0',
      kind: 'template',
      summary: `${dept.name}: a team of ${people.length}.`.slice(0, 200),
      publisher: { name: 'Exported from Offivelle Bots' },
      license: 'unknown',
      source: { type: 'inline' },
      spec,
    },
    files: {},
  };
  return { fileName: `${slug(dept.name)}.offivelle-team.json`, text: `${JSON.stringify(doc, null, 2)}\n` };
}

/** Reads a team file of any of the known kinds. Throws, in the owner's words, when it is none of them. */
export function readTeamFile(fileName: string, content: string): TeamFile {
  if (Buffer.byteLength(content) > TEAM_FILE_MAX)
    throw new HttpError(413, 'This team file is larger than 4 MB.');
  const body = content.replace(/^﻿/, '');
  const header = /^---\r?\n([\s\S]*?)\r?\n---\s*(\r?\n|$)/.exec(body);
  if (header) {
    let front: Obj;
    try {
      front = obj(yaml(header[1] ?? ''));
    } catch {
      throw new HttpError(400, 'The header of this Markdown file can’t be read.');
    }
    if (Number(front.botmrr) !== 1)
      throw new HttpError(400, 'This Markdown file is not a team (its header has no "botmrr: 1").');
    return fromPackage(front, 'BotMRR Markdown');
  }
  let doc: Obj;
  try {
    doc = obj(JSON.parse(body));
  } catch {
    throw new HttpError(
      400,
      `“${fileName.slice(0, 80)}” is not a team file Offivelle Bots knows (an OpenMausBot package, a BotMRR Markdown file, or a team exported from here).`,
    );
  }
  if (doc.format === 'openmaus.package' && [1, 2, 3].includes(Number(doc.version)))
    return fromPackage(obj(doc.package), 'an OpenMausBot package');
  if (doc.format === 'offivelle.team' && Number(doc.version) === 1) return fromOwn(doc);
  throw new HttpError(
    400,
    `“${fileName.slice(0, 80)}” is not a team file Offivelle Bots knows (an OpenMausBot package, a BotMRR Markdown file, or a team exported from here).`,
  );
}
