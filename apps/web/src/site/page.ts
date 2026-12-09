import type { Bridge, Request } from './bridge.ts';
import { ON_PHONES, officeMode, tier } from './device.ts';
import { type Layout, type Scheme, sceneAt } from './scenes.ts';

/**
 * offivelle.com's home page: eight scenes the visitor scrolls through, over the office. This small
 * script runs the page (which scene is on screen, the words fading in and out, the Mac window, the
 * phone, the request card) and decides how to show the office: the live 3D office (office.tsx,
 * loaded only then) or a still picture per scene. Without JavaScript the words, links and the first
 * picture still show.
 */

const root = document.documentElement;
const params = new URLSearchParams(window.location.search);
/** ?still: pictures of the office for the page itself (apps/site/capture.ts) — no words on top. */
const still = params.has('still');
const scenes = Array.from(document.querySelectorAll<HTMLElement>('.scene'));
const panels = scenes.map((s) => s.querySelector<HTMLElement>('.panel'));
const host = document.getElementById('office');

const tallQuery = window.matchMedia('(max-aspect-ratio: 4/5), (max-width: 600px)');
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const layout = (): Layout => (tallQuery.matches ? 'tall' : 'wide');
const scheme = (): Scheme => (darkQuery.matches ? 'dark' : 'light');

const listeners = {
  scene: [] as ((scene: number) => void)[],
  layout: [] as (() => void)[],
  scheme: [] as (() => void)[],
  approve: [] as (() => void)[],
};

/* ── Where the visitor is ─────────────────────────────────────────── */

let tops: number[] = [];
let end = 0;
let progress = 0;
let scene = 1;

function measure(): void {
  tops = scenes.map((s) => s.getBoundingClientRect().top + window.scrollY);
  const last = scenes.at(-1);
  end = last ? last.getBoundingClientRect().bottom + window.scrollY : 0;
}

/** 0 when scene 1 fills the screen, 1 for scene 2 … (fractions in between). */
function progressNow(): number {
  const y = window.scrollY;
  const n = tops.length;
  if (n === 0) return 0;
  for (let k = 0; k < n - 1; k++) {
    const a = tops[k] as number;
    const b = tops[k + 1] as number;
    if (y < b) return k + (y - a) / Math.max(1, b - a);
  }
  const a = tops[n - 1] as number;
  return n - 1 + Math.min(0.5, (y - a) / Math.max(1, end - a));
}

let frame = 0;
function update(): void {
  frame = 0;
  progress = progressNow();
  // Each scene's words are clear while it fills the screen and fade as it scrolls away.
  panels.forEach((panel, k) => {
    if (!panel) return;
    const d = Math.abs(progress - k);
    panel.style.opacity = String(Math.max(0, Math.min(1, 1 - (d - 0.28) / 0.3)));
  });
  // Past the scenes (the comparison, privacy, questions): the scene dots step aside.
  root.toggleAttribute('data-after', window.scrollY > end - window.innerHeight * 0.6);
  const now = sceneAt(progress) + 1;
  if (now !== scene) {
    scene = now;
    root.dataset.scene = String(scene);
    for (const l of listeners.scene) l(scene);
    sceneChanged();
  }
}
const later = () => {
  if (!frame) frame = window.requestAnimationFrame(update);
};

/* ── The request card (scene 5) and the phone (scene 7) ─────────────── */

const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-request]'));
let waiting = !live();

function setCards(state: 'waiting' | 'approved'): void {
  for (const card of cards) card.dataset.state = state;
  const button = document.getElementById('approve') as HTMLButtonElement | null;
  if (button) {
    button.disabled = state === 'approved';
    button.textContent = state === 'approved' ? 'Approved' : 'Approve';
  }
}

function fill(request: Request): void {
  for (const card of cards) {
    for (const [key, value] of Object.entries(request)) {
      for (const el of card.querySelectorAll<HTMLElement>(`[data-${key}]`)) el.textContent = value;
    }
  }
}

function approve(): void {
  if (!waiting && live()) return;
  setCards('approved');
  waiting = false;
  for (const l of listeners.approve) l();
}

document.getElementById('approve')?.addEventListener('click', approve);

const phoneTimers: number[] = [];
let askWhenWaiting: (() => void) | null = null;

