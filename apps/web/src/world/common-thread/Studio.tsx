import { THREAD_STUDIO } from '@offivelle/protocol';
import { RoundedBox } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type { Group } from 'three';
import { cutaway } from '../Shell.tsx';
import { knit, twill } from './materials.ts';

type Vec = [number, number, number];
function SoftBox({
  at,
  size,
  color,
  fabric = false,
  rotation = [0, 0, 0],
}: {
  at: Vec;
  size: Vec;
  color: string;
  fabric?: boolean;
  rotation?: Vec;
}) {
  return (
    <RoundedBox
      position={at}
      args={size}
      radius={Math.min(...size) * 0.24}
      smoothness={3}
      rotation={rotation}
      castShadow
      receiveShadow
    >
      <meshStandardMaterial
        color={color}
        roughness={fabric ? 0.94 : 0.65}
        bumpMap={fabric ? knit : undefined}
        bumpScale={0.009}
      />
    </RoundedBox>
  );
}
/** Shared by the full-size CEO room and the studio preview. Origin matches the existing CEO desk slot. */
export function ThreadDesk() {
  return (
    <group>
      <SoftBox at={[0, 0.753, 0.69]} size={[1.65, 0.075, 0.8]} color="#dfcfad" />
      {[-0.65, 0.65].map((x) => (
        <SoftBox key={x} at={[x, 0.365, 0.69]} size={[0.15, 0.73, 0.59]} color="#9cac8e" />
      ))}
      <SoftBox at={[0, 0.44, 0]} size={[0.57, 0.1, 0.5]} color="#ae6046" fabric />
      <SoftBox at={[0, 0.79, -0.28]} size={[0.59, 0.55, 0.12]} color="#ae6046" fabric />
      <SoftBox at={[0, 0.22, 0]} size={[0.085, 0.38, 0.085]} color="#404b47" />
      <SoftBox at={[0, 0.05, 0]} size={[0.53, 0.06, 0.49]} color="#404b47" />
      <SoftBox at={[-0.36, 0.82, 0.72]} size={[0.26, 0.05, 0.22]} color="#cc6846" />
    </group>
  );
}
export function ThreadArtwork() {
  return (
    <group>
      <SoftBox at={[0, 0, -0.025]} size={[1.42, 1.65, 0.06]} color="#6f7c66" />
      <SoftBox at={[0, 0, 0.015]} size={[1.31, 1.54, 0.025]} color="#eee3cb" />
      {/* Original broken-loop emblem with three offset stitches. */}
      <mesh position={[0, 0.1, 0.04]} rotation={[0, 0, 0.5]}>
        <torusGeometry args={[0.37, 0.055, 8, 44, Math.PI * 1.65]} />
        <meshStandardMaterial color="#b56044" roughness={0.9} />
      </mesh>
      {[-1, 0, 1].map((x) => (
        <SoftBox
          key={x}
          at={[x * 0.16, 0.09, 0.05]}
          size={[0.06, 0.4, 0.016]}
          color="#617762"
          rotation={[0, 0, -0.16]}
        />
      ))}
      <SoftBox at={[-0.15, -0.56, 0.045]} size={[0.72, 0.018, 0.008]} color="#b56044" />
      <SoftBox at={[0.16, -0.62, 0.045]} size={[0.35, 0.018, 0.008]} color="#b56044" />
    </group>
  );
}
export function StudioAccents({ theme, preview = false }: { theme: string; preview?: boolean }) {
  const art = useRef<Group>(null);
  useFrame(() => {
    if (art.current) art.current.visible = preview || !cutaway.active;
  });
  return (
    <group>
      <group ref={art} position={[37.78, 1.75, 21.5]} rotation={[0, -Math.PI / 2, 0]}>
        <ThreadArtwork />
      </group>
      {theme === THREAD_STUDIO && (
        <>
          <group position={[35.6, 0, 19]} rotation={[0, -Math.PI / 2, 0]}>
            <ThreadDesk />
          </group>
          <mesh position={[35, 0.018, 23.9]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[4.5, 3.4]} />
            <meshStandardMaterial color="#b8bb9b" bumpMap={twill} bumpScale={0.012} roughness={1} />
          </mesh>
          <SoftBox at={[35, 0.32, 25.1]} size={[2.85, 0.48, 0.85]} color="#e5d9bd" fabric />
          <SoftBox at={[35, 0.69, 25.47]} size={[2.88, 0.56, 0.24]} color="#e5d9bd" fabric />
          {[-1.35, 1.35].map((x) => (
            <SoftBox key={x} at={[35 + x, 0.57, 25.1]} size={[0.27, 0.48, 0.94]} color="#8d9f84" fabric />
          ))}
          {[-0.85, 0.65].map((x) => (
            <SoftBox
              key={x}
              at={[35 + x, 0.7, 25.16]}
              size={[0.55, 0.46, 0.19]}
              color={x < 0 ? '#ba6348' : '#778a6a'}
              fabric
              rotation={[-0.16, 0, x * 0.1]}
            />
          ))}
          <SoftBox at={[35, 0.37, 23.9]} size={[1.35, 0.09, 0.72]} color="#bb684c" />
          <SoftBox at={[35, 0.17, 23.9]} size={[0.58, 0.32, 0.4]} color="#647961" />
          <pointLight position={[35.6, 2.3, 20]} intensity={8} distance={6} decay={2} color="#ffe0b0" />
        </>
      )}
    </group>
  );
}
