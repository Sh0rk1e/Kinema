import * as THREE from 'three';
import { OneEuroFilterVec3 } from './oneEuroFilter';
import {
  BoneRestData,
  HAND,
  HandTrack,
  RigBoneKey,
  MP,
  PoseFrame,
  PoseLandmark,
  RetargetSettings,
} from './types';

// Reusable temporaries to keep GC flat during 60fps animation
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vE = new THREE.Vector3();
const _vF = new THREE.Vector3();
const _vG = new THREE.Vector3();
const _vH = new THREE.Vector3();
const _vI = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);
const _mBasis = new THREE.Matrix4();
const _qDelta = new THREE.Quaternion();
const _qBasis = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _qTargetWorld = new THREE.Quaternion();
const _qParentWorld = new THREE.Quaternion();
const _qTargetLocal = new THREE.Quaternion();
const _tmpEyeCenter: PoseLandmark = { x: 0, y: 0, z: 0 };

/**
 * Converts a MediaPipe world landmark (Y-down, right-handed; subject left is +X)
 * to Three.js world space (Y-up; avatar facing +Z has its left side at +X).
 * When mirror is true, X is flipped so the avatar moves like your mirror reflection
 * (raising your right hand makes the avatar raise the arm on the same side of the screen).
 */
export function landmarkToThree(
  lm: PoseLandmark,
  mirror: boolean,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const x = mirror ? -lm.x : lm.x;
  const y = -lm.y;
  const z = -lm.z;
  return out.set(x, y, z);
}

function getVisibility(lm: PoseLandmark | undefined): number {
  return lm?.visibility ?? 1.0;
}

/**
 * Computes average visibility and count of confident landmarks.
 */
export function computePoseQuality(
  landmarks: PoseLandmark[],
  threshold: number
): { avgConfidence: number; visibleCount: number } {
  if (!landmarks || landmarks.length === 0) {
    return { avgConfidence: 0, visibleCount: 0 };
  }
  let sum = 0;
  let visible = 0;
  for (let i = 0; i < landmarks.length; i++) {
    const v = landmarks[i].visibility ?? 1;
    sum += v;
    if (v >= threshold) visible++;
  }
  return {
    avgConfidence: sum / landmarks.length,
    visibleCount: visible,
  };
}

/**
 * Builds an orthonormal quaternion basis from a right (+X) and up (+Y) vector.
 * Forward (+Z) is cross(right, up).
 */
function basisQuaternion(
  right: THREE.Vector3,
  up: THREE.Vector3,
  out = new THREE.Quaternion()
): THREE.Quaternion {
  _vRight.copy(right).normalize();
  _vUp.copy(up).normalize();
  _vFwd.crossVectors(_vRight, _vUp).normalize();
  // Re-orthogonalize up so matrix is strictly orthonormal
  _vUp.crossVectors(_vFwd, _vRight).normalize();
  _mBasis.makeBasis(_vRight, _vUp, _vFwd);
  return out.setFromRotationMatrix(_mBasis);
}

/**
 * Resets all mapped bones back to their captured rest pose.
 */
export function resetRigToRestPose(
  restData: Partial<Record<RigBoneKey, BoneRestData>>
): void {
  for (const data of Object.values(restData)) {
    if (!data) continue;
    data.bone.quaternion.copy(data.restLocalQuaternion);
    data.bone.position.copy(data.restLocalPosition);
  }
}

export class MotionRetargeter {
  private calibrated = false;
  // 2D image-space baseline for global 3D space travel (webcam, phone & video)
  private baseCenterX = 0.5;
  private baseCenterY = 0.5;
  private baseBodyScale = 0.24;
  private usingShouldersFallback = false;
  private calibrationModeCandidate: boolean | null = null;
  private calibrationModeFrames = 0;
  private filteredBodyScale = 0.24;

  // Smoothed world-space root transform (applied to model container)
  public readonly currentRootPosition = new THREE.Vector3(0, 0, 0);
  public currentRootYaw = 0;
  private readonly rootFilter = new OneEuroFilterVec3();

