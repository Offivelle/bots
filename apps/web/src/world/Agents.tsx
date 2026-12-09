import { characterAppearance, isThreadSkin } from '@offivelle/protocol';
import { useAnimations } from '@react-three/drei';
import { type ThreeEvent, useFrame, useLoader, useThree } from '@react-three/fiber';
import { Component, type ReactNode, type RefObject, Suspense, useEffect, useMemo, useRef } from 'react';
import {
  FileLoader,
  type Group,
  type Mesh,
  type MeshStandardMaterial,
  type Object3D,
  type SkinnedMesh,
} from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { isReady, statusColor } from '../hud/format.ts';
import { reactionsStore } from '../state/reactions.ts';
import { selectAgent, worldStore } from '../state/worldStore.ts';
import { advancePath, response, turnToward } from './characterMotion.ts';
import { CustomBody } from './common-thread/CustomBody.tsx';
import { ThreadBody } from './common-thread/ThreadBody.tsx';
import { type AgentRuntime, direct, runtimes, type Target, targets } from './director.ts';
import { roomAt, slotsById } from './floorplan.ts';
import { useModel } from './gltf.ts';
import { pathLength, planPath } from './navigation.ts';
import { avatarUrl, lookFor, usePeople, usePeopleReady } from './people.ts';

const WALK_SPEED = 1.5; // m/s
const MAX_TRAVEL_S = 10;
const DEG = Math.PI / 180;
const CLIPS = ['idle', 'walk', 'sit_desk', 'sit_chair', 'phone', 'drink'] as const;

type Clip = 'idle' | 'walk' | 'sit_desk' | 'sit_chair' | 'phone' | 'drink';

/** What the body is doing right now; written by the mover every frame, read by the body. */
interface Motion {
  moving: boolean;
  speed: number;
  clip: Clip;
}

function clipFor(moving: boolean, t: Target): Clip {
  if (moving) return 'walk';
  switch (t.pose) {
    case 'type':
    case 'sit':
    case 'off':
      return 'sit_desk';
    case 'wait':
      return 'phone';
    case 'rest': {
      const type = slotsById.get(t.slotId)?.slot.type;
      return type === 'sofa' || type === 'seat' ? 'sit_chair' : 'drink';
    }
    default:
      return 'idle';
  }
}

interface MotionState extends AgentRuntime {
  speed: number;
  cruiseSpeed: number;
}

