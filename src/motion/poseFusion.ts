import { MP, PoseFrame, PoseLandmark } from './types';

export interface CameraSlotConfig {
  id: string;
  label: string;
  sourceType?: 'device' | 'stream';
  deviceId: string;
  streamUrl?: string;
  /** Automatically detect this camera's angle relative to the primary camera using torso orientation. */
  autoAngle?: boolean;
  /** Manual horizontal camera angle in degrees (used only when autoAngle is false). */
  angleDeg: number;
  enabled: boolean;
}

export interface CameraPoseSample {
  frame: PoseFrame;
  angleDeg: number;
  weight?: number;
}

/**
 * Estimates the subject's torso yaw angle (radians) in a camera's local 3D world space
 * using the shoulder line (and hip line when visible) projected onto the XZ plane.
 */
export function estimateTorsoYawRad(frame: PoseFrame): number | null {
  const w = frame.worldLandmarks;
  if (!w || w.length < 25) return null;

  const lSh = w[MP.LEFT_SHOULDER];
  const rSh = w[MP.RIGHT_SHOULDER];
  const lHip = w[MP.LEFT_HIP];
  const rHip = w[MP.RIGHT_HIP];

  const shVis = Math.min(lSh?.visibility ?? 1, rSh?.visibility ?? 1);
  if (shVis < 0.3) return null;

  let dx = lSh.x - rSh.x;
  let dz = lSh.z - rSh.z;

  const hipVis = Math.min(lHip?.visibility ?? 0, rHip?.visibility ?? 0);
  if (hipVis >= 0.35) {
    dx = dx * 0.65 + (lHip.x - rHip.x) * 0.35;
    dz = dz * 0.65 + (lHip.z - rHip.z) * 0.35;
  }

  if (dx * dx + dz * dz < 1e-4) return null;
  return Math.atan2(dz, dx);
}

/**
 * Automatically computes the horizontal angle (degrees, [-180, 180]) of a secondary
 * camera relative to the primary camera by comparing observed torso/shoulder orientation.
 */
export function estimateRelativeCameraAngleDeg(
  primaryFrame: PoseFrame,
  secondaryFrame: PoseFrame
): number | null {
  const yawPrimary = estimateTorsoYawRad(primaryFrame);
  const yawSecondary = estimateTorsoYawRad(secondaryFrame);
  if (yawPrimary === null || yawSecondary === null) return null;

  let diff = yawPrimary - yawSecondary;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return (diff * 180) / Math.PI;
}

/**
 * Smoothly blends two angles in degrees along the shortest arc.
 */
export function lerpAngleDeg(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > 180) diff -= 360;
  while (diff < -180) diff += 360;
  return current + diff * alpha;
}

/**
 * Rotates a MediaPipe world landmark around the vertical Y axis so all cameras
 * share the front camera's coordinate frame.
 */
function rotateY(x: number, y: number, z: number, angleRad: number): [number, number, number] {
  if (Math.abs(angleRad) < 1e-4) return [x, y, z];
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [x * c + z * s, y, -x * s + z * c];
}

function avgVisibility(landmarks: PoseLandmark[]): number {
  if (!landmarks.length) return 0;
  let sum = 0;
  for (let i = 0; i < landmarks.length; i++) {
    sum += landmarks[i].visibility ?? 1;
  }
  return sum / landmarks.length;
}

/**
 * Combines 3D worldLandmarks from multiple cameras placed at different angles
 * using confidence-weighted averaging (`weight = visibility^2`).
 *
 * - An unobstructed camera dominates over an occluded one for each individual joint.
 * - `visibility` uses the max across cameras so limbs hidden from one camera stay tracked.
 * - 2D `landmarks` (used for the PiP overlay) come from the primary camera.
 */
export function fusePoseFrames(samples: CameraPoseSample[]): PoseFrame | null {
  if (samples.length === 0) return null;
  if (samples.length === 1) {
    const only = samples[0];
    if (Math.abs(only.angleDeg) < 1e-3) return only.frame;
    const rad = (-only.angleDeg * Math.PI) / 180;
    return {
      ...only.frame,
      worldLandmarks: only.frame.worldLandmarks.map((lm) => {
        const [x, y, z] = rotateY(lm.x, lm.y, lm.z, rad);
        return { x, y, z, visibility: lm.visibility };
      }),
    };
  }

  // Pick the highest-confidence camera as reference for 2D preview, face, and hands
  let best = samples[0];
  let bestScore = avgVisibility(best.frame.worldLandmarks);
  for (let i = 1; i < samples.length; i++) {
    const score = avgVisibility(samples[i].frame.worldLandmarks);
    if (score > bestScore) {
      bestScore = score;
      best = samples[i];
    }
  }

  const fusedWorld: PoseLandmark[] = new Array(33);
  for (let j = 0; j < 33; j++) {
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    let sumW = 0;
    let maxVis = 0;

    for (let s = 0; s < samples.length; s++) {
      const sample = samples[s];
      const lm = sample.frame.worldLandmarks[j];
      if (!lm) continue;
      const vis = lm.visibility ?? 1;
      if (vis < 0.05) continue;

      const rad = (-sample.angleDeg * Math.PI) / 180;
      const [rx, ry, rz] = rotateY(lm.x, lm.y, lm.z, rad);
      // Square visibility so a clear view strongly outweighs an occluded guess
      const w = vis * vis * (sample.weight ?? 1);
      sumX += rx * w;
      sumY += ry * w;
      sumZ += rz * w;
      sumW += w;
      if (vis > maxVis) maxVis = vis;
    }

    if (sumW > 0) {
      fusedWorld[j] = {
        x: sumX / sumW,
        y: sumY / sumW,
        z: sumZ / sumW,
        visibility: maxVis,
      };
    } else {
      fusedWorld[j] = { x: 0, y: 0, z: 0, visibility: 0 };
    }
  }

  return {
    landmarks: samples[0].frame.landmarks,
    worldLandmarks: fusedWorld,
    timestamp: best.frame.timestamp,
    faceLandmarks: best.frame.faceLandmarks,
    hands: best.frame.hands,
    predicted: samples.every((s) => Boolean(s.frame.predicted)),
  };
}
