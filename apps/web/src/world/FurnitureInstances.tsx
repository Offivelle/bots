import type { Prop, Room, Slot } from '@offivelle/protocol';
import { useLayoutEffect, useMemo, useRef } from 'react';
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  type InstancedMesh,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { seatColor } from './common-thread/rooms.ts';
import { facingVector } from './floorplan.ts';

/**
 * Every desk, chair and simple prop in the office, drawn as one instanced mesh per part
 * (a few dozen draw calls in total, instead of several per desk).
 */

interface Part {
  key: string;
  geometry: BoxGeometry | CylinderGeometry | SphereGeometry;
  color: string;
  roughness: number;
  metalness?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

const UNIT_BOX = new BoxGeometry(1, 1, 1);
const PARTS: Record<string, Part> = {
  deskTop: {
    key: 'deskTop',
    geometry: new BoxGeometry(1.4, 0.04, 0.7),
    color: '#c9b394',
    roughness: 0.6,
    castShadow: true,
    receiveShadow: true,
  },
  deskLeg: {
    key: 'deskLeg',
    geometry: new BoxGeometry(0.04, 0.72, 0.62),
    color: '#2c2f33',
    roughness: 0.5,
    metalness: 0.4,
    castShadow: true,
  },
  monitor: {
    key: 'monitor',
    geometry: new BoxGeometry(0.62, 0.38, 0.03),
    color: '#15181c',
    roughness: 0.3,
    castShadow: true,
  },
  chairSeat: {
    key: 'chairSeat',
    geometry: new CylinderGeometry(0.24, 0.24, 0.07, 20),
    color: '#3a3f46',
    roughness: 0.8,
    castShadow: true,
  },
  chairBack: {
    key: 'chairBack',
    geometry: new BoxGeometry(0.42, 0.55, 0.05),
    color: '#3a3f46',
    roughness: 0.8,
    castShadow: true,
  },
  plantPot: {
    key: 'plantPot',
    geometry: new CylinderGeometry(0.42, 0.34, 1, 16),
    color: '#8a7563',
    roughness: 0.9,
    castShadow: true,
  },
  plantLeaves: {
    key: 'plantLeaves',
    geometry: new SphereGeometry(0.62, 16, 12),
    color: '#4e7d4e',
    roughness: 0.95,
    castShadow: true,
  },
};
const PROP_COLORS: Record<Prop['type'], string> = {
  counter: '#7a5f45',
  table: '#b9a284',
  sofa: '#66727f',
  rack: '#24282e',
  cabinet: '#8d9196',
  kiosk: '#383d44',
  coffee: '#5b4636',
  whiteboard: '#fafafa',
  cubbies: '#a58c6b',
  shelf: '#8a6e52',
  plant: '#4e7d4e',
  bench: '#9aa3ab',
};
for (const [type, color] of Object.entries(PROP_COLORS)) {
  if (type === 'plant') continue;
  PARTS[`prop:${type}`] = {
    key: `prop:${type}`,
    geometry: UNIT_BOX,
    color,
    roughness: type === 'rack' ? 0.4 : 0.8,
    castShadow: true,
    receiveShadow: true,
  };
}

const up = new Vector3(0, 1, 0);
const q = new Quaternion();
const m = new Matrix4();
const local = new Matrix4();
const color = new Color();

/** A transform: position + yaw (degrees) + scale, optionally offset in the object's own frame. */
function place(
  x: number,
  z: number,
  yawDeg: number,
  offset: [number, number, number],
  scale: [number, number, number] = [1, 1, 1],
): Matrix4 {
  q.setFromAxisAngle(up, (yawDeg * Math.PI) / 180);
  m.compose(new Vector3(x, 0, z), q, new Vector3(1, 1, 1));
  local.compose(new Vector3(...offset), new Quaternion(), new Vector3(...scale));
  return m.clone().multiply(local);
}

interface Placed {
  matrices: Matrix4[];
  /** The room of each instance (for themed upholstery). */
  rooms: string[];
}
function collect(rooms: Room[]): Map<string, Placed> {
  const out = new Map<string, Placed>();
  let roomId = '';
  const add = (key: string, mat: Matrix4) => {
    const placed = out.get(key) ?? { matrices: [], rooms: [] };
    placed.matrices.push(mat);
    placed.rooms.push(roomId);
    out.set(key, placed);
  };
  const chair = (s: Slot) => {
    add('chairSeat', place(s.x, s.z, s.facing, [0, 0.46, 0]));
    add('chairBack', place(s.x, s.z, s.facing, [0, 0.78, -0.34]));
  };
  for (const room of rooms) {
    if (room.models.length > 0) continue; // furnished by Blender models
    roomId = room.id;
    for (const s of room.slots) {
      if (s.type === 'desk') {
        const f = facingVector(s.facing);
        const dx = s.x + f.x * 0.62;
        const dz = s.z + f.z * 0.62;
        add('deskTop', place(dx, dz, s.facing, [0, 0.74, 0]));
        add('deskLeg', place(dx, dz, s.facing, [-0.66, 0.36, 0]));
        add('deskLeg', place(dx, dz, s.facing, [0.66, 0.36, 0]));
        add('monitor', place(dx, dz, s.facing, [0, 1.0, 0.2]));
        chair(s);
      } else if (s.type === 'seat') {
        chair(s);
      }
    }
    for (const p of room.props) {
      const rot = p.rot ?? 0;
      if (p.type === 'plant') {
        add('plantPot', place(p.x, p.z, 0, [0, 0.22, 0], [p.w, 0.44, p.w]));
        add('plantLeaves', place(p.x, p.z, 0, [0, 0.44 + (p.h - 0.44) / 2, 0], [p.w, p.w, p.w]));
        continue;
      }
      const isBoard = p.type === 'whiteboard';
      const h = isBoard ? p.h - 0.4 : p.h;
      const y = isBoard ? 0.9 + p.h / 2 - 0.4 : p.h / 2;
      add(`prop:${p.type}`, place(p.x, p.z, rot, [0, y, 0], [p.w, h, p.d]));
    }
  }
  return out;
}

const UPHOLSTERED = new Set(['chairSeat', 'chairBack']);
function PartInstances({
  part,
  placed,
  themes,
}: {
  part: Part;
  placed: Placed;
  themes: Record<string, string>;
}) {
  const ref = useRef<InstancedMesh>(null);
  const { matrices } = placed;
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    matrices.forEach((mat, i) => {
      mesh.setMatrixAt(i, mat);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [matrices]);
  // Complete room themes re-cover the seats; every seat keeps its exact place.
  const tinted = UPHOLSTERED.has(part.key);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh || !tinted) return;
    placed.rooms.forEach((room, i) => {
      color.set(seatColor(themes[room]) ?? part.color);
      mesh.setColorAt(i, color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [placed, themes, tinted, part.color]);
  return (
    <instancedMesh
      ref={ref}
      args={[part.geometry, undefined, matrices.length]}
      castShadow={!!part.castShadow}
      receiveShadow={!!part.receiveShadow}
    >
      <meshStandardMaterial
        color={tinted ? '#ffffff' : part.color}
        roughness={part.roughness}
        metalness={part.metalness ?? 0}
      />
    </instancedMesh>
  );
}

/** Rack status LEDs are tiny emissive strips; few enough to keep as plain meshes. */
function RackLights({ rooms }: { rooms: Room[] }) {
  const racks = rooms
    .filter((r) => r.models.length === 0)
    .flatMap((r) => r.props.filter((p) => p.type === 'rack'));
  return (
    <group>
      {racks.map((p, i) => (
        <group
          // biome-ignore lint/suspicious/noArrayIndexKey: static props from the plan
          key={i}
          position={[p.x, 0, p.z]}
          rotation={[0, ((p.rot ?? 0) * Math.PI) / 180, 0]}
        >
          <mesh position={[0, p.h * 0.6, p.d / 2 + 0.005]}>
            <planeGeometry args={[p.w * 0.7, 0.04]} />
            <meshBasicMaterial color="#39d98a" />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function FurnitureInstances({
  rooms,
  themes = {},
}: {
  rooms: Room[];
  themes?: Record<string, string>;
}) {
  const groups = useMemo(() => collect(rooms), [rooms]);
  return (
    <group>
      {[...groups.entries()].map(([key, placed]) => {
        const part = PARTS[key];
        // Remount when the count changes (instanced meshes have a fixed capacity).
        return part ? (
          <PartInstances
            key={`${key}:${placed.matrices.length}`}
            part={part}
            placed={placed}
            themes={themes}
          />
        ) : null;
      })}
      <RackLights rooms={rooms} />
    </group>
  );
}
