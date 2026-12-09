import { homedir, tmpdir } from 'node:os';
import { posix, win32 } from 'node:path';
import { here } from '@offivelle/runtime';

/**
 * Which rules for paths apply: this computer's by default. Windows paths (C:\…, \\server\…,
 * %USERPROFILE%, and /c/… as Git Bash writes them) are understood when it is 'win32'. Tests name
 * it, so both are checked on any computer.
 */
export type PathRules = 'posix' | 'win32';
const HERE: PathRules = process.platform === 'win32' ? 'win32' : 'posix';

/**
 * read      — looks at things; always allowed
 * routine   — changes only the agent's own folder (edits, tests, local git); allowed and logged
 * external  — leaves the folder or the machine, or can't be read with confidence; the owner decides
 * forbidden — never (admin rights, credentials, system settings)
 */
export type Risk = 'read' | 'routine' | 'external' | 'forbidden';

export interface Verdict {
  risk: Risk;
  /** Plain-language reason, shown to the owner and returned to the agent. */
  why: string;
  /**
   * Short key for "always allow this" (e.g. "git push", "pnpm install"). Only for external
   * actions that can sensibly be allowed again.
   */
  signature?: string;
}

/** Credential stores and secrets: touching these is forbidden, whatever the command. */
// (Either slash: on Windows the same folders are written C:\Users\name\.ssh.)
const SECRET_PATHS =
  /(^|[\s"'=/~\\])(\.ssh|\.aws|\.azure|\.gnupg|\.claude|\.codex|\.netrc|\.npmrc|\.pypirc|\.docker[\\/]config\.json|\.config[\\/]gh|Library[\\/]Keychains|AppData[\\/](Roaming|Local)[\\/]Microsoft[\\/](Credentials|Protect|Vault)|\.credentials\.json|auth\.json|id_rsa|id_ed25519|id_ecdsa|(?:\.my-world|\.offivelle)[\\/]runtime|publisher\.key)(\b|[\\/]|$)/i;
/** Commands that need admin rights or change the system. */
const FORBIDDEN_CMDS = new Set([
  'sudo',
  'su',
  'doas',
  'security',
  'launchctl',
  'diskutil',
  'dd',
  'mkfs',
  'shutdown',
  'reboot',
  'halt',
  'crontab',
  'osascript',
  'csrutil',
  'spctl',
  'systemsetup',
  'networksetup',
  'scutil',
  'dscl',
  'passwd',
  // Windows: administrator rights, the registry, services, accounts, disks.
  'runas',
  'gsudo',
  'reg',
  'regedit',
  'sc',
  'net',
  'netsh',
  'bcdedit',
  'schtasks',
  'takeown',
  'icacls',
  'cacls',
  'diskpart',
  'format',
  'wmic',
  'vssadmin',
  'cipher',
  'manage-bde',
  'set-executionpolicy',
]);
/** Network tools and things that reach outside the machine. */
const NETWORK_CMDS = new Set([
  'curl',
  'wget',
  'ssh',
  'scp',
  'sftp',
  'rsync',
  'ftp',
  'nc',
  'ncat',
  'netcat',
  'telnet',
  'docker',
  'podman',
  'kubectl',
  'gh',
  'aws',
  'gcloud',
  'az',
  'vercel',
  'netlify',
  'fly',
  'heroku',
  'firebase',
  'open',
  'brew',
  'mail',
  'sendmail',
  // Windows: downloads, other programs, installers.
  'invoke-webrequest',
  'iwr',
  'invoke-restmethod',
  'irm',
  'start-bitstransfer',
  'bitsadmin',
  'certutil',
  'start',
  'start-process',
  'explorer',
  'winget',
  'choco',
  'scoop',
  'msiexec',
]);
/** Interpreters that run code given inline — the code can't be inspected here. */
const INLINE_CODE: Record<string, RegExp> = {
  node: /^(-e|--eval|-p|--print)$/,
  bun: /^(-e|--eval)$/,
  deno: /^eval$/,
  python: /^-c$/,
  python3: /^-c$/,
  perl: /^-[a-zA-Z]*e$/,
  ruby: /^-e$/,
  php: /^-r$/,
  bash: /^-[a-zA-Z]*c$/,
  sh: /^-[a-zA-Z]*c$/,
  zsh: /^-[a-zA-Z]*c$/,
  fish: /^-c$/,
  powershell: /^-(c|command|e|ec|enc|encodedcommand|f|file)$/i,
  pwsh: /^-(c|command|e|ec|enc|encodedcommand|f|file)$/i,
  cmd: /^\/[ck]$/i,
};
const PROCESS_CMDS = new Set(['kill', 'killall', 'pkill', 'renice', 'taskkill', 'tskill', 'stop-process']);

/** A command's own name: without its folder, in small letters, without .exe and the like. */
const commandName = (raw: string) =>
  (raw.split(/[\\/]/).pop() as string).toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, '');
/** Package managers: installing runs code from the internet; publishing ships it. */
const PKG = new Set([
  'npm',
  'pnpm',
  'yarn',
  'bun',
  'npx',
  'pnpx',
  'pip',
  'pip3',
  'uv',
  'cargo',
  'gem',
  'go',
  'poetry',
]);
const PKG_NETWORK =
  /^(i|install|add|update|upgrade|up|ci|dlx|exec|x|create|init|get|sync|remove|rm|uninstall)$/;
const PKG_PUBLISH = /^(publish|deploy|release|login|adduser|token|owner|access|unpublish|dist-tag)$/;
/** Git subcommands that only touch the local repository. */
const GIT_LOCAL = new Set([
  'status',
  'diff',
  'log',
  'show',
  'add',
  'commit',
  'branch',
  'checkout',
  'switch',
  'restore',
  'stash',
  'merge',
  'rebase',
  'reset',
  'rev-parse',
  'ls-files',
  'blame',
  'grep',
  'tag',
  'mv',
  'rm',
  'clean',
  'cherry-pick',
  'revert',
  'describe',
  'shortlog',
  'fetch',
  'pull',
  'init',
  'apply',
  'format-patch',
  'notes',
  'reflog',
  'whatchanged',
]);
/** Places outside the folder that commands may still mention. */
const OK_PATHS = [
  '/dev/null',
  '/dev/stdout',
  '/dev/stderr',
  '/tmp',
  '/private/tmp',
  '/usr',
  '/bin',
  '/opt/homebrew',
];

const READ_TOOLS = new Set([
  'Read',
  'Grep',
  'Glob',
  'LS',
  'NotebookRead',
  'ToolSearch',
  // The agent's own plan for the job: nothing outside its head changes.
  'TodoWrite',
  'TaskCreate',
  'TaskUpdate',
  'TaskList',
  'TaskGet',
]);
const WEB_TOOLS = new Set(['WebSearch', 'WebFetch']);
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** Split a shell command into simple commands (on ; && || | and newlines), respecting quotes. */
export function splitCommands(cmd: string, rules: PathRules = 'posix'): string[][] {
  const out: string[][] = [];
  let words: string[] = [];
  let word = '';
  let quote: '"' | "'" | null = null;
  let hasWord = false;
  const endWord = () => {
    if (hasWord) words.push(word);
    word = '';
    hasWord = false;
  };
  const endCmd = () => {
    endWord();
    if (words.length) out.push(words);
    words = [];
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i] as string;
    if (quote) {
      if (c === quote) quote = null;
      // Inside "…" a backslash only counts before $ ` " \ and a line break; otherwise it stays
      // (so "C:\Users\me" keeps its backslashes, as the shell itself reads it).
      else if (c === '\\' && quote === '"' && i + 1 < cmd.length && '$`"\\\n'.includes(cmd[i + 1] as string))
        word += cmd[++i];
      else word += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      hasWord = true;
      continue;
    }
    // (On Windows a backslash outside quotes is part of a path, C:\tools\x.exe: it stays.)
    if (c === '\\' && i + 1 < cmd.length && rules === 'posix') {
      word += cmd[++i];
      hasWord = true;
      continue;
    }
    if (c === ';' || c === '\n' || c === '|' || c === '&') {
      endCmd();
      if ((c === '|' || c === '&') && cmd[i + 1] === c) i++;
      continue;
    }
    if (c === ' ' || c === '\t') {
      endWord();
      continue;
    }
    if (c === '>' || c === '<') {
      endWord();
      // Keep redirections as their own word so their target can be checked.
      let op = c;
      while (cmd[i + 1] === '>' || cmd[i + 1] === '&') op += cmd[++i];
      words.push(op);
      continue;
    }
    word += c;
    hasWord = true;
  }
  endCmd();
  return out;
}

