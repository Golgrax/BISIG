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
export type HandTargetMode = 'right' | 'left' | 'both';
export type HandPresetId = 'open' | 'point' | 'point_fwd' | 'fist' | 'ily' | 'pinch' | 'three' | 'relaxed';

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
  // Keep unused placeholders (such as lower legs) hidden instead of visible at center (0.5, 0.5)
  const pose: PoseLandmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.05 }));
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
  pose[25] = { x: 0.57, y: 0.96, z: 0.02, visibility: 0.05 };
  pose[26] = { x: 0.43, y: 0.96, z: 0.02, visibility: 0.05 };
  pose[27] = { x: 0.57, y: 1.18, z: 0.02, visibility: 0.05 };
  pose[28] = { x: 0.43, y: 1.18, z: 0.02, visibility: 0.05 };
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

export function mpToAvatarPoint(pose: PoseLandmark[] | undefined, lm: PoseLandmark, unlockLimits = false): THREE.Vector3 {
  const { midX, midY, midZ, metricScale } = getPoseMetricFrame(pose);
  const dz = (lm.z ?? 0) - midZ;
  return new THREE.Vector3(
    (lm.x - midX) * metricScale,
    -(lm.y - midY) * metricScale,
    -(unlockLimits ? dz : clamp(dz, -1.25, 1.25)) * 0.22,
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

/** Creates a balanced neutral standing PoseFrame with 33 pose points, face mesh, and relaxed hands. */
export function createNeutralPoseFrame(): PoseFrame {
  const pose = createNeutralPoseLandmarks();
  const frame: PoseFrame = { pose };
  ensureNeutralFace(frame);
  frame.left_hand = buildDefaultHand(pose[15], 'left', 'relaxed');
  frame.right_hand = buildDefaultHand(pose[16], 'right', 'relaxed');
  return frame;
}

export function createNeutralSequence(count = 24): PoseFrame[] {
  const safeCount = clamp(Math.round(count), 4, 1200);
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

/** Exact quaternion joint rotation in avatar space (no Euler gimbal lock, keeps wrists anchored). */
export function rotateJointQuat(
  frame: PoseFrame,
  jointId: StudioJointId,
  qInput: THREE.Quaternion,
): PoseFrame {
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);
  const { metricScale } = getPoseMetricFrame(pose);
  const q = qInput.clone().normalize();

  const rotateHandPtAboutPivot = (pt: PoseLandmark, pivot: PoseLandmark) => {
    const v = new THREE.Vector3(
      (pt.x - pivot.x) * MP_VIDEO_ASPECT,
      -(pt.y - pivot.y),
      -((pt.z ?? 0) - (pivot.z ?? 0)) * MP_VIDEO_ASPECT,
    ).applyQuaternion(q);
    pt.x = pivot.x + v.x / MP_VIDEO_ASPECT;
    pt.y = pivot.y - v.y;
    pt.z = (pivot.z ?? 0) - v.z / MP_VIDEO_ASPECT;
  };

  const rotatePosePtAboutPivot = (pt: PoseLandmark, pivot: PoseLandmark) => {
    const v = new THREE.Vector3(
      (pt.x - pivot.x) * metricScale,
      -(pt.y - pivot.y) * metricScale,
      -((pt.z ?? 0) - (pivot.z ?? 0)) * 0.22,
    ).applyQuaternion(q);
    pt.x = pivot.x + v.x / metricScale;
    pt.y = pivot.y - v.y / metricScale;
    pt.z = (pivot.z ?? 0) - v.z / 0.22;
  };

  const syncHandWristXY = (side: HandSide, wrIdx: number, dWrZ = 0) => {
    const hand = getHandArray(next, side);
    if (!hand || hand.length < 21 || !pose[wrIdx]) return;
    const dx = pose[wrIdx].x - hand[0].x;
    const dy = pose[wrIdx].y - hand[0].y;
    for (let i = 0; i < hand.length; i++) {
      hand[i].x += dx;
      hand[i].y += dy;
      if (dWrZ !== 0) hand[i].z = (hand[i].z ?? 0) + dWrZ;
    }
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
      rotateHandPtAboutPivot(hand[i], pivot);
    }
    syncHandWristXY(side, wrIdx);
    return next;
  }

  if (jointId === 'L_ELBOW' || jointId === 'R_ELBOW') {
    const side: HandSide = jointId === 'L_ELBOW' ? 'left' : 'right';
    const elIdx = side === 'left' ? 13 : 14;
    const wrIdx = side === 'left' ? 15 : 16;
    const pivot = cloneLandmark(pose[elIdx]);
    rotatePosePtAboutPivot(pose[wrIdx], pivot);
    const hand = getHandArray(next, side);
    if (hand && hand.length >= 21) {
      const hPivot = cloneLandmark(hand[0]);
      for (let i = 1; i < hand.length; i++) {
        rotateHandPtAboutPivot(hand[i], hPivot);
      }
      syncHandWristXY(side, wrIdx);
    }
    return next;
  }

  if (jointId === 'L_SHOULDER' || jointId === 'R_SHOULDER') {
    const side: HandSide = jointId === 'L_SHOULDER' ? 'left' : 'right';
    const shIdx = side === 'left' ? 11 : 12;
    const elIdx = side === 'left' ? 13 : 14;
    const wrIdx = side === 'left' ? 15 : 16;
    const pivot = cloneLandmark(pose[shIdx]);
    rotatePosePtAboutPivot(pose[elIdx], pivot);
    rotatePosePtAboutPivot(pose[wrIdx], pivot);
    const hand = getHandArray(next, side);
    if (hand && hand.length >= 21) {
      const hPivot = cloneLandmark(hand[0]);
      for (let i = 1; i < hand.length; i++) {
        rotateHandPtAboutPivot(hand[i], hPivot);
      }
      syncHandWristXY(side, wrIdx);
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
    for (const f of face) rotateHandPtAboutPivot(f, earMid);
    for (const idx of [0, 7, 8, 9, 10]) {
      if (pose[idx]) rotatePosePtAboutPivot(pose[idx], earMid);
    }
    return next;
  }

  return next;
}

/** Rotates hand/limb around joint pivot using XYZ Euler angles (wrapper around exact quaternion rotation). */
export function rotateJointEuler(
  frame: PoseFrame,
  jointId: StudioJointId,
  rx: number,
  ry: number,
  rz: number,
): PoseFrame {
  return rotateJointQuat(frame, jointId, new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')));
}

/** Resets a single joint/limb/head back to clean neutral suit rest pose without touching other joints. */
export function resetJointToNeutral(frame: PoseFrame, jointId: StudioJointId): PoseFrame {
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);
  const neutral = createNeutralPoseFrame();
  const nPose = neutral.pose!;

  if (jointId === 'L_WRIST' || jointId === 'R_WRIST') {
    const side: HandSide = jointId === 'L_WRIST' ? 'left' : 'right';
    const wrIdx = side === 'left' ? 15 : 16;
    setHandArray(next, side, buildDefaultHand(pose[wrIdx], side, 'relaxed'));
    return next;
  }
  if (jointId === 'L_ELBOW' || jointId === 'R_ELBOW') {
    const side: HandSide = jointId === 'L_ELBOW' ? 'left' : 'right';
    const elIdx = side === 'left' ? 13 : 14;
    const wrIdx = side === 'left' ? 15 : 16;
    pose[elIdx] = cloneLandmark(nPose[elIdx]);
    pose[wrIdx] = cloneLandmark(nPose[wrIdx]);
    setHandArray(next, side, buildDefaultHand(pose[wrIdx], side, 'relaxed'));
    return next;
  }
  if (jointId === 'L_SHOULDER' || jointId === 'R_SHOULDER') {
    const side: HandSide = jointId === 'L_SHOULDER' ? 'left' : 'right';
    const indices = side === 'left' ? [11, 13, 15] : [12, 14, 16];
    for (const idx of indices) pose[idx] = cloneLandmark(nPose[idx]);
    setHandArray(next, side, buildDefaultHand(pose[indices[2]], side, 'relaxed'));
    return next;
  }
  if (jointId === 'HEAD') {
    for (const idx of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) pose[idx] = cloneLandmark(nPose[idx]);
    next.face = undefined;
    ensureNeutralFace(next);
    return next;
  }
  if (jointId === 'TORSO') {
    for (const idx of [11, 12, 23, 24]) pose[idx] = cloneLandmark(nPose[idx]);
    return next;
  }
  return next;
}

/** Copies hand shape + mirrored 3D palm orientation cleanly from `fromSide` onto the opposite hand. */
export function mirrorHandToOpposite(frame: PoseFrame, fromSide: HandSide): PoseFrame {
  const toSide: HandSide = fromSide === 'right' ? 'left' : 'right';
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);
  const srcWrIdx = fromSide === 'left' ? 15 : 16;
  const dstWrIdx = toSide === 'left' ? 15 : 16;
  if (!isHandDetected(getHandArray(next, fromSide))) {
    setHandArray(next, fromSide, buildDefaultHand(pose[srcWrIdx], fromSide, 'relaxed'));
  }
  const srcHand = getHandArray(next, fromSide)!;
  const midX = pose[11] && pose[12] ? (pose[11].x + pose[12].x) * 0.5 : 0.5;
  const mirrored = srcHand.map((lm) => ({
    x: 2 * midX - lm.x,
    y: lm.y,
    z: lm.z ?? 0,
    visibility: lm.visibility,
  }));
  // Re-anchor copied hand wrist XY cleanly onto target wrist
  if (pose[dstWrIdx] && mirrored[0]) {
    const dx = pose[dstWrIdx].x - mirrored[0].x;
    const dy = pose[dstWrIdx].y - mirrored[0].y;
    for (const p of mirrored) {
      p.x += dx;
      p.y += dy;
    }
  }
  setHandArray(next, toSide, mirrored);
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

/** Reads current biomechanical finger curls & splays cleanly (invertible 1:1 with applyHandControls). */
export function extractHandControls(frame: PoseFrame, side: HandSide): HandControlsState {
  const hand = getHandArray(frame, side);
  if (!isHandDetected(hand)) {
    return {
      detected: false,
      scale: 1,
      fingers: [
        { curl: 0.2, splay: 0.1 },
        { curl: 0.25, splay: 0 },
        { curl: 0.25, splay: 0 },
        { curl: 0.25, splay: 0 },
        { curl: 0.25, splay: 0 },
      ],
    };
  }

  const { pts, palmLen, eForward, eThumbEdge, ePalmOut } = getPalmBasis(hand, side);
  const signDir = side === 'right' ? -1 : 1;
  const fingers: [FingerParam, FingerParam, FingerParam, FingerParam, FingerParam] = [
    { curl: 0, splay: 0 },
    { curl: 0, splay: 0 },
    { curl: 0, splay: 0 },
    { curl: 0, splay: 0 },
    { curl: 0, splay: 0 },
  ];

  // Thumb: independent proxy abduction splay + distal phalanx curl angle
  const t0 = pts[2].clone().sub(pts[1]);
  const t1 = pts[3].clone().sub(pts[2]);
  const t2 = pts[4].clone().sub(pts[3]);
  const t0Len = t0.length();
  const t1Len = t1.length();
  const t2Len = t2.length();
  const uT0 = t0Len > 1e-5 ? t0.clone().divideScalar(t0Len) : eForward.clone();
  const uT1 = t1Len > 1e-5 ? t1.clone().divideScalar(t1Len) : uT0.clone();
  const uT2 = t2Len > 1e-5 ? t2.clone().divideScalar(t2Len) : uT1.clone();
  const bend1 = Math.acos(clamp(uT0.dot(uT1), -1, 1));
  const bend2 = Math.acos(clamp(uT1.dot(uT2), -1, 1));
  const angleThumbCurl = clamp((bend1 / 0.95 + bend2 / 1.15) * 0.5, 0, 1);
  const rawThumbAbd = Math.atan2(uT0.dot(eThumbEdge), Math.hypot(uT0.dot(eForward), Math.max(0, uT0.dot(ePalmOut))));
  fingers[0] = {
    curl: angleThumbCurl,
    splay: clamp((rawThumbAbd - 0.58) / 1.15, -0.35, 0.4),
  };

  for (let f = 1; f <= 4; f++) {
    const base = f * 4 + 1;
    const mcp = pts[base];
    const pip = pts[base + 1];
    const dip = pts[base + 2];
    const tip = pts[base + 3];
    const s0 = pip.clone().sub(mcp);
    const s1 = dip.clone().sub(pip);
    const s2 = tip.clone().sub(dip);
    const l0 = s0.length();
    const l1 = s1.length();
    const l2 = s2.length();
    const u0 = l0 > 1e-5 ? s0.clone().divideScalar(l0) : eForward.clone();
    const u1 = l1 > 1e-5 ? s1.clone().divideScalar(l1) : u0.clone();
    const u2 = l2 > 1e-5 ? s2.clone().divideScalar(l2) : u1.clone();

    const a1 = Math.acos(clamp(u0.dot(u1), -1, 1));
    const a2 = Math.acos(clamp(u1.dot(u2), -1, 1));
    const mcpFwd = u0.dot(eForward);
    const mcpPalm = u0.dot(ePalmOut);
    const mcpRad = Math.max(0, Math.atan2(mcpPalm, Math.hypot(mcpFwd, u0.dot(eThumbEdge))));
    const curl = clamp((mcpRad / 1.45 + a1 / 1.65 + a2 / 1.25) / 3, 0, 1);

    const side0 = s0.dot(eThumbEdge);
    const planeLen = Math.hypot(s0.dot(eForward), s0.dot(ePalmOut));
    const rawAbd = Math.atan2(side0, Math.max(1e-5, planeLen));
    const abd = rawAbd - REST_SPLAY[f] * signDir;
    fingers[f] = {
      curl,
      splay: clamp(abd * signDir, -0.35, 0.4),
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
  const { w0, eForward, eThumbEdge, ePalmOut } = getPalmBasis(hand, side);
  const signDir = side === 'right' ? -1 : 1;

  const palmScaled = clamp(0.095 * controls.scale, 0.06, 0.145);

  // Invariant MCP anchors aligned orthogonally so getPalmBasis stays rock-solid across unlimited edits
  const mcpOffsets: Array<[number, number, number]> = [
    [0.24, 0.34, 0.03],   // 1: Thumb CMC
    [0.96, 0.25, 0.0],    // 5: Index MCP
    [1.0, 0.0, 0.0],      // 9: Middle MCP (defines exact eForward!)
    [0.96, -0.19, 0.0],   // 13: Ring MCP
    [0.96, -0.36, 0.01],  // 17: Pinky MCP (pts[5]-pts[17] purely along eThumbEdge!)
  ];

  const writeBack = (idx: number, pLocal: THREE.Vector3) => {
    hand[idx] = {
      x: w0.x + pLocal.x / MP_VIDEO_ASPECT,
      y: w0.y - pLocal.y,
      z: (w0.z ?? 0) - pLocal.z / MP_VIDEO_ASPECT,
    };
  };

  hand[0] = cloneLandmark(w0);

  // Thumb (landmarks 1..4) — independent splay angle vs sequential phalanx flexion angles
  const thC = controls.fingers[0];
  const thCurl = clamp(thC.curl, 0, 1);
  const thSplay = clamp(thC.splay, -0.35, 0.4);
  const cmc = new THREE.Vector3()
    .addScaledVector(eForward, mcpOffsets[0][0] * palmScaled)
    .addScaledVector(eThumbEdge, mcpOffsets[0][1] * palmScaled)
    .addScaledVector(ePalmOut, mcpOffsets[0][2] * palmScaled);
  writeBack(1, cmc);

  const thAbd = clamp(0.58 + thSplay * 1.15, 0.08, 1.35);
  const thPlaneDir = eForward
    .clone()
    .multiplyScalar(Math.cos(thAbd))
    .addScaledVector(eThumbEdge, Math.sin(thAbd))
    .normalize();
  const thOppo = thCurl * 0.48;
  const thDir1 = thPlaneDir
    .clone()
    .multiplyScalar(Math.cos(thOppo))
    .addScaledVector(ePalmOut, Math.sin(thOppo))
    .normalize();

  // Bend in (thPlaneDir -> palmward opposition plane) so joint angles stay exact 0.95 & 1.15 rad * curl
  const thBendAxis = new THREE.Vector3().crossVectors(thDir1, ePalmOut);
  const thInward = (thBendAxis.lengthSq() > 1e-6 ? thBendAxis.normalize() : eThumbEdge.clone().negate());
  const thFlexNormal = new THREE.Vector3().crossVectors(thInward, thDir1).normalize();
  if (thFlexNormal.dot(ePalmOut) < 0) thFlexNormal.negate();

  const thDir2 = thDir1
    .clone()
    .multiplyScalar(Math.cos(thCurl * 0.95))
    .addScaledVector(thFlexNormal, Math.sin(thCurl * 0.95))
    .normalize();
  const thDir3 = thDir1
    .clone()
    .multiplyScalar(Math.cos(thCurl * (0.95 + 1.15)))
    .addScaledVector(thFlexNormal, Math.sin(thCurl * (0.95 + 1.15)))
    .normalize();

  const thSegs = [0.27 * palmScaled, 0.24 * palmScaled, 0.21 * palmScaled];
  const p2 = cmc.clone().addScaledVector(thDir1, thSegs[0]);
  const p3 = p2.clone().addScaledVector(thDir2, thSegs[1]);
  const p4 = p3.clone().addScaledVector(thDir3, thSegs[2]);
  writeBack(2, p2);
  writeBack(3, p3);
  writeBack(4, p4);

  // Fingers 1..4 (Index..Pinky)
  const fingerRatios = [
    [0.36, 0.24, 0.19],
    [0.40, 0.26, 0.20],
    [0.37, 0.24, 0.19],
    [0.29, 0.20, 0.16],
  ];

  for (let f = 1; f <= 4; f++) {
    const baseIdx = f * 4 + 1;
    const param = controls.fingers[f];
    const curl = clamp(param.curl, 0, 1);
    const splay = clamp(param.splay, -0.35, 0.4);

    const mcp = new THREE.Vector3()
      .addScaledVector(eForward, mcpOffsets[f][0] * palmScaled)
      .addScaledVector(eThumbEdge, mcpOffsets[f][1] * palmScaled)
      .addScaledVector(ePalmOut, mcpOffsets[f][2] * palmScaled);
    writeBack(baseIdx, mcp);

    const sideRad = (REST_SPLAY[f] + splay) * signDir;
    const baseFwd = eForward.clone().multiplyScalar(Math.cos(sideRad));
    const sideComp = Math.sin(sideRad);

    const theta1 = curl * 1.45;
    const theta2 = theta1 + curl * 1.65;
    const theta3 = theta2 + curl * 1.25;

    const dirAt = (angle: number) => {
      // Splay stays constant along eThumbEdge while flexion pivots smoothly from baseFwd into ePalmOut
      const flexMag = Math.cos(sideRad);
      return eForward
        .clone()
        .multiplyScalar(Math.cos(angle) * flexMag)
        .addScaledVector(ePalmOut, Math.sin(angle) * flexMag)
        .addScaledVector(eThumbEdge, sideComp)
        .normalize();
    };
    void baseFwd;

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

/** Rotates hand smoothly in its own biomechanical palm frame (roll around wrist-mid, tilt/flex, yaw). */
export function rollHandLocal(frame: PoseFrame, side: HandSide, dRoll: number, dTilt: number, dYaw: number): PoseFrame {
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);
  const wrIdx = side === 'left' ? 15 : 16;
  if (!isHandDetected(getHandArray(next, side))) {
    setHandArray(next, side, buildDefaultHand(pose[wrIdx], side, 'relaxed'));
  }
  const hand = getHandArray(next, side)!;
  const { w0, eForward, eThumbEdge, ePalmOut } = getPalmBasis(hand, side);

  const q = new THREE.Quaternion();
  if (Math.abs(dRoll) > 1e-5) q.multiply(new THREE.Quaternion().setFromAxisAngle(eForward, dRoll));
  if (Math.abs(dTilt) > 1e-5) q.multiply(new THREE.Quaternion().setFromAxisAngle(eThumbEdge, dTilt));
  if (Math.abs(dYaw) > 1e-5) q.multiply(new THREE.Quaternion().setFromAxisAngle(ePalmOut, dYaw));

  for (let i = 1; i < hand.length; i++) {
    const v = new THREE.Vector3(
      (hand[i].x - w0.x) * MP_VIDEO_ASPECT,
      -(hand[i].y - w0.y),
      -((hand[i].z ?? 0) - (w0.z ?? 0)) * MP_VIDEO_ASPECT,
    ).applyQuaternion(q);
    hand[i].x = w0.x + v.x / MP_VIDEO_ASPECT;
    hand[i].y = w0.y - v.y;
    hand[i].z = (w0.z ?? 0) - v.z / MP_VIDEO_ASPECT;
  }
  return next;
}

/** Copies hand finger shape cleanly onto specific frame indices, keeping each frame's palm orientation. */
export function copyHandShapeToIndices(
  frames: PoseFrame[],
  indices: number[],
  sourceFrame: PoseFrame,
  side: HandSide,
): PoseFrame[] {
  const controls = extractHandControls(sourceFrame, side);
  const out = cloneFrames(frames);
  for (const idx of indices) {
    if (idx >= 0 && idx < out.length) {
      out[idx] = applyHandControls(out[idx], side, controls);
    }
  }
  return out;
}

/** Copies hand finger shape cleanly onto every frame in [startIdx..endIdx], keeping each frame's palm orientation. */
export function copyHandShapeToRange(
  frames: PoseFrame[],
  startIdx: number,
  endIdx: number,
  sourceFrame: PoseFrame,
  side: HandSide,
): PoseFrame[] {
  const s = clamp(Math.min(startIdx, endIdx), 0, Math.max(0, frames.length - 1));
  const e = clamp(Math.max(startIdx, endIdx), 0, Math.max(0, frames.length - 1));
  const controls = extractHandControls(sourceFrame, side);
  const out = cloneFrames(frames);
  for (let i = s; i <= e; i++) {
    out[i] = applyHandControls(out[i], side, controls);
  }
  return out;
}

/** Applies arbitrary frame edits across This Frame, Proportional Feather (±radius), Selected Frames, Range A–B, or All Frames. */
export type FrameEditScope = 'single' | 'feather' | 'selected' | 'range' | 'all';

export function computeScopeWeights(
  total: number,
  centerIdx: number,
  scope: FrameEditScope,
  rangeA: number,
  rangeB: number,
  featherRadius = 6,
  selectedIndices?: number[],
): number[] {
  const weights = new Array<number>(total).fill(0);
  if (total === 0) return weights;
  if (scope === 'single') {
    if (centerIdx >= 0 && centerIdx < total) weights[centerIdx] = 1;
    return weights;
  }
  if (scope === 'selected') {
    let any = false;
    if (selectedIndices && selectedIndices.length > 0) {
      for (const idx of selectedIndices) {
        if (idx >= 0 && idx < total) {
          weights[idx] = 1;
          any = true;
        }
      }
    }
    if (!any && centerIdx >= 0 && centerIdx < total) weights[centerIdx] = 1;
    return weights;
  }
  if (scope === 'all') {
    return weights.fill(1);
  }
  if (scope === 'range') {
    const lo = clamp(Math.min(rangeA, rangeB), 0, total - 1);
    const hi = clamp(Math.max(rangeA, rangeB), 0, total - 1);
    for (let i = lo; i <= hi; i++) weights[i] = 1;
    return weights;
  }
  // Proportional feather editing (Blender Graph Editor O falloff)
  const r = Math.max(1, featherRadius);
  for (let i = 0; i < total; i++) {
    const d = Math.abs(i - centerIdx);
    if (d <= r) {
      weights[i] = 0.5 * (1 + Math.cos((Math.PI * d) / (r + 0.5)));
    }
  }
  weights[centerIdx] = 1;
  return weights;
}

/** Propagates delta difference between `baseFrame` and `editedFrame` cleanly onto `baselineFrames` according to weights. */
export function applyWeightedDeltaToSequence(
  baselineFrames: PoseFrame[],
  baseFrame: PoseFrame,
  editedFrame: PoseFrame,
  weights: number[],
): PoseFrame[] {
  const blendListDelta = (
    target: PoseLandmark[] | undefined,
    from: PoseLandmark[] | undefined,
    to: PoseLandmark[] | undefined,
    w: number,
  ): PoseLandmark[] | undefined => {
    if (!to) return target?.map(cloneLandmark);
    if (!from || from.length !== to.length || !target || target.length !== to.length) {
      return w >= 0.99 ? to.map(cloneLandmark) : target?.map(cloneLandmark) || to.map(cloneLandmark);
    }
    return target.map((pt, i) => ({
      x: pt.x + (to[i].x - from[i].x) * w,
      y: pt.y + (to[i].y - from[i].y) * w,
      z: (pt.z ?? 0) + ((to[i].z ?? 0) - (from[i].z ?? 0)) * w,
      visibility: to[i].visibility !== undefined ? to[i].visibility : pt.visibility,
    }));
  };

  return baselineFrames.map((orig, idx) => {
    const w = weights[idx] ?? 0;
    if (w <= 1e-4) return cloneFrame(orig);
    if (w >= 0.9999 && idx === baselineFrames.indexOf(orig)) {
      // Exact direct substitution for primary frame when weight == 1 avoids drift
    }
    return {
      pose: blendListDelta(orig.pose, baseFrame.pose, editedFrame.pose, w),
      left_hand: blendListDelta(orig.left_hand, baseFrame.left_hand, editedFrame.left_hand, w),
      right_hand: blendListDelta(orig.right_hand, baseFrame.right_hand, editedFrame.right_hand, w),
      face: blendListDelta(orig.face, baseFrame.face, editedFrame.face, w),
    };
  });
}

/** Tweens every span between all marked keyframes cleanly (Roblox/Blender pose-to-pose action bake). */
export function tweenAllMarkedKeyframes(
  frames: PoseFrame[],
  markedIndices: number[],
  easing: TweenEasingMode = 'easeInOut',
): PoseFrame[] {
  const sorted = Array.from(new Set(markedIndices.filter((i) => i >= 0 && i < frames.length))).sort((a, b) => a - b);
  if (sorted.length < 2) return cloneFrames(frames);
  let out = cloneFrames(frames);
  for (let k = 0; k < sorted.length - 1; k++) {
    out = interpolateRange(out, sorted[k], sorted[k + 1], easing);
  }
  return out;
}

export function reverseSequence(frames: PoseFrame[]): PoseFrame[] {
  return cloneFrames(frames).reverse();
}

export function blendRestEnds(frames: PoseFrame[], blendCount = 6): PoseFrame[] {
  if (frames.length < blendCount * 2 + 2) return cloneFrames(frames);
  const rest = createNeutralPoseFrame();
  const out = cloneFrames(frames);
  for (let i = 0; i < blendCount; i++) {
    const tIn = i / blendCount;
    const easeIn = tIn * tIn * (3 - 2 * tIn);
    out[i] = lerpPoseFrame(rest, out[i], easeIn);
    const tailIdx = out.length - 1 - i;
    out[tailIdx] = lerpPoseFrame(rest, out[tailIdx], easeIn);
  }
  return out;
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
  point_fwd: [
    { curl: 0.72, splay: -0.06 },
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
  if (preset !== 'point_fwd') {
    return applyHandControls(frame, side, {
      detected: true,
      scale: existing.scale || 1,
      fingers: HAND_PRESET_CURVES[preset].map((p) => ({ ...p })) as HandControlsState['fingers'],
    });
  }

  // 'point_fwd': orient the hand forward toward the front viewer (-Z in MP, palm down/inward) AND extend index finger
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);
  const wrIdx = side === 'left' ? 15 : 16;
  const wrist = cloneLandmark(
    (isHandDetected(getHandArray(next, side)) ? getHandArray(next, side)![0] : undefined) || pose[wrIdx],
  );
  const scale = existing.scale || 1;
  const palmScaled = clamp(0.095 * scale, 0.06, 0.145);

  const eForward = new THREE.Vector3(0, 0.24, 0.97).normalize();
  const eThumbEdge = new THREE.Vector3(side === 'right' ? 0.84 : -0.84, 0.54, -0.07).normalize();
  const rawCross = new THREE.Vector3().crossVectors(eForward, eThumbEdge).normalize();
  const ePalmOut = (side === 'right' ? rawCross.clone().negate() : rawCross).normalize();

  const writePt = (pLocal: THREE.Vector3): PoseLandmark => ({
    x: wrist.x + pLocal.x / MP_VIDEO_ASPECT,
    y: wrist.y - pLocal.y,
    z: (wrist.z ?? 0) - pLocal.z / MP_VIDEO_ASPECT,
  });

  const seeded = buildDefaultHand(wrist, side, 'point');
  seeded[0] = cloneLandmark(wrist);
  seeded[1] = writePt(
    eForward.clone().multiplyScalar(0.24 * palmScaled).addScaledVector(eThumbEdge, 0.34 * palmScaled).addScaledVector(ePalmOut, 0.03 * palmScaled),
  );
  seeded[5] = writePt(
    eForward.clone().multiplyScalar(0.96 * palmScaled).addScaledVector(eThumbEdge, 0.25 * palmScaled),
  );
  seeded[9] = writePt(eForward.clone().multiplyScalar(1.0 * palmScaled));
  seeded[13] = writePt(
    eForward.clone().multiplyScalar(0.96 * palmScaled).addScaledVector(eThumbEdge, -0.19 * palmScaled),
  );
  seeded[17] = writePt(
    eForward.clone().multiplyScalar(0.96 * palmScaled).addScaledVector(eThumbEdge, -0.36 * palmScaled).addScaledVector(ePalmOut, 0.01 * palmScaled),
  );
  setHandArray(next, side, seeded);

  return applyHandControls(next, side, {
    detected: true,
    scale,
    fingers: HAND_PRESET_CURVES.point_fwd.map((p) => ({ ...p })) as HandControlsState['fingers'],
  });
}

/** Lazily constructs a complete 468-point anatomical MediaPipe face mesh around pose nose/ears when missing. */
export function ensureNeutralFace(frame: PoseFrame): PoseLandmark[] {
  if (frame.face && frame.face.length >= 468) return frame.face;
  const pose = ensureFramePose(frame);
  const nose = pose[0] || { x: 0.5, y: 0.19, z: -0.04 };
  const earL = pose[7] || { x: 0.545, y: 0.19, z: 0.02 };
  const earR = pose[8] || { x: 0.455, y: 0.19, z: 0.02 };
  const cx = nose.x;
  const cy = nose.y;
  const cz = nose.z ?? -0.04;
  const fw = Math.max(0.08, Math.abs(earL.x - earR.x));
  const fh = Math.max(0.095, fw * 1.15);

  const face: PoseLandmark[] = Array.from({ length: 468 }, () => ({ x: cx, y: cy, z: cz }));
  // Core oval & facial expression indices read by SkeletonPlayer + Bip01PoseRetargeter
  face[1] = { x: cx, y: cy, z: cz - 0.02 };
  face[10] = { x: cx, y: cy - fh * 0.52, z: cz + 0.01 };
  face[152] = { x: cx, y: cy + fh * 0.49, z: cz + 0.01 };
  face[234] = { x: earR.x, y: cy, z: earR.z ?? 0.02 };
  face[454] = { x: earL.x, y: cy, z: earL.z ?? 0.02 };

  // Face oval contour
  const ovalLoop = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
  ovalLoop.forEach((idx, i) => {
    const a = -Math.PI / 2 + (i / ovalLoop.length) * Math.PI * 2;
    face[idx] = {
      x: cx + Math.cos(a) * fw * 0.5,
      y: cy + Math.sin(a) * fh * 0.5,
      z: cz + 0.01,
    };
  });

  // Nose bridge from glabella down toward nose tip
  const noseBridge = [168, 6, 197, 195, 5];
  noseBridge.forEach((idx, i) => {
    const t = i / (noseBridge.length - 1);
    face[idx] = {
      x: cx,
      y: cy - fh * (0.24 - t * 0.16),
      z: cz - 0.01 - t * 0.008,
    };
  });

  // Viewer-left eye (-X side: indices 33..133) & Viewer-right eye (+X side: indices 362..263)
  const fillEye = (upper: number[], lower: number[], signX: -1 | 1) => {
    const ecx = cx + signX * fw * 0.21;
    const ecy = cy - fh * 0.19;
    const erw = fw * 0.105;
    const erh = fh * 0.032;
    upper.forEach((idx, i) => {
      const t = i / (upper.length - 1);
      const a = Math.PI - t * Math.PI;
      face[idx] = {
        x: ecx + signX * (erw - 2 * erw * (1 - t)),
        y: ecy - Math.sin(a) * erh,
        z: cz,
      };
    });
    lower.forEach((idx, i) => {
      const t = i / (lower.length - 1);
      const a = Math.PI - t * Math.PI;
      face[idx] = {
        x: ecx + signX * (erw - 2 * erw * (1 - t)),
        y: ecy + Math.sin(a) * erh * 0.85,
        z: cz,
      };
    });
  };
  fillEye([33, 246, 161, 160, 159, 158, 157, 173, 133], [33, 7, 163, 144, 145, 153, 154, 155, 133], -1);
  fillEye([263, 466, 388, 387, 386, 385, 384, 398, 362], [263, 249, 390, 373, 374, 380, 381, 382, 362], 1);

  // Eyebrows (-X: 70..55, +X: 300..285)
  const fillBrow = (idxs: number[], signX: -1 | 1) => {
    idxs.forEach((idx, i) => {
      const t = i / (idxs.length - 1);
      const arch = Math.sin(t * Math.PI);
      face[idx] = {
        x: cx + signX * fw * (0.37 - t * 0.25),
        y: cy - fh * (0.28 + arch * 0.055),
        z: cz,
      };
    });
  };
  fillBrow([70, 63, 105, 66, 107, 55], -1);
  fillBrow([300, 293, 334, 296, 336, 285], 1);

  // Outer mouth loop + inner lip landmarks
  const mouthLoop = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
  mouthLoop.forEach((idx, i) => {
    const a = (i / mouthLoop.length) * Math.PI * 2;
    face[idx] = {
      x: cx - Math.cos(a) * fw * 0.17,
      y: cy + fh * 0.22 + Math.sin(a) * fh * 0.028,
      z: cz,
    };
  });
  face[13] = { x: cx, y: cy + fh * 0.205, z: cz - 0.005 };
  face[14] = { x: cx, y: cy + fh * 0.232, z: cz - 0.005 };

  frame.face = face;
  return face;
}

/** Backfills a neutral anatomical face only when null/undefined (preserves explicitly hidden face: []). */
export function ensureClipFaces(frames: PoseFrame[]): PoseFrame[] {
  return frames.map((f) => {
    if (Array.isArray(f.face)) return f;
    const copy = cloneFrame(f);
    ensureNeutralFace(copy);
    return copy;
  });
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

function slerpUnitVec(a: THREE.Vector3, b: THREE.Vector3, t: number): THREE.Vector3 {
  const ua = a.lengthSq() > 1e-8 ? a.clone().normalize() : new THREE.Vector3(0, 1, 0);
  const ub = b.lengthSq() > 1e-8 ? b.clone().normalize() : ua.clone();
  const d = clamp(ua.dot(ub), -1, 1);
  if (d > 0.9995) return ua.clone().lerp(ub, t).normalize();
  if (d < -0.9995) {
    // Stable orthogonal spin axis for near-180° flips
    const ortho = Math.abs(ua.x) < 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const axis = new THREE.Vector3().crossVectors(ua, ortho).normalize();
    return ua.clone().applyAxisAngle(axis, Math.PI * t);
  }
  const theta = Math.acos(d) * t;
  const perp = ub.clone().addScaledVector(ua, -d).normalize();
  return ua.clone().multiplyScalar(Math.cos(theta)).addScaledVector(perp, Math.sin(theta)).normalize();
}

function getPalmRotationQuat(hand: PoseLandmark[]): { q: THREE.Quaternion; palmLen: number; palmWidth: number } {
  const w0 = hand[0];
  const toVec = (i: number) =>
    new THREE.Vector3(
      (hand[i].x - w0.x) * MP_VIDEO_ASPECT,
      -(hand[i].y - w0.y),
      -((hand[i].z ?? 0) - (w0.z ?? 0)) * MP_VIDEO_ASPECT,
    );
  const fwdRaw = toVec(9);
  const acrossRaw = toVec(5).sub(toVec(17));
  const palmLen = fwdRaw.length();
  const palmWidth = acrossRaw.length();
  const eFwd = palmLen > 1e-6 ? fwdRaw.clone().divideScalar(palmLen) : new THREE.Vector3(0, 1, 0);
  const perpHint = acrossRaw.clone().addScaledVector(eFwd, -acrossRaw.dot(eFwd));
  const eSide =
    perpHint.lengthSq() > 1e-7
      ? perpHint.normalize()
      : Math.abs(eFwd.x) < 0.8
        ? new THREE.Vector3(1, 0, 0).cross(eFwd).normalize()
        : new THREE.Vector3(0, 1, 0).cross(eFwd).normalize();
  const eCross = new THREE.Vector3().crossVectors(eFwd, eSide).normalize();
  const m = new THREE.Matrix4().makeBasis(eFwd, eSide, eCross);
  return { q: new THREE.Quaternion().setFromRotationMatrix(m), palmLen, palmWidth };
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

function slerpHandLandmarks(
  a: PoseLandmark[] | undefined,
  b: PoseLandmark[] | undefined,
  t: number,
): PoseLandmark[] | undefined {
  if (!a || a.length < 21 || !b || b.length < 21) {
    return lerpLandmarks(a, b, t);
  }
  if (t <= 1e-5) return a.map(cloneLandmark);
  if (t >= 1 - 1e-5) return b.map(cloneLandmark);

  const { q: qA } = getPalmRotationQuat(a);
  const { q: qB } = getPalmRotationQuat(b);
  const qBAdj = qB.clone();
  if (qA.dot(qBAdj) < 0) qBAdj.set(-qBAdj.x, -qBAdj.y, -qBAdj.z, -qBAdj.w);
  const qMid = qA.clone().slerp(qBAdj, t);

  const qAInv = qA.clone().invert();
  const qBInv = qB.clone().invert();

  const toLocalPts = (hand: PoseLandmark[], qInv: THREE.Quaternion) => {
    const w0 = hand[0];
    return hand.map((p) =>
      new THREE.Vector3(
        (p.x - w0.x) * MP_VIDEO_ASPECT,
        -(p.y - w0.y),
        -((p.z ?? 0) - (w0.z ?? 0)) * MP_VIDEO_ASPECT,
      ).applyQuaternion(qInv),
    );
  };
  const locA = toLocalPts(a, qAInv);
  const locB = toLocalPts(b, qBInv);
  const outLoc: THREE.Vector3[] = new Array(21);
  outLoc[0] = new THREE.Vector3(0, 0, 0);

  // Spherical-arc interpolation in local palm frame preserves full MCP width & all 15 phalanx bone lengths
  const mcpIndices = [1, 5, 9, 13, 17];
  for (const mIdx of mcpIndices) {
    const vA = locA[mIdx];
    const vB = locB[mIdx];
    const lA = vA.length();
    const lB = vB.length();
    const len = lA + (lB - lA) * t;
    const dir = slerpUnitVec(vA, vB, t);
    outLoc[mIdx] = dir.multiplyScalar(len);
  }

  for (let f = 0; f < 5; f++) {
    const base = f * 4 + 1;
    for (let j = 0; j < 3; j++) {
      const i0 = base + j;
      const i1 = i0 + 1;
      const segA = locA[i1].clone().sub(locA[i0]);
      const segB = locB[i1].clone().sub(locB[i0]);
      const lA = segA.length();
      const lB = segB.length();
      const len = lA + (lB - lA) * t;
      const dir = slerpUnitVec(segA, segB, t);
      outLoc[i1] = outLoc[i0].clone().addScaledVector(dir, len);
    }
  }

  const wMidX = a[0].x + (b[0].x - a[0].x) * t;
  const wMidY = a[0].y + (b[0].y - a[0].y) * t;
  const wMidZ = (a[0].z ?? 0) + ((b[0].z ?? 0) - (a[0].z ?? 0)) * t;

  return outLoc.map((lv, idx) => {
    const wv = lv.clone().applyQuaternion(qMid);
    return {
      x: wMidX + wv.x / MP_VIDEO_ASPECT,
      y: wMidY - wv.y,
      z: wMidZ - wv.z / MP_VIDEO_ASPECT,
      visibility: a[idx]?.visibility !== undefined ? a[idx].visibility : b[idx]?.visibility,
    };
  });
}

function slerpPoseArmChains(
  aPose: PoseLandmark[] | undefined,
  bPose: PoseLandmark[] | undefined,
  outPose: PoseLandmark[] | undefined,
  t: number,
) {
  if (!aPose || !bPose || !outPose || aPose.length < 17 || bPose.length < 17 || outPose.length < 17) return;
  const metricA = getPoseMetricFrame(aPose).metricScale;
  const metricB = getPoseMetricFrame(bPose).metricScale;
  const metricMid = metricA + (metricB - metricA) * t;

  const toVec = (p0: PoseLandmark, p1: PoseLandmark, ms: number) =>
    new THREE.Vector3((p1.x - p0.x) * ms, -(p1.y - p0.y) * ms, -((p1.z ?? 0) - (p0.z ?? 0)) * 0.22);

  for (const [shIdx, elIdx, wrIdx] of [
    [11, 13, 15],
    [12, 14, 16],
  ]) {
    const upperA = toVec(aPose[shIdx], aPose[elIdx], metricA);
    const upperB = toVec(bPose[shIdx], bPose[elIdx], metricB);
    const upperLen = upperA.length() + (upperB.length() - upperA.length()) * t;
    if (upperLen > 1e-4) {
      const upperVec = slerpUnitVec(upperA, upperB, t).multiplyScalar(upperLen);
      outPose[elIdx].x = outPose[shIdx].x + upperVec.x / metricMid;
      outPose[elIdx].y = outPose[shIdx].y - upperVec.y / metricMid;
      outPose[elIdx].z = (outPose[shIdx].z ?? 0) - upperVec.z / 0.22;
    }

    const foreA = toVec(aPose[elIdx], aPose[wrIdx], metricA);
    const foreB = toVec(bPose[elIdx], bPose[wrIdx], metricB);
    const foreLen = foreA.length() + (foreB.length() - foreA.length()) * t;
    if (foreLen > 1e-4) {
      const foreVec = slerpUnitVec(foreA, foreB, t).multiplyScalar(foreLen);
      outPose[wrIdx].x = outPose[elIdx].x + foreVec.x / metricMid;
      outPose[wrIdx].y = outPose[elIdx].y - foreVec.y / metricMid;
      outPose[wrIdx].z = (outPose[elIdx].z ?? 0) - foreVec.z / 0.22;
    }
  }
}

export function lerpPoseFrame(a: PoseFrame, b: PoseFrame, t: number): PoseFrame {
  if (t <= 1e-5) return cloneFrame(a);
  if (t >= 1 - 1e-5) return cloneFrame(b);
  const pose = lerpLandmarks(a.pose, b.pose, t);
  slerpPoseArmChains(a.pose, b.pose, pose, t);
  const left_hand = slerpHandLandmarks(a.left_hand, b.left_hand, t);
  const right_hand = slerpHandLandmarks(a.right_hand, b.right_hand, t);
  // Keep hand wrists glued to interpolated pose wrists
  if (pose && pose.length >= 17) {
    if (left_hand && left_hand.length >= 21 && pose[15]) {
      const dx = pose[15].x - left_hand[0].x;
      const dy = pose[15].y - left_hand[0].y;
      for (const p of left_hand) { p.x += dx; p.y += dy; }
    }
    if (right_hand && right_hand.length >= 21 && pose[16]) {
      const dx = pose[16].x - right_hand[0].x;
      const dy = pose[16].y - right_hand[0].y;
      for (const p of right_hand) { p.x += dx; p.y += dy; }
    }
  }
  return {
    pose,
    left_hand,
    right_hand,
    face: lerpLandmarks(a.face, b.face, t),
  };
}

export type TweenEasingMode = 'linear' | 'easeInOut' | 'easeIn' | 'easeOut';

/** Tweens all frames strictly between `startIdx` and `endIdx` inclusively with bone-preserving quaternion SLERP. */
export function interpolateRange(
  frames: PoseFrame[],
  startIdx: number,
  endIdx: number,
  easing: TweenEasingMode = 'easeInOut',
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
    } else if (easing === 'easeIn') {
      t = t * t;
    } else if (easing === 'easeOut') {
      t = 1 - (1 - t) * (1 - t);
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
  const targetLen = clamp(Math.round(frames.length / spd), 4, 1200);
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

/** Applies 5-tap Gaussian spherical SLERP smoothing across frames without ever collapsing palm/finger proportions. */
export function smoothTimelineFrames(
  frames: PoseFrame[],
  passes = 1,
  targetIndices?: number[],
): PoseFrame[] {
  if (frames.length < 3 || passes < 1) return cloneFrames(frames);
  const targetSet = targetIndices && targetIndices.length > 0 ? new Set(targetIndices) : null;
  let cur = cloneFrames(frames);
  for (let p = 0; p < passes; p++) {
    const src = cur;
    cur = src.map((frame, idx) => {
      if (targetSet && !targetSet.has(idx)) return frame;
      const n = src.length - 1;
      const fm2 = src[Math.max(0, idx - 2)];
      const fm1 = src[Math.max(0, idx - 1)];
      const fp1 = src[Math.min(n, idx + 1)];
      const fp2 = src[Math.min(n, idx + 2)];
      // Pairwise hierarchical Gaussian SLERP: weights ~ [0.10, 0.22, 0.36, 0.22, 0.10]
      const outer = lerpPoseFrame(fm2, fp2, 0.5);
      const inner = lerpPoseFrame(fm1, fp1, 0.5);
      const neighborMix = lerpPoseFrame(inner, outer, 0.3125);
      const blendAmt = idx === 0 || idx === n ? 0.14 : 0.64;
      return lerpPoseFrame(frame, neighborMix, blendAmt);
    });
  }
  return cur;
}

/** Repairs squished palm/finger bone proportions, un-flips 180° palm normal glitches, and re-anchors wrists. */
export function healClipRotationsAndProportions(frames: PoseFrame[]): PoseFrame[] {
  if (frames.length === 0) return [];
  const out = cloneFrames(frames);

  const percentile75 = (vals: number[], fallback: number): number => {
    if (vals.length === 0) return fallback;
    const sorted = vals.slice().sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.72))];
  };

  for (const side of ['left', 'right'] as HandSide[]) {
    const key = side === 'left' ? 'left_hand' : 'right_hand';
    const palmLens: number[] = [];
    const palmWidths: number[] = [];
    const segLenBuckets: number[][][] = Array.from({ length: 5 }, () => [[], [], []]);
    const mcpDistBuckets: number[][] = [[], [], [], [], []];

    const infos = out.map((f) => {
      const h = f[key];
      if (!isHandDetected(h) || !h) return null;
      const { q, palmLen, palmWidth } = getPalmRotationQuat(h);
      const healthyAspect = palmLen > 0.045 && palmWidth / palmLen >= 0.42;
      if (healthyAspect) {
        palmLens.push(palmLen);
        palmWidths.push(palmWidth);
      }
      const w0 = h[0];
      const toVec = (idx: number) =>
        new THREE.Vector3(
          (h[idx].x - w0.x) * MP_VIDEO_ASPECT,
          -(h[idx].y - w0.y),
          -((h[idx].z ?? 0) - (w0.z ?? 0)) * MP_VIDEO_ASPECT,
        );
      if (healthyAspect) {
        const mcpIds = [1, 5, 9, 13, 17];
        mcpIds.forEach((mId, k) => mcpDistBuckets[k].push(toVec(mId).length()));
        for (let fIdx = 0; fIdx < 5; fIdx++) {
          const base = fIdx * 4 + 1;
          for (let j = 0; j < 3; j++) {
            segLenBuckets[fIdx][j].push(toVec(base + j + 1).sub(toVec(base + j)).length());
          }
        }
      }
      return { q, palmLen, palmWidth };
    });

    // If all frames were slightly squished, fall back across all detected frames using upper percentile
    if (palmLens.length === 0) {
      out.forEach((f, idx) => {
        const info = infos[idx];
        const h = f[key];
        if (!info || !h) return;
        palmLens.push(info.palmLen);
        palmWidths.push(info.palmWidth);
        const w0 = h[0];
        const toVec = (i: number) =>
          new THREE.Vector3(
            (h[i].x - w0.x) * MP_VIDEO_ASPECT,
            -(h[i].y - w0.y),
            -((h[i].z ?? 0) - (w0.z ?? 0)) * MP_VIDEO_ASPECT,
          );
        [1, 5, 9, 13, 17].forEach((mId, k) => mcpDistBuckets[k].push(toVec(mId).length()));
        for (let fIdx = 0; fIdx < 5; fIdx++) {
          const base = fIdx * 4 + 1;
          for (let j = 0; j < 3; j++) {
            segLenBuckets[fIdx][j].push(toVec(base + j + 1).sub(toVec(base + j)).length());
          }
        }
      });
    }

    if (palmLens.length === 0) continue;

    const refPalmLen = Math.max(0.075, percentile75(palmLens, 0.095));
    const refPalmWidth = Math.max(refPalmLen * 0.48, percentile75(palmWidths, 0.056));
    const refMcpLens = mcpDistBuckets.map((arr, k) => Math.max(0.025, percentile75(arr, refPalmLen * (k === 0 ? 0.42 : 0.96))));
    const refSegLens = segLenBuckets.map((fArr) =>
      fArr.map((sArr, j) => Math.max(0.015, percentile75(sArr, refPalmLen * [0.34, 0.23, 0.18][j]))),
    );

    const healthyFlags = infos.map(
      (info) => Boolean(info && info.palmWidth >= refPalmWidth * 0.52 && info.palmLen >= refPalmLen * 0.65),
    );

    // Build smooth continuous orientations replacing degenerate collapsed-palm rotations
    const healedQuats: Array<THREE.Quaternion | null> = infos.map((info) => (info ? info.q.clone() : null));
    for (let i = 0; i < out.length; i++) {
      if (!infos[i] || healthyFlags[i]) continue;
      let li = i - 1;
      while (li >= 0 && !healthyFlags[li]) li--;
      let ri = i + 1;
      while (ri < out.length && !healthyFlags[ri]) ri++;
      if (li >= 0 && ri < out.length) {
        const tSpan = (i - li) / (ri - li);
        const qL = healedQuats[li]!.clone();
        const qR = healedQuats[ri]!.clone();
        if (qL.dot(qR) < 0) qR.set(-qR.x, -qR.y, -qR.z, -qR.w);
        healedQuats[i] = qL.slerp(qR, tSpan);
      } else if (li >= 0) {
        healedQuats[i] = healedQuats[li]!.clone();
      } else if (ri < out.length) {
        healedQuats[i] = healedQuats[ri]!.clone();
      }
    }

    // Reconstruct any squished MCP widths or collapsed finger phalanx lengths while keeping live curl angles
    for (let i = 0; i < out.length; i++) {
      const h = out[i][key];
      const origQ = infos[i]?.q;
      const targetQ = healedQuats[i];
      if (!h || h.length < 21 || !origQ || !targetQ) continue;

      const w0 = h[0];
      const qOrigInv = origQ.clone().invert();
      const locPts = h.map((p) =>
        new THREE.Vector3(
          (p.x - w0.x) * MP_VIDEO_ASPECT,
          -(p.y - w0.y),
          -((p.z ?? 0) - (w0.z ?? 0)) * MP_VIDEO_ASPECT,
        ).applyQuaternion(qOrigInv),
      );

      // Capture each finger's original local bone directions BEFORE shifting healed MCP roots
      const origSegDirs: THREE.Vector3[][] = [];
      const origSegLens: number[][] = [];
      for (let f = 0; f < 5; f++) {
        const base = f * 4 + 1;
        const dirs: THREE.Vector3[] = [];
        const lens: number[] = [];
        for (let j = 0; j < 3; j++) {
          const seg = locPts[base + j + 1].clone().sub(locPts[base + j]);
          const sl = seg.length();
          dirs.push(sl > 1e-5 ? seg.divideScalar(sl) : new THREE.Vector3(1, 0, 0));
          lens.push(sl);
        }
        origSegDirs.push(dirs);
        origSegLens.push(lens);
      }

      // Heal collapsed palm MCP width (hand[5]-hand[17]) smoothly up to healthy reference proportion
      const mcpIdx = [1, 5, 9, 13, 17];
      const curAcrossY = Math.max(1e-4, Math.abs(locPts[5].y - locPts[17].y));
      const widthBoost = Math.min(4.0, Math.max(1, (refPalmWidth * 0.92) / curAcrossY));
      const midMcpy = (locPts[5].y + locPts[17].y) * 0.5;
      mcpIdx.forEach((mIdx, k) => {
        const pt = locPts[mIdx].clone();
        if (k !== 2) {
          pt.y = midMcpy + (pt.y - midMcpy) * widthBoost;
        }
        const curLen = pt.length();
        const dir =
          curLen > 1e-5
            ? pt.divideScalar(curLen)
            : new THREE.Vector3(1, k === 1 ? 0.32 : k === 4 ? -0.32 : 0, 0).normalize();
        const healedLen = curLen < refMcpLens[k] * 0.86 ? refMcpLens[k] * 0.96 : curLen;
        locPts[mIdx] = dir.multiplyScalar(healedLen);
      });

      // Reattach & heal collapsed phalanx bone lengths cleanly from restored MCP roots
      for (let f = 0; f < 5; f++) {
        const base = f * 4 + 1;
        for (let j = 0; j < 3; j++) {
          const refL = refSegLens[f][j];
          const origL = origSegLens[f][j];
          const finalLen = origL < refL * 0.86 ? refL * 0.96 : origL;
          locPts[base + j + 1] = locPts[base + j].clone().addScaledVector(origSegDirs[f][j], finalLen);
        }
      }

      for (let idx = 1; idx < 21; idx++) {
        const wv = locPts[idx].clone().applyQuaternion(targetQ);
        h[idx] = {
          x: w0.x + wv.x / MP_VIDEO_ASPECT,
          y: w0.y - wv.y,
          z: (w0.z ?? 0) - wv.z / MP_VIDEO_ASPECT,
          visibility: h[idx].visibility,
        };
      }
    }
  }

  return anchorHandsToWrists(smoothTimelineFrames(out, 1));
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

function isOppositeLimbPair(primary: StudioJointId, other: StudioJointId): boolean {
  const pSide = primary.startsWith('L_') ? 'L' : primary.startsWith('R_') ? 'R' : '';
  const oSide = other.startsWith('L_') ? 'L' : other.startsWith('R_') ? 'R' : '';
  return Boolean(pSide && oSide && pSide !== oSide);
}

/** Moves 1 or more selected joints together (mirroring X symmetrically across L/R pairs when enabled). */
export function applyMultiJointMove(
  frame: PoseFrame,
  primary: StudioJointId,
  joints: StudioJointId[],
  dx: number,
  dy: number,
  dz: number,
  autoElbowIk = true,
  mirrorSymmetry = true,
): PoseFrame {
  const unique = Array.from(new Set(joints.length > 0 ? joints : [primary]));
  let out = frame;
  for (const jId of unique) {
    const flipX = mirrorSymmetry && jId !== primary && isOppositeLimbPair(primary, jId) ? -1 : 1;
    out = moveJointMP(out, jId, dx * flipX, dy, dz, autoElbowIk);
  }
  return out;
}

/** Exact quaternion multi-joint rotation (mirrors Yaw & Roll symmetrically across opposite L/R sides when enabled). */
export function applyMultiJointQuat(
  frame: PoseFrame,
  primary: StudioJointId,
  joints: StudioJointId[],
  q: THREE.Quaternion,
  mirrorSymmetry = true,
): PoseFrame {
  const unique = Array.from(new Set(joints.length > 0 ? joints : [primary]));
  const qMirrored = new THREE.Quaternion(q.x, -q.y, -q.z, q.w).normalize();
  let out = frame;
  for (const jId of unique) {
    const useMirror = mirrorSymmetry && jId !== primary && isOppositeLimbPair(primary, jId);
    out = rotateJointQuat(out, jId, useMirror ? qMirrored : q);
  }
  return out;
}

/** Rotates 1 or more selected joints together (mirroring Yaw & Roll across opposite sides when enabled). */
export function applyMultiJointRotate(
  frame: PoseFrame,
  primary: StudioJointId,
  joints: StudioJointId[],
  rx: number,
  ry: number,
  rz: number,
  mirrorSymmetry = true,
): PoseFrame {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
  return applyMultiJointQuat(frame, primary, joints, q, mirrorSymmetry);
}

/** Stretches 1 or more selected joints / hands together uniformly. */
export function applyMultiJointStretch(frame: PoseFrame, joints: StudioJointId[], factor: number): PoseFrame {
  const unique = Array.from(new Set(joints));
  let out = frame;
  for (const jId of unique) {
    out = stretchJointScale(out, jId, factor);
  }
  return out;
}

export type StudioPartId = 'legs' | 'hips' | 'face' | 'left_hand' | 'right_hand' | 'left_arm' | 'right_arm' | 'torso';

export const STUDIO_VISIBILITY_PARTS: { id: StudioPartId; label: string }[] = [
  { id: 'legs', label: 'Legs' },
  { id: 'hips', label: 'Hips' },
  { id: 'face', label: 'Face' },
  { id: 'left_hand', label: 'L Hand' },
  { id: 'right_hand', label: 'R Hand' },
  { id: 'left_arm', label: 'L Arm' },
  { id: 'right_arm', label: 'R Arm' },
  { id: 'torso', label: 'Torso' },
];

const PART_POSE_INDICES: Record<'legs' | 'hips' | 'left_arm' | 'right_arm' | 'torso', number[]> = {
  legs: [25, 26, 27, 28, 29, 30, 31, 32],
  hips: [23, 24],
  left_arm: [13, 15],
  right_arm: [14, 16],
  torso: [11, 12, 23, 24],
};

/** Checks whether a skeleton part is currently hidden on `frame`. */
export function isStudioPartHidden(frame: PoseFrame, part: StudioPartId): boolean {
  const pose = frame.pose || [];
  if (part === 'face') return !frame.face || frame.face.length < 468;
  if (part === 'left_hand') return !isHandDetected(frame.left_hand);
  if (part === 'right_hand') return !isHandDetected(frame.right_hand);
  const indices = PART_POSE_INDICES[part];
  return indices.every((idx) => !pose[idx] || (pose[idx].visibility ?? 1) < 0.5);
}

/** Hides or shows a skeleton part on `frame`; `face` uses explicit `[]` so backends respect intentional hiding. */
export function setStudioPartHidden(frame: PoseFrame, part: StudioPartId, hidden: boolean): PoseFrame {
  const next = cloneFrame(frame);
  const pose = ensureFramePose(next);

  if (part === 'face') {
    if (hidden) {
      next.face = [];
    } else if (!next.face || next.face.length < 468) {
      next.face = undefined;
      ensureNeutralFace(next);
    }
    return next;
  }

  if (part === 'left_hand' || part === 'right_hand') {
    const side: HandSide = part === 'left_hand' ? 'left' : 'right';
    const wrIdx = side === 'left' ? 15 : 16;
    if (hidden) {
      if (side === 'left') next.left_hand = undefined;
      else next.right_hand = undefined;
    } else if (!isHandDetected(getHandArray(next, side))) {
      setHandArray(next, side, buildDefaultHand(pose[wrIdx], side, 'relaxed'));
    }
    return next;
  }

  const vis = hidden ? (part === 'legs' ? 0.05 : 0.01) : 0.99;
  for (const idx of PART_POSE_INDICES[part]) {
    if (pose[idx]) pose[idx].visibility = vis;
  }
  if (hidden && part === 'left_arm') next.left_hand = undefined;
  if (hidden && part === 'right_arm') next.right_hand = undefined;
  if (!hidden && part === 'left_arm' && !isHandDetected(next.left_hand)) {
    next.left_hand = buildDefaultHand(pose[15], 'left', 'relaxed');
  }
  if (!hidden && part === 'right_arm' && !isHandDetected(next.right_hand)) {
    next.right_hand = buildDefaultHand(pose[16], 'right', 'relaxed');
  }
  return next;
}

/** Restores standard visible upper-body, face, and both hands (keeping knees/feet legs hidden). */
export function restoreAllPartsVisible(frame: PoseFrame): PoseFrame {
  let out = cloneFrame(frame);
  for (const part of ['torso', 'hips', 'left_arm', 'right_arm', 'face'] as StudioPartId[]) {
    out = setStudioPartHidden(out, part, false);
  }
  return out;
}
