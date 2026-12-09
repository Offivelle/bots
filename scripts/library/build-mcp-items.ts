// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${…} are Library placeholders the daemon fills in, not JS templates
/**
 * Builds the Library's "Tools for agents" (MCP servers) in world/library/mcp-*: for each pick,
 * a manifest and the lockfile that pins every part it needs — package-lock.json for Node tools
 * (from the npm registry), requirements.txt with sha256 hashes for Python tools (ready-made
 * wheels only, for every Mac and Linux) — using only versions published before CUTOFF, so a
 * brand-new (possibly hijacked) release never gets in.
 *
 *   pnpm exec tsx scripts/library/build-mcp-items.ts [--manifests] [folder…]   then, for each folder:
 *   pnpm offivelle library sign world/library/<folder>
 *
 * Needs npm and uv on this computer (UV=/path/to/uv to pick one). Nothing here runs the tools.
 * After building, check each tool once (install it in a throwaway world) and review `tools`:
 * which actions only read, and which start as "asks you" or "off".
 *
 * Left out for now: Basic Memory (a part it needs, pybars3, ships only as source code that runs
 * a setup script when installed); Export to Word / PowerPoint (mcp-pandoc needs Pandoc, and
 * the only ready-made Pandoc on PyPI, pypandoc-binary, has an Intel-only program even in its
 * Apple-silicon download — it comes back once Programs installs a pinned native Pandoc); and
 * Excalidraw (it needs its own canvas web server and a browser — it belongs with "Apps with a
 * window").
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LibraryManifest, LibraryOption } from '../../packages/protocol/src/index.ts';

const root = join(import.meta.dirname, '../..');
/** Only versions (of the tool and every part) published before this. */
const CUTOFF = '2026-10-01T00:00:00Z';

type Access = 'auto' | 'ask' | 'off';

interface Pick {
  folder: string;
  name: string;
  category: string;
  summary: string;
  description: string;
  caution?: string;
  license: string;
  author: string;
  homepage: string;
  runtime: 'node' | 'python';
  /** npm or PyPI package (Python extras go in `extras`). */
  package: string;
  version: string;
  extras?: string[];
  /** Python: parts to add (e.g. a ready-made build of a program)… */
  add?: string[];
  /** …and parts to leave out (unused, or replaced by an added one). */
  drop?: string[];
  python?: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  options?: LibraryOption[];
  folders?: Record<string, 'read' | 'write'>;
  network: boolean;
  localhost?: boolean;
  files?: string[];
  tools?: Record<string, { readOnly?: boolean; access?: Access }>;
}

const reads = (...names: string[]) => Object.fromEntries(names.map((n) => [n, { readOnly: true }]));
const asks = (...names: string[]) => Object.fromEntries(names.map((n) => [n, { access: 'ask' as Access }]));
const autos = (...names: string[]) => Object.fromEntries(names.map((n) => [n, { access: 'auto' as Access }]));
const offs = (...names: string[]) => Object.fromEntries(names.map((n) => [n, { access: 'off' as Access }]));

const folderOption = (label: string, help: string, required = true): LibraryOption => ({
  key: 'folder',
  label,
  type: 'folder',
  ...(required ? { required: true } : {}),
  help,
});

const REFERENCE = 'Apache-2.0 AND MIT';
const REF_HOME = 'https://github.com/modelcontextprotocol/servers';

