import { CameraControls } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Spherical, Vector3 } from 'three';
import { settingsStore } from '../state/settings.ts';
import { type CameraMode, setCamera, type WorldStore, worldStore } from '../state/worldStore.ts';
import { runtimes, targets } from './director.ts';
import { allRooms, buildingMinX, floorplan, roomCenter, roomsById } from './floorplan.ts';
import {
  agentFraming,
  easeInOut,
  type LiveAgent,
  nearestAngle,
  pickShot,
  placeFraming,
  refreshShot,
  type Shot,
  Spring,
  shouldCut,
  type TourInput,
} from './tour.ts';

/** The authored overview, widened and re-centered when departments extend the building west. */
function overviewShot() {
  const { pos, target } = floorplan.overview;
  const baseWidth = floorplan.size.w;
  const width = baseWidth - buildingMinX;
  if (width <= baseWidth) return floorplan.overview;
  const scale = width / baseWidth;
  const dx = buildingMinX / 2;
  return {
    pos: [pos[0] + dx, pos[1] * scale, target[2] + (pos[2] - target[2]) * scale] as [number, number, number],
    target: [target[0] + dx, target[1], target[2]] as [number, number, number],
  };
}

function shotFor(s: WorldStore) {
  const room = s.focusRoomId ? roomsById.get(s.focusRoomId) : undefined;
  return room ? room.camera : overviewShot();
}

/** How fast room flights settle (camera-controls' own easing). */
const SMOOTH = 0.6;
/** People are looked at chest-high. */
const EYE_Y = 0.9;
/** Follow: a 3/4 view from about 7.5 m — close, and high enough that the walls stay cut away. */
const FOLLOW_RADIUS = 7.5;
const FOLLOW_PHI = 0.95;
/** The four 3/4 angles Follow settles on (whichever is nearest to the current view). */
const FOLLOW_SIDES = [0.55, -0.55, Math.PI - 0.55, 0.55 - Math.PI];
/** Panning this far away from the person ends Follow. */
const PAN_BREAK = 1.2;
/** The gentle orbit around someone standing still, in radians per second. */
const ORBIT = 0.06;
/** About how long (s) a Tour glide from one shot to the next takes to settle. */
const GLIDE = 1.1;

/** What the rig is doing with the camera. Plain fields reused every frame: nothing is allocated per frame. */
function newRig() {
  return {
    mode: 'free' as CameraMode,
    subject: null as string | null,
    /** The owner is dragging the camera, and when they last touched it (ms). */
    userActive: false,
    lastUserAt: 0,
    /** The target the rig last gave the controls. */
    applied: new Vector3(),
    // Follow: where the person is, smoothed; the owner's own small pan; the slow orbit.
    fx: new Spring(0.6, 40),
    fy: new Spring(0.6, 40),
    fz: new Spring(0.6, 40),
    offset: new Vector3(),
    stillSince: 0,
    orbit: 0,
    // Tour: the shot on screen and the springs that glide the camera between shots.
    shot: null as Shot | null,
    shotStart: 0,
    lastCheck: 0,
    framing: agentFraming(0, 0),
    place: new Vector3(),
    history: [] as string[],
    featured: new Set<string>(),
    turn: 0,
    tx: new Spring(GLIDE, 30),
    ty: new Spring(GLIDE, 30),
    tz: new Spring(GLIDE, 30),
    theta: new Spring(GLIDE),
    phi: new Spring(GLIDE),
    radius: new Spring(GLIDE, 40),
  };
}
type Rig = ReturnType<typeof newRig>;

const tmp = new Vector3();
const sphNow = new Spherical();
const sphEnd = new Spherical();

/** Nothing is easing toward a new angle or distance (a flight, the owner's last drag): the orbit may turn the camera. */
function settled(c: CameraControls): boolean {
  c.getSpherical(sphNow, false);
  c.getSpherical(sphEnd, true);
  return (
    Math.abs(sphNow.theta - sphEnd.theta) < 1e-3 &&
    Math.abs(sphNow.phi - sphEnd.phi) < 1e-3 &&
    Math.abs(sphNow.radius - sphEnd.radius) < 1e-2
  );
}

