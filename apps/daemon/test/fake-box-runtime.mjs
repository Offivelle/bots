// A stand-in for a container program (docker, podman, Apple's container) in tests: it "runs" a
// bot's computer by starting fake-computer.mjs on the published ports.
//   FAKE_CONTAINER_DIR  where it keeps what is running, what was built, and a log of every call
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.env.FAKE_CONTAINER_DIR;
if (!dir) {
  console.error('FAKE_CONTAINER_DIR is not set');
  process.exit(2);
}
mkdirSync(dir, { recursive: true });
const args = process.argv.slice(2);
appendFileSync(join(dir, 'log.jsonl'), `${JSON.stringify(args)}\n`);
const after = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
const pidFile = (name) => join(dir, `${name}.pid`);
const stop = (name) => {
  try {
    process.kill(Number(readFileSync(pidFile(name), 'utf8')), 'SIGTERM');
  } catch {
    // not running
  }
  rmSync(pidFile(name), { force: true });
};

switch (args[0]) {
  case 'version':
    console.log('1.0.0-fake');
    break;
  case 'image':
    // image inspect <tag>: known once it was built.
    if (!existsSync(join(dir, `built-${args[2].replace(/[^\w.-]/g, '_')}`))) {
      console.error('no such image');
      process.exit(1);
    }
    break;
  case 'build': {
    if (process.env.FAKE_CONTAINER_BUILD_FAILS) {
      console.error('could not reach deb.debian.org');
      process.exit(1);
    }
    writeFileSync(join(dir, `built-${after('--tag')[0].replace(/[^\w.-]/g, '_')}`), args.at(-1));
    break;
  }
  case 'run': {
    const name = after('--name')[0];
    const ports = Object.fromEntries(
      after('--publish').map((p) => {
        const [, host, inner] = p.split(':');
        return [inner, host];
      }),
    );
    const key =
      after('--env')
        .find((e) => e.startsWith('BOX_KEY='))
        ?.slice(8) ?? '';
    if (process.env.FAKE_CONTAINER_RUN_FAILS) {
      console.error('not enough memory for the machine');
      process.exit(125);
    }
    stop(name);
    const child = spawn(
      process.execPath,
      [
        join(dirname(fileURLToPath(import.meta.url)), 'fake-computer.mjs'),
        '--screen',
        ports['6080'],
        '--controls',
        ports['8931'],
        '--key',
        key,
        '--log',
        join(dir, `${name}.calls.jsonl`),
      ],
      { detached: true, stdio: 'ignore' },
    );
    child.unref();
    writeFileSync(pidFile(name), String(child.pid));
    console.log(`fake-${name}`);
    break;
  }
  case 'rm':
  case 'stop':
  case 'delete':
    stop(args.at(-1));
    break;
  default:
    console.error(`fake-box-runtime: unknown command ${args[0]}`);
    process.exit(2);
}
