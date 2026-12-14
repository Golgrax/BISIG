import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { Bip01PoseRetargeter, type PoseFrame } from '../artwork/poseRetargeter';
import {
  applyMultiJointMove,
  applyMultiJointQuat,
  applyMultiJointStretch,
  avatarToMpDelta,
  cloneFrame,
  type StudioJointId,
} from './studioMath';

export type GizmoTool = 'select' | 'translate' | 'rotate' | 'scale';

export interface StudioViewport3DProps {
  frame: PoseFrame;
  isPlaying: boolean;
  selectedJoints: StudioJointId[];
  gizmoTool: GizmoTool;
  gizmoSpace?: 'world' | 'local';
  snapEnabled?: boolean;
  mirrorSymmetry?: boolean;
  unlockLimits?: boolean;
  showRig: boolean;
  autoElbowIk: boolean;
  onSelectJoint: (joint: StudioJointId | null, multiToggle?: boolean) => void;
  onLiveFrameChange: (updatedFrame: PoseFrame) => void;
  onBeginStroke?: () => void;
  onEndStroke?: () => void;
}

const JOINT_BONE_MAP: Record<StudioJointId, { boneName: string; label: string; color: number }> = {
  L_WRIST: { boneName: 'Bip01 L Hand', label: 'Left Wrist / Hand', color: 0xf472b6 },
  R_WRIST: { boneName: 'Bip01 R Hand', label: 'Right Wrist / Hand', color: 0x38bdf8 },
  L_ELBOW: { boneName: 'Bip01 L Forearm', label: 'Left Elbow', color: 0xf9a8d4 },
  R_ELBOW: { boneName: 'Bip01 R Forearm', label: 'Right Elbow', color: 0x7dd3fc },
  L_SHOULDER: { boneName: 'Bip01 L UpperArm', label: 'Left Shoulder', color: 0x4ade80 },
  R_SHOULDER: { boneName: 'Bip01 R UpperArm', label: 'Right Shoulder', color: 0x4ade80 },
  HEAD: { boneName: 'Bip01 Head', label: 'Head & Face', color: 0xfbbf24 },
  TORSO: { boneName: 'Bip01 Spine1', label: 'Torso / Spine', color: 0xa7f3d0 },
};

const RIG_BONE_PAIRS: Array<[StudioJointId, StudioJointId]> = [
  ['TORSO', 'HEAD'],
  ['TORSO', 'L_SHOULDER'],
  ['TORSO', 'R_SHOULDER'],
  ['L_SHOULDER', 'L_ELBOW'],
  ['L_ELBOW', 'L_WRIST'],
  ['R_SHOULDER', 'R_ELBOW'],
  ['R_ELBOW', 'R_WRIST'],
];

