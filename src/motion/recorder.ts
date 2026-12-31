import { MP, PoseFrame } from './types';

export interface RecordedFrame {
  t: number; // seconds from start
  landmarks: PoseFrame['landmarks'];
  worldLandmarks: PoseFrame['worldLandmarks'];
  rootPosition?: { x: number; y: number; z: number };
  rootYaw?: number;
}

export class MotionRecorder {
  private frames: RecordedFrame[] = [];
  private startMs = 0;
  private recording = false;

  public start(nowMs = performance.now()): void {
    this.frames = [];
    this.startMs = nowMs;
    this.recording = true;
  }

  public stop(): RecordedFrame[] {
    this.recording = false;
    return this.frames;
  }

  public isRecording(): boolean {
    return this.recording;
  }

  public getFrameCount(): number {
    return this.frames.length;
  }

  public getDurationSec(): number {
    if (this.frames.length === 0) return 0;
    return this.frames[this.frames.length - 1].t;
  }

  public push(frame: PoseFrame, nowMs = performance.now()): void {
    if (!this.recording || !frame.worldLandmarks?.length) return;
    const t = Math.max(0, (nowMs - this.startMs) / 1000);
    // Compact snapshot
    this.frames.push({
      t,
      landmarks: frame.landmarks.map((lm) => ({
        x: +lm.x.toFixed(4),
        y: +lm.y.toFixed(4),
        z: +lm.z.toFixed(4),
        visibility: lm.visibility !== undefined ? +lm.visibility.toFixed(3) : undefined,
      })),
      worldLandmarks: frame.worldLandmarks.map((lm) => ({
        x: +lm.x.toFixed(4),
        y: +lm.y.toFixed(4),
        z: +lm.z.toFixed(4),
        visibility: lm.visibility !== undefined ? +lm.visibility.toFixed(3) : undefined,
      })),
      rootPosition: frame.rootPosition ? { ...frame.rootPosition } : undefined,
      rootYaw: frame.rootYaw,
    });
  }

