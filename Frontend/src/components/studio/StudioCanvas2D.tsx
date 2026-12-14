import React, { useEffect, useRef } from 'react';
import type { PoseFrame, PoseLandmark } from '../artwork/poseRetargeter';
import { cloneFrame } from './studioMath';

interface StudioCanvas2DProps {
  frame: PoseFrame;
  prevFrame?: PoseFrame | null;
  nextFrame?: PoseFrame | null;
  onionSkin: boolean;
  onLiveFrameChange: (nextFrame: PoseFrame) => void;
  onBeginStroke?: () => void;
  onEndStroke?: () => void;
}

const POSE_LINKS: Array<[number, number]> = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
];
const EDITABLE_POSE_INDICES = [0, 11, 12, 13, 14, 15, 16];
const FINGER_CHAINS = [
  { color: '#facc15', pairs: [[0, 1], [1, 2], [2, 3], [3, 4]] },
  { color: '#38bdf8', pairs: [[0, 5], [5, 6], [6, 7], [7, 8]] },
  { color: '#f472b6', pairs: [[5, 9], [9, 10], [10, 11], [11, 12]] },
  { color: '#4ade80', pairs: [[9, 13], [13, 14], [14, 15], [15, 16]] },
  { color: '#e2e8f0', pairs: [[0, 17], [13, 17], [17, 18], [18, 19], [19, 20]] },
];

type DragTarget =
  | { kind: 'pose'; idx: number }
  | { kind: 'left_hand'; idx: number }
  | { kind: 'right_hand'; idx: number };

const StudioCanvas2D: React.FC<StudioCanvas2DProps> = ({
  frame,
  prevFrame = null,
  nextFrame = null,
  onionSkin,
  onLiveFrameChange,
  onBeginStroke,
  onEndStroke,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragTarget | null>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;

  const drawFrameLayer = (
    ctx: CanvasRenderingContext2D,
    f: PoseFrame,
    w: number,
    h: number,
    alpha: number,
    tint?: string,
    interactive = false,
  ) => {
    ctx.save();
    ctx.globalAlpha = alpha;

    const drawHand = (hand: PoseLandmark[] | undefined, isLeft: boolean) => {
      if (!hand || hand.length < 21) return;
      FINGER_CHAINS.forEach((chain) => {
        ctx.strokeStyle = tint || chain.color;
        ctx.lineWidth = interactive ? 2.2 : 1.5;
        ctx.beginPath();
        chain.pairs.forEach(([a, b]) => {
          const pA = hand[a];
          const pB = hand[b];
          if (!pA || !pB) return;
          ctx.moveTo(pA.x * w, pA.y * h);
          ctx.lineTo(pB.x * w, pB.y * h);
        });
        ctx.stroke();
      });
      if (interactive) {
        hand.forEach((lm, idx) => {
          ctx.fillStyle = idx === 0 ? (isLeft ? '#f472b6' : '#38bdf8') : '#ffffff';
          ctx.beginPath();
          ctx.arc(lm.x * w, lm.y * h, idx === 0 ? 4.5 : 3, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    };

    if (f.pose && f.pose.length >= 17) {
      ctx.strokeStyle = tint || '#5fd39a';
      ctx.lineWidth = interactive ? 3 : 2;
      ctx.beginPath();
      POSE_LINKS.forEach(([a, b]) => {
        const pA = f.pose![a];
        const pB = f.pose![b];
        if (!pA || !pB) return;
        ctx.moveTo(pA.x * w, pA.y * h);
        ctx.lineTo(pB.x * w, pB.y * h);
      });
      ctx.stroke();

      if (interactive) {
        EDITABLE_POSE_INDICES.forEach((idx) => {
          const lm = f.pose![idx];
          if (!lm) return;
          ctx.fillStyle = idx === 0 ? '#fbbf24' : '#7ee787';
          ctx.strokeStyle = '#0c1510';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(lm.x * w, lm.y * h, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        });
      }
    }

    drawHand(f.left_hand, true);
    drawHand(f.right_hand, false);
    ctx.restore();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle coordinate grid
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let x = 64; x < w; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 60; y < h; y += 60) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (onionSkin) {
      if (prevFrame) drawFrameLayer(ctx, prevFrame, w, h, 0.28, '#f87171', false);
      if (nextFrame) drawFrameLayer(ctx, nextFrame, w, h, 0.28, '#60a5fa', false);
    }
    drawFrameLayer(ctx, frame, w, h, 1, undefined, true);
  }, [frame, prevFrame, nextFrame, onionSkin]);

  const toNormCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0.02, Math.min(0.98, (e.clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toNormCoords(e);
    const cur = frameRef.current;
    let best: { target: DragTarget; dist: number } | null = null;
    const consider = (target: DragTarget, lm: PoseLandmark | undefined, radius: number) => {
      if (!lm) return;
      const d = Math.hypot(lm.x - pt.x, lm.y - pt.y);
      if (d < radius && (!best || d < best.dist)) {
        best = { target, dist: d };
      }
    };

    cur.left_hand?.forEach((lm, idx) => consider({ kind: 'left_hand', idx }, lm, 0.025));
    cur.right_hand?.forEach((lm, idx) => consider({ kind: 'right_hand', idx }, lm, 0.025));
    EDITABLE_POSE_INDICES.forEach((idx) => consider({ kind: 'pose', idx }, cur.pose?.[idx], 0.032));

    if (best) {
      dragRef.current = (best as { target: DragTarget }).target;
      e.currentTarget.setPointerCapture(e.pointerId);
      onBeginStroke?.();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const target = dragRef.current;
    if (!target) return;
    const pt = toNormCoords(e);
    const next = cloneFrame(frameRef.current);

    if (target.kind === 'pose' && next.pose?.[target.idx]) {
      const old = next.pose[target.idx];
      const dx = pt.x - old.x;
      const dy = pt.y - old.y;
      old.x = pt.x;
      old.y = pt.y;
      // Keep attached hand synced when dragging pose wrist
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

  const handlePointerUp = () => {
    if (dragRef.current) {
      dragRef.current = null;
      onEndStroke?.();
    }
  };

  return (
    <div className="studio-viewport-2d">
      <div className="studio-viewport-hud-tl">
        <span>Drag any 2D landmark dot{onionSkin ? ' · Red = Prev · Blue = Next' : ''}</span>
      </div>
      <canvas
        ref={canvasRef}
        width={640}
        height={480}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        style={{ width: '100%', height: '100%', objectFit: 'contain', cursor: 'crosshair', display: 'block' }}
      />
    </div>
  );
};

export default StudioCanvas2D;