/** The agent's own folders: where it works first (relative paths start there), then any others. */
export type Folders = string | readonly string[];

function inside(path: string, folders: Folders, rules: PathRules = HERE): boolean {
  const list = typeof folders === 'string' ? [folders] : folders;
  if (rules === 'win32') return insideWindows(path, list);
  const home = homedir();
  // (A home folder that is not written this way, C:\Users\me, cannot be placed: outside.)
  if (path.startsWith('~') && !posix.isAbsolute(home)) return false;
  const expanded = path.startsWith('~') ? home + path.slice(1) : path;
  const abs = posix.isAbsolute(expanded)
    ? posix.normalize(expanded)
    : posix.resolve(list[0] ?? '/', expanded);
  return (
    list.some((f) => {
      const root = posix.normalize(f);
      return abs === root || abs.startsWith(`${root}/`);
    }) || OK_PATHS.some((p) => abs === p || abs.startsWith(`${p}/`))
  );
}

/** Names Windows shells use for the home folder and the temporary folder. */
const WINDOWS_HOME = /^(%userprofile%|\$env:userprofile|\$home|%homedrive%%homepath%)(?=$|[\\/])/i;
const WINDOWS_TEMP = /^(%temp%|%tmp%|\$env:temp|\$env:tmp)(?=$|[\\/])/i;

