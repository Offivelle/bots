import { useFrame } from '@react-three/fiber';
import { type RefObject, useMemo, useRef } from 'react';
import type { Group, Object3D } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { response } from '../characterMotion.ts';
import { buildCharacter } from './characters.ts';
import type { Frame, JointName } from './kit.ts';

export type PurlClip = 'idle' | 'walk' | 'sit_desk' | 'sit_chair' | 'phone' | 'drink' | 'wave';
export interface BodyMotion {
  moving: boolean;
  speed: number;
  clip: PurlClip;
}
export interface RigInfo {
  frame: Frame;
  triangles: number;
  draws: number;
  /** Birds bob their head forward as they walk. */
  bob?: boolean;
}

const templates = new Map<string, Group>();
/** A posable copy of a collection character; geometry and materials are shared by every copy. */
export function createCharacter(skin: string): Group {
  let template = templates.get(skin);
  if (!template) {
    template = buildCharacter(skin);
    templates.set(skin, template);
  }
  return cloneSkinned(template) as Group;
}
export const characterInfo = (skin: string) => {
  createCharacter(skin);
  return templates.get(skin)?.userData.rig as RigInfo;
};

const JOINTS: JointName[] = [
  'hips',
  'torso',
  'head',
  'eyes',
  'armL',
  'armR',
  'foreL',
  'foreR',
  'legL',
  'legR',
  'shinL',
  'shinR',
  'phone',
  'cup',
];
const SEAT = 0.46;
const HIDDEN = 0.0001;

/**
 * Drives a character from the same movement reference as the realistic people: sitting lowers
 * the pelvis to the shared seat height and bends thighs and knees for that body's leg lengths;
 * typing alternates the forearms; walking cadence follows leg length. Works for every body with
 * Offivelle Bots' joint names — the collection's and the owner's own rigged characters alike.
 */
