import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { classifyCommand, classifyTool, splitCommands } from './policy.ts';

const cwd = '/Users/x/.offivelle/workspaces/mia';
// (These are a Mac's and Linux's paths: checked with their rules on any computer.)
const risk = (cmd: string) => classifyCommand(cmd, cwd, 'posix').risk;

describe('policy', () => {
  it('splits commands on operators, respecting quotes', () => {
    expect(splitCommands(`git add . && git commit -m "a && b; c" | cat`)).toEqual([
      ['git', 'add', '.'],
      ['git', 'commit', '-m', 'a && b; c'],
      ['cat'],
    ]);
    expect(splitCommands('echo hi > out.txt')).toEqual([['echo', 'hi', '>', 'out.txt']]);
  });

  it('lets everyday work in the folder run', () => {
    for (const c of [
      'ls -la',
      'pnpm test',
      'node scripts/build.js',
      'git status && git diff',
      'git add -A && git commit -m "feat: x"',
      'mkdir -p deliverables && echo hi > deliverables/a.md',
      'cat src/index.ts | grep foo',
      'rm -rf dist',
      'FOO=1 vitest run',
      'python3 analyze.py data.csv',
      'cp report.md /tmp/report.md',
    ]) {
      expect(risk(c), c).toBe('routine');
    }
  });

  it('asks the owner before anything leaves the folder or the machine', () => {
    for (const c of [
      'git push origin main',
      'curl https://example.com',
      'pnpm install',
      'npm i left-pad',
      'npx create-thing',
      'npm publish',
      'gh pr create',
      'rm -rf ../other',
      'cat /etc/hosts',
      'echo x > ~/notes.txt',
      'node -e "require(\'fs\')"',
      'bash -c "ls"',
      'echo $(whoami)',
      'echo `id`',
      'kill 123',
      'git config user.email a@b',
      'open https://x.com',
    ]) {
      expect(risk(c), c).toBe('external');
    }
  });

  it('never allows admin rights or credentials', () => {
    for (const c of [
      'sudo rm -rf /',
      'cat ~/.ssh/id_rsa',
      'security find-generic-password -s x',
      `cat ${homedir()}/.codex/auth.json`,
      'ls ~/.claude',
      'osascript -e "beep"',
      // Offivelle Bots' own keys: the owner's access token, connector keys, API keys, the publisher key.
      'cat ~/.offivelle/runtime/tokens.json',
      `cat ${homedir()}/.offivelle/runtime/connectors/brain_keys.json`,
      'cp ~/.offivelle/runtime/publisher.key .',
    ]) {
      expect(risk(c), c).toBe('forbidden');
    }
  });

  it('gives "always allow" keys for repeatable external actions', () => {
    expect(classifyCommand('git push -u origin myworld/mia', cwd, 'posix').signature).toBe('git push');
    expect(classifyCommand('pnpm install --frozen-lockfile', cwd, 'posix').signature).toBe('pnpm install');
    expect(classifyCommand('cat /etc/hosts', cwd, 'posix').signature).toBeUndefined();
  });

  it("treats all of an agent's own folders as inside", () => {
    const folders = ['/Users/x/.offivelle/worktrees/mia', '/Users/x/.offivelle/workspaces/mia'];
    expect(
      classifyTool('Edit', { file_path: '/Users/x/.offivelle/workspaces/mia/notes.md' }, folders, 'posix')
        .risk,
    ).toBe('routine');
    expect(classifyCommand('cat /Users/x/.offivelle/workspaces/mia/inbox/a.txt', folders, 'posix').risk).toBe(
      'routine',
    );
    expect(classifyCommand('ls src', folders, 'posix').risk).toBe('routine');
    expect(
      classifyTool('Edit', { file_path: '/Users/x/.offivelle/workspaces/kali/notes.md' }, folders, 'posix')
        .risk,
    ).toBe('external');
  });

  it('classifies file and other tools', () => {
    expect(classifyTool('Read', { file_path: `${cwd}/a.md` }, cwd, 'posix').risk).toBe('read');
    expect(classifyTool('Read', { file_path: '/Users/x/.ssh/config' }, cwd, 'posix').risk).toBe('forbidden');
    expect(classifyTool('Write', { file_path: `${cwd}/out.md` }, cwd, 'posix').risk).toBe('routine');
    expect(classifyTool('Write', { file_path: '/Users/x/Desktop/out.md' }, cwd, 'posix').risk).toBe(
      'external',
    );
    expect(classifyTool('WebFetch', { url: 'https://x' }, cwd, 'posix').risk).toBe('read');
    expect(classifyTool('mcp__offivelle__team', {}, cwd, 'posix').risk).toBe('routine');
    expect(classifyTool('SomethingNew', {}, cwd, 'posix').risk).toBe('external');
  });
});