/**
 * The same question on Windows, where one folder has several spellings: C:\Users\me\x,
 * C:/Users/me/x, /c/Users/me/x (Git Bash), ~\x, %USERPROFILE%\x. Capital and small letters
 * are the same there. A name it cannot resolve (another %VARIABLE%) counts as outside.
 */
function insideWindows(path: string, list: readonly string[]): boolean {
  const lower = path.toLowerCase();
  if (['/dev/null', '/dev/stdout', '/dev/stderr', 'nul'].includes(lower)) return true;
  let p = path;
  if (p.startsWith('~')) p = homedir() + p.slice(1);
  else if (WINDOWS_HOME.test(p)) p = homedir() + p.replace(WINDOWS_HOME, '');
  else if (WINDOWS_TEMP.test(p)) p = tmpdir() + p.replace(WINDOWS_TEMP, '');
  else if (lower === '/tmp' || lower.startsWith('/tmp/')) p = tmpdir() + p.slice(4);
  // Git Bash writes drive C as /c/…
  else if (/^\/[a-z](\/|$)/i.test(p)) p = `${p[1]}:${p.slice(2) || '/'}`;
  if (/[%$]/.test(p)) return false;
  const abs = (win32.isAbsolute(p) ? win32.normalize(p) : win32.resolve(list[0] ?? 'C:\\', p)).toLowerCase();
  const under = (root: string) => {
    const r = win32.normalize(root).toLowerCase().replace(/\\+$/, '');
    return abs === r || abs.startsWith(`${r}\\`);
  };
  return list.some(under) || under(tmpdir());
}

function looksLikePath(word: string, rules: PathRules = HERE): boolean {
  if (word.startsWith('/') || word.startsWith('~') || word.startsWith('..') || word.includes('/../'))
    return true;
  if (rules !== 'win32') return false;
  return (
    /^[a-z]:[\\/]/i.test(word) || // C:\… or C:/…
    word.startsWith('\\\\') || // \\server\share
    word.includes('\\..\\') ||
    /^(%[a-z_()0-9]+%|\$env:[a-z_]+|\$home)/i.test(word) ||
    word.toLowerCase() === 'nul'
  );
}

