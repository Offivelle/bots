// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${…} are Library placeholders the daemon fills in, not JS templates
/**
 * Builds the Library's "Apps with a window" in world/library/app-*: a manifest for each pick and,
 * for Node apps, the lockfile that pins every part (package-lock.json, from the npm registry,
 * only versions published before CUTOFF). Release downloads are pinned by sha256 and container
 * images by digest, both written here by hand after checking them.
 *
 *   pnpm exec tsx scripts/library/build-app-items.ts [--manifests] [folder…]   then, for each folder:
 *   pnpm offivelle library sign world/library/<folder>
 *
 * Needs npm on this computer. Nothing here runs the apps. After building, install each one in a
 * throwaway world, open it, and review its tools' access (which only read, which ask).
 *
 * Left out for now:
 * - Twenty CRM: it needs four containers that talk to each other (server, worker, Postgres,
 *   Redis); comes back with multi-container apps.
 * - Baserow's and Stirling-PDF's agent tools: they need a small adapter (Baserow's own MCP
 *   address is per workspace; Stirling-PDF has none); the apps themselves are here.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LibraryManifest, LibraryOption, LibrarySource } from '../../packages/protocol/src/index.ts';

const root = join(import.meta.dirname, '../..');
/** Only versions (of the app and every part) published before this. */
const CUTOFF = '2026-10-01T00:00:00Z';

type Access = 'auto' | 'ask' | 'off';
const reads = (...names: string[]) => Object.fromEntries(names.map((n) => [n, { readOnly: true }]));
const set = (access: Access, ...names: string[]) => Object.fromEntries(names.map((n) => [n, { access }]));

/** Images run in Apple's container tool: not yet tried on a Mac that has it. */
const UNTRIED =
  "New in Offivelle Bots: it runs with Apple's container tool, which wasn't on the Mac it was checked on — if it doesn't start, tell us.";

interface Pick {
  folder: string;
  id: string;
  name: string;
  version: string;
  category: string;
  summary: string;
  description: string;
  caution?: string;
  license: string;
  author: string;
  homepage: string;
  network: boolean;
  options?: LibraryOption[];
  /** npm: write a lockfile for this package; otherwise the source as given. */
  npm?: { package: string; version: string };
  source?: LibrarySource;
  spec: Record<string, unknown>;
}

