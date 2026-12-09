#!/usr/bin/env -S npx tsx
/**
 * `offivelle` — which project first, then the command (index.ts).
 *
 * Several companies: the desktop app keeps a list of companies and their projects (worlds.json
 * in the first world's data folder, apps/desktop/src/worlds.ts), each project a world of its own.
 * `--company <name>` and/or `--project <name or id>` pick one: its data folder, vault, ports and
 * id go into the environment before the rest of the tool reads them. Without them the tool works
 * with the first world, as always. `offivelle projects` lists them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { findWorld, type Registry, takeFlag, worldEnv } from './projects.ts';

function readRegistry(): Registry | null {
  const file = join(process.env.OFFIVELLE_HOME ?? join(homedir(), '.offivelle'), 'worlds.json');
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Registry;
  } catch {
    return null;
  }
}

const argv = process.argv.slice(2);
const company = takeFlag(argv, '--company');
const project = takeFlag(argv, '--project');
const reg = readRegistry();

if (argv[0] === 'projects') {
  if (!reg) {
    console.log('One world, no other projects yet (the Mac app adds companies and projects).');
  } else {
    for (const c of reg.companies) {
      console.log(c.name);
      for (const w of reg.worlds.filter((x) => x.companyId === c.id))
        console.log(
          `  ${w.project}  (${w.id}${w.legacy ? ', the first' : ''}${w.id === reg.active ? ', shown' : ''})`,
        );
    }
  }
  process.exit(0);
}

if (company || project) {
  if (!reg) {
    console.error('There is only one world here: leave out --company and --project.');
    process.exit(1);
  }
  const { world, error } = findWorld(reg, company, project);
  if (!world) {
    console.error(error);
    process.exit(1);
  }
  Object.assign(process.env, worldEnv(world));
}

// The command itself, reading the chosen world's environment.
process.argv = [...process.argv.slice(0, 2), ...argv];
await import('./index.ts');
