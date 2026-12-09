import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { type MadeProp, type MakeProp, SYSTEM_AGENT_ID, type UpdateProp } from '@offivelle/protocol';
import { paths, resourcesRoot } from '@offivelle/runtime';
import { HttpError } from './company.ts';
import type { EventLog } from './event-log.ts';
import type { Hub } from './hub.ts';
import { hfToken } from './huggingface.ts';
import { lighten } from './rig.ts';

const run = promisify(execFile);

/** Free, open models on Hugging Face Spaces (both allow commercial use of their outputs). */
const IMAGE_SPACE = 'black-forest-labs/FLUX.1-schnell'; // Apache-2.0
const MODEL_SPACE = 'microsoft/TRELLIS.2'; // MIT

export function propDir(id: string): string {
  return join(paths().home, 'props', id);
}

/** Room spots for new objects: near the room's centre, spread out a little. */
function spot(
  log: EventLog,
  roomId: string,
  rooms: Map<string, { x: number; z: number; w: number; d: number }>,
) {
  const r = rooms.get(roomId);
  if (!r) throw new HttpError(400, `unknown room "${roomId}"`);
  const n = Object.values(log.state.madeProps).filter((p) => p.roomId === roomId).length;
  const angle = n * 2.4;
  const radius = Math.min(r.w, r.d) * 0.18 * (n > 0 ? 1 : 0);
  return { x: r.x + r.w / 2 + Math.cos(angle) * radius, z: r.z + r.d / 2 + Math.sin(angle) * radius };
}

/**
 * Makes 3D objects for the world: a description becomes a picture (FLUX.1-schnell), a picture
 * becomes a textured 3D model (TRELLIS.2), which is compressed and placed in a room. Runs on
 * free GPU time on Hugging Face with the owner's own token. One at a time.
 */
