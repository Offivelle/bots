/**
 * Draws a shareable frame: the 3D office (the WebGL canvas, which never shows private text)
 * plus what floats over it — room and people names, speech bubbles only if the owner wants
 * them, confetti — and a small Offivelle Bots mark. Used for the picture and every timelapse frame.
 */
import { frameCopy } from '../../world/capture.ts';

export const BRAND = 'Offivelle Bots';
const LOGO = ['#5b7aa6', '#c0704f', '#7f9c7a'];

export interface Overlay {
  /** Room and people names. */
  names: boolean;
  /** What people say (speech bubbles): can show private words, so off unless chosen. */
  words: boolean;
  /** Bottom left, under the mark: usually the company name. */
  title: string;
  /** Bottom right: the date (picture) or the replay clock (timelapse). */
  corner: string;
  /** Under the corner line, e.g. "6 people · 3 tasks done". */
  cornerSub?: string;
  /** A big line at the top (the timelapse's opening), with its opacity. */
  caption?: { text: string; alpha: number };
}

export function sceneCanvas(): HTMLCanvasElement | null {
  return document.querySelector<HTMLCanvasElement>('.world-canvas canvas');
}

const font = (px: number, weight = 600) =>
  `${weight} ${px}px ${getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif'}`;

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Light text on dark glass, or the other way round, following the app's look. */
function glassFor(el: Element): { bg: string; fg: string; rim: string } {
  const fg = getComputedStyle(el).color || '#fff';
  const [r = 255, g = 255, b = 255] = fg.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
  const light = (r * 299 + g * 587 + b * 114) / 1000 > 128;
  return light
    ? { bg: 'rgba(28, 30, 36, 0.8)', fg, rim: 'rgba(255, 255, 255, 0.16)' }
    : { bg: 'rgba(255, 255, 255, 0.88)', fg, rim: 'rgba(0, 0, 0, 0.1)' };
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > max && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

/** The 3D view, cover-fitted into the output, and a mapper from page pixels to output pixels. */
function drawScene(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
  // The pixels come from the copy of the last drawn frame (world/capture.ts); the 3D canvas
  // itself only says where the office is on the page.
  const gl = frameCopy() ?? canvas;
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const s = Math.max(W / gl.width, H / gl.height);
  const sw = W / s;
  const sh = H / s;
  const sx = (gl.width - sw) / 2;
  const sy = (gl.height - sh) / 2;
  ctx.drawImage(gl, sx, sy, sw, sh, 0, 0, W, H);
  const rect = canvas.getBoundingClientRect();
  const dpr = gl.width / Math.max(1, rect.width);
  return {
    /** Output pixels per page pixel. */
    k: dpr * s,
    x: (px: number) => ((px - rect.left) * dpr - sx) * s,
    y: (py: number) => ((py - rect.top) * dpr - sy) * s,
  };
}

function drawLabels(ctx: CanvasRenderingContext2D, map: ReturnType<typeof drawScene>, o: Overlay) {
  const { k } = map;
  const shown = (el: HTMLElement) => el.style.visibility === 'visible';
  const box = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { x: map.x(r.left), y: map.y(r.top), w: r.width * k, h: r.height * k };
  };
  const capsule = (el: Element, text: string, dot?: string) => {
    const b = box(el);
    if (b.w <= 0) return;
    const g = glassFor(el);
    ctx.fillStyle = g.bg;
    pill(ctx, b.x, b.y, b.w, b.h, b.h / 2);
    ctx.fill();
    ctx.strokeStyle = g.rim;
    ctx.lineWidth = Math.max(1, k);
    ctx.stroke();
    let tx = b.x + 11 * k;
    if (dot) {
      ctx.fillStyle = dot;
      ctx.beginPath();
      ctx.arc(b.x + 13 * k, b.y + b.h / 2, 4 * k, 0, Math.PI * 2);
      ctx.fill();
      tx = b.x + 24 * k;
    }
    ctx.fillStyle = g.fg;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, tx, b.y + b.h / 2 + 0.5 * k);
  };

  for (const el of document.querySelectorAll<HTMLElement>('.labels .label')) {
    if (!shown(el)) continue;
    if (o.names && el.classList.contains('room-label')) {
      ctx.font = font(13 * k, 600);
      const dot = el.querySelector<HTMLElement>('.dot')?.style.background;
      capsule(el, el.textContent?.trim() ?? '', dot);
    }
    if (!el.classList.contains('agent-label')) continue;
    const name = el.querySelector<HTMLElement>('.name');
    if (o.names && name) {
      ctx.font = font(13 * k, 650);
      const dot = name.querySelector<HTMLElement>('.dot')?.style.background;
      capsule(name, name.textContent?.trim() ?? '', dot);
    }
    const say = el.querySelector<HTMLElement>('.say');
    if (o.words && say) {
      const b = box(say);
      const g = glassFor(say);
      ctx.fillStyle = g.bg;
      pill(ctx, b.x, b.y, b.w, b.h, 14 * k);
      ctx.fill();
      // The tail.
      ctx.beginPath();
      ctx.moveTo(b.x + b.w / 2 - 6 * k, b.y + b.h);
      ctx.lineTo(b.x + b.w / 2, b.y + b.h + 6 * k);
      ctx.lineTo(b.x + b.w / 2 + 6 * k, b.y + b.h);
      ctx.fill();
      ctx.fillStyle = g.fg;
      ctx.textBaseline = 'top';
      ctx.font = font(12.5 * k, 500);
      const lines = wrap(ctx, say.textContent?.trim() ?? '', b.w - 22 * k);
      lines.forEach((line, i) => {
        ctx.fillText(line, b.x + 11 * k, b.y + 7 * k + i * 17 * k);
      });
    }
    for (const bit of el.querySelectorAll<HTMLElement>('.confetti-bit')) {
      const r = bit.getBoundingClientRect();
      const alpha = Number(getComputedStyle(bit).opacity);
      if (!alpha) continue;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = getComputedStyle(bit).backgroundColor;
      ctx.fillRect(map.x(r.left), map.y(r.top), Math.max(2, r.width * k), Math.max(2, r.height * k));
      ctx.globalAlpha = 1;
    }
  }
}