/** Gives the controls a new target; skipped when it hasn't moved (camera-controls answers each call with a promise). */
function aim(c: CameraControls, rig: Rig, x: number, y: number, z: number): void {
  if (Math.abs(x - rig.applied.x) + Math.abs(y - rig.applied.y) + Math.abs(z - rig.applied.z) < 1e-5) return;
  rig.applied.set(x, y, z);
  void c.moveTo(x, y, z, false);
}

/* ── Follow ──────────────────────────────────────────────────────────── */

function startFollow(c: CameraControls, rig: Rig, fresh: boolean, reduce: boolean): void {
  // Stop any flight where it is, then glide from there.
  c.getTarget(tmp, false);
  rig.fx.set(tmp.x);
  rig.fy.set(tmp.y);
  rig.fz.set(tmp.z);
  rig.offset.set(0, 0, 0);
  rig.applied.copy(tmp);
  void c.moveTo(tmp.x, tmp.y, tmp.z, false);
  rig.orbit = 0;
  rig.stillSince = 0;
  // Moving on to someone else keeps the owner's own angle and zoom.
  if (!fresh) return;
  let theta = c.azimuthAngle;
  let best = Number.POSITIVE_INFINITY;
  for (const side of FOLLOW_SIDES) {
    const near = nearestAngle(c.azimuthAngle, side);
    if (Math.abs(near - c.azimuthAngle) < best) {
      best = Math.abs(near - c.azimuthAngle);
      theta = near;
    }
  }
  c.smoothTime = 0.8;
  void c.rotateTo(theta, FOLLOW_PHI, !reduce);
  void c.dollyTo(FOLLOW_RADIUS, !reduce);
}

function followFrame(
  c: CameraControls,
  rig: Rig,
  id: string,
  dt: number,
  now: number,
  reduce: boolean,
): void {
  const rt = runtimes.get(id);
  if (!rt) return;
  // The owner may zoom and turn the camera; panning away from the person ends Follow.
  c.getTarget(tmp, true);
  rig.offset.x += tmp.x - rig.applied.x;
  rig.offset.y += tmp.y - rig.applied.y;
  rig.offset.z += tmp.z - rig.applied.z;
  if (rig.offset.lengthSq() > PAN_BREAK * PAN_BREAK) {
    setCamera('free');
    return;
  }
  if (!rig.userActive) rig.offset.multiplyScalar(Math.exp(-dt * 1.5));
  if (reduce) {
    rig.fx.set(rt.pos.x);
    rig.fy.set(EYE_Y);
    rig.fz.set(rt.pos.z);
  } else {
    rig.fx.step(rt.pos.x, dt);
    rig.fy.step(EYE_Y, dt);
    rig.fz.step(rt.pos.z, dt);
  }
  aim(c, rig, rig.fx.value + rig.offset.x, rig.fy.value + rig.offset.y, rig.fz.value + rig.offset.z);

  // Standing still for a moment: turn slowly around them, until the owner takes the camera.
  if (rt.path.length > 0) rig.stillSince = 0;
  else if (!rig.stillSince) rig.stillSince = now;
  const quiet = !reduce && !rig.userActive && now - rig.lastUserAt > 4000 && settled(c);
  if (!quiet) rig.orbit = 0;
  else if (rig.stillSince && now - rig.stillSince > 2500) rig.orbit = Math.min(1, rig.orbit + dt / 2.5);
  else rig.orbit = Math.max(0, rig.orbit - dt);
  if (rig.orbit > 0) c.azimuthAngle += ORBIT * rig.orbit * dt;
}

/* ── Tour ────────────────────────────────────────────────────────────── */

