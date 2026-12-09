import { useProgress } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Fog, type PerspectiveCamera } from 'three';
import { useStore } from 'zustand';
import day from '../demo/day.json';
import { Labels } from '../hud/Labels.tsx';
import { markOfficeShown } from '../state/loading.ts';
import { reactionsStore } from '../state/reactions.ts';
import { settingsStore, type WorldTweaks } from '../state/settings.ts';
import { worldStore } from '../state/worldStore.ts';
import { lookStore, THEMES, WORLD_BG } from '../ui/appearance.ts';
import { startRefraction } from '../ui/refraction.ts';
import { Agents } from '../world/Agents.tsx';
import { Building } from '../world/Building.tsx';
import { hourOverride } from '../world/daylight.ts';
import { runtimes } from '../world/director.ts';
import { LabelProjector } from '../world/LabelProjector.tsx';
import { usePeopleReady } from '../world/people.ts';
import { QUALITY, type Quality } from '../world/quality.ts';
import { Ground, Lights, Sky, usePreset } from '../world/Surroundings.tsx';
import { Spring } from '../world/tour.ts';
import type { Day } from './beats.ts';
import type { Bridge } from './bridge.ts';
import { ON_PHONES, type Tier } from './device.ts';
import { CIRCLE_SPEED, cameraAt, circles, hourAt, sceneAt } from './scenes.ts';
import { startStory } from './story.ts';

/**
 * The website's live office: the app's own world (building, people, light, labels) playing the
 * sample company's day, with a camera that follows the page's scroll instead of the mouse.
 */

/** Post-processing comes only to devices that use it (the full office). */
const Effects = lazy(() => import('../world/Effects.tsx').then((m) => ({ default: m.Effects })));

const ORDER = Object.keys(QUALITY) as Quality[];
const START: Record<Tier, Quality> = { full: 'high', lower: 'medium', phone: 'low' };
const BEST: Record<Tier, Quality> = { full: 'high', lower: 'medium', phone: 'medium' };

/** The website's own world settings for each quality: decorations only on the full office. */
function tweaksFor(quality: Quality, tier: Tier): WorldTweaks {
  return {
    decor: quality === 'high' || quality === 'ultra' ? 'always' : 'never',
    ...(tier === 'phone' ? { dpr: 1.5 } : {}),
  };
}

function setQuality(quality: Quality, tier: Tier): void {
  settingsStore.setState({ tweaks: tweaksFor(quality, tier) });
  worldStore.setState({ quality });
  // Name tags are blurred glass only where the graphics have room for it (as in the app), and
  // never with Reduce Transparency.
  const clear = !window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
  document.documentElement.dataset.labels =
    clear && (quality === 'high' || quality === 'ultra') ? 'glass' : 'flat';
}

/**
 * Automatic quality: one step down when the office draws too slowly, one up (to the device's
 * best) when there's room. Only frames drawn one after another count (not the pauses while the
 * office is out of view), and only after the office has shown.
 */
function AutoQuality({ tier }: { tier: Tier }) {
  const state = useRef({ since: 0, frames: 0, time: 0, low: 0, high: 0, changes: 0 });
  useFrame((_, delta) => {
    const s = state.current;
    if (!document.documentElement.dataset.office?.startsWith('live') || s.changes >= 3) return;
    if (delta > 0.25) return;
    s.frames += 1;
    s.time += delta;
    if (s.time < 2) return;
    const fps = s.frames / s.time;
    s.frames = 0;
    s.time = 0;
    s.low = fps < 40 ? s.low + 1 : 0;
    s.high = fps > 57 ? s.high + 1 : 0;
    const q = worldStore.getState().quality;
    const i = ORDER.indexOf(q);
    if (s.low >= 2 && i > 0) {
      setQuality(ORDER[i - 1] as Quality, tier);
      s.low = 0;
      s.changes += 1;
    } else if (s.high >= 5 && i < ORDER.indexOf(BEST[tier])) {
      setQuality(ORDER[i + 1] as Quality, tier);
      s.high = 0;
      s.changes += 1;
    }
  });
  return null;
}

/**
 * Draws the office at most ~60 times a second (also on 120 Hz screens), and not at all while it
 * can't be seen: scrolled past, or the tab is hidden. The canvas only draws when this asks.
 */
