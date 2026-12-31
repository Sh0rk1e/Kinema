import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Camera,
  ChevronRight,
  Crosshair,
  Film,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sliders,
  Smartphone,
  Sparkles,
  SwitchCamera,
  Upload,
  Video,
  AlertCircle,
  Bone,
  Circle,
  Download,
  Eye,
  EyeOff,
  FileJson,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import { Viewport3D, Viewport3DHandle } from './components/Viewport3D';
import { ViewportHUD } from './components/ViewportHUD';
import {
  BoneMapping,
  DemoMotionId,
  HUMANOID_BONE_KEYS,
  HUMANOID_BONE_LABELS,
  ALL_RIG_BONE_KEYS,
  FINGER_BONE_KEYS,
  FingerBoneKey,
  HumanoidBoneKey,
  InputSourceMode,
  PoseFrame,
  RetargetSettings,
  TrackingStats,
} from './motion/types';
import { DEMO_MOTION_PRESETS, generateDemoPoseFrame } from './motion/demoMotions';
import { loadSavedBoneMapping, saveBoneMapping } from './motion/boneMapper';
import {
  MotionRecorder,
  RecordedFrame,
  exportRecordingBVH,
  exportRecordingJSON,
} from './motion/recorder';
import {
  CameraPoseSample,
  CameraSlotConfig,
  estimateRelativeCameraAngleDeg,
  fusePoseFrames,
  lerpAngleDeg,
} from './motion/poseFusion';
import type { BodyPoseTracker } from './motion/poseTracker';
import { computePoseQuality } from './motion/retargeter';
import { drawPoseOverlay2D } from './scene/skeletonOverlay';

type InspectorTab = 'model' | 'retarget' | 'bones' | 'motion';

const DEFAULT_SETTINGS: RetargetSettings = {
  mirror: true,
  rootMotion: true,
  lowerBody: true,
  followCamera: false,
  enableFaceTracking: false,
  enableHandTracking: false,
  lowSpecMode: false,
  trackingMaxFps: 24,
  smoothing: 0.58,
  confidenceThreshold: 0.45,
  motionScale: 1.0,
  armDepthScale: 1.0,
  hipOffsetY: 0,
  showBones: false,
  showLandmarks3D: true,
  showFloor: true,
  meshOpacity: 1.0,
  modelType: 'builtin',
  builtInModel: 'cyber',
};

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function ToggleRow({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string;
  desc?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div
      className="toggle-row"
      role="switch"
      aria-checked={checked}
      tabIndex={0}
      onClick={() => onChange(!checked)}
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          onChange(!checked);
        }
      }}
    >
      <div className="toggle-text">
        <span className="toggle-title">{title}</span>
        {desc && <span className="toggle-desc">{desc}</span>}
      </div>
      <div className={`switch ${checked ? 'on' : ''}`}>
        <div className="switch-knob" />
      </div>
    </div>
  );
}

function ExtraCameraPreview({
  stream,
  streamUrl,
  sourceType,
  label,
  slotId,
  registerCanvas,
}: {
  stream: MediaStream | undefined;
  streamUrl?: string;
  sourceType: 'device' | 'stream';
  label: string;
  slotId: string;
  registerCanvas: (id: string, canvas: HTMLCanvasElement | null) => void;
}) {
  const previewVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = previewVideoRef.current;
    if (!el || sourceType !== 'device') return;
    if (stream && el.srcObject !== stream) {
      el.srcObject = stream;
      el.play().catch(() => {});
    } else if (!stream) {
      el.srcObject = null;
    }
  }, [stream, sourceType]);

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        aspectRatio: '4 / 3',
        borderRadius: 'var(--radius-sm)',
        overflow: 'hidden',
        background: '#06080d',
        border: '1px solid var(--border-subtle)',
      }}
    >
      {sourceType === 'stream' ? (
        streamUrl ? (
          <img
            src={streamUrl}
            crossOrigin="anonymous"
            alt={`${label} preview`}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        ) : null
      ) : (
        <video
          ref={previewVideoRef}
          playsInline
          muted
          autoPlay
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      )}
      <canvas
        ref={(el) => registerCanvas(slotId, el)}
        width={240}
        height={180}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      />
    </div>
  );
}

