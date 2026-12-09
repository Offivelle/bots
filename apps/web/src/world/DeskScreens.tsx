import type { AgentEvent, AgentState, Room } from '@offivelle/protocol';
import { useEffect, useMemo, useRef } from 'react';
import { CanvasTexture, type Mesh, SRGBColorSpace } from 'three';
import { useStore } from 'zustand';
import { fileName } from '../hud/screen/story.ts';
import { api } from '../net/api.ts';
import { worldStore } from '../state/worldStore.ts';
import { type DeskShow, deskShow, firstStyleSheet, type PageSketch, pageSketch } from './deskScreen.ts';
import { facingVector } from './floorplan.ts';

/**
 * The monitors on the desks show what their agents are really making: a small copy of the page,
 * document or picture (the same file the agent's Screen shows), or the step it is on in plain
 * words. One small canvas per desk in use; nothing is drawn for an empty desk.
 */

const W = 384;
const H = 224;
/** The screen's size on the monitor (metres), a little inside its dark frame. */
const SIZE: [number, number] = [0.58, 0.34];

/** Where this window can read an agent's own files (asked for once per agent). */
const bases = new Map<string, Promise<string | null>>();
function baseOf(agentId: string): Promise<string | null> {
  let base = bases.get(agentId);
  if (!base) {
    base = api
      .agentPreview(agentId)
      .then((p) => p.base)
      .catch(() => null);
    bases.set(agentId, base);
  }
  return base;
}
const urlOf = (base: string, file: string, version: number) =>
  `${base}${file.split('/').map(encodeURIComponent).join('/')}?v=${version}`;

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width && line) {
      out.push(line);
      line = word;
      if (out.length === max) break;
    } else line = next;
  }
  if (line && out.length < max) out.push(line);
  else if (out.length === max) out[max - 1] = `${(out[max - 1] ?? '').replace(/.{1,2}$/, '')}…`;
  return out;
}

function drawStep(ctx: CanvasRenderingContext2D, name: string, show: Extract<DeskShow, { kind: 'step' }>) {
  ctx.fillStyle = '#0e151d';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#18222d';
  ctx.fillRect(0, 0, W, 30);
  ctx.fillStyle = '#8fa3b8';
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillText(name, 12, 21);
  ctx.fillStyle = '#e9eef4';
  ctx.font = '600 24px system-ui, sans-serif';
  wrap(ctx, show.text || '…', W - 28, 4).forEach((line, i) => {
    ctx.fillText(line, 14, 70 + i * 31);
  });
  if (show.all > 0) {
    ctx.fillStyle = '#25313e';
    ctx.fillRect(14, H - 26, W - 28, 8);
    ctx.fillStyle = '#57b97b';
    ctx.fillRect(14, H - 26, ((W - 28) * show.done) / show.all, 8);
  }
}

function drawPage(ctx: CanvasRenderingContext2D, page: PageSketch) {
  const serif = page.serif ? 'Georgia, serif' : 'system-ui, sans-serif';
  ctx.fillStyle = page.background;
  ctx.fillRect(0, 0, W, H);
  // The browser's own strip, so it reads as a page.
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(0, 0, W, 18);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillText((page.title || page.headline).slice(0, 48), 10, 13);
  ctx.fillStyle = page.text;
  ctx.font = `700 25px ${serif}`;
  const head = wrap(ctx, page.headline || page.title || '', W - 32, 2);
  head.forEach((line, i) => {
    ctx.fillText(line, 16, 52 + i * 29);
  });
  let y = 52 + head.length * 29;
  ctx.font = `14px ${serif}`;
  ctx.globalAlpha = 0.85;
  for (const text of page.lines) {
    for (const line of wrap(ctx, text, W - 32, 2)) {
      if (y > H - 44) break;
      ctx.fillText(line, 16, y);
      y += 18;
    }
    y += 4;
  }
  ctx.globalAlpha = 1;
  if (page.button) {
    ctx.font = '600 13px system-ui, sans-serif';
    const w = Math.min(W - 32, ctx.measureText(page.button).width + 28);
    ctx.fillStyle = page.accent;
    ctx.beginPath();
    ctx.roundRect(16, H - 38, w, 26, 13);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(page.button.slice(0, 36), 30, H - 20);
  }
}

