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

// Anatomical closed-fist flexion angles (radians around each finger's +Z flexion hinge toward +Y palm)
const FIST_FLEX_ANGLES: Record<number, [number, number, number]> = {
  1: [1.34, 1.72, 1.18], // Index
  2: [1.4, 1.78, 1.24],  // Middle
  3: [1.42, 1.78, 1.24], // Ring
  4: [1.38, 1.7, 1.15],  // Pinky
};

// Slight ulnar/radial convergence in a real fist so fingertips tuck tightly side-by-side without clipping
const FIST_CONVERGE_YAW: Record<number, number> = {
  1: -0.07,
  2: -0.01,
  3: 0.05,
  4: 0.12,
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
  if (Math.hypot(midMcp.x - wrist.x, midMcp.y - wrist.y) <= 0.012) return false;
  return Math.abs(thumbTip.x - pinkyTip.x) > 0.002 || Math.abs(thumbTip.y - pinkyTip.y) > 0.002;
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
    let lastValidIdx = -1;
    for (let i = 0; i < n; i++) {
      if (isHandDetected(bridged[i][key])) {
        if (lastValidIdx !== -1 && i - lastValidIdx > 1 && i - lastValidIdx <= 10) {
          const gap = i - lastValidIdx;
          const startHand = bridged[lastValidIdx][key]!;
          const endHand = bridged[i][key]!;
          for (let k = lastValidIdx + 1; k < i; k++) {
            bridged[k][key] = lerpLandmarks(startHand, endHand, (k - lastValidIdx) / gap);
          }
        }
        lastValidIdx = i;
      }
    }
  });

  const w3 = [0.22, 0.56, 0.22];
  const w5 = [0.12, 0.22, 0.32, 0.22, 0.12];

  const smoothArray = (
    frames: PoseFrame[],
    getter: (f: PoseFrame) => PoseLandmark[] | undefined,
    validator?: (arr: PoseLandmark[] | undefined) => boolean,
    smoothZ5 = false,
  ) =>
    frames.map((fr, idx) => {
      const centerArr = getter(fr);
      if (!centerArr || (validator && !validator(centerArr))) return centerArr;
      return centerArr.map((lm, lmIdx) => {
        let sx = 0;
        let sy = 0;
        let wx = 0;
        for (let k = -1; k <= 1; k++) {
          const j = clamp(idx + k, 0, n - 1);
          const nbr = getter(frames[j]);
          if (nbr && (!validator || validator(nbr)) && nbr[lmIdx]) {
            const w = w3[k + 1];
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

  const smoothedPoses = smoothArray(bridged, (f) => f.pose, undefined, true);
  const smoothedLeft = smoothArray(bridged, (f) => f.left_hand, isHandDetected, false);
  const smoothedRight = smoothArray(bridged, (f) => f.right_hand, isHandDetected, false);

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
 * Augments the 80-joint Bip01 skeleton in-place with 18 extra anatomical joints (98 total):
 * - Bip01 L/R Deltoid & UpArmTwist: multi-zone shoulder cap & humerus roll smoothing
 * - Bip01 L/R ForeTwist & WristRoll: dual-stage forearm/cuff pronation-supination
 * - Bip01 L/R ThumbMeta, IndexMeta, MidMeta, RingMeta, PinkyMeta: full 5-ray metacarpal palm arch
 */
function injectExtraSignBones(model: THREE.Object3D) {
  let bodyMesh: THREE.SkinnedMesh | null = null;
  model.traverse((obj) => {
    const sm = obj as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh && (sm.name === 'Mesh_static' || sm.skeleton.bones.length >= 70)) {
      if (sm.geometry.attributes.skinIndex && sm.skeleton.bones.some((b) => /Forearm/.test(b.name))) {
        bodyMesh = sm;
      }
    }
  });
  if (!bodyMesh) return;

  const mesh = bodyMesh as THREE.SkinnedMesh;
  const skel = mesh.skeleton;
  if (skel.bones.some((b) => b.name.includes('WristRoll'))) return;

  const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
  const ji = mesh.geometry.attributes.skinIndex as THREE.BufferAttribute;
  const wt = mesh.geometry.attributes.skinWeight as THREE.BufferAttribute;
  if (!pos || !ji || !wt) return;

  model.updateMatrixWorld(true);
  // Compute quantized mesh-to-world bind transform shared across all skeleton bones
  const qMeshBind = skel.bones[0].matrixWorld.clone().multiply(skel.boneInverses[0]);

  const findBone = (name: string) =>
    model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name)) ?? model.getObjectByName(name);

  const findBoneIdx = (name: string) => {
    const target = THREE.PropertyBinding.sanitizeNodeName(name);
    return skel.bones.findIndex((b) => b.name === target || b.name === name);
  };

  const addTwistChild = (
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
    const idx = skel.bones.length;
    skel.bones.push(bone);
    skel.boneInverses.push(inv);
    return idx;
  };

  const transferVertexWeight = (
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

  const vWorld = new THREE.Vector3();

  (['L', 'R'] as const).forEach((side) => {
    const uaName = `Bip01 ${side} UpperArm`;
    const faName = `Bip01 ${side} Forearm`;
    const haName = `Bip01 ${side} Hand`;
    const f0Name = `Bip01 ${side} Finger0`;
    const f1Name = `Bip01 ${side} Finger1`;
    const f2Name = `Bip01 ${side} Finger2`;
    const f3Name = `Bip01 ${side} Finger3`;
    const f4Name = `Bip01 ${side} Finger4`;

    const uaIdx = findBoneIdx(uaName);
    const faIdx = findBoneIdx(faName);
    const haIdx = findBoneIdx(haName);

    const shPos = findBone(uaName)?.getWorldPosition(new THREE.Vector3());
    const elPos = findBone(faName)?.getWorldPosition(new THREE.Vector3());
    const wrPos = findBone(haName)?.getWorldPosition(new THREE.Vector3());
    const f0Pos = findBone(f0Name)?.getWorldPosition(new THREE.Vector3());
    const f1Pos = findBone(f1Name)?.getWorldPosition(new THREE.Vector3());
    const f2Pos = findBone(f2Name)?.getWorldPosition(new THREE.Vector3());
    const f4Pos = findBone(f4Name)?.getWorldPosition(new THREE.Vector3());

    // 4 arm/wrist twist smoothing bones + all 5 anatomical metacarpal palm rays
    const dtIdx = addTwistChild(uaName, faName, 0.22, `Bip01 ${side} Deltoid`, false);
    const utIdx = addTwistChild(uaName, faName, 0.62, `Bip01 ${side} UpArmTwist`, false);
    const ftIdx = addTwistChild(faName, haName, 0.46, `Bip01 ${side} ForeTwist`, false);
    const wrIdx = addTwistChild(faName, haName, 0.82, `Bip01 ${side} WristRoll`, false);

    const tmIdx = addTwistChild(haName, f0Name, 0.34, `Bip01 ${side} ThumbMeta`, true);
    const imIdx = addTwistChild(haName, f1Name, 0.38, `Bip01 ${side} IndexMeta`, true);
    const mmIdx = addTwistChild(haName, f2Name, 0.38, `Bip01 ${side} MidMeta`, true);
    const rmIdx = addTwistChild(haName, f3Name, 0.4, `Bip01 ${side} RingMeta`, true);
    const pmIdx = addTwistChild(haName, f4Name, 0.42, `Bip01 ${side} PinkyMeta`, true);

    if (!shPos || !elPos || !wrPos || !f0Pos || !f1Pos || !f2Pos || !f4Pos) return;

    const uaAxis = elPos.clone().sub(shPos);
    const uaLenSq = Math.max(1e-5, uaAxis.lengthSq());
    const faAxis = wrPos.clone().sub(elPos);
    const faLenSq = Math.max(1e-5, faAxis.lengthSq());
    const palmAxis = f2Pos.clone().sub(wrPos);
    const palmLenSq = Math.max(1e-5, palmAxis.lengthSq());
    const palmAcross = f1Pos.clone().sub(f4Pos);
    const palmWSq = Math.max(1e-5, palmAcross.lengthSq());

    for (let i = 0; i < pos.count; i++) {
      vWorld.fromBufferAttribute(pos, i).applyMatrix4(qMeshBind);

      const tUa = vWorld.clone().sub(shPos).dot(uaAxis) / uaLenSq;
      if (tUa > 0.02 && tUa < 0.45) {
        transferVertexWeight(i, uaIdx, dtIdx, smoothstep(0.02, 0.25, tUa) * (1 - smoothstep(0.25, 0.45, tUa)) * 0.65);
      } else if (tUa >= 0.45 && tUa < 1.15) {
        transferVertexWeight(i, uaIdx, utIdx, smoothstep(0.42, 0.92, tUa) * 0.85);
      }

      const tFa = vWorld.clone().sub(elPos).dot(faAxis) / faLenSq;
      if (tFa > 0.16 && tFa < 0.66) {
        transferVertexWeight(i, faIdx, ftIdx, smoothstep(0.16, 0.55, tFa) * 0.72);
      } else if (tFa >= 0.66 && tFa < 1.08) {
        transferVertexWeight(i, faIdx, wrIdx, smoothstep(0.62, 0.96, tFa) * 0.88);
      }

      const tLong = vWorld.clone().sub(wrPos).dot(palmAxis) / palmLenSq;
      const tAcross = vWorld.clone().sub(f1Pos).dot(palmAcross) / palmWSq;
      if (vWorld.distanceTo(f0Pos) < 0.048 && tLong > -0.1 && tLong < 0.75) {
        transferVertexWeight(i, haIdx, tmIdx, 0.75);
      } else if (tLong > 0.18 && tLong < 1.08) {
        const longBand = smoothstep(0.18, 0.75, tLong);
        if (tAcross > -0.22) {
          transferVertexWeight(i, haIdx, imIdx, longBand * 0.72);
        } else if (tAcross > -0.52) {
          transferVertexWeight(i, haIdx, mmIdx, longBand * 0.65);
        } else if (tAcross > -0.82) {
          transferVertexWeight(i, haIdx, rmIdx, longBand * 0.75);
        } else {
          transferVertexWeight(i, haIdx, pmIdx, longBand * 0.84);
        }
      }
    }
  });

  // Ensure GPU bone texture & uniform arrays match the augmented 98-bone skeleton
  if (skel.boneTexture) {
    skel.boneTexture.dispose();
    skel.boneTexture = null;
  }
  skel.boneMatrices = new Float32Array(skel.bones.length * 16);
  ji.needsUpdate = true;
  wt.needsUpdate = true;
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
  private deltoid: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private upArmTwist: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private foreTwist: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private wristRoll: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private thumbMeta: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private indexMeta: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private midMeta: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private ringMeta: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
  private pinkyMeta: Record<Side, JointBind | undefined> = { L: undefined, R: undefined };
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

      this.deltoid[side] = captureJoint(`Bip01 ${side} Deltoid`);
      this.upArmTwist[side] = captureJoint(`Bip01 ${side} UpArmTwist`);
      this.foreTwist[side] = captureJoint(`Bip01 ${side} ForeTwist`);
      this.wristRoll[side] = captureJoint(`Bip01 ${side} WristRoll`);
      this.thumbMeta[side] = captureJoint(`Bip01 ${side} ThumbMeta`);
      this.indexMeta[side] = captureJoint(`Bip01 ${side} IndexMeta`);
      this.midMeta[side] = captureJoint(`Bip01 ${side} MidMeta`);
      this.ringMeta[side] = captureJoint(`Bip01 ${side} RingMeta`);
      this.pinkyMeta[side] = captureJoint(`Bip01 ${side} PinkyMeta`);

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
      this.deltoid[side],
      this.upArmTwist[side],
      this.foreTwist[side],
      this.wristRoll[side],
      this.thumbMeta[side],
      this.indexMeta[side],
      this.midMeta[side],
      this.ringMeta[side],
      this.pinkyMeta[side],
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

    // Dual-stage forearm + wrist roll progression for seamless cuff twist
    const rHandBind = this.limbs['Bip01 R Hand'];
    if (rHandBind) {
      _qRel.copy(rHandBind.restLocalQuat).invert().multiply(rHandBind.bone.quaternion);
      _qTwist.set(_qRel.x, 0, 0, _qRel.w);
      if (_qTwist.lengthSq() > 1e-6) {
        _qTwist.normalize();
        if (_qTwist.w < 0) _qTwist.set(-_qTwist.x, 0, 0, -_qTwist.w);
        const ftR = this.foreTwist.R;
        if (ftR) {
          ftR.bone.quaternion.copy(ftR.restLocalQuat).multiply(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.45));
          ftR.bone.updateMatrixWorld(true);
        }
        const wrR = this.wristRoll.R;
        if (wrR) {
          wrR.bone.quaternion.copy(wrR.restLocalQuat).multiply(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.78));
          wrR.bone.updateMatrixWorld(true);
        }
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
   * Aligns Hand to exact palm basis (_basisY = acrossVec!), applies ForeTwist pronation relief +
   * PalmArch cupping, and solves all 15 phalanges via hybrid 3D vector + anatomical fist flexion.
   */
  private applyFingers3D(side: Side, hand: PoseLandmark[], blend: number) {
    const signX = side === 'L' ? 1 : -1;
    const pts: THREE.Vector3[] = new Array(21);
    const w0 = hand[0];
    for (let i = 0; i < 21; i++) {
      const p = hand[i];
      pts[i] = new THREE.Vector3(
        p.x - w0.x,
        -(p.y - w0.y),
        -((p.z ?? 0) - (w0.z ?? 0)),
      );
    }

    const palmDir = pts[9].clone().sub(pts[0]);
    const acrossVec = pts[5].clone().sub(pts[17]);
    if (palmDir.lengthSq() < 1e-6 || acrossVec.lengthSq() < 1e-6) return;

    const palmLen = Math.max(0.04, palmDir.length());
    palmDir.normalize();
    acrossVec.normalize();

    // _basisX = wrist->middle, _basisY = index->pinky (matches captureLimb!), _basisZ = chiral normal
    makeOrthonormalFrame(palmDir, acrossVec, _basisX, _basisY, _basisZ);
    _mHand.makeBasis(_basisX, _basisY, _basisZ);

    // Orient Hand along exact palm direction AND exact index-pinky across axis (_basisY, NOT _basisZ)
    this.orientLimb(`Bip01 ${side} Hand`, _basisX, _basisY, blend);

    // Dual-stage Swing-Twist along ForeTwist (45%) & WristRoll (78%) for seamless forearm-hand rotation
    const handBind = this.limbs[`Bip01 ${side} Hand`];
    if (handBind) {
      _qRel.copy(handBind.restLocalQuat).invert().multiply(handBind.bone.quaternion);
      _qTwist.set(_qRel.x, 0, 0, _qRel.w);
      if (_qTwist.lengthSq() > 1e-6) {
        _qTwist.normalize();
        if (_qTwist.w < 0) _qTwist.set(-_qTwist.x, 0, 0, -_qTwist.w);
        const ft = this.foreTwist[side];
        if (ft) {
          _qTarget.copy(ft.restLocalQuat).multiply(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.45));
          ft.bone.quaternion.slerp(_qTarget, blend * 0.88);
          ft.bone.updateMatrixWorld(true);
        }
        const wr = this.wristRoll[side];
        if (wr) {
          _qTarget.copy(wr.restLocalQuat).multiply(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.78));
          wr.bone.quaternion.slerp(_qTarget, blend * 0.9);
          wr.bone.updateMatrixWorld(true);
        }
      }
    }

    // Measure curl ratio [0=straight open .. 1=tight fist] per finger (1..4) from tip-to-MCP compaction
    const fingerCurl = [0, 0, 0, 0, 0];
    for (let f = 1; f <= 4; f++) {
      const base = f * 4 + 1;
      const mcp = pts[base];
      const pip = pts[base + 1];
      const dip = pts[base + 2];
      const tip = pts[base + 3];
      const segSum = Math.max(
        palmLen * 0.65,
        mcp.distanceTo(pip) + pip.distanceTo(dip) + dip.distanceTo(tip),
      );
      const reach = mcp.distanceTo(tip) / segSum;
      fingerCurl[f] = smoothstep(0.68, 0.24, reach);
    }
    const avgFingerCurl = (fingerCurl[1] + fingerCurl[2] + fingerCurl[3] + fingerCurl[4]) * 0.25;

    // 5-ray anatomical Metacarpal palm arching (Index -> Pinky + Thumb)
    const driveMeta = (jb: JointBind | undefined, rx: number, ry: number, rz: number) => {
      if (!jb) return;
      _euler.set(rx, ry, rz);
      _qTarget.copy(jb.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
      jb.bone.quaternion.slerp(_qTarget, blend * 0.8);
      jb.bone.updateMatrixWorld(true);
    };
    driveMeta(this.indexMeta[side], signX * fingerCurl[1] * 0.03, 0, fingerCurl[1] * 0.04);
    driveMeta(this.midMeta[side], 0, 0, fingerCurl[2] * 0.05);
    const ringCup = fingerCurl[3] * 0.14 + avgFingerCurl * 0.05;
    driveMeta(this.ringMeta[side], -signX * ringCup * 0.45, 0, ringCup * 0.55);
    const pinkyCup = Math.max(fingerCurl[3], fingerCurl[4]) * 0.28 + avgFingerCurl * 0.1;
    driveMeta(this.pinkyMeta[side], -signX * pinkyCup * 0.68, 0, pinkyCup);

    // Measure thumb opposition across palm for tight closed fists ('S' / 'A') vs open splayed thumb ('L' / 'W')
    const thumbAcrossDot = pts[4].clone().sub(pts[2]).normalize().dot(acrossVec);
    const thumbTipToPinky = pts[4].distanceTo(pts[17]) / palmLen;
    const isFistThumb =
      avgFingerCurl > 0.55 && (thumbAcrossDot < -0.15 || thumbTipToPinky < 1.15);
    const thumbMetaAmt = isFistThumb ? 0.52 : smoothstep(1.3, 0.55, thumbTipToPinky) * 0.42;
    driveMeta(this.thumbMeta[side], signX * thumbMetaAmt * 0.35, 0, thumbMetaAmt * 0.42);

    const q3D = new THREE.Quaternion();
    const qFist = new THREE.Quaternion();

    for (const pb of this.phalanges[side]) {
      _vSeg.copy(pts[pb.iB]).sub(pts[pb.iA]);
      if (_vSeg.lengthSq() < 1e-8) continue;
      _vSeg.normalize();
      _vHint.copy(pb.zInHandBasis).applyMatrix4(_mHand);

      this.solvePhalanxToFrame(pb, _vSeg, _vHint, q3D);

      if (pb.fingerIdx === 0) {
        if (isFistThumb) {
          // Wrap thumb cleanly over/across index-middle proximal knuckles without clipping inside palm
          const flexZ = pb.jointIdx === 0 ? 0.55 : pb.jointIdx === 1 ? 0.68 : 0.45;
          const tuckY = pb.jointIdx === 0 ? signX * 0.25 : 0;
          _euler.set(0, tuckY, flexZ);
          qFist.copy(pb.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
          const fistMix = smoothstep(0.55, 0.85, avgFingerCurl);
          q3D.slerp(qFist, fistMix * 0.85);
        }
      } else {
        const curlAmt = fingerCurl[pb.fingerIdx];
        if (curlAmt > 0.04) {
          // Pure anatomical +Z flexion curl (closes Finger -> palm) with slight convergence at MCP
          const flex = FIST_FLEX_ANGLES[pb.fingerIdx][pb.jointIdx] * curlAmt;
          const yaw = pb.jointIdx === 0 ? FIST_CONVERGE_YAW[pb.fingerIdx] * curlAmt : 0;
          _euler.set(0, yaw * signX, flex);
          qFist.copy(pb.restLocalQuat).multiply(_qDelta.setFromEuler(_euler));
          q3D.slerp(qFist, curlAmt);
        }
      }

      pb.bone.quaternion.slerp(q3D, blend);
      pb.bone.updateMatrixWorld(true);
    }
  }

  applyFrame(frame: PoseFrame, blend = 0.45) {
    const pose = frame.pose;
    if (!pose || pose.length < 17) {
      this.applyNeutralSuitPose(blend * 0.4);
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

    const toAvatar = (lm: PoseLandmark) =>
      new THREE.Vector3(
        (lm.x - midX) * metricScale,
        -(lm.y - midY) * metricScale,
        -clamp((lm.z ?? 0) - midZ, -1.25, 1.25) * 0.22,
      );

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
        sb.bone.quaternion.slerp(_qTarget, blend * 0.65);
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
      this.headBind.bone.quaternion.slerp(_qTarget, blend * 0.7);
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
        this.handHoldCounter[side] = 10;
      } else if (this.handHoldCounter[side] > 0) {
        this.handHoldCounter[side] -= 1;
      } else {
        this.lastValidHand[side] = null;
      }

      const activeHand = detectedHand ? hand : this.lastValidHand[side];

      const isTracked =
        Boolean(sh && el && wr) &&
        ((wr.visibility ?? 1) > 0.03 || (el.visibility ?? 1) > 0.15 || Boolean(activeHand));

      if (!isTracked || !sh || !el || !wr) {
        this.relaxArm(side, blend * 0.5);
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

      pushOutOfBody(elV, 0.042);
      pushOutOfBody(wrV, 0.055);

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
      this.orientLimb(
        `Bip01 ${side} Clavicle`,
        new THREE.Vector3(signX * 0.14, liftY, 0.04).normalize(),
        new THREE.Vector3(0, 0, 1),
        blend * 0.85,
      );

      // Exact 2-Bone Analytical Limb IK (Law of Cosines) so wrists reach exact chin/chest/two-hand positions
      const L1 = 0.286;
      const L2 = 0.271;
      const wrTarget = wrV.clone();
      pushOutOfBody(wrTarget, 0.058);

      const toWr = wrTarget.clone().sub(shAnchor);
      const rawDist = toWr.length();
      const maxReach = L1 + L2 - 0.008;
      const targetDist = clamp(rawDist, 0.09, maxReach);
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
      pushOutOfBody(solvedEl, 0.042);

      const solvedMid = solvedEl.clone().lerp(wrTarget, 0.55);
      const preMidZ = solvedMid.z;
      pushOutOfBody(solvedMid, 0.046);
      if (solvedMid.z - preMidZ > 0.004) {
        solvedEl.z += (solvedMid.z - preMidZ) * 0.65;
        pushOutOfBody(solvedEl, 0.042);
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
            dtJ.bone.quaternion.slerp(_qTarget, blend * 0.78);
            dtJ.bone.updateMatrixWorld(true);
          }
          const ut = this.upArmTwist[side];
          if (ut) {
            _qTarget.copy(ut.restLocalQuat).multiply(_qDelta.set(0, 0, 0, 1).slerp(_qTwist, 0.38));
            ut.bone.quaternion.slerp(_qTarget, blend * 0.8);
            ut.bone.updateMatrixWorld(true);
          }
        }
      }

      // Neutral forearm roll comes from the elbow plane; blend ~48% toward live palm across-axis for pronation
      const neutralForeHint = new THREE.Vector3(0, 0, 1);
      let targetForeHint = neutralForeHint;
      if (activeHand) {
        const indexMcp = new THREE.Vector3(
          activeHand[5].x - activeHand[0].x,
          -(activeHand[5].y - activeHand[0].y),
          -(activeHand[5].z ?? 0),
        );
        const pinkyMcp = new THREE.Vector3(
          activeHand[17].x - activeHand[0].x,
          -(activeHand[17].y - activeHand[0].y),
          -(activeHand[17].z ?? 0),
        );
        const palmHint = indexMcp.sub(pinkyMcp);
        if (palmHint.lengthSq() > 1e-6) {
          palmHint.normalize();
          targetForeHint = neutralForeHint.clone().lerp(palmHint, 0.48).normalize();
        }
      }
      this.orientLimb(`Bip01 ${side} Forearm`, ikForeDir, targetForeHint, blend);

      if (activeHand) {
        this.applyFingers3D(side, activeHand, blend);
      } else {
        for (const j of [
          this.foreTwist[side],
          this.wristRoll[side],
          this.thumbMeta[side],
          this.indexMeta[side],
          this.midMeta[side],
          this.ringMeta[side],
          this.pinkyMeta[side],
        ]) {
          if (j) j.bone.quaternion.slerp(j.restLocalQuat, blend * 0.5);
        }
        const handBind = this.limbs[`Bip01 ${side} Hand`];
        if (handBind) handBind.bone.quaternion.slerp(handBind.restLocalQuat, blend * 0.45);
        for (const pb of this.phalanges[side]) {
          pb.bone.quaternion.slerp(pb.restLocalQuat, blend * 0.45);
        }
      }
    };

    solveSide('L', 11, 13, 15, frame.left_hand);
    solveSide('R', 12, 14, 16, frame.right_hand);
  }
}
