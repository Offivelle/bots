import { type RefObject, useMemo } from 'react';
import { BoxGeometry, type Group, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { useModel } from '../gltf.ts';
import { type BodyMotion, type RigInfo, useBodyAnimator } from './ThreadBody.tsx';

/**
 * The owner's own character: a figure they brought, rigged by the daemon (apps/daemon/src/rig.ts)
 * with Offivelle Bots' joints, so the same animator walks, sits, types and waves it.
 */
export const characterUrl = (id: string) => `/v1/characters/${encodeURIComponent(id)}/model.glb`;

const dark = new MeshStandardMaterial({ color: '#222d30', roughness: 0.25 });
const screen = new MeshStandardMaterial({ color: '#91a38a', roughness: 0.4 });
const clay = new MeshStandardMaterial({ color: '#c96642', roughness: 0.8 });
const phoneBody = new BoxGeometry(0.08, 0.145, 0.015);
const phoneScreen = new BoxGeometry(0.066, 0.12, 0.003);
const cupBody = new BoxGeometry(0.085, 0.11, 0.085);

/** A phone and a cup in the hands (the rig has joints for them; the model has no such things). */
function addProps(model: Object3D) {
  const phone = model.getObjectByName('phone');
  if (phone) {
    const body = new Mesh(phoneBody, dark);
    const face = new Mesh(phoneScreen, screen);
    face.position.z = 0.009;
    body.add(face);
    phone.add(body);
  }
  const cup = model.getObjectByName('cup');
  if (cup) cup.add(new Mesh(cupBody, clay));
}

export function CustomBody({
  id,
  motion,
  greet = false,
  cheer = false,
}: {
  id: string;
  motion: RefObject<BodyMotion>;
  greet?: boolean;
  cheer?: boolean;
}) {
  const { scene } = useModel(characterUrl(id));
  const model = useMemo(() => {
    const m = cloneSkinned(scene) as Group;
    m.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Bind-pose bounds don't follow the animation.
      mesh.frustumCulled = false;
    });
    addProps(m);
    return m;
  }, [scene]);
  const extras = (scene.userData as { myworld?: { frame: RigInfo['frame'] } }).myworld;
  const rig = useMemo<RigInfo>(
    () => ({ frame: extras?.frame as RigInfo['frame'], triangles: 0, draws: 0 }),
    [extras],
  );
  if (!extras?.frame) throw new Error('This model was not rigged by Offivelle Bots.');
  useBodyAnimator(model, rig, motion, greet, id, cheer);
  return <primitive object={model} dispose={null} />;
}
