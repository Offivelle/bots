import type { MadeProp } from '@offivelle/protocol';
import { useFrame } from '@react-three/fiber';
import { Component, type ReactNode, Suspense, useMemo, useRef } from 'react';
import { Box3, type Group, type Mesh, type MeshStandardMaterial, type Object3D, Vector3 } from 'three';
import { useStore } from 'zustand';
import { worldStore } from '../state/worldStore.ts';
import { noteError } from '../ui/errors.ts';
import { useModel } from './gltf.ts';

/** A finished object: scaled to its real height, standing on the floor, centred on its spot. */
function Model({ p }: { p: MadeProp }) {
  const { scene } = useModel(`/v1/props/${p.id}/model.glb`);
  const { object, scale, offset } = useMemo(() => {
    const o = scene.clone(true) as Object3D;
    o.traverse((c) => {
      const m = c as Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    const box = new Box3().setFromObject(o);
    const size = box.getSize(new Vector3());
    const s = size.y > 0 ? 1 / size.y : 1;
    const centre = box.getCenter(new Vector3());
    return { object: o, scale: s, offset: new Vector3(-centre.x, -box.min.y, -centre.z) };
  }, [scene]);
  const k = scale * p.height;
  return (
    <group scale={[k, k, k]}>
      <primitive object={object} position={offset} />
    </group>
  );
}

/** While it's being made: a soft glowing column where it will appear. */
function Making() {
  const ref = useRef<Mesh>(null);
  useFrame((s) => {
    if (!ref.current) return;
    const m = ref.current.material as MeshStandardMaterial;
    m.opacity = 0.25 + Math.sin(s.clock.elapsedTime * 3) * 0.12;
    ref.current.rotation.y = s.clock.elapsedTime * 0.8;
  });
  return (
    <mesh ref={ref} position={[0, 0.5, 0]}>
      <cylinderGeometry args={[0.28, 0.28, 1, 24, 1, true]} />
      <meshStandardMaterial
        color="#e0b04a"
        emissive="#e0b04a"
        emissiveIntensity={1.4}
        transparent
        opacity={0.3}
        depthWrite={false}
      />
    </mesh>
  );
}

/**
 * An object whose file is gone or broken is left out (and noted for a problem report): one
 * missing file must never take the whole office with it.
 */
class LeaveOut extends Component<{ what: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    noteError(`office:${this.props.what}`, error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Placed({ p }: { p: MadeProp }) {
  const group = useRef<Group>(null);
  return (
    <group ref={group} position={[p.x, 0, p.z]} rotation={[0, (p.rot * Math.PI) / 180, 0]}>
      {p.status === 'ready' ? (
        <LeaveOut what={`object ${p.id}`}>
          <Suspense fallback={<Making />}>
            <Model p={p} />
          </Suspense>
        </LeaveOut>
      ) : p.status === 'making' ? (
        <Making />
      ) : null}
    </group>
  );
}

/** Objects the owner had made (Make a 3D object), placed in their rooms. */
export function MadeProps() {
  const props = useStore(worldStore, (s) => s.world.madeProps);
  return (
    <group>
      {Object.values(props).map((p) => (
        <Placed key={p.id} p={p} />
      ))}
    </group>
  );
}