export const PICKS: Pick[] = [
  {
    folder: 'mcp-files',
    name: 'Files',
    category: 'Files',
    summary: 'Read, write, search and organise files — only in the folder you pick.',
    description:
      "The official MCP file server. Agents can list, read, search, write, edit and move files, but only inside the folder you choose: it can't see anything else on your Mac. Changing a file asks you first unless you say otherwise.",
    license: REFERENCE,
    author: 'Model Context Protocol (Anthropic and contributors)',
    homepage: `${REF_HOME}/tree/main/src/filesystem`,
    runtime: 'node',
    package: '@modelcontextprotocol/server-filesystem',
    version: '2026.8.31',
    command: 'mcp-server-filesystem',
    args: ['${option.folder}'],
    options: [folderOption('Folder it may use', 'Agents can read and change files only in here.')],
    folders: { folder: 'write' },
    network: false,
    tools: {
      ...reads(
        'read_file',
        'read_text_file',
        'read_media_file',
        'read_multiple_files',
        'list_directory',
        'list_directory_with_sizes',
        'directory_tree',
        'search_files',
        'get_file_info',
        'list_allowed_directories',
      ),
      ...asks('write_file', 'edit_file', 'create_directory', 'move_file'),
    },
  },
  {
    folder: 'mcp-fetch',
    name: 'Read web pages',
    category: 'Web',
    summary: 'Read any web page as clean text, so agents can use what it says.',
    description:
      'The official MCP fetch server: give it a web address and it returns the page as Markdown. What it reads is treated as outside content, so anything an agent wants to change afterwards asks you first.',
    license: REFERENCE,
    author: 'Model Context Protocol (Anthropic and contributors)',
    homepage: `${REF_HOME}/tree/main/src/fetch`,
    runtime: 'python',
    package: 'mcp-server-fetch',
    version: '2026.8.18',
    command: 'mcp-server-fetch',
    network: true,
    tools: reads('fetch'),
  },
  {
    folder: 'mcp-memory',
    name: 'Shared memory',
    category: 'Memory',
    summary:
      'A shared notebook of people, projects and facts that every allowed agent can add to and look up.',
    description:
      "The official MCP memory server: a small knowledge graph (who's who, what belongs to which project, facts worth keeping) kept in one file in its own folder. Adding runs on its own; deleting asks you.",
    license: REFERENCE,
    author: 'Model Context Protocol (Anthropic and contributors)',
    homepage: `${REF_HOME}/tree/main/src/memory`,
    runtime: 'node',
    package: '@modelcontextprotocol/server-memory',
    version: '2026.8.31',
    command: 'mcp-server-memory',
    env: { MEMORY_FILE_PATH: '${data}/memory.jsonl' },
    network: false,
    tools: {
      ...reads('read_graph', 'search_nodes', 'open_nodes'),
      ...autos('create_entities', 'create_relations', 'add_observations'),
      ...asks('delete_entities', 'delete_observations', 'delete_relations'),
    },
  },
  {
    folder: 'mcp-git',
    name: 'Git',
    category: 'Code',
    summary: 'See history and changes, branch and commit in one local repository.',
    description:
      "The official MCP Git server, for one repository you pick. Looking at history and changes runs on its own; staging, committing and switching branches ask you. It uses your Mac's git (Apple's Command Line Tools).",
    license: REFERENCE,
    author: 'Model Context Protocol (Anthropic and contributors)',
    homepage: `${REF_HOME}/tree/main/src/git`,
    runtime: 'python',
    package: 'mcp-server-git',
    version: '2026.8.18',
    command: 'mcp-server-git',
    args: ['--repository', '${option.folder}'],
    env: {
      GIT_AUTHOR_NAME: '${option.author}',
      GIT_COMMITTER_NAME: '${option.author}',
      GIT_AUTHOR_EMAIL: '${option.email}',
      GIT_COMMITTER_EMAIL: '${option.email}',
    },
    options: [
      folderOption('Repository folder', 'A folder that is a git repository.'),
      { key: 'author', label: 'Commit as (name)', type: 'string', default: 'Offivelle Bots agents' },
      { key: 'email', label: 'Commit as (email)', type: 'string', default: 'agents@offivelle.invalid' },
    ],
    folders: { folder: 'write' },
    network: false,
    tools: {
      ...reads(
        'git_status',
        'git_diff_unstaged',
        'git_diff_staged',
        'git_diff',
        'git_log',
        'git_show',
        'git_branch',
      ),
      ...asks('git_add', 'git_commit', 'git_create_branch', 'git_checkout', 'git_init'),
      ...offs('git_reset'),
    },
  },
  {
    folder: 'mcp-time',
    name: 'Time zones',
    category: 'Everyday',
    summary: 'The current time anywhere, and converting times between time zones.',
    description: 'The official MCP time server. It only reads the clock: nothing to set up, no internet.',
    license: REFERENCE,
    author: 'Model Context Protocol (Anthropic and contributors)',
    homepage: `${REF_HOME}/tree/main/src/time`,
    runtime: 'python',
    package: 'mcp-server-time',
    version: '2026.8.18',
    command: 'mcp-server-time',
    network: false,
    tools: reads('get_current_time', 'convert_time'),
  },
  {
    folder: 'mcp-markitdown',
    name: 'Documents to text (MarkItDown)',
    category: 'Documents',
    summary: 'Turn PDF, Word, Excel, PowerPoint and more into text agents can read.',
    description:
      "Microsoft's MarkItDown as an MCP server. It reads documents only from the folder you pick (and, if you allow the internet, web addresses). Still an early (alpha) release.",
    license: 'MIT',
    author: 'Microsoft',
    homepage: 'https://github.com/microsoft/markitdown/tree/main/packages/markitdown-mcp',
    runtime: 'python',
    package: 'markitdown-mcp',
    version: '0.0.1a7',
    command: 'markitdown-mcp',
    options: [folderOption('Documents folder', 'It can read documents only from here.')],
    folders: { folder: 'read' },
    network: false,
    tools: reads('convert_to_markdown'),
  },
  {
    folder: 'mcp-excel',
    name: 'Excel builder',
    category: 'Documents',
    summary: 'Create and edit real .xlsx spreadsheets — formulas, charts, pivot tables — without Excel.',
    description:
      'Excel MCP server: agents build and change spreadsheets in the folder you pick. Reading runs on its own; changing a file asks you first.',
    license: 'MIT',
    author: 'Haris Musa',
    homepage: 'https://github.com/haris-musa/excel-mcp-server',
    runtime: 'python',
    package: 'excel-mcp-server',
    version: '1.1.1',
    command: 'excel-mcp-server',
    args: ['stdio'],
    env: { EXCEL_FILES_PATH: '${option.folder}' },
    options: [folderOption('Spreadsheets folder', 'Where it reads and saves spreadsheets.')],
    folders: { folder: 'write' },
    network: false,
    // Its own labels mark overwriting cells as destructive; for a builder that is its job, so it asks.
    tools: {
      ...asks(
        'create_workbook',
        'import_workbook',
        'create_sheet',
        'rename_sheet',
        'copy_sheet',
        'insert_rows_or_columns',
        'write_range',
        'clear_range',
        'copy_range',
        'format_range',
        'merge_cells',
        'set_sheet_layout',
        'add_conditional_format',
        'add_data_validation',
        'create_table',
        'create_chart',
        'create_summary_table',
      ),
      ...offs('delete_sheet', 'delete_rows_or_columns'),
    },
  },
  {
    folder: 'mcp-duckdb',
    name: 'DuckDB',
    category: 'Data',
    summary: 'Ask questions of CSV, Parquet and Excel files with SQL, fast, on this Mac.',
    description:
      'The DuckDB (MotherDuck) MCP server with a local database in its own folder. It reads data files from the folder you pick; nothing leaves this computer unless you allow the internet.',
    license: 'MIT',
    author: 'MotherDuck',
    homepage: 'https://github.com/motherduckdb/mcp-server-motherduck',
    runtime: 'python',
    package: 'mcp-server-motherduck',
    version: '1.0.8',
    command: 'mcp-server-motherduck',
    args: ['--db-path', '${data}/local.duckdb', '--read-write', '--home-dir', '${data}'],
    options: [folderOption('Data folder', 'It can read data files from here.', false)],
    folders: { folder: 'read' },
    network: false,
    // SQL can change its own database (in its own folder, nothing else): runs on its own,
    // except for local models, which ask.
    tools: { execute_query: { readOnly: false, access: 'auto' } },
  },
  {
    folder: 'mcp-dbhub',
    name: 'SQL databases (DBHub)',
    category: 'Data',
    summary: 'Query SQLite, Postgres, MySQL, SQL Server, MariaDB or Oracle databases.',
    description:
      'DBHub by Bytebase. Give it a connection address (kept in your key store, never shown to agents). Looking at the schema runs on its own; running SQL asks you first, because SQL can change data.',
    license: 'MIT',
    author: 'Bytebase',
    homepage: 'https://github.com/bytebase/dbhub',
    runtime: 'node',
    package: '@bytebase/dbhub',
    version: '1.4.0',
    command: 'dbhub',
    args: ['--transport', 'stdio'],
    env: { DSN: '${secret.dsn}' },
    options: [
      {
        key: 'dsn',
        label: 'Database address',
        type: 'secret',
        required: true,
        help: 'e.g. postgres://user:password@host:5432/db, or sqlite:///path/to/file.db for a file in the folder below',
      },
      folderOption('Folder with database files', 'Only for SQLite: the folder its .db files are in.', false),
    ],
    folders: { folder: 'write' },
    network: true,
    localhost: true,
    tools: asks('execute_sql'),
  },
  {
    folder: 'mcp-duckduckgo',
    name: 'DuckDuckGo search',
    category: 'Web',
    summary: 'Search the web and read results, with no account or key.',
    description:
      'Web search through DuckDuckGo, plus reading a result page. It is rate-limited by DuckDuckGo, so it suits occasional searches.',
    license: 'MIT',
    author: 'Nick Clyde',
    homepage: 'https://github.com/nickclyde/duckduckgo-mcp-server',
    runtime: 'python',
    package: 'duckduckgo-mcp-server',
    version: '0.7.0',
    // The browser-like connection (curl-cffi) keeps DuckDuckGo from mistaking it for a bot.
    extras: ['browser'],
    command: 'duckduckgo-mcp-server',
    network: true,
    tools: reads('search', 'fetch_content', 'expand_link'),
  },
  {
    folder: 'mcp-drawio',
    name: 'draw.io diagrams',
    category: 'Diagrams',
    summary: 'Flowcharts, architecture and org charts as editable draw.io diagrams.',
    description:
      'The official draw.io MCP server (by JGraph). Agents make a diagram from XML, CSV or Mermaid and get a link that opens it, editable, in draw.io; they can also read and update .drawio files in the folder you pick. Searching shapes needs the internet.',
    license: 'Apache-2.0',
    author: 'JGraph',
    homepage: 'https://github.com/jgraph/drawio-mcp',
    runtime: 'node',
    package: '@drawio/mcp',
    version: '1.6.3',
    command: 'drawio-mcp',
    options: [folderOption('Diagrams folder', 'Where it reads and updates .drawio files.', false)],
    folders: { folder: 'write' },
    network: false,
    // Opening a diagram only makes a link (the box keeps it from opening your browser).
    tools: {
      ...reads(
        'open_drawio_xml',
        'open_drawio_csv',
        'open_drawio_mermaid',
        'list_pages',
        'get_page',
        'search_shapes',
      ),
      ...asks('set_page'),
    },
  },
  {
    folder: 'mcp-arxiv',
    name: 'arXiv papers',
    category: 'Research',
    summary: 'Search arXiv, download papers and read them.',
    description:
      'arXiv MCP server: find research papers, keep copies in its own folder and read them as text. Needs the internet to reach arXiv.',
    license: 'Apache-2.0',
    author: 'Joe Blazick',
    homepage: 'https://github.com/blazickjp/arxiv-mcp-server',
    runtime: 'python',
    package: 'arxiv-mcp-server',
    version: '0.7.3',
    command: 'arxiv-mcp-server',
    args: ['--storage-path', '${data}/papers'],
    network: true,
    // Downloads go to its own folder: reading papers, not changing anything of yours.
    tools: {
      ...reads(
        'download_paper',
        'get_paper_latex',
        'list_paper_latex_sections',
        'get_paper_latex_section',
        'check_alerts',
      ),
      ...autos('reindex', 'watch_topic'),
      ...asks('unwatch_topic'),
    },
  },
  {
    folder: 'mcp-sec',
    name: 'SEC filings',
    category: 'Research',
    summary: "Read US companies' SEC filings and financial statements (EDGAR).",
    description:
      "EdgarTools: look up companies, filings (10-K, 10-Q, 8-K…) and financial statements from the SEC's free EDGAR service. The SEC asks every user to give a name and email; it is sent with each request.",
    license: 'MIT',
    author: 'Dwight Gunning',
    homepage: 'https://github.com/dgunning/edgartools',
    runtime: 'python',
    package: 'edgartools',
    version: '5.59.1',
    extras: ['ai'],
    command: 'edgartools-mcp',
    env: { EDGAR_IDENTITY: '${option.identity}' },
    // Every action only looks things up at the SEC.
    tools: reads(
      'edgar_company',
      'edgar_search',
      'edgar_filing',
      'edgar_read',
      'edgar_compare',
      'edgar_ownership',
      'edgar_monitor',
      'edgar_trends',
      'edgar_screen',
      'edgar_text_search',
      'edgar_fund',
      'edgar_proxy',
      'edgar_notes',
    ),
    options: [
      {
        key: 'identity',
        label: 'Your name and email (for the SEC)',
        type: 'string',
        required: true,
        help: 'e.g. "Jane Doe jane@example.com" — the SEC requires it on every request.',
      },
    ],
    network: true,
  },
  // ── With your own key ──
  {
    folder: 'mcp-brave',
    name: 'Brave Search',
    category: 'Web',
    summary: "Search the web, news and images with Brave's independent index (your own API key).",
    description:
      "Brave's official MCP server. Needs a Brave Search API key (free tier available); the key stays in your key store and agents never see it.",
    license: 'MIT',
    author: 'Brave Software',
    homepage: 'https://github.com/brave/brave-search-mcp-server',
    runtime: 'node',
    package: '@brave/brave-search-mcp-server',
    version: '2.1.4',
    command: 'brave-search-mcp-server',
    args: ['--transport', 'stdio'],
    env: { BRAVE_API_KEY: '${secret.api_key}' },
    // Every action is a search.
    tools: reads(
      'brave_web_search',
      'brave_local_search',
      'brave_video_search',
      'brave_image_search',
      'brave_news_search',
      'brave_summarizer',
      'brave_llm_context',
      'brave_place_search',
    ),
    options: [
      {
        key: 'api_key',
        label: 'Brave Search API key',
        type: 'secret',
        required: true,
        help: 'Create one at https://brave.com/search/api/',
      },
    ],
    network: true,
  },
  {
    folder: 'mcp-firecrawl',
    name: 'Firecrawl',
    category: 'Web',
    summary: 'Crawl whole websites and pull out clean text or structured data (your own API key).',
    description:
      "Firecrawl's official MCP server. Needs a Firecrawl API key (or your own Firecrawl server); pages are fetched by Firecrawl's service.",
    license: 'MIT',
    author: 'Firecrawl (Mendable)',
    homepage: 'https://github.com/firecrawl/firecrawl-mcp-server',
    runtime: 'node',
    package: 'firecrawl-mcp',
    version: '3.27.1',
    command: 'firecrawl-mcp',
    env: { FIRECRAWL_API_KEY: '${secret.api_key}' },
    options: [
      {
        key: 'api_key',
        label: 'Firecrawl API key',
        type: 'secret',
        required: true,
        help: 'Create one at https://www.firecrawl.dev/app/api-keys',
      },
    ],
    network: true,
  },
  {
    folder: 'mcp-context7',
    name: 'Context7 docs',
    category: 'Code',
    summary: "Up-to-date documentation for code libraries, so agents don't write against old APIs.",
    description:
      "Upstash's Context7: agents look up current docs and examples for thousands of libraries. Lookups go to Context7's hosted service; a free key gives higher limits.",
    license: 'MIT',
    author: 'Upstash',
    homepage: 'https://github.com/upstash/context7',
    runtime: 'node',
    package: '@upstash/context7-mcp',
    version: '4.1.1',
    command: 'context7-mcp',
    env: { CONTEXT7_API_KEY: '${secret.api_key}' },
    options: [
      {
        key: 'api_key',
        label: 'Context7 API key (optional)',
        type: 'secret',
        help: 'Optional, for higher limits: https://context7.com/dashboard',
      },
    ],
    network: true,
  },
];

