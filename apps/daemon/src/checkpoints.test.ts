import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Checkpoints } from './checkpoints.ts';

let dir: string;
let work: string;
let cp: Checkpoints;
const put = (rel: string, text: string) => {
  mkdirSync(join(work, rel, '..'), { recursive: true });
  writeFileSync(join(work, rel), text);
};
const read = (rel: string) => readFileSync(join(work, rel), 'utf8');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mw-checkpoints-'));
  work = join(dir, 'workspaces', 'sam');
  mkdirSync(work, { recursive: true });
  cp = new Checkpoints(join(dir, 'checkpoints'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('undo for an agent’s work', () => {
  it('says what a job changed and puts everything back as it was', () => {
    put('notes.md', 'old notes');
    put('site/index.html', '<h1>Old</h1>');
    put('site/logo.svg', '<svg/>');
    expect(cp.take('sam', 'run1', [work])).toBe(true);

    put('site/index.html', '<h1>New</h1>');
    put('site/pages/contact.html', '<form/>');
    rmSync(join(work, 'site/logo.svg'));
    const receipt = cp.finish('sam');
    expect(receipt).toEqual({
      runId: 'run1',
      created: ['site/pages/contact.html'],
      changed: ['site/index.html'],
      removed: ['site/logo.svg'],
      total: 3,
    });

    const undone = cp.restore('sam', 'run1', 'undo1');
    expect(read('site/index.html')).toBe('<h1>Old</h1>');
    expect(read('site/logo.svg')).toBe('<svg/>');
    expect(read('notes.md')).toBe('old notes');
    // What the job made is gone, with the folder it made for it.
    expect(existsSync(join(work, 'site/pages'))).toBe(false);
    // The undo's own receipt is the mirror image, and it can be undone in turn.
    expect(undone).toMatchObject({
      runId: 'undo1',
      created: ['site/logo.svg'],
      changed: ['site/index.html'],
      removed: ['site/pages/contact.html'],
    });
    cp.restore('sam', 'undo1', 'undo2');
    expect(read('site/index.html')).toBe('<h1>New</h1>');
    expect(read('site/pages/contact.html')).toBe('<form/>');
    expect(existsSync(join(work, 'site/logo.svg'))).toBe(false);
  });

  it('gives no receipt and keeps nothing for a job that changed nothing', () => {
    put('notes.md', 'same');
    cp.take('sam', 'run1', [work]);
    expect(cp.finish('sam')).toBeNull();
    expect(cp.has('sam', 'run1')).toBe(false);
    // No checkpoint was taken: nothing to say.
    expect(cp.finish('sam')).toBeNull();
    expect(cp.restore('sam', 'run1', 'undo1')).toBeNull();
    expect(cp.restore('sam', '../../etc', 'undo1')).toBeNull();
  });

  it('keeps the first checkpoint when the same job starts again (a retry on another brain)', () => {
    put('a.md', 'before');
    cp.take('sam', 'run1', [work]);
    put('a.md', 'half done');
    cp.take('sam', 'run2', [work]);
    put('a.md', 'done');
    expect(cp.finish('sam')).toMatchObject({ runId: 'run1', changed: ['a.md'] });
    cp.restore('sam', 'run1', 'undo1');
    expect(read('a.md')).toBe('before');
  });

  it('leaves other programs’ folders alone: neither remembered nor removed', () => {
    put('app.js', 'v1');
    put('node_modules/lib/index.js', 'lib');
    put('.git/HEAD', 'ref: main');
    cp.take('sam', 'run1', [work]);
    put('app.js', 'v2');
    put('node_modules/new/index.js', 'new lib');
    put('.git/HEAD', 'ref: work');
    expect(cp.finish('sam')).toMatchObject({ changed: ['app.js'], created: [], total: 1 });
    cp.restore('sam', 'run1', 'undo1');
    expect(read('app.js')).toBe('v1');
    expect(read('node_modules/new/index.js')).toBe('new lib');
    expect(read('.git/HEAD')).toBe('ref: work');
  });

  it('never follows or writes through a link the job put in the folder', () => {
    const outside = join(dir, 'owner-home');
    mkdirSync(join(outside, 'secrets'), { recursive: true });
    writeFileSync(join(outside, 'secrets', 'key.pem'), 'PRIVATE');
    writeFileSync(join(outside, 'notes.md'), 'the owner’s own');
    put('docs/readme.md', 'ours');
    put('notes.md', 'ours too');
    cp.take('sam', 'run1', [work]);

    // The job swaps a folder and a file for links that point outside the agent's folder.
    rmSync(join(work, 'docs'), { recursive: true });
    symlinkSync(join(outside, 'secrets'), join(work, 'docs'));
    rmSync(join(work, 'notes.md'));
    symlinkSync(join(outside, 'notes.md'), join(work, 'notes.md'));
    const receipt = cp.finish('sam');
    // What is behind the links is not read into the receipt or the store.
    expect(JSON.stringify(receipt)).not.toContain('key.pem');
    expect(receipt?.removed.sort()).toEqual(['docs/readme.md', 'notes.md']);

    cp.restore('sam', 'run1', 'undo1');
    // The folder is a real folder again with our file; nothing outside was written or removed.
    expect(lstatSync(join(work, 'docs')).isSymbolicLink()).toBe(false);
    expect(read('docs/readme.md')).toBe('ours');
    expect(lstatSync(join(work, 'notes.md')).isSymbolicLink()).toBe(false);
    expect(read('notes.md')).toBe('ours too');
    expect(readdirSync(join(outside, 'secrets'))).toEqual(['key.pem']);
    expect(readFileSync(join(outside, 'secrets', 'key.pem'), 'utf8')).toBe('PRIVATE');
    expect(readFileSync(join(outside, 'notes.md'), 'utf8')).toBe('the owner’s own');
  });

  it('sees a change made in the same instant, with the same size (the file’s time alone is not trusted)', () => {
    put('a.md', 'v1');
    cp.take('sam', 'run1', [work]);
    // Same length, written at once, and the clock on the file made to say nothing changed.
    const before = lstatSync(join(work, 'a.md'));
    put('a.md', 'v2');
    utimesSync(join(work, 'a.md'), before.atime, before.mtime);
    expect(cp.finish('sam')).toMatchObject({ changed: ['a.md'] });
    cp.restore('sam', 'run1', 'undo1');
    expect(read('a.md')).toBe('v1');
  });

  it('keeps each content once, and only the newest checkpoints', () => {
    put('a.md', 'same words');
    put('b.md', 'same words');
    const objects = () =>
      readdirSync(join(dir, 'checkpoints', 'objects')).flatMap((s) =>
        readdirSync(join(dir, 'checkpoints', 'objects', s)),
      );
    for (let n = 1; n <= 4; n += 1) {
      cp.take('sam', `run${n}`, [work], n * 1000);
      put('a.md', `version ${n}`);
      // Make sure the change is seen even within the same millisecond.
      utimesSync(join(work, 'a.md'), new Date(), new Date(Date.now() + n * 2000));
      expect(cp.finish('sam')).toMatchObject({ changed: ['a.md'] });
    }
    // "same words" (twice, kept once) and versions 1 to 3 were the "before" of some job.
    expect(objects()).toHaveLength(4);
    cp.prune('sam', 2);
    expect(cp.has('sam', 'run1')).toBe(false);
    expect(cp.has('sam', 'run2')).toBe(false);
    expect(cp.has('sam', 'run4')).toBe(true);
    // Only what runs 3 and 4 need is left: "same words" (b.md), version 2 and version 3.
    expect(objects()).toHaveLength(3);
    cp.restore('sam', 'run3', 'undo');
    expect(read('a.md')).toBe('version 2');
  });
});
