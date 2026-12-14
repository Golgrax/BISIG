import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, Plus, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { isHandDetected, type PoseFrame, type PoseLandmark } from '../artwork/poseRetargeter';
import { buildDefaultHand, cloneFrame, type StudioJointId } from './studioMath';

export interface StudioCanvas2DProps {
  frame: PoseFrame;
  prevFrame?: PoseFrame | null;
  nextFrame?: PoseFrame | null;
  onionSkin: boolean;
  unlockLimits?: boolean;
  layout?: 'combined' | 'separated';
  selectedJoints?: StudioJointId[];
  onSelectJoint?: (joint: StudioJointId | null, multiToggle?: boolean) => void;
  onLiveFrameChange: (nextFrame: PoseFrame) => void;
  onBeginStroke?: () => void;
  onEndStroke?: () => void;
}

const POSE_LINKS: Array<[number, number]> = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
];
const EDITABLE_POSE_INDICES = [0, 11, 12, 13, 14, 15, 16];
const POSE_TO_JOINT: Record<number, StudioJointId> = {
  0: 'HEAD',
  11: 'L_SHOULDER',
  12: 'R_SHOULDER',
  13: 'L_ELBOW',
  14: 'R_ELBOW',
  15: 'L_WRIST',
  16: 'R_WRIST',
};

const FINGER_CHAINS = [
  { color: '#facc15', pairs: [[0, 1], [1, 2], [2, 3], [3, 4]] },
  { color: '#38bdf8', pairs: [[0, 5], [5, 6], [6, 7], [7, 8]] },
  { color: '#f472b6', pairs: [[5, 9], [9, 10], [10, 11], [11, 12]] },
  { color: '#4ade80', pairs: [[9, 13], [13, 14], [14, 15], [15, 16]] },
  { color: '#e2e8f0', pairs: [[0, 17], [13, 17], [17, 18], [18, 19], [19, 20]] },
];

const FACE_CONTOURS: Array<[number, number]> = [
  [61, 146], [146, 91], [91, 181], [181, 84], [84, 17], [17, 314], [314, 405], [405, 321], [321, 375], [375, 291],
  [61, 185], [185, 40], [40, 39], [39, 37], [37, 0], [0, 267], [267, 269], [269, 270], [270, 409], [409, 291],
  [33, 7], [7, 163], [163, 144], [144, 145], [145, 153], [153, 154], [154, 155], [155, 133],
  [33, 246], [246, 161], [161, 160], [160, 159], [159, 158], [158, 157], [157, 173], [173, 133],
  [263, 249], [249, 390], [390, 373], [373, 374], [374, 380], [380, 381], [381, 382], [382, 362],
  [263, 466], [466, 388], [388, 387], [387, 386], [386, 385], [385, 384], [384, 398], [398, 362],
  [70, 63], [63, 105], [105, 66], [66, 107], [107, 55],
  [300, 293], [293, 334], [334, 296], [296, 336], [336, 285],
  [168, 6], [6, 197], [197, 195], [195, 5],
];

interface ViewBox {
  minX: number;
  minY: number;
  spanX: number;
  spanY: number;
}

type DragTarget =
  | { kind: 'pose'; idx: number; box: ViewBox }
  | { kind: 'left_hand'; idx: number; box: ViewBox }
  | { kind: 'right_hand'; idx: number; box: ViewBox };

function computeHandCropBox(hand: PoseLandmark[] | undefined, canvasAspect: number, zoomFactor = 1): ViewBox {
  const mpAspect = 4 / 3;
  const relAspect = Math.max(0.4, canvasAspect / mpAspect);
  if (!hand || hand.length < 21) {
    return { minX: 0.25, minY: 0.25, spanX: 0.45 * relAspect, spanY: 0.45 };
  }
  let loX = Infinity;
  let hiX = -Infinity;
  let loY = Infinity;
  let hiY = -Infinity;
  for (const lm of hand) {
    if (lm.x < loX) loX = lm.x;
    if (lm.x > hiX) hiX = lm.x;
    if (lm.y < loY) loY = lm.y;
    if (lm.y > hiY) hiY = lm.y;
  }
  const cx = (loX + hiX) * 0.5;
  const cy = (loY + hiY) * 0.5;
  const rawSpanY = Math.max(0.11, (hiY - loY) * 1.6) / zoomFactor;
  const rawSpanX = Math.max(0.11 / mpAspect, (hiX - loX) * 1.6) / zoomFactor;
  const spanY = Math.max(rawSpanY, rawSpanX / relAspect);
  const spanX = spanY * relAspect;
  return {
    minX: cx - spanX * 0.5,
    minY: cy - spanY * 0.5,
    spanX,
    spanY,
  };
}

