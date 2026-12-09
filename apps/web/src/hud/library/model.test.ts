import type { InstalledItem, InstallPlan, LibraryManifest } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import {
  actionsOf,
  actionsOfManifest,
  actionsOfTools,
  type CatalogEntry,
  categoriesOf,
  compareVersions,
  describeMade,
  draftForItem,
  draftForPlan,
  entryStatus,
  filterCatalog,
  formatBytes,
  friendlyError,
  installChoice,
  isFairCode,
  licenseVerdict,
  missingOptions,
  nobody,
  readLink,
  settingsPatch,
} from './model.ts';

const manifest = (over: Partial<LibraryManifest> = {}): LibraryManifest => ({
  schema: 1,
  id: 'test.thing',
  name: 'Thing',
  version: '1.0.0',
  kind: 'mcp',
  summary: 'A test tool',
  publisher: { name: 'Tester' },
  license: 'MIT',
  source: { type: 'inline' },
  permissions: { network: false, files: [], shell: false, connectors: [] },
  options: [],
  spec: {},
  ...over,
});

const plan = (over: Partial<LibraryManifest> = {}, extra: Partial<InstallPlan> = {}): InstallPlan => ({
  planId: 'plan-1',
  manifest: manifest(over),
  trust: 'unsigned',
  trustWhy: 'Not signed',
  license: { spdx: over.license ?? 'MIT', osi: true },
  pinned: 'version 1.0.0',
  bytes: 0,
  installScripts: [],
  access: [],
  steps: [],
  warnings: [],
  ...extra,
});

const item = (over: Partial<InstalledItem> = {}): InstalledItem => ({
  id: 'test.thing',
  kind: 'mcp',
  name: 'Thing',
  version: '1.0.0',
  summary: '',
  publisher: 'Tester',
  trust: 'unsigned',
  license: 'MIT',
  status: 'ready',
  settings: { network: false, options: {} },
  made: {},
  installedAt: 1,
  updatedAt: 1,
  ...over,
});

describe('versions and status', () => {
  it('compares versions like people expect', () => {
    expect(compareVersions('1.10.0', '1.2.0')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1);
    expect(compareVersions('2.0.0', '10.0.0')).toBe(-1);
  });

  it('knows new, installed, updates and work in progress', () => {
    expect(entryStatus(manifest())).toBe('new');
    expect(entryStatus(manifest(), item())).toBe('installed');
    expect(entryStatus(manifest({ version: '1.1.0' }), item())).toBe('update');
    expect(entryStatus(manifest(), item({ status: 'installing' }))).toBe('installing');
    expect(entryStatus(manifest(), item({ status: 'error' }))).toBe('error');
  });
});

describe('licenses', () => {
  it('points out fair-code (n8n, Elastic, Business Source) but not Boost', () => {
    expect(isFairCode('SUL-1.0')).toBe(true);
    expect(isFairCode('LicenseRef-Sustainable-Use-1.0')).toBe(true);
    expect(isFairCode('Elastic-2.0')).toBe(true);
    expect(isFairCode('BUSL-1.1')).toBe(true);
    expect(isFairCode('Apache-2.0 WITH Commons-Clause')).toBe(true);
    expect(isFairCode('BSL-1.0')).toBe(false); // Boost: open source
    expect(isFairCode('MIT')).toBe(false);
  });

  it('says what a license means in plain words', () => {
    expect(licenseVerdict('MIT', true).label).toBe('Open source');
    expect(licenseVerdict('SUL-1.0', false)).toMatchObject({ tone: 'warn', label: 'Fair-code' });
    expect(licenseVerdict('Proprietary', false)).toMatchObject({ tone: 'bad', label: 'Not open source' });
    // Cards don't know yet: no claim either way, except fair-code.
    expect(licenseVerdict('Proprietary').label).toBe('');
    expect(licenseVerdict('Elastic-2.0').label).toBe('Fair-code');
  });
});