export class PropMaker {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly log: EventLog,
    private readonly hub: Hub,
    private readonly rooms: () => Map<string, { x: number; z: number; w: number; d: number }>,
  ) {}

  private save(prop: MadeProp, text?: string) {
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'world.changed',
        agentId: SYSTEM_AGENT_ID,
        ...(text ? { text } : {}),
        data: { change: { op: 'prop.upsert', prop } },
      }),
    );
  }

  make(input: MakeProp): MadeProp {
    if (!hfToken())
      throw new HttpError(412, 'Connect your Hugging Face account first (free) — it gives the GPU time');
    const id = `prop-${randomBytes(4).toString('hex')}`;
    const where = spot(this.log, input.roomId, this.rooms());
    const prop: MadeProp = {
      id,
      name: input.name,
      ...(input.prompt ? { prompt: input.prompt } : {}),
      source: input.image ? 'photo' : 'described',
      roomId: input.roomId,
      ...where,
      rot: 0,
      height: input.height,
      status: 'making',
      step: 'Waiting for a free GPU…',
      createdAt: Date.now(),
    };
    mkdirSync(propDir(id), { recursive: true });
    if (input.image) writeFileSync(join(propDir(id), 'image.png'), Buffer.from(input.image.data, 'base64'));
    this.save(prop, `Making a 3D ${input.name}`);
    this.queue = this.queue.then(() => this.build(id)).catch(() => undefined);
    return prop;
  }

  private current(id: string): MadeProp | undefined {
    return this.log.state.madeProps[id];
  }

  private step(id: string, step: string) {
    const p = this.current(id);
    if (p && p.status === 'making') this.save({ ...p, step });
  }

  private async build(id: string): Promise<void> {
    const prop = this.current(id);
    if (!prop) return; // deleted while waiting
    const dir = propDir(id);
    const token = hfToken();
    try {
      if (!token) throw new Error('Hugging Face is not connected');
      const { Client, handle_file } = await import('@gradio/client');
      let image: Buffer;
      if (existsSync(join(dir, 'image.png'))) {
        image = readFileSync(join(dir, 'image.png'));
      } else {
        this.step(id, 'Drawing the picture…');
        const flux = await Client.connect(IMAGE_SPACE, { token });
        const res = (await flux.predict('/infer', {
          prompt: `a single ${prop.prompt ?? prop.name}, product photo, centered, the whole object visible, plain white background, soft studio light, no text, no people`,
          seed: 0,
          randomize_seed: true,
          width: 1024,
          height: 1024,
          num_inference_steps: 4,
        })) as { data: [{ url: string }] };
        image = Buffer.from(await (await fetch(res.data[0].url)).arrayBuffer());
        writeFileSync(join(dir, 'image.png'), image);
      }
      if (!this.current(id)) return;
      this.step(id, 'Building the 3D model…');
      const trellis = await Client.connect(MODEL_SPACE, { token });
      await trellis.predict('/start_session', {});
      const pre = (await trellis.predict('/preprocess_image', {
        input: handle_file(new Blob([new Uint8Array(image)])),
      })) as {
        data: [unknown];
      };
      await trellis.predict('/image_to_3d', { image: pre.data[0], seed: 0, resolution: '1024' });
      if (!this.current(id)) return;
      this.step(id, 'Adding the surfaces…');
      // The Space's minimums (100k faces, 1K textures); we simplify further below for the web.
      const glb = (await trellis.predict('/extract_glb', {
        decimation_target: 100000,
        texture_size: 1024,
      })) as {
        data: [{ url: string }];
      };
      const bytes = Buffer.from(
        await (await fetch(glb.data[0].url, { headers: { authorization: `Bearer ${token}` } })).arrayBuffer(),
      );
      writeFileSync(join(dir, 'raw.glb'), bytes);
      this.step(id, 'Making it light for the browser…');
      await run(
        join(resourcesRoot(), 'node_modules/.bin/gltf-transform'),
        [
          'optimize',
          join(dir, 'raw.glb'),
          join(dir, 'model.glb'),
          '--compress',
          'meshopt',
          '--texture-compress',
          'webp',
          '--texture-size',
          '1024',
          // ~40% of the faces: plenty for an object seen across a room, light for many of them.
          '--simplify',
          'true',
          '--simplify-ratio',
          '0.4',
          '--simplify-error',
          '0.002',
        ],
        { timeout: 120_000 },
      );
      writeFileSync(
        join(dir, 'meta.json'),
        `${JSON.stringify(
          {
            name: prop.name,
            prompt: prop.prompt,
            made: new Date().toISOString(),
            image: prop.source === 'photo' ? 'owner photo' : `${IMAGE_SPACE} (Apache-2.0)`,
            model: `${MODEL_SPACE} (MIT)`,
          },
          null,
          2,
        )}\n`,
      );
      const latest = this.current(id);
      if (latest) {
        const { step: _s, ...rest } = latest;
        this.save({ ...rest, status: 'ready' }, `${prop.name} is ready`);
      }
    } catch (err) {
      const raw = (err as { message?: string }).message ?? String(err);
      const quota = /quota|ZeroGPU/i.test(raw);
      const latest = this.current(id);
      if (latest) {
        const { step: _s, ...rest } = latest;
        this.save(
          {
            ...rest,
            status: 'failed',
            error: quota
              ? "Today's free GPU time on Hugging Face is used up — try again later (it refills daily)."
              : raw.slice(0, 300),
          },
          `Couldn't make ${prop.name}`,
        );
      }
    }
  }

  /** Make a failed object again (reusing its picture if there is one). */
  /** Place a copy of an art pack's object in a room (moved, turned and sized like any made object). */
  placeFromPack(input: {
    name: string;
    glb: string;
    thumbnail?: string;
    height: number;
    roomId: string;
    pack: string;
  }): MadeProp {
    const id = `prop-${randomBytes(4).toString('hex')}`;
    const where = spot(this.log, input.roomId, this.rooms());
    mkdirSync(propDir(id), { recursive: true });
    copyFileSync(input.glb, join(propDir(id), 'model.glb'));
    if (input.thumbnail && existsSync(input.thumbnail))
      copyFileSync(input.thumbnail, join(propDir(id), 'image.png'));
    const prop: MadeProp = {
      id,
      name: input.name,
      source: 'pack',
      pack: input.pack,
      roomId: input.roomId,
      ...where,
      rot: 0,
      height: input.height,
      status: 'ready',
      createdAt: Date.now(),
    };
    this.save(prop, `Placed ${input.name}`);
    return prop;
  }

  /** Place the owner's own 3D model (a .glb): made light for the browser first. */
  async placeFromFile(
    bytes: Uint8Array,
    input: { name: string; roomId: string; height: number },
  ): Promise<MadeProp> {
    if (Buffer.from(bytes.subarray(0, 4)).toString('latin1') !== 'glTF')
      throw new HttpError(400, 'Choose a .glb file (binary glTF).');
    const where = spot(this.log, input.roomId, this.rooms());
    let light: Awaited<ReturnType<typeof lighten>>;
    try {
      light = await lighten(bytes);
    } catch (err) {
      throw new HttpError(422, `Couldn't read this model: ${(err as Error).message}`);
    }
    const id = `prop-${randomBytes(4).toString('hex')}`;
    mkdirSync(propDir(id), { recursive: true });
    writeFileSync(join(propDir(id), 'model.glb'), light.glb);
    const prop: MadeProp = {
      id,
      name: input.name,
      source: 'file',
      roomId: input.roomId,
      ...where,
      rot: 0,
      height: input.height,
      status: 'ready',
      createdAt: Date.now(),
    };
    this.save(prop, `Placed ${input.name}`);
    return prop;
  }

  retry(id: string): MadeProp {
    const prop = this.current(id);
    if (!prop) throw new HttpError(404, 'no such object');
    if (prop.status !== 'failed') throw new HttpError(409, `${prop.name} is ${prop.status}`);
    if (!hfToken())
      throw new HttpError(412, 'Connect your Hugging Face account first (free) — it gives the GPU time');
    const { error: _e, ...rest } = prop;
    const next: MadeProp = { ...rest, status: 'making', step: 'Waiting for a free GPU…' };
    this.save(next, `Making ${prop.name} again`);
    this.queue = this.queue.then(() => this.build(id)).catch(() => undefined);
    return next;
  }

  update(id: string, patch: UpdateProp): MadeProp {
    const prop = this.current(id);
    if (!prop) throw new HttpError(404, 'no such object');
    if (patch.roomId && !this.rooms().has(patch.roomId))
      throw new HttpError(400, `unknown room "${patch.roomId}"`);
    const next = { ...prop, ...patch, rot: (((patch.rot ?? prop.rot) % 360) + 360) % 360 };
    this.save(next);
    return next;
  }

  remove(id: string): void {
    if (!this.current(id)) throw new HttpError(404, 'no such object');
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'world.changed',
        agentId: SYSTEM_AGENT_ID,
        data: { change: { op: 'prop.remove', propId: id } },
      }),
    );
    rmSync(propDir(id), { recursive: true, force: true });
  }

  /** After a restart, jobs that were mid-way can't finish. */
  recover(): void {
    for (const p of Object.values(this.log.state.madeProps)) {
      if (p.status === 'making') {
        const { step: _s, ...rest } = p;
        this.save({
          ...rest,
          status: 'failed',
          error: 'Offivelle Bots restarted while making it — delete it and make it again.',
        });
      }
    }
  }
}
