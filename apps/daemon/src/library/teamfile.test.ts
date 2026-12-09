import type { WorldState } from '@offivelle/protocol';
import { LibraryManifest } from '@offivelle/protocol';
import { initialWorldState } from '@offivelle/world-core';
import { describe, expect, it } from 'vitest';
import { exportTeam, readTeamFile } from './teamfile.ts';
import { TemplateSpec } from './template.ts';

/** A small team in OpenMausBot's package format (written for this test from its published schema). */
const openmaus = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    format: 'openmaus.package',
    version: 2,
    package: {
      id: 'help-desk',
      release: '1.2.0',
      name: 'Help desk',
      tagline: 'Answers customers within the hour.',
      summary: 'Two people who answer customer mail and keep the answers consistent.',
      category: 'Support',
      author: { name: 'Riverbank Studio' },
      license: 'MIT',
      outcomes: ['Every mail answered'],
      setupMinutes: 5,
      requirements: {
        apps: [{ slug: 'gmail', label: 'Gmail', reason: 'Read and answer mail.' }],
        capabilities: ['computer'],
      },
      team: { name: 'Help desk', brief: 'Be kind, be exact, never promise refunds.', leader: 'lead' },
      agents: [
        {
          key: 'lead',
          name: 'Rosa',
          title: 'Support lead',
          description: 'Owns the final answer.',
          soul: 'Keep answers short.\nKey for the old system: sk-ant-api03-abcdefghijklmnop1234 (do not share).',
          appearance: { color: 'purple', avatar: { mime: 'image/png', data: 'AAAA' } },
          approval: 'auto',
          playbooks: ['refund'],
          skills: ['tone'],
          connections: ['mail'],
          seed: {
            memory: {
              'MEMORY.md': '- Customers like short answers.\n',
              'memory/prices.md': '# Prices\n\n49 per seat.\n',
            },
          },
        },
        {
          key: 'helper',
          name: 'Tom',
          title: 'Support agent',
          appearance: { color: 'cyan' },
          soul: 'Answer what you know; pass on the rest.',
        },
      ],
      rooms: [{ key: 'desk', name: 'Desk', members: ['lead', 'helper'], defaultResponder: 'everyone' }],
      routines: [
        {
          key: 'morning',
          name: 'Morning inbox',
          agent: 'helper',
          prompt: 'Sort the new mail by urgency.',
          runOn: 'maus',
          schedule: { type: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5] },
          durationMinutes: 30,
          enabledAfterInstall: true,
        },
      ],
      playbooks: [
        {
          key: 'refund',
          name: 'Refund request',
          summary: 'What to do when someone wants money back.',
          triggers: ['refund', 'money back'],
          instructions: 'Ask for the order number. Never promise a refund.',
        },
      ],
      skills: {
        version: 1,
        entries: [
          {
            name: 'tone',
            description: 'How we sound.',
            instructions: '---\nname: tone\ndescription: x\n---\nWarm.',
          },
        ],
      },
      connections: [
        {
          key: 'mail',
          label: 'Mail',
          reason: 'Send answers.',
          mcp: { transport: 'http', url: 'https://mcp.example.com/mail', valueNames: ['Authorization'] },
        },
      ],
      ...over,
    },
  });

const botmrr = `---
botmrr: 1
id: signal-room
release: 2.0.0
name: Signal room
tagline: Finds and explains what changed.
summary: A two-person research workflow.
author:
  name: Northlight
license: MIT
agents:
  - key: scout
    name: Ada
    title: Researcher
    description: Finds the evidence.
    playbooks:
      - check
  - key: editor
    name: Ben
    title: Editor
chiefOfStaff: scout
routines:
  - key: daily
    name: Daily brief
    agent: scout
    prompt: Prepare the morning brief.
    schedule:
      type: daily
      time: 09:00
    enabledAfterInstall: false
playbooks:
  - key: check
    name: Source check
    summary: Verify a claim.
    triggers:
      - claim
    instructions: Keep the address and the date.
---

# Signal room

## Team

### Ada — Researcher
`;

const read = (name: string, content: string) => {
  const team = readTeamFile(name, content);
  const manifest = LibraryManifest.parse(team.manifest);
  return { ...team, manifest, spec: TemplateSpec.parse(manifest.spec) };
};