function Ticker({ bridge }: { bridge: Bridge }) {
  const advance = useThree((s) => s.advance);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (!bridge.visible() || t - last < 13) return;
      last = t;
      advance(t / 1000);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [bridge, advance]);
  return null;
}

/** The camera follows the scroll (smoothed), turns slowly in the first and last scene, and sets the hour. */
function ScrollCamera({ bridge }: { bridge: Bridge }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const scene = useThree((s) => s.scene);
  const size = useThree((s) => s.size);
  const [rig] = useState(() => ({ p: new Spring(0.45), spin: 0, first: true }));
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const goal = bridge.progress();
    if (rig.first || bridge.still) rig.p.set(goal);
    else rig.p.step(goal, dt);
    rig.first = false;
    const p = rig.p.value;
    const layout = bridge.layout();
    if (!bridge.still && circles(sceneAt(p), layout)) rig.spin += CIRCLE_SPEED * dt;
    const cam = cameraAt(p, layout, size.width / Math.max(1, size.height), rig.spin);
    camera.position.set(...cam.position);
    camera.lookAt(...cam.target);
    camera.fov = cam.fov;
    const shift = cam.shift;
    camera.setViewOffset(
      size.width,
      size.height,
      -shift.x * size.width,
      shift.y * size.height,
      size.width,
      size.height,
    );
    camera.updateProjectionMatrix();
    // The haze around the model starts behind the office, however far back the camera is (tall
    // screens see the whole office from further away than the app ever does).
    if (scene.fog instanceof Fog) {
      const distance = Math.hypot(
        cam.position[0] - cam.target[0],
        cam.position[1] - cam.target[1],
        cam.position[2] - cam.target[2],
      );
      scene.fog.near = Math.max(70, distance + 20);
      scene.fog.far = scene.fog.near + 100;
    }
    hourOverride.current = hourAt(p, bridge.scheme());
  }, -1);
  return null;
}

/** Fades the office in once its rooms, sky and people have arrived (or after 20 s, with what came). */
function Ready({ bridge }: { bridge: Bridge }) {
  const { active, loaded, total } = useProgress();
  const people = useStore(worldStore, (s) => Object.keys(s.world.agents).length);
  const peopleReady = usePeopleReady();
  const [done, setDone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDone(true), 20_000);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (done || active || total === 0 || loaded < total || people === 0 || !peopleReady) return;
    const t = setTimeout(() => setDone(true), 400);
    return () => clearTimeout(t);
  }, [active, loaded, total, done, people, peopleReady]);
  useEffect(() => {
    if (!done) return;
    // Two frames to draw it (and build its shaders) before it shows.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        bridge.ready();
        performance.mark('office-shown');
        markOfficeShown();
      }),
    );
  }, [done, bridge]);
  return null;
}

function Office({ bridge, tier, sky }: { bridge: Bridge; tier: Tier; sky: string | undefined }) {
  const preset = usePreset();
  const bg = useStore(lookStore, (l) => l.worldBg);
  const camera = useMemo(() => ({ fov: 40, near: 0.5, far: 400, position: [24, 40, 60] as const }), []);
  return (
    <>
      <Canvas
        // The page scrolls over the office: it takes no clicks.
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
        frameloop="never"
        shadows="percentage"
        flat={preset.effects}
        dpr={[1, preset.dpr]}
        camera={camera}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        onCreated={(state) => {
          state.gl.localClippingEnabled = true;
          // Read-only handle for tests and the console: frames drawn so far, the quality in use.
          (window as Window & { __office?: unknown }).__office = {
            frames: () => state.gl.info.render.frame,
            quality: () => worldStore.getState().quality,
          };
        }}
      >
        <color attach="background" args={[bg]} />
        <Ticker bridge={bridge} />
        <AutoQuality tier={tier} />
        <ScrollCamera bridge={bridge} />
        <Lights />
        <Suspense fallback={null}>
          <Sky {...(sky ? { url: sky } : {})} />
        </Suspense>
        <Ground />
        <Building />
        <Agents />
        {/* Names and words stay whole on screen, below the page's top bar. */}
        <LabelProjector inset={LABEL_INSET} />
        {preset.effects && (
          <Suspense fallback={null}>
            <Effects fine={preset.fineAO} />
          </Suspense>
        )}
      </Canvas>
      <Labels />
      <Ready bridge={bridge} />
    </>
  );
}