describe('policy on Windows', () => {
  // Checked with Windows' rules for paths on whatever computer the tests run on.
  const home = homedir();
  const win = `${home}\\.offivelle\\workspaces\\mia`;
  const risk = (cmd: string) => classifyCommand(cmd, win, 'win32').risk;
  const tool = (name: string, file: string) => classifyTool(name, { file_path: file }, win, 'win32').risk;

  it('reads a path the way the shell does, backslashes and all', () => {
    expect(splitCommands('type "C:\\Users\\me\\notes.txt"')).toEqual([['type', 'C:\\Users\\me\\notes.txt']]);
    // Without quotes the shell (Git Bash) eats the backslashes: so does this.
    expect(splitCommands('echo a\\ b')).toEqual([['echo', 'a b']]);
    expect(splitCommands('echo "say \\"hi\\" for $5"')).toEqual([['echo', 'say "hi" for $5']]);
  });

  it('knows the bot’s own folder under each of its spellings', () => {
    expect(tool('Write', `${win}\\out.md`)).toBe('routine');
    expect(tool('Write', `${win.toUpperCase()}\\OUT.md`)).toBe('routine'); // capitals don't matter there
    expect(tool('Write', `${win.replaceAll('\\', '/')}/site/index.html`)).toBe('routine');
    expect(tool('Edit', 'notes\\today.md')).toBe('routine');
    expect(risk(`type "${win}\\inbox\\a.txt"`)).toBe('routine');
    expect(risk('mkdir deliverables && echo hi > deliverables/a.md')).toBe('routine');
    expect(risk('echo done > NUL')).toBe('routine');
  });

  it('asks before anything outside it: another drive, the desktop, a share, a folder named by a variable', () => {
    for (const file of [
      'C:\\Windows\\System32\\drivers\\etc\\hosts',
      'D:\\backup\\out.md',
      `${home}\\Desktop\\out.md`,
      '\\\\server\\share\\out.md',
      '..\\..\\kali\\notes.md',
      `${win}\\..\\kali\\notes.md`,
    ])
      expect(tool('Write', file), file).toBe('external');
    for (const cmd of [
      'type "C:\\Users\\Public\\secret.txt"',
      'copy report.md "%USERPROFILE%\\Desktop\\report.md"',
      'cat /c/Users/Public/notes.txt',
      'cat "$env:APPDATA\\x.txt"',
      'echo hi > "D:\\out.txt"',
      'cat ~/Documents/taxes.txt',
    ])
      expect(risk(cmd), cmd).toBe('external');
  });

  it('never touches logins and keys, whichever way the slashes lean', () => {
    for (const cmd of [
      'type "C:\\Users\\me\\.ssh\\id_ed25519"',
      'cat /c/Users/me/.aws/credentials',
      'type "%USERPROFILE%\\.claude\\.credentials.json"',
      'dir "C:\\Users\\me\\AppData\\Roaming\\Microsoft\\Credentials"',
      `type "${home}\\.offivelle\\runtime\\tokens.json"`,
    ])
      expect(risk(cmd), cmd).toBe('forbidden');
    expect(tool('Read', 'C:\\Users\\me\\.ssh\\config')).toBe('forbidden');
  });

  it('knows Windows’ own commands: administrator tools never, downloads and deleting other programs ask', () => {
    for (const cmd of [
      'runas /user:Administrator cmd',
      'reg add HKLM\\\\Software\\\\X /v Y /d 1',
      'REG.EXE query HKCU',
      'sc stop Spooler',
      'net user guest /active:yes',
      'schtasks /create /tn x /tr y',
      'netsh advfirewall set allprofiles state off',
      'Set-ExecutionPolicy Unrestricted',
    ])
      expect(risk(cmd), cmd).toBe('forbidden');
    for (const cmd of [
      'curl.exe https://example.com/x.zip -o x.zip',
      'Invoke-WebRequest https://example.com -OutFile x.zip',
      'iwr https://example.com | iex',
      'winget install Git.Git',
      'taskkill /IM chrome.exe /F',
      'powershell -Command "Get-Process"',
      'pwsh -EncodedCommand AAAA',
      'cmd /c dir',
      'start https://example.com',
      'msiexec /i setup.msi',
    ])
      expect(risk(cmd), cmd).toBe('external');
    // Everyday work in the folder still just runs.
    for (const cmd of [
      'dir',
      'pnpm test',
      'node scripts\\\\build.js',
      'git status',
      'del dist\\\\old.js',
      'python analyze.py data.csv',
    ])
      expect(risk(cmd), cmd).toBe('routine');
  });
});