const worst = (a: Verdict, b: Verdict): Verdict => {
  const order: Risk[] = ['read', 'routine', 'external', 'forbidden'];
  return order.indexOf(b.risk) > order.indexOf(a.risk) ? b : a;
};

/** One simple command (already split), e.g. ["git", "push", "origin", "main"]. */
function classifySimple(words: string[], cwd: Folders, rules: PathRules = HERE): Verdict {
  // Skip leading VAR=value assignments and harmless wrappers.
  let i = 0;
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] as string)) i++;
  while (i < words.length && ['command', 'time', 'nice', 'nohup', 'env'].includes(words[i] as string)) i++;
  const rest = words.slice(i);
  const raw = rest[0];
  if (!raw) return { risk: 'routine', why: 'sets a variable' };
  const name = commandName(raw);
  const args = rest.slice(1);

  if (FORBIDDEN_CMDS.has(name))
    return { risk: 'forbidden', why: `${name} needs admin rights or changes system settings` };
  if (NETWORK_CMDS.has(name)) {
    return { risk: 'external', why: here(`${name} reaches outside this Mac`), signature: name };
  }
  if (PROCESS_CMDS.has(name))
    return { risk: 'external', why: `${name} stops other programs`, signature: name };
  const inline = INLINE_CODE[name.replace(/[\d.]+$/, '')] ?? INLINE_CODE[name];
  if (inline && args.some((a) => inline.test(a))) {
    return { risk: 'external', why: `runs code given inline to ${name}, which can't be checked first` };
  }
  if (name === 'eval' || name === 'exec' || name === 'source' || name === '.') {
    return { risk: 'external', why: `${name} runs commands that can't be checked first` };
  }
  if (name === 'git') {
    const sub = args.find((a) => !a.startsWith('-'));
    if (sub === 'push')
      return { risk: 'external', why: 'git push sends code to a shared repository', signature: 'git push' };
    if (
      sub === 'config' ||
      sub === 'remote' ||
      sub === 'submodule' ||
      sub === 'worktree' ||
      sub === 'clone'
    ) {
      return {
        risk: 'external',
        why: `git ${sub} changes how the repository connects or behaves`,
        signature: `git ${sub}`,
      };
    }
    if (args.includes('-C') || args.some((a) => a.startsWith('--git-dir') || a.startsWith('--work-tree'))) {
      return { risk: 'external', why: 'git pointed at another repository' };
    }
    if (sub && !GIT_LOCAL.has(sub))
      return { risk: 'external', why: `git ${sub} isn't on the local-only list`, signature: `git ${sub}` };
  }
  if (PKG.has(name)) {
    const sub = args.find((a) => !a.startsWith('-'));
    if (sub && PKG_PUBLISH.test(sub)) {
      return {
        risk: 'external',
        why: `${name} ${sub} publishes or changes accounts`,
        signature: `${name} ${sub}`,
      };
    }
    if (name === 'npx' || name === 'pnpx' || (sub && PKG_NETWORK.test(sub))) {
      return {
        risk: 'external',
        why: `${name}${sub ? ` ${sub}` : ''} downloads and runs code from the internet`,
        signature: name === 'npx' || name === 'pnpx' ? name : `${name} ${sub}`,
      };
    }
  }
  // Anything pointing outside the folder (arguments or redirection targets).
  for (let k = 0; k < args.length; k++) {
    const a = args[k] as string;
    const target = /^[<>]/.test(a) ? args[k + 1] : a;
    if (target && looksLikePath(target, rules) && !inside(target, cwd, rules)) {
      return { risk: 'external', why: `touches ${target}, outside its folder` };
    }
  }
  return { risk: 'routine', why: 'works inside its own folder' };
}

/** Commands that delete files. */
const DELETE_CMDS = new Set([
  'rm',
  'rmdir',
  'unlink',
  'shred',
  'srm',
  'trash',
  'del',
  'erase',
  'rd',
  'remove-item',
  'ri',
]);

