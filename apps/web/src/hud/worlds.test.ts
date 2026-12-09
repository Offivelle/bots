import { describe, expect, it } from 'vitest';
import { current, several, type WorldsList } from './worlds.ts';

/** The switcher's view of the companies and projects the Mac app runs. */
describe('companies and projects', () => {
  const list: WorldsList = {
    active: 'p7h2md',
    companies: [
      {
        id: 'c1x8ab',
        name: 'Acme',
        projects: [
          { id: 'k3v9qa', name: 'Main', first: true, status: 'running' },
          { id: 'p7h2md', name: 'Website', first: false, status: 'running' },
        ],
      },
      {
        id: 'w7m12w',
        name: 'Bakery',
        projects: [{ id: '3qd23u', name: 'Main', first: false, status: 'paused' }],
      },
    ],
  };

  it('knows the shown project and its company', () => {
    expect(current(list)).toMatchObject({ company: { name: 'Acme' }, project: { name: 'Website' } });
    expect(current({ ...list, active: '3qd23u' }).company?.name).toBe('Bakery');
    expect(current(null)).toEqual({});
  });

  it('names the project in the title only once there is more than one', () => {
    expect(several(list)).toBe(true);
    expect(several({ active: 'k3v9qa', companies: [{ ...list.companies[0], projects: [] } as never] })).toBe(
      false,
    );
    expect(several(null)).toBe(false);
  });
});
