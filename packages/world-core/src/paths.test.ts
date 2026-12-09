import { describe, expect, it } from 'vitest';
import { relativeTo } from './paths.ts';

describe('a file as its folder sees it', () => {
  it('drops the folder in front', () => {
    expect(
      relativeTo(
        '/Users/dana/.offivelle/workspaces/ceo/notes/plan.md',
        '/Users/dana/.offivelle/workspaces/ceo',
      ),
    ).toBe('notes/plan.md');
    expect(relativeTo('/home/x/work/a.txt', '/home/x/work/')).toBe('a.txt');
  });

  it('knows /var and /private/var are the same place on a Mac', () => {
    expect(
      relativeTo(
        '/private/var/folders/z6/T/world/workspaces/wren/welcome-note.md',
        '/var/folders/z6/T/world/workspaces/wren',
      ),
    ).toBe('welcome-note.md');
    expect(relativeTo('/tmp/w/a.md', '/private/tmp/w')).toBe('a.md');
  });

  it('reads Windows paths, with either slash and either case of the drive letter', () => {
    expect(
      relativeTo(
        'C:\\Users\\dana\\.offivelle\\workspaces\\ceo\\site\\index.html',
        'c:\\Users\\dana\\.offivelle\\workspaces\\ceo',
      ),
    ).toBe('site/index.html');
    expect(relativeTo('C:/Users/dana/work/a.txt', 'C:\\Users\\dana\\work')).toBe('a.txt');
  });

  it('leaves a path outside the folder, or without a folder, as it is', () => {
    expect(relativeTo('/etc/hosts', '/Users/dana/work')).toBe('/etc/hosts');
    expect(relativeTo('/Users/dana/workshop/a.txt', '/Users/dana/work')).toBe('/Users/dana/workshop/a.txt');
    expect(relativeTo('/a/b.txt', undefined)).toBe('/a/b.txt');
    expect(relativeTo('relative/file.md', '/Users/dana/work')).toBe('relative/file.md');
  });

  it('on Windows, capital and small letters are the same folder; elsewhere they are not', () => {
    expect(
      relativeTo(
        'C:\\Users\\Dana\\.offivelle\\workspaces\\CEO\\Site\\Index.html',
        'c:\\users\\dana\\.offivelle\\workspaces\\ceo',
      ),
    ).toBe('Site/Index.html');
    expect(relativeTo('/home/Dana/work/a.txt', '/home/dana/work')).toBe('/home/Dana/work/a.txt');
  });
});
