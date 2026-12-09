import { type Document, type Node, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';

/**
 * Splits Blender's furniture export in two, so the office can show sooner:
 *   furniture: desks, chairs, sofas… (what each room's `models` lists) — loaded with the office
 *   decor:     books, plants, clocks, frames… (each room's `decor`, named `…__d<n>`) — loaded
 *              after the office is visible, and not at all when decorations are switched off.
 * Parents of decorations stay in the decor file without their own mesh, so names (and so rooms
 * and themes) are found the same way as before.
 */
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

const isDecor = (n: Node) => /__d\d/.test(n.getName());
const holdsDecor = (n: Node): boolean => isDecor(n) || n.listChildren().some(holdsDecor);
function underDecor(n: Node): boolean {
  for (let p = n.getParentNode(); p; p = p.getParentNode()) if (isDecor(p)) return true;
  return false;
}

async function part(input: string, decor: boolean): Promise<Document> {
  const doc = await io.read(input);
  for (const n of doc.getRoot().listNodes()) {
    if (isDecor(n) || underDecor(n)) {
      if (!decor) n.dispose();
    } else if (decor) {
      if (holdsDecor(n)) n.setMesh(null);
      else n.dispose();
    }
  }
  await doc.transform(prune());
  return doc;
}

export async function splitDecor(input: string, furnitureOut: string, decorOut: string): Promise<void> {
  await io.write(furnitureOut, await part(input, false));
  await io.write(decorOut, await part(input, true));
}