function startTour(c: CameraControls, rig: Rig): void {
  c.getTarget(tmp, false);
  rig.tx.set(tmp.x);
  rig.ty.set(tmp.y);
  rig.tz.set(tmp.z);
  rig.applied.copy(tmp);
  rig.theta.set(c.azimuthAngle);
  rig.phi.set(c.polarAngle);
  rig.radius.set(c.distance);
  rig.shot = null;
}

/** Where everyone is and where they're headed (read once a second, not every frame). */
function tourInput(s: WorldStore, rig: Rig): TourInput {
  const live = new Map<string, LiveAgent>();
  for (const [id, rt] of runtimes) {
    live.set(id, { walking: rt.path.length > 0, roomId: rt.roomId, to: targets.get(id)?.roomId ?? null });
  }
  return {
    now: Date.now(),
    agents: s.world.agents,
    tasks: s.world.tasks,
    approvals: s.world.approvals,
    recent: s.feed,
    live,
    rooms: allRooms(),
    history: rig.history,
    featured: rig.featured,
  };
}

function startShot(rig: Rig, shot: Shot, now: number): void {
  rig.shot = shot;
  rig.shotStart = now;
  rig.lastCheck = now;
  rig.history.push(shot.key);
  if (rig.history.length > 12) rig.history.shift();
  if (shot.event) rig.featured.add(shot.event);
  if (rig.featured.size > 200) rig.featured.delete(rig.featured.values().next().value as string);
  const turn = rig.turn++;
  const room = shot.roomId ? roomsById.get(shot.roomId) : undefined;
  if (shot.agentId) {
    rig.framing = agentFraming(runtimes.get(shot.agentId)?.heading ?? 0, turn);
  } else if (room && room.camera.pos[1] >= 5) {
    rig.framing = placeFraming(room.camera.pos, room.camera.target, turn);
    rig.place.fromArray(room.camera.target);
  } else if (room) {
    // Rooms filmed from inside (the CEO Office) get a view from above instead, walls cut away.
    const c = roomCenter(room);
    rig.framing = placeFraming([c.x, 10, c.z + 12], [c.x, 0, c.z], turn);
    rig.place.set(c.x, 0, c.z);
  } else {
    const o = overviewShot();
    rig.framing = placeFraming(o.pos, o.target, turn);
    rig.place.fromArray(o.target);
  }
  worldStore.setState({ caption: shot.caption });
}

/** Once a second: news elsewhere may cut the shot short; news about the same person updates the caption. */
function checkShot(rig: Rig, shot: Shot, now: number): void {
  rig.lastCheck = now;
  const input = tourInput(worldStore.getState(), rig);
  const best = pickShot(input);
  if (shouldCut(shot, now - rig.shotStart, best)) {
    startShot(rig, best, now);
    return;
  }
  const fresh = refreshShot(shot, input);
  if (!fresh) return;
  let hold = shot.hold;
  if (fresh.event && fresh.event !== shot.event) {
    rig.featured.add(fresh.event);
    hold = Math.max(hold, now - rig.shotStart + 7000);
  }
  rig.shot = { ...fresh, hold };
  worldStore.setState({ caption: fresh.caption });
}

