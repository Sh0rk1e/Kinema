import { DemoMotionId, MP, PoseFrame, PoseLandmark } from './types';

export interface DemoMotionPreset {
  id: DemoMotionId;
  label: string;
  description: string;
}

export const DEMO_MOTION_PRESETS: DemoMotionPreset[] = [
  { id: 'wave', label: 'Friendly Wave', description: 'Asymmetric right-arm wave with weight shift & head tilt' },
  { id: 'jacks', label: 'Jumping Jacks', description: 'Full-body rhythmic jump with overhead arm arcs' },
  { id: 'squat', label: 'Squat & Reach', description: 'Deep knee bend, torso lean & forward counterbalance' },
  { id: 'walk', label: 'Walk Cycle', description: 'Natural stride with arm swing, hip sway & knee lift' },
  { id: 'taichi', label: 'Tai Chi Flow', description: 'Slow fluid martial arts arcs & torso rotation' },
];

function lm(x: number, y: number, z: number, visibility = 0.99): PoseLandmark {
  return { x, y, z, visibility };
}

function emptyLandmarks(): PoseLandmark[] {
  return Array.from({ length: 33 }, () => lm(0, 0, 0, 0.99));
}

function rotZ(x: number, y: number, a: number): [number, number] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
}

function rotX(y: number, z: number, a: number): [number, number] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [y * c - z * s, y * s + z * c];
}

function rotY(x: number, z: number, a: number): [number, number] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c + z * s, -x * s + z * c];
}

/**
 * Generates a realistic 33-point MediaPipe-format PoseFrame for demo playback.
 * Note: MediaPipe worldLandmarks use Y-DOWN, X-LEFT (from subject's perspective:
 * left shoulder has +X, right shoulder has -X), Z-TOWARD camera (-Z is forward).
 * Our retargeter flips Y and handles mirroring consistently for both live MediaPipe and demos.
 */
