import * as THREE from 'three';
import { BuiltInModelId } from '../motion/types';

export interface BuiltInRigResult {
  root: THREE.Group;
  boneNames: string[];
  meshes: THREE.Mesh[];
}

/**
 * Builds a clean, articulated, studio-grade humanoid 3D rig facing +Z.
 * Uses standard humanoid bone names (`Hips`, `Spine`, `Chest`, `Neck`, `Head`,
 * `LeftUpperArm`, etc.) so it goes through the exact same auto-mapping & retargeting
 * pipeline as any custom uploaded GLB/GLTF model.
 */
export function createBuiltInModel(style: BuiltInModelId): BuiltInRigResult {
  const root = new THREE.Group();
  root.name = style === 'cyber' ? 'CyberMannequin' : 'ArticulatedHuman';

  const meshes: THREE.Mesh[] = [];
  const boneNames: string[] = [];

  const isCyber = style === 'cyber';

  const primaryMat = new THREE.MeshStandardMaterial({
    color: isCyber ? 0x16202e : 0xc8d2de,
    roughness: isCyber ? 0.25 : 0.48,
    metalness: isCyber ? 0.82 : 0.12,
    transparent: false,
    opacity: 1,
  });

  const secondaryMat = new THREE.MeshStandardMaterial({
    color: isCyber ? 0x0b121c : 0x334155,
    roughness: isCyber ? 0.35 : 0.55,
    metalness: isCyber ? 0.7 : 0.25,
    transparent: false,
    opacity: 1,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: isCyber ? 0x22d3ee : 0x0ea5e9,
    emissive: isCyber ? 0x0891b2 : 0x0369a1,
    emissiveIntensity: isCyber ? 1.2 : 0.35,
    roughness: 0.2,
    metalness: 0.5,
    transparent: false,
    opacity: 1,
  });
  const eyeWhiteMat = new THREE.MeshStandardMaterial({
    color: isCyber ? 0x94a3b8 : 0xf1f5f9,
    roughness: 0.3,
    metalness: isCyber ? 0.18 : 0.02,
  });

  // Reuse unit sphere geometry scaled per joint/eye to cut GPU memory & uploads
  const unitSphereGeo = new THREE.SphereGeometry(1, 14, 10);
  const unitCapsuleGeo = new THREE.CapsuleGeometry(1, 1, 4, 8);

  const addMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    shadows = true
  ) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = shadows;
    m.receiveShadow = shadows;
    parent.add(m);
    meshes.push(m);
    return m;
  };

  const makeBone = (
    name: string,
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number
  ) => {
    const b = new THREE.Group();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    boneNames.push(name);
    return b;
  };

  const addJointSphere = (parent: THREE.Object3D, radius: number, useAccent = false) => {
    const m = addMesh(
      parent,
      unitSphereGeo,
      useAccent ? accentMat : secondaryMat,
      0,
      0,
      0,
      true
    );
    m.scale.setScalar(radius);
  };

  // --- HIPS (Root at y = 0.96m) ---
  const hips = makeBone('Hips', root, 0, 0.96, 0);
  // Sculpted pelvis block
  const pelvisGeo = new THREE.CylinderGeometry(0.145, 0.13, 0.16, 16);
  pelvisGeo.scale(1.15, 1, 0.72);
  addMesh(hips, pelvisGeo, secondaryMat, 0, 0.01, 0);
  addJointSphere(hips, 0.052, true);

  // --- SPINE ---
  const spine = makeBone('Spine', hips, 0, 0.11, 0);
  const waistGeo = new THREE.CylinderGeometry(0.135, 0.125, 0.18, 16);
  waistGeo.scale(1.1, 1, 0.72);
  addMesh(spine, waistGeo, primaryMat, 0, 0.09, 0);

  // --- CHEST ---
  const chest = makeBone('Chest', spine, 0, 0.18, 0);
  const chestGeo = new THREE.CylinderGeometry(0.195, 0.14, 0.28, 18);
  chestGeo.scale(1.15, 1, 0.68);
  addMesh(chest, chestGeo, primaryMat, 0, 0.13, 0);
  // Chest sternum accent / emblem
  const coreGeo = new THREE.BoxGeometry(0.12, 0.055, 0.04);
  addMesh(chest, coreGeo, accentMat, 0, 0.16, 0.125);
  // Shoulder collar bar
  const collarGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.36, 12);
  collarGeo.rotateZ(Math.PI / 2);
  addMesh(chest, collarGeo, secondaryMat, 0, 0.24, 0);

  // --- NECK & HEAD ---
  const neck = makeBone('Neck', chest, 0, 0.28, 0);
  addMesh(neck, new THREE.CylinderGeometry(0.05, 0.06, 0.09, 12), secondaryMat, 0, 0.045, 0);

  const head = makeBone('Head', neck, 0, 0.09, 0);
  const headGeo = new THREE.SphereGeometry(0.108, 22, 18);
  headGeo.scale(0.92, 1.12, 0.98);
  addMesh(head, headGeo, primaryMat, 0, 0.11, 0);
  // Visor so forward facing direction (+Z) is unmistakably clear
  const visorGeo = new THREE.BoxGeometry(0.145, 0.048, 0.055);
  addMesh(head, visorGeo, accentMat, 0, 0.125, 0.082);
  // Jaw / chin subtle ridge
  if (isCyber) {
    const finGeo = new THREE.BoxGeometry(0.022, 0.12, 0.16);
    addMesh(head, finGeo, secondaryMat, 0, 0.22, -0.01);
  }
  const buildEye = (side: 'Left' | 'Right', sign: 1 | -1) => {
    const eye = makeBone(`${side}Eye`, head, sign * 0.04, 0.16, 0.108);
    const white = addMesh(eye, unitSphereGeo, eyeWhiteMat, 0, 0, 0, false);
    white.scale.setScalar(0.021);
    const iris = addMesh(eye, unitSphereGeo, accentMat, 0, 0, 0.017, false);
    iris.scale.setScalar(0.0105);
    const pupil = addMesh(eye, unitSphereGeo, secondaryMat, 0, 0, 0.025, false);
    pupil.scale.setScalar(0.0045);
  };
  buildEye('Left', 1);
  buildEye('Right', -1);

  // --- ARMS (facing +Z: Left = +X, Right = -X) ---
  const buildArm = (side: 'Left' | 'Right', sign: 1 | -1) => {
    const upperArm = makeBone(`${side}UpperArm`, chest, sign * 0.22, 0.23, 0);
    addJointSphere(upperArm, 0.058, isCyber);
    const uGeo = new THREE.CapsuleGeometry(0.044, 0.2, 6, 10);
    addMesh(upperArm, uGeo, primaryMat, 0, -0.14, 0);

    const lowerArm = makeBone(`${side}LowerArm`, upperArm, 0, -0.28, 0);
    addJointSphere(lowerArm, 0.044, true);
    const lGeo = new THREE.CapsuleGeometry(0.036, 0.18, 6, 10);
    addMesh(lowerArm, lGeo, primaryMat, 0, -0.13, 0);
    if (isCyber) {
      const cuffGeo = new THREE.TorusGeometry(0.04, 0.008, 6, 14);
      cuffGeo.rotateX(Math.PI / 2);
      addMesh(lowerArm, cuffGeo, accentMat, 0, -0.23, 0, false);
    }

    const hand = makeBone(`${side}Hand`, lowerArm, 0, -0.26, 0);
    const handGeo = new THREE.BoxGeometry(0.105, 0.13, 0.115);
    addMesh(hand, handGeo, secondaryMat, 0, -0.065, 0.02);

    // Small articulated finger chains (shared capsule geometry, no shadow casting for speed)
    const makeFinger = (
      finger: 'Thumb' | 'Index' | 'Middle' | 'Ring' | 'Pinky',
      x: number,
      z: number,
      lengths: [number, number, number],
      bendX = 0
    ) => {
      const [proximalLength, intermediateLength, distalLength] = lengths;
      const proximal = makeBone(`${side}${finger}Proximal`, hand, x, -0.08, z);
      const pm = addMesh(proximal, unitCapsuleGeo, primaryMat, 0, -proximalLength / 2, 0, false);
      pm.scale.set(0.012, proximalLength * 0.5, 0.012);
      const intermediate = makeBone(`${side}${finger}Intermediate`, proximal, bendX, -proximalLength, 0.008);
      const im = addMesh(intermediate, unitCapsuleGeo, primaryMat, 0, -intermediateLength / 2, 0, false);
      im.scale.set(0.010, intermediateLength * 0.5, 0.010);
      const distal = makeBone(`${side}${finger}Distal`, intermediate, bendX * 0.45, -intermediateLength, 0.004);
      const dm = addMesh(distal, unitCapsuleGeo, secondaryMat, 0, -distalLength / 2, 0, false);
      dm.scale.set(0.009, distalLength * 0.5, 0.009);
    };
    makeFinger('Thumb', sign * 0.062, 0.045, [0.042, 0.034, 0.026], sign * -0.024);
    makeFinger('Index', sign * 0.033, 0.070, [0.060, 0.047, 0.034], sign * -0.004);
    makeFinger('Middle', sign * 0.011, 0.078, [0.068, 0.052, 0.038]);
    makeFinger('Ring', sign * -0.012, 0.070, [0.062, 0.048, 0.035], sign * 0.003);
    makeFinger('Pinky', sign * -0.034, 0.055, [0.052, 0.041, 0.030], sign * 0.007);
  };

  buildArm('Left', 1);
  buildArm('Right', -1);

  // --- LEGS ---
  const buildLeg = (side: 'Left' | 'Right', sign: 1 | -1) => {
    const upperLeg = makeBone(`${side}UpperLeg`, hips, sign * 0.115, -0.04, 0);
    addJointSphere(upperLeg, 0.066, isCyber);
    const tGeo = new THREE.CapsuleGeometry(0.065, 0.29, 8, 14);
    addMesh(upperLeg, tGeo, primaryMat, 0, -0.21, 0);

    const lowerLeg = makeBone(`${side}LowerLeg`, upperLeg, 0, -0.43, 0);
    addJointSphere(lowerLeg, 0.052, true);
    const sGeo = new THREE.CapsuleGeometry(0.048, 0.3, 8, 14);
    addMesh(lowerLeg, sGeo, primaryMat, 0, -0.21, 0);
    if (isCyber) {
      const ringGeo = new THREE.TorusGeometry(0.052, 0.009, 8, 16);
      ringGeo.rotateX(Math.PI / 2);
      addMesh(lowerLeg, ringGeo, accentMat, 0, -0.35, 0);
    }

    const foot = makeBone(`${side}Foot`, lowerLeg, 0, -0.43, 0);
    addJointSphere(foot, 0.036, false);
    const footGeo = new THREE.BoxGeometry(0.095, 0.056, 0.22);
    addMesh(foot, footGeo, secondaryMat, 0, -0.032, 0.062);
    const toeGeo = new THREE.BoxGeometry(0.09, 0.022, 0.06);
    addMesh(foot, toeGeo, accentMat, 0, -0.045, 0.145);
  };

  buildLeg('Left', 1);
  buildLeg('Right', -1);

  return { root, boneNames, meshes };
}
