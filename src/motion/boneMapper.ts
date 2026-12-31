import * as THREE from 'three';
import {
  BoneMapping,
  BoneRestData,
  FingerBoneKey,
  HumanoidBoneKey,
  ALL_RIG_BONE_KEYS,
  RigBoneKey,
  HUMANOID_BONE_KEYS,
} from './types';

/**
 * Regex patterns ordered from most specific (Mixamo/VRM) to generic.
 */
const BONE_PATTERNS: Record<HumanoidBoneKey, RegExp[]> = {
  hips: [
    /^(mixamorig[:_]?)?hips$/i,
    /^pelvis$/i,
    /^root_?hip/i,
    /^bip\d*\s*pelvis$/i,
    /^hip$/i,
    /^def[-_.]?hips?$/i,
    /^j_bip_c_hips$/i,
  ],
  spine: [
    /^(mixamorig[:_]?)?spine$/i,
    /^(mixamorig[:_]?)?spine1?$/i,
    /^def[-_.]?spine(\.001)?$/i,
    /^j_bip_c_spine$/i,
    /^abdomen$/i,
    /^waist$/i,
  ],
  chest: [
    /^(mixamorig[:_]?)?spine2$/i,
    /^(mixamorig[:_]?)?spine1$/i,
    /^upper[-_.\s]?chest$/i,
    /^chest$/i,
    /^torso$/i,
    /^def[-_.]?spine\.00[23]$/i,
    /^j_bip_c_upperchest$/i,
    /^j_bip_c_chest$/i,
  ],
  neck: [
    /^(mixamorig[:_]?)?neck$/i,
    /^def[-_.]?neck$/i,
    /^j_bip_c_neck$/i,
  ],
  head: [
    /^(mixamorig[:_]?)?head$/i,
    /^def[-_.]?head$/i,
    /^j_bip_c_head$/i,
  ],
  leftEye: [
    /^(mixamorig[:_]?|j_bip_l_)?left[-_.\s]?eye(?:ball)?$/i,
    /^eye[-_.\s]?l$/i,
    /^l[-_.\s]?eye$/i,
    /^j_bip_l_eye$/i,
  ],
  rightEye: [
    /^(mixamorig[:_]?|j_bip_r_)?right[-_.\s]?eye(?:ball)?$/i,
    /^eye[-_.\s]?r$/i,
    /^r[-_.\s]?eye$/i,
    /^j_bip_r_eye$/i,
  ],
  leftUpperArm: [
    /^(mixamorig[:_]?)?leftarm$/i,
    /^left[-_.\s]?upper[-_.\s]?arm$/i,
    /^upper[-_.\s]?arm[-_.\s]?[lL]$/,
    /^l[-_.\s]?upper[-_.\s]?arm$/i,
    /^j_bip_l_upperarm$/i,
    /^def[-_.]?upper_arm\.l$/i,
    /^bip\d*\s*l\s*upperarm$/i,
    /^arm[-_.\s]?l$/i,
  ],
  leftLowerArm: [
    /^(mixamorig[:_]?)?leftforearm$/i,
    /^left[-_.\s]?lower[-_.\s]?arm$/i,
    /^left[-_.\s]?fore[-_.\s]?arm$/i,
    /^fore[-_.\s]?arm[-_.\s]?[lL]$/,
    /^lower[-_.\s]?arm[-_.\s]?[lL]$/,
    /^l[-_.\s]?forearm$/i,
    /^j_bip_l_lowerarm$/i,
    /^def[-_.]?forearm\.l$/i,
    /^bip\d*\s*l\s*forearm$/i,
  ],
  leftHand: [
    /^(mixamorig[:_]?)?lefthand$/i,
    /^left[-_.\s]?hand$/i,
    /^hand[-_.\s]?[lL]$/,
    /^l[-_.\s]?hand$/i,
    /^j_bip_l_hand$/i,
    /^def[-_.]?hand\.l$/i,
    /^bip\d*\s*l\s*hand$/i,
  ],
  rightUpperArm: [
    /^(mixamorig[:_]?)?rightarm$/i,
    /^right[-_.\s]?upper[-_.\s]?arm$/i,
    /^upper[-_.\s]?arm[-_.\s]?[rR]$/,
    /^r[-_.\s]?upper[-_.\s]?arm$/i,
    /^j_bip_r_upperarm$/i,
    /^def[-_.]?upper_arm\.r$/i,
    /^bip\d*\s*r\s*upperarm$/i,
    /^arm[-_.\s]?r$/i,
  ],
  rightLowerArm: [
    /^(mixamorig[:_]?)?rightforearm$/i,
    /^right[-_.\s]?lower[-_.\s]?arm$/i,
    /^right[-_.\s]?fore[-_.\s]?arm$/i,
    /^fore[-_.\s]?arm[-_.\s]?[rR]$/,
    /^lower[-_.\s]?arm[-_.\s]?[rR]$/,
    /^r[-_.\s]?forearm$/i,
    /^j_bip_r_lowerarm$/i,
    /^def[-_.]?forearm\.r$/i,
    /^bip\d*\s*r\s*forearm$/i,
  ],
  rightHand: [
    /^(mixamorig[:_]?)?righthand$/i,
    /^right[-_.\s]?hand$/i,
    /^hand[-_.\s]?[rR]$/,
    /^r[-_.\s]?hand$/i,
    /^j_bip_r_hand$/i,
    /^def[-_.]?hand\.r$/i,
    /^bip\d*\s*r\s*hand$/i,
  ],
  leftUpperLeg: [
    /^(mixamorig[:_]?)?leftupleg$/i,
    /^left[-_.\s]?upper[-_.\s]?leg$/i,
    /^left[-_.\s]?thigh$/i,
    /^thigh[-_.\s]?[lL]$/,
    /^l[-_.\s]?thigh$/i,
    /^j_bip_l_upperleg$/i,
    /^def[-_.]?thigh\.l$/i,
    /^bip\d*\s*l\s*thigh$/i,
    /^upleg[-_.\s]?l$/i,
  ],
  leftLowerLeg: [
    /^(mixamorig[:_]?)?leftleg$/i,
    /^left[-_.\s]?lower[-_.\s]?leg$/i,
    /^left[-_.\s]?calf$/i,
    /^left[-_.\s]?shin$/i,
    /^shin[-_.\s]?[lL]$/,
    /^calf[-_.\s]?[lL]$/,
    /^l[-_.\s]?calf$/i,
    /^j_bip_l_lowerleg$/i,
    /^def[-_.]?shin\.l$/i,
    /^bip\d*\s*l\s*calf$/i,
  ],
  leftFoot: [
    /^(mixamorig[:_]?)?leftfoot$/i,
    /^left[-_.\s]?foot$/i,
    /^foot[-_.\s]?[lL]$/,
    /^l[-_.\s]?foot$/i,
    /^j_bip_l_foot$/i,
    /^def[-_.]?foot\.l$/i,
    /^bip\d*\s*l\s*foot$/i,
  ],
  rightUpperLeg: [
    /^(mixamorig[:_]?)?rightupleg$/i,
    /^right[-_.\s]?upper[-_.\s]?leg$/i,
    /^right[-_.\s]?thigh$/i,
    /^thigh[-_.\s]?[rR]$/,
    /^r[-_.\s]?thigh$/i,
    /^j_bip_r_upperleg$/i,
    /^def[-_.]?thigh\.r$/i,
    /^bip\d*\s*r\s*thigh$/i,
    /^upleg[-_.\s]?r$/i,
  ],
  rightLowerLeg: [
    /^(mixamorig[:_]?)?rightleg$/i,
    /^right[-_.\s]?lower[-_.\s]?leg$/i,
    /^right[-_.\s]?calf$/i,
    /^right[-_.\s]?shin$/i,
    /^shin[-_.\s]?[rR]$/,
    /^calf[-_.\s]?[rR]$/,
    /^r[-_.\s]?calf$/i,
    /^j_bip_r_lowerleg$/i,
    /^def[-_.]?shin\.r$/i,
    /^bip\d*\s*r\s*calf$/i,
  ],
  rightFoot: [
    /^(mixamorig[:_]?)?rightfoot$/i,
    /^right[-_.\s]?foot$/i,
    /^foot[-_.\s]?[rR]$/,
    /^r[-_.\s]?foot$/i,
    /^j_bip_r_foot$/i,
    /^def[-_.]?foot\.r$/i,
    /^bip\d*\s*r\s*foot$/i,
  ],
};

