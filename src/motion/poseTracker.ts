import {
  FaceLandmarker,
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
} from '@mediapipe/tasks-vision';
import { LimbPredictor } from './limbPredictor';
import { HandTrack, PoseFrame } from './types';

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export interface PoseTrackerOptions {
  enableFace?: boolean;
  enableHands?: boolean;
  maxFps?: number;
  maxInputWidth?: number;
  preferCpu?: boolean;
}

export class BodyPoseTracker {
  private vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
  private landmarker: PoseLandmarker | null = null;
  private faceLandmarker: FaceLandmarker | null = null;
  private handLandmarker: HandLandmarker | null = null;
  private initPromise: Promise<void> | null = null;
  private faceInitPromise: Promise<void> | null = null;
  private handInitPromise: Promise<void> | null = null;
  private lastVideoTime = -1;
  private lastTimestampMs = -1;
  private lastDetectMs = -1;
  private activeDelegate: 'GPU' | 'CPU' = 'GPU';
  private frameParity = 0;
  private offscreenCanvas: HTMLCanvasElement | null = null;
  private offscreenCtx: CanvasRenderingContext2D | null = null;
  private readonly predictor = new LimbPredictor();

  private async ensureVision() {
    if (!this.vision) {
      this.vision = await FilesetResolver.forVisionTasks(WASM_CDN);
    }
    return this.vision;
  }