function drawWords(ctx: CanvasRenderingContext2D, file: string, text: string) {
  ctx.fillStyle = '#f7f4ec';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#6b6457';
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillText(fileName(file), 12, 17);
  ctx.fillStyle = '#26221b';
  ctx.font = '13px ui-monospace, Menlo, monospace';
  text
    .split('\n')
    .slice(0, 12)
    .forEach((line, i) => {
      ctx.fillText(line.slice(0, 52), 12, 38 + i * 15.5);
    });
}

function drawPicture(ctx: CanvasRenderingContext2D, image: CanvasImageSource, w: number, h: number) {
  ctx.fillStyle = '#0e151d';
  ctx.fillRect(0, 0, W, H);
  // Fit the whole picture in, keeping its shape.
  const scale = Math.min(W / w, H / h);
  ctx.drawImage(image, (W - w * scale) / 2, (H - h * scale) / 2, w * scale, h * scale);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((done, fail) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => done(image);
    image.onerror = () => fail(new Error('no picture'));
    image.src = src;
  });
}

/** Draws what `show` says onto the canvas. Returns false when there was nothing to draw. */
async function paint(
  ctx: CanvasRenderingContext2D,
  agent: AgentState,
  show: DeskShow,
  stillWanted: () => boolean,
): Promise<boolean> {
  if (show.kind === 'off') return false;
  if (show.kind === 'step') {
    drawStep(ctx, agent.name, show);
    return true;
  }
  const base = await baseOf(agent.id);
  if (!base || !stillWanted()) return false;
  const url = urlOf(base, show.file, show.version);
  const ext = show.file.toLowerCase().split('.').pop() ?? '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) {
    const image = await loadImage(url);
    if (!stillWanted()) return false;
    drawPicture(ctx, image, image.naturalWidth || W, image.naturalHeight || H);
    return true;
  }
  if (ext === 'html' || ext === 'htm') {
    // In the desktop app: a real small picture of the page. Elsewhere: its own words and colours.
    const shot = await window.offivelle
      ?.thumbnail?.(new URL(url, window.location.href).href)
      .catch(() => null);
    if (shot && stillWanted()) {
      const image = await loadImage(shot);
      if (!stillWanted()) return false;
      drawPicture(ctx, image, image.naturalWidth, image.naturalHeight);
      return true;
    }
    const html = await fetch(url).then((r) => (r.ok ? r.text() : ''));
    const sheet = firstStyleSheet(html);
    const dir = show.file.includes('/') ? show.file.slice(0, show.file.lastIndexOf('/') + 1) : '';
    const css = sheet
      ? await fetch(urlOf(base, `${dir}${sheet}`, show.version))
          .then((r) => (r.ok ? r.text() : ''))
          .catch(() => '')
      : '';
    if (!stillWanted()) return false;
    drawPage(ctx, pageSketch(html.slice(0, 200_000), css.slice(0, 200_000)));
    return true;
  }
  const text = await fetch(url).then((r) => (r.ok ? r.text() : ''));
  if (!stillWanted()) return false;
  drawWords(ctx, show.file, text.slice(0, 4000));
  return true;
}

/** The agents whose desk monitor shows something right now (for checks and problem reports). */
const lit = new Set<string>();
export const litScreens = (): string[] => [...lit].sort();

/** A canvas of a desk screen's size, as a texture. `flipY`: false for screens modelled in Blender (glTF). */
export function deskCanvas(flipY = true): { ctx: CanvasRenderingContext2D; texture: CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.flipY = flipY;
  return { ctx: canvas.getContext('2d') as CanvasRenderingContext2D, texture };
}