function fingerPatterns(key: FingerBoneKey): RegExp[] {
  const side = key.startsWith('left') ? 'left' : 'right';
  const sideShort = side[0];
  const rest = key.slice(side.length);
  const finger = rest.replace(/Proximal|Intermediate|Distal$/, '').toLowerCase();
  const segment = rest.endsWith('Proximal') ? '1' : rest.endsWith('Intermediate') ? '2' : '3';
  const segmentWord = segment === '1' ? 'proximal|metacarpal' : segment === '2' ? 'intermediate|proximal' : 'distal|tip';
  return [
    new RegExp(`^(mixamorig[:_]?)?${side}hand${finger}${segment}$`, 'i'),
    new RegExp(`^${finger}[._-]?0?${segment}[._-]?${sideShort}$`, 'i'),
    new RegExp(`^${side}${finger}(?:${segmentWord})$`, 'i'),
  ];
}

/**
 * Primary child mapping so we can accurately determine each bone's rest direction vector.
 */
export const BONE_CHILD_HINT: Partial<Record<RigBoneKey, RigBoneKey>> = {
  hips: 'spine',
  spine: 'chest',
  chest: 'neck',
  neck: 'head',
  leftUpperArm: 'leftLowerArm',
  leftLowerArm: 'leftHand',
  rightUpperArm: 'rightLowerArm',
  rightLowerArm: 'rightHand',
  leftUpperLeg: 'leftLowerLeg',
  leftLowerLeg: 'leftFoot',
  rightUpperLeg: 'rightLowerLeg',
  rightLowerLeg: 'rightFoot',
};

