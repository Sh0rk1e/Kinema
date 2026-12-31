import React, { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import {
  BoneMapping,
  BoneRestData,
  HumanoidBoneKey,
  PoseFrame,
  RetargetSettings,
} from '../motion/types';
import {
  autoMapBones,
  captureRestPose,
  collectSkeletonObjects,
} from '../motion/boneMapper';
import { MotionRetargeter, resetRigToRestPose } from '../motion/retargeter';
import { createBuiltInModel } from '../scene/builtInModels';
import { Skeleton3DOverlay } from '../scene/skeletonOverlay';

export interface Viewport3DHandle {
  calibrate: () => void;
  resetPose: () => void;
  loadCustomGLB: (file: File) => Promise<{
    name: string;
    boneNames: string[];
    mapping: BoneMapping;
  }>;
  loadCustomFBX: (file: File) => Promise<{ name: string; boneNames: string[]; mapping: BoneMapping }>;
  applyBoneMapping: (mapping: BoneMapping) => void;
  resetCamera: () => void;
}

interface Viewport3DProps {
  settings: RetargetSettings;
  latestPoseRef: React.MutableRefObject<PoseFrame | null>;
  rootPosRef?: React.MutableRefObject<{ x: number; y: number; z: number }>;
  onModelLoaded: (info: {
    name: string;
    boneNames: string[];
    mapping: BoneMapping;
    isCustom: boolean;
  }) => void;
  onError?: (msg: string) => void;
}

export const Viewport3D = forwardRef<Viewport3DHandle, Viewport3DProps>(
  ({ settings, latestPoseRef, rootPosRef, onModelLoaded, onError }, ref) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const settingsRef = useRef(settings);
    settingsRef.current = settings;

    const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
    const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
    const sceneRef = useRef<THREE.Scene | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const controlsRef = useRef<OrbitControls | null>(null);
    const modelGroupRef = useRef<THREE.Group | null>(null);
    const currentModelRef = useRef<THREE.Object3D | null>(null);
    const skeletonHelperRef = useRef<THREE.SkeletonHelper | null>(null);
    const skeleton3DRef = useRef<Skeleton3DOverlay | null>(null);
    const floorGroupRef = useRef<THREE.Group | null>(null);

    const boneMapRef = useRef<Map<string, THREE.Object3D>>(new Map());
    const restDataRef = useRef<Partial<Record<HumanoidBoneKey, BoneRestData>>>({});
    const retargeterRef = useRef(new MotionRetargeter());
    const customModelLoadedRef = useRef(false);

    const disposeObjectResources = (obj: THREE.Object3D) => {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      const textures = new Set<THREE.Texture>();
      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (mesh.geometry) geometries.add(mesh.geometry);
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((material) => {
          if (!material) return;
          materials.add(material);
          Object.values(material).forEach((value) => {
            if (value instanceof THREE.Texture) textures.add(value);
          });
        });
      });
      textures.forEach((texture) => texture.dispose());
      materials.forEach((material) => material.dispose());
      geometries.forEach((geometry) => geometry.dispose());
    };

    const setupModelObject = (
      obj: THREE.Object3D,
      displayName: string,
      isCustom: boolean,
      normalizeScale = false
    ) => {
      const container = modelGroupRef.current;
      const scene = sceneRef.current;
      if (!container || !scene) return { boneNames: [] as string[], mapping: {} as BoneMapping };

      // Clear previous model
      if (currentModelRef.current) {
        disposeObjectResources(currentModelRef.current);
        container.remove(currentModelRef.current);
      }
      if (skeletonHelperRef.current) {
        scene.remove(skeletonHelperRef.current);
        skeletonHelperRef.current.dispose();
        skeletonHelperRef.current = null;
      }

      if (normalizeScale) {
        // Normalize custom GLB so it stands ~1.75m tall with feet on y=0
        obj.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(obj);
        const size = new THREE.Vector3();
        box.getSize(size);
        const height = Math.max(size.y, 0.001);
        const scale = 1.75 / height;
        obj.scale.multiplyScalar(scale);
        obj.updateMatrixWorld(true);

        const scaledBox = new THREE.Box3().setFromObject(obj);
        const center = new THREE.Vector3();
        scaledBox.getCenter(center);
        obj.position.x -= center.x;
        obj.position.z -= center.z;
        obj.position.y -= scaledBox.min.y;
        obj.updateMatrixWorld(true);
      }

      // Enable shadows (respecting lowSpecMode) & allow opacity control without needless shader recompiles
      const wantTransparent = settingsRef.current.meshOpacity < 0.99;
      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          if (!isCustom) {
            // Preserve per-mesh shadow opt-outs on tiny parts (eyes, fingers)
            mesh.castShadow = mesh.castShadow && !settingsRef.current.lowSpecMode;
            mesh.receiveShadow = mesh.receiveShadow && !settingsRef.current.lowSpecMode;
          } else {
            mesh.castShadow = !settingsRef.current.lowSpecMode;
            mesh.receiveShadow = !settingsRef.current.lowSpecMode;
          }
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => {
            if (m) {
              if (m.transparent !== wantTransparent) {
                m.transparent = wantTransparent;
                m.needsUpdate = true;
              }
              m.opacity = settingsRef.current.meshOpacity;
            }
          });
        }
      });

      container.add(obj);
      currentModelRef.current = obj;
      customModelLoadedRef.current = isCustom;

      // Skeleton helper (works nicely for Bone hierarchies and named groups)
      const helper = new THREE.SkeletonHelper(obj);
      helper.visible = settingsRef.current.showBones;
      const helperMat = helper.material as THREE.LineBasicMaterial;
      if (helperMat) {
        helperMat.depthTest = false;
        helperMat.transparent = true;
        helperMat.opacity = 0.78;
      }
      scene.add(helper);
      skeletonHelperRef.current = helper;

      // Collect skeleton nodes & auto-map
      const boneMap = collectSkeletonObjects(obj);
      boneMapRef.current = boneMap;
      const boneNames = Array.from(boneMap.keys());
      const mapping = autoMapBones(boneNames);
      restDataRef.current = captureRestPose(obj, boneMap, mapping);
      retargeterRef.current.clearCalibration();

      onModelLoaded({
        name: displayName,
        boneNames,
        mapping,
        isCustom,
      });

      return { boneNames, mapping };
    };

    useImperativeHandle(ref, () => ({
      calibrate: () => {
        const frame = latestPoseRef.current;
        if (frame) {
          retargeterRef.current.calibrate(frame, settingsRef.current);
        }
      },
      resetPose: () => {
        retargeterRef.current.clearCalibration();
        if (modelGroupRef.current) {
          modelGroupRef.current.position.set(0, 0, 0);
          modelGroupRef.current.rotation.set(0, 0, 0);
        }
        resetRigToRestPose(restDataRef.current);
      },
      applyBoneMapping: (mapping: BoneMapping) => {
        if (!currentModelRef.current) return;
        resetRigToRestPose(restDataRef.current);
        restDataRef.current = captureRestPose(
          currentModelRef.current,
          boneMapRef.current,
          mapping
        );
      },
      resetCamera: () => {
        if (cameraRef.current && controlsRef.current) {
          cameraRef.current.position.set(0.35, 1.55, 4.15);
          controlsRef.current.target.set(-0.22, 0.98, 0);
          controlsRef.current.update();
        }
      },
      loadCustomGLB: async (file: File) => {
        const url = URL.createObjectURL(file);
        const loader = new GLTFLoader();
        try {
          const gltf = await loader.loadAsync(url);
          const cleanName = file.name.replace(/\.(glb|gltf)$/i, '');
          const result = setupModelObject(gltf.scene, cleanName, true, true);
          return {
            name: cleanName,
            boneNames: result.boneNames,
            mapping: result.mapping,
          };
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Failed to parse 3D model file.';
          onError?.(msg);
          throw err;
        } finally {
          URL.revokeObjectURL(url);
        }
      },
      loadCustomFBX: async (file: File) => {
        const url = URL.createObjectURL(file);
        try {
          const object = await new FBXLoader().loadAsync(url);
          const cleanName = file.name.replace(/\.fbx$/i, '');
          const result = setupModelObject(object, cleanName, true, true);
          return { name: cleanName, boneNames: result.boneNames, mapping: result.mapping };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to parse FBX model.';
          onError?.(msg);
          throw err;
        } finally {
          URL.revokeObjectURL(url);
        }
      },
    }));

    // Initialize Three.js Scene once
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x090c12);
      scene.fog = new THREE.FogExp2(0x090c12, 0.065);
      sceneRef.current = scene;

      const camera = new THREE.PerspectiveCamera(
        42,
        container.clientWidth / Math.max(container.clientHeight, 1),
        0.05,
        80
      );
      camera.position.set(0.35, 1.55, 4.15);
      cameraRef.current = camera;

      const renderer = new THREE.WebGLRenderer({
        antialias: !settingsRef.current.lowSpecMode,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(
        settingsRef.current.lowSpecMode ? 1 : Math.min(window.devicePixelRatio, 1.5)
      );
      renderer.setSize(container.clientWidth, container.clientHeight);
      renderer.shadowMap.enabled = !settingsRef.current.lowSpecMode;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      container.appendChild(renderer.domElement);
      rendererRef.current = renderer;

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(-0.22, 0.98, 0);
      controls.enableDamping = true;
      controls.dampingFactor = 0.06;
      controls.maxPolarAngle = Math.PI * 0.495;
      controls.minDistance = 1.0;
      controls.maxDistance = 12.0;
      controls.update();
      controlsRef.current = controls;

      // Studio 3-point lighting
      const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.75);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
      keyLight.position.set(2.8, 4.8, 3.6);
      keyLight.castShadow = !settingsRef.current.lowSpecMode;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 16;
      const d = 3.2;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      scene.add(keyLight);
      keyLightRef.current = keyLight;

      const rimLight = new THREE.DirectionalLight(0x22d3ee, 1.35);
      rimLight.position.set(-2.8, 2.6, -2.5);
      scene.add(rimLight);

      const fillLight = new THREE.DirectionalLight(0x94a3b8, 0.55);
      fillLight.position.set(-3.2, 1.4, 2.2);
      scene.add(fillLight);

      // Studio floor & grid (generous space for walking/locomotion)
      const floorGroup = new THREE.Group();
      const floorGeo = new THREE.CircleGeometry(22, 64);
      const floorMat = new THREE.MeshStandardMaterial({
        color: 0x0d111a,
        roughness: 0.88,
        metalness: 0.12,
      });
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.rotation.x = -Math.PI / 2;
      floorMesh.receiveShadow = true;
      floorGroup.add(floorMesh);

      const grid = new THREE.GridHelper(18, 36, 0x1e293b, 0x141b28);
      grid.position.y = 0.002;
      floorGroup.add(grid);

      // Subtle origin reference ring
      const originRingGeo = new THREE.RingGeometry(0.68, 0.7, 64);
      const originRingMat = new THREE.MeshBasicMaterial({
        color: 0x334155,
        transparent: true,
        opacity: 0.4,
        side: THREE.DoubleSide,
      });
      const originRing = new THREE.Mesh(originRingGeo, originRingMat);
      originRing.rotation.x = -Math.PI / 2;
      originRing.position.y = 0.003;
      floorGroup.add(originRing);

      // Dynamic cyan floor reticle that tracks the character's X/Z position in 3D space
      const trackerRingGeo = new THREE.RingGeometry(0.46, 0.495, 48);
      const trackerRingMat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
      });
      const trackerRing = new THREE.Mesh(trackerRingGeo, trackerRingMat);
      trackerRing.rotation.x = -Math.PI / 2;
      trackerRing.position.y = 0.006;
      floorGroup.add(trackerRing);

      scene.add(floorGroup);
      floorGroupRef.current = floorGroup;

      // Model mount group
      const modelGroup = new THREE.Group();
      scene.add(modelGroup);
      modelGroupRef.current = modelGroup;

      // 3D Tracked landmark skeleton overlay
      const skel3D = new Skeleton3DOverlay();
      skel3D.group.visible = settingsRef.current.showLandmarks3D;
      scene.add(skel3D.group);
      skeleton3DRef.current = skel3D;

      // Load initial built-in model
      const initialId = settingsRef.current.builtInModel;
      if (initialId === 'me2') {
        const loader = new GLTFLoader();
        loader
          .loadAsync('./me2.glb')
          .then((gltf) => {
            if (!modelGroupRef.current) return;
            gltf.scene.name = 'Me2Preset';
            setupModelObject(gltf.scene, 'Me2 Avatar', false, true);
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : 'Failed to load me2.glb preset.';
            onError?.(msg);
            const fallback = createBuiltInModel('cyber');
            setupModelObject(fallback.root, 'Cyber Mannequin', false, false);
          });
      } else {
        const builtIn = createBuiltInModel(initialId);
        setupModelObject(
          builtIn.root,
          initialId === 'cyber' ? 'Cyber Mannequin' : 'Articulated Human',
          false,
          false
        );
      }

      // Resize observer
      const resizeObserver = new ResizeObserver(() => {
        if (!container) return;
        const w = container.clientWidth;
        const h = Math.max(container.clientHeight, 1);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      });
      resizeObserver.observe(container);

      // Main animation loop
      let rafId = 0;
      const prevRootPos = new THREE.Vector3(0, 0, 0);
      const deltaRootPos = new THREE.Vector3();

      const animate = () => {
        rafId = requestAnimationFrame(animate);
        const s = settingsRef.current;
        const pose = latestPoseRef.current;

        if (pose && currentModelRef.current && modelGroupRef.current) {
          prevRootPos.copy(retargeterRef.current.currentRootPosition);
          retargeterRef.current.applyPose(
            currentModelRef.current,
            restDataRef.current,
            pose,
            s,
            modelGroupRef.current
          );
          const cur = retargeterRef.current.currentRootPosition;

          // Update floor tracking reticle beneath character
          trackerRing.position.x = cur.x;
          trackerRing.position.z = cur.z;
          const airLift = Math.max(0, cur.y);
          const ringScale = Math.max(0.55, 1.0 - airLift * 0.65);
          trackerRing.scale.set(ringScale, ringScale, 1);
          trackerRingMat.opacity = Math.max(0.22, 0.65 - airLift * 0.55);

          // Optional smooth follow camera as character travels in 3D space
          if (s.followCamera) {
            deltaRootPos.subVectors(cur, prevRootPos);
            deltaRootPos.y *= 0.25;
            camera.position.add(deltaRootPos);
            controls.target.add(deltaRootPos);
          }

          if (rootPosRef) {
            rootPosRef.current.x = cur.x;
            rootPosRef.current.y = cur.y;
            rootPosRef.current.z = cur.z;
          }
        }

        if (skeleton3DRef.current) {
          skeleton3DRef.current.group.visible = s.showLandmarks3D;
          if (s.showLandmarks3D) {
            const cur = retargeterRef.current.currentRootPosition;
            // Keep raw 3D skeleton overlay beside the character as it moves in space
            skeleton3DRef.current.group.position.set(cur.x - 1.35, 0.96 + Math.max(0, cur.y), cur.z);
            skeleton3DRef.current.update(pose, s.mirror, s.confidenceThreshold);
          }
        }

        controls.update();
        renderer.render(scene, camera);
      };
      rafId = requestAnimationFrame(animate);

      return () => {
        cancelAnimationFrame(rafId);
        resizeObserver.disconnect();
        if (currentModelRef.current) {
          disposeObjectResources(currentModelRef.current);
          currentModelRef.current = null;
        }
        controls.dispose();
        skel3D.dispose();
        renderer.dispose();
        if (container.contains(renderer.domElement)) {
          container.removeChild(renderer.domElement);
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Switch built-in model when requested
    useEffect(() => {
      if (settings.modelType !== 'builtin') return;
      if (!modelGroupRef.current) return;

      const targetName =
        settings.builtInModel === 'cyber'
          ? 'CyberMannequin'
          : settings.builtInModel === 'me2'
          ? 'Me2Preset'
          : 'ArticulatedHuman';

      if (
        !customModelLoadedRef.current &&
        currentModelRef.current?.name === targetName
      ) {
        return;
      }

      let cancelled = false;
      if (settings.builtInModel === 'me2') {
        const loader = new GLTFLoader();
        loader
          .loadAsync('./me2.glb')
          .then((gltf) => {
            if (cancelled || !modelGroupRef.current) return;
            gltf.scene.name = 'Me2Preset';
            setupModelObject(gltf.scene, 'Me2 Avatar', false, true);
          })
          .catch((err) => {
            if (cancelled) return;
            const msg = err instanceof Error ? err.message : 'Failed to load me2.glb preset.';
            onError?.(msg);
          });
      } else {
        const builtIn = createBuiltInModel(settings.builtInModel);
        setupModelObject(
          builtIn.root,
          settings.builtInModel === 'cyber'
            ? 'Cyber Mannequin'
            : 'Articulated Human',
          false,
          false
        );
      }

      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settings.modelType, settings.builtInModel]);

    // Sync lowSpecMode renderer quality settings immediately
    useEffect(() => {
      const renderer = rendererRef.current;
      const keyLight = keyLightRef.current;
      if (!renderer) return;
      renderer.setPixelRatio(
        settings.lowSpecMode ? 1 : Math.min(window.devicePixelRatio, 1.5)
      );
      renderer.shadowMap.enabled = !settings.lowSpecMode;
      if (keyLight) {
        keyLight.castShadow = !settings.lowSpecMode;
      }
      if (currentModelRef.current) {
        const enableShadow = !settings.lowSpecMode;
        currentModelRef.current.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.castShadow = enableShadow;
            mesh.receiveShadow = enableShadow;
          }
        });
      }
    }, [settings.lowSpecMode]);

    // Sync bone & floor visibility
    useEffect(() => {
      if (skeletonHelperRef.current) {
        skeletonHelperRef.current.visible = settings.showBones;
      }
      if (floorGroupRef.current) {
        floorGroupRef.current.visible = settings.showFloor;
      }
    }, [settings.showBones, settings.showFloor]);

    // Sync mesh opacity without triggering redundant shader recompiles
    useEffect(() => {
      if (!currentModelRef.current) return;
      const wantTransparent = settings.meshOpacity < 0.99;
      currentModelRef.current.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          const mats = Array.isArray(mesh.material)
            ? mesh.material
            : [mesh.material];
          mats.forEach((m) => {
            if (m) {
              if (m.transparent !== wantTransparent) {
                m.transparent = wantTransparent;
                m.needsUpdate = true;
              }
              m.opacity = settings.meshOpacity;
            }
          });
        }
      });
    }, [settings.meshOpacity]);

    return (
      <div
        ref={containerRef}
        className="viewport-canvas-wrap"
        aria-label="3D Motion Retargeting Viewport"
      />
    );
  }
);

Viewport3D.displayName = 'Viewport3D';
