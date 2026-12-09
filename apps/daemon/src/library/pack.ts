import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { join, normalize, relative } from 'node:path';
import { z } from 'zod';
import { HttpError } from '../company.ts';
import type { LibraryHandler } from './manager.ts';

/**
 * Art packs: new looks for the company's people and objects to place in rooms. Looks must use
 * Offivelle Bots' people skeleton (Rocketbox) so they walk, sit and type like everyone else; objects
 * are placed, turned and sized with the same tools as made objects.
 */

const MAX_FILE = 40 * 1024 * 1024;

export const PackSpec = z.object({
  looks: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9_]{1,40}$/),
        name: z.string().max(60),
        file: z.string().max(200),
        thumbnail: z.string().max(200).optional(),
        /** The skeleton it is rigged to. */
        rig: z.literal('rocketbox'),
      }),
    )
    .max(60)
    .default([]),
  decor: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9_]{1,60}$/),
        name: z.string().max(60),
        file: z.string().max(200),
        thumbnail: z.string().max(200).optional(),
        /** Real-world height in meters (the object is scaled to it when placed). */
        height: z.number().min(0.05).max(6),
        category: z.string().max(40).optional(),
      }),
    )
    .max(200)
    .default([]),
});
export type PackSpec = z.infer<typeof PackSpec>;

function inside(dir: string, rel: string): string {
  const p = normalize(join(dir, rel));
  const r = relative(dir, p);
  if (!r || r.startsWith('..')) throw new HttpError(400, `the pack points outside itself: ${rel}`);
  if (!existsSync(p)) throw new HttpError(400, `the pack is missing ${rel}`);
  return p;
}

/** A binary glTF file (magic "glTF", version 2), not too large. */
function checkGlb(path: string, rel: string) {
  const size = statSync(path).size;
  if (size > MAX_FILE) throw new HttpError(400, `${rel} is larger than 40 MB`);
  const fd = openSync(path, 'r');
  const head = Buffer.alloc(8);
  try {
    readSync(fd, head, 0, 8, 0);
  } finally {
    closeSync(fd);
  }
  if (head.toString('latin1', 0, 4) !== 'glTF' || head.readUInt32LE(4) !== 2) {
    throw new HttpError(400, `${rel} is not a glTF 2 (.glb) model`);
  }
}

const ART_LICENSES = ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'MIT', 'Apache-2.0'];

export function packHandler(): LibraryHandler<PackSpec> {
  return {
    kind: 'pack',
    spec: PackSpec,

    plan(spec, { dir, manifest }) {
      const steps: string[] = [];
      const warnings: string[] = [];
      for (const l of spec.looks) {
        checkGlb(inside(dir, l.file), l.file);
        if (l.thumbnail) inside(dir, l.thumbnail);
      }
      for (const d of spec.decor) {
        checkGlb(inside(dir, d.file), d.file);
        if (d.thumbnail) inside(dir, d.thumbnail);
      }
      if (spec.looks.length) {
        steps.push(
          `Adds ${spec.looks.length} new look${spec.looks.length === 1 ? '' : 's'} for your people (choose them in an agent's settings)`,
        );
      }
      if (spec.decor.length) {
        steps.push(
          `Adds ${spec.decor.length} object${spec.decor.length === 1 ? '' : 's'} to place in your rooms: ${spec.decor
            .slice(0, 8)
            .map((d) => d.name)
            .join(', ')}${spec.decor.length > 8 ? '…' : ''}`,
        );
      }
      if (!ART_LICENSES.includes(manifest.license)) {
        warnings.push(
          `Its art license (${manifest.license}) may limit how you can use it — check before sharing screenshots or videos.`,
        );
      }
      if (steps.length === 0) steps.push('Nothing to add');
      return { steps, warnings };
    },

    async install(spec, { manifest }) {
      // The checked files are already in place; record what the world can now use.
      return {
        made: {
          looks: spec.looks.map((l) => `pack:${manifest.id}/${l.id}`),
          decor: spec.decor.map((d) => `${manifest.id}/${d.id}`),
        },
      };
    },

    async uninstall(item, { state }) {
      const placed = Object.values(state.madeProps).filter((p) => p.pack?.startsWith(`${item.id}/`)).length;
      const wearing = Object.values(state.agents).filter((a) =>
        a.appearance?.startsWith(`pack:${item.id}/`),
      ).length;
      const kept: string[] = [];
      if (placed)
        kept.push(
          `${placed} placed object${placed === 1 ? '' : 's'} (delete them in Make a 3D object if you like)`,
        );
      if (wearing)
        kept.push(`${wearing} agent${wearing === 1 ? '' : 's'} wearing its looks go back to a standard look`);
      return { kept };
    },
  };
}
