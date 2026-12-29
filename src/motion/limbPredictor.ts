import { PoseFrame, PoseLandmark } from './types';

type PointTrack = { point: PoseLandmark; velocity: PoseLandmark; time: number };

/** Bounded constant-velocity prediction for short detector gaps. */
export class LimbPredictor {
  private readonly tracks = new Map<string, PointTrack>();
  private readonly maxPredictionMs = 140;
  private readonly maxVelocity = 12;
  private readonly maxPredictionDisplacement = 0.25;
  private lastFrame: PoseFrame | null = null;

  private isFinitePoint(point: PoseLandmark | undefined): point is PoseLandmark {
    return Boolean(point) && Number.isFinite(point!.x) && Number.isFinite(point!.y) && Number.isFinite(point!.z);
  }

  private remember(key: string, point: PoseLandmark, now: number): PoseLandmark {
    const previous = this.tracks.get(key);
    if (previous) {
      const elapsedMs = now - previous.time;
      if (elapsedMs > 0 && elapsedMs <= 250) {
        const dt = elapsedMs / 1000;
        const blend = 0.35;
        const clampVelocity = (value: number) => Math.max(-this.maxVelocity, Math.min(this.maxVelocity, value));
        previous.velocity.x = clampVelocity(previous.velocity.x * (1 - blend) + ((point.x - previous.point.x) / dt) * blend);
        previous.velocity.y = clampVelocity(previous.velocity.y * (1 - blend) + ((point.y - previous.point.y) / dt) * blend);
        previous.velocity.z = clampVelocity(previous.velocity.z * (1 - blend) + ((point.z - previous.point.z) / dt) * blend);
      } else {
        // A stalled, reversed, or long-gap timestamp must not create stale momentum.
        previous.velocity.x = 0;
        previous.velocity.y = 0;
        previous.velocity.z = 0;
      }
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
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > this.maxPredictionMs) return null;
    const dt = ageMs / 1000;
    const advance = (velocity: number) => Math.max(
      -this.maxPredictionDisplacement,
      Math.min(this.maxPredictionDisplacement, velocity * dt),
    );
    return {
      x: track.point.x + advance(track.velocity.x),
      y: track.point.y + advance(track.velocity.y),
      z: track.point.z + advance(track.velocity.z),
      visibility: Math.max(0, (track.point.visibility ?? 1) * (1 - ageMs / this.maxPredictionMs)),
      predicted: true,
    };
  }

  private process(values: PoseLandmark[] | undefined, prefix: string, now: number) {
    const source = values ?? [];
    const result: PoseLandmark[] = [];
    let predicted = false;
    for (let i = 0; i < source.length; i++) {
      const point = source[i];
      // Face and hand landmarks do not expose visibility in all MediaPipe builds.
      const valid = this.isFinitePoint(point);
      const observed = valid && !point.predicted;
      const visible = observed && Number.isFinite(point.visibility ?? 1) && (point.visibility ?? 1) > 0.2;
      const next = valid && observed && visible && Number.isFinite(now)
        ? this.remember(`${prefix}:${i}`, point, now)
        : Number.isFinite(now) ? this.extrapolate(`${prefix}:${i}`, now) : null;
      result.push(next ?? (valid ? point : undefined) ?? { x: 0, y: 0, z: 0, visibility: 0 });
      predicted ||= !visible && Boolean(next);
    }
    return { values: result, predicted };
  }

  apply(frame: PoseFrame): PoseFrame {
    const previousFrame = this.lastFrame;
    const pose = this.process(frame.landmarks, 'pose', frame.timestamp);
    const world = this.process(frame.worldLandmarks, 'world', frame.timestamp);
    // Face mesh has 478 landmarks; only eye/iris points are used, so pass it through
    // without allocating 478 Map entries and spread copies every frame.
    const faceLandmarks = frame.faceLandmarks ?? previousFrame?.faceLandmarks;
    let predicted = pose.predicted || world.predicted;
    const hands = (frame.hands ?? []).map((hand, handIndex) => {
      const handKey = hand.handedness === 'Unknown' ? `index:${handIndex}` : hand.handedness;
      const image = this.process(hand.landmarks, `hand:${handKey}`, frame.timestamp);
      const worldHand = this.process(hand.worldLandmarks, `hand-world:${handKey}`, frame.timestamp);
      predicted ||= image.predicted || worldHand.predicted;
      return { ...hand, landmarks: image.values, worldLandmarks: worldHand.values };
    });
    const seenHands = new Set(hands.map((hand, handIndex) =>
      hand.handedness === 'Unknown' ? `index:${handIndex}` : hand.handedness,
    ));
    for (const [previousIndex, hand] of (previousFrame?.hands ?? []).entries()) {
      const handKey = hand.handedness === 'Unknown' ? `index:${previousIndex}` : hand.handedness;
      if (seenHands.has(handKey)) continue;
      const image = this.process(hand.landmarks.map((point) => ({ ...point, visibility: 0 })), `hand:${handKey}`, frame.timestamp);
      const worldHand = this.process(hand.worldLandmarks.map((point) => ({ ...point, visibility: 0 })), `hand-world:${handKey}`, frame.timestamp);
      if (image.predicted || worldHand.predicted) {
        hands.push({ ...hand, landmarks: image.values, worldLandmarks: worldHand.values });
        predicted = true;
      }
    }
    const result: PoseFrame = {
      ...frame,
      landmarks: pose.values,
      worldLandmarks: world.values,
      faceLandmarks,
      hands: hands.length > 0 ? hands : undefined,
      predicted,
    };
    this.lastFrame = result;
    return result;
  }

  /** Returns a bounded extrapolation when the detector produced no pose this frame. */
  predictLast(timestamp: number): PoseFrame | null {
    if (!this.lastFrame) return null;
    const base = this.lastFrame;
    const hidden = (values: PoseLandmark[]) => values.map((point) => ({ ...point, visibility: 0 }));
    const pose = this.process(hidden(base.landmarks), 'pose', timestamp);
    const world = this.process(hidden(base.worldLandmarks), 'world', timestamp);
    let predicted = pose.predicted || world.predicted;
    const hands = (base.hands ?? []).flatMap((hand, handIndex) => {
      const handKey = hand.handedness === 'Unknown' ? `index:${handIndex}` : hand.handedness;
      const image = this.process(hidden(hand.landmarks), `hand:${handKey}`, timestamp);
      const worldHand = this.process(hidden(hand.worldLandmarks), `hand-world:${handKey}`, timestamp);
      predicted ||= image.predicted || worldHand.predicted;
      return image.predicted || worldHand.predicted
        ? [{ ...hand, landmarks: image.values, worldLandmarks: worldHand.values }]
        : [];
    });
    return {
      ...base,
      timestamp,
      landmarks: pose.values,
      worldLandmarks: world.values,
      faceLandmarks: base.faceLandmarks,
      hands: hands.length > 0 ? hands : undefined,
      predicted,
    };
  }

  clear(): void {
    this.tracks.clear();
    this.lastFrame = null;
  }
}