/**
 * Collects all bone-like Object3Ds (prefers THREE.Bone, falls back to named groups).
 */
export function collectSkeletonObjects(root: THREE.Object3D): Map<string, THREE.Object3D> {
  const bones = new Map<string, THREE.Object3D>();
  const named = new Map<string, THREE.Object3D>();

  root.traverse((obj) => {
    if (!obj.name) return;
    if ((obj as THREE.Bone).isBone) {
      if (!bones.has(obj.name)) bones.set(obj.name, obj);
    } else if (!named.has(obj.name)) {
      named.set(obj.name, obj);
    }
  });

  // If the model has THREE.Bone nodes, prefer those; otherwise fall back to named nodes.
  if (bones.size > 0) return bones;
  return named;
}

/**
 * Exact mapping for the built-in me2.glb Blender rig (Three.js GLTFLoader strips dots:
 * `Bone.001` becomes `Bone001`). Character faces +Z (Left = +X, Right = -X).
 */
export const ME2_BONE_MAPPING: BoneMapping = {
  hips: 'Bone',
  spine: 'Bone001',
  chest: 'Bone002',
  neck: 'Bone004',
  head: 'Bone005',
  leftUpperArm: 'Bone007',
  leftLowerArm: 'Bone008',
  leftHand: 'Bone008_end',
  rightUpperArm: 'Bone010',
  rightLowerArm: 'Bone011',
  rightHand: 'Bone011_end',
  leftUpperLeg: 'Bone013',
  leftLowerLeg: 'Bone014',
  leftFoot: 'Bone014_end',
  rightUpperLeg: 'Bone016',
  rightLowerLeg: 'Bone017',
  rightFoot: 'Bone017_end',
};

/**
 * Attempts to automatically map humanoid bone keys to the model's actual bone names.
 */
export function autoMapBones(availableBoneNames: string[]): BoneMapping {
  const mapping: BoneMapping = {};
  const used = new Set<string>();

  for (const key of ALL_RIG_BONE_KEYS) {
    const patterns = (BONE_PATTERNS as Partial<Record<RigBoneKey, RegExp[]>>)[key] ?? fingerPatterns(key as FingerBoneKey);
    for (const pattern of patterns) {
      const match = availableBoneNames.find((name) => {
        if (used.has(name)) return false;
        const clean = name.includes(':') ? name.split(':').pop()! : name;
        return pattern.test(name) || pattern.test(clean);
      });
      if (match) {
        mapping[key] = match;
        used.add(match);
        break;
      }
    }
  }

  // Fallback for chest if only spine/spine1 exist
  if (!mapping.chest && mapping.spine) {
    const extraSpine = availableBoneNames.find(
      (n) => !used.has(n) && /spine/i.test(n)
    );
    if (extraSpine) mapping.chest = extraSpine;
  }

  // Detect default Blender Bone..Bone017 (or dotted Bone.001..Bone.017) rig signature (me2.glb)
  if (Object.keys(mapping).length === 0) {
    const nameSet = new Set(availableBoneNames);
    const resolved: BoneMapping = {};
    let allPresent = true;
    for (const [k, bn] of Object.entries(ME2_BONE_MAPPING)) {
      if (!bn) continue;
      const dotted = bn.replace(/^Bone(\d+)/, 'Bone.$1');
      if (nameSet.has(bn)) {
        resolved[k as RigBoneKey] = bn;
      } else if (nameSet.has(dotted)) {
        resolved[k as RigBoneKey] = dotted;
      } else {
        allPresent = false;
        break;
      }
    }
    if (allPresent) return resolved;
  }

  return mapping;
}

