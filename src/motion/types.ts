import * as THREE from 'three';

export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
  /** Internal marker: this point was extrapolated, not observed by a detector. */
  predicted?: boolean;
}

export interface PoseFrame {
  landmarks: PoseLandmark[];      // Normalized 2D+Z image coordinates [0..1]
  worldLandmarks: PoseLandmark[]; // Metric 3D coordinates centered at hip midpoint (Y down in MediaPipe)
  timestamp: number;
  /** Optional 478-point refined face mesh, including both iris landmark groups. */
  faceLandmarks?: PoseLandmark[];
  /** Optional hand tracks. Each track contains all 21 MediaPipe hand landmarks. */
  hands?: HandTrack[];
  /** True when one or more landmarks were extrapolated during a brief dropout. */
  predicted?: boolean;
  /** Optional explicit 3D world-space root position (Three.js Y-up meters). */
  rootPosition?: { x: number; y: number; z: number };
  /** Optional explicit world-space yaw rotation in radians around +Y. */
  rootYaw?: number;
}

export interface HandTrack {
  handedness: 'Left' | 'Right' | 'Unknown';
  landmarks: PoseLandmark[];
  worldLandmarks: PoseLandmark[];
  confidence: number;
}

export type InputSourceMode = 'demo' | 'webcam' | 'phone' | 'video';

export type BuiltInModelId = 'cyber' | 'me2' | 'human';

export type DemoMotionId = 'wave' | 'jacks' | 'squat' | 'walk' | 'taichi';

export type HumanoidBoneKey =
  | 'hips'
  | 'spine'
  | 'chest'
  | 'neck'
  | 'head'
  | 'leftEye'
  | 'rightEye'
  | 'leftUpperArm'
  | 'leftLowerArm'
  | 'leftHand'
  | 'rightUpperArm'
  | 'rightLowerArm'
  | 'rightHand'
  | 'leftUpperLeg'
  | 'leftLowerLeg'
  | 'leftFoot'
  | 'rightUpperLeg'
  | 'rightLowerLeg'
  | 'rightFoot';

export type FingerName = 'Thumb' | 'Index' | 'Middle' | 'Ring' | 'Pinky';
export type FingerSegment = 'Proximal' | 'Intermediate' | 'Distal';
export type FingerBoneKey = `${'left' | 'right'}${FingerName}${FingerSegment}`;
export type RigBoneKey = HumanoidBoneKey | FingerBoneKey;

export const FINGER_BONE_KEYS = (['left', 'right'] as const).flatMap((side) =>
  (['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'] as const).flatMap((finger) =>
    (['Proximal', 'Intermediate', 'Distal'] as const).map(
      (segment) => `${side}${finger}${segment}` as FingerBoneKey
    )
  )
);

export interface BoneRestData {
  bone: THREE.Object3D;
  restLocalQuaternion: THREE.Quaternion;
  restWorldQuaternion: THREE.Quaternion;
  restWorldPosition: THREE.Vector3;
  restLocalPosition: THREE.Vector3;
  /** Unit direction vector in world space pointing from this bone to its primary child (in rest pose). */
  restWorldDir: THREE.Vector3 | null;
}

export type BoneMapping = Partial<Record<RigBoneKey, string>>;

export interface RetargetSettings {
  mirror: boolean;
  rootMotion: boolean;
  lowerBody: boolean;
  followCamera: boolean;
  enableFaceTracking: boolean;
  enableHandTracking: boolean;
  lowSpecMode: boolean;
  trackingMaxFps: number;
  smoothing: number;       // 0.0 (snappy) to 0.92 (very smooth)
  confidenceThreshold: number; // 0.0 to 1.0
  motionScale: number;     // multiplier for 3D space translation
  armDepthScale: number;   // multiplier for arm Z-depth (forward/back in 3D space)
  hipOffsetY: number;      // vertical offset adjustment
  showBones: boolean;
  showLandmarks3D: boolean;
  showFloor: boolean;
  meshOpacity: number;
  modelType: 'builtin' | 'custom';
  builtInModel: BuiltInModelId;
}

export interface TrackingStats {
  fps: number;
  confidence: number;
  visibleJoints: number;
  totalJoints: number;
  modelStatus: 'idle' | 'loading' | 'ready' | 'error';
  trackingActive: boolean;
  faceVisible?: boolean;
  handsDetected?: number;
  fingersTracked?: number;
  predicted?: boolean;
  errorMessage?: string;
}

export const HUMANOID_BONE_LABELS: Record<HumanoidBoneKey, string> = {
  hips: 'Hips (Root)',
  spine: 'Spine',
  chest: 'Chest / Upper Spine',
  neck: 'Neck',
  head: 'Head',
  leftEye: 'Left Eye',
  rightEye: 'Right Eye',
  leftUpperArm: 'Left Upper Arm',
  leftLowerArm: 'Left Forearm',
  leftHand: 'Left Hand',
  rightUpperArm: 'Right Upper Arm',
  rightLowerArm: 'Right Forearm',
  rightHand: 'Right Hand',
  leftUpperLeg: 'Left Thigh',
  leftLowerLeg: 'Left Shin',
  leftFoot: 'Left Foot',
  rightUpperLeg: 'Right Thigh',
  rightLowerLeg: 'Right Shin',
  rightFoot: 'Right Foot',
};