function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  const stepX = Math.max(32, Math.round(w / 8));
  const stepY = Math.max(32, Math.round(h / 6));
  for (let x = stepX; x < w; x += stepX) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = stepY; y < h; y += stepY) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

function drawFace2D(
  ctx: CanvasRenderingContext2D,
  face: PoseLandmark[] | undefined,
  mapX: (nx: number) => number,
  mapY: (ny: number) => number,
) {
  if (!face || face.length < 468) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.35)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  for (const [a, b] of FACE_CONTOURS) {
    const pA = face[a];
    const pB = face[b];
    if (!pA || !pB) continue;
    ctx.moveTo(mapX(pA.x), mapY(pA.y));
    ctx.lineTo(mapX(pB.x), mapY(pB.y));
  }
  ctx.stroke();
  ctx.restore();
}

function drawHand2D(
  ctx: CanvasRenderingContext2D,
  hand: PoseLandmark[] | undefined,
  isLeft: boolean,
  mapX: (nx: number) => number,
  mapY: (ny: number) => number,
  opts: { interactive: boolean; zoomed: boolean; showIds: boolean; tint?: string; alpha?: number },
) {
  if (!hand || hand.length < 21) return;
  ctx.save();
  if (opts.alpha !== undefined) ctx.globalAlpha = opts.alpha;
  FINGER_CHAINS.forEach((chain) => {
    ctx.strokeStyle = opts.tint || chain.color;
    ctx.lineWidth = opts.zoomed ? 2.6 : opts.interactive ? 2.1 : 1.4;
    ctx.beginPath();
    chain.pairs.forEach(([a, b]) => {
      const pA = hand[a];
      const pB = hand[b];
      if (!pA || !pB) return;
      ctx.moveTo(mapX(pA.x), mapY(pA.y));
      ctx.lineTo(mapX(pB.x), mapY(pB.y));
    });
    ctx.stroke();
  });

  if (opts.interactive) {
    hand.forEach((lm, idx) => {
      const r = opts.zoomed ? (idx === 0 ? 6 : 4.2) : idx === 0 ? 4.5 : 2.8;
      ctx.fillStyle = idx === 0 ? (isLeft ? '#f472b6' : '#38bdf8') : '#ffffff';
      ctx.strokeStyle = '#0c1510';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(mapX(lm.x), mapY(lm.y), r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (opts.showIds && (opts.zoomed || idx % 4 === 0 || idx === 1)) {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText(String(idx), mapX(lm.x) + r + 2, mapY(lm.y) + 3);
      }
    });
  }
  ctx.restore();
}

const StudioCanvas2D: React.FC<StudioCanvas2DProps> = ({
  frame,
  prevFrame = null,
  nextFrame = null,
  onionSkin,
  unlockLimits = false,
  layout = 'combined',
  selectedJoints = [],
  onSelectJoint,
  onLiveFrameChange,
  onBeginStroke,
  onEndStroke,
}) => {
  const combinedRef = useRef<HTMLCanvasElement>(null);
  const bodyRef = useRef<HTMLCanvasElement>(null);
  const rightHandRef = useRef<HTMLCanvasElement>(null);
  const leftHandRef = useRef<HTMLCanvasElement>(null);

  const [zoom, setZoom] = useState<number>(1);
  const [showIds, setShowIds] = useState<boolean>(false);

  const dragRef = useRef<DragTarget | null>(null);
  const downPtRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const movedRef = useRef<boolean>(false);
  const frameRef = useRef(frame);
  frameRef.current = frame;

  const getBodyBox = useCallback((): ViewBox => {
    const span = 1 / zoom;
    const pad = (1 - span) * 0.5;
    return { minX: pad, minY: pad, spanX: span, spanY: span };
  }, [zoom]);

  const toCanvasCoords = (box: ViewBox, canvasW: number, canvasH: number) => ({
    mapX: (nx: number) => ((nx - box.minX) / box.spanX) * canvasW,
    mapY: (ny: number) => ((ny - box.minY) / box.spanY) * canvasH,
  });

  const drawPoseLayer = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      f: PoseFrame,
      box: ViewBox,
      w: number,
      h: number,
      alpha: number,
      tint: string | undefined,
      interactive: boolean,
      includeHands: boolean,
    ) => {
      const { mapX, mapY } = toCanvasCoords(box, w, h);
      ctx.save();
      ctx.globalAlpha = alpha;
      drawFace2D(ctx, f.face, mapX, mapY);

      if (f.pose && f.pose.length >= 17) {
        ctx.strokeStyle = tint || '#5fd39a';
        ctx.lineWidth = interactive ? 3 : 1.8;
        ctx.beginPath();
        POSE_LINKS.forEach(([a, b]) => {
          const pA = f.pose![a];
          const pB = f.pose![b];
          if (!pA || !pB || (pA.visibility ?? 1) < 0.5 || (pB.visibility ?? 1) < 0.5) return;
          ctx.moveTo(mapX(pA.x), mapY(pA.y));
          ctx.lineTo(mapX(pB.x), mapY(pB.y));
        });
        ctx.stroke();

        if (interactive) {
          const selSet = new Set(selectedJoints);
          EDITABLE_POSE_INDICES.forEach((idx) => {
            const lm = f.pose![idx];
            if (!lm) return;
            const hiddenPt = (lm.visibility ?? 1) < 0.5;
            const jId = POSE_TO_JOINT[idx];
            const isSel = Boolean(jId && selSet.has(jId));
            ctx.save();
            ctx.globalAlpha = hiddenPt ? 0.25 : ctx.globalAlpha;
            ctx.fillStyle = isSel ? '#ffffff' : idx === 0 ? '#fbbf24' : '#7ee787';
            ctx.strokeStyle = isSel ? '#2ea043' : '#0c1510';
            ctx.lineWidth = isSel ? 2.4 : 1.5;
            ctx.beginPath();
            ctx.arc(mapX(lm.x), mapY(lm.y), isSel ? 7 : 5.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          });
        }
      }

      if (includeHands) {
        drawHand2D(ctx, f.left_hand, true, mapX, mapY, { interactive, zoomed: false, showIds, tint });
        drawHand2D(ctx, f.right_hand, false, mapX, mapY, { interactive, zoomed: false, showIds, tint });
      }
      ctx.restore();
    },
    [selectedJoints, showIds],
  );

  // Render Combined Canvas
  useEffect(() => {
    if (layout !== 'combined') return;
    const canvas = combinedRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const box = getBodyBox();
    ctx.clearRect(0, 0, w, h);
    drawGrid(ctx, w, h);

    if (onionSkin) {
      if (prevFrame) drawPoseLayer(ctx, prevFrame, box, w, h, 0.28, '#f87171', false, true);
      if (nextFrame) drawPoseLayer(ctx, nextFrame, box, w, h, 0.28, '#60a5fa', false, true);
    }
    drawPoseLayer(ctx, frame, box, w, h, 1, undefined, true, true);
  }, [layout, frame, prevFrame, nextFrame, onionSkin, getBodyBox, drawPoseLayer]);

  // Render Separated Skeleton Panels (Body Pose + Zoomed Right Hand + Zoomed Left Hand)
  useEffect(() => {
    if (layout !== 'separated') return;

    const bodyCanvas = bodyRef.current;
    if (bodyCanvas) {
      const ctx = bodyCanvas.getContext('2d');
      if (ctx) {
        const w = bodyCanvas.width;
        const h = bodyCanvas.height;
        const box = getBodyBox();
        ctx.clearRect(0, 0, w, h);
        drawGrid(ctx, w, h);
        if (onionSkin) {
          if (prevFrame) drawPoseLayer(ctx, prevFrame, box, w, h, 0.26, '#f87171', false, false);
          if (nextFrame) drawPoseLayer(ctx, nextFrame, box, w, h, 0.26, '#60a5fa', false, false);
        }
        drawPoseLayer(ctx, frame, box, w, h, 1, undefined, true, false);
      }
    }

    const renderZoomedHandPanel = (canvas: HTMLCanvasElement | null, side: 'right' | 'left') => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      drawGrid(ctx, w, h);

      const hand = side === 'left' ? frame.left_hand : frame.right_hand;
      if (!isHandDetected(hand) || !hand) {
        ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`No ${side} hand detected on this frame`, w / 2, h / 2 - 6);
        return;
      }

      const activeDrag = dragRef.current;
      const box =
        activeDrag && activeDrag.kind === `${side}_hand`
          ? activeDrag.box
          : computeHandCropBox(hand, w / h, 1);
      const { mapX, mapY } = toCanvasCoords(box, w, h);

      if (onionSkin) {
        const prevH = side === 'left' ? prevFrame?.left_hand : prevFrame?.right_hand;
        const nextH = side === 'left' ? nextFrame?.left_hand : nextFrame?.right_hand;
        if (isHandDetected(prevH)) {
          drawHand2D(ctx, prevH, side === 'left', mapX, mapY, { interactive: false, zoomed: true, showIds: false, tint: '#f87171', alpha: 0.26 });
        }
        if (isHandDetected(nextH)) {
          drawHand2D(ctx, nextH, side === 'left', mapX, mapY, { interactive: false, zoomed: true, showIds: false, tint: '#60a5fa', alpha: 0.26 });
        }
      }

      drawHand2D(ctx, hand, side === 'left', mapX, mapY, {
        interactive: true,
        zoomed: true,
        showIds,
      });
    };

    renderZoomedHandPanel(rightHandRef.current, 'right');
    renderZoomedHandPanel(leftHandRef.current, 'left');
  }, [layout, frame, prevFrame, nextFrame, onionSkin, zoom, showIds, getBodyBox, drawPoseLayer]);

  const eventToNorm = (e: React.PointerEvent<HTMLCanvasElement>, box: ViewBox) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const canvasAspect = canvas.width / Math.max(1, canvas.height);
    const rectAspect = rect.width / Math.max(1, rect.height);
    let drawW = rect.width;
    let drawH = rect.height;
    let offX = 0;
    let offY = 0;
    if (rectAspect > canvasAspect) {
      drawW = rect.height * canvasAspect;
      offX = (rect.width - drawW) * 0.5;
    } else {
      drawH = rect.width / canvasAspect;
      offY = (rect.height - drawH) * 0.5;
    }
    const u = unlockLimits
      ? Math.max(-0.5, Math.min(1.5, (e.clientX - rect.left - offX) / Math.max(1, drawW)))
      : Math.max(0.01, Math.min(0.99, (e.clientX - rect.left - offX) / Math.max(1, drawW)));
    const v = unlockLimits
      ? Math.max(-0.5, Math.min(1.5, (e.clientY - rect.top - offY) / Math.max(1, drawH)))
      : Math.max(0.01, Math.min(0.99, (e.clientY - rect.top - offY) / Math.max(1, drawH)));
    const rawX = box.minX + u * box.spanX;
    const rawY = box.minY + v * box.spanY;
    return unlockLimits
      ? { x: rawX, y: rawY }
      : { x: Math.max(0.02, Math.min(0.98, rawX)), y: Math.max(0.02, Math.min(0.98, rawY)) };
  };

  const hitTestCanvas = (
    e: React.PointerEvent<HTMLCanvasElement>,
    mode: 'combined' | 'body' | 'right_hand' | 'left_hand',
    cur: PoseFrame,
  ): DragTarget | null => {
    const canvas = e.currentTarget;
    if (mode === 'right_hand' || mode === 'left_hand') {
      const hand = mode === 'left_hand' ? cur.left_hand : cur.right_hand;
      if (!isHandDetected(hand) || !hand) return null;
      const box = computeHandCropBox(hand, canvas.width / Math.max(1, canvas.height), 1);
      const pt = eventToNorm(e, box);
      let best: { idx: number; dist: number } | null = null;
      const thresh = Math.max(box.spanX, box.spanY) * 0.075;
      hand.forEach((lm, idx) => {
        const d = Math.hypot(lm.x - pt.x, lm.y - pt.y);
        if (d < thresh && (!best || d < best.dist)) best = { idx, dist: d };
      });
      return best ? { kind: mode, idx: (best as { idx: number }).idx, box } : null;
    }

    const box = getBodyBox();
    const pt = eventToNorm(e, box);
    let best: { target: DragTarget; dist: number } | null = null;
    const consider = (target: DragTarget, lm: PoseLandmark | undefined, radius: number) => {
      if (!lm) return;
      const d = Math.hypot(lm.x - pt.x, lm.y - pt.y);
      if (d < radius && (!best || d < best.dist)) best = { target, dist: d };
    };
    if (mode === 'combined') {
      const hRad = 0.025 / zoom;
      cur.left_hand?.forEach((lm, idx) => consider({ kind: 'left_hand', idx, box }, lm, hRad));
      cur.right_hand?.forEach((lm, idx) => consider({ kind: 'right_hand', idx, box }, lm, hRad));
    }
    const pRad = 0.036 / zoom;
    EDITABLE_POSE_INDICES.forEach((idx) => consider({ kind: 'pose', idx, box }, cur.pose?.[idx], pRad));
    return best ? (best as { target: DragTarget }).target : null;
  };

  const jointForTarget = (t: DragTarget): StudioJointId | undefined =>
    t.kind === 'pose' ? POSE_TO_JOINT[t.idx] : t.kind === 'right_hand' ? 'R_WRIST' : 'L_WRIST';

  const startCanvasPointerDown = (
    e: React.PointerEvent<HTMLCanvasElement>,
    mode: 'combined' | 'body' | 'right_hand' | 'left_hand',
  ) => {
    downPtRef.current = { x: e.clientX, y: e.clientY };
    movedRef.current = false;
    const hit = hitTestCanvas(e, mode, frameRef.current);
    if (hit) {
      dragRef.current = hit;
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey && onSelectJoint) {
        const jId = jointForTarget(hit);
        if (jId && !selectedJoints.includes(jId)) {
          onSelectJoint(jId, false);
        }
      }
      e.currentTarget.style.cursor = 'grabbing';
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events without an active pointer ID
      }
      onBeginStroke?.();
    }
  };

  const handleCanvasPointerMove = (
    e: React.PointerEvent<HTMLCanvasElement>,
    mode: 'combined' | 'body' | 'right_hand' | 'left_hand',
  ) => {
    const target = dragRef.current;
    if (!target) {
      const hit = hitTestCanvas(e, mode, frameRef.current);
      e.currentTarget.style.cursor = hit ? 'grab' : 'crosshair';
      return;
    }
    if (Math.hypot(e.clientX - downPtRef.current.x, e.clientY - downPtRef.current.y) > 4) {
      movedRef.current = true;
    }
    const pt = eventToNorm(e, target.box);
    const next = cloneFrame(frameRef.current);

    if (target.kind === 'pose' && next.pose?.[target.idx]) {
      const old = next.pose[target.idx];
      const dx = pt.x - old.x;
      const dy = pt.y - old.y;
      old.x = pt.x;
      old.y = pt.y;
      if (target.idx === 15 && next.left_hand) {
        next.left_hand.forEach((p) => { p.x += dx; p.y += dy; });
      } else if (target.idx === 16 && next.right_hand) {
        next.right_hand.forEach((p) => { p.x += dx; p.y += dy; });
      }
    } else if (target.kind === 'left_hand' && next.left_hand?.[target.idx]) {
      const old = next.left_hand[target.idx];
      const dx = pt.x - old.x;
      const dy = pt.y - old.y;
      if (target.idx === 0) {
        next.left_hand.forEach((p) => { p.x += dx; p.y += dy; });
        if (next.pose?.[15]) { next.pose[15].x += dx; next.pose[15].y += dy; }
      } else {
        old.x = pt.x;
        old.y = pt.y;
      }
    } else if (target.kind === 'right_hand' && next.right_hand?.[target.idx]) {
      const old = next.right_hand[target.idx];
      const dx = pt.x - old.x;
      const dy = pt.y - old.y;
      if (target.idx === 0) {
        next.right_hand.forEach((p) => { p.x += dx; p.y += dy; });
        if (next.pose?.[16]) { next.pose[16].x += dx; next.pose[16].y += dy; }
      } else {
        old.x = pt.x;
        old.y = pt.y;
      }
    }

    onLiveFrameChange(next);
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const target = dragRef.current;
    if (!target) return;
    dragRef.current = null;
    if (!movedRef.current && onSelectJoint) {
      const jId = jointForTarget(target);
      if (jId) onSelectJoint(jId, e.shiftKey || e.ctrlKey || e.metaKey);
    }
    onEndStroke?.();
  };

  const initMissingHand = (side: 'right' | 'left') => {
    const next = cloneFrame(frameRef.current);
    const wrIdx = side === 'left' ? 15 : 16;
    const wr = next.pose?.[wrIdx] || { x: side === 'left' ? 0.65 : 0.35, y: 0.65, z: 0 };
    const hand = buildDefaultHand(wr, side, 'relaxed');
    if (side === 'left') next.left_hand = hand;
    else next.right_hand = hand;
    onLiveFrameChange(next);
  };

  if (layout === 'separated') {
    return (
      <div className="studio-viewport-2d studio-2d-separated">
        <div className="studio-2d-pane studio-2d-body">
          <div className="studio-viewport-hud-tl">
            <span>Body &amp; Face</span>
          </div>
          <canvas
            ref={bodyRef}
            width={480}
            height={440}
            onPointerDown={(e) => startCanvasPointerDown(e, 'body')}
            onPointerMove={(e) => handleCanvasPointerMove(e, 'body')}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            style={{ width: '100%', height: '100%', objectFit: 'contain', cursor: 'crosshair', display: 'block' }}
          />
          <div className="studio-viewport-hud-br">
            <button type="button" className="studio-hud-btn" title="Show joint IDs" onClick={() => setShowIds((s) => !s)}>
              <Eye size={12} aria-hidden="true" />
            </button>
            <button type="button" className="studio-hud-btn" title="Zoom in" onClick={() => setZoom((z) => Math.min(2.4, z + 0.25))}>
              <ZoomIn size={12} aria-hidden="true" />
            </button>
            <button type="button" className="studio-hud-btn" title="Zoom out" onClick={() => setZoom((z) => Math.max(0.8, z - 0.25))}>
              <ZoomOut size={12} aria-hidden="true" />
            </button>
            <button type="button" className="studio-hud-btn" title="Reset zoom" onClick={() => setZoom(1)}>
              <RotateCcw size={12} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="studio-2d-hands-col">
          <div className="studio-2d-pane">
            <div className="studio-viewport-hud-tl">
              <span>Right Hand</span>
            </div>
            <canvas
              ref={rightHandRef}
              width={320}
              height={220}
              onPointerDown={(e) => startCanvasPointerDown(e, 'right_hand')}
              onPointerMove={(e) => handleCanvasPointerMove(e, 'right_hand')}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              style={{ width: '100%', height: '100%', objectFit: 'contain', cursor: 'crosshair', display: 'block' }}
            />
            {!isHandDetected(frame.right_hand) && (
              <div className="studio-viewport-hud-br">
                <button type="button" className="studio-hud-btn" style={{ width: 'auto', padding: '0 8px' }} onClick={() => initMissingHand('right')}>
                  <Plus size={12} aria-hidden="true" /> Init R Hand
                </button>
              </div>
            )}
          </div>

          <div className="studio-2d-pane">
            <div className="studio-viewport-hud-tl">
              <span>Left Hand</span>
            </div>
            <canvas
              ref={leftHandRef}
              width={320}
              height={220}
              onPointerDown={(e) => startCanvasPointerDown(e, 'left_hand')}
              onPointerMove={(e) => handleCanvasPointerMove(e, 'left_hand')}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              style={{ width: '100%', height: '100%', objectFit: 'contain', cursor: 'crosshair', display: 'block' }}
            />
            {!isHandDetected(frame.left_hand) && (
              <div className="studio-viewport-hud-br">
                <button type="button" className="studio-hud-btn" style={{ width: 'auto', padding: '0 8px' }} onClick={() => initMissingHand('left')}>
                  <Plus size={12} aria-hidden="true" /> Init L Hand
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="studio-viewport-2d">
      <canvas
        ref={combinedRef}
        width={640}
        height={480}
        onPointerDown={(e) => startCanvasPointerDown(e, 'combined')}
        onPointerMove={(e) => handleCanvasPointerMove(e, 'combined')}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        style={{ width: '100%', height: '100%', objectFit: 'contain', cursor: 'crosshair', display: 'block' }}
      />
      <div className="studio-viewport-hud-br" aria-label="2D zoom controls">
        <button type="button" className="studio-hud-btn" title="Show landmark numbers" onClick={() => setShowIds((s) => !s)}>
          <Eye size={12} aria-hidden="true" />
        </button>
        <button type="button" className="studio-hud-btn" title="Zoom in 2D" onClick={() => setZoom((z) => Math.min(2.6, z + 0.3))}>
          <ZoomIn size={12} aria-hidden="true" />
        </button>
        <button type="button" className="studio-hud-btn" title="Zoom out 2D" onClick={() => setZoom((z) => Math.max(0.8, z - 0.3))}>
          <ZoomOut size={12} aria-hidden="true" />
        </button>
        <button type="button" className="studio-hud-btn" title="Reset 2D zoom" onClick={() => setZoom(1)}>
          <RotateCcw size={12} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

export default StudioCanvas2D;