/**
 * Captures world and local rest-pose transforms for every mapped bone.
 */
export function captureRestPose(
  root: THREE.Object3D,
  boneMap: Map<string, THREE.Object3D>,
  mapping: BoneMapping
): Partial<Record<RigBoneKey, BoneRestData>> {
  root.updateMatrixWorld(true);
  const restData: Partial<Record<RigBoneKey, BoneRestData>> = {};

  for (const key of ALL_RIG_BONE_KEYS) {
    const boneName = mapping[key];
    if (!boneName) continue;
    const bone = boneMap.get(boneName);
    if (!bone) continue;

    const restWorldPosition = new THREE.Vector3();
    const restWorldQuaternion = new THREE.Quaternion();
    bone.getWorldPosition(restWorldPosition);
    bone.getWorldQuaternion(restWorldQuaternion);

    restData[key] = {
      bone,
      restLocalQuaternion: bone.quaternion.clone(),
      restWorldQuaternion,
      restWorldPosition,
      restLocalPosition: bone.position.clone(),
      restWorldDir: null,
    };
  }

  // Compute rest world direction vectors pointing toward primary child
  for (const key of ALL_RIG_BONE_KEYS) {
    const data = restData[key];
    if (!data) continue;

    const childHint = BONE_CHILD_HINT[key];
    const childData = childHint ? restData[childHint] : undefined;

    if (childData) {
      const dir = childData.restWorldPosition.clone().sub(data.restWorldPosition);
      if (dir.lengthSq() > 1e-6) {
        data.restWorldDir = dir.normalize();
      }
    } else if (data.bone.children.length > 0) {
      const childPos = new THREE.Vector3();
      data.bone.children[0].getWorldPosition(childPos);
      const dir = childPos.sub(data.restWorldPosition);
      if (dir.lengthSq() > 1e-6) {
        data.restWorldDir = dir.normalize();
      }
    }
  }

  // Default fallback directions for extremities if child node wasn't found
  const defaultDirs: Partial<Record<HumanoidBoneKey, THREE.Vector3>> = {
    leftHand: new THREE.Vector3(1, 0, 0),
    rightHand: new THREE.Vector3(-1, 0, 0),
    leftFoot: new THREE.Vector3(0, -0.2, 1).normalize(),
    rightFoot: new THREE.Vector3(0, -0.2, 1).normalize(),
    head: new THREE.Vector3(0, 1, 0),
    leftEye: new THREE.Vector3(0, 0, 1),
    rightEye: new THREE.Vector3(0, 0, 1),
  };

  for (const [k, dir] of Object.entries(defaultDirs)) {
    const key = k as HumanoidBoneKey;
    if (restData[key] && !restData[key]!.restWorldDir) {
      restData[key]!.restWorldDir = dir!.clone();
    }
  }

  return restData;
}

const MAPPING_STORAGE_PREFIX = 'kinema:bone-map:';

function mappingKeyForModel(modelName: string, boneNames: string[]): string {
  const sig = `${modelName}:${boneNames.length}:${boneNames.slice(0, 6).join(',')}`;
  return `${MAPPING_STORAGE_PREFIX}${sig}`;
}

export function loadSavedBoneMapping(
  modelName: string,
  boneNames: string[]
): BoneMapping | null {
  try {
    const raw = localStorage.getItem(mappingKeyForModel(modelName, boneNames));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BoneMapping;
    const validNames = new Set(boneNames);
    const cleaned: BoneMapping = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && validNames.has(v)) {
        cleaned[k as RigBoneKey] = v;
      }
    }
    return Object.keys(cleaned).length > 0 ? cleaned : null;
  } catch {
    return null;
  }
}

export function saveBoneMapping(
  modelName: string,
  boneNames: string[],
  mapping: BoneMapping
): void {
  try {
    localStorage.setItem(
      mappingKeyForModel(modelName, boneNames),
      JSON.stringify(mapping)
    );
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
