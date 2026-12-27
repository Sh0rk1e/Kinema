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

export class BodyPoseTracker {
  private landmarker: PoseLandmarker | null = null;
  private faceLandmarker: FaceLandmarker | null = null;
  private handLandmarker: HandLandmarker | null = null;
  private initPromise: Promise<void> | null = null;
  private lastVideoTime = -1;
  private readonly predictor = new LimbPredictor();

  public async init(): Promise<void> {
    if (this.landmarker && this.faceLandmarker && this.handLandmarker) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(WASM_CDN);
      const createPose = (delegate: 'GPU' | 'CPU') => PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
      const createFace = (delegate: 'GPU' | 'CPU') => FaceLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numFaces: 1,
          minFaceDetectionConfidence: 0.45,
          minFacePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
      const createHands = (delegate: 'GPU' | 'CPU') => HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });

      // Pose is required; face and hands are independent enhancements.
      try { this.landmarker = await createPose('GPU'); }
      catch { this.landmarker = await createPose('CPU'); }
      try { this.faceLandmarker = await createFace('GPU'); }
      catch { try { this.faceLandmarker = await createFace('CPU'); } catch { this.faceLandmarker = null; } }
      try { this.handLandmarker = await createHands('GPU'); }
      catch { try { this.handLandmarker = await createHands('CPU'); } catch { this.handLandmarker = null; } }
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
    if (!result.landmarks?.length || !result.worldLandmarks?.length) {
      return this.predictor.predictLast(timestampMs);
    }

    let faceResult;
    let handResult;
    try { faceResult = this.faceLandmarker?.detectForVideo(source, timestampMs); } catch { faceResult = undefined; }
    try { handResult = this.handLandmarker?.detectForVideo(source, timestampMs); } catch { handResult = undefined; }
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
    this.predictor.clear();
  }

  public dispose(): void {
    this.landmarker?.close();
    this.faceLandmarker?.close();
    this.handLandmarker?.close();
    this.landmarker = null;
    this.faceLandmarker = null;
    this.handLandmarker = null;
    this.predictor.clear();
    this.initPromise = null;
  }
}