/**
 * Keeps a desk's canvas showing what its agent is making, from now until the returned function
 * is called. `onDrawn(true)`: something new is on the canvas; `onDrawn(false)`: there is nothing
 * to show (the screen should go dark).
 */
export function watchDesk(
  agentId: string,
  ctx: CanvasRenderingContext2D,
  onDrawn: (drawn: boolean) => void,
): () => void {
  let key = '';
  let live = true;
  const update = () => {
    const state = worldStore.getState();
    const agent = state.world.agents[agentId];
    const events = (state.feed as AgentEvent[]).filter((e) => e.agentId === agentId);
    const show = deskShow(agent, events);
    const next = JSON.stringify(show);
    if (next === key) return;
    key = next;
    const done = (drawn: boolean) => {
      if (drawn) lit.add(agentId);
      else lit.delete(agentId);
      onDrawn(drawn);
    };
    if (!agent) return done(false);
    void paint(ctx, agent, show, () => live && key === next)
      .catch(() => false)
      .then((drawn) => {
        if (live && key === next) done(drawn);
      });
  };
  update();
  // The feed changes with every event; a screen only changes when its own agent's part does.
  let timer: number | undefined;
  const stop = worldStore.subscribe((s, before) => {
    if (s.feed === before.feed && s.world.agents[agentId] === before.world.agents[agentId]) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(update, 400);
  });
  return () => {
    live = false;
    lit.delete(agentId);
    window.clearTimeout(timer);
    stop();
  };
}

/** One desk's screen: a small plane in front of its monitor, lit only while there is something on it. */
function DeskScreen({ agentId, x, z, facing }: { agentId: string; x: number; z: number; facing: number }) {
  const mesh = useRef<Mesh>(null);
  const display = useMemo(() => deskCanvas(), []);
  useEffect(() => () => display.texture.dispose(), [display]);
  useEffect(
    () =>
      watchDesk(agentId, display.ctx, (drawn) => {
        if (mesh.current) mesh.current.visible = drawn;
        if (drawn) display.texture.needsUpdate = true;
      }),
    [agentId, display],
  );

  // In front of the monitor's face (the monitor stands 0.2 m behind the middle of the desk), turned to the chair.
  const f = facingVector(facing);
  const d = 0.62 + 0.2 - 0.018;
  return (
    <mesh
      ref={mesh}
      visible={false}
      position={[x + f.x * d, 1.0, z + f.z * d]}
      rotation={[0, (facing * Math.PI) / 180 + Math.PI, 0]}
    >
      <planeGeometry args={SIZE} />
      <meshBasicMaterial map={display.texture} toneMapped={false} />
    </mesh>
  );
}

/** A screen for every desk somebody sits at (rooms with drawn-in furniture have their own). */
export function DeskScreens({ rooms }: { rooms: Room[] }) {
  // Who sits where, as one line of text: it only changes when someone is hired or moves, so the
  // office is not drawn again for every step an agent takes.
  const seats = useStore(worldStore, (s) =>
    Object.values(s.world.agents)
      .filter((a) => a.kind === 'managed' && a.deskSlotId)
      .map((a) => `${a.deskSlotId}=${a.id}`)
      .sort()
      .join(','),
  );
  const seated = useMemo(() => {
    const bySlot = new Map(
      seats
        .split(',')
        .filter(Boolean)
        .map((pair) => pair.split('=') as [string, string]),
    );
    return rooms
      .filter((room) => room.models.length === 0)
      .flatMap((room) => room.slots.filter((slot) => slot.type === 'desk' && bySlot.has(slot.id)))
      .map((slot) => ({ slot, agentId: bySlot.get(slot.id) as string }));
  }, [rooms, seats]);
  return (
    <>
      {seated.map(({ slot, agentId }) => (
        <DeskScreen key={slot.id} agentId={agentId} x={slot.x} z={slot.z} facing={slot.facing} />
      ))}
    </>
  );
}