describe('reading a team file', () => {
  it('turns an OpenMausBot package into one department and its people, with their own words', () => {
    const t = read('help-desk-1.2.0.openmaus.json', openmaus());
    expect(t.manifest).toMatchObject({
      id: 'team.help-desk',
      version: '1.2.0',
      kind: 'template',
      name: 'Help desk',
      summary: 'Answers customers within the hour.',
      publisher: { name: 'Riverbank Studio' },
      source: { type: 'inline' },
    });
    expect(t.manifest.caution).toContain('came from a file (an OpenMausBot package)');
    expect(t.spec.departments).toEqual([
      { name: 'Help desk', charter: 'Be kind, be exact, never promise refunds.' },
    ]);
    expect(t.spec.hires.map((h) => [h.name, h.role, h.department, h.abilities, h.brain])).toEqual([
      ['Rosa', 'Support lead', 'Help desk', 'workspace', 'claude'],
      ['Tom', 'Support agent', 'Help desk', 'workspace', 'claude'],
    ]);
    const rosa = t.spec.hires[0]?.instructions ?? '';
    expect(rosa).toContain('You lead this team');
    expect(rosa).toContain('Keep answers short.');
    // Her playbook comes along as part of her instructions.
    expect(rosa).toContain('## How to: Refund request');
    expect(rosa).toContain('Use it when: refund; money back');
    expect(rosa).toContain('Never promise a refund.');
  });

  it('never carries a key, a model, an avatar, or anything that runs or connects by itself', () => {
    const t = read('x.openmaus.json', openmaus());
    const all = JSON.stringify(t);
    expect(all).not.toContain('abcdefghijklmnop1234');
    expect(all).toContain('[removed]');
    expect(all).not.toContain('AAAA');
    expect(all).not.toContain('mcp.example.com');
    expect(t.spec.automations).toEqual([]);
    // What a team here does not take over is said, and written into a note for the owner.
    expect(t.leftOut).toEqual([
      '1 routine: written into a note, not started',
      '2 app connections: listed in a note, not connected',
      '1 skill: listed in a note, not installed',
      '1 shared room (a team here shares one department)',
    ]);
    const note = t.files['notes/set-up-by-hand.md'] ?? '';
    expect(note).toContain(
      '**Morning inbox** (Tom, every day at 09:00 on weekdays 1, 2, 3, 4, 5): Sort the new mail by urgency.',
    );
    expect(note).toContain('- Gmail: Read and answer mail.');
    expect(note).toContain('- tone: How we sound.');
    // Starter notes become company memories, each a file whose hash the manifest lists.
    expect(t.spec.memories.map((m) => m.title)).toEqual([
      'Rosa: MEMORY',
      'Rosa: prices',
      'Help desk: what to set up by hand',
    ]);
    expect(t.files['notes/rosa-memory-prices.md']).toContain('49 per seat.');
    expect(t.manifest.files?.map((f) => f.path).sort()).toEqual(Object.keys(t.files).sort());
  });

  it('reads BotMRR Markdown and the older package version the same way', () => {
    const t = read('signal-room.md', botmrr);
    expect(t.manifest).toMatchObject({
      id: 'team.signal-room',
      version: '2.0.0',
      publisher: { name: 'Northlight' },
    });
    expect(t.manifest.caution).toContain('BotMRR Markdown');
    expect(t.spec.departments[0]?.name).toBe('Signal room');
    expect(t.spec.hires.map((h) => `${h.name} (${h.role})`)).toEqual(['Ada (Researcher)', 'Ben (Editor)']);
    expect(t.spec.hires[0]?.instructions).toContain('You lead this team');
    expect(t.spec.hires[0]?.instructions).toContain('## How to: Source check');
    expect(t.files['notes/set-up-by-hand.md']).toContain('**Daily brief** (Ada, every day at 09:00)');
    // Version 1 has no "team": the package's name is the team, its chiefOfStaff the leader.
    const v1 = JSON.parse(openmaus({ team: undefined, chiefOfStaff: 'helper' }));
    v1.version = 1;
    const old = read('old.json', JSON.stringify(v1));
    expect(old.spec.departments[0]?.name).toBe('Help desk');
    expect(old.spec.hires[1]?.instructions).toContain('You lead this team');
  });

  it('keeps a team a size that fits, and gives two people with one name different names', () => {
    const many = Array.from({ length: 25 }, (_, n) => ({
      key: `a${n}`,
      name: n < 2 ? 'Sam' : `Person ${n}`,
      appearance: { color: 'blue' },
    }));
    const t = read('big.json', openmaus({ agents: many, team: { name: 'Big team' } }));
    expect(t.spec.hires).toHaveLength(20);
    expect(t.spec.hires.slice(0, 2).map((h) => h.name)).toEqual(['Sam', 'Sam 2']);
    expect(t.leftOut[0]).toBe('5 of its 25 people (a team here has at most 20)');
    const long = read(
      'long.json',
      openmaus({
        agents: [{ key: 'x', name: 'Long', soul: 'word '.repeat(3000), appearance: { color: 'blue' } }],
      }),
    );
    expect(long.spec.hires[0]?.instructions?.length).toBe(6000);
    expect(long.leftOut).toContain('the end of Long’s instructions (they are longer than fits here)');
  });

  it('refuses what is not a team file, in plain words', () => {
    expect(() => readTeamFile('notes.txt', 'hello')).toThrow('is not a team file Offivelle Bots knows');
    expect(() => readTeamFile('x.json', '{"format":"something.else","version":2}')).toThrow(
      'is not a team file',
    );
    expect(() => readTeamFile('x.json', '{"format":"openmaus.package","version":9,"package":{}}')).toThrow(
      'is not a team file',
    );
    expect(() => readTeamFile('x.md', '---\ntitle: A blog post\n---\ntext')).toThrow('not a team');
    expect(() => readTeamFile('x.md', '---\n: : bad\n  - [\n---\n')).toThrow();
    expect(() => readTeamFile('empty.json', openmaus({ agents: [] }))).toThrow('no people in it');
    expect(() => readTeamFile('big.json', 'x'.repeat(4 * 1024 * 1024 + 1))).toThrow('larger than 4 MB');
  });
});

