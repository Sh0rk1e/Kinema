import * as THREE from 'three';
import { HAND_CONNECTIONS, POSE_CONNECTIONS, PoseFrame } from '../motion/types';
import { landmarkToThree } from '../motion/retargeter';

/**
 * 3D floating MediaPipe landmark skeleton placed beside the avatar so the user
 * can visually compare raw tracked landmarks against the retargeted 3D model.
 */
export class Skeleton3DOverlay {
  public readonly group = new THREE.Group();
  private jointInstanced: THREE.InstancedMesh;
  private handJointInstanced: THREE.InstancedMesh;
  private jointGeo: THREE.SphereGeometry;
  private jointMat: THREE.MeshBasicMaterial;
  private handJointGeo: THREE.SphereGeometry;
  private handJointMat: THREE.MeshBasicMaterial;
  private lineSegments: THREE.LineSegments;
  private linePositions: Float32Array;
  private handLineSegments: THREE.LineSegments;
  private handLinePositions: Float32Array;
  private tmpVec = new THREE.Vector3();
  private tmpMatrix = new THREE.Matrix4();
  private hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor() {
    this.group.name = 'TrackedSkeleton3D';
    // Position slightly to the left of the character for clear side-by-side comparison
    this.group.position.set(-1.35, 0.96, 0);

    this.jointGeo = new THREE.SphereGeometry(0.022, 8, 6);
    this.jointMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.jointInstanced = new THREE.InstancedMesh(this.jointGeo, this.jointMat, 33);
    this.jointInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.jointInstanced.frustumCulled = false;

    const bodyColor = new THREE.Color(0x22d3ee);
    const extremityColor = new THREE.Color(0xf59e0b);
    for (let i = 0; i < 33; i++) {
      const isExtremity = i >= 15 && i <= 22;
      this.jointInstanced.setColorAt(i, isExtremity ? extremityColor : bodyColor);
      this.jointInstanced.setMatrixAt(i, this.hiddenMatrix);
    }
    this.jointInstanced.instanceMatrix.needsUpdate = true;
    if (this.jointInstanced.instanceColor) this.jointInstanced.instanceColor.needsUpdate = true;
    this.group.add(this.jointInstanced);

    this.linePositions = new Float32Array(POSE_CONNECTIONS.length * 2 * 3);
    const lineGeo = new THREE.BufferGeometry();
    const lineAttr = new THREE.BufferAttribute(this.linePositions, 3);
    lineAttr.setUsage(THREE.DynamicDrawUsage);
    lineGeo.setAttribute('position', lineAttr);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
    });
    this.lineSegments = new THREE.LineSegments(lineGeo, lineMat);
    this.group.add(this.lineSegments);

    this.handJointGeo = new THREE.SphereGeometry(0.014, 6, 4);
    this.handJointMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    this.handJointInstanced = new THREE.InstancedMesh(this.handJointGeo, this.handJointMat, 42);
    this.handJointInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.handJointInstanced.frustumCulled = false;
    for (let i = 0; i < 42; i++) {
      this.handJointInstanced.setMatrixAt(i, this.hiddenMatrix);
    }
    this.handJointInstanced.instanceMatrix.needsUpdate = true;
    this.group.add(this.handJointInstanced);

    this.handLinePositions = new Float32Array(HAND_CONNECTIONS.length * 2 * 3 * 2);
    const handLineGeo = new THREE.BufferGeometry();
    const handLineAttr = new THREE.BufferAttribute(this.handLinePositions, 3);
    handLineAttr.setUsage(THREE.DynamicDrawUsage);
    handLineGeo.setAttribute('position', handLineAttr);
    this.handLineSegments = new THREE.LineSegments(
      handLineGeo,
      new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.9 })
    );
    this.group.add(this.handLineSegments);
  }

  public update(frame: PoseFrame | null, mirror: boolean, threshold: number): void {
    if (!frame || !frame.worldLandmarks || frame.worldLandmarks.length < 33) {
      this.group.visible = false;
      return;
    }

    const w = frame.worldLandmarks;
    for (let i = 0; i < 33; i++) {
      const lm = w[i];
      const visible = (lm.visibility ?? 1) >= threshold;
      if (visible) {
        landmarkToThree(lm, mirror, this.tmpVec);
        this.tmpMatrix.makeTranslation(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z);
        this.jointInstanced.setMatrixAt(i, this.tmpMatrix);
      } else {
        this.jointInstanced.setMatrixAt(i, this.hiddenMatrix);
      }
    }
    this.jointInstanced.instanceMatrix.needsUpdate = true;

    let ptr = 0;
    for (let i = 0; i < POSE_CONNECTIONS.length; i++) {
      const [a, b] = POSE_CONNECTIONS[i];
      const lmA = w[a];
      const lmB = w[b];
      if ((lmA.visibility ?? 1) >= threshold && (lmB.visibility ?? 1) >= threshold) {
        landmarkToThree(lmA, mirror, this.tmpVec);
        this.linePositions[ptr++] = this.tmpVec.x;
        this.linePositions[ptr++] = this.tmpVec.y;
        this.linePositions[ptr++] = this.tmpVec.z;

        landmarkToThree(lmB, mirror, this.tmpVec);
        this.linePositions[ptr++] = this.tmpVec.x;
        this.linePositions[ptr++] = this.tmpVec.y;
        this.linePositions[ptr++] = this.tmpVec.z;
      } else {
        for (let k = 0; k < 6; k++) this.linePositions[ptr++] = 0;
      }
    }
    const attr = this.lineSegments.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;

    const hasHands = Boolean(frame.hands?.length);
    this.handJointInstanced.visible = hasHands;
    this.handLineSegments.visible = hasHands;
    if (hasHands) {
      let handPtr = 0;
      for (let handIndex = 0; handIndex < 2; handIndex++) {
        const hand = frame.hands?.[handIndex];
        const landmarks = hand?.worldLandmarks ?? [];
        for (let i = 0; i < 21; i++) {
          const lm = landmarks[i];
          const idx = handIndex * 21 + i;
          if (lm && (lm.visibility ?? 1) >= threshold) {
            landmarkToThree(lm, mirror, this.tmpVec);
            this.tmpMatrix.makeTranslation(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z);
            this.handJointInstanced.setMatrixAt(idx, this.tmpMatrix);
          } else {
            this.handJointInstanced.setMatrixAt(idx, this.hiddenMatrix);
          }
        }
        for (const [a, b] of HAND_CONNECTIONS) {
          const lmA = landmarks[a];
          const lmB = landmarks[b];
          if (lmA && lmB && (lmA.visibility ?? 1) >= threshold && (lmB.visibility ?? 1) >= threshold) {
            landmarkToThree(lmA, mirror, this.tmpVec);
            this.handLinePositions[handPtr++] = this.tmpVec.x;
            this.handLinePositions[handPtr++] = this.tmpVec.y;
            this.handLinePositions[handPtr++] = this.tmpVec.z;
            landmarkToThree(lmB, mirror, this.tmpVec);
            this.handLinePositions[handPtr++] = this.tmpVec.x;
            this.handLinePositions[handPtr++] = this.tmpVec.y;
            this.handLinePositions[handPtr++] = this.tmpVec.z;
          } else {
            for (let k = 0; k < 6; k++) this.handLinePositions[handPtr++] = 0;
          }
        }
      }
      this.handJointInstanced.instanceMatrix.needsUpdate = true;
      const handAttr = this.handLineSegments.geometry.getAttribute('position') as THREE.BufferAttribute;
      handAttr.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.jointGeo.dispose();
    this.jointMat.dispose();
    this.handJointGeo.dispose();
    this.handJointMat.dispose();
    this.lineSegments.geometry.dispose();
    (this.lineSegments.material as THREE.Material).dispose();
    this.handLineSegments.geometry.dispose();
    (this.handLineSegments.material as THREE.Material).dispose();
  }
}

