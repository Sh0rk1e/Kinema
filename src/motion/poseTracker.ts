import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { PoseFrame } from './types';

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

export class BodyPoseTracker {
  private landmarker: PoseLandmarker | null = null;
  private initPromise: Promise<void> | null = null;
  private lastVideoTime = -1;

  public async init(): Promise<void> {
    if (this.landmarker) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(WASM_CDN);
      try {
        this.landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
      } catch {
        // Graceful fallback to CPU delegate if WebGL GPU delegate fails
        this.landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
      }
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  public detect(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    timestampMs: number
  ): PoseFrame | null {
    if (!this.landmarker) return null;
    if (source instanceof HTMLVideoElement) {
      if (source.readyState < 2) return null;
      if (source.currentTime === this.lastVideoTime) return null;
      this.lastVideoTime = source.currentTime;
    } else if (source instanceof HTMLImageElement) {
      if (!source.complete || source.naturalWidth === 0) return null;
    }

    const result = this.landmarker.detectForVideo(source, timestampMs);
    if (
      !result.landmarks ||
      result.landmarks.length === 0 ||
      !result.worldLandmarks ||
      result.worldLandmarks.length === 0
    ) {
      return null;
    }

    return {
      landmarks: result.landmarks[0],
      worldLandmarks: result.worldLandmarks[0],
      timestamp: timestampMs,
    };
  }

  public resetVideoTime(): void {
    this.lastVideoTime = -1;
  }

  public dispose(): void {
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
    this.initPromise = null;
  }
}