/**
 * Scene 7: the phone floats in, the request arrives as a notification (as Offivelle Bots' own push
 * notifications do, apps/web/public/sw.js) and Approve is tapped.
 */
function phone(active: boolean): void {
  for (const t of phoneTimers.splice(0)) window.clearTimeout(t);
  askWhenWaiting = null;
  if (!active) {
    delete root.dataset.phone;
    return;
  }
  root.dataset.phone = 'in';
  const at = (ms: number, fn: () => void) => phoneTimers.push(window.setTimeout(fn, ms));
  const ask = () => {
    askWhenWaiting = null;
    root.dataset.phone = 'ask';
    at(2600, () => {
      root.dataset.phone = 'tap';
    });
    at(3000, () => {
      root.dataset.phone = 'ok';
      approve();
    });
  };
  at(900, () => {
    // The live office first sends its request; the pictures don't wait.
    if (waiting) ask();
    else askWhenWaiting = ask;
  });
}

function sceneChanged(): void {
  phone(scene === 7);
  // Pictures only: each visit to scene 5 has a request waiting again.
  if (!live() && scene !== 5 && scene !== 7) {
    waiting = true;
    setCards('waiting');
  }
}

/* ── The office ────────────────────────────────────────────────────── */

function live(): boolean {
  return root.dataset.office === 'live' || root.dataset.office === 'loading';
}

/** People's looks, from the page (the site build reads them from the sample day). */
function people(): Map<string, string> {
  const map = new Map<string, string>();
  for (const pair of (host?.dataset.people ?? '').split(/\s+/)) {
    const [id, look] = pair.split(':');
    if (id && look) map.set(id, look);
  }
  return map;
}

/** Starts the downloads the office needs first, while its code is still on its way. */
function preload(phoneTier: boolean): void {
  const files = ['/assets/world/shell.glb', '/assets/world/furniture.glb', '/assets/avatars/index.json?v=2'];
  if (host?.dataset.sky) files.push(host.dataset.sky);
  for (const [id, look] of people()) {
    if (phoneTier && !ON_PHONES.includes(id)) continue;
    files.push(`/assets/avatars/${look}.glb?v=2`, `/assets/avatars/${look}.meta.json`);
  }
  for (const href of files) {
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'fetch';
    link.crossOrigin = 'anonymous';
    link.href = href;
    document.head.appendChild(link);
  }
}

const bridge: Bridge = {
  progress: () => progress,
  scene: () => scene,
  layout,
  scheme,
  visible: () => !document.hidden && window.scrollY < end,
  still,
  onScene: (l) => listeners.scene.push(l),
  onLayout: (l) => listeners.layout.push(l),
  onScheme: (l) => listeners.scheme.push(l),
  onApprove: (l) => listeners.approve.push(l),
  ready: () => {
    root.dataset.office = 'live';
  },
  request: (request) => {
    if (request) {
      fill(request);
      waiting = true;
      setCards('waiting');
      askWhenWaiting?.();
    } else if (waiting) {
      waiting = false;
      setCards('approved');
    }
  },
};

function start(): void {
  if (still) root.dataset.still = '';
  measure();
  update();
  root.dataset.scene = String(scene);
  window.addEventListener('scroll', later, { passive: true });
  window.addEventListener('resize', () => {
    measure();
    later();
  });
  // Fonts and late layout can move the scenes a little.
  void document.fonts?.ready.then(() => {
    measure();
    later();
  });
  tallQuery.addEventListener('change', () => {
    for (const l of listeners.layout) l();
  });
  darkQuery.addEventListener('change', () => {
    for (const l of listeners.scheme) l();
  });

  const mode = host ? officeMode(params) : 'still';
  if (mode === 'still') {
    root.dataset.office = 'still';
    waiting = true;
    return;
  }
  root.dataset.office = 'loading';
  waiting = false;
  const t = tier();
  preload(t === 'phone');
  void import('./office.tsx')
    .then((m) => {
      if (host) m.startOffice(host, bridge, t);
    })
    .catch(() => {
      // The office couldn't load (an old browser, a dropped connection): the pictures stay.
      root.dataset.office = 'still';
      waiting = true;
    });
}

start();
