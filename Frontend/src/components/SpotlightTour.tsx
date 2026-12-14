import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';

export interface TourStep {
  anchor: string | null;
  chapter: string;
  title: string;
  body: string;
}

const STEPS: TourStep[] = [
  {
    anchor: null,
    chapter: 'Overview',
    title: 'Welcome to the BISIG workspace',
    body: 'Switch between Text-to-Sign generation and camera-based Sign-to-Text recognition. Use arrow keys or Next to step through the controls.',
  },
  {
    anchor: 'mode-switch',
    chapter: 'Direction',
    title: 'Pick translation direction',
    body: 'Text-to-Sign converts typed or spoken English/Filipino phrases into skeletal poses or video. Sign-to-Text captures your webcam for live recognition.',
  },
  {
    anchor: 'phrase-composer',
    chapter: 'Input',
    title: 'Type, speak, or pick a phrase',
    body: 'Type words and press Space to commit them, press Tab to accept the top dictionary match, or click a quick phrase below.',
  },
  {
    anchor: 'output-viewport',
    chapter: 'Output',
    title: 'Live skeleton & reference output',
    body: 'Translated signs render as 30 FPS MediaPipe skeletons with 20-frame linear transitions, original sign clips, or an optional reference overlay.',
  },
];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function findAnchor(anchor: string | null): HTMLElement | null {
  if (!anchor) return null;
  const el = document.querySelector<HTMLElement>(`[data-tour="${anchor}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 2 && r.height > 2 ? el : null;
}

/** Focused walkthrough overlay highlighting target UI controls cleanly. */
const SpotlightTour: React.FC<{ open: boolean; onClose: () => void; steps?: TourStep[] }> = ({
  open,
  onClose,
  steps = STEPS,
}) => {
  const [step, setStep] = useState(0);
  const [hole, setHole] = useState<Box | null>(null);
  const [isPhone, setIsPhone] = useState(false);
  const bubRef = useRef<HTMLDivElement>(null);

  const visibleSteps = steps.filter((s) => !s.anchor || findAnchor(s.anchor));
  const current = visibleSteps[step] ?? visibleSteps[0];

  const updatePositions = useCallback(() => {
    setIsPhone(window.innerWidth < 768);
    if (!open || !current) return;
    const el = findAnchor(current.anchor);
    if (!el) {
      setHole(null);
      return;
    }
    const r = el.getBoundingClientRect();
    setHole({ x: r.left - 6, y: r.top - 6, w: r.width + 12, h: r.height + 12 });
  }, [open, current]);

  useEffect(() => {
    if (!open) return;
    setStep(0);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const el = findAnchor(current?.anchor ?? null);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    updatePositions();
    const timer = window.setTimeout(updatePositions, 260);
    window.addEventListener('resize', updatePositions);
    window.addEventListener('scroll', updatePositions, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', updatePositions);
      window.removeEventListener('scroll', updatePositions, true);
    };
  }, [open, step, current, updatePositions]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setStep((s) => (s + 1 < visibleSteps.length ? s + 1 : s));
      if (e.key === 'ArrowLeft') setStep((s) => Math.max(0, s - 1));
    };
    const onDocClick = (e: MouseEvent) => {
      if (bubRef.current && !bubRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    const tid = window.setTimeout(() => document.addEventListener('click', onDocClick), 0);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(tid);
      document.removeEventListener('click', onDocClick);
    };
  }, [open, onClose, visibleSteps.length]);

  if (!open || !current) return null;

  const cut = hole ?? { x: window.innerWidth / 2, y: window.innerHeight / 2, w: 0, h: 0 };
  const clampedTop = hole
    ? Math.min(
        Math.max(
          76,
          hole.y + hole.h + 210 < window.innerHeight ? hole.y + hole.h + 14 : hole.y - 200,
        ),
        Math.max(76, window.innerHeight - 210),
      )
    : Math.max(76, (window.innerHeight - 210) / 2);
  const bubStyle: React.CSSProperties | undefined = isPhone
    ? undefined
    : hole
      ? {
          left: Math.min(Math.max(16, hole.x), window.innerWidth - 406),
          top: clampedTop,
        }
      : {
          left: Math.max(16, (window.innerWidth - 390) / 2),
          top: clampedTop,
        };

  const isLast = step === visibleSteps.length - 1;

  return createPortal(
    <>
      <div
        className={`tour-hole${hole ? '' : ' is-empty'}`}
        style={{ left: cut.x, top: cut.y, width: cut.w, height: cut.h }}
        aria-hidden="true"
      />
      <div
        ref={bubRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bisig-tour-title"
        className={`tour-bub${isPhone ? ' is-sheet' : ''}`}
        style={bubStyle}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <span className="eyebrow">
            Step {step + 1} of {visibleSteps.length} · {current.chapter}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost btn-sm"
            style={{ width: 28, minHeight: 28, padding: 0 }}
            aria-label="Close tour"
          >
            <X size={15} />
          </button>
        </div>

        <h3 id="bisig-tour-title" style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>
          {current.title}
        </h3>
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', lineHeight: 1.5, marginBottom: 14 }}>
          {current.body}
        </p>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            style={step === 0 ? { visibility: 'hidden' } : undefined}
          >
            <ArrowLeft size={14} /> Back
          </button>

          {isLast ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
              Done
            </button>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setStep((s) => s + 1)}>
              Next <ArrowRight size={14} />
            </button>
          )}
        </div>
      </div>
    </>,
    document.body,
  );
};

export default SpotlightTour;
