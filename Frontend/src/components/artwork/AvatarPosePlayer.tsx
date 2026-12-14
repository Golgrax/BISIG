import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  Bip01PoseRetargeter,
  interpolatePoseFrame,
  smoothPoseSequence,
  type PoseFrame,
} from './poseRetargeter';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const DEFAULT_STAGE_DIST = 2.54;
const MIN_STAGE_DIST = 1.15;
const MAX_STAGE_DIST = 4.2;

export interface AvatarPosePlayerProps {
  className?: string;
  /** 'hero' frames a larger non-rotatable bust cut by the hero curve; 'stage' is interactive rotatable/zoomable */
  framing?: 'hero' | 'stage';
  /** 'idle-still' holds calm stance; 'ily-hero' shows static "I Love You" sign; 'sign' plays live frames */
  mode?: 'idle-still' | 'ily-hero' | 'sign';
  frames?: PoseFrame[];
  isPlaying?: boolean;
  externalFrame?: PoseFrame | null;
  externalFrameRef?: React.RefObject<PoseFrame | null>;
  externalFrameGetter?: () => PoseFrame | null;
  onFrame?: (frameIndex: number) => void;
  onEnded?: () => void;
}

/**
 * Interactive 3D formal avatar renderer supporting motionless formal stance and
 * smoothed 60fps-interpolated full-body/finger/face sign retargeting with rotation & zoom.
 */