  public clear(): void {
    this.frames = [];
    this.recording = false;
  }
}

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportRecordingJSON(frames: RecordedFrame[], modelName: string): void {
  const payload = {
    format: 'kinema-motion-v1',
    model: modelName,
    frameCount: frames.length,
    durationSec: frames.length > 0 ? frames[frames.length - 1].t : 0,
    frames,
  };
  triggerDownload(
    `kinema-motion-${Date.now()}.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  );
}

function dirToEulerDeg(
  dx: number,
  dy: number,
  dz: number
): [number, number, number] {
  const len = Math.hypot(dx, dy, dz) || 1;
  const nx = dx / len;
  const ny = dy / len;
  const nz = dz / len;
  const rx = (Math.asin(Math.max(-1, Math.min(1, ny))) * 180) / Math.PI;
  const ry = (Math.atan2(nx, nz) * 180) / Math.PI;
  return [rx, ry, 0];
}

/**
 * Exports a clean, Blender/Unity/Godot-compatible BVH skeleton motion file.
 */
export function exportRecordingBVH(frames: RecordedFrame[]): void {
  if (frames.length === 0) return;
  const avgDt =
    frames.length > 1
      ? frames[frames.length - 1].t / (frames.length - 1)
      : 1 / 30;

  const header = [
    'HIERARCHY',
    'ROOT Hips',
    '{',
    '  OFFSET 0.00 96.00 0.00',
    '  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation',
    '  JOINT Chest',
    '  {',
    '    OFFSET 0.00 30.00 0.00',
    '    CHANNELS 3 Zrotation Xrotation Yrotation',
    '    JOINT Head',
    '    {',
    '      OFFSET 0.00 30.00 0.00',
    '      CHANNELS 3 Zrotation Xrotation Yrotation',
    '      End Site',
    '      {',
    '        OFFSET 0.00 20.00 0.00',
    '      }',
    '    }',
    '    JOINT LeftUpperArm',
    '    {',
    '      OFFSET 18.00 22.00 0.00',
    '      CHANNELS 3 Zrotation Xrotation Yrotation',
    '      JOINT LeftLowerArm',
    '      {',
    '        OFFSET 28.00 0.00 0.00',
    '        CHANNELS 3 Zrotation Xrotation Yrotation',
    '        End Site',
    '        {',
    '          OFFSET 25.00 0.00 0.00',
    '        }',
    '      }',
    '    }',
    '    JOINT RightUpperArm',
    '    {',
    '      OFFSET -18.00 22.00 0.00',
    '      CHANNELS 3 Zrotation Xrotation Yrotation',
    '      JOINT RightLowerArm',
    '      {',
    '        OFFSET -28.00 0.00 0.00',
    '        CHANNELS 3 Zrotation Xrotation Yrotation',
    '        End Site',
    '        {',
    '          OFFSET -25.00 0.00 0.00',
    '        }',
    '      }',
    '    }',
    '  }',
    '  JOINT LeftUpperLeg',
    '  {',
    '    OFFSET 10.00 0.00 0.00',
    '    CHANNELS 3 Zrotation Xrotation Yrotation',
    '    JOINT LeftLowerLeg',
    '    {',
    '      OFFSET 0.00 -42.00 0.00',
    '      CHANNELS 3 Zrotation Xrotation Yrotation',
    '      End Site',
    '      {',
    '        OFFSET 0.00 -42.00 0.00',
    '      }',
    '    }',
    '  }',
    '  JOINT RightUpperLeg',
    '  {',
    '    OFFSET -10.00 0.00 0.00',
    '    CHANNELS 3 Zrotation Xrotation Yrotation',
    '    JOINT RightLowerLeg',
    '    {',
    '      OFFSET 0.00 -42.00 0.00',
    '      CHANNELS 3 Zrotation Xrotation Yrotation',
    '      End Site',
    '      {',
    '        OFFSET 0.00 -42.00 0.00',
    '      }',
    '    }',
    '  }',
    '}',
    'MOTION',
    `Frames: ${frames.length}`,
    `Frame Time: ${Math.max(avgDt, 0.008).toFixed(6)}`,
  ];

  const rows: string[] = [];
  for (const f of frames) {
    const w = f.worldLandmarks;
    const rp = f.rootPosition ?? { x: 0, y: 0, z: 0 };
    const pt = (i: number) => ({
      x: -(w[i]?.x ?? 0),
      y: -(w[i]?.y ?? 0),
      z: -(w[i]?.z ?? 0),
    });
    const seg = (a: number, b: number): [number, number, number] => {
      const pa = pt(a);
      const pb = pt(b);
      return dirToEulerDeg(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
    };
    const [cx, cy] = seg(MP.LEFT_HIP, MP.LEFT_SHOULDER);
    const [hx, hy] = seg(MP.LEFT_SHOULDER, MP.NOSE);
    const [luax, luay] = seg(MP.LEFT_SHOULDER, MP.LEFT_ELBOW);
    const [llax, llay] = seg(MP.LEFT_ELBOW, MP.LEFT_WRIST);
    const [ruax, ruay] = seg(MP.RIGHT_SHOULDER, MP.RIGHT_ELBOW);
    const [rlax, rlay] = seg(MP.RIGHT_ELBOW, MP.RIGHT_WRIST);
    const [lulx, luly] = seg(MP.LEFT_HIP, MP.LEFT_KNEE);
    const [lllx, llly] = seg(MP.LEFT_KNEE, MP.LEFT_ANKLE);
    const [rulx, ruly] = seg(MP.RIGHT_HIP, MP.RIGHT_KNEE);
    const [rllx, rlly] = seg(MP.RIGHT_KNEE, MP.RIGHT_ANKLE);

    const values = [
      rp.x * 100,
      96 + rp.y * 100,
      rp.z * 100,
      0,
      0,
      ((f.rootYaw ?? 0) * 180) / Math.PI,
      0,
      cx,
      cy,
      0,
      hx,
      hy,
      0,
      luax,
      luay,
      0,
      llax,
      llay,
      0,
      ruax,
      ruay,
      0,
      rlax,
      rlay,
      0,
      lulx,
      luly,
      0,
      lllx,
      llly,
      0,
      rulx,
      ruly,
      0,
      rllx,
      rlly,
    ];
    rows.push(values.map((v) => v.toFixed(2)).join(' '));
  }

  triggerDownload(
    `kinema-motion-${Date.now()}.bvh`,
    header.concat(rows).join('\n'),
    'text/plain'
  );
}