  private getImageMetrics(frame: PoseFrame): {
    centerX: number;
    centerY: number;
    bodyScale: number;
    isShoulderOnly: boolean;
    valid: boolean;
  } {
    const lms = frame.landmarks;
    if (!lms || lms.length < 33) {
      return {
        centerX: 0.5,
        centerY: 0.5,
        bodyScale: 0.24,
        isShoulderOnly: false,
        valid: false,
      };
    }

    const lHip = lms[MP.LEFT_HIP];
    const rHip = lms[MP.RIGHT_HIP];
    const lSh = lms[MP.LEFT_SHOULDER];
    const rSh = lms[MP.RIGHT_SHOULDER];

    const hipsVisible =
      (lHip.visibility ?? 1) > 0.25 && (rHip.visibility ?? 1) > 0.25;
    const shouldersVisible =
      (lSh.visibility ?? 1) > 0.25 && (rSh.visibility ?? 1) > 0.25;

    if (hipsVisible && shouldersVisible) {
      const hipX = (lHip.x + rHip.x) * 0.5;
      const hipY = (lHip.y + rHip.y) * 0.5;
      const shX = (lSh.x + rSh.x) * 0.5;
      const shY = (lSh.y + rSh.y) * 0.5;
      const torsoLen = Math.hypot(shX - hipX, shY - hipY);
      const shoulderW = Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y);
      // Blend torso length and shoulder width for more stable depth estimation
      const bodyScale = Math.max(torsoLen, shoulderW * 0.9);
      return {
        centerX: hipX,
        centerY: hipY,
        bodyScale,
        isShoulderOnly: false,
        valid: bodyScale > 0.04,
      };
    }

