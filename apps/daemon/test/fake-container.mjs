// A pretend `container` (Apple's container tool) for Library tests. It records every call, and
// `run` starts the fake app (test/fake-app.mjs) on the published port, as a container would.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const state = process.env.FAKE_CONTAINER_STATE ?? '/tmp/fake-container';
mkdirSync(state, { recursive: true });
const args = process.argv.slice(2);
appendFileSync(join(state, 'calls.jsonl'), `${JSON.stringify(args)}\n`);

const fail = (msg) => {
  process.stderr.write(`${msg}\n`);
  process.exit(1);
};
const kill = (name) => {
  const pidFile = join(state, `c-${name}.pid`);
  if (!existsSync(pidFile)) return;
  try {
    process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGTERM');
  } catch {
    // gone
  }
  rmSync(pidFile, { force: true });
};

const [a, b, ...rest] = args;
if (a === '--version') {
  process.stdout.write('container CLI version 1.5.0 (build: release)\n');
} else if (a === 'system' && b === 'status') {
  if (!existsSync(join(state, 'running'))) fail('apiserver is not running');
  process.stdout.write('apiserver is running\n');
} else if (a === 'system' && b === 'start') {
  writeFileSync(join(state, 'running'), '1');
} else if (a === 'image' && (b === 'pull' || b === 'delete')) {
  if (!String(rest.at(-1)).includes('@sha256:')) fail('fake: images must be pinned by digest');
} else if (a === 'network' && b === 'inspect') {
  if (!existsSync(join(state, `net-${rest.at(-1)}`))) fail('network not found');
} else if (a === 'network' && b === 'create') {
  writeFileSync(join(state, `net-${rest.at(-1)}`), JSON.stringify(rest));
} else if (a === 'delete' || a === 'stop') {
  kill(args.at(-1));
} else if (a === 'run') {
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const name = opt('--name');
  const [host, hostPort] = String(opt('--publish')).split(':');
  if (host !== '127.0.0.1') fail('fake: published on more than this computer');
  const env = { PATH: '/usr/bin:/bin', FAKE_APP_TITLE: 'in a container' };
  const envFile = opt('--env-file');
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) env[line.slice(0, i)] = line.slice(i + 1);
  }
  const volume = opt('--volume');
  const home = volume ? volume.split(':')[0] : state;
  writeFileSync(join(state, `c-${name}.env`), JSON.stringify(env));
  const child = spawn(process.execPath, [process.env.FAKE_APP, hostPort], {
    env: { ...env, HOME: home, PORT: hostPort },
    detached: true,
    stdio: 'ignore',
  });
  writeFileSync(join(state, `c-${name}.pid`), String(child.pid));
  child.unref();
  process.stdout.write(`${name}\n`);
} else {
  fail(`fake: no ${args.join(' ')}`);
}