/** Invisible, generous click target — skinned meshes are unreliable to raycast while animating. */
function HitCapsule({ onClick }: { onClick: (e: ThreeEvent<MouseEvent>) => void }) {
  return (
    <mesh position={[0, 0.85, 0]} onClick={onClick}>
      <capsuleGeometry args={[0.3, 1.1, 4, 8]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}

/** A body that can't load (an owner's character that was removed, a broken file) shows as a capsule. */
class BodyBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Placeholder while the avatar streams in (and the look of M1): a capsule with a visor. */
function CapsuleBody({ motion }: { motion: RefObject<Motion> }) {
  const body = useRef<Group>(null);
  useFrame((state) => {
    if (!body.current) return;
    const m = motion.current;
    const seated = m.clip === 'sit_desk' || m.clip === 'sit_chair';
    body.current.position.y =
      (seated ? -0.3 : 0) + (m.moving ? Math.abs(Math.sin(state.clock.elapsedTime * 9)) * 0.05 : 0);
  });
  return (
    <group ref={body}>
      <mesh position={[0, 0.82, 0]} castShadow>
        <capsuleGeometry args={[0.27, 1.02, 8, 20]} />
        <meshStandardMaterial color="#8a8f96" roughness={0.55} />
      </mesh>
      <mesh position={[0, 1.38, 0.2]} castShadow>
        <boxGeometry args={[0.34, 0.1, 0.12]} />
        <meshStandardMaterial color="#1b1e22" roughness={0.3} />
      </mesh>
    </group>
  );
}

function useAvatarMeta(avatar: string): { walkSpeed: number } {
  const text = useLoader(FileLoader, `/assets/avatars/${avatar}.meta.json`) as string;
  return useMemo(() => {
    const meta = JSON.parse(text) as { walkSpeed?: number };
    return { walkSpeed: meta.walkSpeed && meta.walkSpeed > 0 ? meta.walkSpeed : 1.2 };
  }, [text]);
}

/** A real person: Rocketbox avatar with crossfaded clips; walk speed matched to stride. */
export function AvatarBody({ motion, avatar }: { motion: RefObject<Motion>; avatar: string }) {
  const { scene, animations } = useModel(avatarUrl(avatar));
  const meta = useAvatarMeta(avatar);
  const gl = useThree((s) => s.gl);
  const model = useMemo(() => {
    const m = cloneSkinned(scene) as Object3D;
    m.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Bind-pose bounds don't follow the animation; don't let the camera cull a walking person.
      mesh.frustumCulled = false;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        const m = material as MeshStandardMaterial;
        for (const texture of [m.map, m.normalMap, m.roughnessMap]) {
          if (texture) texture.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
        }
      }
    });
    return m;
  }, [scene, gl]);
  useEffect(
    () => () => {
      // Geometry and materials belong to the shared GLTF cache; only skeletons belong to this person.
      const skeletons = new Set<SkinnedMesh['skeleton']>();
      model.traverse((object) => {
        const mesh = object as SkinnedMesh;
        if (mesh.isSkinnedMesh) skeletons.add(mesh.skeleton);
      });
      for (const skeleton of skeletons) skeleton.dispose();
    },
    [model],
  );
  const group = useRef<Group>(null);
  const { actions } = useAnimations(animations, group);
  const playing = useRef<Clip | null>(null);
  const weights = useRef<Record<Clip, number>>({
    idle: 0,
    walk: 0,
    sit_desk: 0,
    sit_chair: 0,
    phone: 0,
    drink: 0,
  });
  const phase = useRef(Math.random());

  useFrame((_, delta) => {
    const m = motion.current;
    const dt = Math.min(delta, 0.1);
    const target = actions[m.clip] ? m.clip : 'idle';
    if (!playing.current) weights.current[target] = 1;
    playing.current = target;
    // Explicit, normalized weights handle interrupted transitions without falling into a bind pose.
    const blend = response(target.startsWith('sit') ? 5 : 9, dt);
    let total = 0;
    for (const clip of CLIPS) {
      const desired = clip === target ? 1 : 0;
      const weight = weights.current[clip] + (desired - weights.current[clip]) * blend;
      weights.current[clip] = weight < 0.0001 ? 0 : weight;
      total += weights.current[clip];
    }
    for (const clip of CLIPS) {
      const action = actions[clip];
      if (!action) continue;
      const weight = weights.current[clip] / Math.max(total, 0.0001);
      if (weight > 0) {
        if (!action.isRunning()) {
          action.reset().play();
          action.time = clip === 'walk' ? 0 : phase.current * action.getClip().duration;
        }
        action.setEffectiveWeight(weight);
        if (clip === 'walk') {
          const stride = Math.min(1.8, Math.max(0.2, m.speed / meta.walkSpeed));
          action.timeScale += (stride - action.timeScale) * response(10, dt);
        }
      } else if (action.isRunning()) action.stop();
    }
  }, -1);

  return (
    <group ref={group}>
      <primitive object={model} />
    </group>
  );
}

