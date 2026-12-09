import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Group, type Material, Mesh } from 'three';
import { cutaway, cutPlane } from '../Shell.tsx';
import { bakeStatic } from './kit.ts';
import { type Finish, finish } from './materials.ts';
import { buildDecor } from './rooms.ts';
import { StudioAccents } from './Studio.tsx';

/** Decor materials follow the building's cutaway plane (character materials never do). */
const decor = new Map<Finish, Material>();
function decorMaterial(kind: Finish) {
  let material = decor.get(kind);
  if (!material) {
    material = finish(kind).clone();
    material.clippingPlanes = [cutPlane];
    decor.set(kind, material);
  }
  return material;
}

function RoomDecor({ roomId, theme, preview }: { roomId: string; theme: string; preview: boolean }) {
  const built = useMemo(() => {
    const low = new Group();
    const high = new Group();
    const ceiling = new Group();
    buildDecor(roomId, theme, { low, high, ceiling });
    return {
      low: bakeStatic(low, decorMaterial),
      high: bakeStatic(high, decorMaterial),
      ceiling: bakeStatic(ceiling, decorMaterial),
    };
  }, [roomId, theme]);
  useEffect(
    () => () => {
      for (const part of [built.low, built.high, built.ceiling])
        part.traverse((o) => {
          if (o instanceof Mesh) o.geometry.dispose();
        });
    },
    [built],
  );
  const high = useRef<Group>(null);
  const ceiling = useRef<Group>(null);
  // Wall art and lamps float above the cut in the overview; show them inside rooms. Hanging
  // pieces need the ceiling they hang from, so the open-topped preview leaves them out.
  useFrame(() => {
    if (high.current) high.current.visible = preview || !cutaway.active;
    if (ceiling.current) ceiling.current.visible = !preview && !cutaway.active;
  });
  return (
    <group>
      <primitive object={built.low} />
      <group ref={high}>
        <primitive object={built.high} />
      </group>
      <group ref={ceiling}>
        <primitive object={built.ceiling} />
      </group>
    </group>
  );
}

/** Soft furnishings and wall treatments for every themed room (the CEO office keeps its studio set). */
export function ThemeAccents({
  themes,
  preview = false,
}: {
  themes: Record<string, string>;
  preview?: boolean;
}) {
  return (
    <group>
      {themes.ceo && <StudioAccents theme={themes.ceo} preview={preview} />}
      {Object.entries(themes)
        .filter(([room]) => room !== 'ceo')
        .map(([room, theme]) => (
          <RoomDecor key={`${room}:${theme}`} roomId={room} theme={theme} preview={preview} />
        ))}
    </group>
  );
}
