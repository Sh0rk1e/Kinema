import * as THREE from 'three';
import { POSE_CONNECTIONS, PoseFrame } from '../motion/types';
import { landmarkToThree } from '../motion/retargeter';

/**
 * 3D floating MediaPipe landmark skeleton placed beside the avatar so the user
 * can visually compare raw tracked landmarks against the retargeted 3D model.
 */
export class Skeleton3DOverlay {
  public readonly group = new THREE.Group();
  private jointMeshes: THREE.Mesh[] = [];
  private lineSegments: THREE.LineSegments;
  private linePositions: Float32Array;
  private tmpVec = new THREE.Vector3();

  constructor() {
    this.group.name = 'TrackedSkeleton3D';
    // Position slightly to the left of the character for clear side-by-side comparison
    this.group.position.set(-1.35, 0.96, 0);

    const jointGeo = new THREE.SphereGeometry(0.022, 10, 8);
    const jointMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const handMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });

    for (let i = 0; i < 33; i++) {
      const isExtremity = i >= 15 && i <= 22;
      const m = new THREE.Mesh(jointGeo, isExtremity ? handMat : jointMat);
      this.group.add(m);
      this.jointMeshes.push(m);
    }

    this.linePositions = new Float32Array(POSE_CONNECTIONS.length * 2 * 3);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
    });
    this.lineSegments = new THREE.LineSegments(lineGeo, lineMat);
    this.group.add(this.lineSegments);
  }

  public update(frame: PoseFrame | null, mirror: boolean, threshold: number): void {
    if (!frame || !frame.worldLandmarks || frame.worldLandmarks.length < 33) {
      this.group.visible = false;
      return;
    }

    const w = frame.worldLandmarks;
    for (let i = 0; i < 33; i++) {
      const lm = w[i];
      const mesh = this.jointMeshes[i];
      const visible = (lm.visibility ?? 1) >= threshold;
      mesh.visible = visible;
      if (visible) {
        landmarkToThree(lm, mirror, this.tmpVec);
        mesh.position.copy(this.tmpVec);
      }
    }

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
        // Collapse segment if either joint is below threshold
        for (let k = 0; k < 6; k++) this.linePositions[ptr++] = 0;
      }
    }
    const attr = this.lineSegments.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
  }

  public dispose(): void {
    this.jointMeshes.forEach((m) => {
      m.geometry.dispose();
    });
    this.lineSegments.geometry.dispose();
    (this.lineSegments.material as THREE.Material).dispose();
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

  // Draw landmark joints
  for (let i = 0; i < 33; i++) {
    if ((lms[i].visibility ?? 1) < threshold) continue;
    const x = px(i);
    const y = py(i);
    const isHandOrFoot = i >= 15 && i <= 32;
    ctx.beginPath();
    ctx.arc(x, y, isHandOrFoot ? 2.6 : 3.2, 0, Math.PI * 2);
    ctx.fillStyle = isHandOrFoot ? '#f59e0b' : '#e0f2fe';
    ctx.fill();
  }
}
