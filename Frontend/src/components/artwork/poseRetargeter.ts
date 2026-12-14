import * as THREE from 'three';

export interface PoseLandmark {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

export interface PoseFrame {
  pose?: PoseLandmark[];
  left_hand?: PoseLandmark[];
  right_hand?: PoseLandmark[];
  face?: PoseLandmark[];
}

interface LimbBind {
  bone: THREE.Object3D;
  restLocalQuat: THREE.Quaternion;
  bindRootQuat: THREE.Quaternion;
  bindDirRoot: THREE.Vector3;
  bindNormalRoot: THREE.Vector3;
}

interface PhalanxBind {
  bone: THREE.Object3D;
  restLocalQuat: THREE.Quaternion;
  zeroLocalQuat: THREE.Quaternion;
  bindRootQuat: THREE.Quaternion;
  bindDirRoot: THREE.Vector3;
  bindZRoot: THREE.Vector3;
  zInHandBasis: THREE.Vector3;
  fingerIdx: number;
  jointIdx: number;
  iA: number;
  iB: number;
}

interface JointBind {
  bone: THREE.Object3D;
  restLocalQuat: THREE.Quaternion;
}

interface MorphMeshTarget {
  influences: number[];
  dict: Record<string, number>;
}

type Side = 'L' | 'R';

const PHALANX_DEFS: Array<{ suffix: string; fingerIdx: number; jointIdx: number; iA: number; iB: number }> = [
  { suffix: 'Finger0', fingerIdx: 0, jointIdx: 0, iA: 1, iB: 2 },
  { suffix: 'Finger01', fingerIdx: 0, jointIdx: 1, iA: 2, iB: 3 },
  { suffix: 'Finger02', fingerIdx: 0, jointIdx: 2, iA: 3, iB: 4 },
  { suffix: 'Finger1', fingerIdx: 1, jointIdx: 0, iA: 5, iB: 6 },
  { suffix: 'Finger11', fingerIdx: 1, jointIdx: 1, iA: 6, iB: 7 },
  { suffix: 'Finger12', fingerIdx: 1, jointIdx: 2, iA: 7, iB: 8 },
  { suffix: 'Finger2', fingerIdx: 2, jointIdx: 0, iA: 9, iB: 10 },
  { suffix: 'Finger21', fingerIdx: 2, jointIdx: 1, iA: 10, iB: 11 },
  { suffix: 'Finger22', fingerIdx: 2, jointIdx: 2, iA: 11, iB: 12 },
  { suffix: 'Finger3', fingerIdx: 3, jointIdx: 0, iA: 13, iB: 14 },
  { suffix: 'Finger31', fingerIdx: 3, jointIdx: 1, iA: 14, iB: 15 },
  { suffix: 'Finger32', fingerIdx: 3, jointIdx: 2, iA: 15, iB: 16 },
  { suffix: 'Finger4', fingerIdx: 4, jointIdx: 0, iA: 17, iB: 18 },
  { suffix: 'Finger41', fingerIdx: 4, jointIdx: 1, iA: 18, iB: 19 },
  { suffix: 'Finger42', fingerIdx: 4, jointIdx: 2, iA: 19, iB: 20 },
];

// Anatomical closed-fist flexion angles around each finger's +Z hinge from flat zero-curl base
const FIST_FLEX_ANGLES: Record<number, [number, number, number]> = {
  1: [1.56, 1.96, 1.42], // Index
  2: [1.62, 2.02, 1.46], // Middle
  3: [1.62, 2.02, 1.44], // Ring
  4: [1.54, 1.94, 1.38], // Pinky
};

// Standard FSL/ASL corpus video aspect (640x480 / 4:3) so MediaPipe X/Z match metric Y scale
const MP_VIDEO_ASPECT = 4 / 3;
// Anatomical closed-fist ulnar/radial convergence at MCP so curled fingers pack side-by-side without clipping
const FIST_CONVERGE_YAW: Record<number, number> = {
  1: -0.08,
  2: -0.01,
  3: 0.06,
  4: 0.14,
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

export function isHandDetected(hand?: PoseLandmark[]): hand is PoseLandmark[] {
  if (!hand || hand.length < 21) return false;
  const wrist = hand[0];
  const midMcp = hand[9];
  const thumbTip = hand[4];
  const pinkyTip = hand[20];
  if (!wrist || !midMcp || !thumbTip || !pinkyTip) return false;
  // Measure 3D palm depth as well so foreshortened forward-pointing hands stay detected
  if (
    Math.hypot(
      midMcp.x - wrist.x,
      midMcp.y - wrist.y,
      (midMcp.z ?? 0) - (wrist.z ?? 0),
    ) <= 0.012
  ) {
    return false;
  }
  return (
    Math.abs(thumbTip.x - pinkyTip.x) > 0.002 ||
    Math.abs(thumbTip.y - pinkyTip.y) > 0.002 ||
    Math.abs((thumbTip.z ?? 0) - (pinkyTip.z ?? 0)) > 0.002
  );
}

function lerpLandmarks(
  a: PoseLandmark[] | undefined,
  b: PoseLandmark[] | undefined,
  t: number,
): PoseLandmark[] | undefined {
  if (!a || !b || a.length !== b.length) return a ?? b;
  const inv = 1 - t;
  const out: PoseLandmark[] = new Array(a.length);
  for (let i = 0; i < a.length; i++) {
    const pa = a[i];
    const pb = b[i];
    if (!pa || !pb) {
      out[i] = pa ?? pb;
      continue;
    }
    out[i] = {
      x: pa.x * inv + pb.x * t,
      y: pa.y * inv + pb.y * t,
      z: (pa.z ?? 0) * inv + (pb.z ?? 0) * t,
      visibility:
        pa.visibility !== undefined || pb.visibility !== undefined
          ? (pa.visibility ?? 1) * inv + (pb.visibility ?? 1) * t
          : undefined,
    };
  }
  return out;
}

// Sparse facial landmark indices needed for 3D head pose & ARKit facial expressions
const FACE_SAMPLE_INDICES = [
  1, 10, 13, 14, 33, 61, 105, 133, 145, 152, 159, 168, 234, 263, 291, 334, 362, 374, 386, 454,
];

function lerpSparseFace(
  a: PoseLandmark[] | undefined,
  b: PoseLandmark[] | undefined,
  t: number,
): PoseLandmark[] | undefined {
  if (!a || !b) return a ?? b;
  const inv = 1 - t;
  const out = a.slice();
  for (const idx of FACE_SAMPLE_INDICES) {
    const pa = a[idx];
    const pb = b[idx];
    if (pa && pb) {
      out[idx] = {
        x: pa.x * inv + pb.x * t,
        y: pa.y * inv + pb.y * t,
        z: (pa.z ?? 0) * inv + (pb.z ?? 0) * t,
      };
    }
  }
  return out;
}

/**
 * Smooth sub-frame interpolation at 60/120Hz between consecutive 30 FPS frames.
 */
export function interpolatePoseFrame(a: PoseFrame, b: PoseFrame | undefined, alpha: number): PoseFrame {
  if (!b || alpha <= 0.001) return a;
  if (alpha >= 0.999) return b;
  return {
    pose: lerpLandmarks(a.pose, b.pose, alpha),
    left_hand:
      isHandDetected(a.left_hand) && isHandDetected(b.left_hand)
        ? lerpLandmarks(a.left_hand, b.left_hand, alpha)
        : a.left_hand ?? b.left_hand,
    right_hand:
      isHandDetected(a.right_hand) && isHandDetected(b.right_hand)
        ? lerpLandmarks(a.right_hand, b.right_hand, alpha)
        : a.right_hand ?? b.right_hand,
    face: a.face && b.face ? lerpSparseFace(a.face, b.face, alpha) : a.face ?? b.face,
  };
}

/**
 * Prepares MediaPipe sequences for accurate 3D skeletal retargeting:
 * 1) Bridges brief 1-10 frame hand detection dropouts so fingers don't pop open.
 * 2) Applies crisp light temporal smoothing (3-tap XY, 5-tap pose Z) preserving sharp sign strokes.
 * 3) Preserves and smooths facial key indices for expressions and 3-axis head tracking.
 */
export function smoothPoseSequence(rawFrames: PoseFrame[]): PoseFrame[] {
  const n = rawFrames.length;
  if (n <= 2) return rawFrames;

  const bridged: PoseFrame[] = rawFrames.map((f) => ({
    pose: f.pose?.map((p) => ({ ...p })),
    left_hand: f.left_hand?.map((p) => ({ ...p })),
    right_hand: f.right_hand?.map((p) => ({ ...p })),
    face: f.face,
  }));

  (['left_hand', 'right_hand'] as const).forEach((key) => {
    // Drop isolated 1-2 frame motion-blurred waist islands surrounded by >= 3 null frames on each side
    for (let i = 0; i < n; i++) {
      if (!isHandDetected(bridged[i][key])) continue;
      let runEnd = i;
      while (runEnd + 1 < n && isHandDetected(bridged[runEnd + 1][key])) runEnd++;
      const runLen = runEnd - i + 1;
      const prevNull =
        (i === 0 || !isHandDetected(bridged[i - 1][key])) &&
        (i <= 1 || !isHandDetected(bridged[i - 2][key])) &&
        (i <= 2 || !isHandDetected(bridged[i - 3][key]));
      const nextNull =
        (runEnd >= n - 1 || !isHandDetected(bridged[runEnd + 1][key])) &&
        (runEnd >= n - 2 || !isHandDetected(bridged[runEnd + 2][key])) &&
        (runEnd >= n - 3 || !isHandDetected(bridged[runEnd + 3][key]));
      if (runLen <= 2 && prevNull && nextNull) {
        for (let k = i; k <= runEnd; k++) bridged[k][key] = undefined;
      }
      i = runEnd;
    }

    // Only bridge brief <= 4 frame dropouts when palm direction remained aligned (avoid 180deg flip interpolation)
    let lastValidIdx = -1;
    for (let i = 0; i < n; i++) {
      if (isHandDetected(bridged[i][key])) {
        if (lastValidIdx !== -1 && i - lastValidIdx > 1 && i - lastValidIdx <= 4) {
          const gap = i - lastValidIdx;
          const startHand = bridged[lastValidIdx][key]!;
          const endHand = bridged[i][key]!;
          const sP = new THREE.Vector3(
            startHand[9].x - startHand[0].x,
            -(startHand[9].y - startHand[0].y),
            -(startHand[9].z ?? 0),
          ).normalize();
          const eP = new THREE.Vector3(
            endHand[9].x - endHand[0].x,
            -(endHand[9].y - endHand[0].y),
            -(endHand[9].z ?? 0),
          ).normalize();
          if (sP.dot(eP) > 0.45) {
            for (let k = lastValidIdx + 1; k < i; k++) {
              bridged[k][key] = lerpLandmarks(startHand, endHand, (k - lastValidIdx) / gap);
            }
          }
        }
        lastValidIdx = i;
      }
    }
  });

  const w3 = [0.22, 0.56, 0.22];
  const w5 = [0.1, 0.22, 0.36, 0.22, 0.1];

  const smoothArray = (
    frames: PoseFrame[],
    getter: (f: PoseFrame) => PoseLandmark[] | undefined,
    validator?: (arr: PoseLandmark[] | undefined) => boolean,
    smoothZ5 = false,
    smoothXY5 = false,
  ) =>
    frames.map((fr, idx) => {
      const centerArr = getter(fr);
      if (!centerArr || (validator && !validator(centerArr))) return centerArr;
      const xyK = smoothXY5 ? w5 : w3;
      const xyH = smoothXY5 ? 2 : 1;
      return centerArr.map((lm, lmIdx) => {
        let sx = 0;
        let sy = 0;
        let wx = 0;
        for (let k = -xyH; k <= xyH; k++) {
          const j = clamp(idx + k, 0, n - 1);
          const nbr = getter(frames[j]);
          if (nbr && (!validator || validator(nbr)) && nbr[lmIdx]) {
            const w = xyK[k + xyH];
            sx += nbr[lmIdx].x * w;
            sy += nbr[lmIdx].y * w;
            wx += w;
          }
        }

        let sz = 0;
        let wz = 0;
        const zK = smoothZ5 ? w5 : w3;
        const zH = smoothZ5 ? 2 : 1;
        for (let k = -zH; k <= zH; k++) {
          const j = clamp(idx + k, 0, n - 1);
          const nbr = getter(frames[j]);
          if (nbr && (!validator || validator(nbr)) && nbr[lmIdx]) {
            const w = zK[k + zH];
            sz += (nbr[lmIdx].z ?? 0) * w;
            wz += w;
          }
        }

        return {
          x: wx > 0 ? sx / wx : lm.x,
          y: wx > 0 ? sy / wx : lm.y,
          z: wz > 0 ? sz / wz : lm.z,
          visibility: lm.visibility,
        };
      });
    });

  const smoothedPoses = smoothArray(bridged, (f) => f.pose, undefined, true, false);
  const smoothedLeft = smoothArray(bridged, (f) => f.left_hand, isHandDetected, true, true);
  const smoothedRight = smoothArray(bridged, (f) => f.right_hand, isHandDetected, true, true);

  const smoothedFaces = bridged.map((fr, idx) => {
    if (!fr.face || fr.face.length < 468) return fr.face;
    const out = fr.face.slice();
    for (const lmIdx of FACE_SAMPLE_INDICES) {
      let sx = 0;
      let sy = 0;
      let sz = 0;
      let wSum = 0;
      for (let k = -1; k <= 1; k++) {
        const j = clamp(idx + k, 0, n - 1);
        const fNbr = bridged[j].face;
        const lm = fNbr?.[lmIdx];
        if (fNbr && fNbr.length >= 468 && lm) {
          const w = w3[k + 1];
          sx += lm.x * w;
          sy += lm.y * w;
          sz += (lm.z ?? 0) * w;
          wSum += w;
        }
      }
      if (wSum > 0) {
        out[lmIdx] = { x: sx / wSum, y: sy / wSum, z: sz / wSum };
      }
    }
    return out;
  });

  return bridged.map((_fr, i) => ({
    pose: smoothedPoses[i],
    left_hand: smoothedLeft[i],
    right_hand: smoothedRight[i],
    face: smoothedFaces[i],
  }));
}

/**
 * Augments the 80-joint Bip01 skeleton in-place across ALL SkinnedMesh primitives (body suit,
 * shirt cuff, skin hands, opacity, and head) with 32 anatomical helper joints (112 bones total):
 * - Bip01 L/R ClavicleCap, Deltoid, UpArmTwist: shoulder suit cap & progressive humerus roll
 * - Bip01 L/R ElbowPad, ForeTwist, WristRoll, WristBridge: crease-safe cuff & radiocarpal bend/pronation
 * - Bip01 L/R ThumbThenar + ThumbMeta..PinkyMeta: CMC saddle pad + full 5-ray metacarpal palm arch
 * - Bip01 L/R IndexKnuckle, MidKnuckle, UlnarKnuckle: smooth dorsal MCP knuckle fold relief
 */
function injectExtraSignBones(model: THREE.Object3D) {
  const targetMeshes: THREE.SkinnedMesh[] = [];
  model.traverse((obj) => {
    const sm = obj as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh && sm.geometry?.attributes?.skinIndex && sm.skeleton?.bones?.length >= 70) {
      if (sm.skeleton.bones.some((b) => /Forearm/.test(b.name))) {
        targetMeshes.push(sm);
      }
    }
  });
  if (targetMeshes.length === 0) return;

  // Group meshes by unique Skeleton instance so shared skeletons receive new bones only once
  const uniqueSkeletons: THREE.Skeleton[] = [];
  for (const sm of targetMeshes) {
    if (!uniqueSkeletons.includes(sm.skeleton)) uniqueSkeletons.push(sm.skeleton);
  }
  const refSkel = uniqueSkeletons[0];
  if (refSkel.bones.some((b) => b.name.includes('WristBridge'))) return;

  model.updateMatrixWorld(true);
  const qMeshBind = refSkel.bones[0].matrixWorld.clone().multiply(refSkel.boneInverses[0]);

  const findBone = (name: string) =>
    model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name)) ?? model.getObjectByName(name);

  const findBoneIdx = (skel: THREE.Skeleton, name: string) => {
    const target = THREE.PropertyBinding.sanitizeNodeName(name);
    return skel.bones.findIndex((b) => b.name === target || b.name === name);
  };

  const addHelperBone = (
    parentName: string,
    refChildName: string,
    posFraction: number,
    newName: string,
    reparentChild = false,
  ): number => {
    const parent = findBone(parentName);
    const refChild = findBone(refChildName);
    if (!parent || !refChild) return -1;

    const bone = new THREE.Bone();
    bone.name = THREE.PropertyBinding.sanitizeNodeName(newName);
    bone.position.copy(refChild.position).multiplyScalar(posFraction);
    parent.add(bone);
    bone.updateMatrixWorld(true);

    if (reparentChild) {
      const worldPos = refChild.getWorldPosition(new THREE.Vector3());
      const worldQuat = refChild.getWorldQuaternion(new THREE.Quaternion());
      parent.remove(refChild);
      bone.add(refChild);
      bone.worldToLocal(worldPos);
      refChild.position.copy(worldPos);
      const invParentQ = bone.getWorldQuaternion(new THREE.Quaternion()).invert();
      refChild.quaternion.copy(invParentQ.multiply(worldQuat));
      refChild.updateMatrixWorld(true);
    }

    const inv = bone.matrixWorld.clone().invert().multiply(qMeshBind);
    let assignedIdx = -1;
    for (const sk of uniqueSkeletons) {
      assignedIdx = sk.bones.length;
      sk.bones.push(bone);
      sk.boneInverses.push(inv.clone());
    }
    return assignedIdx;
  };

  const transferVertexWeight = (
    ji: THREE.BufferAttribute,
    wt: THREE.BufferAttribute,
    vIdx: number,
    srcBoneIdx: number,
    dstBoneIdx: number,
    transferFraction: number,
  ) => {
    if (transferFraction <= 0.004 || srcBoneIdx < 0 || dstBoneIdx < 0) return;

    const jArr = [ji.getX(vIdx), ji.getY(vIdx), ji.getZ(vIdx), ji.getW(vIdx)];
    const wArr = [wt.getX(vIdx), wt.getY(vIdx), wt.getZ(vIdx), wt.getW(vIdx)];

    let srcSlot = -1;
    let dstSlot = -1;
    let freeSlot = -1;
    let smallestSlot = 0;

    for (let k = 0; k < 4; k++) {
      if (jArr[k] === srcBoneIdx && wArr[k] > 0.004) srcSlot = k;
      if (jArr[k] === dstBoneIdx) dstSlot = k;
      if (wArr[k] <= 0.002 && freeSlot === -1) freeSlot = k;
      if (wArr[k] < wArr[smallestSlot]) smallestSlot = k;
    }
    if (srcSlot === -1) return;

    const delta = wArr[srcSlot] * clamp(transferFraction, 0, 1);
    if (delta < 0.01) return;

    if (dstSlot === -1) {
      dstSlot = freeSlot !== -1 ? freeSlot : smallestSlot;
      if (dstSlot === srcSlot) return;
      jArr[dstSlot] = dstBoneIdx;
      wArr[dstSlot] = 0;
    }

    wArr[srcSlot] -= delta;
    wArr[dstSlot] += delta;

    const sum = wArr[0] + wArr[1] + wArr[2] + wArr[3];
    if (sum > 0) {
      for (let k = 0; k < 4; k++) wArr[k] /= sum;
    }

    ji.setXYZW(vIdx, jArr[0], jArr[1], jArr[2], jArr[3]);
    wt.setXYZW(vIdx, wArr[0], wArr[1], wArr[2], wArr[3]);
  };

  interface SideInjected {
    side: Side;
    caIdx: number;
    uaIdx: number;
    faIdx: number;
    haIdx: number;
    ccIdx: number;
    dtIdx: number;
    utIdx: number;
    epIdx: number;
    ftIdx: number;
    wrIdx: number;
    wbIdx: number;
    thIdx: number;
    tmIdx: number;
    imIdx: number;
    mmIdx: number;
    rmIdx: number;
    pmIdx: number;
    ikIdx: number;
    mkIdx: number;
    ukIdx: number;
    clPos?: THREE.Vector3;
    shPos?: THREE.Vector3;
    elPos?: THREE.Vector3;
    wrPos?: THREE.Vector3;
    f0Pos?: THREE.Vector3;
    f1Pos?: THREE.Vector3;
    f2Pos?: THREE.Vector3;
    f3Pos?: THREE.Vector3;
    f4Pos?: THREE.Vector3;
  }

  const injectedSides: SideInjected[] = [];

  (['L', 'R'] as const).forEach((side) => {
    const caName = `Bip01 ${side} Clavicle`;
    const uaName = `Bip01 ${side} UpperArm`;
    const faName = `Bip01 ${side} Forearm`;
    const haName = `Bip01 ${side} Hand`;
    const f0Name = `Bip01 ${side} Finger0`;
    const f1Name = `Bip01 ${side} Finger1`;
    const f2Name = `Bip01 ${side} Finger2`;
    const f3Name = `Bip01 ${side} Finger3`;
    const f4Name = `Bip01 ${side} Finger4`;

    const ccIdx = addHelperBone(caName, uaName, 0.78, `Bip01 ${side} ClavicleCap`, false);
    const dtIdx = addHelperBone(uaName, faName, 0.22, `Bip01 ${side} Deltoid`, false);
    const utIdx = addHelperBone(uaName, faName, 0.64, `Bip01 ${side} UpArmTwist`, false);
    const epIdx = addHelperBone(faName, haName, 0.06, `Bip01 ${side} ElbowPad`, false);
    const ftIdx = addHelperBone(faName, haName, 0.44, `Bip01 ${side} ForeTwist`, false);
    const wrIdx = addHelperBone(faName, haName, 0.80, `Bip01 ${side} WristRoll`, false);
    const wbIdx = addHelperBone(faName, haName, 0.96, `Bip01 ${side} WristBridge`, false);

    const thIdx = addHelperBone(haName, f0Name, 0.26, `Bip01 ${side} ThumbThenar`, false);
    const tmIdx = addHelperBone(haName, f0Name, 0.36, `Bip01 ${side} ThumbMeta`, true);
    const imIdx = addHelperBone(haName, f1Name, 0.38, `Bip01 ${side} IndexMeta`, true);
    const mmIdx = addHelperBone(haName, f2Name, 0.38, `Bip01 ${side} MidMeta`, true);
    const rmIdx = addHelperBone(haName, f3Name, 0.40, `Bip01 ${side} RingMeta`, true);
    const pmIdx = addHelperBone(haName, f4Name, 0.42, `Bip01 ${side} PinkyMeta`, true);

    const ikIdx = addHelperBone(`Bip01 ${side} IndexMeta`, f1Name, 0.92, `Bip01 ${side} IndexKnuckle`, false);
    const mkIdx = addHelperBone(`Bip01 ${side} MidMeta`, f2Name, 0.92, `Bip01 ${side} MidKnuckle`, false);
    const ukIdx = addHelperBone(`Bip01 ${side} RingMeta`, f3Name, 0.92, `Bip01 ${side} UlnarKnuckle`, false);

    injectedSides.push({
      side,
      caIdx: findBoneIdx(refSkel, caName),
      uaIdx: findBoneIdx(refSkel, uaName),
      faIdx: findBoneIdx(refSkel, faName),
      haIdx: findBoneIdx(refSkel, haName),
      ccIdx,
      dtIdx,
      utIdx,
      epIdx,
      ftIdx,
      wrIdx,
      wbIdx,
      thIdx,
      tmIdx,
      imIdx,
      mmIdx,
      rmIdx,
      pmIdx,
      ikIdx,
      mkIdx,
      ukIdx,
      clPos: findBone(caName)?.getWorldPosition(new THREE.Vector3()),
      shPos: findBone(uaName)?.getWorldPosition(new THREE.Vector3()),
      elPos: findBone(faName)?.getWorldPosition(new THREE.Vector3()),
      wrPos: findBone(haName)?.getWorldPosition(new THREE.Vector3()),
      f0Pos: findBone(f0Name)?.getWorldPosition(new THREE.Vector3()),
      f1Pos: findBone(f1Name)?.getWorldPosition(new THREE.Vector3()),
      f2Pos: findBone(f2Name)?.getWorldPosition(new THREE.Vector3()),
      f3Pos: findBone(f3Name)?.getWorldPosition(new THREE.Vector3()),
      f4Pos: findBone(f4Name)?.getWorldPosition(new THREE.Vector3()),
    });
  });

  const vWorld = new THREE.Vector3();
  const vDelta = new THREE.Vector3();

  // Apply vertex weight transfers across EVERY mesh primitive (including Mesh_static prim 0 body suit & hands!)
  for (const sm of targetMeshes) {
    const pos = sm.geometry.attributes.position as THREE.BufferAttribute;
    const ji = sm.geometry.attributes.skinIndex as THREE.BufferAttribute;
    const wt = sm.geometry.attributes.skinWeight as THREE.BufferAttribute;
    if (!pos || !ji || !wt) continue;

    for (const s of injectedSides) {
      if (!s.clPos || !s.shPos || !s.elPos || !s.wrPos || !s.f0Pos || !s.f1Pos || !s.f2Pos || !s.f3Pos || !s.f4Pos) {
        continue;
      }
      const clAxis = s.shPos.clone().sub(s.clPos);
      const clLenSq = Math.max(1e-5, clAxis.lengthSq());
      const uaAxis = s.elPos.clone().sub(s.shPos);
      const uaLenSq = Math.max(1e-5, uaAxis.lengthSq());
      const faAxis = s.wrPos.clone().sub(s.elPos);
      const faLenSq = Math.max(1e-5, faAxis.lengthSq());
      const palmAxis = s.f2Pos.clone().sub(s.wrPos);
      const palmLenSq = Math.max(1e-5, palmAxis.lengthSq());
      const palmAcross = s.f1Pos.clone().sub(s.f4Pos);
      const palmWSq = Math.max(1e-5, palmAcross.lengthSq());

      for (let i = 0; i < pos.count; i++) {
        vWorld.fromBufferAttribute(pos, i).applyMatrix4(qMeshBind);

        const tCl = vDelta.copy(vWorld).sub(s.clPos).dot(clAxis) / clLenSq;
        if (tCl > 0.55 && tCl < 1.25 && vWorld.distanceTo(s.shPos) < 0.14) {
          transferVertexWeight(ji, wt, i, s.caIdx, s.ccIdx, smoothstep(0.55, 0.98, tCl) * 0.62);
        }

        const tUa = vDelta.copy(vWorld).sub(s.shPos).dot(uaAxis) / uaLenSq;
        if (tUa > 0.01 && tUa < 0.44) {
          transferVertexWeight(
            ji,
            wt,
            i,
            s.uaIdx,
            s.dtIdx,
            smoothstep(0.01, 0.22, tUa) * (1 - smoothstep(0.24, 0.44, tUa)) * 0.72,
          );
        } else if (tUa >= 0.44 && tUa < 1.12) {
          transferVertexWeight(ji, wt, i, s.uaIdx, s.utIdx, smoothstep(0.42, 0.9, tUa) * 0.86);
        }

        const tFa = vDelta.copy(vWorld).sub(s.elPos).dot(faAxis) / faLenSq;
        if (tFa > -0.08 && tFa < 0.22) {
          const pad = (1 - smoothstep(0.05, 0.22, tFa)) * smoothstep(-0.08, 0.02, tFa);
          transferVertexWeight(ji, wt, i, s.faIdx, s.epIdx, pad * 0.65);
        } else if (tFa >= 0.22 && tFa < 0.64) {
          transferVertexWeight(ji, wt, i, s.faIdx, s.ftIdx, smoothstep(0.22, 0.56, tFa) * 0.74);
        } else if (tFa >= 0.64 && tFa < 1.08) {
          transferVertexWeight(ji, wt, i, s.faIdx, s.wrIdx, smoothstep(0.62, 0.94, tFa) * 0.88);
        }

        const tLong = vDelta.copy(vWorld).sub(s.wrPos).dot(palmAxis) / palmLenSq;
        const tAcross = vDelta.copy(vWorld).sub(s.f1Pos).dot(palmAcross) / palmWSq;

        if (tLong >= 0.0 && tLong < 0.22 && vWorld.distanceTo(s.wrPos) < 0.062) {
          const heelFade = 1 - smoothstep(0.04, 0.22, tLong);
          transferVertexWeight(ji, wt, i, s.haIdx, s.wbIdx, heelFade * 0.58);
        } else if (vWorld.distanceTo(s.f0Pos) < 0.048 && tLong > -0.04 && tLong < 0.65) {
          transferVertexWeight(ji, wt, i, s.haIdx, s.thIdx, 0.42);
          transferVertexWeight(ji, wt, i, s.haIdx, s.tmIdx, 0.55);
        } else if (tLong >= 0.2 && tLong < 1.08) {
          const longBand = smoothstep(0.2, 0.78, tLong);
          const knuckleBand = smoothstep(0.7, 1.02, tLong) * 0.36;
          if (tAcross > -0.22) {
            transferVertexWeight(ji, wt, i, s.haIdx, s.imIdx, longBand * 0.72);
            if (knuckleBand > 0.02) transferVertexWeight(ji, wt, i, s.imIdx, s.ikIdx, knuckleBand);
          } else if (tAcross > -0.52) {
            transferVertexWeight(ji, wt, i, s.haIdx, s.mmIdx, longBand * 0.68);
            if (knuckleBand > 0.02) transferVertexWeight(ji, wt, i, s.mmIdx, s.mkIdx, knuckleBand);
          } else if (tAcross > -0.82) {
            transferVertexWeight(ji, wt, i, s.haIdx, s.rmIdx, longBand * 0.76);
            if (knuckleBand > 0.02) transferVertexWeight(ji, wt, i, s.rmIdx, s.ukIdx, knuckleBand);
          } else {
            transferVertexWeight(ji, wt, i, s.haIdx, s.pmIdx, longBand * 0.85);
            if (knuckleBand > 0.02) transferVertexWeight(ji, wt, i, s.pmIdx, s.ukIdx, knuckleBand);
          }
        }
      }
    }
    ji.needsUpdate = true;
    wt.needsUpdate = true;
  }

  for (const sk of uniqueSkeletons) {
    if (sk.boneTexture) {
      sk.boneTexture.dispose();
      sk.boneTexture = null;
    }
    sk.boneMatrices = new Float32Array(sk.bones.length * 16);
  }
}

