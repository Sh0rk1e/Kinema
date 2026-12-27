import { PoseFrame, PoseLandmark } from './types';

type PointTrack = { point: PoseLandmark; velocity: PoseLandmark; time: number };

/** Bounded constant-velocity prediction for short detector gaps. */
export class LimbPredictor {
  private readonly tracks = new Map<string, PointTrack>();
  private readonly maxPredictionMs = 140;
  private lastFrame: PoseFrame | null = null;

  private remember(key: string, point: PoseLandmark, now: number): PoseLandmark {
    const previous = this.tracks.get(key);
    if (previous) {
      const dt = Math.max((now - previous.time) / 1000, 1 / 120);
      const blend = 0.35;
      previous.velocity.x = previous.velocity.x * (1 - blend) + ((point.x - previous.point.x) / dt) * blend;
      previous.velocity.y = previous.velocity.y * (1 - blend) + ((point.y - previous.point.y) / dt) * blend;
      previous.velocity.z = previous.velocity.z * (1 - blend) + ((point.z - previous.point.z) / dt) * blend;
      previous.point = { ...point };
      previous.time = now;
    } else {
      this.tracks.set(key, {
        point: { ...point },
        velocity: { x: 0, y: 0, z: 0, visibility: point.visibility ?? 1 },
        time: now,
      });
    }
    return { ...point };
  }

  private extrapolate(key: string, now: number): PoseLandmark | null {
    const track = this.tracks.get(key);
    if (!track) return null;
    const ageMs = now - track.time;
    if (ageMs > this.maxPredictionMs) return null;
    const dt = ageMs / 1000;
    return {
      x: track.point.x + track.velocity.x * dt,
      y: track.point.y + track.velocity.y * dt,
      z: track.point.z + track.velocity.z * dt,
      visibility: Math.max(0, (track.point.visibility ?? 1) * (1 - ageMs / this.maxPredictionMs)),
    };
  }

  private process(values: PoseLandmark[] | undefined, prefix: string, now: number) {
    const source = values ?? [];
    const result: PoseLandmark[] = [];
    let predicted = false;
    for (let i = 0; i < source.length; i++) {
      const point = source[i];
      // Face and hand landmarks do not expose visibility in all MediaPipe builds.
      const visible = (point?.visibility ?? 1) > 0.2;
      const next = visible
        ? this.remember(`${prefix}:${i}`, point, now)
        : this.extrapolate(`${prefix}:${i}`, now);
      result.push(next ?? point ?? { x: 0, y: 0, z: 0, visibility: 0 });
      predicted ||= !visible && Boolean(next);
    }
    return { values: result, predicted };
  }

  apply(frame: PoseFrame): PoseFrame {
    this.lastFrame = frame;
    const pose = this.process(frame.landmarks, 'pose', frame.timestamp);
    const world = this.process(frame.worldLandmarks, 'world', frame.timestamp);
    const face = frame.faceLandmarks
      ? this.process(frame.faceLandmarks, 'face', frame.timestamp)
      : undefined;
    let predicted = pose.predicted || world.predicted || Boolean(face?.predicted);
    const hands = frame.hands?.map((hand, handIndex) => {
      const image = this.process(hand.landmarks, `hand:${handIndex}`, frame.timestamp);
      const worldHand = this.process(hand.worldLandmarks, `hand-world:${handIndex}`, frame.timestamp);
      predicted ||= image.predicted || worldHand.predicted;
      return { ...hand, landmarks: image.values, worldLandmarks: worldHand.values };
    });
    return {
      ...frame,
      landmarks: pose.values,
      worldLandmarks: world.values,
      faceLandmarks: face?.values,
      hands,
      predicted,
    };
  }

  /** Returns a bounded extrapolation when the detector produced no pose this frame. */
  predictLast(timestamp: number): PoseFrame | null {
    if (!this.lastFrame) return null;
    const base = this.lastFrame;
    const hidden = (values: PoseLandmark[]) => values.map((point) => ({ ...point, visibility: 0 }));
    const pose = this.process(hidden(base.landmarks), 'pose', timestamp);
    const world = this.process(hidden(base.worldLandmarks), 'world', timestamp);
    return {
      ...base,
      timestamp,
      landmarks: pose.values,
      worldLandmarks: world.values,
      predicted: pose.predicted || world.predicted,
    };
  }

  clear(): void {
    this.tracks.clear();
    this.lastFrame = null;
  }
}
