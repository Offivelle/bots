import { describe, expect, it } from 'vitest';
import { findWorld, type Registry, takeFlag, worldEnv } from './projects.ts';

/** The command-line tool on one of several projects: `offivelle --company … --project … <command>`. */
describe('choosing a project for the command-line tool', () => {
  const reg: Registry = {
    active: '3qd23u',
    companies: [
      { id: 'c1x8ab', name: 'Offivelle Bots HQ' },
      { id: 'w7m12w', name: 'Test Bakery' },
    ],
    worlds: [
      {
        id: 'ynyxat',
        legacy: true,
        companyId: 'c1x8ab',
        project: 'Main',
        home: null,
        vault: null,
        ports: { daemon: 7430, web: 7431 },
      },
      {
        id: '3qd23u',
        companyId: 'w7m12w',
        project: 'Main',
        home: '/h/worlds/3qd23u',
        vault: '/v/Offivelle Vault – Test Bakery – Main',
        ports: { daemon: 7440, web: 7441 },
      },
      {
        id: 'p7h2md',
        companyId: 'w7m12w',
        project: 'Website',
        home: '/h/worlds/p7h2md',
        vault: null,
        ports: { daemon: 7450, web: 7451 },
      },
    ],
  };

  it('takes its own flags out, leaving the command as it was', () => {
    const argv = ['--company', 'Test Bakery', 'url', '--project=Website', '--force'];
    expect(takeFlag(argv, '--company')).toBe('Test Bakery');
    expect(takeFlag(argv, '--project')).toBe('Website');
    expect(argv).toEqual(['url', '--force']);
    expect(takeFlag(argv, '--company')).toBeUndefined();
  });

  it('finds a project by company and project names (any case) or by id', () => {
    expect(findWorld(reg, 'test bakery', 'website').world?.id).toBe('p7h2md');
    expect(findWorld(reg, undefined, 'p7h2md').world?.id).toBe('p7h2md');
    expect(findWorld(reg, 'Offivelle Bots HQ', undefined).world?.id).toBe('ynyxat');
    expect(findWorld(reg, undefined, 'Main').error).toContain('More than one project matches');
    expect(findWorld(reg, 'Nobody', undefined).error).toContain('No project matches');
  });

  it("gives the tool that project's folder, vault, ports and id — the first world keeps its own", () => {
    const [first, bakery] = reg.worlds;
    if (!first || !bakery) throw new Error('no worlds');
    expect(worldEnv(first)).toEqual({ OFFIVELLE_DAEMON_PORT: '7430', OFFIVELLE_WEB_PORT: '7431' });
    expect(worldEnv(bakery)).toEqual({
      OFFIVELLE_DAEMON_PORT: '7440',
      OFFIVELLE_WEB_PORT: '7441',
      OFFIVELLE_HOME: '/h/worlds/3qd23u',
      OFFIVELLE_VAULT: '/v/Offivelle Vault – Test Bakery – Main',
      OFFIVELLE_WORLD_ID: '3qd23u',
    });
  });
});
