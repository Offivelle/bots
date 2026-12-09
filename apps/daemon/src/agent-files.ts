import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { AgentState } from '@offivelle/protocol';
import { paths } from '@offivelle/runtime';

/**
 * The files an agent may hand over as its work. An agent names them itself (complete_task), so
 * the name is not trusted: only a regular file that really lies inside one of the agent's own
 * folders counts. "Really" means after following links, so a link placed in the folder that
 * points at the daemon's keys, another agent's folder or the owner's home is refused, as is an
 * absolute path to anywhere else and a folder whose name merely starts the same.
 */

/** The agent's own folders: its branch of a project (if it works on one) and its workspace. */
export function agentFolders(
  agent: Pick<AgentState, 'id' | 'project'>,
  home: string = paths().home,
): string[] {
  return [...(agent.project ? [join(home, 'worktrees', agent.id)] : []), join(home, 'workspaces', agent.id)];
}

/** The real path of `file` if it is a regular file inside one of `folders`, else null. */
export function fileInside(folders: readonly string[], file: string): string | null {
  if (!file || file.includes('\0')) return null;
  for (const folder of folders) {
    let root: string;
    try {
      root = realpathSync(folder);
    } catch {
      continue; // the folder doesn't exist (yet)
    }
    // A relative name is looked up in the folder; an absolute one must already point into it.
    const named = isAbsolute(file) ? file : resolve(root, file);
    let real: string;
    try {
      real = realpathSync(named);
    } catch {
      continue; // no such file here
    }
    if (!real.startsWith(root + sep)) continue;
    try {
      if (statSync(real).isFile()) return real;
    } catch {
      // gone between the two looks
    }
  }
  return null;
}

/** A file the agent named, if it is its own to hand over. */
export function agentFile(
  agent: Pick<AgentState, 'id' | 'project'> | undefined,
  file: string,
  home?: string,
): string | null {
  return agent ? fileInside(agentFolders(agent, home), file) : null;
}