export const HUMANOID_BONE_KEYS = Object.keys(HUMANOID_BONE_LABELS) as HumanoidBoneKey[];
export const ALL_RIG_BONE_KEYS: RigBoneKey[] = [
  ...HUMANOID_BONE_KEYS,
  ...FINGER_BONE_KEYS,
];

/** MediaPipe Pose 33 landmark indices */
export const MP = {
  NOSE: 0,
  LEFT_EYE_INNER: 1,
  LEFT_EYE: 2,
  LEFT_EYE_OUTER: 3,
  RIGHT_EYE_INNER: 4,
  RIGHT_EYE: 5,
  RIGHT_EYE_OUTER: 6,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  MOUTH_LEFT: 9,
  MOUTH_RIGHT: 10,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_PINKY: 17,
  RIGHT_PINKY: 18,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
  LEFT_THUMB: 21,
  RIGHT_THUMB: 22,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
  LEFT_HEEL: 29,
  RIGHT_HEEL: 30,
  LEFT_FOOT_INDEX: 31,
  RIGHT_FOOT_INDEX: 32,
} as const;

export const POSE_CONNECTIONS: Array<[number, number]> = [
  // Face
  [MP.LEFT_EAR, MP.LEFT_EYE_OUTER],
  [MP.LEFT_EYE_OUTER, MP.LEFT_EYE],
  [MP.LEFT_EYE, MP.LEFT_EYE_INNER],
  [MP.LEFT_EYE_INNER, MP.NOSE],
  [MP.NOSE, MP.RIGHT_EYE_INNER],
  [MP.RIGHT_EYE_INNER, MP.RIGHT_EYE],
  [MP.RIGHT_EYE, MP.RIGHT_EYE_OUTER],
  [MP.RIGHT_EYE_OUTER, MP.RIGHT_EAR],
  [MP.MOUTH_LEFT, MP.MOUTH_RIGHT],
  // Torso
  [MP.LEFT_SHOULDER, MP.RIGHT_SHOULDER],
  [MP.LEFT_HIP, MP.RIGHT_HIP],
  [MP.LEFT_SHOULDER, MP.LEFT_HIP],
  [MP.RIGHT_SHOULDER, MP.RIGHT_HIP],
  // Left Arm
  [MP.LEFT_SHOULDER, MP.LEFT_ELBOW],
  [MP.LEFT_ELBOW, MP.LEFT_WRIST],
  [MP.LEFT_WRIST, MP.LEFT_INDEX],
  [MP.LEFT_WRIST, MP.LEFT_PINKY],
  [MP.LEFT_WRIST, MP.LEFT_THUMB],
  // Right Arm
  [MP.RIGHT_SHOULDER, MP.RIGHT_ELBOW],
  [MP.RIGHT_ELBOW, MP.RIGHT_WRIST],
  [MP.RIGHT_WRIST, MP.RIGHT_INDEX],
  [MP.RIGHT_WRIST, MP.RIGHT_PINKY],
  [MP.RIGHT_WRIST, MP.RIGHT_THUMB],
  // Left Leg
  [MP.LEFT_HIP, MP.LEFT_KNEE],
  [MP.LEFT_KNEE, MP.LEFT_ANKLE],
  [MP.LEFT_ANKLE, MP.LEFT_HEEL],
  [MP.LEFT_ANKLE, MP.LEFT_FOOT_INDEX],
  [MP.LEFT_HEEL, MP.LEFT_FOOT_INDEX],
  // Right Leg
  [MP.RIGHT_HIP, MP.RIGHT_KNEE],
  [MP.RIGHT_KNEE, MP.RIGHT_ANKLE],
  [MP.RIGHT_ANKLE, MP.RIGHT_HEEL],
  [MP.RIGHT_ANKLE, MP.RIGHT_FOOT_INDEX],
  [MP.RIGHT_HEEL, MP.RIGHT_FOOT_INDEX],
];

/** MediaPipe hand landmark topology (wrist, then five four-point finger chains). */
export const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
];

export const HAND = {
  WRIST: 0,
  THUMB_CMC: 1, THUMB_MCP: 2, THUMB_IP: 3, THUMB_TIP: 4,
  INDEX_MCP: 5, INDEX_PIP: 6, INDEX_DIP: 7, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_DIP: 11, MIDDLE_TIP: 12,
  RING_MCP: 13, RING_PIP: 14, RING_DIP: 15, RING_TIP: 16,
  PINKY_MCP: 17, PINKY_PIP: 18, PINKY_DIP: 19, PINKY_TIP: 20,
} as const;
