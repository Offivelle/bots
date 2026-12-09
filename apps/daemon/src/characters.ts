import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { paths } from '@offivelle/runtime';
import { HttpError } from './company.ts';
import { rigCharacter } from './rig.ts';

/**
 * The owner's own characters: a 3D figure they bring (a GLB from Meshy, Tripo, Rodin…), rigged
 * here so agents can wear it. Kept in ~/.offivelle/characters/<id>/ with what the rig found.
 * An agent wears one as appearance "char:<id>".
 */
export interface CharacterMeta {
  id: string;
  name: string;
  height: number;
  triangles: number;
  /** What the automatic rig measured or had to estimate. */
  notes: string[];
  createdAt: number;
}

const ID = /^c-[0-9a-f]{8}$/;
const MAX_BYTES = 150 * 1024 * 1024;
export const charactersDir = () => join(paths().home, 'characters');
export const characterFile = (id: string) => join(charactersDir(), id, 'model.glb');
export const characterExists = (id: string) => ID.test(id) && existsSync(characterFile(id));

export function listCharacters(): CharacterMeta[] {
  if (!existsSync(charactersDir())) return [];
  return readdirSync(charactersDir())
    .filter((id) => ID.test(id))
    .flatMap((id) => {
      try {
        return [JSON.parse(readFileSync(join(charactersDir(), id, 'meta.json'), 'utf8')) as CharacterMeta];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function addCharacter(
  bytes: Uint8Array,
  input: { name: string; height: number; turn: boolean },
): Promise<CharacterMeta> {
  if (bytes.length > MAX_BYTES) throw new HttpError(413, 'That file is larger than 150 MB.');
  if (Buffer.from(bytes.subarray(0, 4)).toString('latin1') !== 'glTF')
    throw new HttpError(400, 'Choose a .glb file (binary glTF).');
  let rigged: Awaited<ReturnType<typeof rigCharacter>>;
  try {
    rigged = await rigCharacter(bytes, { height: input.height, turn: input.turn });
  } catch (err) {
    throw new HttpError(422, `Couldn't prepare this model: ${(err as Error).message}`);
  }
  const id = `c-${randomBytes(4).toString('hex')}`;
  const meta: CharacterMeta = {
    id,
    name: input.name,
    height: rigged.height,
    triangles: rigged.triangles,
    notes: rigged.notes,
    createdAt: Date.now(),
  };
  mkdirSync(join(charactersDir(), id), { recursive: true });
  writeFileSync(characterFile(id), rigged.glb);
  writeFileSync(join(charactersDir(), id, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  return meta;
}

export function removeCharacter(id: string): void {
  if (!ID.test(id)) throw new HttpError(404, 'no such character');
  rmSync(join(charactersDir(), id), { recursive: true, force: true });
}