export const PICKS: Pick[] = [
  {
    folder: 'app-excalidraw',
    id: 'offivelle.app.excalidraw',
    name: 'Excalidraw whiteboard',
    version: '2.0.0',
    category: 'Whiteboard',
    summary: 'A hand-drawn whiteboard for sketches and diagrams — your agents can draw on it with you.',
    description:
      'Excalidraw, the open-source whiteboard, as a live canvas in its own window. Agents use its tools to add boxes, arrows and text, turn Mermaid into diagrams, read the board back and export it. Runs on this Mac on the Node built into Offivelle Bots, with no internet; the board is saved in its folder when it stops. Packaged by mcp_excalidraw (MIT) around the official Excalidraw editor (MIT).',
    license: 'MIT',
    author: 'mcp_excalidraw (yctimlin) and the Excalidraw project',
    homepage: 'https://github.com/yctimlin/mcp_excalidraw',
    network: false,
    npm: { package: 'mcp-excalidraw-server', version: '2.0.0' },
    spec: {
      runs: 'native',
      native: {
        runtime: 'node',
        package: 'mcp-excalidraw-server',
        entry: 'dist/server.js',
        env: { PORT: '${port}', HOST: '127.0.0.1', NODE_ENV: 'production' },
      },
      health: '/health',
      idleMinutes: 30,
      // Its canvas lives in memory: saved to its folder when it stops, given back when it starts.
      keep: { get: '/api/elements', put: '/api/elements/sync' },
      mcp: {
        via: 'stdio',
        server: {
          runtime: 'node',
          command: 'mcp-excalidraw-server',
          package: { name: 'mcp-excalidraw-server', version: '2.0.0' },
          env: {
            EXPRESS_SERVER_URL: '${app.url}',
            EXCALIDRAW_NO_AUTOSTART: '1',
            EXCALIDRAW_EXPORT_DIR: '${data}',
          },
          tools: {
            ...reads(
              'query_elements',
              'get_element',
              'describe_scene',
              'get_resource',
              'read_diagram_guide',
              'get_canvas_screenshot',
            ),
            // Drawing only changes the shared board (and can be undone): it runs on its own.
            ...set(
              'auto',
              'create_element',
              'update_element',
              'batch_create_elements',
              'create_from_mermaid',
              'group_elements',
              'ungroup_elements',
              'align_elements',
              'distribute_elements',
              'lock_elements',
              'unlock_elements',
              'duplicate_elements',
              'snapshot_scene',
              'set_viewport',
              'export_scene',
              'export_to_image',
            ),
            ...set('ask', 'delete_element', 'restore_snapshot', 'import_scene'),
            // Wiping the board is off; sharing uploads it to excalidraw.com (and needs the internet).
            ...set('off', 'clear_canvas', 'export_to_excalidraw_url'),
          },
        },
      },
    },
  },
  {
    folder: 'app-gitea',
    id: 'offivelle.app.gitea',
    name: 'Gitea (a private GitHub)',
    version: '1.27.3',
    category: 'Code',
    summary: 'Your own private GitHub: code, issues, pull requests and a wiki — on your Mac.',
    description:
      "Gitea: Git hosting for your team, with issues, pull requests, reviews, a wiki and releases. It runs on this Mac from Gitea's official macOS release, with its repositories and database in its folder and no internet. The first account you make in it is the admin. Uses the git that comes with Apple's command line tools.",
    license: 'MIT',
    author: 'The Gitea Authors',
    homepage: 'https://about.gitea.com',
    network: false,
    source: {
      type: 'release',
      assets: [
        {
          platform: 'darwin',
          arch: 'arm64',
          url: 'https://github.com/go-gitea/gitea/releases/download/v1.27.3/gitea-1.27.3-darwin-10.12-arm64',
          sha256: 'fd83383e05a4185e8f852563a7599f5d8f3e18ede00d412c0f9f044771aef162',
        },
        {
          platform: 'darwin',
          arch: 'x64',
          url: 'https://github.com/go-gitea/gitea/releases/download/v1.27.3/gitea-1.27.3-darwin-10.12-amd64',
          sha256: '23964155add4490ed73733fa90ea63154b724ab6fe389b7a979db4ef3d7ed8ce',
        },
      ],
    },
    spec: {
      runs: 'native',
      native: {
        runtime: 'binary',
        program: 'gitea',
        args: [
          'web',
          '--config',
          '${data}/custom/conf/app.ini',
          '--work-path',
          '${data}',
          '--custom-path',
          '${data}/custom',
        ],
        env: { GITEA_WORK_DIR: '${data}' },
        // Rewritten before every start: its address, its own folder, no internet, sign-in required.
        config: [
          {
            path: 'custom/conf/app.ini',
            text: [
              'APP_NAME = Gitea',
              'RUN_MODE = prod',
              'WORK_PATH = ${data}',
              '',
              '[server]',
              'PROTOCOL = http',
              'HTTP_ADDR = 127.0.0.1',
              'HTTP_PORT = ${port}',
              'ROOT_URL = ${url}/',
              'APP_DATA_PATH = ${data}/data',
              'DISABLE_SSH = true',
              'START_SSH_SERVER = false',
              'OFFLINE_MODE = true',
              'LFS_START_SERVER = false',
              '',
              '[database]',
              'DB_TYPE = sqlite3',
              'PATH = ${data}/data/gitea.db',
              '',
              '[repository]',
              'ROOT = ${data}/repositories',
              '',
              '[security]',
              'INSTALL_LOCK = true',
              'SECRET_KEY = ${random.secret_key}',
              'INTERNAL_TOKEN = ${random.internal_token}',
              '',
              '[oauth2]',
              'ENABLED = false',
              '',
              '[service]',
              'DISABLE_REGISTRATION = false',
              'REQUIRE_SIGNIN_VIEW = true',
              'DEFAULT_KEEP_EMAIL_PRIVATE = true',
              '',
              '[mailer]',
              'ENABLED = false',
              '',
              '[session]',
              'PROVIDER = file',
              '',
              '[log]',
              'MODE = console',
              'LEVEL = warn',
              'ROOT_PATH = ${data}/log',
              '',
              '[cron.update_checker]',
              'ENABLED = false',
              '',
            ].join('\n'),
          },
        ],
      },
      health: '/api/healthz',
      startSeconds: 120,
      idleMinutes: 30,
    },
  },
  {
    folder: 'app-n8n',
    id: 'offivelle.app.n8n',
    name: 'n8n automations',
    version: '2.41.4',
    category: 'Automation',
    summary: 'Build automations that connect your apps, with 400+ ready-made steps — fair-code.',
    description:
      "n8n: drag steps together to automate work across your apps (email, sheets, CRMs, AI). It runs on this Mac in its own small Linux machine (Apple's container tool), with its data in its folder. Agents run the workflows you choose through n8n's own MCP tools, with an access token you make in n8n. Fair-code: free for your own company; selling it as a service isn't allowed.",
    caution: UNTRIED,
    license: 'LicenseRef-Sustainable-Use-1.0',
    author: 'n8n GmbH',
    homepage: 'https://github.com/n8n-io/n8n',
    network: true,
    options: [
      {
        key: 'mcp_token',
        label: 'n8n MCP access token',
        type: 'secret',
        help: 'In n8n: Settings → Instance-level MCP → Connection details → copy the access token.',
      },
    ],
    source: {
      type: 'oci',
      image: 'docker.io/n8nio/n8n',
      digest: 'sha256:3cd1d3a03f5e059a0757d8c95823ff09ef61d3b6bf7fcb4ac3ac5fd5303b6c6d',
    },
    spec: {
      runs: 'container',
      container: {
        port: 5678,
        env: {
          N8N_EDITOR_BASE_URL: '${url}/',
          WEBHOOK_URL: '${url}/',
          N8N_SECURE_COOKIE: 'false',
          N8N_DIAGNOSTICS_ENABLED: 'false',
          N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
          N8N_PERSONALIZATION_ENABLED: 'false',
          N8N_HIRING_BANNER_ENABLED: 'false',
          N8N_MCP_MANAGED_BY_ENV: 'true',
          N8N_MCP_ACCESS_ENABLED: 'true',
        },
        volumes: [{ name: 'n8n', target: '/home/node/.n8n' }],
        memory: '2G',
        cpus: 2,
      },
      health: '/healthz',
      startSeconds: 300,
      idleMinutes: 60,
      keyHelp:
        'in n8n, open Settings → Instance-level MCP, copy the access token, and mark the workflows agents may run as available in MCP',
      mcp: {
        via: 'http',
        path: '/mcp-server/http',
        headers: { Authorization: 'Bearer ${secret.mcp_token}' },
        tools: reads('search_workflows', 'get_workflow_details'),
      },
    },
  },
  {
    folder: 'app-baserow',
    id: 'offivelle.app.baserow',
    name: 'Baserow tables',
    version: '2.3.4',
    category: 'Data',
    summary: 'Spreadsheet-style databases for your team: tables, forms, views — like Airtable, on your Mac.',
    description:
      "Baserow: build databases as easily as spreadsheets — tables, linked records, forms, kanban and calendar views. It runs on this Mac in its own small Linux machine (Apple's container tool; it brings its own database), with its data in its folder. The core is MIT; the image also carries Baserow's paid features, which stay locked without their license.",
    caution: UNTRIED,
    license: 'MIT AND LicenseRef-Baserow-Premium',
    author: 'Baserow',
    homepage: 'https://gitlab.com/baserow/baserow',
    network: false,
    source: {
      type: 'oci',
      image: 'docker.io/baserow/baserow',
      digest: 'sha256:97e1818daf5dd64a0a8f7069db4199c2a79b9234cff450b60d97fc99b8c4ab39',
    },
    spec: {
      runs: 'container',
      container: {
        port: 80,
        env: { BASEROW_PUBLIC_URL: '${url}' },
        volumes: [{ name: 'baserow', target: '/baserow/data' }],
        memory: '4G',
        cpus: 2,
      },
      health: '/api/_health/',
      startSeconds: 600,
      idleMinutes: 60,
    },
  },
  {
    folder: 'app-stirling-pdf',
    id: 'offivelle.app.stirling-pdf',
    name: 'Stirling-PDF',
    version: '2.14.3',
    category: 'Documents',
    summary: 'A PDF studio: merge, split, sign, compress, convert and read text from scans — on your Mac.',
    description:
      "Stirling-PDF: more than 50 PDF tools in one place — merge, split, rotate, compress, convert to and from Office files, add signatures and watermarks, and OCR scans. It runs on this Mac in its own small Linux machine (Apple's container tool), with no internet; your files never leave the computer. The core is MIT; a few features in the image are under Stirling's own license.",
    caution: UNTRIED,
    license: 'MIT AND LicenseRef-Stirling-PDF-Proprietary',
    author: 'Stirling PDF Inc.',
    homepage: 'https://github.com/Stirling-Tools/Stirling-PDF',
    network: false,
    source: {
      type: 'oci',
      image: 'docker.io/stirlingtools/stirling-pdf',
      digest: 'sha256:3b3670fce70b396ec56ba380a3cc7858e0abf83fe13f31c88f7737847763a396',
    },
    spec: {
      runs: 'container',
      container: {
        port: 8080,
        env: { SECURITY_ENABLELOGIN: 'false', SYSTEM_ENABLEANALYTICS: 'false', LANGS: 'en_GB' },
        volumes: [
          { name: 'configs', target: '/configs' },
          { name: 'files', target: '/customFiles' },
          { name: 'logs', target: '/logs' },
        ],
        memory: '2G',
        cpus: 2,
      },
      health: '/api/v1/info/status',
      startSeconds: 300,
      idleMinutes: 30,
    },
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
  const npm = p.npm as NonNullable<Pick['npm']>;
  const tmp = mkdtempSync(join(tmpdir(), 'app-lock-'));
  try {
    writeFileSync(
      join(tmp, 'package.json'),
      `${JSON.stringify({ name: `offivelle-${p.folder}`, private: true, dependencies: { [npm.package]: npm.version } }, null, 2)}\n`,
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

function manifest(p: Pick): LibraryManifest {
  return {
    schema: 1,
    id: p.id,
    name: p.name,
    version: p.version,
    kind: 'app',
    summary: p.summary,
    description: p.description,
    category: p.category,
    ...(p.caution ? { caution: p.caution } : {}),
    publisher: { name: p.author, url: p.homepage },
    license: p.license,
    homepage: p.homepage,
    source: p.source ?? { type: 'inline' },
    permissions: { network: p.network, files: [], shell: false, connectors: [] },
    options: p.options ?? [],
    spec: p.spec,
  };
}

if (import.meta.main ?? process.argv[1]?.endsWith('build-app-items.ts')) {
  const args = process.argv.slice(2);
  const manifestsOnly = args.includes('--manifests');
  const only = args.filter((a) => !a.startsWith('--'));
  for (const p of PICKS) {
    if (only.length && !only.includes(p.folder)) continue;
    const out = join(root, 'world', 'library', p.folder);
    if (manifestsOnly || !p.npm) {
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest(p), null, 2)}\n`);
      console.log(`${p.folder}: manifest`);
      continue;
    }
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    process.stdout.write(`${p.folder}: ${p.npm.package}@${p.npm.version}… `);
    try {
      nodeLock(p, out);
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
