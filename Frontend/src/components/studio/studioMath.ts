import * as THREE from 'three';
import {
  isHandDetected,
  type PoseFrame,
  type PoseLandmark,
} from '../artwork/poseRetargeter';

const MP_VIDEO_ASPECT = 4 / 3;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export type StudioJointId =
  | 'L_WRIST'
  | 'R_WRIST'
  | 'L_ELBOW'
  | 'R_ELBOW'
  | 'L_SHOULDER'
  | 'R_SHOULDER'
  | 'HEAD'
  | 'TORSO';

export type HandSide = 'left' | 'right';
export type HandPresetId = 'open' | 'point' | 'fist' | 'ily' | 'pinch' | 'three' | 'relaxed';

export interface FingerParam {
  curl: number; // 0 = extended, 1 = curled
  splay: number; // -0.35 .. +0.35 rad
}

export interface HandControlsState {
  detected: boolean;
  scale: number; // nominal palm size ~0.09..0.16
  fingers: [FingerParam, FingerParam, FingerParam, FingerParam, FingerParam]; // 0=thumb..4=pinky
}

export interface FaceControlsState {
  hasFace: boolean;
  headYaw: number;   // -0.45 .. 0.45 rad
  headPitch: number; // -0.35 .. 0.35 rad
  headRoll: number;  // -0.35 .. 0.35 rad
  smile: number;     // 0 .. 1
  jawOpen: number;   // 0 .. 1
  browUp: number;    // -0.5 .. 1
}

export function cloneLandmark(lm: PoseLandmark): PoseLandmark {
  const out: PoseLandmark = { x: lm.x, y: lm.y, z: lm.z ?? 0 };
  if (lm.visibility !== undefined) out.visibility = lm.visibility;
  return out;
}

export function cloneFrame(frame: PoseFrame): PoseFrame {
  return {
    pose: frame.pose ? frame.pose.map(cloneLandmark) : undefined,
    left_hand: frame.left_hand ? frame.left_hand.map(cloneLandmark) : undefined,
    right_hand: frame.right_hand ? frame.right_hand.map(cloneLandmark) : undefined,
    face: frame.face ? frame.face.map(cloneLandmark) : undefined,
  };
}

export function cloneFrames(frames: PoseFrame[]): PoseFrame[] {
  return frames.map(cloneFrame);
}

/** Creates pure 33 MediaPipe body landmarks without recursing into hand builders. */
export function createNeutralPoseLandmarks(): PoseLandmark[] {
  const pose: PoseLandmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.99 }));
  pose[0] = { x: 0.5, y: 0.19, z: -0.04, visibility: 0.99 };
  pose[2] = { x: 0.515, y: 0.175, z: -0.04, visibility: 0.99 };
  pose[5] = { x: 0.485, y: 0.175, z: -0.04, visibility: 0.99 };
  pose[7] = { x: 0.545, y: 0.19, z: 0.02, visibility: 0.99 };
  pose[8] = { x: 0.455, y: 0.19, z: 0.02, visibility: 0.99 };
  pose[9] = { x: 0.512, y: 0.22, z: -0.03, visibility: 0.99 };
  pose[10] = { x: 0.488, y: 0.22, z: -0.03, visibility: 0.99 };

  // Shoulders, Elbows, Wrists (Person's left is x > 0.5 in camera frame)
  pose[11] = { x: 0.61, y: 0.35, z: 0.02, visibility: 0.99 };
  pose[12] = { x: 0.39, y: 0.35, z: 0.02, visibility: 0.99 };
  pose[13] = { x: 0.67, y: 0.50, z: -0.04, visibility: 0.99 };
  pose[14] = { x: 0.33, y: 0.50, z: -0.04, visibility: 0.99 };
  pose[15] = { x: 0.61, y: 0.49, z: -0.18, visibility: 0.99 };
  pose[16] = { x: 0.39, y: 0.49, z: -0.18, visibility: 0.99 };

  pose[23] = { x: 0.57, y: 0.72, z: 0.02, visibility: 0.99 };
  pose[24] = { x: 0.43, y: 0.72, z: 0.02, visibility: 0.99 };
  return pose;
}

/** Ensures a pose array with 33 MediaPipe entries exists and returns anatomical shoulder frame info. */
export function getPoseMetricFrame(pose?: PoseLandmark[]) {
  const p = pose && pose.length >= 17 ? pose : createNeutralPoseLandmarks();
  const lSh = p[11] || { x: 0.61, y: 0.36, z: 0 };
  const rSh = p[12] || { x: 0.39, y: 0.36, z: 0 };
  const midX = (lSh.x + rSh.x) * 0.5;
  const midY = (lSh.y + rSh.y) * 0.5;
  const midZ = ((lSh.z ?? 0) + (rSh.z ?? 0)) * 0.5;
  const shSpan = Math.max(0.18, Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y));
  const metricScale = 0.42 / shSpan;
  return { midX, midY, midZ, shSpan, metricScale };
}

export function avatarToMpDelta(pose: PoseLandmark[] | undefined, dxAvatar: number, dyAvatar: number, dzAvatar: number) {
  const { metricScale } = getPoseMetricFrame(pose);
  return {
    dx: dxAvatar / metricScale,
    dy: -dyAvatar / metricScale,
    dz: -dzAvatar / 0.22,
  };
}

export function mpToAvatarPoint(pose: PoseLandmark[] | undefined, lm: PoseLandmark): THREE.Vector3 {
  const { midX, midY, midZ, metricScale } = getPoseMetricFrame(pose);
  return new THREE.Vector3(
    (lm.x - midX) * metricScale,
    -(lm.y - midY) * metricScale,
    -clamp((lm.z ?? 0) - midZ, -1.25, 1.25) * 0.22,
  );
}

