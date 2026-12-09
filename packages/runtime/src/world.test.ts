import { afterEach, describe, expect, it } from 'vitest';
import { agentBranch, cookieName, worldId, worldScoped } from './world.ts';

/** Several worlds on one computer: the first keeps its names, every other one gets its id in them. */
describe('names in a world', () => {
  const saved = process.env.OFFIVELLE_WORLD_ID;
  afterEach(() => {
    if (saved === undefined) delete process.env.OFFIVELLE_WORLD_ID;
    else process.env.OFFIVELLE_WORLD_ID = saved;
  });

  it('the first world (no id): exactly the names it always had', () => {
    delete process.env.OFFIVELLE_WORLD_ID;
    expect(worldId()).toBeUndefined();
    expect(cookieName('mw_admin')).toBe('mw_admin');
    expect(worldScoped('offivelle-computer', 'ceo')).toBe('offivelle-computer-ceo');
    expect(agentBranch('ceo')).toBe('offivelle/ceo');
  });

  it('another world: its id in every shared name', () => {
    process.env.OFFIVELLE_WORLD_ID = 'k3v9qa';
    expect(worldId()).toBe('k3v9qa');
    expect(cookieName('mw_admin')).toBe('mw_admin_k3v9qa');
    expect(worldScoped('offivelle-computer', 'ceo')).toBe('offivelle-computer-k3v9qa-ceo');
    expect(worldScoped('offivelle', 'app-n8n')).toBe('offivelle-k3v9qa-app-n8n');
    // Not offivelle/<world>/<agent>: that would clash with an agent named like the world.
    expect(agentBranch('ceo')).toBe('offivelle-k3v9qa/ceo');
  });

  it('ignores an id that is not one (nothing odd ever reaches a name)', () => {
    for (const bad of ['', 'K3V9QA', 'abc', 'k3v9qa-x', '../etc', 'k3v9q a']) {
      process.env.OFFIVELLE_WORLD_ID = bad;
      expect(worldId(), bad).toBeUndefined();
      expect(cookieName('mw_admin'), bad).toBe('mw_admin');
    }
  });
});