const AvatarPosePlayer: React.FC<AvatarPosePlayerProps> = ({
  className = '',
  framing = 'hero',
  mode = 'idle-still',
  frames = [],
  isPlaying = false,
  externalFrame = null,
  externalFrameRef: propFrameRef,
  externalFrameGetter,
  onFrame,
  onEnded,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);

  const modeRef = useRef(mode);
  const externalFrameRef = useRef(externalFrame);
  const propFrameRefHolder = useRef(propFrameRef);
  const frameGetterRef = useRef(externalFrameGetter);
  const isPlayingRef = useRef(isPlaying);
  const onFrameRef = useRef(onFrame);
  const onEndedRef = useRef(onEnded);
  modeRef.current = mode;
  externalFrameRef.current = externalFrame;
  propFrameRefHolder.current = propFrameRef;
  frameGetterRef.current = externalFrameGetter;
  isPlayingRef.current = isPlaying;
  onFrameRef.current = onFrame;
  onEndedRef.current = onEnded;

  // Imperative camera zoom/reset triggers exposed from Three.js scene setup to optional stage buttons
  const cameraControlsRef = useRef<{ zoomBy: (delta: number) => void; reset: () => void } | null>(
    null,
  );

  // Pre-smoothed frame buffer & continuous floating playhead for crisp 60Hz/120Hz frame lerping
  const seqRef = useRef<PoseFrame[]>([]);
  const seqHeadRef = useRef<PoseFrame | null>(null);
  const rawCountRef = useRef(0);
  const playCursorRef = useRef(0);
  const lastReportedIdxRef = useRef(-1);
  const endedFiredRef = useRef(false);

  useEffect(() => {
    if (frames.length === 0) {
      seqRef.current = [];
      seqHeadRef.current = null;
      rawCountRef.current = 0;
      playCursorRef.current = 0;
      lastReportedIdxRef.current = -1;
      endedFiredRef.current = false;
      return;
    }

    const headChanged = frames[0] !== seqHeadRef.current;
    if (headChanged || frames.length < rawCountRef.current) {
      seqHeadRef.current = frames[0];
      seqRef.current = smoothPoseSequence(frames);
      rawCountRef.current = frames.length;
      playCursorRef.current = 0;
      lastReportedIdxRef.current = -1;
      endedFiredRef.current = false;
      return;
    }

    if (frames.length > rawCountRef.current) {
      // Live WebSocket stream append: smooth full sequence cleanly so newly appended boundary interpolates
      seqRef.current = smoothPoseSequence(frames);
      rawCountRef.current = frames.length;
      endedFiredRef.current = false;
    }
  }, [frames]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const reduceMotion = () =>
      document.documentElement.classList.contains('a11y-reduce-motion') ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: framing === 'hero',
        powerPreference: 'default',
      });
    } catch {
      return;
    }

    // Cap pixelRatio at 1.5 for crisp edges without heavy HiDPI fill-rate load on low-end GPUs
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = framing === 'stage' ? 1.32 : 1.24;

    const defaultW = framing === 'stage' ? 640 : 390;
    const defaultH = framing === 'stage' ? 440 : 520;
    const width = host.clientWidth || defaultW;
    const height = host.clientHeight || defaultH;
    renderer.setSize(width, height);
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      framing === 'stage' ? 32 : 31,
      width / height,
      0.1,
      40,
    );
    if (framing === 'stage') {
      camera.position.set(0, 1.32, DEFAULT_STAGE_DIST);
      camera.lookAt(0, 1.26, 0);
    } else {
      // Generous headroom (+8cm above 1.88m crown) while lower jacket/legs stay behind lp-hero-curve
      camera.position.set(-0.02, 1.39, 2.22);
      camera.lookAt(-0.02, 1.35, 0);
    }

    scene.add(new THREE.HemisphereLight(0xf0fdf4, 0x0b2218, 1.7));

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 3.1);
    keyLight.position.set(2.2, 3.0, 4.2);
    scene.add(keyLight);

    const fillFront = new THREE.DirectionalLight(0xd1fae5, 1.35);
    fillFront.position.set(-1.5, 1.4, 3.2);
    scene.add(fillFront);

    const rimGreen = new THREE.DirectionalLight(0x3fb950, framing === 'stage' ? 2.4 : 3.2);
    rimGreen.position.set(-2.8, 2.3, -2.0);
    scene.add(rimGreen);

    const pivot = new THREE.Group();
    scene.add(pivot);

    let disposed = false;
    let visible = true;
    let poseReady = false;
    let retargeter: Bip01PoseRetargeter | null = null;

    const interactive = framing === 'stage';
    const INITIAL_YAW = 0;
    let dragging = false;
    let activePointerId: number | null = null;
    let lastX = 0;
    let lastY = 0;
    let velocityYaw = 0;
    let targetYaw = INITIAL_YAW;
    let currentYaw = INITIAL_YAW;
    let targetPitch = 0;
    let currentPitch = 0;
    let targetDist = interactive ? DEFAULT_STAGE_DIST : 2.22;
    let currentDist = targetDist;

    // Two-finger pinch zoom tracking on touch devices in stage mode
    const touchPoints = new Map<number, { x: number; y: number }>();
    let prevPinchDist: number | null = null;

    cameraControlsRef.current = {
      zoomBy: (delta: number) => {
        if (framing !== 'stage') return;
        targetDist = clamp(targetDist + delta, MIN_STAGE_DIST, MAX_STAGE_DIST);
      },
      reset: () => {
        targetYaw = INITIAL_YAW;
        targetPitch = 0;
        if (framing === 'stage') targetDist = DEFAULT_STAGE_DIST;
      },
    };

    const onPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement)?.closest?.('.bsg-stage-controls')) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      if (framing === 'stage' && e.pointerType === 'touch') {
        touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touchPoints.size === 2) {
          const pts = Array.from(touchPoints.values());
          prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          dragging = false;
          return;
        }
      }

      dragging = true;
      activePointerId = e.pointerId;
      lastX = e.clientX;
      lastY = e.clientY;
      velocityYaw = 0;
      host.classList.add('is-dragging');
      try {
        host.setPointerCapture(e.pointerId);
      } catch {
        /* ignore synthetic pointer capture failure */
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (framing === 'stage' && e.pointerType === 'touch' && touchPoints.has(e.pointerId)) {
        touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touchPoints.size === 2) {
          const pts = Array.from(touchPoints.values());
          const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (prevPinchDist !== null) {
            targetDist = clamp(targetDist - (d - prevPinchDist) * 0.008, MIN_STAGE_DIST, MAX_STAGE_DIST);
          }
          prevPinchDist = d;
          return;
        }
      }

      if (!dragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      targetYaw += dx * 0.013;
      velocityYaw = dx * 0.013;
      targetPitch = clamp(targetPitch + dy * 0.004, -0.14, 0.18);
    };

    const stopDragging = (e: PointerEvent) => {
      touchPoints.delete(e.pointerId);
      if (touchPoints.size < 2) prevPinchDist = null;
      if (!dragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
      dragging = false;
      activePointerId = null;
      host.classList.remove('is-dragging');
      targetYaw += velocityYaw * 3.5;
      try {
        if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (framing !== 'stage') return;
      e.preventDefault();
      targetDist = clamp(targetDist + e.deltaY * 0.0022, MIN_STAGE_DIST, MAX_STAGE_DIST);
    };

    const onDoubleClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement)?.closest?.('.bsg-stage-controls')) return;
      cameraControlsRef.current?.reset();
    };

    if (interactive) {
      host.addEventListener('pointerdown', onPointerDown);
      host.addEventListener('pointermove', onPointerMove);
      host.addEventListener('pointerup', stopDragging);
      host.addEventListener('pointercancel', stopDragging);
      host.addEventListener('dblclick', onDoubleClick);
      host.addEventListener('wheel', onWheel, { passive: false });
    }

    const setupAvatar = async () => {
      try {
        await MeshoptDecoder.ready;
        if (disposed) return;

        const loader = new GLTFLoader();
        loader.setMeshoptDecoder(MeshoptDecoder);

        const manGltf = await loader.loadAsync('/models/business-man.glb');
        if (disposed) return;

        const model = manGltf.scene;
        model.traverse((obj) => {
          if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
            obj.frustumCulled = false;
          }
          const mesh = obj as THREE.Mesh;
          if (mesh.material) {
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            mats.forEach((m) => {
              const std = m as THREE.MeshStandardMaterial;
              if (std.isMeshStandardMaterial) std.envMapIntensity = 0.85;
            });
          }
        });

        const baseBox = new THREE.Box3().setFromObject(model);
        const baseSize = new THREE.Vector3();
        const baseCenter = new THREE.Vector3();
        baseBox.getSize(baseSize);
        baseBox.getCenter(baseCenter);

        const targetHeight = 1.88;
        const scale = baseSize.y > 0 ? targetHeight / baseSize.y : 1;
        model.scale.setScalar(scale);
        model.position.set(-baseCenter.x * scale, -baseBox.min.y * scale, -baseCenter.z * scale);
        pivot.add(model);

        retargeter = new Bip01PoseRetargeter(model);
        if (modeRef.current === 'ily-hero') {
          retargeter.applyILoveYouHeroPose();
        } else {
          retargeter.applyNeutralSuitPose(1);
        }
        model.updateMatrixWorld(true);

        if (renderer) {
          pivot.rotation.y = currentYaw;
          renderer.render(scene, camera);
        }
        poseReady = true;
        // Trigger entrance transition after first WebGL draw, and replay whenever Hero re-enters viewport
        window.requestAnimationFrame(() => {
          if (disposed) return;
          if (renderer && framing === 'hero') renderer.render(scene, camera);
          if (visible) host.classList.add('is-ready');
        });
      } catch {
        /* ignore load errors silently */
      }
    };

    setupAvatar();

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
        if (framing === 'hero' && poseReady) {
          host.classList.toggle('is-ready', visible);
        }
      },
      { threshold: framing === 'hero' ? 0.12 : 0.05 },
    );
    io.observe(host);

    const ro = new ResizeObserver(() => {
      if (!host || !renderer) return;
      const w = host.clientWidth || defaultW;
      const h = host.clientHeight || defaultH;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (!interactive) {
        renderer.render(scene, camera);
      }
    });
    ro.observe(host);

    let raf = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      if (!interactive) return;
      raf = window.requestAnimationFrame(animate);
      if (!visible || document.hidden || !renderer) return;
      const dt = Math.min(clock.getDelta(), 0.05);
      const isStatic = reduceMotion();
      // Smooth responsiveness (prevents 1-frame MediaPipe jitter while preserving crisp sign strokes)
      const dtBlend = isStatic ? 1 : 1 - Math.exp(-24 * dt);

      const curMode = modeRef.current;
      const extFrame =
        frameGetterRef.current?.() ?? propFrameRefHolder.current?.current ?? externalFrameRef.current;
      const seq = seqRef.current;

      if (curMode === 'sign' && retargeter && (extFrame || seq.length > 0)) {
        if (extFrame) {
          retargeter.applyFrame(extFrame, dtBlend);
        } else if (seq.length > 0) {
          if (isPlayingRef.current && !isStatic) {
            playCursorRef.current = Math.min(
              playCursorRef.current + dt * 30,
              seq.length - 1,
            );
          } else if (isStatic) {
            playCursorRef.current = seq.length - 1;
          }

          const idx = Math.floor(playCursorRef.current);
          const frac = playCursorRef.current - idx;
          if (idx !== lastReportedIdxRef.current) {
            lastReportedIdxRef.current = idx;
            onFrameRef.current?.(idx);
          }

          const blended = interpolatePoseFrame(seq[idx], seq[idx + 1], frac);
          retargeter.applyFrame(blended, dtBlend);

          if (playCursorRef.current >= seq.length - 1 && !endedFiredRef.current) {
            endedFiredRef.current = true;
            onEndedRef.current?.();
          }
        }
      } else if (retargeter) {
        retargeter.applyNeutralSuitPose(Math.min(1, dtBlend * 0.75));
      }

      const damp = dragging ? 0.35 : 0.14;
      currentYaw += (targetYaw - currentYaw) * damp;
      currentPitch += (targetPitch - currentPitch) * damp;

      if (framing === 'stage') {
        currentDist += (targetDist - currentDist) * 0.16;
        const focusY = 1.28 - (currentDist - DEFAULT_STAGE_DIST) * 0.14;
        camera.position.set(0, focusY + 0.06, currentDist);
        camera.lookAt(0, focusY, 0);
      }

      pivot.rotation.y = currentYaw;
      pivot.rotation.x = currentPitch;

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(raf);
      cameraControlsRef.current = null;
      if (interactive) {
        host.removeEventListener('pointerdown', onPointerDown);
        host.removeEventListener('pointermove', onPointerMove);
        host.removeEventListener('pointerup', stopDragging);
        host.removeEventListener('pointercancel', stopDragging);
        host.removeEventListener('dblclick', onDoubleClick);
        host.removeEventListener('wheel', onWheel);
      }
      io.disconnect();
      ro.disconnect();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => m.dispose());
        }
      });
      if (renderer) {
        renderer.dispose();
        renderer.domElement.remove();
      }
    };
  }, [framing]);

  return (
    <div
      ref={hostRef}
      className={`bsg-3d-man ${framing === 'stage' ? 'bsg-3d-man--stage' : ''} ${className}`.trim()}
      aria-label={
        framing === 'stage'
          ? 'Interactive 3D formal signer avatar, drag to rotate and scroll to zoom'
          : '3D formal signer avatar forming the I Love You hand sign'
      }
    >
      {framing === 'stage' && (
        <div className="bsg-stage-controls" role="group" aria-label="3D view controls">
          <button
            type="button"
            className="bsg-stage-btn"
            onClick={() => cameraControlsRef.current?.zoomBy(-0.35)}
            aria-label="Zoom in 3D avatar"
            title="Zoom in"
          >
            <ZoomIn size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="bsg-stage-btn"
            onClick={() => cameraControlsRef.current?.zoomBy(0.35)}
            aria-label="Zoom out 3D avatar"
            title="Zoom out"
          >
            <ZoomOut size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="bsg-stage-btn"
            onClick={() => cameraControlsRef.current?.reset()}
            aria-label="Reset 3D view"
            title="Reset angle & zoom"
          >
            <RotateCcw size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
};

export default AvatarPosePlayer;