function drawMarks(ctx: CanvasRenderingContext2D, o: Overlay) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const u = W / 1280;
  const pad = 22 * u;
  ctx.textBaseline = 'alphabetic';
  // Bottom left: the mark and the company.
  ctx.font = font(15 * u, 700);
  const titleW = ctx.measureText(o.title).width;
  ctx.font = font(11 * u, 600);
  const brandW = ctx.measureText(BRAND).width;
  const w = Math.max(titleW, brandW) + 58 * u;
  const h = 46 * u;
  const x = pad;
  const y = H - pad - h;
  ctx.fillStyle = 'rgba(20, 22, 28, 0.66)';
  pill(ctx, x, y, w, h, 14 * u);
  ctx.fill();
  const cell = 9 * u;
  const gap = 3 * u;
  const lx = x + 13 * u;
  const ly = y + (h - (cell * 2 + gap)) / 2;
  ctx.fillStyle = LOGO[0] as string;
  pill(ctx, lx, ly, cell, cell * 2 + gap, 3 * u);
  ctx.fill();
  ctx.fillStyle = LOGO[1] as string;
  pill(ctx, lx + cell + gap, ly, cell, cell, 3 * u);
  ctx.fill();
  ctx.fillStyle = LOGO[2] as string;
  pill(ctx, lx + cell + gap, ly + cell + gap, cell, cell, 3 * u);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = font(15 * u, 700);
  ctx.fillText(o.title, x + 44 * u, y + 21 * u);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
  ctx.font = font(11 * u, 600);
  ctx.fillText(BRAND, x + 44 * u, y + 36 * u);
  // Bottom right: the date or the clock.
  ctx.textAlign = 'right';
  ctx.font = font(11 * u, 600);
  const subW = o.cornerSub ? ctx.measureText(o.cornerSub).width : 0;
  ctx.font = font(o.cornerSub ? 20 * u : 15 * u, 700);
  const cw = Math.max(ctx.measureText(o.corner).width, subW);
  const cx = W - pad;
  ctx.fillStyle = 'rgba(20, 22, 28, 0.66)';
  pill(ctx, cx - cw - 28 * u, y, cw + 28 * u, h, 14 * u);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = font(o.cornerSub ? 20 * u : 15 * u, 700);
  ctx.fillText(o.corner, cx - 14 * u, o.cornerSub ? y + 24 * u : y + 28 * u);
  if (o.cornerSub) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.font = font(11 * u, 600);
    ctx.fillText(o.cornerSub, cx - 14 * u, y + 38 * u);
  }
  ctx.textAlign = 'left';
  // The opening line.
  if (o.caption && o.caption.alpha > 0) {
    ctx.globalAlpha = o.caption.alpha;
    ctx.textAlign = 'center';
    ctx.font = font(34 * u, 750);
    const tw = ctx.measureText(o.caption.text).width;
    ctx.fillStyle = 'rgba(20, 22, 28, 0.6)';
    pill(ctx, W / 2 - tw / 2 - 26 * u, 34 * u, tw + 52 * u, 64 * u, 22 * u);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(o.caption.text, W / 2, 77 * u);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }
}

/** One finished frame into `ctx` (its canvas size is the output size). */
export function drawFrame(ctx: CanvasRenderingContext2D, gl: HTMLCanvasElement, o: Overlay): void {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const map = drawScene(ctx, gl);
  drawLabels(ctx, map, o);
  drawMarks(ctx, o);
}
