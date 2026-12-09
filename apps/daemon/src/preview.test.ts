import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Previews, previewFile, previewKind } from './preview.ts';

let home: string;
const saved = process.env.OFFIVELLE_HOME;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'mw-preview-')));
  process.env.OFFIVELLE_HOME = home;
  mkdirSync(join(home, 'workspaces', 'sam', 'site', 'img'), { recursive: true });
  mkdirSync(join(home, 'runtime'), { recursive: true });
  writeFileSync(join(home, 'workspaces', 'sam', 'site', 'index.html'), '<h1>Coffee</h1>');
  writeFileSync(join(home, 'workspaces', 'sam', 'site', 'style.css'), 'h1{color:brown}');
  writeFileSync(join(home, 'workspaces', 'sam', 'notes.md'), '# Notes');
  writeFileSync(join(home, 'runtime', 'tokens.json'), '{"admin":"SECRET"}');
});
afterEach(() => {
  if (saved === undefined) delete process.env.OFFIVELLE_HOME;
  else process.env.OFFIVELLE_HOME = saved;
});

describe('looking at what an agent is making', () => {
  it('serves the agent’s own files with the right type, and a folder’s index page', () => {
    expect(previewFile({ id: 'sam' }, 'site/index.html')).toMatchObject({ type: 'text/html; charset=utf-8' });
    expect(previewFile({ id: 'sam' }, 'site/')?.body.toString()).toBe('<h1>Coffee</h1>');
    expect(previewFile({ id: 'sam' }, 'site/style.css')?.type).toBe('text/css; charset=utf-8');
    // Markdown is shown as text, never run as a page.
    expect(previewFile({ id: 'sam' }, 'notes.md')?.type).toBe('text/plain; charset=utf-8');
  });

  it('serves nothing that is not the agent’s own', () => {
    symlinkSync(join(home, 'runtime', 'tokens.json'), join(home, 'workspaces', 'sam', 'site', 'data.json'));
    for (const path of [
      '../../runtime/tokens.json',
      join(home, 'runtime', 'tokens.json'),
      'site/data.json',
      'site/img',
      'nope.html',
    ]) {
      expect(previewFile({ id: 'sam' }, path), path).toBeNull();
    }
    expect(previewFile({ id: 'mia' }, 'site/index.html')).toBeNull();
  });

  it('knows how each kind of file is best shown', () => {
    expect(previewKind('site/index.html')).toBe('page');
    expect(previewKind('notes.md')).toBe('text');
    expect(previewKind('logo.PNG')).toBe('picture');
    expect(previewKind('report.pdf')).toBe('other');
  });
});

describe('passes for the preview frame', () => {
  it('gives one agent’s files, is reused while fresh, and runs out', () => {
    let now = 1_000_000;
    const previews = new Previews(() => now);
    const pass = previews.passFor('sam');
    expect(pass).toMatch(/^[\w-]{30,}$/);
    expect(previews.agentOf(pass)).toBe('sam');
    expect(previews.passFor('sam')).toBe(pass);
    expect(previews.passFor('mia')).not.toBe(pass);
    expect(previews.agentOf('guess')).toBeNull();
    // Near its end a new one is made; after its end the old one is worth nothing.
    now += 5.5 * 3_600_000;
    const next = previews.passFor('sam');
    expect(next).not.toBe(pass);
    now += 1 * 3_600_000;
    expect(previews.agentOf(pass)).toBeNull();
    expect(previews.agentOf(next)).toBe('sam');
  });

  it('can be taken back, for one agent or for all', () => {
    const previews = new Previews();
    const a = previews.passFor('sam');
    const b = previews.passFor('mia');
    previews.revoke('sam');
    expect(previews.agentOf(a)).toBeNull();
    expect(previews.agentOf(b)).toBe('mia');
    previews.revoke();
    expect(previews.agentOf(b)).toBeNull();
  });
});