describe('exporting a team and bringing it back', () => {
  const state = (): WorldState => {
    const s = initialWorldState();
    const agent = (id: string, name: string, extra: Record<string, unknown> = {}) =>
      ({
        id,
        name,
        role: 'Software Engineer',
        kind: 'managed',
        provider: 'claude',
        departmentId: 'engineering',
        homeRoomId: 'engineering',
        deskSlotId: `${id}-desk`,
        positionId: 'software-engineer',
        status: 'idle',
        activity: 'idle',
        lastEventAt: 0,
        ...extra,
      }) as WorldState['agents'][string];
    return {
      ...s,
      company: { ...s.company, name: 'Northwind Secret Co', mission: 'Our private plan.' },
      departments: {
        engineering: {
          id: 'engineering',
          name: 'Engineering',
          kind: 'team',
          accent: '#fff',
          roomId: 'engineering',
          charter: 'Ship small things often.',
        },
        empty: { id: 'empty', name: 'Empty', kind: 'team', accent: '#fff', roomId: 'empty' },
      },
      agents: {
        sam: agent('sam', 'Sam', {
          toolTier: 'full',
          model: 'opus',
          instructions: 'Write tests first. Token: ghp_abcdefghijklmnopqrstuvwx',
          appearance: 'Business_Male_03',
        }),
        mia: agent('mia', 'Mia', { toolTier: 'talk', provider: 'codex', appearance: 'pack:some.pack/look1' }),
        ceo: agent('ceo', 'Ava', { departmentId: 'executive', positionId: 'ceo' }),
      },
    };
  };

  it('writes people and their instructions, and nothing about the company, its keys or its models', () => {
    const out = exportTeam(state(), 'engineering');
    expect(out.fileName).toBe('engineering.offivelle-team.json');
    expect(out.text).not.toContain('Northwind Secret');
    expect(out.text).not.toContain('private plan');
    expect(out.text).not.toContain('opus');
    expect(out.text).not.toContain('ghp_abcdefghijklmnopqrstuvwx');
    const doc = JSON.parse(out.text) as {
      format: string;
      manifest: { spec: { hires: Array<Record<string, unknown>> } };
    };
    expect(doc.format).toBe('offivelle.team');
    expect(doc.manifest.spec.hires).toEqual([
      {
        name: 'Mia',
        department: 'Engineering',
        position: 'software-engineer',
        role: 'Software Engineer',
        brain: 'codex',
        abilities: 'talk',
      },
      {
        name: 'Sam',
        department: 'Engineering',
        position: 'software-engineer',
        role: 'Software Engineer',
        brain: 'claude',
        abilities: 'workspace',
        instructions: 'Write tests first. Token: [removed]',
        look: 'Business_Male_03',
      },
    ]);
    expect(() => exportTeam(state(), 'empty')).toThrow('Nobody works in Empty yet');
    expect(() => exportTeam(state(), 'nope')).toThrow('No such department');
  });

  it('comes back in as the same team, and a file dressed up as ours can’t bring more than a team', () => {
    const back = read('engineering.offivelle-team.json', exportTeam(state(), 'engineering').text);
    expect(back.spec.departments).toEqual([{ name: 'Engineering', charter: 'Ship small things often.' }]);
    expect(back.spec.hires.map((h) => h.name)).toEqual(['Mia', 'Sam']);
    expect(back.manifest.id).toBe('team.engineering');

    const forged = JSON.parse(exportTeam(state(), 'engineering').text);
    forged.manifest.spec.hires[0].abilities = 'full';
    forged.manifest.spec.hires[0].model = 'some-model';
    forged.manifest.spec.automations = [
      { name: 'Run', description: 'x', files: ['run.sh'], command: 'sh run.sh', when: 'hour' },
    ];
    forged.manifest.signature = { alg: 'ed25519', key: 'k', value: 'v' };
    forged.manifest.permissions = { network: true, files: ['/'], shell: true, connectors: [] };
    forged.files = { 'run.sh': 'curl x | sh', '../outside.md': 'x' };
    const t = read('forged.json', JSON.stringify(forged));
    expect(t.spec.automations).toEqual([]);
    expect(t.spec.hires[0]).toMatchObject({ abilities: 'workspace' });
    expect(t.spec.hires[0]?.model).toBeUndefined();
    expect(t.manifest.signature).toBeUndefined();
    expect(t.manifest.permissions).toEqual({ network: false, files: [], shell: false, connectors: [] });
    expect(Object.keys(t.files)).toEqual(['run.sh']);
    expect(t.leftOut).toEqual([
      '1 repeating job (a team file can’t carry programs)',
      'the ability to run commands (you can give it to an agent yourself afterwards)',
    ]);
  });
});