export function generateDemoPoseFrame(motion: DemoMotionId, timeSec: number): PoseFrame {
  const w = emptyLandmarks();

  // Proportions in meters (Y-down coordinate system matching MediaPipe worldLandmarks)
  const hipHalfW = 0.11;
  const shoulderHalfW = 0.2;
  const torsoH = 0.48;
  const neckH = 0.12;
  const upperArmL = 0.28;
  const foreArmL = 0.26;
  const handL = 0.09;
  const thighL = 0.42;
  const shinL = 0.41;

  // Dynamic angles / offsets per preset
  let hipOffsetX = 0;
  let hipOffsetY = 0;
  let hipOffsetZ = 0;
  let torsoYaw = 0;
  let torsoPitch = 0;
  let torsoRoll = 0;
  let headYaw = 0;
  let headPitch = 0;

  // Arm angles: abduc (out from side), raise (forward pitch), elbowBend
  let lArmOut = 0.22;
  let lArmFwd = 0.08;
  let lElbow = 0.25;
  let rArmOut = 0.22;
  let rArmFwd = 0.08;
  let rElbow = 0.25;

  // Leg angles: out (abduction), fwd (hip flexion), knee (knee bend)
  let lLegOut = 0.04;
  let lLegFwd = 0;
  let lKnee = 0.05;
  let rLegOut = 0.04;
  let rLegFwd = 0;
  let rKnee = 0.05;

  // Dynamic world-space 3D travel (Three.js Y-up meters)
  let rootPosX = 0;
  let rootPosY = 0;
  let rootPosZ = 0;
  let rootYaw = 0;

  const t = timeSec;

  switch (motion) {
    case 'wave': {
      hipOffsetX = Math.sin(t * 1.4) * 0.035;
      hipOffsetY = Math.abs(Math.sin(t * 1.4)) * 0.015;
      rootPosX = Math.sin(t * 0.7) * 0.35;
      rootPosZ = Math.sin(t * 0.35) * 0.14;
      torsoRoll = Math.sin(t * 1.4) * 0.06;
      torsoYaw = Math.sin(t * 0.9) * 0.12;
      headYaw = Math.sin(t * 1.1) * 0.16;
      headPitch = Math.sin(t * 2.2) * 0.05 - 0.04;

      // Subject's right arm raised and waving
      rArmOut = 1.95 + Math.sin(t * 6.0) * 0.18;
      rArmFwd = 0.25;
      rElbow = 0.95 + Math.sin(t * 6.0 - 0.5) * 0.55;

      // Subject's left arm relaxed with subtle sway
      lArmOut = 0.26 + Math.sin(t * 1.4) * 0.06;
      lArmFwd = 0.12 + Math.cos(t * 1.4) * 0.05;
      lElbow = 0.35;

      lKnee = 0.06 + Math.max(0, Math.sin(t * 1.4)) * 0.08;
      rKnee = 0.06 + Math.max(0, -Math.sin(t * 1.4)) * 0.08;
      break;
    }
    case 'jacks': {
      const p = (Math.sin(t * 4.5) + 1) * 0.5; // 0..1
      hipOffsetY = 0;
      rootPosY = Math.pow(p, 1.35) * 0.24;
      rootPosX = Math.sin(t * 0.8) * 0.18;
      torsoPitch = p * 0.04;
      lArmOut = 0.15 + p * 2.6;
      rArmOut = 0.15 + p * 2.6;
      lArmFwd = 0.1;
      rArmFwd = 0.1;
      lElbow = 0.18 + (1 - p) * 0.15;
      rElbow = 0.18 + (1 - p) * 0.15;

      lLegOut = 0.03 + p * 0.38;
      rLegOut = 0.03 + p * 0.38;
      lKnee = (1 - p) * 0.12 + 0.04;
      rKnee = (1 - p) * 0.12 + 0.04;
      headPitch = -p * 0.06;
      break;
    }
    case 'squat': {
      const s = (Math.sin(t * 2.1) + 1) * 0.5; // 0 standing, 1 deep squat
      hipOffsetY = 0;
      rootPosY = -s * 0.26;
      rootPosZ = -s * 0.08;
      torsoPitch = s * 0.42;
      headPitch = -s * 0.25;

      // Arms reach forward for counterbalance
      lArmOut = 0.16 + s * 0.1;
      rArmOut = 0.16 + s * 0.1;
      lArmFwd = 0.15 + s * 1.42;
      rArmFwd = 0.15 + s * 1.42;
      lElbow = 0.22;
      rElbow = 0.22;

      // Legs bend
      lLegOut = 0.14;
      rLegOut = 0.14;
      lLegFwd = s * 0.95;
      rLegFwd = s * 0.95;
      lKnee = s * 1.55;
      rKnee = s * 1.55;
      break;
    }
    case 'walk': {
      const wPhase = t * 4.4;
      const stride = Math.sin(wPhase);
      const pathT = t * 0.65;
      // Walk along a smooth figure-oval loop across the 3D studio floor
      rootPosX = Math.sin(pathT) * 1.35;
      rootPosZ = Math.sin(pathT * 2) * 0.58;
      rootPosY = Math.abs(Math.cos(wPhase)) * 0.045;
      // Heading tangent vector (dx/dt, dz/dt) so character naturally turns where it walks
      const velX = Math.cos(pathT) * 1.35;
      const velZ = Math.cos(pathT * 2) * 2 * 0.58;
      rootYaw = Math.atan2(velX, velZ);

      hipOffsetX = Math.sin(wPhase) * 0.025;
      torsoYaw = -stride * 0.18;
      torsoRoll = Math.sin(wPhase) * 0.04;
      torsoPitch = 0.07;
      headYaw = stride * 0.1;

      lLegFwd = stride * 0.58;
      rLegFwd = -stride * 0.58;
      lKnee = Math.max(0, -Math.cos(wPhase + 0.3)) * 0.85 + 0.08;
      rKnee = Math.max(0, Math.cos(wPhase + 0.3)) * 0.85 + 0.08;

      // Opposite arm swing
      lArmFwd = -stride * 0.62;
      rArmFwd = stride * 0.62;
      lArmOut = 0.16;
      rArmOut = 0.16;
      lElbow = 0.35 + Math.max(0, -stride) * 0.45;
      rElbow = 0.35 + Math.max(0, stride) * 0.45;
      break;
    }
    case 'taichi': {
      const flow = t * 0.95;
      hipOffsetX = Math.sin(flow) * 0.1;
      rootPosX = Math.sin(flow * 0.6) * 0.72;
      rootPosZ = Math.sin(flow * 0.3) * 0.38;
      rootPosY = -0.08 + Math.cos(flow * 2) * 0.04;
      rootYaw = Math.sin(flow * 0.6) * 0.25;
      torsoYaw = Math.sin(flow) * 0.48;
      torsoRoll = Math.sin(flow) * 0.07;
      torsoPitch = 0.08;
      headYaw = -Math.sin(flow) * 0.25;

      lArmOut = 0.85 + Math.sin(flow + 0.8) * 0.55;
      lArmFwd = 0.95 + Math.cos(flow) * 0.5;
      lElbow = 0.75 + Math.sin(flow * 1.5) * 0.3;

      rArmOut = 0.85 - Math.sin(flow + 0.8) * 0.55;
      rArmFwd = 0.95 - Math.cos(flow) * 0.5;
      rElbow = 0.75 - Math.sin(flow * 1.5) * 0.3;

      lLegOut = 0.22;
      rLegOut = 0.22;
      lLegFwd = 0.2 + Math.sin(flow) * 0.2;
      rLegFwd = 0.2 - Math.sin(flow) * 0.2;
      lKnee = 0.45 + Math.sin(flow) * 0.22;
      rKnee = 0.45 - Math.sin(flow) * 0.22;
      break;
    }
  }

  // Pelvis center
  const hipCx = hipOffsetX;
  const hipCy = hipOffsetY;
  const hipCz = hipOffsetZ;

  // Apply yaw to hip line
  const [lHipRx, lHipRz] = rotY(hipHalfW, 0, torsoYaw * 0.5);
  const [rHipRx, rHipRz] = rotY(-hipHalfW, 0, torsoYaw * 0.5);
  w[MP.LEFT_HIP] = lm(hipCx + lHipRx, hipCy, hipCz + lHipRz);
  w[MP.RIGHT_HIP] = lm(hipCx + rHipRx, hipCy, hipCz + rHipRz);

  // Spine top (shoulder center) in Y-down space
  let [shX, shY] = rotZ(0, -torsoH, torsoRoll);
  let shZ = 0;
  [shY, shZ] = rotX(shY, shZ, -torsoPitch);
  [shX, shZ] = rotY(shX, shZ, torsoYaw);
  const scx = hipCx + shX;
  const scy = hipCy + shY;
  const scz = hipCz + shZ;

  // Shoulder vector
  const [lShRx, lShRz] = rotY(shoulderHalfW, 0, torsoYaw);
  const [rShRx, rShRz] = rotY(-shoulderHalfW, 0, torsoYaw);
  const [lShX, lShY] = rotZ(lShRx, 0, torsoRoll);
  const [rShX, rShY] = rotZ(rShRx, 0, torsoRoll);
  w[MP.LEFT_SHOULDER] = lm(scx + lShX, scy + lShY, scz + lShRz);
  w[MP.RIGHT_SHOULDER] = lm(scx + rShX, scy + rShY, scz + rShRz);

  // Head
  let [hX, hY] = rotZ(0, -neckH, torsoRoll * 0.5);
  let hZ = 0;
  [hY, hZ] = rotX(hY, hZ, headPitch);
  [hX, hZ] = rotY(hX, hZ, torsoYaw + headYaw);
  const noseX = scx + hX;
  const noseY = scy + hY - 0.04;
  const noseZ = scz + hZ - 0.09;
  w[MP.NOSE] = lm(noseX, noseY, noseZ);

  const [leX, leZ] = rotY(0.08, 0.06, torsoYaw + headYaw);
  const [reX, reZ] = rotY(-0.08, 0.06, torsoYaw + headYaw);
  w[MP.LEFT_EAR] = lm(noseX + leX, noseY - 0.01, noseZ + leZ);
  w[MP.RIGHT_EAR] = lm(noseX + reX, noseY - 0.01, noseZ + reZ);
  w[MP.LEFT_EYE] = lm(noseX + leX * 0.35, noseY - 0.025, noseZ + 0.01);
  w[MP.RIGHT_EYE] = lm(noseX + reX * 0.35, noseY - 0.025, noseZ + 0.01);
  w[MP.LEFT_EYE_INNER] = lm(noseX + leX * 0.2, noseY - 0.025, noseZ + 0.01);
  w[MP.LEFT_EYE_OUTER] = lm(noseX + leX * 0.5, noseY - 0.025, noseZ + 0.01);
  w[MP.RIGHT_EYE_INNER] = lm(noseX + reX * 0.2, noseY - 0.025, noseZ + 0.01);
  w[MP.RIGHT_EYE_OUTER] = lm(noseX + reX * 0.5, noseY - 0.025, noseZ + 0.01);
  w[MP.MOUTH_LEFT] = lm(noseX + 0.03, noseY + 0.03, noseZ + 0.01);
  w[MP.MOUTH_RIGHT] = lm(noseX - 0.03, noseY + 0.03, noseZ + 0.01);

  // Helper to build arm chain (side = +1 left, -1 right)
  const buildArm = (
    shIdx: number,
    elIdx: number,
    wrIdx: number,
    idxIdx: number,
    pinkyIdx: number,
    thumbIdx: number,
    side: 1 | -1,
    outAngle: number,
    fwdAngle: number,
    elbowAngle: number
  ) => {
    const sh = w[shIdx];
    // Upper arm vector starts pointing straight down (0, +L, 0) in Y-down space
    let [ux, uy] = rotZ(0, upperArmL, -side * outAngle);
    let uz = 0;
    [uy, uz] = rotX(uy, uz, fwdAngle);
    [ux, uz] = rotY(ux, uz, torsoYaw);
    const el = lm(sh.x + ux, sh.y + uy, sh.z + uz);
    w[elIdx] = el;

    // Forearm bends forward/upward from upper arm
    let [fx, fy] = rotZ(0, foreArmL, -side * (outAngle + elbowAngle * 0.25));
    let fz = 0;
    [fy, fz] = rotX(fy, fz, fwdAngle + elbowAngle);
    [fx, fz] = rotY(fx, fz, torsoYaw);
    const wr = lm(el.x + fx, el.y + fy, el.z + fz);
    w[wrIdx] = wr;

    const fLen = Math.hypot(fx, fy, fz) || 1;
    const hdx = (fx / fLen) * handL;
    const hdy = (fy / fLen) * handL;
    const hdz = (fz / fLen) * handL;
    w[idxIdx] = lm(wr.x + hdx, wr.y + hdy, wr.z + hdz - 0.015);
    w[pinkyIdx] = lm(wr.x + hdx * 0.9, wr.y + hdy * 0.9, wr.z + hdz + 0.02);
    w[thumbIdx] = lm(wr.x + hdx * 0.55, wr.y + hdy * 0.55 - 0.02, wr.z + hdz - 0.025);
  };

  buildArm(
    MP.LEFT_SHOULDER,
    MP.LEFT_ELBOW,
    MP.LEFT_WRIST,
    MP.LEFT_INDEX,
    MP.LEFT_PINKY,
    MP.LEFT_THUMB,
    1,
    lArmOut,
    lArmFwd,
    lElbow
  );
  buildArm(
    MP.RIGHT_SHOULDER,
    MP.RIGHT_ELBOW,
    MP.RIGHT_WRIST,
    MP.RIGHT_INDEX,
    MP.RIGHT_PINKY,
    MP.RIGHT_THUMB,
    -1,
    rArmOut,
    rArmFwd,
    rElbow
  );

  // Helper to build leg chain
  const buildLeg = (
    hipIdx: number,
    kneeIdx: number,
    ankleIdx: number,
    heelIdx: number,
    footIdx: number,
    side: 1 | -1,
    outAngle: number,
    fwdAngle: number,
    kneeBend: number
  ) => {
    const hip = w[hipIdx];
    let [tx, ty] = rotZ(0, thighL, -side * outAngle);
    let tz = 0;
    [ty, tz] = rotX(ty, tz, fwdAngle);
    const knee = lm(hip.x + tx, hip.y + ty, hip.z + tz);
    w[kneeIdx] = knee;

    let [sx, sy] = rotZ(0, shinL, -side * outAngle * 0.4);
    let sz = 0;
    [sy, sz] = rotX(sy, sz, fwdAngle - kneeBend);
    const ankle = lm(knee.x + sx, knee.y + sy, knee.z + sz);
    w[ankleIdx] = ankle;

    w[heelIdx] = lm(ankle.x, ankle.y + 0.04, ankle.z + 0.05);
    w[footIdx] = lm(ankle.x, ankle.y + 0.04, ankle.z - 0.14);
  };

  buildLeg(
    MP.LEFT_HIP,
    MP.LEFT_KNEE,
    MP.LEFT_ANKLE,
    MP.LEFT_HEEL,
    MP.LEFT_FOOT_INDEX,
    1,
    lLegOut,
    lLegFwd,
    lKnee
  );
  buildLeg(
    MP.RIGHT_HIP,
    MP.RIGHT_KNEE,
    MP.RIGHT_ANKLE,
    MP.RIGHT_HEEL,
    MP.RIGHT_FOOT_INDEX,
    -1,
    rLegOut,
    rLegFwd,
    rKnee
  );

  // Project 3D world landmarks into normalized 2D image coordinates [0..1] for the PiP canvas
  const landmarks: PoseLandmark[] = w.map((p) => ({
    x: 0.5 + p.x * 0.55,
    y: 0.48 + p.y * 0.45,
    z: p.z,
    visibility: p.visibility,
  }));

  return {
    landmarks,
    worldLandmarks: w,
    timestamp: timeSec * 1000,
    rootPosition: { x: rootPosX, y: rootPosY, z: rootPosZ },
    rootYaw,
  };
}