describe('browsing', () => {
  const entries: CatalogEntry[] = [
    { manifest: manifest({ id: 'a', name: 'Files', category: 'Files' }), trust: 'official' },
    {
      manifest: manifest({ id: 'b', name: 'Web search', category: 'Web', summary: 'Search the web' }),
      trust: 'trusted',
    },
    { manifest: manifest({ id: 'c', name: 'Content studio', kind: 'template' }), trust: 'official' },
  ];

  it('filters by kind, category and words', () => {
    expect(filterCatalog(entries, { kind: 'all', category: null, query: '' })).toHaveLength(3);
    expect(
      filterCatalog(entries, { kind: 'template', category: null, query: '' }).map((e) => e.manifest.id),
    ).toEqual(['c']);
    expect(
      filterCatalog(entries, { kind: 'mcp', category: 'Web', query: '' }).map((e) => e.manifest.id),
    ).toEqual(['b']);
    expect(filterCatalog(entries, { kind: 'all', category: null, query: 'SEARCH web' })).toHaveLength(1);
    expect(filterCatalog(entries, { kind: 'all', category: null, query: 'company template' })).toHaveLength(
      1,
    );
  });

  it('lists the categories under a tab', () => {
    expect(categoriesOf(entries, 'mcp')).toEqual(['Files', 'Web']);
    expect(categoriesOf(entries, 'template')).toEqual([]);
  });

  it('sizes in plain units', () => {
    expect(formatBytes(512)).toBe('512 bytes');
    expect(formatBytes(4096)).toBe('4 KB');
    expect(formatBytes(3_600_000)).toBe('3.4 MB');
  });
});

describe('links', () => {
  it('reads GitHub links the way people paste them', () => {
    expect(readLink('https://github.com/acme/tool')).toEqual({ git: 'https://github.com/acme/tool' });
    expect(readLink('github.com/acme/tool.git')).toEqual({ git: 'https://github.com/acme/tool' });
    expect(readLink('git@github.com:acme/tool.git')).toEqual({ git: 'https://github.com/acme/tool' });
    expect(readLink('http://github.com/acme/tool/')).toEqual({ git: 'https://github.com/acme/tool' });
    expect(readLink('https://github.com/acme/tool/tree/v2')).toEqual({
      git: 'https://github.com/acme/tool',
      ref: 'v2',
    });
  });

  it('explains what it cannot read yet', () => {
    expect('error' in readLink('')).toBe(true);
    expect(readLink('https://www.npmjs.com/package/x')).toMatchObject({
      error: expect.stringContaining('later'),
    });
    expect(readLink('https://github.com/acme')).toMatchObject({ error: expect.stringContaining('project') });
    expect(readLink('https://github.com/acme/tool/tree/main/skills/pdf')).toMatchObject({
      error: expect.stringContaining('whole project'),
    });
    expect(readLink('not a link')).toMatchObject({ error: expect.stringContaining('isn’t a link') });
  });
});

describe('errors in plain words', () => {
  it('turns daemon errors into something an owner can act on', () => {
    expect(friendlyError(501, "“mcp” items can't be installed in this version yet")).toBe(
      'Coming soon in this version: tools for agents can’t be installed yet.',
    );
    expect(
      friendlyError(
        422,
        'That repository has no Offivelle Bots manifest (offivelle.json), and nothing here recognises it.',
      ),
    ).toContain('couldn’t tell what this is');
    expect(
      friendlyError(
        400,
        'Command failed: git ls-remote https://github.com/x/y HEAD\nfatal: repository not found',
      ),
    ).toContain('couldn’t open that project');
    expect(friendlyError(410, 'That check expired — look at the item again.')).toContain('expired');
    expect(friendlyError(0, 'Failed to fetch')).toContain('isn’t answering');
    expect(friendlyError(400, 'fill in: API key')).toBe('Fill in: API key');
  });
});

describe('actions', () => {
  it('reads actions from the plan or its tools, with safe starting points', () => {
    const p = plan({
      spec: {
        tools: [
          { name: 'read_file', readOnly: true },
          { name: 'write_file', title: 'Write a file' },
          { name: 'delete_file', destructive: true, description: 'Deletes a file' },
          'search',
          { nope: 1 },
        ],
      },
    });
    expect(actionsOf(p)).toEqual([
      { name: 'read_file', label: 'Read file', initial: 'auto' },
      { name: 'write_file', label: 'Write a file', initial: 'ask' },
      { name: 'delete_file', label: 'Delete file', hint: 'Deletes a file', initial: 'off' },
      { name: 'search', label: 'Search', initial: 'ask' },
    ]);
    expect(actionsOf(plan())).toEqual([]);
  });
});

