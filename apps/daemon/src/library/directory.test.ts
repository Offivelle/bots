import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findSkills } from './directory.ts';
import { detectSkill } from './skill.ts';

/** The CEO's skill finder: the public directory's search, and one skill out of a repository of many. */

let server: Server;
let base = '';
let asked = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    asked = req.url ?? '';
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        skills: [
          { id: 'anthropics/skills/pdf', name: 'pdf', source: 'anthropics/skills', installs: 239827 },
          {
            id: 'someone/odd-skills/pdf-magic',
            name: 'pdf-magic <script>',
            source: 'someone/odd-skills',
            installs: 12,
          },
          { id: '../../etc', name: 'bad', source: 'x', installs: 1 },
        ],
      }),
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

describe('finding a skill for a colleague', () => {
  it('lists what the directory has, marks the makers, and drops what is not a skill id', async () => {
    const text = await findSkills('make a pdf', base);
    expect(asked).toBe('/api/search?q=make+a+pdf');
    expect(text).toContain('skill `anthropics/skills/pdf`, 239,827 installs, from the maker itself');
    expect(text).toContain('skill `someone/odd-skills/pdf-magic`, 12 installs (');
    expect(text).not.toContain('<script>');
    expect(text).not.toContain('etc');
    expect(text).toContain('request_install');
  });

  it('says so plainly when the directory cannot be reached', async () => {
    expect(await findSkills('pdf', 'http://127.0.0.1:9')).toContain('could not be reached');
    expect(await findSkills('  ', base)).toContain('few words');
  });

  it('picks the one skill asked for in a repository that holds several, with its own id', () => {
    const dir = mkdtempSync(join(tmpdir(), 'offivelle-skills-'));
    try {
      for (const name of ['pdf', 'docx']) {
        mkdirSync(join(dir, 'skills', name), { recursive: true });
        writeFileSync(
          join(dir, 'skills', name, 'SKILL.md'),
          `---\nname: ${name}\ndescription: Work with ${name} files.\n---\n\nSteps.`,
        );
      }
      const source = { url: 'https://github.com/anthropics/skills', commit: 'a'.repeat(40) };
      expect(detectSkill(dir, source)).toBeNull(); // two skills and no choice: not recognised
      const m = detectSkill(dir, { ...source, skill: 'pdf' });
      expect(m?.name).toBe('pdf');
      expect(m?.id).toBe('git.anthropics.skills.pdf');
      expect(JSON.stringify(m)).toContain('skills/pdf');
      expect(detectSkill(dir, { ...source, skill: 'nope' })).toBeNull();
      // Deeper, in an agent's own skills folder.
      mkdirSync(join(dir, '.claude', 'skills', 'notes'), { recursive: true });
      writeFileSync(
        join(dir, '.claude', 'skills', 'notes', 'SKILL.md'),
        '---\nname: write-notes\ndescription: Write release notes.\n---\n',
      );
      expect(detectSkill(dir, { ...source, skill: 'write-notes' })?.name).toBe('write-notes');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