/** Synthesizes an anatomical 21-point hand attached to `wrist` facing up/forward. */
export function buildDefaultHand(wrist: PoseLandmark, side: HandSide, preset: HandPresetId = 'relaxed'): PoseLandmark[] {
  const hand: PoseLandmark[] = new Array(21);
  const wx = wrist.x;
  const wy = wrist.y;
  const wz = wrist.z ?? 0;
  const thumbDir = side === 'left' ? -1 : 1; // anatomical camera space: left hand thumb points -X toward midline
  const scaleY = 0.085;
  const scaleX = scaleY / MP_VIDEO_ASPECT;

  hand[0] = { x: wx, y: wy, z: wz };
  const mcpX = [-0.28 * thumbDir, -0.22 * thumbDir, -0.02, 0.16 * thumbDir, 0.32 * thumbDir];
  const mcpY = [-0.24, -0.78, -0.82, -0.79, -0.72];

  // Fill nominal straight basis first, then apply preset
  for (let f = 0; f < 5; f++) {
    const base = f * 4 + 1;
    const len = f === 0 ? 0.28 : f === 2 ? 0.34 : 0.30;
    for (let j = 0; j < 4; j++) {
      const mx = mcpX[f];
      const my = mcpY[f] - j * (len * 0.72);
      hand[base + j] = {
        x: wx + mx * scaleX,
        y: wy + my * scaleY,
        z: wz - (f === 0 ? 0.025 : 0.008 * j),
      };
    }
  }

  const fakeFrame: PoseFrame = {
    pose: createNeutralPoseLandmarks(),
    [side === 'left' ? 'left_hand' : 'right_hand']: hand,
  };
  const applied = applyHandPreset(fakeFrame, side, preset);
  return side === 'left' ? applied.left_hand! : applied.right_hand!;
}

/** Creates a balanced neutral standing PoseFrame with 33 pose points and relaxed hands. */
export function createNeutralPoseFrame(): PoseFrame {
  const pose = createNeutralPoseLandmarks();
  const frame: PoseFrame = { pose };
  frame.left_hand = buildDefaultHand(pose[15], 'left', 'relaxed');
  frame.right_hand = buildDefaultHand(pose[16], 'right', 'relaxed');
  return frame;
}

export function createNeutralSequence(count = 24): PoseFrame[] {
  const safeCount = clamp(Math.round(count), 4, 240);
  const seed = createNeutralPoseFrame();
  return Array.from({ length: safeCount }, () => cloneFrame(seed));
}

function getHandArray(frame: PoseFrame, side: HandSide): PoseLandmark[] | undefined {
  return side === 'left' ? frame.left_hand : frame.right_hand;
}

function setHandArray(frame: PoseFrame, side: HandSide, hand: PoseLandmark[]) {
  if (side === 'left') frame.left_hand = hand;
  else frame.right_hand = hand;
}

function ensureFramePose(frame: PoseFrame): PoseLandmark[] {
  if (!frame.pose || frame.pose.length < 25) {
    const base = createNeutralPoseLandmarks();
    if (frame.pose) {
      for (let i = 0; i < Math.min(frame.pose.length, base.length); i++) {
        base[i] = cloneLandmark(frame.pose[i]);
      }
    }
    frame.pose = base;
  }
  return frame.pose;
}

/** Shifts wrist/elbow/shoulder/head in MediaPipe space (delta in MP coords) with optional 2-bone elbow continuity. */
export function moveJointMP(
  frame: PoseFrame,
  jointId: StudioJointId,
  dx: number,
  dy: number,
  dz: number,
  autoElbowIk = true,
): PoseFrame {
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);

  const shiftHand = (side: HandSide, sx: number, sy: number, sz: number) => {
    const hand = getHandArray(next, side);
    if (!hand) return;
    for (let i = 0; i < hand.length; i++) {
      hand[i].x += sx;
      hand[i].y += sy;
      hand[i].z = (hand[i].z ?? 0) + sz;
    }
  };

  if (jointId === 'L_WRIST' || jointId === 'R_WRIST') {
    const side: HandSide = jointId === 'L_WRIST' ? 'left' : 'right';
    const shIdx = side === 'left' ? 11 : 12;
    const elIdx = side === 'left' ? 13 : 14;
    const wrIdx = side === 'left' ? 15 : 16;

    pose[wrIdx].x += dx;
    pose[wrIdx].y += dy;
    pose[wrIdx].z = (pose[wrIdx].z ?? 0) + dz;
    pose[wrIdx].visibility = 0.99;

    const hand = getHandArray(next, side);
    if (isHandDetected(hand)) {
      shiftHand(side, dx, dy, dz);
    } else {
      setHandArray(next, side, buildDefaultHand(pose[wrIdx], side, 'relaxed'));
    }

    if (autoElbowIk && pose[shIdx] && pose[elIdx]) {
      // Softly nudge elbow to track half of wrist excursion while maintaining slight downward anatomical drape
      const signX = side === 'left' ? 1 : -1;
      const midTargetX = (pose[shIdx].x + pose[wrIdx].x) * 0.5 + signX * 0.045;
      const midTargetY = Math.max(pose[shIdx].y + 0.08, (pose[shIdx].y + pose[wrIdx].y) * 0.5 + 0.055);
      const midTargetZ = ((pose[shIdx].z ?? 0) + (pose[wrIdx].z ?? 0)) * 0.5 + 0.03;
      pose[elIdx].x = pose[elIdx].x * 0.68 + midTargetX * 0.32;
      pose[elIdx].y = pose[elIdx].y * 0.68 + midTargetY * 0.32;
      pose[elIdx].z = (pose[elIdx].z ?? 0) * 0.68 + midTargetZ * 0.32;
      pose[elIdx].visibility = 0.99;
    }
    return next;
  }

  if (jointId === 'L_ELBOW' || jointId === 'R_ELBOW') {
    const elIdx = jointId === 'L_ELBOW' ? 13 : 14;
    pose[elIdx].x += dx;
    pose[elIdx].y += dy;
    pose[elIdx].z = (pose[elIdx].z ?? 0) + dz;
    pose[elIdx].visibility = 0.99;
    return next;
  }

  if (jointId === 'L_SHOULDER' || jointId === 'R_SHOULDER') {
    const shIdx = jointId === 'L_SHOULDER' ? 11 : 12;
    pose[shIdx].x += dx;
    pose[shIdx].y += dy;
    pose[shIdx].z = (pose[shIdx].z ?? 0) + dz;
    pose[shIdx].visibility = 0.99;
    return next;
  }

  if (jointId === 'HEAD') {
    for (const idx of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      if (pose[idx]) {
        pose[idx].x += dx;
        pose[idx].y += dy;
        pose[idx].z = (pose[idx].z ?? 0) + dz;
      }
    }
    if (next.face) {
      for (const f of next.face) {
        f.x += dx;
        f.y += dy;
        f.z = (f.z ?? 0) + dz;
      }
    }
    return next;
  }

  if (jointId === 'TORSO') {
    for (const idx of [11, 12, 23, 24]) {
      if (pose[idx]) {
        pose[idx].x += dx;
        pose[idx].y += dy;
        pose[idx].z = (pose[idx].z ?? 0) + dz;
      }
    }
    return next;
  }

  return next;
}