export function useBodyAnimator(
  model: Object3D,
  rig: RigInfo,
  motion: RefObject<BodyMotion>,
  greet: boolean,
  label = 'character',
  /** A finished task: both arms up for a moment (sitting or standing). */
  cheer = false,
) {
  const greeting = useRef({ previous: false, until: 0 });
  const cheering = useRef({ previous: false, until: 0 });
  const bones = useMemo(() => {
    const found = {} as Record<JointName, Object3D>;
    for (const name of JOINTS) {
      const bone = model.getObjectByName(name);
      if (!bone) throw new Error(`Missing ${label} joint: ${name}`);
      found[name] = bone;
    }
    return {
      ...found,
      tail: model.getObjectByName('tail'),
      tailRest: model.getObjectByName('tail')?.rotation.x ?? 0,
      tailTip: model.getObjectByName('tailTip'),
      earL: model.getObjectByName('earL'),
      earR: model.getObjectByName('earR'),
      // Rest offsets differ per body (an imported rig places its torso and head where it found them).
      torsoRestY: found.torso.position.y,
      headRestZ: found.head.position.z,
    };
  }, [model, label]);
  const pose = useMemo(() => {
    const f = rig.frame;
    const seatedHip = SEAT + f.pelvis - 0.015;
    const reach = (seatedHip - 0.035 - f.shin - 0.04) / f.thigh;
    return {
      f,
      seatedHip,
      sit: Math.min(1.45, Math.max(1.1, Math.acos(Math.min(1, Math.max(0, reach))))),
      cadence: 7 * (0.36 / f.thigh),
      headY: bones.head.position.y,
    };
  }, [rig, bones]);
  const state = useMemo(
    () => ({
      seated: 0,
      walk: 0,
      phase: 0,
      wave: 0,
      cheer: 0,
      phone: 0,
      drink: 0,
      blink: 1.5 + Math.random() * 3,
    }),
    [],
  );
  useFrame(({ clock }, dt) => {
    const m = motion.current;
    const time = clock.elapsedTime;
    const step = Math.min(dt, 0.1);
    if (greet && !greeting.current.previous) greeting.current.until = time + 2.4;
    greeting.current.previous = greet;
    if (cheer && !cheering.current.previous) cheering.current.until = time + 2.2;
    cheering.current.previous = cheer;
    const cheers = time < cheering.current.until ? 1 : 0;
    const blend = response(9, step);
    for (const [key, value] of Object.entries({
      seated: m.clip.startsWith('sit') ? 1 : 0,
      walk: m.moving || m.clip === 'walk' ? 1 : 0,
      wave:
        !cheers && (m.clip === 'wave' || (m.clip === 'idle' && greet && time < greeting.current.until))
          ? 1
          : 0,
      cheer: cheers,
      phone: cheers ? 0 : m.clip === 'phone' ? 1 : 0,
      drink: cheers ? 0 : m.clip === 'drink' ? 1 : 0,
    })) {
      const k = key as 'seated' | 'walk' | 'wave' | 'cheer' | 'phone' | 'drink';
      state[k] += (value - state[k]) * blend;
    }
    const { f, sit } = pose;
    state.phase += step * Math.max(0.3, m.speed) * pose.cadence;
    const stride = Math.sin(state.phase) * 0.58 * state.walk;
    bones.hips.position.y =
      f.hip - state.seated * (f.hip - pose.seatedHip) + Math.abs(Math.sin(state.phase)) * 0.025 * state.walk;
    // Breathing, a relaxed sway and an engaged head tilt.
    bones.torso.position.y = bones.torsoRestY + Math.sin(time * 1.7) * 0.004;
    bones.torso.rotation.z = Math.sin(time * 1.5) * 0.018 * (1 - state.walk);
    bones.head.rotation.y = Math.sin(time * 0.7) * 0.065;
    bones.head.rotation.z = -0.035 + Math.sin(time * 0.6) * 0.025;
    bones.head.position.z =
      bones.headRestZ + (rig.bob ? Math.max(0, Math.sin(state.phase * 2)) * 0.035 * state.walk : 0);
    for (const [suffix, side] of [
      ['L', -1],
      ['R', 1],
    ] as const) {
      bones[`leg${suffix}`].rotation.x = -state.seated * sit + stride * side;
      bones[`shin${suffix}`].rotation.x = state.seated * sit + Math.max(0, -stride * side) * 0.8;
      bones[`arm${suffix}`].rotation.x = -0.12 - stride * side * 0.7 - state.seated * 0.55;
      bones[`arm${suffix}`].rotation.z = -side * 0.13;
      bones[`fore${suffix}`].rotation.x = -0.15 - state.seated * 0.55;
      bones[`fore${suffix}`].rotation.z = 0;
      if (m.clip === 'sit_desk')
        bones[`fore${suffix}`].rotation.x += Math.sin(time * 9 + side) * 0.055 * state.seated;
    }
    bones.armR.rotation.z += state.wave * (2.3 + Math.sin(time * 5) * 0.18);
    // The cheer: both arms up with a little pump, forearms bent in, the typing reach let go.
    const pump = Math.sin(time * 10) * 0.14;
    for (const [suffix, side] of [
      ['L', -1],
      ['R', 1],
    ] as const) {
      bones[`arm${suffix}`].rotation.x *= 1 - state.cheer * 0.8;
      bones[`arm${suffix}`].rotation.z += side * state.cheer * (2.55 + pump);
      bones[`fore${suffix}`].rotation.x *= 1 - state.cheer;
      bones[`fore${suffix}`].rotation.z += side * state.cheer * 0.35;
    }
    bones.foreR.rotation.z = state.wave * (-0.5 + Math.sin(time * 5) * 0.2);
    bones.armL.rotation.x -= state.phone * 0.45;
    bones.foreL.rotation.x -= state.phone * 1.5;
    bones.armR.rotation.x -= state.drink * 0.55;
    bones.foreR.rotation.x -= state.drink * (1.55 + Math.sin(time * 1.5) * 0.15);
    bones.phone.scale.setScalar(state.phone > 0.5 ? 1 : HIDDEN);
    bones.cup.scale.setScalar(state.drink > 0.5 ? 1 : HIDDEN);
    // A blink every few seconds.
    if (time > state.blink + 0.13) state.blink = time + 2.2 + Math.random() * 3.5;
    bones.eyes.scale.y = time > state.blink ? 0.12 : 1;
    if (bones.tail) {
      // Tails sway, follow the stride, and swing aside on a chair.
      bones.tail.rotation.y = Math.sin(time * 1.3) * 0.18 + stride * 0.35 + state.seated * 0.9;
      bones.tail.rotation.x = bones.tailRest - state.seated * 0.5;
      if (bones.tailTip) bones.tailTip.rotation.y = Math.sin(time * 1.3 - 0.8) * 0.3;
    }
    for (const [ear, side] of [
      [bones.earL, -1],
      [bones.earR, 1],
    ] as const)
      if (ear) ear.rotation.z = side * Math.max(0, Math.sin(time * 0.9 + side) - 0.9) * 1.2;
  }, -1);
}

/** A Common Thread character, built in code from the kit. */
export function ThreadBody({
  skin,
  motion,
  greet = false,
  cheer = false,
}: {
  skin: string;
  motion: RefObject<BodyMotion>;
  greet?: boolean;
  cheer?: boolean;
}) {
  const model = useMemo(() => createCharacter(skin), [skin]);
  useBodyAnimator(model, model.userData.rig as RigInfo, motion, greet, skin, cheer);
  return <primitive object={model} dispose={null} />;
}