const StudioViewport3D: React.FC<StudioViewport3DProps> = ({
  frame,
  isPlaying,
  selectedJoints,
  gizmoTool,
  gizmoSpace = 'world',
  snapEnabled = false,
  mirrorSymmetry = true,
  unlockLimits = false,
  showRig,
  autoElbowIk,
  onSelectJoint,
  onLiveFrameChange,
  onBeginStroke,
  onEndStroke,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [dragHudText, setDragHudText] = useState<string>('');

  const frameRef = useRef(frame);
  const isPlayingRef = useRef(isPlaying);
  const selectedJointsRef = useRef<StudioJointId[]>(selectedJoints);
  const primaryJointRef = useRef<StudioJointId | null>(selectedJoints[selectedJoints.length - 1] ?? null);
  const gizmoToolRef = useRef(gizmoTool);
  const gizmoSpaceRef = useRef(gizmoSpace);
  const snapRef = useRef(snapEnabled);
  const mirrorSymRef = useRef(mirrorSymmetry);
  const unlockLimitsRef = useRef(unlockLimits);
  const showRigRef = useRef(showRig);
  const autoIkRef = useRef(autoElbowIk);
  const callbacksRef = useRef({
    onSelectJoint,
    onLiveFrameChange,
    onBeginStroke,
    onEndStroke,
  });

  frameRef.current = frame;
  isPlayingRef.current = isPlaying;
  selectedJointsRef.current = selectedJoints;
  primaryJointRef.current = selectedJoints[selectedJoints.length - 1] ?? null;
  gizmoToolRef.current = gizmoTool;
  gizmoSpaceRef.current = gizmoSpace;
  snapRef.current = snapEnabled;
  mirrorSymRef.current = mirrorSymmetry;
  unlockLimitsRef.current = unlockLimits;
  showRigRef.current = showRig;
  autoIkRef.current = autoElbowIk;
  callbacksRef.current = {
    onSelectJoint,
    onLiveFrameChange,
    onBeginStroke,
    onEndStroke,
  };

  const sceneRefs = useRef<{
    cameraControls?: {
      setView: (preset: 'front' | 'left' | 'right' | 'closeup') => void;
      zoomBy: (delta: number) => void;
    };
    syncGizmoSelection?: () => void;
  }>({});

  // Sync gizmo attachment / mode / space / snap whenever tool, space, snap, or selection updates
  useEffect(() => {
    sceneRefs.current.syncGizmoSelection?.();
  }, [selectedJoints, gizmoTool, gizmoSpace, snapEnabled, isPlaying]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0c1510');

    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight),
      0.08,
      30,
    );
    const orbitTarget = new THREE.Vector3(0, 1.28, 0.04);
    camera.position.set(0, 1.35, 2.38);

    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.target.copy(orbitTarget);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.minDistance = 0.8;
    orbit.maxDistance = 4.4;
    orbit.maxPolarAngle = Math.PI * 0.72;
    orbit.update();

    // Subtle Blender/Roblox studio floor grid + soft tri-light rig
    const grid = new THREE.GridHelper(4.4, 22, 0x2ea043, 0x1b2e23);
    grid.position.y = 0.01;
    scene.add(grid);

    const hemi = new THREE.HemisphereLight('#f2fff6', '#1c2b22', 1.05);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight('#fffbf0', 2.4);
    keyLight.position.set(2.0, 3.0, 3.8);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight('#d7f7e3', 1.15);
    fillLight.position.set(-1.8, 1.6, 3.0);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight('#7ee787', 1.4);
    rimLight.position.set(-2.2, 2.3, -2.0);
    scene.add(rimLight);

    const tCtrl = new TransformControls(camera, renderer.domElement);
    tCtrl.setSize(0.92);
    const tHelper = tCtrl.getHelper();
    tHelper.visible = false;
    tHelper.traverse((obj: any) => {
      obj.frustumCulled = false;
      obj.renderOrder = 1005;
      if (obj.material) {
        obj.material.depthTest = false;
        obj.material.depthWrite = false;
      }
    });
    scene.add(tHelper);

    const rigGroup = new THREE.Group();
    scene.add(rigGroup);

    const jointHandles = {} as Record<StudioJointId, THREE.Mesh>;
    const jointGeo = new THREE.SphereGeometry(0.032, 16, 16);
    (Object.keys(JOINT_BONE_MAP) as StudioJointId[]).forEach((jId) => {
      const cfg = JOINT_BONE_MAP[jId];
      const mat = new THREE.MeshBasicMaterial({
        color: cfg.color,
        transparent: true,
        opacity: 0.92,
        depthTest: false,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(jointGeo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 999;
      mesh.userData = { jointId: jId };
      rigGroup.add(mesh);
      jointHandles[jId] = mesh;
    });

    // Rig bone connector lines
    const linePositions = new Float32Array(RIG_BONE_PAIRS.length * 6);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x5fd39a,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
    });
    const rigLines = new THREE.LineSegments(lineGeo, lineMat);
    rigLines.frustumCulled = false;
    rigLines.renderOrder = 998;
    rigGroup.add(rigLines);

    let retargeter: Bip01PoseRetargeter | null = null;
    let modelRoot: THREE.Object3D | null = null;
    const boneObjects: Partial<Record<StudioJointId, THREE.Object3D>> = {};

    let isDraggingGizmo = false;
    let hoveredJoint: StudioJointId | null = null;
    const dragStartPos = new THREE.Vector3();
    const dragStartQuat = new THREE.Quaternion();
    const dragPrevPos = new THREE.Vector3();
    const dragPrevQuat = new THREE.Quaternion();
    const dragPrevScale = new THREE.Vector3(1, 1, 1);
    const workingPos = new THREE.Vector3();
    const workingQuat = new THREE.Quaternion();
    const shRefPos = new THREE.Vector3();

    const syncHandleOrient = (jId: StudioJointId, handle: THREE.Mesh) => {
      if (gizmoSpaceRef.current === 'local' && boneObjects[jId]) {
        boneObjects[jId]!.getWorldQuaternion(handle.quaternion);
      } else {
        handle.quaternion.identity();
      }
    };

    const syncGizmoSelection = () => {
      const sel = primaryJointRef.current;
      const tool = gizmoToolRef.current;
      const space = gizmoSpaceRef.current;
      const snap = snapRef.current;
      const playing = isPlayingRef.current;
      const canGizmo = Boolean(sel && tool !== 'select' && !playing && modelRoot);
      tCtrl.setRotationSnap(snap ? THREE.MathUtils.degToRad(15) : null);
      tCtrl.setTranslationSnap(snap ? 0.02 : null);
      tCtrl.setScaleSnap(snap ? 0.05 : null);
      if (canGizmo && sel) {
        const proxy = jointHandles[sel];
        if (proxy) {
          syncHandleOrient(sel, proxy);
          tCtrl.setSpace(space);
          tCtrl.setMode(tool as 'translate' | 'rotate' | 'scale');
          tCtrl.attach(proxy);
          tHelper.visible = true;
          return;
        }
      }
      tCtrl.detach();
      tHelper.visible = false;
    };
    sceneRefs.current.syncGizmoSelection = syncGizmoSelection;

    tCtrl.addEventListener('dragging-changed', (ev: any) => {
      const dragging = Boolean(ev.value);
      isDraggingGizmo = dragging;
      orbit.enabled = !dragging;

      const sel = primaryJointRef.current;
      if (dragging && sel && jointHandles[sel]) {
        const proxy = jointHandles[sel];
        if (boneObjects[sel]) {
          boneObjects[sel]!.getWorldPosition(workingPos);
          proxy.position.copy(workingPos);
        }
        proxy.scale.set(1, 1, 1);
        syncHandleOrient(sel, proxy);
        dragStartPos.copy(proxy.position);
        dragStartQuat.copy(proxy.quaternion);
        dragPrevPos.copy(proxy.position);
        dragPrevQuat.copy(proxy.quaternion);
        dragPrevScale.copy(proxy.scale);
        setDragHudText('');
        callbacksRef.current.onBeginStroke?.();
      } else if (!dragging) {
        if (sel && jointHandles[sel]) {
          jointHandles[sel].scale.set(1, 1, 1);
          syncHandleOrient(sel, jointHandles[sel]);
          if (boneObjects[sel]) {
            boneObjects[sel]!.getWorldPosition(workingPos);
            jointHandles[sel].position.copy(workingPos);
          }
        }
        setDragHudText('');
        callbacksRef.current.onEndStroke?.();
      }
    });

    tCtrl.addEventListener('objectChange', () => {
      if (!isDraggingGizmo || !retargeter) return;
      const sel = primaryJointRef.current;
      const allSel = selectedJointsRef.current;
      const tool = gizmoToolRef.current;
      if (!sel || !jointHandles[sel]) return;
      const proxy = jointHandles[sel];
      const curFrame = frameRef.current;

      if (tool === 'translate') {
        if (!unlockLimitsRef.current && (sel === 'L_WRIST' || sel === 'R_WRIST' || sel === 'L_ELBOW' || sel === 'R_ELBOW')) {
          const shId: StudioJointId = sel.startsWith('L_') ? 'L_SHOULDER' : 'R_SHOULDER';
          const shBone = boneObjects[shId];
          if (shBone) {
            shBone.getWorldPosition(shRefPos);
            const offset = proxy.position.clone().sub(shRefPos);
            const maxR = sel.endsWith('_WRIST') ? 0.62 : 0.36;
            const len = offset.length();
            if (len > maxR) {
              offset.multiplyScalar(maxR / len);
              proxy.position.copy(shRefPos).add(offset);
            } else if (len < 0.07 && len > 1e-5) {
              offset.multiplyScalar(0.07 / len);
              proxy.position.copy(shRefPos).add(offset);
            }
          }
        }

        const deltaWorld = proxy.position.clone().sub(dragPrevPos);
        if (deltaWorld.lengthSq() > 1e-10) {
          const { dx, dy, dz } = avatarToMpDelta(curFrame.pose, deltaWorld.x, deltaWorld.y, deltaWorld.z);
          const nextFrame = applyMultiJointMove(
            curFrame,
            sel,
            allSel,
            dx,
            dy,
            dz,
            autoIkRef.current,
            mirrorSymRef.current,
          );
          dragPrevPos.copy(proxy.position);
          frameRef.current = nextFrame;
          retargeter.applyFrame(nextFrame, 1, unlockLimitsRef.current);
          modelRoot?.updateMatrixWorld(true);
          const totalMoved = proxy.position.clone().sub(dragStartPos);
          setDragHudText(`Move Δ (${totalMoved.x.toFixed(2)}, ${totalMoved.y.toFixed(2)}, ${totalMoved.z.toFixed(2)})m`);
          callbacksRef.current.onLiveFrameChange(nextFrame);
        }
      } else if (tool === 'rotate') {
        // Exact left-multiplied world quaternion delta avoids Euler gimbal lock and axis skew
        const qWorldDelta = proxy.quaternion.clone().multiply(dragPrevQuat.clone().invert()).normalize();
        if (2 * Math.acos(Math.min(1, Math.abs(qWorldDelta.w))) > 1e-4) {
          const nextFrame = applyMultiJointQuat(
            curFrame,
            sel,
            allSel,
            qWorldDelta,
            mirrorSymRef.current,
          );
          dragPrevQuat.copy(proxy.quaternion);
          frameRef.current = nextFrame;
          retargeter.applyFrame(nextFrame, 1, unlockLimitsRef.current);
          modelRoot?.updateMatrixWorld(true);
          const qTotal = proxy.quaternion.clone().multiply(dragStartQuat.clone().invert());
          const degTotal = Math.round((2 * Math.acos(Math.min(1, Math.abs(qTotal.w))) * 180) / Math.PI);
          setDragHudText(`Rotate ${degTotal}° (${gizmoSpaceRef.current}${snapRef.current ? ' · 15° snap' : ''})`);
          callbacksRef.current.onLiveFrameChange(nextFrame);
        }
      } else if (tool === 'scale') {
        const avgPrev = Math.max(0.05, (dragPrevScale.x + dragPrevScale.y + dragPrevScale.z) / 3);
        const avgNow = Math.max(0.05, (proxy.scale.x + proxy.scale.y + proxy.scale.z) / 3);
        const relFactor = avgNow / avgPrev;
        if (Math.abs(relFactor - 1) > 1e-4) {
          const nextFrame = applyMultiJointStretch(curFrame, allSel, relFactor);
          dragPrevScale.copy(proxy.scale);
          frameRef.current = nextFrame;
          retargeter.applyFrame(nextFrame, 1, unlockLimitsRef.current);
          modelRoot?.updateMatrixWorld(true);
          setDragHudText(`Scale ${avgNow.toFixed(2)}x`);
          callbacksRef.current.onLiveFrameChange(nextFrame);
        }
      }
    });

    // Click picking & hover highlighting for joint handles
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let downPt = { x: 0, y: 0 };

    const pickJointAt = (clientX: number, clientY: number): StudioJointId | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const handles = Object.values(jointHandles);
      const hits = raycaster.intersectObjects(handles, false);
      if (hits.length > 0) {
        return (hits[0].object.userData?.jointId as StudioJointId | undefined) || null;
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downPt = { x: e.clientX, y: e.clientY };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (isDraggingGizmo || isPlayingRef.current) {
        hoveredJoint = null;
        return;
      }
      hoveredJoint = pickJointAt(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hoveredJoint ? 'pointer' : tCtrl.axis ? 'grabbing' : 'grab';
    };
    const onPointerUp = (e: PointerEvent) => {
      if (isDraggingGizmo || tCtrl.axis !== null) return;
      const moved = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
      if (moved > 5) return;
      const jId = pickJointAt(e.clientX, e.clientY);
      if (jId) {
        callbacksRef.current.onSelectJoint(jId, e.shiftKey || e.ctrlKey || e.metaKey);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    sceneRefs.current.cameraControls = {
      setView: (preset) => {
        if (preset === 'front') {
          orbitTarget.set(0, 1.28, 0.04);
          camera.position.set(0, 1.35, 2.38);
        } else if (preset === 'left') {
          orbitTarget.set(0, 1.28, 0.04);
          camera.position.set(2.15, 1.35, 0.62);
        } else if (preset === 'right') {
          orbitTarget.set(0, 1.28, 0.04);
          camera.position.set(-2.15, 1.35, 0.62);
        } else if (preset === 'closeup') {
          orbitTarget.set(0, 1.28, 0.14);
          camera.position.set(0, 1.32, 1.32);
        }
        orbit.target.copy(orbitTarget);
        orbit.update();
      },
      zoomBy: (delta) => {
        const dir = camera.position.clone().sub(orbit.target);
        const len = dir.length();
        const nextLen = Math.min(4.4, Math.max(0.8, len + delta));
        dir.normalize().multiplyScalar(nextLen);
        camera.position.copy(orbit.target).add(dir);
        orbit.update();
      },
    };

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load('/models/business-man.glb', (gltf) => {
      if (disposed) return;
      const root = gltf.scene;
      modelRoot = root;
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const scale = size.y > 0.001 ? 1.88 / size.y : 1;
      root.scale.setScalar(scale);
      root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);

      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.frustumCulled = false;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m: any) => {
            if (m && 'roughness' in m) {
              m.roughness = Math.max(0.55, m.roughness ?? 0.65);
            }
          });
        }
      });

      retargeter = new Bip01PoseRetargeter(root);
      (Object.keys(JOINT_BONE_MAP) as StudioJointId[]).forEach((jId) => {
        const bName = JOINT_BONE_MAP[jId].boneName;
        boneObjects[jId] =
          root.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(bName)) ??
          root.getObjectByName(bName);
      });

      scene.add(root);
      retargeter.applyFrame(frameRef.current, 1);
      root.updateMatrixWorld(true);
      (Object.keys(JOINT_BONE_MAP) as StudioJointId[]).forEach((jId) => {
        const bone = boneObjects[jId];
        if (bone && jointHandles[jId]) {
          bone.getWorldPosition(workingPos);
          jointHandles[jId].position.copy(workingPos);
        }
      });
      syncGizmoSelection();
    });

    const updateSize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(host);

    let rafId = 0;
    const renderTick = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(renderTick);

      if (retargeter && modelRoot) {
        if (!isDraggingGizmo) {
          retargeter.applyFrame(frameRef.current, isPlayingRef.current ? 0.58 : 1.0, unlockLimitsRef.current);
        }
        modelRoot.updateMatrixWorld(true);

        const sel = primaryJointRef.current;
        const selectedSet = new Set(selectedJointsRef.current);
        const tool = gizmoToolRef.current;
        const showHandles = showRigRef.current && !isPlayingRef.current;
        rigGroup.visible = showHandles || (selectedSet.size > 0 && !isPlayingRef.current);

        (Object.keys(JOINT_BONE_MAP) as StudioJointId[]).forEach((jId) => {
          const bone = boneObjects[jId];
          const handle = jointHandles[jId];
          if (!bone || !handle) return;
          if (!(isDraggingGizmo && sel === jId)) {
            bone.getWorldPosition(workingPos);
            handle.position.copy(workingPos);
            if (!isDraggingGizmo) {
              if (gizmoSpaceRef.current === 'local') {
                bone.getWorldQuaternion(workingQuat);
                handle.quaternion.copy(workingQuat);
              } else {
                handle.quaternion.identity();
              }
              handle.scale.set(1, 1, 1);
            }
          }
          const isPrimary = sel === jId;
          const isSelected = selectedSet.has(jId);
          const isHovered = hoveredJoint === jId;
          handle.visible = showHandles || isSelected;
          const mat = handle.material as THREE.MeshBasicMaterial;
          if (isPrimary) {
            handle.scale.setScalar(tool === 'scale' && isDraggingGizmo ? handle.scale.x : 1.44);
            mat.color.setHex(0xffffff);
            mat.opacity = 1;
          } else if (isSelected) {
            handle.scale.setScalar(1.36);
            mat.color.setHex(0x86efac);
            mat.opacity = 1;
          } else if (isHovered) {
            handle.scale.setScalar(1.32);
            mat.color.setHex(0xfde047);
            mat.opacity = 0.98;
          } else {
            mat.color.setHex(JOINT_BONE_MAP[jId].color);
            mat.opacity = 0.85;
          }
        });

        const posAttr = lineGeo.getAttribute('position') as THREE.BufferAttribute;
        RIG_BONE_PAIRS.forEach(([a, b], idx) => {
          const ha = jointHandles[a];
          const hb = jointHandles[b];
          if (ha && hb) {
            posAttr.setXYZ(idx * 2, ha.position.x, ha.position.y, ha.position.z);
            posAttr.setXYZ(idx * 2 + 1, hb.position.x, hb.position.y, hb.position.z);
          }
        });
        posAttr.needsUpdate = true;
      }

      orbit.update();
      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(renderTick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      tCtrl.detach();
      tCtrl.dispose();
      orbit.dispose();
      jointGeo.dispose();
      lineGeo.dispose();
      lineMat.dispose();
      Object.values(jointHandles).forEach((m) => (m.material as THREE.Material).dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
      void cloneFrame;
    };
  }, []);

  return (
    <div ref={hostRef} className="studio-viewport-3d">
      {dragHudText && (
        <div className="studio-viewport-hud-tl">
          <span>{dragHudText}</span>
        </div>
      )}
      <div className="studio-viewport-hud-bl" aria-label="Camera presets">
        <button
          type="button"
          className="studio-hud-btn"
          onClick={() => sceneRefs.current.cameraControls?.setView('front')}
        >
          Front
        </button>
        <button
          type="button"
          className="studio-hud-btn"
          onClick={() => sceneRefs.current.cameraControls?.setView('left')}
        >
          L-Side
        </button>
        <button
          type="button"
          className="studio-hud-btn"
          onClick={() => sceneRefs.current.cameraControls?.setView('right')}
        >
          R-Side
        </button>
        <button
          type="button"
          className="studio-hud-btn"
          onClick={() => sceneRefs.current.cameraControls?.setView('closeup')}
        >
          Hands
        </button>
      </div>
      <div className="studio-viewport-hud-br" aria-label="Viewport zoom controls">
        <button
          type="button"
          className="studio-hud-btn"
          title="Zoom in"
          onClick={() => sceneRefs.current.cameraControls?.zoomBy(-0.35)}
        >
          <ZoomIn size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="studio-hud-btn"
          title="Zoom out"
          onClick={() => sceneRefs.current.cameraControls?.zoomBy(0.35)}
        >
          <ZoomOut size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="studio-hud-btn"
          title="Reset camera"
          onClick={() => sceneRefs.current.cameraControls?.setView('front')}
        >
          <RotateCcw size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

export default StudioViewport3D;