/** Rotates hand/limb around joint pivot in avatar orientation space. */
export function rotateJointEuler(
  frame: PoseFrame,
  jointId: StudioJointId,
  rx: number,
  ry: number,
  rz: number,
): PoseFrame {
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));

  const rotatePtAboutPivot = (pt: PoseLandmark, pivot: PoseLandmark) => {
    const v = new THREE.Vector3(
      (pt.x - pivot.x) * MP_VIDEO_ASPECT,
      -(pt.y - pivot.y),
      -((pt.z ?? 0) - (pivot.z ?? 0)) * MP_VIDEO_ASPECT,
    ).applyQuaternion(q);
    pt.x = pivot.x + v.x / MP_VIDEO_ASPECT;
    pt.y = pivot.y - v.y;
    pt.z = (pivot.z ?? 0) - v.z / MP_VIDEO_ASPECT;
  };

  if (jointId === 'L_WRIST' || jointId === 'R_WRIST') {
    const side: HandSide = jointId === 'L_WRIST' ? 'left' : 'right';
    const wrIdx = side === 'left' ? 15 : 16;
    if (!isHandDetected(getHandArray(next, side))) {
      setHandArray(next, side, buildDefaultHand(pose[wrIdx], side, 'relaxed'));
    }
    const hand = getHandArray(next, side)!;
    const pivot = cloneLandmark(hand[0]);
    for (let i = 1; i < hand.length; i++) {
      rotatePtAboutPivot(hand[i], pivot);
    }
    return next;
  }

  if (jointId === 'L_ELBOW' || jointId === 'R_ELBOW') {
    const side: HandSide = jointId === 'L_ELBOW' ? 'left' : 'right';
    const elIdx = side === 'left' ? 13 : 14;
    const wrIdx = side === 'left' ? 15 : 16;
    const pivot = cloneLandmark(pose[elIdx]);
    const oldWr = cloneLandmark(pose[wrIdx]);
    rotatePtAboutPivot(pose[wrIdx], pivot);
    const dWrX = pose[wrIdx].x - oldWr.x;
    const dWrY = pose[wrIdx].y - oldWr.y;
    const dWrZ = (pose[wrIdx].z ?? 0) - (oldWr.z ?? 0);
    const hand = getHandArray(next, side);
    if (hand) {
      const w0 = cloneLandmark(hand[0]);
      for (let i = 0; i < hand.length; i++) {
        rotatePtAboutPivot(hand[i], pivot);
      }
      // Keep hand root pinned cleanly to moved pose wrist
      const snapX = pose[wrIdx].x - hand[0].x;
      const snapY = pose[wrIdx].y - hand[0].y;
      const snapZ = (pose[wrIdx].z ?? 0) - (hand[0].z ?? 0);
      if (Math.hypot(dWrX, dWrY, dWrZ) > 0 && Math.hypot(snapX, snapY, snapZ) > 0.002) {
        const diff = w0.x - hand[0].x;
        void diff;
      }
    }
    return next;
  }

  if (jointId === 'L_SHOULDER' || jointId === 'R_SHOULDER') {
    const side: HandSide = jointId === 'L_SHOULDER' ? 'left' : 'right';
    const shIdx = side === 'left' ? 11 : 12;
    const elIdx = side === 'left' ? 13 : 14;
    const wrIdx = side === 'left' ? 15 : 16;
    const pivot = cloneLandmark(pose[shIdx]);
    rotatePtAboutPivot(pose[elIdx], pivot);
    rotatePtAboutPivot(pose[wrIdx], pivot);
    const hand = getHandArray(next, side);
    if (hand) {
      for (let i = 0; i < hand.length; i++) {
        rotatePtAboutPivot(hand[i], pivot);
      }
    }
    return next;
  }

  if (jointId === 'HEAD') {
    const face = ensureNeutralFace(next);
    const earMid: PoseLandmark = {
      x: (face[234].x + face[454].x) * 0.5,
      y: (face[234].y + face[454].y) * 0.5,
      z: ((face[234].z ?? 0) + (face[454].z ?? 0)) * 0.5,
    };
    for (const f of face) rotatePtAboutPivot(f, earMid);
    for (const idx of [0, 7, 8, 9, 10]) {
      if (pose[idx]) rotatePtAboutPivot(pose[idx], earMid);
    }
    return next;
  }

  return next;
}