    // Upper-body / seated / close-up fallback using shoulders so 3D movement never freezes
    if (shouldersVisible) {
      const shX = (lSh.x + rSh.x) * 0.5;
      const shY = (lSh.y + rSh.y) * 0.5;
      const shoulderW = Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y);
      return {
        centerX: shX,
        centerY: shY,
        bodyScale: shoulderW,
        isShoulderOnly: true,
        valid: shoulderW > 0.04,
      };
    }

    return {
      centerX: 0.5,
      centerY: 0.5,
      bodyScale: 0.24,
      isShoulderOnly: false,
      valid: false,
    };
  }

  /**
   * Captures current subject position and apparent body size as the 3D origin baseline.
   */
  public calibrate(frame: PoseFrame, _settings: RetargetSettings): void {
    const m = this.getImageMetrics(frame);
    if (m.valid) {
      this.baseCenterX = m.centerX;
      this.baseCenterY = m.centerY;
      this.baseBodyScale = m.bodyScale;
      this.usingShouldersFallback = m.isShoulderOnly;
      this.filteredBodyScale = m.bodyScale;
      this.calibrationModeCandidate = null;
      this.calibrationModeFrames = 0;
      this.calibrated = true;
    }
  }

  public clearCalibration(): void {
    this.calibrated = false;
    this.baseCenterX = 0.5;
    this.baseCenterY = 0.5;
    this.baseBodyScale = 0.24;
    this.usingShouldersFallback = false;
    this.calibrationModeCandidate = null;
    this.calibrationModeFrames = 0;
    this.filteredBodyScale = 0.24;
    this.currentRootPosition.set(0, 0, 0);
    this.currentRootYaw = 0;
    this.rootFilter.reset();
  }

  /**
   * Applies a single MediaPipe PoseFrame onto any mapped 3D humanoid rig,
   * driving both joint rotations AND full 3D world-space locomotion on `worldRoot`.
   */
  public applyPose(
    root: THREE.Object3D,
    restData: Partial<Record<RigBoneKey, BoneRestData>>,
    frame: PoseFrame,
    settings: RetargetSettings,
    worldRoot?: THREE.Object3D
  ): void {
    const w = frame.worldLandmarks;
    if (!w || w.length < 33) return;

    const mirror = settings.mirror;
    const thresh = settings.confidenceThreshold;
    // SLERP factor: higher smoothing => smaller lerp alpha
    const alpha = THREE.MathUtils.clamp(1 - settings.smoothing, 0.06, 1.0);

    // --- 0. GLOBAL 3D SPACE LOCOMOTION (X, Y, Z + optional Yaw) ---
    let targetWorldX = 0;
    let targetWorldY = settings.hipOffsetY;
    let targetWorldZ = 0;
    let targetYaw = 0;

    if (settings.rootMotion) {
      if (frame.rootPosition) {
        const signX = mirror ? -1 : 1;
        targetWorldX = frame.rootPosition.x * signX * settings.motionScale;
        targetWorldY = frame.rootPosition.y * settings.motionScale + settings.hipOffsetY;
        targetWorldZ = frame.rootPosition.z * settings.motionScale;
        targetYaw = (frame.rootYaw ?? 0) * signX;
      } else {
        const m = this.getImageMetrics(frame);
        if (m.valid) {
          // Auto-recalibrate smoothly if switching between full-body and upper-body framing
          if (!this.calibrated) {
            this.calibrate(frame, settings);
          } else if (m.isShoulderOnly !== this.usingShouldersFallback) {
            // Require several consecutive frames before changing anchor mode.
            if (this.calibrationModeCandidate !== m.isShoulderOnly) {
              this.calibrationModeCandidate = m.isShoulderOnly;
              this.calibrationModeFrames = 0;
            }
            this.calibrationModeFrames++;
            if (this.calibrationModeFrames >= 8) this.calibrate(frame, settings);
          } else {
            this.calibrationModeCandidate = null;
            this.calibrationModeFrames = 0;
          }
          // Derive real 3D room travel from 2D image anchor position + log depth ratio
          const rawX = (m.centerX - this.baseCenterX) * (mirror ? -1 : 1) * 5.2;
          // Keep avatar grounded on the floor in upper-body (shoulders-only) shots
          const rawY = m.isShoulderOnly ? 0 : -(m.centerY - this.baseCenterY) * 2.8;
          this.filteredBodyScale = THREE.MathUtils.lerp(this.filteredBodyScale, m.bodyScale, 0.12);
          const scaleRatio = this.filteredBodyScale / Math.max(this.baseBodyScale, 0.05);
          // Log scale makes walking toward and away from camera feel symmetrical
          const rawZ = Math.log(Math.max(scaleRatio, 0.25)) * 4.2;

          targetWorldX = THREE.MathUtils.clamp(rawX * settings.motionScale, -5.0, 5.0);
          targetWorldY = THREE.MathUtils.clamp(
            rawY * settings.motionScale + settings.hipOffsetY,
            -0.75,
            1.5
          );
          targetWorldZ = THREE.MathUtils.clamp(rawZ * settings.motionScale, -5.0, 5.0);
        }
      }
    }

    const posAlpha = THREE.MathUtils.clamp(alpha * 0.85, 0.08, 0.6);
    // Adaptive 1-Euro filtering for root position: rock-steady when still, snappy when moving
    const nowSec = (frame.timestamp || performance.now()) / 1000;
    const minCutoff = THREE.MathUtils.lerp(4.0, 0.6, settings.smoothing);
    const beta = THREE.MathUtils.lerp(0.18, 0.02, settings.smoothing);
    const [fx, fy, fz] = this.rootFilter.filter(
      targetWorldX,
      targetWorldY,
      targetWorldZ,
      nowSec,
      minCutoff,
      beta
    );
    this.currentRootPosition.set(fx, fy, fz);

    // Smooth shortest-angle yaw interpolation
    let yawDiff = targetYaw - this.currentRootYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.currentRootYaw += yawDiff * posAlpha;

    if (worldRoot) {
      worldRoot.position.copy(this.currentRootPosition);
      worldRoot.rotation.y = this.currentRootYaw;
      worldRoot.updateMatrixWorld(true);
    }

    // Helper to grab 3D landmark in Three.js world space
    const pt = (idx: number, target: THREE.Vector3) =>
      landmarkToThree(w[idx], mirror, target);

    // Note: when mirroring horizontally, left/right anatomy swaps to match screen reflection
    const L_SHOULDER = mirror ? MP.RIGHT_SHOULDER : MP.LEFT_SHOULDER;
    const R_SHOULDER = mirror ? MP.LEFT_SHOULDER : MP.RIGHT_SHOULDER;
    const L_ELBOW = mirror ? MP.RIGHT_ELBOW : MP.LEFT_ELBOW;
    const R_ELBOW = mirror ? MP.LEFT_ELBOW : MP.RIGHT_ELBOW;
    const L_WRIST = mirror ? MP.RIGHT_WRIST : MP.LEFT_WRIST;
    const R_WRIST = mirror ? MP.LEFT_WRIST : MP.RIGHT_WRIST;
    const L_INDEX = mirror ? MP.RIGHT_INDEX : MP.LEFT_INDEX;
    const R_INDEX = mirror ? MP.LEFT_INDEX : MP.RIGHT_INDEX;
    const L_HIP = mirror ? MP.RIGHT_HIP : MP.LEFT_HIP;
    const R_HIP = mirror ? MP.LEFT_HIP : MP.RIGHT_HIP;
    const L_KNEE = mirror ? MP.RIGHT_KNEE : MP.LEFT_KNEE;
    const R_KNEE = mirror ? MP.LEFT_KNEE : MP.RIGHT_KNEE;
    const L_ANKLE = mirror ? MP.RIGHT_ANKLE : MP.LEFT_ANKLE;
    const R_ANKLE = mirror ? MP.LEFT_ANKLE : MP.RIGHT_ANKLE;
    const L_FOOT = mirror ? MP.RIGHT_FOOT_INDEX : MP.LEFT_FOOT_INDEX;
    const R_FOOT = mirror ? MP.LEFT_FOOT_INDEX : MP.RIGHT_FOOT_INDEX;
    const L_EAR = mirror ? MP.RIGHT_EAR : MP.LEFT_EAR;
    const R_EAR = mirror ? MP.LEFT_EAR : MP.RIGHT_EAR;

    const visOk = (...indices: number[]) =>
      indices.every((i) => getVisibility(w[i]) >= thresh);
    // Slightly more forgiving threshold for arms so they don't freeze in front of
    // the avatar when sweeping sideways or partially behind the torso.
    const armThresh = Math.min(thresh, 0.3);
    const armVisOk = (...indices: number[]) =>
      indices.every((i) => getVisibility(w[i]) >= armThresh);

    // Helper: orient a bone so its restWorldDir aligns with targetWorldDir
    const alignDirection = (
      key: RigBoneKey,
      from: THREE.Vector3,
      to: THREE.Vector3,
      slerpFactor = alpha,
      depthScale = 1.0
    ) => {
      const data = restData[key];
      if (!data || !data.restWorldDir) return;
      _vDir.subVectors(to, from);
      if (depthScale !== 1.0) {
        _vDir.z *= depthScale;
      }
      if (_vDir.lengthSq() < 1e-6) return;
      _vDir.normalize();

      // Rotate desired direction by worldRoot yaw so limbs follow heading cleanly
      if (worldRoot && Math.abs(this.currentRootYaw) > 1e-4) {
        _vDir.applyAxisAngle(_yAxis, this.currentRootYaw);
      }

      // World delta rotation from bone's rest direction to tracked direction
      _qDelta.setFromUnitVectors(data.restWorldDir, _vDir);
      _qTargetWorld.multiplyQuaternions(_qDelta, data.restWorldQuaternion);

      // Convert target world quaternion into bone's parent local space
      const parent = data.bone.parent;
      if (parent) {
        parent.updateWorldMatrix(true, false);
        parent.getWorldQuaternion(_qParentWorld);
        _qTargetLocal.copy(_qParentWorld).invert().multiply(_qTargetWorld);
      } else {
        _qTargetLocal.copy(_qTargetWorld);
      }

      data.bone.quaternion.slerp(_qTargetLocal, slerpFactor);
      data.bone.updateMatrixWorld(false);
    };

    const alignBone = (
      key: RigBoneKey,
      fromIdx: number,
      toIdx: number,
      slerpFactor = alpha
    ) => {
      if (!visOk(fromIdx, toIdx)) return;
      pt(fromIdx, _vA);
      pt(toIdx, _vB);
      alignDirection(key, _vA, _vB, slerpFactor);
    };

    const alignArmBone = (
      key: RigBoneKey,
      fromIdx: number,
      toIdx: number,
      slerpFactor = alpha
    ) => {
      if (!armVisOk(fromIdx, toIdx)) return;
      pt(fromIdx, _vA);
      pt(toIdx, _vB);
      alignDirection(key, _vA, _vB, slerpFactor, settings.armDepthScale ?? 1.0);
    };

    const hasTorsoLandmarks = visOk(L_HIP, R_HIP, L_SHOULDER, R_SHOULDER);
    if (hasTorsoLandmarks) {
      pt(L_HIP, _vA);
      pt(R_HIP, _vB);
      pt(L_SHOULDER, _vD);
      pt(R_SHOULDER, _vE);
      _vC.addVectors(_vA, _vB).multiplyScalar(0.5); // hipCenter
      _vF.addVectors(_vD, _vE).multiplyScalar(0.5); // shCenter
      _vG.subVectors(_vF, _vC); // spineUp
    }

    // --- 1. HIPS (Pelvis orientation; world translation handled on worldRoot) ---
    const hipsData = restData.hips;
    if (hipsData && hasTorsoLandmarks) {
      _vH.subVectors(_vA, _vB); // hipRight

      if (_vH.lengthSq() > 1e-5 && _vG.lengthSq() > 1e-5) {
        basisQuaternion(_vH, _vG, _qBasis);
        if (worldRoot && Math.abs(this.currentRootYaw) > 1e-4) {
          _qYaw.setFromAxisAngle(_yAxis, this.currentRootYaw);
          _qBasis.premultiply(_qYaw);
        }
        _qTargetWorld.multiplyQuaternions(_qBasis, hipsData.restWorldQuaternion);

        const parent = hipsData.bone.parent;
        if (parent) {
          parent.updateWorldMatrix(true, false);
          parent.getWorldQuaternion(_qParentWorld);
          _qTargetLocal.copy(_qParentWorld).invert().multiply(_qTargetWorld);
        } else {
          _qTargetLocal.copy(_qTargetWorld);
        }

        hipsData.bone.quaternion.slerp(_qTargetLocal, alpha);
      }

      // Keep local hips at rest position when worldRoot carries global translation
      if (!worldRoot) {
        _vI.set(
          hipsData.restLocalPosition.x,
          hipsData.restLocalPosition.y + settings.hipOffsetY,
          hipsData.restLocalPosition.z
        );
        hipsData.bone.position.lerp(_vI, alpha);
      } else {
        hipsData.bone.position.copy(hipsData.restLocalPosition);
      }

      hipsData.bone.updateMatrixWorld(false);
    }

    // --- 2. SPINE & CHEST ---
    if (hasTorsoLandmarks) {
      _vH.subVectors(_vD, _vE); // shRight

      if (_vG.lengthSq() > 1e-5 && _vH.lengthSq() > 1e-5) {
        basisQuaternion(_vH, _vG, _qBasis);
        if (worldRoot && Math.abs(this.currentRootYaw) > 1e-4) {
          _qYaw.setFromAxisAngle(_yAxis, this.currentRootYaw);
          _qBasis.premultiply(_qYaw);
        }
        const applyTorsoBone = (key: RigBoneKey, blend: number) => {
          const data = restData[key];
          if (!data) return;
          _qTargetWorld.multiplyQuaternions(_qBasis, data.restWorldQuaternion);
          const parent = data.bone.parent;
          if (parent) {
            parent.updateWorldMatrix(true, false);
            parent.getWorldQuaternion(_qParentWorld);
            _qTargetLocal.copy(_qParentWorld).invert().multiply(_qTargetWorld);
          } else {
            _qTargetLocal.copy(_qTargetWorld);
          }
          // Partial blend for spine so it shares rotation smoothly with chest
          data.bone.quaternion.slerp(_qTargetLocal, alpha * blend);
          data.bone.updateMatrixWorld(false);
        };

        applyTorsoBone('spine', 0.65);
        applyTorsoBone('chest', 0.9);
      }
    }

    // --- 3. NECK & HEAD ---
    if (visOk(L_SHOULDER, R_SHOULDER, MP.NOSE)) {
      pt(L_SHOULDER, _vD);
      pt(R_SHOULDER, _vE);
      _vF.addVectors(_vD, _vE).multiplyScalar(0.5); // shCenter
      pt(MP.NOSE, _vC);
      _vG.subVectors(_vC, _vF); // headUp

      if (visOk(L_EAR, R_EAR)) {
        pt(L_EAR, _vA);
        pt(R_EAR, _vB);
        _vH.subVectors(_vA, _vB); // headRight
      } else {
        _vH.subVectors(_vD, _vE); // shoulderRight fallback
      }

      if (_vG.lengthSq() > 1e-5 && _vH.lengthSq() > 1e-5) {
        basisQuaternion(_vH, _vG, _qBasis);
        if (worldRoot && Math.abs(this.currentRootYaw) > 1e-4) {
          _qYaw.setFromAxisAngle(_yAxis, this.currentRootYaw);
          _qBasis.premultiply(_qYaw);
        }
        const headData = restData.head;
        if (headData) {
          _qTargetWorld.multiplyQuaternions(_qBasis, headData.restWorldQuaternion);
          const parent = headData.bone.parent;
          if (parent) {
            parent.updateWorldMatrix(true, false);
            parent.getWorldQuaternion(_qParentWorld);
            _qTargetLocal.copy(_qParentWorld).invert().multiply(_qTargetWorld);
          } else {
            _qTargetLocal.copy(_qTargetWorld);
          }
          headData.bone.quaternion.slerp(_qTargetLocal, alpha * 0.85);
        }
      }
    }

    // --- 4. ARMS (full 3D space with boosted Z-depth & top-down ordering) ---
    alignArmBone('leftUpperArm', L_SHOULDER, L_ELBOW);
    alignArmBone('leftLowerArm', L_ELBOW, L_WRIST);
    alignArmBone('leftHand', L_WRIST, L_INDEX, alpha * 0.7);

    alignArmBone('rightUpperArm', R_SHOULDER, R_ELBOW);
    alignArmBone('rightLowerArm', R_ELBOW, R_WRIST);
    alignArmBone('rightHand', R_WRIST, R_INDEX, alpha * 0.7);

    // --- 4b. HANDS & FINGERS (optional; only mapped rig bones are touched) ---
    const applyTrackedHand = (hand: HandTrack) => {
      if (hand.confidence < thresh || hand.handedness === 'Unknown') return;
      const points = hand.worldLandmarks.length >= 21 ? hand.worldLandmarks : hand.landmarks;
      if (points.length < 21) return;
      const sourceSide = hand.handedness === 'Left' ? 'left' : 'right';
      const side = mirror ? (sourceSide === 'left' ? 'right' : 'left') : sourceSide;
      const fingerDefs: Array<{ name: string; indices: [number, number, number, number] }> = [
        { name: 'Thumb', indices: [HAND.THUMB_CMC, HAND.THUMB_MCP, HAND.THUMB_IP, HAND.THUMB_TIP] },
        { name: 'Index', indices: [HAND.INDEX_MCP, HAND.INDEX_PIP, HAND.INDEX_DIP, HAND.INDEX_TIP] },
        { name: 'Middle', indices: [HAND.MIDDLE_MCP, HAND.MIDDLE_PIP, HAND.MIDDLE_DIP, HAND.MIDDLE_TIP] },
        { name: 'Ring', indices: [HAND.RING_MCP, HAND.RING_PIP, HAND.RING_DIP, HAND.RING_TIP] },
        { name: 'Pinky', indices: [HAND.PINKY_MCP, HAND.PINKY_PIP, HAND.PINKY_DIP, HAND.PINKY_TIP] },
      ];
      const segments = ['Proximal', 'Intermediate', 'Distal'];
      const wrist = points[HAND.WRIST];
      const middle = points[HAND.MIDDLE_MCP];
      if (wrist && middle) {
        landmarkToThree(wrist, mirror, _vA);
        landmarkToThree(middle, mirror, _vB);
        alignDirection(`${side}Hand` as RigBoneKey, _vA, _vB, alpha * 0.7);
      }
      for (const finger of fingerDefs) {
        for (let i = 0; i < 3; i++) {
          const from = points[finger.indices[i]];
          const to = points[finger.indices[i + 1]];
          if (!from || !to) continue;
          landmarkToThree(from, mirror, _vA);
          landmarkToThree(to, mirror, _vB);
          alignDirection(`${side}${finger.name}${segments[i]}` as RigBoneKey, _vA, _vB, alpha * 0.8);
        }
      }
    };
    for (const hand of frame.hands ?? []) applyTrackedHand(hand);

    // --- 4c. EYES (iris gaze; requires the 478-point refined face mesh) ---
    const face = frame.faceLandmarks;
    if (face && face.length >= 478) {
      const eyes: Array<{ key: RigBoneKey; outer: number; inner: number; iris: number }> = mirror
        ? [
            { key: 'leftEye', outer: 33, inner: 133, iris: 468 },
            { key: 'rightEye', outer: 263, inner: 362, iris: 473 },
          ]
        : [
            { key: 'leftEye', outer: 263, inner: 362, iris: 473 },
            { key: 'rightEye', outer: 33, inner: 133, iris: 468 },
          ];
      for (const { key, outer, inner, iris } of eyes) {
        const outerPoint = face[outer];
        const innerPoint = face[inner];
        const irisPoint = face[iris];
        if (!outerPoint || !innerPoint || !irisPoint) continue;
        if (![outerPoint, innerPoint, irisPoint].every((point) =>
          Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z)
        )) continue;

        const eyeWidth = Math.hypot(innerPoint.x - outerPoint.x, innerPoint.y - outerPoint.y);
        if (eyeWidth < 1e-4) continue;
        const centerX = (outerPoint.x + innerPoint.x) * 0.5;
        const centerY = (outerPoint.y + innerPoint.y) * 0.5;
        const gazeX = THREE.MathUtils.clamp((irisPoint.x - centerX) / eyeWidth * 2, -0.65, 0.65);
        const gazeY = THREE.MathUtils.clamp((centerY - irisPoint.y) / eyeWidth * 2, -0.45, 0.45);
        _tmpEyeCenter.x = centerX;
        _tmpEyeCenter.y = centerY;
        _tmpEyeCenter.z = outerPoint.z;
        landmarkToThree(_tmpEyeCenter, mirror, _vA);
        _vB.set(gazeX, gazeY, 1).normalize().add(_vA);
        alignDirection(key, _vA, _vB, alpha * 0.65);
      }
    }

    // --- 5. LEGS (optional toggle for upper-body webcam setups) ---
    if (settings.lowerBody) {
      alignBone('leftUpperLeg', L_HIP, L_KNEE);
      alignBone('leftLowerLeg', L_KNEE, L_ANKLE);
      alignBone('leftFoot', L_ANKLE, L_FOOT, alpha * 0.75);

      alignBone('rightUpperLeg', R_HIP, R_KNEE);
      alignBone('rightLowerLeg', R_KNEE, R_ANKLE);
      alignBone('rightFoot', R_ANKLE, R_FOOT, alpha * 0.75);
    } else {
      // Smoothly return legs to rest pose when lower-body tracking is disabled
      const legKeys: RigBoneKey[] = [
        'leftUpperLeg',
        'leftLowerLeg',
        'leftFoot',
        'rightUpperLeg',
        'rightLowerLeg',
        'rightFoot',
      ];
      for (const k of legKeys) {
        const data = restData[k];
        if (data) {
          data.bone.quaternion.slerp(data.restLocalQuaternion, 0.1);
        }
      }
    }

    root.updateMatrixWorld(true);
  }
}