// Reusable scratch math objects (zero per-frame GC allocation)
const _m1 = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _mHand = new THREE.Matrix4();
const _qParentWorld = new THREE.Quaternion();
const _qModelInv = new THREE.Quaternion();
const _qModelWorld = new THREE.Quaternion();
const _qTarget = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vPos = new THREE.Vector3();
const _vChildPos = new THREE.Vector3();
const _basisX = new THREE.Vector3();
const _basisY = new THREE.Vector3();
const _basisZ = new THREE.Vector3();
const _bindBasisX = new THREE.Vector3();
const _bindBasisY = new THREE.Vector3();
const _bindBasisZ = new THREE.Vector3();
const _euler = new THREE.Euler();
const _vHint = new THREE.Vector3();
const _vSeg = new THREE.Vector3();
const _qRel = new THREE.Quaternion();
const _qTwist = new THREE.Quaternion();

function makeOrthonormalFrame(
  primary: THREE.Vector3,
  secondaryHint: THREE.Vector3,
  outX: THREE.Vector3,
  outY: THREE.Vector3,
  outZ: THREE.Vector3,
) {
  outX.copy(primary).normalize();
  outZ.crossVectors(outX, secondaryHint);
  if (outZ.lengthSq() < 1e-5) {
    const fallback = Math.abs(outX.y) < 0.9 ? _vA.set(0, 1, 0) : _vA.set(0, 0, 1);
    outZ.crossVectors(outX, fallback);
  }
  outZ.normalize();
  outY.crossVectors(outZ, outX).normalize();
}