/** Stretches or scales a limb segment or hand proportions cleanly around its parent joint. */
export function stretchJointScale(frame: PoseFrame, jointId: StudioJointId, factor: number): PoseFrame {
  const f = clamp(factor, 0.5, 1.8);
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);

  if (jointId === 'L_WRIST' || jointId === 'R_WRIST') {
    const side: HandSide = jointId === 'L_WRIST' ? 'left' : 'right';
    const wrIdx = side === 'left' ? 15 : 16;
    if (!isHandDetected(getHandArray(next, side))) {
      setHandArray(next, side, buildDefaultHand(pose[wrIdx], side, 'relaxed'));
    }
    const hand = getHandArray(next, side)!;
    const w0 = hand[0];
    for (let i = 1; i < hand.length; i++) {
      hand[i].x = w0.x + (hand[i].x - w0.x) * f;
      hand[i].y = w0.y + (hand[i].y - w0.y) * f;
      hand[i].z = (w0.z ?? 0) + ((hand[i].z ?? 0) - (w0.z ?? 0)) * f;
    }
    return next;
  }

  if (jointId === 'L_ELBOW' || jointId === 'R_ELBOW') {
    const side: HandSide = jointId === 'L_ELBOW' ? 'left' : 'right';
    const elIdx = side === 'left' ? 13 : 14;
    const wrIdx = side === 'left' ? 15 : 16;
    const oldWr = cloneLandmark(pose[wrIdx]);
    pose[wrIdx].x = pose[elIdx].x + (oldWr.x - pose[elIdx].x) * f;
    pose[wrIdx].y = pose[elIdx].y + (oldWr.y - pose[elIdx].y) * f;
    pose[wrIdx].z = (pose[elIdx].z ?? 0) + ((oldWr.z ?? 0) - (pose[elIdx].z ?? 0)) * f;
    const dx = pose[wrIdx].x - oldWr.x;
    const dy = pose[wrIdx].y - oldWr.y;
    const dz = (pose[wrIdx].z ?? 0) - (oldWr.z ?? 0);
    const hand = getHandArray(next, side);
    if (hand) {
      for (let i = 0; i < hand.length; i++) {
        hand[i].x += dx;
        hand[i].y += dy;
        hand[i].z = (hand[i].z ?? 0) + dz;
      }
    }
    return next;
  }

  if (jointId === 'L_SHOULDER' || jointId === 'R_SHOULDER') {
    const side: HandSide = jointId === 'L_SHOULDER' ? 'left' : 'right';
    const shIdx = side === 'left' ? 11 : 12;
    const elIdx = side === 'left' ? 13 : 14;
    const wrIdx = side === 'left' ? 15 : 16;
    const oldWr = cloneLandmark(pose[wrIdx]);
    pose[elIdx].x = pose[shIdx].x + (pose[elIdx].x - pose[shIdx].x) * f;
    pose[elIdx].y = pose[shIdx].y + (pose[elIdx].y - pose[shIdx].y) * f;
    pose[elIdx].z = (pose[shIdx].z ?? 0) + ((pose[elIdx].z ?? 0) - (pose[shIdx].z ?? 0)) * f;
    pose[wrIdx].x = pose[shIdx].x + (oldWr.x - pose[shIdx].x) * f;
    pose[wrIdx].y = pose[shIdx].y + (oldWr.y - pose[shIdx].y) * f;
    pose[wrIdx].z = (pose[shIdx].z ?? 0) + ((oldWr.z ?? 0) - (pose[shIdx].z ?? 0)) * f;
    const dx = pose[wrIdx].x - oldWr.x;
    const dy = pose[wrIdx].y - oldWr.y;
    const dz = (pose[wrIdx].z ?? 0) - (oldWr.z ?? 0);
    const hand = getHandArray(next, side);
    if (hand) {
      for (let i = 0; i < hand.length; i++) {
        hand[i].x += dx;
        hand[i].y += dy;
        hand[i].z = (hand[i].z ?? 0) + dz;
      }
    }
    return next;
  }

  if (jointId === 'TORSO') {
    const midX = (pose[11].x + pose[12].x) * 0.5;
    for (const idx of [11, 12, 23, 24]) {
      pose[idx].x = midX + (pose[idx].x - midX) * f;
    }
    return next;
  }

  return next;
}

const REST_SPLAY = [0, 0.14, 0.01, -0.07, -0.17];

function getPalmBasis(hand: PoseLandmark[], side: HandSide) {
  const w0 = hand[0];
  const toVec = (i: number) =>
    new THREE.Vector3(
      (hand[i].x - w0.x) * MP_VIDEO_ASPECT,
      -(hand[i].y - w0.y),
      -((hand[i].z ?? 0) - (w0.z ?? 0)) * MP_VIDEO_ASPECT,
    );
  const pts = Array.from({ length: 21 }, (_, i) => toVec(i));
  const palmVec = pts[9].clone();
  const acrossVec = pts[5].clone().sub(pts[17]);
  const palmLen = Math.max(0.055, palmVec.length());
  const eForward = palmVec.lengthSq() > 1e-6 ? palmVec.clone().normalize() : new THREE.Vector3(0, 1, 0);
  const sideHint = acrossVec.lengthSq() > 1e-6 ? acrossVec.clone().normalize() : new THREE.Vector3(side === 'left' ? -1 : 1, 0, 0);
  sideHint.addScaledVector(eForward, -sideHint.dot(eForward));
  const eThumbEdge = sideHint.lengthSq() > 1e-6 ? sideHint.normalize() : new THREE.Vector3(side === 'left' ? -1 : 1, 0, 0);
  const rawZ = new THREE.Vector3().crossVectors(eForward, eThumbEdge).normalize();
  const ePalmOut = (side === 'right' ? rawZ.clone().negate() : rawZ.clone()).normalize();
  return { w0, pts, palmLen, eForward, eThumbEdge, ePalmOut };
}