/**
 * Why a command the owner is asked about is high risk, or undefined for everyday ones. High risk
 * = deleting, pushing or publishing code, installing, sending things outside this Mac, or code
 * that can't be checked first. These never get a one-tap approve on the phone.
 */
export function highRiskCommand(command: string): string | undefined {
  if (/\$\(|`|<\(|>\(/.test(command)) return 'runs a hidden command that can’t be checked first';
  for (const words of splitCommands(command)) {
    let i = 0;
    while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] as string)) i++;
    while (i < words.length && ['command', 'time', 'nice', 'nohup', 'env'].includes(words[i] as string)) i++;
    const name = commandName(words[i] ?? '');
    const args = words.slice(i + 1);
    const sub = args.find((a) => !a.startsWith('-'));
    if (!name) continue;
    if (DELETE_CMDS.has(name)) return 'deletes files';
    if (name === 'git' && sub === 'push') return 'pushes code';
    if (PKG.has(name) && sub && PKG_PUBLISH.test(sub)) return 'publishes or changes accounts';
    if (
      name === 'npx' ||
      name === 'pnpx' ||
      name === 'brew' ||
      (PKG.has(name) && sub && PKG_NETWORK.test(sub))
    )
      return 'installs software';
    if (NETWORK_CMDS.has(name) && name !== 'open') return here('sends things outside this Mac');
    const inline = INLINE_CODE[name.replace(/[\d.]+$/, '')] ?? INLINE_CODE[name];
    if ((inline && args.some((a) => inline.test(a))) || ['eval', 'exec', 'source', '.'].includes(name))
      return 'runs code that can’t be checked first';
  }
  return undefined;
}

/** Risk of one shell command line. */
export function classifyCommand(command: string, cwd: Folders, rules: PathRules = HERE): Verdict {
  if (SECRET_PATHS.test(command)) return { risk: 'forbidden', why: 'touches login or credential files' };
  if (/\$\(|`|<\(|>\(/.test(command)) {
    return {
      risk: 'external',
      why: 'contains a hidden sub-command ($(…) or backticks) that can’t be checked first',
    };
  }
  const commands = splitCommands(command);
  if (commands.length === 0) return { risk: 'routine', why: 'empty command' };
  let verdict: Verdict = { risk: 'read', why: '' };
  for (const words of commands) verdict = worst(verdict, classifySimple(words, cwd, rules));
  return verdict.risk === 'read' ? { risk: 'routine', why: 'works inside its own folder' } : verdict;
}

/** Risk of one tool call by an agent working in `cwd`. */
export function classifyTool(
  tool: string,
  input: Record<string, unknown>,
  cwd: Folders,
  rules: PathRules = HERE,
): Verdict {
  if (READ_TOOLS.has(tool)) {
    const p =
      typeof input.file_path === 'string'
        ? input.file_path
        : typeof input.path === 'string'
          ? input.path
          : '';
    if (p && SECRET_PATHS.test(p)) return { risk: 'forbidden', why: 'reads login or credential files' };
    return { risk: 'read', why: 'reads' };
  }
  if (WEB_TOOLS.has(tool)) return { risk: 'read', why: 'reads the web' };
  if (/^mcp__(offivelle|myworld)__/.test(tool)) return { risk: 'routine', why: 'company tool' };
  if (FILE_TOOLS.has(tool)) {
    const p =
      typeof input.file_path === 'string'
        ? input.file_path
        : typeof input.notebook_path === 'string'
          ? input.notebook_path
          : '';
    if (p && SECRET_PATHS.test(p)) return { risk: 'forbidden', why: 'changes login or credential files' };
    if (p && !inside(p, cwd, rules)) return { risk: 'external', why: `writes ${p}, outside its folder` };
    return { risk: 'routine', why: 'edits a file in its own folder' };
  }
  if (tool === 'Bash') {
    const command = typeof input.command === 'string' ? input.command : '';
    return classifyCommand(command, cwd, rules);
  }
  return { risk: 'external', why: `${tool} isn't on the known-safe list` };
}