  public async init(preferCpu = false): Promise<void> {
    if (this.landmarker) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const vision = await this.ensureVision();
      const createPose = (delegate: 'GPU' | 'CPU') =>
        PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });

      // Pose is required; face and hands are loaded lazily only when enabled.
      if (preferCpu) {
        this.landmarker = await createPose('CPU');
        this.activeDelegate = 'CPU';
      } else {
        try {
          this.landmarker = await createPose('GPU');
          this.activeDelegate = 'GPU';
        } catch {
          this.landmarker = await createPose('CPU');
          this.activeDelegate = 'CPU';
        }
      }
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  private ensureFaceLandmarker(): void {
    if (this.faceLandmarker || this.faceInitPromise) return;
    this.faceInitPromise = (async () => {
      const vision = await this.ensureVision();
      const createFace = (delegate: 'GPU' | 'CPU') =>
        FaceLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numFaces: 1,
          minFaceDetectionConfidence: 0.45,
          minFacePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
      try {
        this.faceLandmarker = await createFace(this.activeDelegate);
      } catch {
        try {
          this.faceLandmarker = await createFace(this.activeDelegate === 'GPU' ? 'CPU' : 'GPU');
        } catch {
          this.faceLandmarker = null;
        }
      }
    })();
  }

  private ensureHandLandmarker(): void {
    if (this.handLandmarker || this.handInitPromise) return;
    this.handInitPromise = (async () => {
      const vision = await this.ensureVision();
      const createHands = (delegate: 'GPU' | 'CPU') =>
        HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
      try {
        this.handLandmarker = await createHands(this.activeDelegate);
      } catch {
        try {
          this.handLandmarker = await createHands(this.activeDelegate === 'GPU' ? 'CPU' : 'GPU');
        } catch {
          this.handLandmarker = null;
        }
      }
    })();
  }

  private getDetectionSource(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    maxInputWidth: number
  ): HTMLVideoElement | HTMLImageElement | HTMLCanvasElement {
    let srcW = 0;
    let srcH = 0;
    if (source instanceof HTMLVideoElement) {
      srcW = source.videoWidth;
      srcH = source.videoHeight;
    } else if (source instanceof HTMLImageElement) {
      srcW = source.naturalWidth;
      srcH = source.naturalHeight;
    } else {
      srcW = source.width;
      srcH = source.height;
    }

    if (srcW <= 0 || srcH <= 0 || srcW <= maxInputWidth) {
      return source;
    }

    const scale = maxInputWidth / srcW;
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    if (!this.offscreenCanvas) {
      this.offscreenCanvas = document.createElement('canvas');
      this.offscreenCtx = this.offscreenCanvas.getContext('2d', {
        alpha: false,
        desynchronized: true,
      });
    }
    if (this.offscreenCanvas.width !== dstW || this.offscreenCanvas.height !== dstH) {
      this.offscreenCanvas.width = dstW;
      this.offscreenCanvas.height = dstH;
    }
    if (!this.offscreenCtx) return source;
    this.offscreenCtx.drawImage(source, 0, 0, dstW, dstH);
    return this.offscreenCanvas;
  }

  public detect(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    timestampMs: number,
    options: PoseTrackerOptions = {}
  ): PoseFrame | null {
    if (!this.landmarker) return null;
    if (!Number.isFinite(timestampMs) || timestampMs <= this.lastTimestampMs) return null;

    const maxFps = options.maxFps ?? 30;
    const minIntervalMs = maxFps > 0 ? 1000 / maxFps : 0;
    if (this.lastDetectMs >= 0 && timestampMs - this.lastDetectMs < minIntervalMs) {
      return null;
    }

    if (source instanceof HTMLVideoElement) {
      if (source.readyState < 2) return null;
      if (source.currentTime === this.lastVideoTime) return null;
    } else if (source instanceof HTMLImageElement) {
      if (!source.complete || source.naturalWidth === 0) return null;
    }

    const enableFace = Boolean(options.enableFace);
    const enableHands = Boolean(options.enableHands);
    if (enableFace) this.ensureFaceLandmarker();
    if (enableHands) this.ensureHandLandmarker();

    const maxInputWidth = options.maxInputWidth ?? 480;
    const input = this.getDetectionSource(source, maxInputWidth);

    const result = this.landmarker.detectForVideo(input, timestampMs);
    this.lastTimestampMs = timestampMs;
    this.lastDetectMs = timestampMs;
    if (source instanceof HTMLVideoElement) this.lastVideoTime = source.currentTime;

    this.frameParity = (this.frameParity + 1) & 1;

    // Face and hands are opt-in independent detectors.
    // Alternate them across frames when both are enabled to halve per-frame ML cost.
    const runFace = enableFace && this.faceLandmarker && (!enableHands || this.frameParity === 0);
    const runHands = enableHands && this.handLandmarker && (!enableFace || this.frameParity === 1);

    let faceResult;
    let handResult;
    if (runFace) {
      try {
        faceResult = this.faceLandmarker!.detectForVideo(input, timestampMs);
      } catch {
        faceResult = undefined;
      }
    }
    if (runHands) {
      try {
        handResult = this.handLandmarker!.detectForVideo(input, timestampMs);
      } catch {
        handResult = undefined;
      }
    }

    const hands: HandTrack[] | undefined = handResult?.landmarks.map((landmarks, index) => {
      const category = handResult.handednesses[index]?.[0];
      const handedness = category?.categoryName;
      return {
        handedness: handedness === 'Left' || handedness === 'Right' ? handedness : 'Unknown',
        landmarks,
        worldLandmarks: handResult.worldLandmarks[index] ?? [],
        confidence: category?.score ?? 0,
      };
    });

    if (!result.landmarks?.length || !result.worldLandmarks?.length) {
      const predicted = this.predictor.predictLast(timestampMs);
      return predicted
        ? this.predictor.apply({
            ...predicted,
            faceLandmarks: faceResult?.faceLandmarks[0],
            hands,
          })
        : null;
    }

    return this.predictor.apply({
      landmarks: result.landmarks[0],
      worldLandmarks: result.worldLandmarks[0],
      timestamp: timestampMs,
      faceLandmarks: faceResult?.faceLandmarks[0],
      hands,
    });
  }

  public resetVideoTime(): void {
    this.lastVideoTime = -1;
    this.lastTimestampMs = -1;
    this.lastDetectMs = -1;
    this.predictor.clear();
  }

  public dispose(): void {
    this.landmarker?.close();
    this.faceLandmarker?.close();
    this.handLandmarker?.close();
    this.landmarker = null;
    this.faceLandmarker = null;
    this.handLandmarker = null;
    this.vision = null;
    this.lastVideoTime = -1;
    this.lastTimestampMs = -1;
    this.lastDetectMs = -1;
    this.offscreenCanvas = null;
    this.offscreenCtx = null;
    this.predictor.clear();
    this.initPromise = null;
    this.faceInitPromise = null;
    this.handInitPromise = null;
  }
}