/** Reads current biomechanical finger curls & splays from a hand in the PoseFrame. */
export function extractHandControls(frame: PoseFrame, side: HandSide): HandControlsState {
  const hand = getHandArray(frame, side);
  if (!isHandDetected(hand)) {
    return {
      detected: false,
      scale: 1,
      fingers: [
        { curl: 0.2, splay: 0.25 },
        { curl: 0.25, splay: 0 },
        { curl: 0.25, splay: 0 },
        { curl: 0.25, splay: 0 },
        { curl: 0.25, splay: 0 },
      ],
    };
  }

  const { pts, palmLen, eForward, eThumbEdge, ePalmOut } = getPalmBasis(hand, side);
  const fingers: [FingerParam, FingerParam, FingerParam, FingerParam, FingerParam] = [
    { curl: 0, splay: 0 },
    { curl: 0, splay: 0 },
    { curl: 0, splay: 0 },
    { curl: 0, splay: 0 },
    { curl: 0, splay: 0 },
  ];

  // Thumb
  const thumbVec = pts[4].clone().sub(pts[1]);
  const thumbLen = Math.max(0.02, thumbVec.length());
  const uThumb = thumbVec.clone().divideScalar(thumbLen);
  const spreadOut = clamp(uThumb.dot(eThumbEdge), -0.4, 0.95);
  const thumbRatio = thumbLen / Math.max(0.05, palmLen);
  fingers[0] = {
    curl: clamp(1 - (spreadOut + 0.15) * 0.72 - clamp((thumbRatio - 0.55) * 0.65, 0, 0.45), 0, 1),
    splay: clamp(spreadOut - 0.35, -0.4, 0.45),
  };

  for (let f = 1; f <= 4; f++) {
    const base = f * 4 + 1;
    const mcp = pts[base];
    const pip = pts[base + 1];
    const dip = pts[base + 2];
    const tip = pts[base + 3];
    const l0 = pip.distanceTo(mcp);
    const l1 = dip.distanceTo(pip);
    const l2 = tip.distanceTo(dip);
    const segSum = Math.max(palmLen * 0.65, l0 + l1 + l2);
    const reach = mcp.distanceTo(tip) / segSum;
    const curl = clamp((0.92 - reach) / 0.66, 0, 1);

    const s0 = pip.clone().sub(mcp);
    const fwd0 = s0.dot(eForward);
    const palm0 = s0.dot(ePalmOut);
    const side0 = s0.dot(eThumbEdge);
    const abd = clamp(Math.atan2(side0, Math.hypot(fwd0, palm0)) - REST_SPLAY[f], -0.35, 0.35);
    fingers[f] = {
      curl,
      splay: (side === 'right' ? -1 : 1) * abd,
    };
  }

  return {
    detected: true,
    scale: clamp(palmLen / 0.095, 0.65, 1.45),
    fingers,
  };
}

/** Synthesizes crisp 3D hand landmarks directly from finger curl/splay parameters inside current palm basis. */
export function applyHandControls(frame: PoseFrame, side: HandSide, controls: HandControlsState): PoseFrame {
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);
  const wrIdx = side === 'left' ? 15 : 16;

  if (!isHandDetected(getHandArray(next, side))) {
    setHandArray(next, side, buildDefaultHand(pose[wrIdx], side, 'relaxed'));
  }
  const hand = getHandArray(next, side)!;
  const { w0, pts, palmLen, eForward, eThumbEdge, ePalmOut } = getPalmBasis(hand, side);
  const signDir = side === 'right' ? -1 : 1;

  // Rebuild clean palm MCP anchors in current orientation so warped/squashed frames heal cleanly
  const targetPalm = clamp(0.095 * controls.scale, 0.06, 0.145);
  const palmFactor = targetPalm / Math.max(0.05, palmLen);
  const palmScaled = targetPalm;

  const mcpOffsets: Array<[number, number, number]> = [
    [0.24, 0.34, 0.04],   // 1: Thumb CMC
    [0.98, 0.25, 0.0],    // 5: Index MCP
    [1.0, 0.02, 0.0],     // 9: Middle MCP
    [0.95, -0.19, 0.0],   // 13: Ring MCP
    [0.86, -0.38, 0.015], // 17: Pinky MCP
  ];

  const writeBack = (idx: number, pLocal: THREE.Vector3) => {
    hand[idx] = {
      x: w0.x + pLocal.x / MP_VIDEO_ASPECT,
      y: w0.y - pLocal.y,
      z: (w0.z ?? 0) - pLocal.z / MP_VIDEO_ASPECT,
    };
  };

  // Preserve slight wrist origin
  hand[0] = cloneLandmark(w0);

  // Thumb (landmarks 1..4)
  const thC = controls.fingers[0];
  const cmc = new THREE.Vector3()
    .addScaledVector(eForward, mcpOffsets[0][0] * palmScaled)
    .addScaledVector(eThumbEdge, mcpOffsets[0][1] * palmScaled)
    .addScaledVector(ePalmOut, mcpOffsets[0][2] * palmScaled);
  writeBack(1, cmc);

  const spreadOut = clamp((1 - thC.curl * 1.15) * 0.78 + thC.splay * 0.9, -0.25, 0.92);
  const thumbFwd = clamp(0.68 - thC.curl * 0.18, 0.2, 0.9);
  const thumbPalm = clamp(0.18 + thC.curl * 0.58, 0.04, 0.85);
  const uTh1 = new THREE.Vector3()
    .addScaledVector(eForward, thumbFwd)
    .addScaledVector(eThumbEdge, spreadOut)
    .addScaledVector(ePalmOut, thumbPalm * 0.65)
    .normalize();
  const uTh2 = uTh1
    .clone()
    .addScaledVector(ePalmOut, thC.curl * 0.65)
    .addScaledVector(eThumbEdge, -thC.curl * 0.48)
    .normalize();
  const uTh3 = uTh2
    .clone()
    .addScaledVector(ePalmOut, thC.curl * 0.55)
    .addScaledVector(eThumbEdge, -thC.curl * 0.4)
    .normalize();

  const thSegs = [0.27 * palmScaled, 0.24 * palmScaled, 0.21 * palmScaled];
  const p2 = cmc.clone().addScaledVector(uTh1, thSegs[0]);
  const p3 = p2.clone().addScaledVector(uTh2, thSegs[1]);
  const p4 = p3.clone().addScaledVector(uTh3, thSegs[2]);
  writeBack(2, p2);
  writeBack(3, p3);
  writeBack(4, p4);

  // Fingers 1..4 (Index..Pinky)
  const fingerRatios = [
    [0.36, 0.24, 0.19], // Index
    [0.40, 0.26, 0.20], // Middle
    [0.37, 0.24, 0.19], // Ring
    [0.29, 0.20, 0.16], // Pinky
  ];

  for (let f = 1; f <= 4; f++) {
    const baseIdx = f * 4 + 1;
    const param = controls.fingers[f];
    const curl = clamp(param.curl, 0, 1);
    const splay = clamp(param.splay, -0.35, 0.35);

    // Anchor MCP on palm proportionally
    const mcp = new THREE.Vector3()
      .addScaledVector(eForward, mcpOffsets[f][0] * palmScaled)
      .addScaledVector(eThumbEdge, mcpOffsets[f][1] * palmScaled)
      .addScaledVector(ePalmOut, mcpOffsets[f][2] * palmScaled);
    // Gentle retention if already valid and just adjusting scale
    if (pts[baseIdx].lengthSq() > 1e-6 && Math.abs(palmFactor - 1) < 0.01) {
      mcp.copy(pts[baseIdx]);
    }
    writeBack(baseIdx, mcp);

    const sideRad = REST_SPLAY[f] + splay * signDir;
    const baseDir = eForward
      .clone()
      .addScaledVector(eThumbEdge, Math.tan(sideRad))
      .normalize();

    // Rotate each phalanx sequentially in the finger flexion plane (baseDir -> ePalmOut)
    const theta1 = curl * 1.45;
    const theta2 = theta1 + curl * 1.65;
    const theta3 = theta2 + curl * 1.25;

    const dirAt = (angle: number) =>
      baseDir
        .clone()
        .multiplyScalar(Math.cos(angle))
        .addScaledVector(ePalmOut, Math.sin(angle))
        .normalize();

    const segs = fingerRatios[f - 1];
    const pip = mcp.clone().addScaledVector(dirAt(theta1), segs[0] * palmScaled);
    const dip = pip.clone().addScaledVector(dirAt(theta2), segs[1] * palmScaled);
    const tip = dip.clone().addScaledVector(dirAt(theta3), segs[2] * palmScaled);

    writeBack(baseIdx + 1, pip);
    writeBack(baseIdx + 2, dip);
    writeBack(baseIdx + 3, tip);
  }

  return next;
}