function sh(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}): string {
  try {
    return execFileSync(cmd, args, {
      cwd,
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? cwd, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      timeout: 900_000,
    }).toString();
  } catch (err) {
    const e = err as { stderr?: Buffer; message: string };
    throw new Error(e.stderr?.toString().trim() || e.message);
  }
}

/** package-lock.json for one npm package at an exact version (scripts off, parts before CUTOFF). */
function nodeLock(p: Pick, out: string) {
  const tmp = mkdtempSync(join(tmpdir(), 'mcp-lock-'));
  try {
    writeFileSync(
      join(tmp, 'package.json'),
      `${JSON.stringify({ name: `offivelle-${p.folder}`, private: true, dependencies: { [p.package]: p.version } }, null, 2)}\n`,
    );
    sh(
      'npm',
      [
        'install',
        '--package-lock-only',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--omit=dev',
        `--before=${CUTOFF}`,
        '--registry=https://registry.npmjs.org/',
      ],
      tmp,
      { npm_config_userconfig: join(tmp, '.npmrc') },
    );
    for (const f of ['package.json', 'package-lock.json'])
      writeFileSync(join(out, f), readFileSync(join(tmp, f)));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** requirements.txt with every wheel's sha256, for every platform, parts before CUTOFF, no builds. */
function pythonLock(p: Pick, out: string) {
  const uv = process.env.UV ?? 'uv';
  const tmp = mkdtempSync(join(tmpdir(), 'mcp-lock-'));
  try {
    const top = `${p.package}${p.extras?.length ? `[${p.extras.join(',')}]` : ''}==${p.version}`;
    writeFileSync(join(tmp, 'in.txt'), [top, ...(p.add ?? [])].join('\n'));
    // Left-out parts: overridden with a condition that is never true.
    writeFileSync(
      join(tmp, 'overrides.txt'),
      (p.drop ?? []).map((d) => `${d} ; python_version < '0'`).join('\n'),
    );
    sh(
      uv,
      [
        'pip',
        'compile',
        '--quiet',
        '--universal',
        '--generate-hashes',
        '--no-header',
        '--no-annotate',
        '--only-binary',
        ':all:',
        '--python-version',
        p.python ?? '3.12',
        '--exclude-newer',
        CUTOFF,
        '--default-index',
        'https://pypi.org/simple',
        '--overrides',
        'overrides.txt',
        'in.txt',
        '-o',
        'requirements.txt',
      ],
      tmp,
      { UV_NO_CONFIG: '1', UV_CACHE_DIR: join(tmp, 'cache') },
    );
    writeFileSync(join(out, 'requirements.txt'), readFileSync(join(tmp, 'requirements.txt')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const semver = (v: string) => v.replace(/^(\d+\.\d+\.\d+)([a-z]+\d*)$/i, '$1-$2');

function manifest(p: Pick): LibraryManifest {
  return {
    schema: 1,
    id: `offivelle.mcp.${p.folder.replace(/^mcp-/, '')}`,
    name: p.name,
    version: semver(p.version),
    kind: 'mcp',
    summary: p.summary,
    description: p.description,
    category: p.category,
    ...(p.caution ? { caution: p.caution } : {}),
    // Who made it (Offivelle Bots checked and signed this exact version).
    publisher: { name: p.author, url: p.homepage },
    license: p.license,
    homepage: p.homepage,
    source: { type: 'inline' },
    permissions: { network: p.network, files: [], shell: false, connectors: [] },
    options: p.options ?? [],
    spec: {
      runtime: p.runtime,
      command: p.command,
      package: { name: p.package, version: p.version },
      ...(p.args?.length ? { args: p.args } : {}),
      ...(p.env ? { env: p.env } : {}),
      ...(p.python ? { python: p.python } : {}),
      ...(p.folders ? { folders: p.folders } : {}),
      ...(p.localhost ? { localhost: true } : {}),
      ...(p.tools ? { tools: p.tools } : {}),
    },
  };
}

if (import.meta.main ?? process.argv[1]?.endsWith('build-mcp-items.ts')) {
  const args = process.argv.slice(2);
  // --manifests: rewrite the manifests only (keep the lockfiles as they are).
  const manifestsOnly = args.includes('--manifests');
  const only = args.filter((a) => !a.startsWith('--'));
  for (const p of PICKS) {
    if (only.length && !only.includes(p.folder)) continue;
    const out = join(root, 'world', 'library', p.folder);
    if (manifestsOnly) {
      writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest(p), null, 2)}\n`);
      continue;
    }
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    process.stdout.write(`${p.folder}: ${p.package}@${p.version}… `);
    try {
      if (p.runtime === 'node') nodeLock(p, out);
      else pythonLock(p, out);
    } catch (err) {
      rmSync(out, { recursive: true, force: true });
      console.log(`FAILED\n${(err as Error).message}`);
      process.exitCode = 1;
      continue;
    }
    writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest(p), null, 2)}\n`);
    console.log('ok');
  }
}