export class Bip01PoseRetargeter {
  private model: THREE.Object3D;
  private limbs: Record<string, LimbBind> = {};
  private handBindBasisInv: Record<Side, THREE.Matrix4> = {
    L: new THREE.Matrix4(),
    R: new THREE.Matrix4(),
  };
  private phalanges: Record<Side, PhalanxBind[]> = { L: [], R: [] };
  private clavicleCap: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private deltoid: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private upArmTwist: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private elbowPad: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private foreTwist: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private wristRoll: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private wristBridge: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private thumbThenar: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private thumbMeta: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private indexMeta: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private midMeta: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private ringMeta: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private pinkyMeta: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private indexKnuckle: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private midKnuckle: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private ulnarKnuckle: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private foreNormalInUpperRest: Record<Side, THREE.Vector3> = {
    L: new THREE.Vector3(0, 0, 1),
    R: new THREE.Vector3(0, 0, 1),
  };
  private spineBinds: JointBind[] = [];
  private neckBind?: JointBind;
  private headBind?: LimbBind;
  private eyeBinds: JointBind[] = [];
  private morphMeshes: MorphMeshTarget[] = [];
  private morphSmoothed: Record<string, number> = {};
  private handHoldCounter: Record<Side, number> = { L: 0, R: 0 };
  private lastValidHand: Record<Side, PoseLandmark[] | null> = { L: null, R: null };