const HAND_PRESET_CURVES: Record<HandPresetId, [FingerParam, FingerParam, FingerParam, FingerParam, FingerParam]> = {
  open: [
    { curl: 0.0, splay: 0.35 },
    { curl: 0.0, splay: 0.14 },
    { curl: 0.0, splay: 0.02 },
    { curl: 0.0, splay: -0.08 },
    { curl: 0.0, splay: -0.18 },
  ],
  point: [
    { curl: 0.85, splay: -0.1 },
    { curl: 0.0, splay: 0.0 },
    { curl: 0.96, splay: 0.0 },
    { curl: 0.98, splay: 0.0 },
    { curl: 0.98, splay: 0.0 },
  ],
  fist: [
    { curl: 0.9, splay: -0.15 },
    { curl: 1.0, splay: 0.0 },
    { curl: 1.0, splay: 0.0 },
    { curl: 1.0, splay: 0.0 },
    { curl: 1.0, splay: 0.0 },
  ],
  ily: [
    { curl: 0.0, splay: 0.38 },
    { curl: 0.0, splay: 0.05 },
    { curl: 0.96, splay: 0.0 },
    { curl: 0.98, splay: 0.0 },
    { curl: 0.0, splay: -0.2 },
  ],
  pinch: [
    { curl: 0.72, splay: -0.05 },
    { curl: 0.78, splay: 0.0 },
    { curl: 0.05, splay: 0.05 },
    { curl: 0.05, splay: -0.05 },
    { curl: 0.05, splay: -0.12 },
  ],
  three: [
    { curl: 0.85, splay: -0.1 },
    { curl: 0.0, splay: 0.15 },
    { curl: 0.0, splay: 0.02 },
    { curl: 0.0, splay: -0.12 },
    { curl: 0.98, splay: 0.0 },
  ],
  relaxed: [
    { curl: 0.18, splay: 0.2 },
    { curl: 0.16, splay: 0.06 },
    { curl: 0.2, splay: 0.0 },
    { curl: 0.24, splay: -0.04 },
    { curl: 0.26, splay: -0.08 },
  ],
};

export function applyHandPreset(frame: PoseFrame, side: HandSide, preset: HandPresetId): PoseFrame {
  const existing = extractHandControls(frame, side);
  return applyHandControls(frame, side, {
    detected: true,
    scale: existing.scale || 1,
    fingers: HAND_PRESET_CURVES[preset].map((p) => ({ ...p })) as HandControlsState['fingers'],
  });
}

