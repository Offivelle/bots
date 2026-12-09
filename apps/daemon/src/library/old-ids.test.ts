import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { libraryId } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import { moveOldItemFolders } from './manager.ts';

/** Library items installed before the rename (ids myworld.…) are the same items under offivelle.… */
describe('items installed before the rename', () => {
  it('maps the old ids to the new ones, and leaves others alone', () => {
    expect(libraryId('myworld.research-desk')).toBe('offivelle.research-desk');
    expect(libraryId('offivelle.research-desk')).toBe('offivelle.research-desk');
    expect(libraryId('git.someone.repo')).toBe('git.someone.repo');
  });

  it('moves their folders to the new name once, keeping their data', () => {
    const home = mkdtempSync(join(tmpdir(), 'offivelle-old-ids-'));
    try {
      mkdirSync(join(home, 'library', 'data', 'myworld.mcp.drawio'), { recursive: true });
      writeFileSync(join(home, 'library', 'data', 'myworld.mcp.drawio', 'kept.txt'), 'diagram');
      mkdirSync(join(home, 'library', 'items', 'myworld.research-desk'), { recursive: true });
      mkdirSync(join(home, 'library', 'items', 'git.someone.repo'), { recursive: true });
      moveOldItemFolders(home);
      expect(readFileSync(join(home, 'library', 'data', 'offivelle.mcp.drawio', 'kept.txt'), 'utf8')).toBe(
        'diagram',
      );
      expect(existsSync(join(home, 'library', 'items', 'offivelle.research-desk'))).toBe(true);
      expect(existsSync(join(home, 'library', 'items', 'myworld.research-desk'))).toBe(false);
      expect(existsSync(join(home, 'library', 'items', 'git.someone.repo'))).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