  constructor(model: THREE.Object3D) {
    this.model = model;
    injectExtraSignBones(model);
    this.model.updateMatrixWorld(true);
    _qModelInv.copy(this.model.getWorldQuaternion(_qParentWorld)).invert();

    const get = (name: string) =>
      this.model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name)) ??
      this.model.getObjectByName(name);

    this.model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
        this.morphMeshes.push({
          dict: mesh.morphTargetDictionary,
          influences: mesh.morphTargetInfluences,
        });
      }
    });

    const captureLimb = (
      boneName: string,
      childName: string,
      fallbackPerp: THREE.Vector3,
      customAcross?: [string, string],
    ) => {
      const bone = get(boneName);
      const child = get(childName);
      if (!bone || !child) return;

      bone.getWorldPosition(_vPos);
      child.getWorldPosition(_vChildPos);

      const bindDirRoot = _vChildPos.clone().sub(_vPos).applyQuaternion(_qModelInv).normalize();
      let bindNormalRoot: THREE.Vector3;
      if (customAcross) {
        const a = get(customAcross[0]);
        const b = get(customAcross[1]);
        if (a && b) {
          a.getWorldPosition(_vA);
          b.getWorldPosition(_vB);
          bindNormalRoot = _vA.clone().sub(_vB).applyQuaternion(_qModelInv).normalize();
        } else {
          bindNormalRoot = fallbackPerp.clone();
        }
      } else {
        bindNormalRoot = fallbackPerp.clone();
      }

      const bindWorldQ = bone.getWorldQuaternion(new THREE.Quaternion());
      const bindRootQuat = _qModelInv.clone().multiply(bindWorldQ);

      this.limbs[boneName] = {
        bone,
        restLocalQuat: bone.quaternion.clone(),
        bindRootQuat,
        bindDirRoot,
        bindNormalRoot,
      };
    };

    const captureJoint = (name: string): JointBind | undefined => {
      const bone = get(name);
      return bone ? { bone, restLocalQuat: bone.quaternion.clone() } : undefined;
    };

    (['L', 'R'] as const).forEach((side) => {
      const across: [string, string] = [`Bip01 ${side} Finger1`, `Bip01 ${side} Finger4`];
      captureLimb(`Bip01 ${side} Clavicle`, `Bip01 ${side} UpperArm`, new THREE.Vector3(0, 0, 1));
      captureLimb(`Bip01 ${side} UpperArm`, `Bip01 ${side} Forearm`, new THREE.Vector3(0, 0, 1));
      // Match Forearm's bind normal to the anatomical palm-across line so wrist pronation aligns cleanly
      captureLimb(`Bip01 ${side} Forearm`, `Bip01 ${side} Hand`, new THREE.Vector3(0, 0, 1), across);
      captureLimb(`Bip01 ${side} Hand`, `Bip01 ${side} Finger2`, new THREE.Vector3(0, 0, 1), across);

      this.clavicleCap[side] = captureJoint(`Bip01 ${side} ClavicleCap`);
      this.deltoid[side] = captureJoint(`Bip01 ${side} Deltoid`);
      this.upArmTwist[side] = captureJoint(`Bip01 ${side} UpArmTwist`);
      this.elbowPad[side] = captureJoint(`Bip01 ${side} ElbowPad`);
      this.foreTwist[side] = captureJoint(`Bip01 ${side} ForeTwist`);
      this.wristRoll[side] = captureJoint(`Bip01 ${side} WristRoll`);
      this.wristBridge[side] = captureJoint(`Bip01 ${side} WristBridge`);
      this.thumbThenar[side] = captureJoint(`Bip01 ${side} ThumbThenar`);
      this.thumbMeta[side] = captureJoint(`Bip01 ${side} ThumbMeta`);
      this.indexMeta[side] = captureJoint(`Bip01 ${side} IndexMeta`);
      this.midMeta[side] = captureJoint(`Bip01 ${side} MidMeta`);
      this.ringMeta[side] = captureJoint(`Bip01 ${side} RingMeta`);
      this.pinkyMeta[side] = captureJoint(`Bip01 ${side} PinkyMeta`);
      this.indexKnuckle[side] = captureJoint(`Bip01 ${side} IndexKnuckle`);
      this.midKnuckle[side] = captureJoint(`Bip01 ${side} MidKnuckle`);
      this.ulnarKnuckle[side] = captureJoint(`Bip01 ${side} UlnarKnuckle`);

      const upperBind = this.limbs[`Bip01 ${side} UpperArm`];
      const foreBind = this.limbs[`Bip01 ${side} Forearm`];
      if (upperBind && foreBind) {
        this.foreNormalInUpperRest[side]
          .copy(foreBind.bindNormalRoot)
          .applyQuaternion(upperBind.bindRootQuat.clone().invert())
          .normalize();
      }

      const handBind = this.limbs[`Bip01 ${side} Hand`];
      if (!handBind) return;
      makeOrthonormalFrame(
        handBind.bindDirRoot,
        handBind.bindNormalRoot,
        _bindBasisX,
        _bindBasisY,
        _bindBasisZ,
      );
      this.handBindBasisInv[side].makeBasis(_bindBasisX, _bindBasisY, _bindBasisZ).transpose();

      for (const def of PHALANX_DEFS) {
        const bone = get(`Bip01 ${side} ${def.suffix}`);
        if (!bone) continue;
        const bindWorldQ = bone.getWorldQuaternion(new THREE.Quaternion());
        const bindRootQuat = _qModelInv.clone().multiply(bindWorldQ);
        const bindDirRoot = new THREE.Vector3(1, 0, 0).applyQuaternion(bindRootQuat).normalize();
        const bindZRoot = new THREE.Vector3(0, 0, 1).applyQuaternion(bindRootQuat).normalize();
        const zInHandBasis = bindZRoot.clone().applyMatrix4(this.handBindBasisInv[side]);

        this.phalanges[side].push({
          bone,
          restLocalQuat: bone.quaternion.clone(),
          zeroLocalQuat: bone.quaternion.clone(),
          bindRootQuat,
          bindDirRoot,
          bindZRoot,
          zInHandBasis,
          fingerIdx: def.fingerIdx,
          jointIdx: def.jointIdx,
          iA: def.iA,
          iB: def.iB,
        });
      }

      // Calibrate flat zero-curl local quaternions for Fingers 1..4 so 0 rad = laser-straight (cancels GLB rest curl)
      const handHingeZRoot = (
        side === 'R' ? handBind.bindNormalRoot.clone() : handBind.bindNormalRoot.clone().negate()
      ).normalize();
      const thumbDirSide = handBind.bindNormalRoot.clone().normalize();
      const REST_SPLAY_INIT = [0, 0.12, 0.01, -0.07, -0.16];
      const flatQ = new THREE.Quaternion();
      for (const pb of this.phalanges[side]) {
        if (pb.fingerIdx === 0) continue;
        const targetDir = handBind.bindDirRoot
          .clone()
          .addScaledVector(thumbDirSide, pb.jointIdx === 0 ? REST_SPLAY_INIT[pb.fingerIdx] : 0)
          .normalize();
        this.solvePhalanxToFrame(pb, targetDir, handHingeZRoot, flatQ);
        pb.zeroLocalQuat.copy(flatQ);
        pb.bone.quaternion.copy(flatQ);
        pb.bone.updateMatrixWorld(true);
      }
      for (const pb of this.phalanges[side]) {
        pb.bone.quaternion.copy(pb.restLocalQuat);
        pb.bone.updateMatrixWorld(true);
      }
    });

    captureLimb('Bip01 Head', 'Bip01 MNose', new THREE.Vector3(1, 0, 0), [
      'Bip01 LEye',
      'Bip01 REye',
    ]);
    this.headBind = this.limbs['Bip01 Head'];
    this.neckBind = captureJoint('Bip01 Neck');

    for (const sName of ['Bip01 Spine', 'Bip01 Spine1', 'Bip01 Spine2']) {
      const sb = captureJoint(sName);
      if (sb) this.spineBinds.push(sb);
    }

    for (const eName of ['Bip01 LEye', 'Bip01 REye']) {
      const eb = captureJoint(eName);
      if (eb) this.eyeBinds.push(eb);
    }
  }

  private orientBoneToFrame(
    bone: THREE.Object3D,
    bindRootQuat: THREE.Quaternion,
    bindDir: THREE.Vector3,
    bindPerp: THREE.Vector3,
    targetDir: THREE.Vector3,
    targetPerp: THREE.Vector3,
    blend: number,
  ) {
    if (!bone.parent) return;

    makeOrthonormalFrame(bindDir, bindPerp, _bindBasisX, _bindBasisY, _bindBasisZ);
    makeOrthonormalFrame(targetDir, targetPerp, _basisX, _basisY, _basisZ);

    _m1.makeBasis(_bindBasisX, _bindBasisY, _bindBasisZ);
    _m2.makeBasis(_basisX, _basisY, _basisZ);
    _m2.multiply(_m1.transpose());
    _qDelta.setFromRotationMatrix(_m2);

    const desiredRootQ = _qDelta.multiply(bindRootQuat);
    this.model.getWorldQuaternion(_qModelWorld);
    const desiredWorldQ = _qModelWorld.clone().multiply(desiredRootQ);
    bone.parent.getWorldQuaternion(_qParentWorld);
    _qTarget.copy(_qParentWorld).invert().multiply(desiredWorldQ);

    bone.quaternion.slerp(_qTarget, blend);
    bone.updateMatrixWorld(true);
  }

  private solvePhalanxToFrame(
    pb: PhalanxBind,
    targetDir: THREE.Vector3,
    targetPerp: THREE.Vector3,
    outQuat: THREE.Quaternion,
  ) {
    if (!pb.bone.parent) {
      outQuat.copy(pb.restLocalQuat);
      return;
    }

    makeOrthonormalFrame(pb.bindDirRoot, pb.bindZRoot, _bindBasisX, _bindBasisY, _bindBasisZ);
    makeOrthonormalFrame(targetDir, targetPerp, _basisX, _basisY, _basisZ);

    _m1.makeBasis(_bindBasisX, _bindBasisY, _bindBasisZ);
    _m2.makeBasis(_basisX, _basisY, _basisZ);
    _m2.multiply(_m1.transpose());
    _qDelta.setFromRotationMatrix(_m2);

    const desiredRootQ = _qDelta.multiply(pb.bindRootQuat);
    this.model.getWorldQuaternion(_qModelWorld);
    const desiredWorldQ = _qModelWorld.clone().multiply(desiredRootQ);
    pb.bone.parent.getWorldQuaternion(_qParentWorld);
    outQuat.copy(_qParentWorld).invert().multiply(desiredWorldQ);
  }

  private orientLimb(
    limbKey: string,
    targetDirRoot: THREE.Vector3,
    targetNormalRoot: THREE.Vector3,
    blend: number,
  ) {
    const bind = this.limbs[limbKey];
    if (!bind) return;
    this.orientBoneToFrame(
      bind.bone,
      bind.bindRootQuat,
      bind.bindDirRoot,
      bind.bindNormalRoot,
      targetDirRoot,
      targetNormalRoot,
      blend,
    );
  }

  private setMorph(name: string, targetValue: number, blend: number) {
    const prev = this.morphSmoothed[name] ?? 0;
    const alpha = blend >= 0.99 ? 1 : clamp(blend * 0.78, 0.05, 1);
    const next = prev + (clamp(targetValue, 0, 1) - prev) * alpha;
    this.morphSmoothed[name] = next;
    for (const mm of this.morphMeshes) {
      const idx = mm.dict[name];
      if (idx !== undefined) {
        mm.influences[idx] = next;
      }
    }
  }

  private resetFaceExpressions(blend: number) {
    for (const key of Object.keys(this.morphSmoothed)) {
      this.setMorph(key, 0, blend * 0.6);
    }
    for (const eb of this.eyeBinds) {
      eb.bone.quaternion.slerp(eb.restLocalQuat, blend * 0.5);
    }
  }

  private applyFacialExpressions(face: PoseLandmark[] | undefined, blend: number) {
    if (!face || face.length < 468) {
      this.resetFaceExpressions(blend);
      return;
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
    const eyeLL = face[145];
    const eyeRU = face[386];
    const eyeRL = face[374];
    const browL = face[105];
    const browR = face[334];

    if (!nose || !fore || !chin || !cheekL || !cheekR) {
      this.resetFaceExpressions(blend);
      return;
    }

    const faceH = Math.max(0.06, Math.hypot(fore.x - chin.x, fore.y - chin.y));
    const faceW = Math.max(0.06, Math.hypot(cheekL.x - cheekR.x, cheekL.y - cheekR.y));

    if (this.headBind) {
      const earMidX = (cheekL.x + cheekR.x) * 0.5;
      const earMidY = (cheekL.y + cheekR.y) * 0.5;

      const headYaw = clamp(((nose.x - earMidX) / faceW) * 2.1, -0.55, 0.55);
      const headPitch = clamp((-(nose.y - earMidY) / faceH + 0.035) * 2.2, -0.45, 0.35);
      const headRoll = clamp((-(cheekL.y - cheekR.y) / faceW) * 1.45, -0.45, 0.45);

      if (this.neckBind) {
        _euler.set(headYaw * 0.35, headRoll * 0.3, -headPitch * 0.35);
        _qTarget.copy(this.neckBind.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
        this.neckBind.bone.quaternion.slerp(_qTarget, blend * 0.7);
        this.neckBind.bone.updateMatrixWorld(true);
      }

      _euler.set(headYaw * 0.65, headRoll * 0.7, -headPitch * 0.65);
      _qTarget.copy(this.headBind.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
      this.headBind.bone.quaternion.slerp(_qTarget, blend * 0.8);
      this.headBind.bone.updateMatrixWorld(true);

      // Subtle natural eye gaze lead following head turn & bow angle
      for (const eb of this.eyeBinds) {
        _euler.set(clamp(headYaw * 0.25, -0.14, 0.14), 0, clamp(-headPitch * 0.22, -0.12, 0.12));
        _qTarget.copy(eb.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
        eb.bone.quaternion.slerp(_qTarget, blend * 0.6);
      }
    }

    if (lipU && lipL) {
      const lipsGap = Math.max(0, lipL.y - lipU.y) / faceH;
      const jawOpen = clamp((lipsGap - 0.022) * 5.2, 0, 0.38);
      this.setMorph('AK_25_JawOpen', jawOpen, blend);
      this.setMorph('AA_VI_10_aa', jawOpen * 0.35, blend);
    }

    if (eyeLU && eyeLL) {
      const gapL = Math.max(0, eyeLL.y - eyeLU.y) / faceH;
      this.setMorph('AK_09_EyeBlinkLeft', clamp((0.039 - gapL) * 38, 0, 1), blend);
    }
    if (eyeRU && eyeRL) {
      const gapR = Math.max(0, eyeRL.y - eyeRU.y) / faceH;
      this.setMorph('AK_10_EyeBlinkRight', clamp((0.039 - gapR) * 38, 0, 1), blend);
    }

    if (browL && eyeLU && browR && eyeRU) {
      const bL = (eyeLU.y - browL.y) / faceH;
      const bR = (eyeRU.y - browR.y) / faceH;
      const avgBrow = (bL + bR) * 0.5;
      const browUp = clamp((avgBrow - 0.135) * 11, 0, 0.48);
      const browDown = clamp((0.112 - avgBrow) * 20, 0, 0.78);
      this.setMorph('AK_03_BrowInnerUp', browUp, blend);
      this.setMorph('AK_04_BrowOuterUpLeft', browUp * 0.8, blend);
      this.setMorph('AK_05_BrowOuterUpRight', browUp * 0.8, blend);
      this.setMorph('AK_01_BrowDownLeft', browDown, blend);
      this.setMorph('AK_02_BrowDownRight', browDown, blend);
    }

    if (cornerL && cornerR && lipU && lipL) {
      const lipCenterY = (lipU.y + lipL.y) * 0.5;
      const cornerAvgY = (cornerL.y + cornerR.y) * 0.5;
      const cornerLift = (lipCenterY - cornerAvgY) / faceH;
      const smile = clamp((cornerLift - 0.009) * 18, 0, 0.72);
      const frown = clamp((-cornerLift - 0.013) * 16, 0, 0.58);
      this.setMorph('AK_44_MouthSmileLeft', smile, blend);
      this.setMorph('AK_45_MouthSmileRight', smile, blend);
      this.setMorph('AK_07_CheekSquintLeft', smile * 0.65, blend);
      this.setMorph('AK_08_CheekSquintRight', smile * 0.65, blend);
      this.setMorph('AK_19_EyeSquintLeft', smile * 0.32, blend);
      this.setMorph('AK_20_EyeSquintRight', smile * 0.32, blend);
      this.setMorph('AK_28_MouthDimpleLeft', smile * 0.35, blend);
      this.setMorph('AK_29_MouthDimpleRight', smile * 0.35, blend);
      this.setMorph('AK_30_MouthFrownLeft', frown, blend);
      this.setMorph('AK_31_MouthFrownRight', frown, blend);
    }
  }

  private relaxArm(side: Side, blend: number) {
    const signX = side === 'L' ? 1 : -1;
    const clav = this.limbs[`Bip01 ${side} Clavicle`];
    if (clav) {
      clav.bone.quaternion.slerp(clav.restLocalQuat, blend);
      clav.bone.updateMatrixWorld(true);
    }
    this.orientLimb(
      `Bip01 ${side} UpperArm`,
      new THREE.Vector3(signX * 0.2, -0.96, 0.14).normalize(),
      new THREE.Vector3(signX * 0.24, -0.15, 0.96).normalize(),
      blend,
    );
    for (const j of [
      this.clavicleCap[side],
      this.deltoid[side],
      this.upArmTwist[side],
      this.elbowPad[side],
      this.foreTwist[side],
      this.wristRoll[side],
      this.wristBridge[side],
      this.thumbThenar[side],
      this.thumbMeta[side],
      this.indexMeta[side],
      this.midMeta[side],
      this.ringMeta[side],
      this.pinkyMeta[side],
      this.indexKnuckle[side],
      this.midKnuckle[side],
      this.ulnarKnuckle[side],
    ]) {
      if (j) {
        j.bone.quaternion.slerp(j.restLocalQuat, blend);
        j.bone.updateMatrixWorld(true);
      }
    }
    this.orientLimb(
      `Bip01 ${side} Forearm`,
      new THREE.Vector3(signX * 0.08, -0.93, 0.34).normalize(),
      new THREE.Vector3(0, 0, 1),
      blend,
    );

    const hand = this.limbs[`Bip01 ${side} Hand`];
    if (hand) {
      this.orientLimb(
        `Bip01 ${side} Hand`,
        new THREE.Vector3(signX * 0.04, -0.97, 0.24).normalize(),
        new THREE.Vector3(0, 0.24, 0.97).normalize(),
        blend,
      );
    }

    for (const pb of this.phalanges[side]) {
      pb.bone.quaternion.slerp(pb.restLocalQuat, blend);
    }
  }

  /** Sets calm formal standing posture with relaxed facial expressions. */
  applyNeutralSuitPose(blend = 1) {
    this.handHoldCounter.L = 0;
    this.handHoldCounter.R = 0;
    this.lastValidHand.L = null;
    this.lastValidHand.R = null;
    for (const sb of this.spineBinds) {
      sb.bone.quaternion.slerp(sb.restLocalQuat, blend);
    }
    if (this.neckBind) this.neckBind.bone.quaternion.slerp(this.neckBind.restLocalQuat, blend);
    if (this.headBind) this.headBind.bone.quaternion.slerp(this.headBind.restLocalQuat, blend);
    this.resetFaceExpressions(blend);
    this.relaxArm('L', blend);
    this.relaxArm('R', blend);
  }

  /**
   * Static editorial Hero pose: facing straight FRONT with a genuine warm Duchenne smile,
   * left arm calm at side, right hand raised cleanly forming the "I Love You" (ILY) handshape.
   */
  applyILoveYouHeroPose() {
    this.applyNeutralSuitPose(1);

    // Bright, unmistakable genuine Duchenne smile looking straight front toward the viewer
    this.setMorph('AK_44_MouthSmileLeft', 0.94, 1);
    this.setMorph('AK_45_MouthSmileRight', 0.94, 1);
    this.setMorph('AK_07_CheekSquintLeft', 0.68, 1);
    this.setMorph('AK_08_CheekSquintRight', 0.68, 1);
    this.setMorph('AK_19_EyeSquintLeft', 0.36, 1);
    this.setMorph('AK_20_EyeSquintRight', 0.36, 1);
    this.setMorph('AK_28_MouthDimpleLeft', 0.32, 1);
    this.setMorph('AK_29_MouthDimpleRight', 0.32, 1);
    this.setMorph('AK_34_MouthLowerDownLeft', 0.28, 1);
    this.setMorph('AK_35_MouthLowerDownRight', 0.28, 1);
    this.setMorph('AK_48_MouthUpperUpLeft', 0.24, 1);
    this.setMorph('AK_49_MouthUpperUpRight', 0.24, 1);
    this.setMorph('AK_25_JawOpen', 0.14, 1);
    this.setMorph('AA_VI_11_E', 0.18, 1);
    this.setMorph('AK_03_BrowInnerUp', 0.16, 1);
    this.setMorph('AK_04_BrowOuterUpLeft', 0.12, 1);
    this.setMorph('AK_05_BrowOuterUpRight', 0.12, 1);

    if (this.headBind) {
      // Straight front facing with friendly warm level gaze
      _euler.set(0, 0.01, 0.015);
      _qTarget.copy(this.headBind.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
      this.headBind.bone.quaternion.copy(_qTarget);
      this.headBind.bone.updateMatrixWorld(true);
    }

    const rClav = this.limbs['Bip01 R Clavicle'];
    if (rClav) {
      this.orientLimb(
        'Bip01 R Clavicle',
        new THREE.Vector3(-0.92, 0.14, 0.36).normalize(),
        new THREE.Vector3(0, 0, 1),
        1,
      );
    }

    // UpperArm comfortably forward-down beside torso; Forearm raised so ILY hand frames clearly above shoulder
    const rUpperDir = new THREE.Vector3(-0.34, -0.78, 0.52).normalize();
    const rForeDir = new THREE.Vector3(0.12, 0.88, 0.46).normalize();
    const rHandDir = new THREE.Vector3(-0.04, 0.99, 0.14).normalize();
    const rHandAcross = new THREE.Vector3(0.96, 0.06, -0.28).normalize(); // Thumb inward, palm faces viewer (+Z)

    this.orientLimb(
      'Bip01 R UpperArm',
      rUpperDir,
      new THREE.Vector3(-0.28, -0.18, 0.94).normalize(),
      1,
    );
    this.orientLimb(
      'Bip01 R Forearm',
      rForeDir,
      new THREE.Vector3(0.42, 0.05, 0.91).normalize(),
      1,
    );
    this.orientLimb('Bip01 R Hand', rHandDir, rHandAcross, 1);

    // Smooth progressive cuff rotation & neutral wrist bend across ForeTwist -> WristRoll -> WristBridge
    const rHandBind = this.limbs['Bip01 R Hand'];
    if (rHandBind) {
      // Express Hand delta in Forearm parent space: D_fore = qHand * inv(restLocalQuat)
      _qRel.copy(rHandBind.restLocalQuat).invert();
      _qRel.premultiply(rHandBind.bone.quaternion);
      _qTwist.set(_qRel.x, 0, 0, _qRel.w);
      if (_qTwist.lengthSq() > 1e-6) {
        _qTwist.normalize();
        if (_qTwist.w < 0) _qTwist.set(-_qTwist.x, 0, 0, -_qTwist.w);
        const ftR = this.foreTwist.R;
        if (ftR) {
          ftR.bone.quaternion.copy(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.35)).multiply(ftR.restLocalQuat);
          ftR.bone.updateMatrixWorld(true);
        }
        const wrR = this.wristRoll.R;
        if (wrR) {
          wrR.bone.quaternion.copy(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.65)).multiply(wrR.restLocalQuat);
          wrR.bone.updateMatrixWorld(true);
        }
      }
      const wbR = this.wristBridge.R;
      if (wbR) {
        wbR.bone.quaternion.copy(_qDelta.set(0, 0, 0, 1).slerp(_qRel, 0.48)).multiply(wbR.restLocalQuat);
        wbR.bone.updateMatrixWorld(true);
      }
    }

    // Center palm cup for middle/ring metacarpals while flaring index/pinky
    const mmR = this.midMeta.R;
    if (mmR) {
      _euler.set(0, 0, 0.05);
      mmR.bone.quaternion.copy(mmR.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
      mmR.bone.updateMatrixWorld(true);
    }
    const rmR = this.ringMeta.R;
    if (rmR) {
      _euler.set(0.05, 0, 0.08);
      rmR.bone.quaternion.copy(rmR.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
      rmR.bone.updateMatrixWorld(true);
    }

    // Articulate all 15 R phalanges into crisp ILY (0=thumb out, 1=index up, 2+3=curled tight, 4=pinky up)
    for (const pb of this.phalanges.R) {
      let ex = 0;
      let ey = 0;
      let ez = 0;
      if (pb.fingerIdx === 0) {
        // Thumb extended clearly outward toward left chest
        if (pb.jointIdx === 0) {
          ey = -0.22;
          ez = -0.58;
        } else {
          ez = -0.06;
        }
      } else if (pb.fingerIdx === 1) {
        // Index straight & angled subtly inward/up cleanly
        if (pb.jointIdx === 0) {
          ey = -0.08;
          ez = -0.06;
        }
      } else if (pb.fingerIdx === 2 || pb.fingerIdx === 3) {
        // Middle & Ring flexed cleanly into center palm
        ez = pb.jointIdx === 0 ? 1.44 : pb.jointIdx === 1 ? 1.82 : 1.25;
      } else if (pb.fingerIdx === 4) {
        // Pinky straight & splayed clearly outward (-X edge)
        if (pb.jointIdx === 0) {
          ey = 0.24;
          ez = -0.08;
        }
      }
      _euler.set(ex, ey, ez);
      pb.bone.quaternion.copy(pb.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
      pb.bone.updateMatrixWorld(true);
    }
  }

  /**
   * Aligns Hand cleanly within anatomical radiocarpal flexion bounds, shares residual pronation
   * smoothly across ForeTwist / WristRoll / WristBridge, cups the 5-ray palm + dorsal knuckles,
   * and solves all 15 phalanges via isotropic biomechanical hinge angles (no sideways twist).
   */
  private applyFingers3D(
    side: Side,
    hand: PoseLandmark[],
    blend: number,
    ikForeDir?: THREE.Vector3,
    unlockLimits = false,
  ) {
    const signX = side === 'L' ? 1 : -1;
    const pts: THREE.Vector3[] = new Array(21);
    const w0 = hand[0];
    for (let i = 0; i < 21; i++) {
      const p = hand[i];
      pts[i] = new THREE.Vector3(
        (p.x - w0.x) * MP_VIDEO_ASPECT,
        -(p.y - w0.y),
        -((p.z ?? 0) - (w0.z ?? 0)) * MP_VIDEO_ASPECT,
      );
    }

    const palmRaw = pts[9].clone().sub(pts[0]);
    const acrossRaw = pts[5].clone().sub(pts[17]);
    if (palmRaw.lengthSq() < 1e-6 || acrossRaw.lengthSq() < 1e-6) return;

    // Recover foreshortened 2D Z smoothly ONLY when Z itself lacks depth (never distort 3D Studio rotations)
    const width2D = Math.hypot(acrossRaw.x, acrossRaw.y);
    const palm2D = Math.hypot(palmRaw.x, palmRaw.y);
    const palm3DLen = palmRaw.length();
    const hasRealDepthZ = Math.abs(palmRaw.z) >= palm3DLen * 0.42;
    if (!hasRealDepthZ && width2D > 0.025 && palm2D < width2D * 1.12) {
      const ramp = smoothstep(width2D * 1.12, width2D * 0.62, palm2D);
      const rawBoost = clamp((width2D * 1.16) / Math.max(0.038, palm2D), 1, 1.85);
      const zBoost = 1 + (rawBoost - 1) * ramp;
      for (let i = 0; i < 21; i++) pts[i].z *= zBoost;
    }

    const palmDir = pts[9].clone().sub(pts[0]);
    const acrossVec = pts[5].clone().sub(pts[17]);
    const palmLen = Math.max(0.045, palmDir.length());
    palmDir.normalize();
    acrossVec.normalize();

    const exactHand = blend >= 0.99;

    // Protect extreme cuff bends under safe limits; Unlock Limits gives unrestricted manual wrist angle
    if (ikForeDir && !unlockLimits) {
      const dotFore = clamp(palmDir.dot(ikForeDir), -1, 1);
      const maxWristRad = 1.35;
      if (dotFore < Math.cos(maxWristRad)) {
        const ang = Math.acos(dotFore);
        const keep = clamp(maxWristRad / ang, 0.35, 1);
        palmDir.copy(ikForeDir).lerp(palmDir, keep).normalize();
      }
    }

    // _basisX = wrist->middle, _basisY = pinky->index (matches captureLimb!), _basisZ = chiral normal
    makeOrthonormalFrame(palmDir, acrossVec, _basisX, _basisY, _basisZ);
    _mHand.makeBasis(_basisX, _basisY, _basisZ);

    // Orient Hand along exact palm direction & across axis (_basisY)
    this.orientLimb(`Bip01 ${side} Hand`, _basisX, _basisY, blend);

    // Distribute cuff twist & radiocarpal bend cushion cleanly across ForeTwist / WristRoll / WristBridge in Forearm space
    const handBind = this.limbs[`Bip01 ${side} Hand`];
    if (handBind) {
      _qRel.copy(handBind.restLocalQuat).invert();
      _qRel.premultiply(handBind.bone.quaternion);
      if (_qRel.w < 0) _qRel.set(-_qRel.x, -_qRel.y, -_qRel.z, -_qRel.w);
      _qTwist.set(_qRel.x, 0, 0, _qRel.w);
      if (_qTwist.lengthSq() > 1e-6) {
        _qTwist.normalize();
        if (_qTwist.w < 0) _qTwist.set(-_qTwist.x, 0, 0, -_qTwist.w);
        const ft = this.foreTwist[side];
        if (ft) {
          _qTarget.copy(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.36)).multiply(ft.restLocalQuat);
          ft.bone.quaternion.slerp(_qTarget, exactHand ? 1 : blend * 0.88);
          ft.bone.updateMatrixWorld(true);
        }
        const wr = this.wristRoll[side];
        if (wr) {
          _qTarget.copy(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.68)).multiply(wr.restLocalQuat);
          wr.bone.quaternion.slerp(_qTarget, exactHand ? 1 : blend * 0.9);
          wr.bone.updateMatrixWorld(true);
        }
      }
      const wb = this.wristBridge[side];
      if (wb) {
        _qTarget.copy(_qDelta.set(0, 0, 0, 1).slerp(_qRel, 0.48)).multiply(wb.restLocalQuat);
        wb.bone.quaternion.slerp(_qTarget, exactHand ? 1 : blend * 0.9);
        wb.bone.updateMatrixWorld(true);
      }
    }

    // Chiral palm basis: eForward = wrist->midMCP, eThumbEdge = pinky->index, ePalmOut = true palm side
    const eForward = _basisX;
    const eThumbEdge = _basisY;
    const ePalmOut = (side === 'R' ? _basisZ.clone().negate() : _basisZ.clone()).normalize();

    // Measure curl ratio [0=straight open .. 1=tight fist] via BOTH tip compaction AND palmward fold
    const fingerCurl = [0, 0, 0, 0, 0];
    const fingerMcpFlex = [0, 0, 0, 0, 0];
    const fingerMcpYaw = [0, 0, 0, 0, 0];
    const fingerPipFlex = [0, 0, 0, 0, 0];
    const fingerDipFlex = [0, 0, 0, 0, 0];
    const REST_SPLAY = [0, 0.14, 0.01, -0.07, -0.17];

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

      const segSum = Math.max(palmLen * 0.65, l0 + l1 + l2);
      const reach = mcp.distanceTo(tip) / segSum;
      const tipCompact = smoothstep(0.74, 0.24, reach);

      const u0 = l0 > 1e-4 ? s0.clone().divideScalar(l0) : eForward.clone();
      const u1 = l1 > 1e-4 ? s1.clone().divideScalar(l1) : u0.clone();
      const u2 = l2 > 1e-4 ? s2.clone().divideScalar(l2) : u1.clone();

      // Fingertip close to wrist + curled distal segments distinguishes tight fist/tucked fingers from straight pointing
      const tipToWristRatio = tip.distanceTo(pts[0]) / palmLen;
      const wristCompact =
        smoothstep(1.18, 0.76, tipToWristRatio) * smoothstep(0.76, 0.14, u0.dot(u2));

      const curl = clamp(Math.max(tipCompact, wristCompact), 0, 1);
      fingerCurl[f] = curl;

      const fwd0 = s0.dot(eForward);
      const palm0 = s0.dot(ePalmOut);
      const side0 = s0.dot(eThumbEdge);

      const measMcpFlex = clamp(Math.atan2(palm0, fwd0), -0.16, 1.56);
      const rawAbd = clamp(
        Math.atan2(side0, Math.hypot(fwd0, palm0)) - REST_SPLAY[f],
        -0.32,
        0.32,
      );
      const measYaw = (side === 'R' ? -1 : 1) * rawAbd;

      const straightAtten = smoothstep(0.97, 0.78, reach);
      const pipBendRaw = (l1 > 0.012 ? Math.acos(clamp(u0.dot(u1), -1, 1)) : 0) * straightAtten;
      const dipBendRaw = (l2 > 0.01 ? Math.acos(clamp(u1.dot(u2), -1, 1)) : 0) * straightAtten;
      const fistMcp = FIST_FLEX_ANGLES[f][0] * curl;
      const fistPip = FIST_FLEX_ANGLES[f][1] * curl;
      const fistDip = FIST_FLEX_ANGLES[f][2] * curl;

      const fistMix = smoothstep(0.3, 0.76, curl);
      fingerMcpFlex[f] = clamp(
        measMcpFlex * (1 - fistMix * 0.9) + fistMcp * (fistMix * 0.9),
        -0.16,
        1.64,
      );
      fingerMcpYaw[f] =
        measYaw * (1 - fistMix * 0.92) + FIST_CONVERGE_YAW[f] * signX * (fistMix * 0.92);
      fingerPipFlex[f] = clamp(
        Math.max(pipBendRaw * (1 - fistMix * 0.85) + fistPip * (fistMix * 0.85), curl * 1.68),
        0.02,
        2.08,
      );
      fingerDipFlex[f] = clamp(
        Math.max(
          dipBendRaw * (1 - fistMix * 0.85) + fistDip * (fistMix * 0.85),
          fingerPipFlex[f] * 0.68 * curl,
        ),
        0.02,
        1.5,
      );
    }
    const avgFingerCurl = (fingerCurl[1] + fingerCurl[2] + fingerCurl[3] + fingerCurl[4]) * 0.25;

    // 5-ray anatomical Metacarpal palm arching + dorsal knuckle bend relief
    const driveMeta = (jb: JointBind | undefined, rx: number, ry: number, rz: number, rate = 0.8) => {
      if (!jb) return;
      _euler.set(rx, ry, rz);
      _qTarget.copy(jb.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
      jb.bone.quaternion.slerp(_qTarget, exactHand ? 1 : blend * rate);
      jb.bone.updateMatrixWorld(true);
    };
    driveMeta(this.indexMeta[side], signX * fingerCurl[1] * 0.03, 0, fingerCurl[1] * 0.04);
    driveMeta(this.midMeta[side], 0, 0, fingerCurl[2] * 0.05);
    const ringCup = fingerCurl[3] * 0.14 + avgFingerCurl * 0.05;
    driveMeta(this.ringMeta[side], -signX * ringCup * 0.45, 0, ringCup * 0.55);
    const pinkyCup = Math.max(fingerCurl[3], fingerCurl[4]) * 0.28 + avgFingerCurl * 0.1;
    driveMeta(this.pinkyMeta[side], -signX * pinkyCup * 0.68, 0, pinkyCup);

    driveMeta(this.indexKnuckle[side], 0, 0, Math.max(0, fingerMcpFlex[1]) * 0.22);
    driveMeta(this.midKnuckle[side], 0, 0, Math.max(0, fingerMcpFlex[2]) * 0.22);
    driveMeta(
      this.ulnarKnuckle[side],
      0,
      0,
      Math.max(0, (fingerMcpFlex[3] + fingerMcpFlex[4]) * 0.5) * 0.22,
    );

    // Continuous zero-jitter thumb solver in palm frame (no raw 1.5cm Z vector spins or binary snaps)
    const thumbVec = pts[4].clone().sub(pts[1]);
    const thumbLen = Math.max(0.03, thumbVec.length());
    const uThumb = thumbVec.clone().divideScalar(thumbLen);
    const tOut = uThumb.dot(eThumbEdge);
    const tPalm = uThumb.dot(ePalmOut);

    const spreadRatio = clamp(tOut, -0.55, 0.95);
    const palmPitch = clamp(tPalm, -0.2, 0.9);
    const fistWrap =
      smoothstep(0.38, 0.76, avgFingerCurl) * smoothstep(0.65, 0.05, spreadRatio);

    const thumbMetaAmt = fistWrap * 0.65 + smoothstep(0.55, 0.05, spreadRatio) * 0.22;
    driveMeta(this.thumbThenar[side], signX * thumbMetaAmt * 0.45, 0, thumbMetaAmt * 0.24, 0.58);
    driveMeta(this.thumbMeta[side], signX * thumbMetaAmt * 0.54, 0, thumbMetaAmt * 0.28, 0.58);

    const thumbCmcYaw = signX * (spreadRatio * 0.36 * (1 - fistWrap) - fistWrap * 0.54);
    const thumbCmcFlex = clamp(
      -spreadRatio * 0.48 * (1 - fistWrap) + palmPitch * 0.42 + fistWrap * 0.3,
      -0.58,
      0.56,
    );
    const thumbCompaction = smoothstep(1.12, 0.62, thumbLen / palmLen);
    const thumbDistFlex = clamp(thumbCompaction * 0.5 + fistWrap * 0.42, 0.04, 0.86);

    const q3D = new THREE.Quaternion();
    const fingerBlend = exactHand ? 1 : clamp(blend * 0.68, 0.08, 1);

    for (const pb of this.phalanges[side]) {
      if (pb.fingerIdx === 0) {
        if (pb.jointIdx === 0) {
          _euler.set(0, thumbCmcYaw, thumbCmcFlex);
        } else {
          const jFlex = pb.jointIdx === 1 ? thumbDistFlex : thumbDistFlex * 0.76;
          _euler.set(0, 0, jFlex);
        }
        q3D.copy(pb.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
      } else {
        const f = pb.fingerIdx;
        if (pb.jointIdx === 0) {
          _euler.set(0, fingerMcpYaw[f], fingerMcpFlex[f] * 0.94);
        } else if (pb.jointIdx === 1) {
          _euler.set(0, 0, fingerPipFlex[f]);
        } else {
          _euler.set(0, 0, fingerDipFlex[f]);
        }
        q3D.copy(pb.zeroLocalQuat).multiply(_qDelta.setFromEuler(_euler));
      }

      pb.bone.quaternion.slerp(q3D, fingerBlend);
      pb.bone.updateMatrixWorld(true);
    }
  }

  applyFrame(frame: PoseFrame, blend = 0.45, unlockLimits = false) {
    const exact = blend >= 0.99;
    const pose = frame.pose;
    if (!pose || pose.length < 17) {
      this.applyNeutralSuitPose(exact ? 1 : blend * 0.4);
      return;
    }

    const lSh = pose[11];
    const rSh = pose[12];
    if (!lSh || !rSh) return;

    const midX = (lSh.x + rSh.x) * 0.5;
    const midY = (lSh.y + rSh.y) * 0.5;
    const midZ = ((lSh.z ?? 0) + (rSh.z ?? 0)) * 0.5;
    const shSpan = Math.max(0.18, Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y));
    const metricScale = 0.42 / shSpan;

    const toAvatar = (lm: PoseLandmark) => {
      const dz = (lm.z ?? 0) - midZ;
      return new THREE.Vector3(
        (lm.x - midX) * metricScale,
        -(lm.y - midY) * metricScale,
        -(unlockLimits ? dz : clamp(dz, -1.25, 1.25)) * 0.22,
      );
    };

    // Prevents wrists, elbows, and hands from clipping inside suit lapels, tie, tummy, or chin
    const pushOutOfBody = (pt: THREE.Vector3, pad: number) => {
      if (pt.y > 0.38 || pt.y < -0.68 || pt.z < -0.14) return;
      if (pt.y <= 0.04) {
        const halfW = (pt.y < -0.22 ? 0.185 : 0.2) + pad;
        const frontD = 0.155 + pad;
        if (Math.abs(pt.x) < halfW) {
          const nx = pt.x / halfW;
          const minZ = Math.sqrt(Math.max(0, 1 - nx * nx)) * frontD - 0.015;
          if (pt.z < minZ) pt.z = minZ;
        }
      } else {
        const blendTop = clamp((pt.y - 0.04) / 0.1, 0, 1);
        const halfW = (0.2 * (1 - blendTop) + 0.115 * blendTop) + pad;
        const frontD = (0.155 * (1 - blendTop) + 0.135 * blendTop) + pad;
        if (Math.abs(pt.x) < halfW) {
          const nx = pt.x / halfW;
          const minZ = Math.sqrt(Math.max(0, 1 - nx * nx)) * frontD + 0.01 * blendTop;
          if (pt.z < minZ) pt.z = minZ;
        }
      }
    };

    const lShV = toAvatar(lSh);
    const rShV = toAvatar(rSh);

    if (this.spineBinds.length > 0) {
      const tiltZ = clamp(
        Math.atan2(lShV.y - rShV.y, Math.max(0.1, lShV.x - rShV.x)) * 0.45,
        -0.18,
        0.18,
      );
      const yawY = clamp(
        Math.atan2(rShV.z - lShV.z, Math.max(0.1, lShV.x - rShV.x)) * 0.35,
        -0.22,
        0.22,
      );
      const hipMidY =
        pose[23] && pose[24] ? -(pose[23].y + pose[24].y) * 0.5 + midY : 0;
      const forwardLean =
        pose[23] && pose[24] && Math.abs(hipMidY) > 0.1
          ? clamp(-((pose[23].z ?? 0) + (pose[24].z ?? 0)) * 0.12, -0.1, 0.14)
          : 0;

      const split = 1 / this.spineBinds.length;
      for (const sb of this.spineBinds) {
        _euler.set(yawY * split, tiltZ * split, forwardLean * split);
        _qTarget.copy(sb.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
        sb.bone.quaternion.slerp(_qTarget, exact ? 1 : blend * 0.65);
        sb.bone.updateMatrixWorld(true);
      }
    }

    if (frame.face && frame.face.length >= 468) {
      this.applyFacialExpressions(frame.face, blend);
    } else if (this.headBind && pose[0]) {
      this.resetFaceExpressions(blend);
      const noseV = toAvatar(pose[0]);
      const headYaw = clamp(noseV.x * 1.1, -0.35, 0.35);
      const headPitch = clamp((noseV.y - 0.18) * 0.85, -0.25, 0.25);
      const headRoll =
        pose[7] && pose[8]
          ? clamp(Math.atan2(-(pose[7].y - pose[8].y), Math.max(0.05, pose[7].x - pose[8].x)) * 0.7, -0.22, 0.22)
          : 0;
      _euler.set(headYaw, headRoll, -headPitch);
      _qTarget.copy(this.headBind.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
      this.headBind.bone.quaternion.slerp(_qTarget, exact ? 1 : blend * 0.7);
      this.headBind.bone.updateMatrixWorld(true);
    }

    const solveSide = (
      side: Side,
      shIdx: number,
      elIdx: number,
      wrIdx: number,
      hand?: PoseLandmark[],
    ) => {
      const sh = pose[shIdx];
      const el = pose[elIdx];
      const wr = pose[wrIdx];
      const signX = side === 'L' ? 1 : -1;

      const detectedHand = isHandDetected(hand);
      if (detectedHand) {
        this.lastValidHand[side] = hand;
        this.handHoldCounter[side] = exact ? 0 : 3;
      } else if (!exact && this.handHoldCounter[side] > 0) {
        this.handHoldCounter[side] -= 1;
      } else {
        this.lastValidHand[side] = null;
      }

      const activeHand = detectedHand ? hand : this.lastValidHand[side];

      const isTracked =
        Boolean(sh && el && wr) &&
        ((wr.visibility ?? 1) > 0.03 || (el.visibility ?? 1) > 0.15 || Boolean(activeHand));

      if (!isTracked || !sh || !el || !wr) {
        this.relaxArm(side, exact ? 1 : blend * 0.5);
        return;
      }

      const shV = toAvatar(sh);
      const elV = toAvatar(el);
      const wrV = toAvatar(wr);

      if (detectedHand && hand[0]) {
        const handWr = toAvatar({ x: hand[0].x, y: hand[0].y, z: wr.z });
        wrV.x = wrV.x * 0.25 + handWr.x * 0.75;
        wrV.y = wrV.y * 0.25 + handWr.y * 0.75;
      }

      if (!unlockLimits) {
        pushOutOfBody(elV, 0.038);
        pushOutOfBody(wrV, 0.045);
      }

      const upperDir = elV.clone().sub(shV);
      const foreDir = wrV.clone().sub(elV);
      if (upperDir.lengthSq() < 1e-5 || foreDir.lengthSq() < 1e-5) {
        this.relaxArm(side, blend * 0.5);
        return;
      }
      upperDir.normalize();
      foreDir.normalize();

      const liftY = clamp((wrV.y + 0.08) * 0.18, -0.01, 0.045);
      const shAnchor = new THREE.Vector3(signX * 0.21, liftY * 0.6, -0.025);
      const clavBind = this.limbs[`Bip01 ${side} Clavicle`];
      this.orientLimb(
        `Bip01 ${side} Clavicle`,
        new THREE.Vector3(signX * 0.14, liftY, 0.04).normalize(),
        new THREE.Vector3(0, 0, 1),
        exact ? 1 : blend * 0.85,
      );
      if (clavBind && this.clavicleCap[side]) {
        const cc = this.clavicleCap[side]!;
        _qRel.copy(clavBind.restLocalQuat).invert().multiply(clavBind.bone.quaternion);
        _qTarget.copy(cc.restLocalQuat).multiply(_qDelta.set(0, 0, 0, 1).slerp(_qRel, 0.42));
        cc.bone.quaternion.slerp(_qTarget, exact ? 1 : blend * 0.8);
        cc.bone.updateMatrixWorld(true);
      }

      // Exact 2-Bone Analytical Limb IK (Law of Cosines) so wrists reach exact chin/chest/two-hand positions
      const L1 = 0.286;
      const L2 = 0.271;
      const wrTarget = wrV.clone();
      if (!unlockLimits) pushOutOfBody(wrTarget, 0.048);

      const toWr = wrTarget.clone().sub(shAnchor);
      const rawDist = toWr.length();
      const maxReach = L1 + L2 - 0.008;
      const targetDist = clamp(rawDist, unlockLimits ? 0.015 : 0.08, maxReach);
      const wrDir = rawDist > 1e-5 ? toWr.normalize() : new THREE.Vector3(signX * 0.2, -0.9, 0.3).normalize();
      if (rawDist > maxReach) {
        wrTarget.copy(shAnchor).addScaledVector(wrDir, targetDist);
      }

      const cosAlpha = clamp((L1 * L1 + targetDist * targetDist - L2 * L2) / (2 * L1 * targetDist), -1, 1);
      const alongDist = L1 * cosAlpha;
      const perpDist = L1 * Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

      // Bend plane derived from MediaPipe elbow observation blended smoothly with anatomical downward-outward bias
      const obsElPlane = elV.clone().sub(shAnchor);
      obsElPlane.addScaledVector(wrDir, -obsElPlane.dot(wrDir));
      const biasElPlane = new THREE.Vector3(signX * 0.55, -0.78, -0.28);
      biasElPlane.addScaledVector(wrDir, -biasElPlane.dot(wrDir));
      if (obsElPlane.lengthSq() < 1e-5) obsElPlane.copy(biasElPlane);
      obsElPlane.normalize();
      if (biasElPlane.lengthSq() > 1e-5) {
        biasElPlane.normalize();
        if (obsElPlane.dot(biasElPlane) < 0.15) obsElPlane.lerp(biasElPlane, 0.55).normalize();
      }

      const solvedEl = shAnchor.clone().addScaledVector(wrDir, alongDist).addScaledVector(obsElPlane, perpDist);
      if (!unlockLimits) {
        pushOutOfBody(solvedEl, 0.04);

        const solvedMid = solvedEl.clone().lerp(wrTarget, 0.55);
        const preMidZ = solvedMid.z;
        pushOutOfBody(solvedMid, 0.044);
        if (solvedMid.z - preMidZ > 0.004) {
          solvedEl.z += (solvedMid.z - preMidZ) * 0.65;
          pushOutOfBody(solvedEl, 0.04);
        }
      }

      const ikUpperDir = solvedEl.clone().sub(shAnchor).normalize();
      const ikForeDir = wrTarget.clone().sub(solvedEl).normalize();

      // Compute natural anatomical elbow plane when elbow bends so UpperArm aligns the forearm fold cleanly
      const restingPole = new THREE.Vector3(signX * 0.28, -0.18, 0.94).normalize();
      const elbowAxis = ikForeDir.clone().cross(ikUpperDir);
      const bendSin = elbowAxis.length();
      let upperPole = restingPole;
      if (bendSin > 0.25) {
        elbowAxis.normalize();
        if (elbowAxis.dot(restingPole) < 0) elbowAxis.negate();
        const planeMix = smoothstep(0.25, 0.65, bendSin) * 0.42;
        upperPole = restingPole.clone().lerp(elbowAxis, planeMix).normalize();
      }
      this.orientLimb(`Bip01 ${side} UpperArm`, ikUpperDir, upperPole, blend);

      // Dual-stage Deltoid (18%) + UpArmTwist (38%) via Swing-Twist around UpperArm +X axis
      const upperBind = this.limbs[`Bip01 ${side} UpperArm`];
      if (upperBind) {
        _qRel.copy(upperBind.restLocalQuat).invert().multiply(upperBind.bone.quaternion);
        _qTwist.set(_qRel.x, 0, 0, _qRel.w);
        if (_qTwist.lengthSq() > 1e-6) {
          _qTwist.normalize();
          if (_qTwist.w < 0) _qTwist.set(-_qTwist.x, 0, 0, -_qTwist.w);
          const dtJ = this.deltoid[side];
          if (dtJ) {
            _qTarget.copy(dtJ.restLocalQuat).multiply(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.18));
            dtJ.bone.quaternion.slerp(_qTarget, exact ? 1 : blend * 0.78);
            dtJ.bone.updateMatrixWorld(true);
          }
          const ut = this.upArmTwist[side];
          if (ut) {
            _qTarget.copy(ut.restLocalQuat).multiply(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.38));
            ut.bone.quaternion.slerp(_qTarget, exact ? 1 : blend * 0.8);
            ut.bone.updateMatrixWorld(true);
          }
        }
      }

      // Singularity-free Forearm roll via UpperArm parallel transport + 80% live palm pronation
      const zeroTwistForeHint = new THREE.Vector3(0, 0, 1);
      if (upperBind) {
        this.model.getWorldQuaternion(_qModelWorld);
        upperBind.bone.getWorldQuaternion(_qParentWorld);
        const upperRootQ = _qModelWorld.clone().invert().multiply(_qParentWorld);
        zeroTwistForeHint.copy(this.foreNormalInUpperRest[side]).applyQuaternion(upperRootQ);
      }
      zeroTwistForeHint.addScaledVector(ikForeDir, -zeroTwistForeHint.dot(ikForeDir));
      if (zeroTwistForeHint.lengthSq() < 1e-4) {
        zeroTwistForeHint.set(0, 1, 0).addScaledVector(ikForeDir, -ikForeDir.y);
      }
      zeroTwistForeHint.normalize();

      let targetForeHint = zeroTwistForeHint;
      if (activeHand) {
        const palmHint = new THREE.Vector3(
          (activeHand[5].x - activeHand[17].x) * MP_VIDEO_ASPECT,
          -(activeHand[5].y - activeHand[17].y),
          -((activeHand[5].z ?? 0) - (activeHand[17].z ?? 0)) * MP_VIDEO_ASPECT,
        );
        palmHint.addScaledVector(ikForeDir, -palmHint.dot(ikForeDir));
        if (palmHint.lengthSq() > 0.002) {
          palmHint.normalize();
          targetForeHint = zeroTwistForeHint.clone().lerp(palmHint, 0.92).normalize();
        }
      }
      this.orientLimb(`Bip01 ${side} Forearm`, ikForeDir, targetForeHint, blend);

      // Soften inner elbow jacket crease when Forearm flexes tightly toward shoulder
      const ep = this.elbowPad[side];
      const foreBind = this.limbs[`Bip01 ${side} Forearm`];
      if (ep && foreBind) {
        _qRel.copy(foreBind.restLocalQuat).invert().multiply(foreBind.bone.quaternion);
        _qTarget.copy(ep.restLocalQuat).multiply(_qDelta.set(0, 0, 0, 1).slerp(_qRel, -0.22));
        ep.bone.quaternion.slerp(_qTarget, exact ? 1 : blend * 0.75);
        ep.bone.updateMatrixWorld(true);
      }

      if (activeHand) {
        this.applyFingers3D(side, activeHand, blend, ikForeDir, unlockLimits);
      } else {
        for (const j of [
          this.foreTwist[side],
          this.wristRoll[side],
          this.wristBridge[side],
          this.thumbThenar[side],
          this.thumbMeta[side],
          this.indexMeta[side],
          this.midMeta[side],
          this.ringMeta[side],
          this.pinkyMeta[side],
          this.indexKnuckle[side],
          this.midKnuckle[side],
          this.ulnarKnuckle[side],
        ]) {
          if (j) j.bone.quaternion.slerp(j.restLocalQuat, exact ? 1 : blend * 0.5);
        }
        const handBind = this.limbs[`Bip01 ${side} Hand`];
        if (handBind) handBind.bone.quaternion.slerp(handBind.restLocalQuat, exact ? 1 : blend * 0.45);
        for (const pb of this.phalanges[side]) {
          pb.bone.quaternion.slerp(pb.restLocalQuat, exact ? 1 : blend * 0.45);
        }
      }
    };

    solveSide('L', 11, 13, 15, frame.left_hand);
    solveSide('R', 12, 14, 16, frame.right_hand);
  }
}