export default function App() {
  const [settings, setSettings] = useState<RetargetSettings>(DEFAULT_SETTINGS);
  const [sourceMode, setSourceMode] = useState<InputSourceMode>('demo');
  const [demoMotion, setDemoMotion] = useState<DemoMotionId>('wave');
  const [demoSpeed, setDemoSpeed] = useState(1.0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(
    () => typeof window === 'undefined' || window.innerWidth > 820
  );
  const [activeTab, setActiveTab] = useState<InspectorTab>('model');
  const [pipMinimized, setPipMinimized] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordedFrames, setRecordedFrames] = useState<RecordedFrame[]>([]);
  const [recordingInfo, setRecordingInfo] = useState({ count: 0, duration: 0 });

  const [modelName, setModelName] = useState('Cyber Mannequin');
  const [boneNames, setBoneNames] = useState<string[]>([]);
  const [boneMapping, setBoneMapping] = useState<BoneMapping>({});
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoName, setVideoName] = useState<string>('');
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoTime, setVideoTime] = useState(0);

  // Android / iPhone camera & stream state
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [phoneStreamInput, setPhoneStreamInput] = useState<string>('');
  const [activePhoneStream, setActivePhoneStream] = useState<string>('');
  const [phoneStreamActive, setPhoneStreamActive] = useState(false);

  // Multi-camera fusion state (primary camera angle + optional secondary cameras)
  const [primaryCamAngle, setPrimaryCamAngle] = useState(0);
  const [extraCameras, setExtraCameras] = useState<CameraSlotConfig[]>([]);
  const [extraCamStatus, setExtraCamStatus] = useState<
    Record<
      string,
      { status: 'idle' | 'loading' | 'live' | 'error'; joints: number; detectedAngle?: number }
    >
  >({});
  const [hiddenExtraPreviews, setHiddenExtraPreviews] = useState<Record<string, boolean>>({});

  const [stats, setStats] = useState<TrackingStats>({
    fps: 0,
    confidence: 0,
    visibleJoints: 0,
    totalJoints: 33,
    modelStatus: 'idle',
    trackingActive: false,
  });

  const viewportRef = useRef<Viewport3DHandle>(null);
  const latestPoseRef = useRef<PoseFrame | null>(null);
  const rootPosRef = useRef({ x: 0, y: 0, z: 0 });
  const [rootPosHUD, setRootPosHUD] = useState({ x: 0, y: 0, z: 0 });
  const videoRef = useRef<HTMLVideoElement>(null);
  const phoneImgRef = useRef<HTMLImageElement>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement>(null);
  const pipCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const trackerRef = useRef<BodyPoseTracker | null>(null);
  const trackerModulePromiseRef = useRef<Promise<typeof import('./motion/poseTracker')> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const extraStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const extraVideosRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const extraImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const extraTrackersRef = useRef<Map<string, BodyPoseTracker>>(new Map());
  const extraLatestPosesRef = useRef<Map<string, PoseFrame>>(new Map());
  const extraAutoAnglesRef = useRef<Map<string, number>>(new Map());
  const extraCanvasesRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const extraCtxsRef = useRef<Map<string, CanvasRenderingContext2D>>(new Map());
  const primaryCamAngleRef = useRef(primaryCamAngle);
  primaryCamAngleRef.current = primaryCamAngle;
  const extraCamerasRef = useRef(extraCameras);
  extraCamerasRef.current = extraCameras;
  const cameraRequestRef = useRef(0);
  const modelInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const mappingInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef(new MotionRecorder());

  const sourceModeRef = useRef(sourceMode);
  sourceModeRef.current = sourceMode;
  const demoMotionRef = useRef(demoMotion);
  demoMotionRef.current = demoMotion;
  const demoSpeedRef = useRef(demoSpeed);
  demoSpeedRef.current = demoSpeed;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const phoneStreamActiveRef = useRef(phoneStreamActive);
  phoneStreamActiveRef.current = phoneStreamActive;

  const updateSetting = <K extends keyof RetargetSettings>(
    key: K,
    value: RetargetSettings[K]
  ) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const refreshVideoDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === 'videoinput');
      setVideoDevices(cams);
    } catch {
      // Ignore permission/enumeration errors gracefully
    }
  }, []);

  const stopExtraCamera = useCallback((id: string) => {
    const stream = extraStreamsRef.current.get(id);
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      extraStreamsRef.current.delete(id);
    }
    const video = extraVideosRef.current.get(id);
    if (video) {
      video.srcObject = null;
      extraVideosRef.current.delete(id);
    }
    const img = extraImagesRef.current.get(id);
    if (img) {
      img.src = '';
      extraImagesRef.current.delete(id);
    }
    const tracker = extraTrackersRef.current.get(id);
    if (tracker) {
      tracker.dispose();
      extraTrackersRef.current.delete(id);
    }
    extraLatestPosesRef.current.delete(id);
    extraAutoAnglesRef.current.delete(id);
    extraCanvasesRef.current.delete(id);
    extraCtxsRef.current.delete(id);
  }, []);

  const registerExtraCanvas = useCallback((id: string, canvas: HTMLCanvasElement | null) => {
    if (canvas) {
      extraCanvasesRef.current.set(id, canvas);
      const ctx = canvas.getContext('2d');
      if (ctx) extraCtxsRef.current.set(id, ctx);
    } else {
      extraCanvasesRef.current.delete(id);
      extraCtxsRef.current.delete(id);
    }
  }, []);

  const stopAllExtraCameras = useCallback(() => {
    const ids = new Set<string>([
      ...extraStreamsRef.current.keys(),
      ...extraImagesRef.current.keys(),
      ...extraTrackersRef.current.keys(),
    ]);
    ids.forEach((id) => stopExtraCamera(id));
    extraTrackersRef.current.forEach((t) => t.dispose());
    extraTrackersRef.current.clear();
    extraLatestPosesRef.current.clear();
  }, [stopExtraCamera]);

  const startExtraCamera = useCallback(
    async (slot: CameraSlotConfig) => {
      const modeType = slot.sourceType ?? 'device';
      if (!slot.enabled) {
        stopExtraCamera(slot.id);
        setExtraCamStatus((prev) => ({ ...prev, [slot.id]: { status: 'idle', joints: 0 } }));
        return;
      }

      if (modeType === 'stream') {
        const url = (slot.streamUrl ?? '').trim();
        if (!url) {
          stopExtraCamera(slot.id);
          setExtraCamStatus((prev) => ({ ...prev, [slot.id]: { status: 'idle', joints: 0 } }));
          return;
        }
        if (window.location.protocol === 'https:' && /^http:\/\//i.test(url)) {
          setErrorBanner(
            'Blocked by browser (Mixed Content): an http:// phone stream cannot load on an https:// page. Use a virtual webcam (Iriun / Camo / DroidCam) or run Kinema locally via http://localhost:5173.'
          );
        }
        stopExtraCamera(slot.id);
        setExtraCamStatus((prev) => ({ ...prev, [slot.id]: { status: 'loading', joints: 0 } }));
        try {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.src = url;
          img.onerror = () => {
            setExtraCamStatus((prev) => ({ ...prev, [slot.id]: { status: 'error', joints: 0 } }));
          };
          trackerModulePromiseRef.current ??= import('./motion/poseTracker');
          const { BodyPoseTracker: Tracker } = await trackerModulePromiseRef.current;
          const tracker = new Tracker();
          await tracker.init(settingsRef.current.lowSpecMode);
          extraImagesRef.current.set(slot.id, img);
          extraTrackersRef.current.set(slot.id, tracker);
          setExtraCamStatus((prev) => ({ ...prev, [slot.id]: { status: 'live', joints: 0 } }));
        } catch {
          stopExtraCamera(slot.id);
          setExtraCamStatus((prev) => ({ ...prev, [slot.id]: { status: 'error', joints: 0 } }));
        }
        return;
      }

      if (!slot.deviceId) {
        stopExtraCamera(slot.id);
        setExtraCamStatus((prev) => ({ ...prev, [slot.id]: { status: 'idle', joints: 0 } }));
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) return;

      stopExtraCamera(slot.id);
      setExtraCamStatus((prev) => ({ ...prev, [slot.id]: { status: 'loading', joints: 0 } }));

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: { exact: slot.deviceId },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });
        const video = document.createElement('video');
        video.playsInline = true;
        video.muted = true;
        video.srcObject = stream;
        await video.play();

        trackerModulePromiseRef.current ??= import('./motion/poseTracker');
        const { BodyPoseTracker: Tracker } = await trackerModulePromiseRef.current;
        const tracker = new Tracker();
        await tracker.init(settingsRef.current.lowSpecMode);

        extraStreamsRef.current.set(slot.id, stream);
        extraVideosRef.current.set(slot.id, video);
        extraTrackersRef.current.set(slot.id, tracker);
        setExtraCamStatus((prev) => ({ ...prev, [slot.id]: { status: 'live', joints: 0 } }));
      } catch {
        stopExtraCamera(slot.id);
        setExtraCamStatus((prev) => ({ ...prev, [slot.id]: { status: 'error', joints: 0 } }));
      }
    },
    [stopExtraCamera]
  );

  const addExtraCamera = useCallback(async (sourceType: 'device' | 'stream' = 'device') => {
    await refreshVideoDevices();
    const id = `cam-${Date.now()}`;
    const usedIds = new Set(extraCamerasRef.current.map((c) => c.deviceId));
    const defaultAngle = extraCamerasRef.current.length === 0 ? 90 : extraCamerasRef.current.length === 1 ? -90 : 180;
    const candidate = sourceType === 'device'
      ? videoDevices.find((d) => d.deviceId && d.deviceId !== selectedDeviceId && !usedIds.has(d.deviceId))
      : undefined;
    const slot: CameraSlotConfig = {
      id,
      label: sourceType === 'stream'
        ? `Phone ${extraCamerasRef.current.length + 2}`
        : `Cam ${extraCamerasRef.current.length + 2}`,
      sourceType,
      deviceId: candidate?.deviceId ?? '',
      streamUrl: '',
      autoAngle: true,
      angleDeg: defaultAngle,
      enabled: true,
    };
    setExtraCameras((prev) => [...prev, slot]);
    if (sourceType === 'device' && slot.deviceId) {
      await startExtraCamera(slot);
    }
  }, [refreshVideoDevices, selectedDeviceId, startExtraCamera, videoDevices]);

  const stopWebcamStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current && videoRef.current.srcObject) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const ensureTrackerReady = useCallback(async () => {
    setStats((prev) => ({ ...prev, modelStatus: 'loading' }));
    try {
      if (!trackerRef.current) {
        trackerModulePromiseRef.current ??= import('./motion/poseTracker');
        const { BodyPoseTracker: Tracker } = await trackerModulePromiseRef.current;
        trackerRef.current ??= new Tracker();
      }
      await trackerRef.current.init(settingsRef.current.lowSpecMode);
      setStats((prev) => ({ ...prev, modelStatus: 'ready', errorMessage: undefined }));
      return true;
    } catch (err) {
      if (!trackerRef.current) trackerModulePromiseRef.current = null;
      const msg =
        err instanceof Error
          ? `Pose model failed to load: ${err.message}`
          : 'Could not initialize MediaPipe PoseLandmarker.';
      setStats((prev) => ({ ...prev, modelStatus: 'error', errorMessage: msg }));
      setErrorBanner(msg);
      return false;
    }
  }, []);

  const startWebcam = useCallback(
    async (opts?: { deviceId?: string; facing?: 'user' | 'environment' }) => {
      const requestId = ++cameraRequestRef.current;
      setErrorBanner(null);
      setPhoneStreamActive(false);
      stopWebcamStream();
      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorBanner(
          'Camera API requires HTTPS or localhost. On Android/iPhone, use the HTTPS URL or stream via Phone mode.'
        );
        return;
      }
      const targetDeviceId = opts?.deviceId ?? selectedDeviceId;
      const targetFacing = opts?.facing ?? facingMode;
      const videoConstraint: MediaTrackConstraints = targetDeviceId
        ? {
            deviceId: { exact: targetDeviceId },
            width: { ideal: 640 },
            height: { ideal: 480 },
          }
        : {
            facingMode: { ideal: targetFacing },
            width: { ideal: 640 },
            height: { ideal: 480 },
          };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: false,
        });
        if (requestId !== cameraRequestRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.src = '';
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        trackerRef.current?.resetVideoTime();
        await refreshVideoDevices();
        await ensureTrackerReady();
      } catch (err) {
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access in your browser, or use Demo / Video mode.'
            : 'Could not access the selected camera. Check connection or try another device.';
        setErrorBanner(msg);
        setStats((prev) => ({ ...prev, trackingActive: false }));
      }
    },
    [ensureTrackerReady, facingMode, refreshVideoDevices, selectedDeviceId, stopWebcamStream]
  );

  const connectPhoneStream = useCallback(
    async (rawUrl: string) => {
      const url = rawUrl.trim();
      if (!url) {
        setErrorBanner('Enter your Android/iPhone stream URL (e.g. http://192.168.1.25:8080/video).');
        return;
      }
      setErrorBanner(null);
      stopWebcamStream();
      setActivePhoneStream(url);
      setPhoneStreamActive(true);
      trackerRef.current?.resetVideoTime();
      await ensureTrackerReady();
    },
    [ensureTrackerReady, stopWebcamStream]
  );

  // Switch input source modes cleanly
  const handleSelectSource = async (mode: InputSourceMode) => {
    setErrorBanner(null);
    setSourceMode(mode);
    setIsPlaying(true);
    latestPoseRef.current = null;
    rootPosRef.current = { x: 0, y: 0, z: 0 };

    if (mode === 'demo') {
      stopWebcamStream();
      stopAllExtraCameras();
      setPhoneStreamActive(false);
      setStats((prev) => ({ ...prev, modelStatus: 'ready', trackingActive: true }));
    } else if (mode === 'webcam') {
      setPhoneStreamActive(false);
      await startWebcam();
    } else if (mode === 'phone') {
      stopWebcamStream();
      await refreshVideoDevices();
      setActiveTab('motion');
    } else if (mode === 'video') {
      stopWebcamStream();
      stopAllExtraCameras();
      setPhoneStreamActive(false);
      if (videoUrl && videoRef.current) {
        videoRef.current.srcObject = null;
        videoRef.current.src = videoUrl;
        trackerRef.current?.resetVideoTime();
        await ensureTrackerReady();
        videoRef.current.play().catch(() => {});
      } else {
        setActiveTab('motion');
      }
    }
  };

  // Pose tracking / demo generation loop
  useEffect(() => {
    let rafId = 0;
    let demoClock = 0;
    let lastNow = performance.now();
    let frameCounter = 0;
    let fpsTimer = lastNow;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min((now - lastNow) / 1000, 0.1);
      lastNow = now;

      const mode = sourceModeRef.current;
      const s = settingsRef.current;
      let frame: PoseFrame | null = null;

      const detectOpts = {
        enableFace: s.enableFaceTracking,
        enableHands: s.enableHandTracking,
        maxFps: s.lowSpecMode ? Math.min(s.trackingMaxFps, 18) : s.trackingMaxFps,
        maxInputWidth: s.lowSpecMode ? 320 : 480,
        preferCpu: s.lowSpecMode,
      };

      if (mode === 'demo') {
        if (isPlayingRef.current) {
          demoClock += dt * demoSpeedRef.current;
        }
        frame = generateDemoPoseFrame(demoMotionRef.current, demoClock);
        latestPoseRef.current = frame;
      } else if (mode === 'webcam' || mode === 'video') {
        const video = videoRef.current;
        const tracker = trackerRef.current;
        if (video && tracker && video.readyState >= 2) {
          try {
            const detected = tracker.detect(video, now, detectOpts);
            if (detected) {
              frame = detected;
              latestPoseRef.current = detected;
            } else {
              frame = latestPoseRef.current;
            }
          } catch {
            // Skip occasional frame errors gracefully
          }
        }
      } else if (mode === 'phone') {
        const tracker = trackerRef.current;
        const img = phoneImgRef.current;
        const video = videoRef.current;
        if (phoneStreamActiveRef.current && img && tracker && img.complete && img.naturalWidth > 0) {
          try {
            const detected = tracker.detect(img, now, detectOpts);
            if (detected) {
              frame = detected;
              latestPoseRef.current = detected;
            } else {
              frame = latestPoseRef.current;
            }
          } catch {
            // Usually CORS taint if the phone IP app doesn't send Access-Control-Allow-Origin
          }
        } else if (!phoneStreamActiveRef.current && video && tracker && video.readyState >= 2) {
          // Virtual phone camera via getUserMedia (Continuity Camera / Camo / Iriun / EpocCam)
          try {
            const detected = tracker.detect(video, now, detectOpts);
            if (detected) {
              frame = detected;
              latestPoseRef.current = detected;
            } else {
              frame = latestPoseRef.current;
            }
          } catch {
            // Skip occasional frame errors gracefully
          }
        }
      }

      // Fuse pose across primary + any active secondary cameras in webcam/phone mode
      if ((mode === 'webcam' || mode === 'phone') && extraCamerasRef.current.length > 0) {
        const samples: CameraPoseSample[] = [];
        if (frame) {
          samples.push({ frame, angleDeg: primaryCamAngleRef.current });
        }
        const secondaryDetectOpts = {
          enableFace: false,
          enableHands: false,
          maxFps: detectOpts.maxFps,
          maxInputWidth: s.lowSpecMode ? 320 : 416,
          preferCpu: s.lowSpecMode,
        };
        for (const slot of extraCamerasRef.current) {
          if (!slot.enabled) continue;
          const t = extraTrackersRef.current.get(slot.id);
          if (t) {
            if ((slot.sourceType ?? 'device') === 'stream') {
              const img = extraImagesRef.current.get(slot.id);
              if (img && img.complete && img.naturalWidth > 0) {
                try {
                  const det = t.detect(img, now, secondaryDetectOpts);
                  if (det) extraLatestPosesRef.current.set(slot.id, det);
                } catch {
                  // Likely CORS taint if phone app doesn't allow cross-origin
                }
              }
            } else {
              const v = extraVideosRef.current.get(slot.id);
              if (v && v.readyState >= 2) {
                try {
                  const det = t.detect(v, now, secondaryDetectOpts);
                  if (det) extraLatestPosesRef.current.set(slot.id, det);
                } catch {
                  // Skip occasional frame error
                }
              }
            }
          }
          const latest = extraLatestPosesRef.current.get(slot.id);
          if (latest) {
            // Auto-align secondary camera angle relative to primary using torso/shoulders
            let effectiveAngle = slot.angleDeg;
            if (slot.autoAngle !== false && frame) {
              const est = estimateRelativeCameraAngleDeg(frame, latest);
              if (est !== null) {
                const prev = extraAutoAnglesRef.current.get(slot.id);
                const smoothed = prev === undefined ? est : lerpAngleDeg(prev, est, 0.08);
                extraAutoAnglesRef.current.set(slot.id, smoothed);
                effectiveAngle = smoothed;
              } else {
                effectiveAngle = extraAutoAnglesRef.current.get(slot.id) ?? slot.angleDeg;
              }
            }
            samples.push({ frame: latest, angleDeg: effectiveAngle });
          }

          // Draw live 2D tracked skeleton right on top of this secondary camera's preview
          const extraCanvas = extraCanvasesRef.current.get(slot.id);
          const extraCtx = extraCtxsRef.current.get(slot.id);
          if (extraCanvas && extraCtx) {
            drawPoseOverlay2D(
              extraCtx,
              latest ?? null,
              extraCanvas.width,
              extraCanvas.height,
              false,
              s.confidenceThreshold
            );
          }
        }
        if (samples.length > 0) {
          const fused = fusePoseFrames(samples);
          if (fused) {
            frame = fused;
            latestPoseRef.current = fused;
          }
        }
      }

      // Push active frame into recorder if recording
      if (frame && recorderRef.current.isRecording()) {
        recorderRef.current.push(frame, now);
      }

      // Draw 2D skeleton overlay on the PiP canvas (using cached 2D context)
      const canvas = pipCanvasRef.current;
      if (canvas) {
        if (!pipCtxRef.current) {
          pipCtxRef.current = canvas.getContext('2d');
        }
        if (pipCtxRef.current) {
          drawPoseOverlay2D(
            pipCtxRef.current,
            frame,
            canvas.width,
            canvas.height,
            s.mirror,
            s.confidenceThreshold
          );
        }
      }

      // Update FPS & tracking metrics twice per second
      frameCounter++;
      if (now - fpsTimer >= 450) {
        const fps = Math.round((frameCounter * 1000) / (now - fpsTimer));
        frameCounter = 0;
        fpsTimer = now;

        const q = frame
          ? computePoseQuality(frame.worldLandmarks, s.confidenceThreshold)
          : { avgConfidence: 0, visibleCount: 0 };

        setStats((prev) => ({
          ...prev,
          fps,
          confidence: q.avgConfidence,
          visibleJoints: q.visibleCount,
          trackingActive: Boolean(frame),
          faceVisible: Boolean(frame?.faceLandmarks?.length),
          handsDetected: frame?.hands?.length ?? 0,
          fingersTracked: (frame?.hands ?? []).filter((hand) => hand.landmarks.length >= 21).length * 5,
          predicted: Boolean(frame?.predicted),
          modelStatus: mode === 'demo' ? 'ready' : prev.modelStatus,
        }));
        setRootPosHUD({ ...rootPosRef.current });
        if (recorderRef.current.isRecording()) {
          setRecordingInfo({
            count: recorderRef.current.getFrameCount(),
            duration: recorderRef.current.getDurationSec(),
          });
        }
        if (extraCamerasRef.current.length > 0) {
          setExtraCamStatus((prev) => {
            const next = { ...prev };
            for (const slot of extraCamerasRef.current) {
              const latest = extraLatestPosesRef.current.get(slot.id);
              if (latest && next[slot.id]?.status === 'live') {
                const qExtra = computePoseQuality(latest.worldLandmarks, s.confidenceThreshold);
                const detectedAngle = extraAutoAnglesRef.current.get(slot.id);
                next[slot.id] = {
                  status: 'live',
                  joints: qExtra.visibleCount,
                  detectedAngle: detectedAngle !== undefined ? Math.round(detectedAngle) : undefined,
                };
              }
            }
            return next;
          });
        }
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      stopWebcamStream();
      stopAllExtraCameras();
      trackerRef.current?.dispose();
      trackerRef.current = null;
    };
  }, [stopAllExtraCameras, stopWebcamStream]);

  // Handle GLB file loading (picker or drag-drop)
  const handleGLBFile = async (file: File) => {
    setErrorBanner(null);
    if (!/\.glb$/i.test(file.name)) {
      setErrorBanner('Please upload a self-contained .glb rigged 3D model. Standalone .gltf files need their external assets bundled first.');
      return;
    }
    try {
      const result = await viewportRef.current?.loadCustomGLB(file);
      updateSetting('modelType', 'custom');
      setActiveTab('bones');
      if (result && !ALL_RIG_BONE_KEYS.some((key) => result.mapping[key])) {
        setErrorBanner('No compatible bones were auto-detected. Check that the model has an armature, or map its joints manually in the Bones panel.');
      }
    } catch {
      // Error already surfaced via callback
    }
  };

  const handleFBXFile = async (file: File) => {
    setErrorBanner(null);
    try {
      const result = await viewportRef.current?.loadCustomFBX(file);
      updateSetting('modelType', 'custom');
      setActiveTab('bones');
      if (result && !ALL_RIG_BONE_KEYS.some((key) => result.mapping[key])) {
        setErrorBanner('No compatible bones were auto-detected. Check that the model has an armature, or map its joints manually in the Bones panel.');
      }
    } catch { /* Viewport shows the parser error. */ }
  };

  // Handle Video file loading
  const handleVideoFile = async (file: File) => {
    setErrorBanner(null);
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setVideoName(file.name);
    setSourceMode('video');
    latestPoseRef.current = null;
    rootPosRef.current = { x: 0, y: 0, z: 0 };
    stopWebcamStream();

    const video = videoRef.current;
    if (video) {
      video.srcObject = null;
      video.src = url;
      video.load();
      trackerRef.current?.resetVideoTime();
      await ensureTrackerReady();
      video.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    }
  };

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  // Global keyboard shortcuts (Space = play/pause, C = calibrate, R = reset, I = inspector)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (sourceModeRef.current === 'demo') {
          setIsPlaying((p) => !p);
        } else if (sourceModeRef.current === 'video' && videoRef.current) {
          if (videoRef.current.paused) {
            videoRef.current.play().catch(() => {});
            setIsPlaying(true);
          } else {
            videoRef.current.pause();
            setIsPlaying(false);
          }
        }
      } else if (e.key === 'c' || e.key === 'C') {
        viewportRef.current?.calibrate();
      } else if (e.key === 'r' || e.key === 'R') {
        viewportRef.current?.resetPose();
      } else if (e.key === 'i' || e.key === 'I') {
        setInspectorOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleRecording = () => {
    if (recorderRef.current.isRecording()) {
      const frames = recorderRef.current.stop();
      setIsRecording(false);
      setRecordedFrames(frames);
      setRecordingInfo({
        count: frames.length,
        duration: frames.length > 0 ? frames[frames.length - 1].t : 0,
      });
    } else {
      setRecordedFrames([]);
      setRecordingInfo({ count: 0, duration: 0 });
      recorderRef.current.start();
      setIsRecording(true);
    }
  };

  const handleBoneRemap = (key: HumanoidBoneKey | FingerBoneKey, boneName: string) => {
    const next: BoneMapping = { ...boneMapping };
    if (!boneName) {
      delete next[key];
    } else {
      next[key] = boneName;
    }
    setBoneMapping(next);
    saveBoneMapping(modelName, boneNames, next);
    viewportRef.current?.applyBoneMapping(next);
  };

  const handleExportMappingJSON = () => {
    const blob = new Blob([JSON.stringify(boneMapping, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${modelName.toLowerCase().replace(/\s+/g, '-')}-bone-map.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImportMappingJSON = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as BoneMapping;
      const valid = new Set(boneNames);
      const cleaned: BoneMapping = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (v && valid.has(v)) cleaned[k as keyof BoneMapping] = v;
      }
      setBoneMapping(cleaned);
      saveBoneMapping(modelName, boneNames, cleaned);
      viewportRef.current?.applyBoneMapping(cleaned);
    } catch {
      setErrorBanner('Could not import bone mapping JSON file.');
    }
  };

  const mappedCount = ALL_RIG_BONE_KEYS.filter((k) => Boolean(boneMapping[k])).length;
  const rigBoneLabel = (key: string) => key
    .replace(/^(left|right)/, (_, side: string) => `${side === 'left' ? 'Left' : 'Right'} `)
    .replace(/(Proximal|Intermediate|Distal)/, ' $1');

  const statusDotClass =
    stats.modelStatus === 'loading'
      ? 'loading'
      : stats.modelStatus === 'error'
      ? 'error'
      : stats.trackingActive
      ? 'live'
      : '';

  const statusText =
    stats.modelStatus === 'loading'
      ? 'Loading AI...'
      : stats.modelStatus === 'error'
      ? 'Tracker Error'
      : sourceMode === 'demo'
      ? `DEMO · ${stats.fps} FPS`
      : stats.trackingActive
      ? `LIVE · ${stats.fps} FPS`
      : 'Waiting...';

  return (
    <div
      className="studio-shell"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (!file) return;
        if (/\.glb$/i.test(file.name)) {
          handleGLBFile(file);
        } else if (/\.fbx$/i.test(file.name)) {
          handleFBXFile(file);
        } else if (/\.(mp4|webm|mov|m4v|ogg)$/i.test(file.name)) {
          handleVideoFile(file);
        } else {
          setErrorBanner('Drop a .glb/.fbx 3D model or an .mp4/.webm video file.');
        }
      }}
    >
      {/* Hidden File Inputs */}
      <input
        ref={modelInputRef}
        type="file"
        accept=".glb,.fbx"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && /\.fbx$/i.test(file.name)) handleFBXFile(file);
          else if (file) handleGLBFile(file);
          e.target.value = '';
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleVideoFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={mappingInputRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportMappingJSON(f);
          e.target.value = '';
        }}
      />

      {/* TOP BAR */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Activity size={16} strokeWidth={2.2} />
          </div>
          <span className="brand-title">Kinema</span>
          <span className="brand-sub">Body Tracking & 3D Retargeting</span>
        </div>

        <nav className="source-segmented" aria-label="Tracking input source">
          <button
            className={`source-pill ${sourceMode === 'demo' ? 'active' : ''}`}
            onClick={() => handleSelectSource('demo')}
          >
            <Sparkles size={13} />
            Demo
          </button>
          <button
            className={`source-pill ${sourceMode === 'webcam' ? 'active' : ''}`}
            onClick={() => handleSelectSource('webcam')}
          >
            <Camera size={13} />
            Webcam
          </button>
          <button
            className={`source-pill ${sourceMode === 'phone' ? 'active' : ''}`}
            onClick={() => handleSelectSource('phone')}
          >
            <Smartphone size={13} />
            Phone
          </button>
          <button
            className={`source-pill ${sourceMode === 'video' ? 'active' : ''}`}
            onClick={() => handleSelectSource('video')}
          >
            <Film size={13} />
            Video
          </button>
        </nav>

        <div className="topbar-actions">
          <button
            className={`btn ${isRecording ? 'btn-record-active' : ''}`}
            onClick={toggleRecording}
            title={isRecording ? 'Stop recording motion' : 'Record motion take'}
          >
            {isRecording ? (
              <>
                <span className="btn-record-dot" />
                <Square size={11} />
                {recordingInfo.duration.toFixed(1)}s
              </>
            ) : (
              <>
                <Circle size={11} />
                Record
              </>
            )}
          </button>
          <button className="btn" onClick={() => modelInputRef.current?.click()}>
            <Upload size={13} />
            Load 3D Model
          </button>
          <button
            className="btn btn-accent"
            onClick={() => viewportRef.current?.calibrate()}
            title="Capture current hip position as neutral baseline"
          >
            <Crosshair size={13} />
            Calibrate
          </button>
          <button
            className="btn btn-icon"
            onClick={() => viewportRef.current?.resetPose()}
            title="Reset model pose"
          >
            <RotateCcw size={13} />
          </button>
          <div className="status-chip">
            <span className={`status-dot ${statusDotClass}`} />
            <span>{statusText}</span>
          </div>
          <button
            className="btn btn-icon"
            onClick={() => setInspectorOpen((o) => !o)}
            title={inspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
          >
            {inspectorOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
          </button>
        </div>
      </header>

      {/* MAIN WORKSPACE */}
      <div className="workspace">
        <main className="viewport-stage">
          <Viewport3D
            ref={viewportRef}
            settings={settings}
            latestPoseRef={latestPoseRef}
            rootPosRef={rootPosRef}
            onModelLoaded={({ name, boneNames: names, mapping }) => {
              const saved = loadSavedBoneMapping(name, names);
              const resolved = saved ?? mapping;
              setModelName(name);
              setBoneNames(names);
              setBoneMapping(resolved);
              if (saved) {
                viewportRef.current?.applyBoneMapping(saved);
              }
            }}
            onError={(msg) => setErrorBanner(msg)}
          />

          {/* Isolated floating viewport telemetry HUD */}
          <ViewportHUD
            modelName={modelName}
            mappedCount={mappedCount}
            stats={stats}
            rootPos={rootPosHUD}
          />

          {/* Error toast */}
          {errorBanner && (
            <div className="toast-banner" role="alert">
              <AlertCircle size={15} />
              <span style={{ flex: 1 }}>{errorBanner}</span>
              <button
                className="btn btn-icon"
                style={{ width: 22, height: 22, border: 'none', background: 'transparent' }}
                onClick={() => setErrorBanner(null)}
              >
                ×
              </button>
            </div>
          )}

          {/* Drag & Drop Overlay */}
          {isDraggingFile && (
            <div className="drop-overlay">
              <Upload size={34} />
              <h3>Drop a .GLB or .FBX Model, or a Video</h3>
              <span>Auto-normalizes scale and maps humanoid skeleton bones</span>
            </div>
          )}

          {/* Picture-in-Picture Tracking Feed */}
          <aside className={`pip-card ${pipMinimized ? 'minimized' : ''}`}>
            <div className="pip-header">
              <div className="pip-header-left">
                <span className={`status-dot ${statusDotClass}`} />
                <span>
                  {sourceMode === 'demo'
                    ? '2D Pose Preview'
                    : sourceMode === 'webcam'
                    ? 'Webcam Feed'
                    : sourceMode === 'phone'
                    ? 'Android / iPhone'
                    : 'Video Feed'}
                </span>
              </div>
              <button
                className="btn btn-icon"
                style={{ width: 20, height: 20, padding: 0, border: 'none', background: 'transparent' }}
                onClick={() => setPipMinimized((m) => !m)}
                title={pipMinimized ? 'Expand Preview' : 'Minimize Preview'}
              >
                {pipMinimized ? <Maximize2 size={11} /> : <Minimize2 size={11} />}
              </button>
            </div>
            <div className="pip-stage">
              {sourceMode === 'demo' && <div className="pip-demo-grid" />}
              {sourceMode !== 'demo' && <div className="pip-framing-guide" aria-hidden="true" />}
              <video
                ref={videoRef}
                className={`pip-video ${
                  (sourceMode === 'webcam' || (sourceMode === 'phone' && !phoneStreamActive)) &&
                  settings.mirror &&
                  facingMode === 'user'
                    ? 'mirrored'
                    : ''
                }`}
                style={{
                  display:
                    sourceMode === 'demo' || (sourceMode === 'phone' && phoneStreamActive)
                      ? 'none'
                      : 'block',
                }}
                playsInline
                muted
                loop
                onLoadedMetadata={(e) => {
                  setVideoDuration(e.currentTarget.duration || 0);
                }}
                onTimeUpdate={(e) => {
                  setVideoTime(e.currentTarget.currentTime || 0);
                }}
              />
              {sourceMode === 'phone' && phoneStreamActive && activePhoneStream && (
                <img
                  ref={phoneImgRef}
                  src={activePhoneStream}
                  crossOrigin="anonymous"
                  alt="Phone camera stream"
                  className={`pip-video ${settings.mirror ? 'mirrored' : ''}`}
                  onError={() => {
                    setErrorBanner(
                      'Could not load stream URL. Ensure your phone and PC share the same Wi-Fi and the app enables CORS (e.g. Android IP Webcam).'
                    );
                  }}
                />
              )}
              {sourceMode === 'phone' && !phoneStreamActive && !streamRef.current && (
                <div className="pip-empty">
                  <Smartphone size={20} />
                  <span>Connect an Android / iPhone camera or IP stream in the Input tab</span>
                </div>
              )}
              {sourceMode === 'video' && !videoUrl && (
                <div className="pip-empty">
                  <Video size={20} />
                  <span>Upload a video clip to track movement</span>
                  <button
                    className="btn btn-accent"
                    style={{ marginTop: 4, padding: '4px 9px', fontSize: 11 }}
                    onClick={() => videoInputRef.current?.click()}
                  >
                    Choose Video
                  </button>
                </div>
              )}
              <canvas
                ref={pipCanvasRef}
                className="pip-canvas"
                width={320}
                height={240}
              />
            </div>
          </aside>

          {/* Bottom-center quick playback dock */}
          {sourceMode === 'demo' && (
            <div className="playback-dock">
              <button
                className="btn btn-icon"
                style={{ borderRadius: '999px' }}
                onClick={() => setIsPlaying((p) => !p)}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={13} /> : <Play size={13} />}
              </button>
              <select
                className="dock-select"
                value={demoMotion}
                onChange={(e) => setDemoMotion(e.target.value as DemoMotionId)}
                aria-label="Demo motion preset"
              >
                {DEMO_MOTION_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <span className="dock-time">{demoSpeed.toFixed(1)}× speed</span>
            </div>
          )}

          {sourceMode === 'video' && videoUrl && (
            <div className="playback-dock">
              <button
                className="btn btn-icon"
                style={{ borderRadius: '999px' }}
                onClick={() => {
                  const v = videoRef.current;
                  if (!v) return;
                  if (v.paused) {
                    v.play();
                    setIsPlaying(true);
                  } else {
                    v.pause();
                    setIsPlaying(false);
                  }
                }}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={13} /> : <Play size={13} />}
              </button>
              <input
                type="range"
                className="dock-scrubber"
                min={0}
                max={Math.max(videoDuration, 0.1)}
                step={0.05}
                value={videoTime}
                onChange={(e) => {
                  const t = Number(e.target.value);
                  setVideoTime(t);
                  if (videoRef.current) {
                    videoRef.current.currentTime = t;
                    trackerRef.current?.resetVideoTime();
                  }
                }}
              />
              <span className="dock-time">
                {formatTime(videoTime)} / {formatTime(videoDuration)}
              </span>
            </div>
          )}
        </main>

        {/* RIGHT INSPECTOR PANEL */}
        <aside className={`inspector ${inspectorOpen ? '' : 'collapsed'}`}>
          <div className="inspector-tabs" role="tablist">
            <button
              className={`inspector-tab ${activeTab === 'model' ? 'active' : ''}`}
              onClick={() => setActiveTab('model')}
            >
              <Layers size={13} />
              Model
            </button>
            <button
              className={`inspector-tab ${activeTab === 'retarget' ? 'active' : ''}`}
              onClick={() => setActiveTab('retarget')}
            >
              <Sliders size={13} />
              Retarget
            </button>
            <button
              className={`inspector-tab ${activeTab === 'bones' ? 'active' : ''}`}
              onClick={() => setActiveTab('bones')}
            >
              <Bone size={13} />
              Bones
            </button>
            <button
              className={`inspector-tab ${activeTab === 'motion' ? 'active' : ''}`}
              onClick={() => setActiveTab('motion')}
            >
              <Activity size={13} />
              Input
            </button>
          </div>

          <div className="inspector-body">
            {activeTab === 'model' && (
              <>
                <div className="panel-section">
                  <div className="section-label">Built-In 3D Rigs</div>
                  <div className="card-grid">
                    <button
                      className={`model-card ${
                        settings.modelType === 'builtin' && settings.builtInModel === 'cyber'
                          ? 'active'
                          : ''
                      }`}
                      onClick={() =>
                        setSettings((prev) => ({
                          ...prev,
                          modelType: 'builtin',
                          builtInModel: 'cyber',
                        }))
                      }
                    >
                      <span className="model-card-title">Cyber Mannequin</span>
                      <span className="model-card-sub">Metallic + cyan rim</span>
                    </button>
                    <button
                      className={`model-card ${
                        settings.modelType === 'builtin' && settings.builtInModel === 'me2'
                          ? 'active'
                          : ''
                      }`}
                      onClick={() =>
                        setSettings((prev) => ({
                          ...prev,
                          modelType: 'builtin',
                          builtInModel: 'me2',
                        }))
                      }
                    >
                      <span className="model-card-title">Me2 Avatar</span>
                      <span className="model-card-sub">Preset GLB character</span>
                    </button>
                    <button
                      className={`model-card ${
                        settings.modelType === 'builtin' && settings.builtInModel === 'human'
                          ? 'active'
                          : ''
                      }`}
                      onClick={() =>
                        setSettings((prev) => ({
                          ...prev,
                          modelType: 'builtin',
                          builtInModel: 'human',
                        }))
                      }
                    >
                      <span className="model-card-title">Articulated Human</span>
                      <span className="model-card-sub">Clean matte studio</span>
                    </button>
                  </div>
                </div>

                <div className="panel-section">
                  <div className="section-label">Custom 3D Model</div>
                  <button
                    className="upload-zone"
                    onClick={() => modelInputRef.current?.click()}
                  >
                    <Upload size={18} />
                    <strong>Upload .GLB or .FBX Character</strong>
                    <span>Rigged characters with body and finger bones</span>
                  </button>
                </div>

                <div className="panel-section">
                  <div className="section-label">Viewport Display</div>
                  <ToggleRow
                    title="3D Pose Landmarks"
                    desc="Show raw 33-point skeleton beside model"
                    checked={settings.showLandmarks3D}
                    onChange={(v) => updateSetting('showLandmarks3D', v)}
                  />
                  <ToggleRow
                    title="Show Rig Bones"
                    desc="Overlay internal skeleton hierarchy"
                    checked={settings.showBones}
                    onChange={(v) => updateSetting('showBones', v)}
                  />
                  <ToggleRow
                    title="Studio Floor & Grid"
                    checked={settings.showFloor}
                    onChange={(v) => updateSetting('showFloor', v)}
                  />
                  <div className="slider-row" style={{ marginTop: 4 }}>
                    <div className="slider-header">
                      <span>Mesh Opacity</span>
                      <span className="slider-val">
                        {Math.round(settings.meshOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.15}
                      max={1}
                      step={0.05}
                      value={settings.meshOpacity}
                      onChange={(e) =>
                        updateSetting('meshOpacity', Number(e.target.value))
                      }
                    />
                  </div>
                </div>
              </>
            )}

            {activeTab === 'retarget' && (
              <>
                <div className="panel-section">
                  <div className="section-label">Tracking Behavior</div>
                  <ToggleRow
                    title="Mirror Mode"
                    desc="Move like looking in a mirror"
                    checked={settings.mirror}
                    onChange={(v) => updateSetting('mirror', v)}
                  />
                  <ToggleRow
                    title="3D Space Movement"
                    desc="Move character freely in X / Y / Z space"
                    checked={settings.rootMotion}
                    onChange={(v) => updateSetting('rootMotion', v)}
                  />
                  <ToggleRow
                    title="Follow Camera"
                    desc="Orbit camera smoothly follows character"
                    checked={settings.followCamera}
                    onChange={(v) => updateSetting('followCamera', v)}
                  />
                  <ToggleRow
                    title="Lower Body Tracking"
                    desc="Disable for upper-body desk webcam shots"
                    checked={settings.lowerBody}
                    onChange={(v) => updateSetting('lowerBody', v)}
                  />
                </div>

                <div className="panel-section">
                  <div className="section-label">Performance & AI Load</div>
                  <ToggleRow
                    title="Low-Spec / Potato Mode"
                    desc="Disable shadows, cap pixel ratio to 1× & lower ML input res"
                    checked={settings.lowSpecMode}
                    onChange={(v) => updateSetting('lowSpecMode', v)}
                  />
                  <ToggleRow
                    title="Face / Eye Tracking"
                    desc="Loads 478-point face model (off = much faster)"
                    checked={settings.enableFaceTracking}
                    onChange={(v) => updateSetting('enableFaceTracking', v)}
                  />
                  <ToggleRow
                    title="Hand & Finger Tracking"
                    desc="Loads dual-hand model (off = much faster)"
                    checked={settings.enableHandTracking}
                    onChange={(v) => updateSetting('enableHandTracking', v)}
                  />
                  <div className="slider-row" style={{ marginTop: 4 }}>
                    <div className="slider-header">
                      <span>AI Tracking Cap</span>
                      <span className="slider-val">
                        {settings.lowSpecMode
                          ? `${Math.min(settings.trackingMaxFps, 18)} FPS`
                          : `${settings.trackingMaxFps} FPS`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={60}
                      step={2}
                      value={settings.trackingMaxFps}
                      onChange={(e) => updateSetting('trackingMaxFps', Number(e.target.value))}
                    />
                  </div>
                </div>

                <div className="panel-section">
                  <div className="section-label">Filtering & Scale</div>
                  <div className="slider-row">
                    <div className="slider-header">
                      <span>Smoothing (SLERP)</span>
                      <span className="slider-val">
                        {Math.round(settings.smoothing * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.9}
                      step={0.02}
                      value={settings.smoothing}
                      onChange={(e) => updateSetting('smoothing', Number(e.target.value))}
                    />
                  </div>

                  <div className="slider-row">
                    <div className="slider-header">
                      <span>Confidence Threshold</span>
                      <span className="slider-val">
                        {Math.round(settings.confidenceThreshold * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={0.9}
                      step={0.05}
                      value={settings.confidenceThreshold}
                      onChange={(e) =>
                        updateSetting('confidenceThreshold', Number(e.target.value))
                      }
                    />
                  </div>

                  <div className="slider-row">
                    <div className="slider-header">
                      <span>3D Travel Scale</span>
                      <span className="slider-val">{settings.motionScale.toFixed(2)}×</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2.5}
                      step={0.05}
                      value={settings.motionScale}
                      onChange={(e) =>
                        updateSetting('motionScale', Number(e.target.value))
                      }
                    />
                  </div>

                  <div className="slider-row">
                    <div className="slider-header">
                      <span>Arm 3D Depth</span>
                      <span className="slider-val">{settings.armDepthScale.toFixed(2)}×</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={2.5}
                      step={0.05}
                      value={settings.armDepthScale}
                      onChange={(e) =>
                        updateSetting('armDepthScale', Number(e.target.value))
                      }
                    />
                  </div>

                  <div className="slider-row">
                    <div className="slider-header">
                      <span>Hip Height Offset</span>
                      <span className="slider-val">
                        {settings.hipOffsetY >= 0 ? '+' : ''}
                        {settings.hipOffsetY.toFixed(2)}m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-0.6}
                      max={0.6}
                      step={0.02}
                      value={settings.hipOffsetY}
                      onChange={(e) => updateSetting('hipOffsetY', Number(e.target.value))}
                    />
                  </div>
                </div>

                <div className="panel-section">
                  <button
                    className="btn btn-accent"
                    onClick={() => viewportRef.current?.calibrate()}
                  >
                    <Crosshair size={13} />
                    Calibrate Neutral Hip Baseline
                  </button>
                  <button
                    className="btn"
                    onClick={() => viewportRef.current?.resetCamera()}
                  >
                    <RotateCcw size={13} />
                    Reset Camera View
                  </button>
                </div>
              </>
            )}

            {activeTab === 'bones' && (
              <div className="panel-section">
                <div className="section-label">
                  <span>Skeleton Mapping</span>
                  <span className="hud-mono">
                    {mappedCount}/{ALL_RIG_BONE_KEYS.length}
                  </span>
                </div>
                <p style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  Bones are auto-detected for Mixamo, VRM, Rigify, and built-in rigs.
                  Manual edits auto-save in this browser.
                </p>
                <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                  <button
                    className="btn"
                    style={{ flex: 1, fontSize: 11, padding: '5px 8px' }}
                    onClick={handleExportMappingJSON}
                  >
                    <Download size={12} />
                    Export JSON
                  </button>
                  <button
                    className="btn"
                    style={{ flex: 1, fontSize: 11, padding: '5px 8px' }}
                    onClick={() => mappingInputRef.current?.click()}
                  >
                    <FileJson size={12} />
                    Import JSON
                  </button>
                </div>
                <div style={{ marginTop: 4 }}>
                  {HUMANOID_BONE_KEYS.map((key) => {
                    const current = boneMapping[key] || '';
                    return (
                      <div className="bone-row" key={key}>
                        <div className="bone-label">
                          <span className={`bone-dot ${current ? 'mapped' : 'missing'}`} />
                          <span>{HUMANOID_BONE_LABELS[key]}</span>
                        </div>
                        <select
                          className="bone-select"
                          value={current}
                          onChange={(e) => handleBoneRemap(key, e.target.value)}
                        >
                          <option value="">— Unmapped —</option>
                          {boneNames.map((bn) => (
                            <option key={bn} value={bn}>
                              {bn}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                  <div className="section-label" style={{ marginTop: 12 }}>Finger Chains</div>
                  {FINGER_BONE_KEYS.map((key) => {
                    const current = boneMapping[key] || '';
                    return <div className="bone-row" key={key}>
                      <div className="bone-label">
                        <span className={`bone-dot ${current ? 'mapped' : 'missing'}`} />
                        <span>{rigBoneLabel(key)}</span>
                      </div>
                      <select className="bone-select" value={current} onChange={(e) => handleBoneRemap(key, e.target.value)}>
                        <option value="">— Unmapped —</option>
                        {boneNames.map((name) => <option key={name} value={name}>{name}</option>)}
                      </select>
                    </div>;
                  })}
                </div>
              </div>
            )}

            {activeTab === 'motion' && (
              <>
                {sourceMode === 'demo' && (
                  <div className="panel-section">
                    <div className="section-label">Demo Motion Presets</div>
                    <div className="preset-list">
                      {DEMO_MOTION_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          className={`preset-btn ${demoMotion === preset.id ? 'active' : ''}`}
                          onClick={() => {
                            setDemoMotion(preset.id);
                            setIsPlaying(true);
                          }}
                        >
                          <span className="preset-name">{preset.label}</span>
                          <span className="preset-desc">{preset.description}</span>
                        </button>
                      ))}
                    </div>
                    <div className="slider-row" style={{ marginTop: 6 }}>
                      <div className="slider-header">
                        <span>Playback Speed</span>
                        <span className="slider-val">{demoSpeed.toFixed(1)}×</span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={2.0}
                        step={0.1}
                        value={demoSpeed}
                        onChange={(e) => setDemoSpeed(Number(e.target.value))}
                      />
                    </div>
                  </div>
                )}

                {sourceMode === 'webcam' && (
                  <div className="panel-section">
                    <div className="section-label">
                      <span>Camera Device</span>
                      <button
                        className="btn btn-icon"
                        style={{ width: 22, height: 22, padding: 0 }}
                        onClick={() => refreshVideoDevices()}
                        title="Refresh cameras"
                      >
                        <RefreshCw size={11} />
                      </button>
                    </div>
                    {videoDevices.length > 0 && (
                      <select
                        className="bone-select"
                        style={{ fontSize: 11.5, padding: '6px 8px' }}
                        value={selectedDeviceId}
                        onChange={(e) => {
                          const id = e.target.value;
                          setSelectedDeviceId(id);
                          startWebcam({ deviceId: id });
                        }}
                      >
                        <option value="">Default System Camera</option>
                        {videoDevices.map((d, idx) => (
                          <option key={d.deviceId || idx} value={d.deviceId}>
                            {d.label || `Camera ${idx + 1}`}
                          </option>
                        ))}
                      </select>
                    )}
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn"
                        style={{ flex: 1 }}
                        onClick={() => {
                          const next = facingMode === 'user' ? 'environment' : 'user';
                          setFacingMode(next);
                          setSelectedDeviceId('');
                          startWebcam({ deviceId: '', facing: next });
                        }}
                      >
                        <SwitchCamera size={13} />
                        {facingMode === 'user' ? 'Flip to Rear' : 'Flip to Front'}
                      </button>
                      <button
                        className="btn btn-accent"
                        style={{ flex: 1 }}
                        onClick={() => startWebcam()}
                      >
                        <Camera size={13} />
                        Restart
                      </button>
                    </div>
                    <p style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                      Stand 1.8–3m back with front lighting. For seated shots, disable{' '}
                      <strong>Lower Body Tracking</strong> in the Retarget tab.
                    </p>
                  </div>
                )}

                {sourceMode === 'phone' && (
                  <>
                    <div className="panel-section">
                      <div className="section-label">
                        <span>1. Phone Virtual Camera (Best)</span>
                        <button
                          className="btn btn-icon"
                          style={{ width: 22, height: 22, padding: 0 }}
                          onClick={() => refreshVideoDevices()}
                          title="Scan for connected phone cameras"
                        >
                          <RefreshCw size={11} />
                        </button>
                      </div>
                      <p style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                        Connect your iPhone or Android via <strong>Continuity Camera</strong>,{' '}
                        <strong>Camo</strong>, <strong>EpocCam</strong>, <strong>Iriun</strong>, or{' '}
                        <strong>DroidCam</strong>, then pick it below:
                      </p>
                      <select
                        className="bone-select"
                        style={{ fontSize: 11.5, padding: '6px 8px' }}
                        value={selectedDeviceId}
                        onChange={(e) => {
                          const id = e.target.value;
                          setSelectedDeviceId(id);
                          if (id) {
                            startWebcam({ deviceId: id });
                          }
                        }}
                      >
                        <option value="">— Select Phone / Virtual Camera —</option>
                        {videoDevices.map((d, idx) => (
                          <option key={d.deviceId || idx} value={d.deviceId}>
                            {d.label || `Camera ${idx + 1}`}
                          </option>
                        ))}
                      </select>
                      <button
                        className="btn btn-accent"
                        onClick={() => startWebcam({ deviceId: selectedDeviceId })}
                      >
                        <Smartphone size={13} />
                        Use Selected Phone Camera
                      </button>
                    </div>

                    <div className="panel-section">
                      <div className="section-label">2. Direct Wi-Fi Stream URL</div>
                      <p style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                        Paste an MJPEG stream URL from apps like <strong>IP Webcam</strong>{' '}
                        (Android) or <strong>DroidCam</strong> over the same Wi-Fi:
                      </p>
                      <input
                        type="url"
                        className="text-input"
                        placeholder="http://192.168.1.42:8080/video"
                        value={phoneStreamInput}
                        onChange={(e) => setPhoneStreamInput(e.target.value)}
                      />
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          className="btn btn-accent"
                          style={{ flex: 1 }}
                          onClick={() => connectPhoneStream(phoneStreamInput)}
                        >
                          <Link2 size={13} />
                          Connect Stream
                        </button>
                        {phoneStreamActive && (
                          <button
                            className="btn"
                            onClick={() => {
                              setPhoneStreamActive(false);
                              setActivePhoneStream('');
                            }}
                          >
                            Stop
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="panel-section">
                      <div className="section-label">3. Open Directly on Phone</div>
                      <p style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                        Open this app on iPhone Safari or Android Chrome, switch to{' '}
                        <strong>Webcam</strong>, and tap <strong>Flip to Rear</strong> to track
                        someone else. (Mobile browsers require HTTPS for camera access.)
                      </p>
                    </div>
                  </>
                )}

                {sourceMode === 'video' && (
                  <div className="panel-section">
                    <div className="section-label">Video File Tracking</div>
                    <button
                      className="upload-zone"
                      onClick={() => videoInputRef.current?.click()}
                    >
                      <Film size={18} />
                      <strong>{videoName || 'Select Video File'}</strong>
                      <span>MP4, WebM, MOV — tracked locally in browser</span>
                    </button>
                    {videoUrl && (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          className="btn"
                          style={{ flex: 1 }}
                          onClick={() => {
                            const v = videoRef.current;
                            if (!v) return;
                            if (v.paused) {
                              v.play();
                              setIsPlaying(true);
                            } else {
                              v.pause();
                              setIsPlaying(false);
                            }
                          }}
                        >
                          {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                          {isPlaying ? 'Pause' : 'Play'}
                        </button>
                        <button
                          className="btn"
                          onClick={() => {
                            if (videoRef.current) {
                              videoRef.current.currentTime = 0;
                              trackerRef.current?.resetVideoTime();
                            }
                          }}
                        >
                          <RotateCcw size={13} />
                          Restart
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {(sourceMode === 'webcam' || sourceMode === 'phone') && (
                  <div className="panel-section">
                    <div className="section-label">
                      <span>Multi-Camera Fusion</span>
                      <span className="hud-mono">
                        {1 + extraCameras.filter((c) => c.enabled).length} cam
                        {extraCameras.filter((c) => c.enabled).length > 0 ? 's' : ''}
                      </span>
                    </div>
                    <p style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                      Just place a second camera anywhere around you and connect — Kinema
                      automatically detects its angle from your shoulders and fuses joints by
                      visibility².
                    </p>
                    <div className="slider-row">
                      <div className="slider-header">
                        <span>Primary Camera Angle</span>
                        <span className="slider-val">{primaryCamAngle}°</span>
                      </div>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={5}
                        value={primaryCamAngle}
                        onChange={(e) => setPrimaryCamAngle(Number(e.target.value))}
                      />
                    </div>
                    {extraCameras.map((slot) => {
                      const st = extraCamStatus[slot.id];
                      return (
                        <div
                          key={slot.id}
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                            padding: 8,
                            borderRadius: 'var(--radius-sm)',
                            background: 'rgba(255,255,255,0.03)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span
                              className={`status-dot ${
                                st?.status === 'live'
                                  ? 'live'
                                  : st?.status === 'loading'
                                  ? 'loading'
                                  : st?.status === 'error'
                                  ? 'error'
                                  : ''
                              }`}
                            />
                            <strong style={{ fontSize: 11.5, flex: 1 }}>{slot.label}</strong>
                            <span className="hud-mono" style={{ fontSize: 10 }}>
                              {st?.status === 'live'
                                ? `${st.joints}/33`
                                : st?.status === 'loading'
                                ? 'loading…'
                                : st?.status === 'error'
                                ? 'error'
                                : 'idle'}
                            </span>
                            <button
                              className="btn btn-icon"
                              style={{ width: 22, height: 22, padding: 0 }}
                              title={hiddenExtraPreviews[slot.id] ? 'Show preview' : 'Hide preview'}
                              onClick={() =>
                                setHiddenExtraPreviews((prev) => ({
                                  ...prev,
                                  [slot.id]: !prev[slot.id],
                                }))
                              }
                            >
                              {hiddenExtraPreviews[slot.id] ? <EyeOff size={11} /> : <Eye size={11} />}
                            </button>
                            <button
                              className="btn btn-icon"
                              style={{ width: 22, height: 22, padding: 0 }}
                              title="Remove camera"
                              onClick={() => {
                                stopExtraCamera(slot.id);
                                setExtraCameras((prev) => prev.filter((c) => c.id !== slot.id));
                              }}
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                          {st?.status === 'live' && !hiddenExtraPreviews[slot.id] && (
                            <ExtraCameraPreview
                              stream={extraStreamsRef.current.get(slot.id)}
                              streamUrl={slot.streamUrl}
                              sourceType={slot.sourceType ?? 'device'}
                              label={slot.label}
                              slotId={slot.id}
                              registerCanvas={registerExtraCanvas}
                            />
                          )}
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              className={`btn ${(slot.sourceType ?? 'device') === 'device' ? 'btn-accent' : ''}`}
                              style={{ flex: 1, fontSize: 10.5, padding: '4px 6px' }}
                              onClick={() => {
                                const updated: CameraSlotConfig = { ...slot, sourceType: 'device' };
                                setExtraCameras((prev) =>
                                  prev.map((c) => (c.id === slot.id ? updated : c))
                                );
                                startExtraCamera(updated);
                              }}
                            >
                              USB / Virtual Cam
                            </button>
                            <button
                              className={`btn ${(slot.sourceType ?? 'device') === 'stream' ? 'btn-accent' : ''}`}
                              style={{ flex: 1, fontSize: 10.5, padding: '4px 6px' }}
                              onClick={() => {
                                const updated: CameraSlotConfig = { ...slot, sourceType: 'stream' };
                                stopExtraCamera(slot.id);
                                setExtraCameras((prev) =>
                                  prev.map((c) => (c.id === slot.id ? updated : c))
                                );
                              }}
                            >
                              Phone Stream URL
                            </button>
                          </div>
                          {(slot.sourceType ?? 'device') === 'stream' ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                              <input
                                type="url"
                                className="text-input"
                                placeholder="http://192.168.1.42:8080/video"
                                value={slot.streamUrl ?? ''}
                                onChange={(e) => {
                                  const url = e.target.value;
                                  setExtraCameras((prev) =>
                                    prev.map((c) =>
                                      c.id === slot.id ? { ...c, streamUrl: url } : c
                                    )
                                  );
                                }}
                              />
                              <div style={{ display: 'flex', gap: 4 }}>
                                <button
                                  className="btn btn-accent"
                                  style={{ flex: 1, fontSize: 11, padding: '5px 8px' }}
                                  onClick={() => startExtraCamera({ ...slot, sourceType: 'stream' })}
                                >
                                  <Link2 size={12} />
                                  Connect Phone
                                </button>
                                {st?.status === 'live' && (
                                  <button
                                    className="btn"
                                    style={{ fontSize: 11, padding: '5px 8px' }}
                                    onClick={() => {
                                      stopExtraCamera(slot.id);
                                      setExtraCamStatus((prev) => ({
                                        ...prev,
                                        [slot.id]: { status: 'idle', joints: 0 },
                                      }));
                                    }}
                                  >
                                    Stop
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <select
                              className="bone-select"
                              style={{ fontSize: 11, padding: '5px 6px' }}
                              value={slot.deviceId}
                              onChange={(e) => {
                                const updated = { ...slot, deviceId: e.target.value };
                                setExtraCameras((prev) =>
                                  prev.map((c) => (c.id === slot.id ? updated : c))
                                );
                                startExtraCamera(updated);
                              }}
                            >
                              <option value="">— Select Camera Device —</option>
                              {videoDevices.map((d, idx) => (
                                <option key={d.deviceId || idx} value={d.deviceId}>
                                  {d.label || `Camera ${idx + 1}`}
                                </option>
                              ))}
                            </select>
                          )}
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                            <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                              {slot.autoAngle !== false
                                ? `Auto angle: ${st?.detectedAngle !== undefined ? `${st.detectedAngle}°` : 'calibrating…'}`
                                : `Manual angle: ${slot.angleDeg}°`}
                            </span>
                            <button
                              className={`btn ${slot.autoAngle !== false ? 'btn-accent' : ''}`}
                              style={{ fontSize: 9.5, padding: '2px 7px' }}
                              onClick={() => {
                                setExtraCameras((prev) =>
                                  prev.map((c) =>
                                    c.id === slot.id
                                      ? { ...c, autoAngle: c.autoAngle === false }
                                      : c
                                  )
                                );
                              }}
                            >
                              {slot.autoAngle !== false ? 'Auto ON' : 'Manual'}
                            </button>
                          </div>
                          {slot.autoAngle === false && (
                            <>
                              <div className="slider-row">
                                <div className="slider-header">
                                  <span>Angle around subject</span>
                                  <span className="slider-val">{slot.angleDeg}°</span>
                                </div>
                                <input
                                  type="range"
                                  min={-180}
                                  max={180}
                                  step={5}
                                  value={slot.angleDeg}
                                  onChange={(e) => {
                                    const angle = Number(e.target.value);
                                    setExtraCameras((prev) =>
                                      prev.map((c) =>
                                        c.id === slot.id ? { ...c, angleDeg: angle } : c
                                      )
                                    );
                                  }}
                                />
                              </div>
                              <div style={{ display: 'flex', gap: 4 }}>
                                {([
                                  { label: 'Left -90°', angle: -90 },
                                  { label: 'Front 0°', angle: 0 },
                                  { label: 'Right +90°', angle: 90 },
                                  { label: 'Back 180°', angle: 180 },
                                ] as const).map((preset) => (
                                  <button
                                    key={preset.label}
                                    className={`btn ${slot.angleDeg === preset.angle ? 'btn-accent' : ''}`}
                                    style={{ flex: 1, fontSize: 9.5, padding: '3px 4px' }}
                                    onClick={() => {
                                      setExtraCameras((prev) =>
                                        prev.map((c) =>
                                          c.id === slot.id ? { ...c, angleDeg: preset.angle } : c
                                        )
                                      );
                                    }}
                                  >
                                    {preset.label}
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className="btn" style={{ flex: 1 }} onClick={() => addExtraCamera('device')}>
                        <Plus size={13} />
                        Add USB / Cam
                      </button>
                      <button className="btn btn-accent" style={{ flex: 1 }} onClick={() => addExtraCamera('stream')}>
                        <Smartphone size={13} />
                        Add Phone URL
                      </button>
                    </div>
                  </div>
                )}

                <div className="panel-section">
                  <div className="section-label">
                    <span>Recording & Export</span>
                    <span className="hud-mono">
                      {isRecording
                        ? `REC ${recordingInfo.count}f`
                        : recordedFrames.length > 0
                        ? `${recordedFrames.length}f · ${recordingInfo.duration.toFixed(1)}s`
                        : 'Idle'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className={`btn ${isRecording ? 'btn-record-active' : 'btn-accent'}`}
                      style={{ flex: 1 }}
                      onClick={toggleRecording}
                    >
                      {isRecording ? <Square size={12} /> : <Circle size={12} />}
                      {isRecording ? 'Stop Recording' : 'Start Recording'}
                    </button>
                  </div>
                  {recordedFrames.length > 0 && !isRecording && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn"
                        style={{ flex: 1 }}
                        onClick={() => exportRecordingBVH(recordedFrames)}
                      >
                        <Download size={12} />
                        Export .BVH
                      </button>
                      <button
                        className="btn"
                        style={{ flex: 1 }}
                        onClick={() => exportRecordingJSON(recordedFrames, modelName)}
                      >
                        <FileJson size={12} />
                        Export .JSON
                      </button>
                    </div>
                  )}
                </div>

                <div className="panel-section">
                  <div className="section-label">Quick Tips</div>
                  <div className="hud-pill" style={{ width: '100%', lineHeight: 1.45 }}>
                    <ChevronRight size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
                    <span>
                      Keys: <strong>Space</strong> play/pause · <strong>C</strong> calibrate ·{' '}
                      <strong>R</strong> reset · <strong>I</strong> inspector. All tracking runs
                      locally in your browser.
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="inspector-footer">
            <span>Drag to orbit · Scroll to zoom · Drop .GLB or .FBX anywhere</span>
          </div>
        </aside>
      </div>
    </div>
  );
}