/** Labels keep this far from the screen's edges (px): below the page's top bar, off the sides. */
const LABEL_INSET = { top: 84, side: 10 };

/**
 * One speech bubble at a time: the newest stays, the one before goes. On the page's small screen
 * two bubbles would cover each other (and the story leaves time to read each one anyway).
 */
function oneBubbleAtATime(): void {
  reactionsStore.subscribe((s) => {
    const ids = Object.keys(s.bubbles);
    if (ids.length < 2) return;
    let newest = ids[0] as string;
    for (const id of ids) if ((s.bubbles[id]?.key ?? 0) > (s.bubbles[newest]?.key ?? 0)) newest = id;
    const keep = s.bubbles[newest];
    reactionsStore.setState({ bubbles: keep ? { [newest]: keep } : {} });
  });
}

/** The front desk's first waiting spot, and the corridor just outside the lobby. */
const QUEUE = { x: 29.6, z: 17.2 };
const NEAR_LOBBY = { x: 24, z: 12.5 };

/**
 * The page has a few seconds per scene: someone far from the front desk when their request starts
 * (across the building) sets off from the corridor near the lobby instead, out of the camera's view,
 * so they reach the desk while the visitor is still reading.
 */
function walkInNearby(agentId: string, scene: number): void {
  const rt = runtimes.get(agentId);
  if (!rt || (scene !== 5 && scene !== 7)) return;
  if (Math.hypot(rt.pos.x - QUEUE.x, rt.pos.z - QUEUE.z) < 10) return;
  rt.pos = { ...NEAR_LOBBY };
  rt.roomId = null;
  rt.path = [];
  rt.heading = 90;
  rt.targetKey = null;
}

/** Starts the live office in `host` (the page's #office). */
export function startOffice(host: HTMLElement, bridge: Bridge, tier: Tier): void {
  // The office's look on the website: names and what people say, no room signs; the page's light or dark.
  settingsStore.setState({
    roomLabels: false,
    zoneLabels: false,
    agentLabels: true,
    doingLabels: false,
    bubbles: true,
    celebrations: true,
    reduceMotion: false,
    refraction: true,
    timeOfDay: 'live',
  });
  setQuality(START[tier], tier);
  const look = () => {
    const scheme = bridge.scheme();
    lookStore.setState({
      scheme,
      accent: THEMES.golden.accent?.[scheme] ?? '#E9B44C',
      worldBg: WORLD_BG.golden[scheme],
    });
  };
  look();
  bridge.onScheme(look);
  // The words' glass panels bend the office behind them, like the app's (Chromium only).
  startRefraction('.panel');

  const keep = tier === 'phone' ? (id: string) => ON_PHONES.includes(id) : undefined;
  const story = startStory({
    day: day as Day,
    ...(keep ? { keep } : {}),
    onRequest: (approval) => {
      if (approval) walkInNearby(approval.requestedBy, bridge.scene());
      // Pictures of the office: the one asking stands at the front desk already.
      if (approval && bridge.still) setTimeout(() => runtimes.clear(), 500);
      const world = worldStore.getState().world;
      const agent = approval ? world.agents[approval.requestedBy] : undefined;
      bridge.request(
        approval && agent
          ? {
              name: agent.name,
              role: agent.role ?? '',
              title: approval.title,
              what: approval.title.startsWith(`${agent.name} `)
                ? approval.title.slice(agent.name.length + 1)
                : approval.title,
              why: approval.reason ?? '',
            }
          : null,
      );
    },
  });
  const onScene = (scene: number) => {
    story.scene(scene);
    // What each person is doing shows under their name while the page talks about the work.
    // (and in scene 5, "Waiting for you" under the one asking).
    settingsStore.setState({ doingLabels: scene === 3 || scene === 4 || scene === 5 });
    // Pictures of the office: everyone straight at their place, no walking.
    if (bridge.still) setTimeout(() => runtimes.clear(), 700);
  };
  onScene(bridge.scene());
  bridge.onScene(onScene);
  bridge.onApprove(() => story.approve());
  oneBubbleAtATime();
  document.addEventListener('visibilitychange', () => story.pause(document.hidden));

  // The website's own, smaller copy of the city sky (apps/site/office-assets.ts).
  createRoot(host).render(<Office bridge={bridge} tier={tier} sky={host.dataset.sky} />);
}
