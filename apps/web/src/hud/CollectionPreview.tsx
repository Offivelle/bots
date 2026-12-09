import { isThreadSkin } from '@offivelle/protocol';
import { Environment, OrbitControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { Component, type ReactNode, Suspense, useEffect, useMemo, useRef } from 'react';
import { InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, Vector3 } from 'three';
import { t } from '../i18n/index.ts';
import { AvatarBody } from '../world/Agents.tsx';
import { ThemeAccents } from '../world/common-thread/Accents.tsx';
import { type BodyMotion, type PurlClip, ThreadBody } from '../world/common-thread/ThreadBody.tsx';
import { useRoomTheme } from '../world/common-thread/useRoomTheme.ts';
import { FurnitureInstances } from '../world/FurnitureInstances.tsx';
import { roomsById } from '../world/floorplan.ts';
import { useModel } from '../world/gltf.ts';
import { DECOR_URL, FURNITURE_URL, SHELL_URL } from '../world/Shell.tsx';

class PreviewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p role="status" className="thread-preview-fallback">
        {t('3D preview could not load. Reopen Collections to try again.')}
      </p>
    ) : (
      this.props.children
    );
  }
}
function Character({ skin, pose }: { skin: string; pose: PurlClip }) {
  const motion = useRef<BodyMotion>({ clip: pose, moving: false, speed: 1.2 });
  motion.current = { clip: pose, moving: pose === 'walk', speed: 1.2 };
  const realistic = useRef({
    clip: pose === 'wave' ? ('idle' as const) : pose,
    moving: pose === 'walk',
    speed: 1.2,
  });
  realistic.current = { clip: pose === 'wave' ? 'idle' : pose, moving: pose === 'walk', speed: 1.2 };
  return isThreadSkin(skin) ? (
    <ThreadBody key={skin} skin={skin} motion={motion} />
  ) : (
    <AvatarBody avatar="Business_Female_01" motion={realistic} />
  );
}
/** One room of the building model: its own nodes, and the shared decor instances inside it. */
function PreviewModel({
  url,
  roomId,
  themes,
  furniture = false,
}: {
  url: string;
  roomId: string;
  themes: Record<string, string>;
  furniture?: boolean;
}) {
  const { scene } = useModel(url);
  const model = useMemo(() => {
    const rect = roomsById.get(roomId)?.rect ?? { x: 0, z: 0, w: 0, d: 0 };
    const tag = `__${roomId}`;
    const clone = scene.clone(true);
    clone.updateMatrixWorld(true);
    clone.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      let name = o.name;
      for (let p = o.parent; p && !name.includes(tag); p = p.parent) name = p.name;
      o.visible = name.includes(tag) && !/^(ceiling|lights|glass)__/.test(name);
      if (o instanceof InstancedMesh) {
        // Shared decor is instanced across rooms. Keep just this room's instances in the preview.
        o.instanceMatrix = new InstancedBufferAttribute(o.instanceMatrix.array.slice(), 16);
        const transform = new Matrix4();
        const position = new Vector3();
        let count = 0;
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, transform);
          position.setFromMatrixPosition(transform).applyMatrix4(o.matrixWorld);
          if (
            position.x >= rect.x &&
            position.x <= rect.x + rect.w &&
            position.z >= rect.z &&
            position.z <= rect.z + rect.d
          )
            o.setMatrixAt(count++, transform);
        }
        o.count = count;
        o.visible = count > 0;
        o.instanceMatrix.needsUpdate = true;
        o.computeBoundingSphere();
      }
      o.castShadow = o.receiveShadow = true;
      const materials = Array.isArray(o.material) ? o.material : [o.material];
      const cloned = materials.map((m) => {
        const c = m.clone();
        c.clippingPlanes = null;
        return c;
      });
      o.material = Array.isArray(o.material) ? cloned : (cloned[0] ?? o.material);
    });
    return clone;
  }, [scene, roomId]);
  useRoomTheme(model, furniture, themes);
  useEffect(
    () => () =>
      model.traverse((o) => {
        if (o instanceof Mesh)
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
      }),
    [model],
  );
  return <primitive object={model} dispose={null} />;
}
export function CollectionPreview({
  mode,
  skin,
  theme,
  pose,
  roomId = 'ceo',
}: {
  mode: 'character' | 'office';
  skin: string;
  theme: string;
  pose: PurlClip;
  roomId?: string;
}) {
  const room = roomsById.get(roomId);
  const rect = room?.rect ?? { x: 32, z: 14, w: 6, d: 12 };
  const size = Math.max(rect.w, rect.d);
  const themes = useMemo<Record<string, string>>(
    () => (theme === 'realistic' ? {} : { [roomId]: theme }),
    [roomId, theme],
  );
  const office = mode === 'office';
  return (
    <PreviewBoundary>
      <Canvas
        key={`${mode}:${roomId}`}
        onCreated={(state) => {
          if (import.meta.env.DEV)
            (window as unknown as { __collectionPreview: unknown }).__collectionPreview = state;
        }}
        shadows
        dpr={[1, 1.5]}
        camera={{
          position: office ? [-0.8 * size, 0.85 * size, 1.08 * size] : [2.1, 1.5, 3.3],
          fov: office ? 44 : 31,
        }}
      >
        <color attach="background" args={['#dfd9c9']} />
        <hemisphereLight args={['#fff5df', '#93836d', 1.6]} />
        <directionalLight
          position={[3, 7, 5]}
          intensity={3}
          castShadow
          shadow-mapSize={[1024, 1024]}
          shadow-camera-left={-10}
          shadow-camera-right={10}
          shadow-camera-top={10}
          shadow-camera-bottom={-10}
          shadow-normalBias={0.015}
        />
        <directionalLight position={[-3, 3, -3]} color="#e0edeb" intensity={1.4} />
        <Suspense fallback={null}>
          <Environment files="/assets/hdri/canary_wharf_1k.hdr" environmentIntensity={0.35} />
          {office ? (
            <group position={[-(rect.x + rect.w / 2), 0, -(rect.z + rect.d / 2)]}>
              <PreviewModel url={SHELL_URL} roomId={roomId} themes={themes} />
              <PreviewModel url={FURNITURE_URL} roomId={roomId} themes={themes} furniture />
              <PreviewModel url={DECOR_URL} roomId={roomId} themes={themes} furniture />
              {room && <FurnitureInstances rooms={[room]} themes={themes} />}
              <ThemeAccents themes={themes} preview />
            </group>
          ) : (
            <>
              <Character skin={skin} pose={pose} />
              <mesh position={[0, -0.06, 0]} receiveShadow>
                <cylinderGeometry args={[0.78, 0.82, 0.1, 64]} />
                <meshStandardMaterial color="#b6bda5" roughness={0.8} />
              </mesh>
            </>
          )}
        </Suspense>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.12, 0]} receiveShadow>
          <planeGeometry args={[200, 200]} />
          <shadowMaterial transparent opacity={0.18} />
        </mesh>
        <OrbitControls
          makeDefault
          target={office ? [0, 0.4, 0] : [0, 0.9, 0]}
          enablePan={false}
          minDistance={office ? size * 0.65 : 2.3}
          maxDistance={office ? size * 2.1 : 7}
          maxPolarAngle={Math.PI / 2 - 0.03}
        />
      </Canvas>
    </PreviewBoundary>
  );
}