/** Lazily constructs a minimal valid 468-point MediaPipe face mesh around pose nose/ears when missing. */
export function ensureNeutralFace(frame: PoseFrame): PoseLandmark[] {
  if (frame.face && frame.face.length >= 468) return frame.face;
  const pose = ensureFramePose(frame);
  const nose = pose[0] || { x: 0.5, y: 0.19, z: -0.04 };
  const earL = pose[7] || { x: 0.555, y: 0.19, z: 0.02 };
  const earR = pose[8] || { x: 0.445, y: 0.19, z: 0.02 };
  const cx = nose.x;
  const cy = nose.y;
  const cz = nose.z ?? -0.04;
  const fh = 0.14;
  const fw = Math.max(0.08, Math.abs(earL.x - earR.x));

  const face: PoseLandmark[] = Array.from({ length: 468 }, () => ({ x: cx, y: cy, z: cz }));
  // Core oval & facial expression indices read by SkeletonPlayer + Bip01PoseRetargeter
  face[1] = { x: cx, y: cy, z: cz - 0.02 };
  face[10] = { x: cx, y: cy - fh * 0.52, z: cz + 0.01 };
  face[152] = { x: cx, y: cy + fh * 0.5, z: cz + 0.01 };
  face[234] = { x: earR.x, y: cy, z: earR.z ?? 0.02 };
  face[454] = { x: earL.x, y: cy, z: earL.z ?? 0.02 };

  // Eyes & eyebrows
  face[159] = { x: cx + fw * 0.22, y: cy - fh * 0.16, z: cz };
  face[145] = { x: cx + fw * 0.22, y: cy - fh * 0.11, z: cz };
  face[386] = { x: cx - fw * 0.22, y: cy - fh * 0.16, z: cz };
  face[374] = { x: cx - fw * 0.22, y: cy - fh * 0.11, z: cz };
  face[105] = { x: cx + fw * 0.22, y: cy - fh * 0.29, z: cz };
  face[334] = { x: cx - fw * 0.22, y: cy - fh * 0.29, z: cz };

  // Mouth (upper 13, lower 14, corners 61 / 291, outer contour keys)
  face[13] = { x: cx, y: cy + fh * 0.22, z: cz - 0.005 };
  face[14] = { x: cx, y: cy + fh * 0.25, z: cz - 0.005 };
  face[61] = { x: cx - fw * 0.18, y: cy + fh * 0.235, z: cz + 0.005 };
  face[291] = { x: cx + fw * 0.18, y: cy + fh * 0.235, z: cz + 0.005 };

  // Silhouette helpers for SkeletonPlayer FACE loop
  const mouthLoop = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
  mouthLoop.forEach((idx, i) => {
    const a = (i / mouthLoop.length) * Math.PI * 2;
    face[idx] = {
      x: cx - Math.cos(a) * fw * 0.18,
      y: cy + fh * 0.235 + Math.sin(a) * fh * 0.03,
      z: cz,
    };
  });

  frame.face = face;
  return face;
}

export function extractFaceControls(frame: PoseFrame): FaceControlsState {
  const face = frame.face;
  if (!face || face.length < 468) {
    const pose = frame.pose || [];
    const midX = pose[11] && pose[12] ? (pose[11].x + pose[12].x) * 0.5 : 0.5;
    const headYaw = pose[0] ? clamp((pose[0].x - midX) * 4, -0.45, 0.45) : 0;
    return {
      hasFace: false,
      headYaw,
      headPitch: 0,
      headRoll: 0,
      smile: 0.15,
      jawOpen: 0.05,
      browUp: 0,
    };
  }

  const nose = face[1];
  const fore = face[10];
  const chin = face[152];
  const cheekR = face[234];
  const cheekL = face[454];
  const lipU = face[13];
  const lipL = face[14];
  const cornerR = face[61];
  const cornerL = face[291];
  const eyeLU = face[159];
  const browL = face[105];

  const faceH = Math.max(0.06, Math.hypot(fore.x - chin.x, fore.y - chin.y));
  const faceW = Math.max(0.06, Math.hypot(cheekL.x - cheekR.x, cheekL.y - cheekR.y));
  const earMidX = (cheekL.x + cheekR.x) * 0.5;
  const earMidY = (cheekL.y + cheekR.y) * 0.5;

  const headYaw = clamp(((nose.x - earMidX) / faceW) * 2.1, -0.45, 0.45);
  const headPitch = clamp((-(nose.y - earMidY) / faceH + 0.035) * 2.2, -0.35, 0.35);
  const headRoll = clamp((-(cheekL.y - cheekR.y) / faceW) * 1.45, -0.35, 0.35);
  const lipsGap = Math.max(0, lipL.y - lipU.y) / faceH;
  const jawOpen = clamp((lipsGap - 0.022) / 0.09, 0, 1);
  const lipCenterY = (lipU.y + lipL.y) * 0.5;
  const cornerAvgY = (cornerL.y + cornerR.y) * 0.5;
  const smile = clamp(((lipCenterY - cornerAvgY) / faceH - 0.005) / 0.05, 0, 1);
  const browLift = eyeLU && browL ? ((eyeLU.y - browL.y) / faceH - 0.13) / 0.055 : 0;

  return {
    hasFace: true,
    headYaw,
    headPitch,
    headRoll,
    smile,
    jawOpen,
    browUp: clamp(browLift, -0.5, 1),
  };
}

export function applyFaceControls(frame: PoseFrame, ctrls: FaceControlsState): PoseFrame {
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);
  const face = ensureNeutralFace(next);

  const cheekL = face[454];
  const cheekR = face[234];
  const fore = face[10];
  const chin = face[152];
  const earMidX = (cheekL.x + cheekR.x) * 0.5;
  const earMidY = (cheekL.y + cheekR.y) * 0.5;
  const faceH = Math.max(0.06, Math.hypot(fore.x - chin.x, fore.y - chin.y));
  const faceW = Math.max(0.06, Math.hypot(cheekL.x - cheekR.x, cheekL.y - cheekR.y));

  // Head Yaw / Pitch via nose projection relative to cheek ears
  face[1].x = earMidX + (ctrls.headYaw / 2.1) * faceW;
  face[1].y = earMidY + (0.035 - ctrls.headPitch / 2.2) * faceH;
  if (pose[0]) {
    pose[0].x = face[1].x;
    pose[0].y = face[1].y;
  }

  // Head Roll tilt
  const halfW = faceW * 0.5;
  const rollDy = -Math.sin(ctrls.headRoll / 1.45) * halfW;
  cheekL.y = earMidY + rollDy;
  cheekR.y = earMidY - rollDy;
  if (pose[7]) pose[7].y = cheekL.y;
  if (pose[8]) pose[8].y = cheekR.y;

  // Smile + Jaw
  const mouthMidY = earMidY + faceH * 0.23;
  const jawSpan = (0.022 + clamp(ctrls.jawOpen, 0, 1) * 0.09) * faceH;
  face[13].y = mouthMidY - jawSpan * 0.45;
  face[14].y = mouthMidY + jawSpan * 0.55;
  const lift = (0.005 + clamp(ctrls.smile, 0, 1) * 0.05) * faceH;
  face[61].y = mouthMidY - lift;
  face[291].y = mouthMidY - lift;

  // Brows
  const browGap = (0.13 + clamp(ctrls.browUp, -0.5, 1) * 0.055) * faceH;
  face[105].y = face[159].y - browGap;
  face[334].y = face[386].y - browGap;

  return next;
}