function AgentAvatar({ id }: { id: string }) {
  const agent = useStore(worldStore, (s) => s.world.agents[id]);
  const selected = useStore(worldStore, (s) => s.selectedAgentId === id);
  const cheering = useStore(reactionsStore, (s) => !!s.cheers[id]);
  const people = usePeople();
  const peopleReady = usePeopleReady();
  const appearance = useStore(worldStore, (s) => s.world.appearance);
  // A collection skin, or the realistic person (their own choice, else a stable pick).
  const choice = characterAppearance(appearance, agent);
  const avatar = isThreadSkin(choice) ? choice : lookFor(id, choice, people);
  const root = useRef<Group>(null);
  const ring = useRef<Mesh>(null);
  const beacon = useRef<Mesh>(null);
  const motion = useRef<Motion>({ moving: false, speed: WALK_SPEED, clip: 'idle' });

  useFrame((state, dt) => {
    const t = targets.get(id);
    if (!t || !root.current) return;
    // Wall-clock, like the director: dwell times compare against event timestamps.
    const now = Date.now();
    let rt = runtimes.get(id) as MotionState | undefined;
    if (!rt) {
      rt = {
        pos: { ...t.pos },
        roomId: t.roomId,
        heading: t.facing,
        path: [],
        targetKey: t.key,
        arrivedAt: now,
        speed: 0,
        cruiseSpeed: WALK_SPEED,
      };
      runtimes.set(id, rt);
    }
    if (rt.targetKey !== t.key) {
      rt.path = planPath(rt.pos, rt.roomId, t.pos, t.roomId);
      rt.cruiseSpeed = Math.min(2.2, Math.max(WALK_SPEED, pathLength(rt.pos, rt.path) / MAX_TRAVEL_S));
      rt.targetKey = t.key;
      rt.arrivedAt = null;
    }

    let moving = false;
    const frame = Math.min(dt, 0.1);
    const next = rt.path[0];
    if (next) {
      moving = true;
      const remaining = pathLength(rt.pos, rt.path);
      const desiredSpeed = Math.min(rt.cruiseSpeed ?? WALK_SPEED, Math.max(0.12, Math.sqrt(5 * remaining)));
      rt.speed += (desiredSpeed - rt.speed) * response(5, frame);
      const movement = advancePath(rt.pos, rt.path, rt.speed * frame);
      rt.pos = movement.pos;
      if (movement.consumed) rt.path.splice(0, movement.consumed);
      if (movement.heading !== null) rt.heading = turnToward(rt.heading, movement.heading, frame);
      rt.roomId = roomAt(rt.pos)?.id ?? null;
      if (rt.path.length === 0) {
        rt.arrivedAt = now;
        rt.roomId = t.roomId;
      }
    } else {
      rt.speed += (0 - rt.speed) * response(10, frame);
      rt.heading = turnToward(rt.heading, t.facing, frame, 6);
    }

    root.current.position.set(rt.pos.x, 0, rt.pos.z);
    root.current.rotation.y = rt.heading * DEG;
    motion.current.moving = moving;
    motion.current.speed = rt.speed;
    motion.current.clip = clipFor(moving, t);

    const time = state.clock.elapsedTime;
    if (ring.current) {
      const s = agent?.status === 'working' ? 1 + Math.sin(time * 6) * 0.08 : 1;
      ring.current.scale.setScalar(selected ? s * 1.25 : s);
    }
    if (beacon.current) {
      beacon.current.visible = agent?.status === 'waiting' || !!agent?.pendingPermission;
      beacon.current.position.y = 2.15 + Math.sin(time * 3) * 0.06;
      (beacon.current.material as MeshStandardMaterial).emissiveIntensity = 1.5 + Math.sin(time * 8) * 1.2;
    }
  }, -2);

  if (!agent) return null;
  const offline = agent.status === 'offline';
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    selectAgent(id);
  };

  return (
    <group ref={root}>
      <mesh ref={ring} position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.38, 0.47, 40]} />
        <meshBasicMaterial
          color={statusColor(agent)}
          transparent
          opacity={offline && !isReady(agent) ? 0.35 : 0.9}
        />
      </mesh>
      <BodyBoundary key={avatar} fallback={<CapsuleBody motion={motion} />}>
        <Suspense fallback={<CapsuleBody motion={motion} />}>
          {isThreadSkin(avatar) ? (
            <ThreadBody skin={avatar} motion={motion} greet={selected} cheer={cheering} />
          ) : avatar.startsWith('char:') ? (
            <CustomBody id={avatar.slice(5)} motion={motion} greet={selected} cheer={cheering} />
          ) : // Wait for the list of people: before it, everyone would fetch the same stand-in model.
          peopleReady ? (
            <AvatarBody motion={motion} avatar={avatar} />
          ) : (
            <CapsuleBody motion={motion} />
          )}
        </Suspense>
      </BodyBoundary>
      <HitCapsule onClick={onClick} />
      <mesh ref={beacon} visible={false} position={[0, 2.15, 0]}>
        <sphereGeometry args={[0.13, 20, 16]} />
        <meshStandardMaterial color="#ff3b3b" emissive="#ff2020" emissiveIntensity={2} />
      </mesh>
    </group>
  );
}

export function Agents() {
  const ids = useStore(
    worldStore,
    useShallow((s) => Object.keys(s.world.agents)),
  );
  const lastDirect = useRef(0);

  useFrame(() => {
    const now = performance.now();
    if (now - lastDirect.current < 200) return;
    lastDirect.current = now;
    direct(worldStore.getState().world, Date.now());
  });

  return (
    <group>
      {ids.map((id) => (
        <AgentAvatar key={id} id={id} />
      ))}
    </group>
  );
}

// The website loads only the people its sample company has (they come with the page's own list).
