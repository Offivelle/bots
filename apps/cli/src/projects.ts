/**
 * Choosing one of the owner's projects for the command-line tool (main.ts): each project of each
 * company is a world of its own, listed in the desktop app's worlds.json.
 */

export interface Entry {
  id: string;
  legacy?: boolean;
  companyId: string;
  project: string;
  home: string | null;
  vault: string | null;
  ports: { daemon: number; web: number } | null;
}
export interface Registry {
  active: string;
  companies: Array<{ id: string; name: string }>;
  worlds: Entry[];
}

/** The value after a flag (`--project Main` or `--project=Main`), taken out of argv. */
export function takeFlag(argv: string[], flag: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === flag && i + 1 < argv.length) return argv.splice(i, 2)[1];
    if (a.startsWith(`${flag}=`)) return argv.splice(i, 1)[0]?.slice(flag.length + 1);
  }
  return undefined;
}

/** The project a person means, by company and/or project name (any case) or id. */
export function findWorld(
  reg: Registry,
  company: string | undefined,
  project: string | undefined,
): { world?: Entry; error?: string } {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const companyOf = (w: Entry) => reg.companies.find((c) => c.id === w.companyId)?.name ?? '';
  const found = reg.worlds.filter(
    (w) =>
      (!company || same(companyOf(w), company) || w.companyId === company) &&
      (!project || same(w.project, project) || w.id === project),
  );
  if (found.length === 1) return { world: found[0] };
  const what = [company && `company "${company}"`, project && `project "${project}"`]
    .filter(Boolean)
    .join(', ');
  if (found.length === 0) return { error: `No project matches ${what}. See: offivelle projects` };
  return {
    error: `More than one project matches ${what}: ${found
      .map((w) => `${companyOf(w)} · ${w.project}`)
      .join(', ')}. Add --company or --project.`,
  };
}

/** The environment a project's world runs with (the first world's: as it is, plus its ports). */
export function worldEnv(w: Entry): Record<string, string> {
  const env: Record<string, string> = {};
  if (w.ports) {
    env.OFFIVELLE_DAEMON_PORT = String(w.ports.daemon);
    env.OFFIVELLE_WEB_PORT = String(w.ports.web);
  }
  if (w.legacy) return env;
  if (w.home) env.OFFIVELLE_HOME = w.home;
  if (w.vault) env.OFFIVELLE_VAULT = w.vault;
  env.OFFIVELLE_WORLD_ID = w.id;
  return env;
}