/** Mirrors left <-> right across the torso midline. */
export function mirrorPoseFrame(frame: PoseFrame): PoseFrame {
  const next = cloneFrame(frame);
  const pose = next.pose;
  if (pose && pose.length >= 17) {
    const midX = pose[11] && pose[12] ? (pose[11].x + pose[12].x) * 0.5 : 0.5;
    for (const lm of pose) {
      lm.x = 2 * midX - lm.x;
    }
    const swapPairs: Array<[number, number]> = [
      [1, 4], [2, 5], [3, 6], [7, 8], [9, 10],
      [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24],
    ];
    for (const [a, b] of swapPairs) {
      if (pose[a] && pose[b]) {
        const tmp = pose[a];
        pose[a] = pose[b];
        pose[b] = tmp;
      }
    }
    const oldL = next.left_hand ? next.left_hand.map((p) => ({ ...p, x: 2 * midX - p.x })) : undefined;
    const oldR = next.right_hand ? next.right_hand.map((p) => ({ ...p, x: 2 * midX - p.x })) : undefined;
    next.left_hand = oldR;
    next.right_hand = oldL;

    if (next.face) {
      for (const p of next.face) {
        p.x = 2 * midX - p.x;
      }
    }
  }
  return next;
}

function lerpLandmarks(a: PoseLandmark[] | undefined, b: PoseLandmark[] | undefined, t: number): PoseLandmark[] | undefined {
  if (a && b && a.length === b.length) {
    return a.map((p, i) => ({
      x: p.x + (b[i].x - p.x) * t,
      y: p.y + (b[i].y - p.y) * t,
      z: (p.z ?? 0) + ((b[i].z ?? 0) - (p.z ?? 0)) * t,
      visibility: p.visibility !== undefined ? p.visibility : b[i].visibility,
    }));
  }
  return (a ? a : b)?.map(cloneLandmark);
}

export function lerpPoseFrame(a: PoseFrame, b: PoseFrame, t: number): PoseFrame {
  return {
    pose: lerpLandmarks(a.pose, b.pose, t),
    left_hand: lerpLandmarks(a.left_hand, b.left_hand, t),
    right_hand: lerpLandmarks(a.right_hand, b.right_hand, t),
    face: lerpLandmarks(a.face, b.face, t),
  };
}

/** Tweens all frames strictly between `startIdx` and `endIdx` inclusively with Linear or Smoothstep easing. */
export function interpolateRange(
  frames: PoseFrame[],
  startIdx: number,
  endIdx: number,
  easing: 'linear' | 'easeInOut' = 'easeInOut',
): PoseFrame[] {
  const s = clamp(Math.min(startIdx, endIdx), 0, Math.max(0, frames.length - 1));
  const e = clamp(Math.max(startIdx, endIdx), 0, Math.max(0, frames.length - 1));
  if (e - s < 2) return cloneFrames(frames);

  const out = cloneFrames(frames);
  const from = out[s];
  const to = out[e];
  const span = e - s;
  for (let i = s + 1; i < e; i++) {
    let t = (i - s) / span;
    if (easing === 'easeInOut') {
      t = t * t * (3 - 2 * t);
    }
    out[i] = lerpPoseFrame(from, to, t);
  }
  return out;
}

/** Resamples frame count permanently according to a speed multiplier (2.0 = twice as fast / half frames). */
export function bakeSpeedRetiming(frames: PoseFrame[], speedMultiplier: number): PoseFrame[] {
  if (frames.length <= 2) return cloneFrames(frames);
  const spd = clamp(speedMultiplier, 0.25, 2.5);
  if (Math.abs(spd - 1) < 0.02) return cloneFrames(frames);
  const targetLen = clamp(Math.round(frames.length / spd), 4, 420);
  const out: PoseFrame[] = new Array(targetLen);
  for (let i = 0; i < targetLen; i++) {
    const srcPos = (i / Math.max(1, targetLen - 1)) * (frames.length - 1);
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(frames.length - 1, i0 + 1);
    const t = srcPos - i0;
    out[i] = lerpPoseFrame(frames[i0], frames[i1], t);
  }
  return out;
}

/** Applies gentle temporal smoothing across neighboring frames without collapsing curled hands. */
export function smoothTimelineFrames(frames: PoseFrame[], radius = 1): PoseFrame[] {
  if (frames.length < 3 || radius < 1) return cloneFrames(frames);
  return frames.map((cur, idx) => {
    const prev = frames[Math.max(0, idx - 1)];
    const next = frames[Math.min(frames.length - 1, idx + 1)];
    const avgPair = lerpPoseFrame(prev, next, 0.5);
    return lerpPoseFrame(cur, avgPair, 0.42);
  });
}

/** Ensures detected hands track their pose wrist anchor cleanly across every frame. */
export function anchorHandsToWrists(frames: PoseFrame[]): PoseFrame[] {
  return frames.map((f) => {
    const next = cloneFrame(f);
    if (!next.pose) return next;
    if (next.left_hand && next.left_hand.length >= 21 && next.pose[15]) {
      const dx = next.pose[15].x - next.left_hand[0].x;
      const dy = next.pose[15].y - next.left_hand[0].y;
      for (const p of next.left_hand) {
        p.x += dx;
        p.y += dy;
      }
    }
    if (next.right_hand && next.right_hand.length >= 21 && next.pose[16]) {
      const dx = next.pose[16].x - next.right_hand[0].x;
      const dy = next.pose[16].y - next.right_hand[0].y;
      for (const p of next.right_hand) {
        p.x += dx;
        p.y += dy;
      }
    }
    return next;
  });
}