describe('the owner’s settings', () => {
  it('from the Library: everyone, all brains; from the internet: nobody until chosen', () => {
    const p = plan({ permissions: { network: true, files: [], shell: false, connectors: [] } });
    const catalog = draftForPlan(p, { fromInternet: false });
    expect(catalog).toMatchObject({ who: 'everyone', brains: ['claude', 'codex', 'ollama'], network: true });
    expect(installChoice(catalog, 'mcp', []).settings).toEqual({ options: {}, network: true });

    const link = draftForPlan(p, { fromInternet: true });
    expect(nobody(link)).toBe(true);
    expect(installChoice(link, 'mcp', []).settings).toMatchObject({ agents: [], departments: [] });

    const asked = draftForPlan(p, { fromInternet: true, requestedBy: 'ceo' });
    expect(asked.agents).toEqual(['ceo']);
  });

  it('an update keeps the installed settings; new actions start off', () => {
    const p = plan({ spec: { tools: [{ name: 'read', readOnly: true }, { name: 'post' }] } });
    const before = item({
      settings: {
        network: true,
        options: { folder: '/x' },
        agents: ['a1'],
        brains: ['claude'],
        access: { read: 'auto' },
      },
    });
    const d = draftForPlan(p, { fromInternet: false, installed: before });
    expect(d).toMatchObject({
      who: 'some',
      agents: ['a1'],
      brains: ['claude'],
      network: true,
      access: { read: 'auto', post: 'off' },
      options: { folder: '/x' },
    });
  });

  it('keys go only with the install; options keep their types', () => {
    const options = [
      { key: 'api_key', label: 'API key', type: 'secret' as const, required: true },
      { key: 'limit', label: 'Limit', type: 'number' as const, default: 5 },
      { key: 'folder', label: 'Folder', type: 'folder' as const, required: true },
      { key: 'fast', label: 'Fast', type: 'boolean' as const },
    ];
    const d = draftForPlan(plan({ options }), { fromInternet: false });
    expect(missingOptions(d, options, true)).toEqual(['API key', 'Folder']);
    d.secrets.api_key = ' sk-123 ';
    d.options.folder = '/Users/me/Work';
    d.options.fast = true;
    d.options.limit = '12'; // as typed in the field
    expect(missingOptions(d, options, true)).toEqual([]);
    const { settings, secrets } = installChoice(d, 'mcp', options);
    expect(secrets).toEqual({ api_key: 'sk-123' });
    expect(settings.options).toEqual({ limit: 12, folder: '/Users/me/Work', fast: true });
    expect(JSON.stringify(settings)).not.toContain('sk-123');
    // Changing settings later never asks for the key again.
    expect(
      missingOptions(
        draftForItem(item({ settings: { network: false, options: { folder: '/a' } } })),
        options,
        false,
      ),
    ).toEqual([]);
  });

  it('changing settings sends null for "everyone" and "every brain"', () => {
    const d = draftForItem(
      item({ settings: { network: false, options: {}, agents: ['a1'], brains: ['codex'] } }),
    );
    expect(d.who).toBe('some');
    d.who = 'everyone';
    d.brains = ['claude', 'codex', 'ollama'];
    expect(settingsPatch(d, 'mcp', [])).toEqual({
      options: {},
      network: false,
      agents: null,
      departments: null,
      brains: null,
    });
    // Templates and art packs only have their options.
    expect(settingsPatch(d, 'template', [])).toEqual({ options: {} });
  });
});

describe('what an item made', () => {
  it('counts and names it', () => {
    expect(
      describeMade(
        { agents: ['a1', 'a2'], automations: ['x'], memories: [], departments: ['marketing'] },
        {
          agents: { a1: { name: 'Nora' }, a2: { name: 'Sami' } },
          departments: { marketing: { name: 'Marketing' } },
        },
      ),
    ).toEqual(['2 people (Nora, Sami)', '1 automation', '1 department (Marketing)']);
  });
});

describe('tools for agents: their actions', () => {
  it('reads the reviewed starting access from a tool manifest, and the live list', () => {
    const manifest = {
      spec: {
        tools: {
          read_file: { readOnly: true },
          write_file: { access: 'ask' },
          wipe: { access: 'off' },
          other: {},
        },
      },
    } as unknown as LibraryManifest;
    expect(actionsOfManifest(manifest).map((a) => [a.name, a.initial])).toEqual([
      ['read_file', 'auto'],
      ['write_file', 'ask'],
      ['wipe', 'off'],
      ['other', 'ask'],
    ]);
    expect(
      actionsOfTools([
        {
          name: 'query',
          title: 'Run a query',
          description: 'Runs SQL on your database',
          defaultAccess: 'ask',
        },
      ]),
    ).toEqual([{ name: 'query', label: 'Run a query', hint: 'Runs SQL on your database', initial: 'ask' }]);
  });
});