/**
 * Draws the 2D MediaPipe pose skeleton on top of the camera/video/demo PiP canvas.
 */
export function drawPoseOverlay2D(
  ctx: CanvasRenderingContext2D,
  frame: PoseFrame | null,
  width: number,
  height: number,
  mirror: boolean,
  threshold: number
): void {
  ctx.clearRect(0, 0, width, height);
  if (!frame || !frame.landmarks || frame.landmarks.length < 33) return;

  const lms = frame.landmarks;
  const px = (i: number) => (mirror ? 1 - lms[i].x : lms[i].x) * width;
  const py = (i: number) => lms[i].y * height;

  // Draw bone lines
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.85)';

  ctx.beginPath();
  for (const [a, b] of POSE_CONNECTIONS) {
    if ((lms[a].visibility ?? 1) < threshold || (lms[b].visibility ?? 1) < threshold) continue;
    ctx.moveTo(px(a), py(a));
    ctx.lineTo(px(b), py(b));
  }
  ctx.stroke();

  // Batch body joints and extremity joints into two fills
  ctx.fillStyle = '#e0f2fe';
  ctx.beginPath();
  for (let i = 0; i < 15; i++) {
    if ((lms[i].visibility ?? 1) < threshold) continue;
    const x = px(i);
    const y = py(i);
    ctx.moveTo(x + 3.2, y);
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
  }
  ctx.fill();

  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  for (let i = 15; i < 33; i++) {
    if ((lms[i].visibility ?? 1) < threshold) continue;
    const x = px(i);
    const y = py(i);
    ctx.moveTo(x + 2.6, y);
    ctx.arc(x, y, 2.6, 0, Math.PI * 2);
  }
  ctx.fill();

  // Face mesh is intentionally reduced to eyes/iris for a readable PiP overlay.
  if (frame.faceLandmarks?.length) {
    ctx.fillStyle = '#a78bfa';
    ctx.beginPath();
    const face = frame.faceLandmarks;
    for (const index of [468, 473]) {
      const lm = face[index];
      if (!lm) continue;
      const x = (mirror ? 1 - lm.x : lm.x) * width;
      const y = lm.y * height;
      ctx.moveTo(x + 2.2, y);
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  // Draw all 21 landmarks for each detected hand, including every finger segment.
  for (const hand of frame.hands ?? []) {
    const handLms = hand.landmarks;
    if (handLms.length < 21) continue;
    ctx.strokeStyle = hand.handedness === 'Left' ? '#f59e0b' : '#fb7185';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const p1 = handLms[a];
      const p2 = handLms[b];
      if (!p1 || !p2) continue;
      ctx.moveTo((mirror ? 1 - p1.x : p1.x) * width, p1.y * height);
      ctx.lineTo((mirror ? 1 - p2.x : p2.x) * width, p2.y * height);
    }
    ctx.stroke();

    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    for (const lm of handLms) {
      const x = (mirror ? 1 - lm.x : lm.x) * width;
      const y = lm.y * height;
      ctx.moveTo(x + 2, y);
      ctx.arc(x, y, 2, 0, Math.PI * 2);
    }
    ctx.fill();
  }
}