function tourFrame(c: CameraControls, rig: Rig, dt: number, now: number, reduce: boolean): void {
  const current = rig.shot;
  if (
    !current ||
    now - rig.shotStart >= current.hold ||
    (current.agentId && !runtimes.has(current.agentId))
  ) {
    startShot(rig, pickShot(tourInput(worldStore.getState(), rig)), now);
  } else if (now - rig.lastCheck > 1000) {
    checkShot(rig, current, now);
  }
  const shot = rig.shot;
  if (!shot) return;

  const f = rig.framing;
  const rt = shot.agentId ? runtimes.get(shot.agentId) : undefined;
  const gx = rt ? rt.pos.x : rig.place.x;
  const gy = rt ? EYE_Y : rig.place.y;
  const gz = rt ? rt.pos.z : rig.place.z;
  const held = (now - rig.shotStart) / 1000;
  let theta = f.theta;
  let radius = f.radius;
  if (!reduce) {
    // A slow orbit and push-in while the shot holds.
    theta += f.drift * held;
    radius *= 1 - f.push * easeInOut(Math.min(1, held / 12));
    // Long moves rise like a crane: the camera pulls back while it travels, then settles in.
    radius += Math.min(12, 0.35 * Math.hypot(gx - rig.tx.value, gz - rig.tz.value));
  }
  theta = nearestAngle(rig.theta.value, theta);
  // Reduce motion: cut to each shot and hold it still (moving only with the person).
  if (reduce) {
    rig.tx.set(gx);
    rig.ty.set(gy);
    rig.tz.set(gz);
    rig.theta.set(theta);
    rig.phi.set(f.phi);
    rig.radius.set(radius);
  } else {
    rig.tx.step(gx, dt);
    rig.ty.step(gy, dt);
    rig.tz.step(gz, dt);
    rig.theta.step(theta, dt);
    rig.phi.step(f.phi, dt);
    rig.radius.step(radius, dt);
  }
  aim(c, rig, rig.tx.value, rig.ty.value, rig.tz.value);
  c.azimuthAngle = rig.theta.value;
  c.polarAngle = rig.phi.value;
  c.distance = rig.radius.value;
}

/**
 * The camera: overview ↔ room flights (authored in the floor plan), Follow (stays with one
 * person, the owner can still zoom and turn) and Tour (an automatic director).
 */
export function CameraRig() {
  const controls = useRef<CameraControls>(null);
  const [rig] = useState(newRig);
  const handlers = useMemo(
    () => ({
      start: () => {
        rig.userActive = true;
        rig.lastUserAt = performance.now();
      },
      // Any drag or scroll takes the camera back from the Tour, right where it is.
      move: () => {
        rig.lastUserAt = performance.now();
        if (worldStore.getState().camera === 'tour') setCamera('free');
      },
      end: () => {
        rig.userActive = false;
        rig.lastUserAt = performance.now();
      },
    }),
    [rig],
  );

  useEffect(() => {
    const apply = (s: WorldStore, smooth: boolean) => {
      const c = controls.current;
      if (!c) return;
      const { pos, target } = shotFor(s);
      void c.setLookAt(pos[0], pos[1], pos[2], target[0], target[1], target[2], smooth);
    };
    apply(worldStore.getState(), false);
    return worldStore.subscribe((s, prev) => {
      // Reduce motion: cut straight to the room instead of flying there.
      if (s.cameraNonce !== prev.cameraNonce) apply(s, !settingsStore.getState().reduceMotion);
    });
  }, []);

  // After the people have moved (-2), before the controls place the camera (-1).
  useFrame((_, delta) => {
    const c = controls.current;
    if (!c) return;
    const s = worldStore.getState();
    const reduce = settingsStore.getState().reduceMotion;
    const now = performance.now();
    const dt = Math.min(delta, 0.1);
    const subject = s.camera === 'follow' ? s.selectedAgentId : null;
    if (s.camera !== rig.mode || subject !== rig.subject) {
      const fresh = rig.mode !== 'follow' || rig.subject === null;
      rig.mode = s.camera;
      rig.subject = subject;
      if (subject) startFollow(c, rig, fresh, reduce);
      else if (s.camera === 'tour') startTour(c, rig);
      else c.smoothTime = SMOOTH;
    }
    if (rig.subject) followFrame(c, rig, rig.subject, dt, now, reduce);
    else if (rig.mode === 'tour') tourFrame(c, rig, dt, now, reduce);
  }, -1.5);

  return (
    <CameraControls
      ref={controls}
      makeDefault
      minDistance={2.5}
      maxDistance={95}
      maxPolarAngle={Math.PI * 0.47}
      smoothTime={SMOOTH}
      onControlStart={handlers.start}
      onControl={handlers.move}
      onControlEnd={handlers.end}
    />
  );
}
