import React, { useEffect, useId, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Activity, Camera, Film, Languages, Mic, Terminal } from 'lucide-react';

interface AnimatedBeamProps {
  containerRef: React.RefObject<HTMLDivElement>;
  fromRef: React.RefObject<HTMLDivElement>;
  toRef: React.RefObject<HTMLDivElement>;
  curvature?: number;
  reverse?: boolean;
  duration?: number;
  delay?: number;
  active?: boolean;
}

const Beam: React.FC<AnimatedBeamProps> = ({
  containerRef,
  fromRef,
  toRef,
  curvature = 0,
  reverse = false,
  duration = 3.2,
  delay = 0,
  active = true,
}) => {
  const gradId = useId();
  const [pathD, setPathD] = useState('');
  const [dims, setDims] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const updatePath = () => {
      if (!containerRef.current || !fromRef.current || !toRef.current) return;
      const cRect = containerRef.current.getBoundingClientRect();
      const aRect = fromRef.current.getBoundingClientRect();
      const bRect = toRef.current.getBoundingClientRect();

      setDims({ width: cRect.width, height: cRect.height });
      const sx = aRect.left - cRect.left + aRect.width / 2;
      const sy = aRect.top - cRect.top + aRect.height / 2;
      const ex = bRect.left - cRect.left + bRect.width / 2;
      const ey = bRect.top - cRect.top + bRect.height / 2;
      const cx = (sx + ex) / 2;
      const cy = (sy + ey) / 2 + curvature;
      setPathD(`M ${sx},${sy} Q ${cx},${cy} ${ex},${ey}`);
    };

    updatePath();
    const ro = new ResizeObserver(updatePath);
    if (containerRef.current) ro.observe(containerRef.current);
    window.addEventListener('resize', updatePath);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updatePath);
    };
  }, [containerRef, fromRef, toRef, curvature]);

  if (!pathD) return null;

  return (
    <svg
      fill="none"
      width={dims.width}
      height={dims.height}
      aria-hidden="true"
      className="bsg-beam-svg"
    >
      <path d={pathD} stroke="#244232" strokeWidth={2} strokeOpacity={0.6} strokeLinecap="round" />
      {active && (
        <path
          d={pathD}
          strokeWidth={2.5}
          stroke={`url(#${gradId})`}
          strokeLinecap="round"
        />
      )}
      <defs>
        <motion.linearGradient
          id={gradId}
          gradientUnits="userSpaceOnUse"
          initial={{ x1: '0%', y1: '0%', x2: '0%', y2: '0%' }}
          animate={{
            x1: reverse ? ['105%', '-15%'] : ['-15%', '105%'],
            y1: reverse ? ['95%', '-5%'] : ['-5%', '95%'],
            x2: reverse ? ['125%', '0%'] : ['0%', '125%'],
            y2: reverse ? ['100%', '0%'] : ['0%', '100%'],
          }}
          transition={{ duration, delay, ease: 'linear', repeat: Infinity }}
        >
          <stop stopColor="#2ea043" stopOpacity="0" />
          <stop offset="35%" stopColor="#3fb950" />
          <stop offset="65%" stopColor="#7ee787" />
          <stop offset="100%" stopColor="#7ee787" stopOpacity="0" />
        </motion.linearGradient>
      </defs>
    </svg>
  );
};

interface AnimatedBeamFlowProps {
  mode: 't2s' | 's2t';
}

/**
 * Interactive SVG Bezier signal-flow diagram anchored around the real BISIG logo.
 * Highlights live active direction based on Text-to-Sign vs Sign-to-Text selection.
 */
const AnimatedBeamFlow: React.FC<AnimatedBeamFlowProps> = ({ mode }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const hubRef = useRef<HTMLDivElement>(null);

  const inTextRef = useRef<HTMLDivElement>(null);
  const inMicRef = useRef<HTMLDivElement>(null);
  const inCamRef = useRef<HTMLDivElement>(null);

  const outPoseRef = useRef<HTMLDivElement>(null);
  const outVidRef = useRef<HTMLDivElement>(null);
  const outTextRef = useRef<HTMLDivElement>(null);

  return (
    <div ref={containerRef} className="bsg-beam-stage" aria-label="Interactive BISIG pipeline signal flow">
      {/* Left column: Inputs */}
      <div className="bsg-beam-col">
        <div
          ref={inTextRef}
          className={`bsg-beam-node${mode === 't2s' ? ' is-active' : ''}`}
        >
          <Languages size={17} aria-hidden="true" />
          <div>
            <strong>Phrase</strong>
            <span>English / Tagalog</span>
          </div>
        </div>
        <div
          ref={inMicRef}
          className={`bsg-beam-node${mode === 't2s' ? ' is-active' : ''}`}
        >
          <Mic size={17} aria-hidden="true" />
          <div>
            <strong>Speech Input</strong>
            <span>Browser WebSpeech</span>
          </div>
        </div>
        <div
          ref={inCamRef}
          className={`bsg-beam-node${mode === 's2t' ? ' is-active' : ''}`}
        >
          <Camera size={17} aria-hidden="true" />
          <div>
            <strong>Webcam 543 pts</strong>
            <span>MediaPipe Holistic</span>
          </div>
        </div>
      </div>

      {/* Center Hub: Real BISIG Brand Mark */}
      <div ref={hubRef} className="bsg-beam-hub" title="BISIG Translation Core">
        <img src="/logo.png" alt="BISIG logo" />
      </div>

      {/* Right column: Outputs */}
      <div className="bsg-beam-col">
        <div
          ref={outPoseRef}
          className={`bsg-beam-node${mode === 't2s' ? ' is-active' : ''}`}
        >
          <Activity size={17} aria-hidden="true" />
          <div>
            <strong>30 FPS Skeleton</strong>
            <span>20-frame blended</span>
          </div>
        </div>
        <div
          ref={outVidRef}
          className={`bsg-beam-node${mode === 't2s' ? ' is-active' : ''}`}
        >
          <Film size={17} aria-hidden="true" />
          <div>
            <strong>Sign Video</strong>
            <span>FSL / ASL clips</span>
          </div>
        </div>
        <div
          ref={outTextRef}
          className={`bsg-beam-node${mode === 's2t' ? ' is-active' : ''}`}
        >
          <Terminal size={17} aria-hidden="true" />
          <div>
            <strong>Live Transcript</strong>
            <span>WebSocket decoded</span>
          </div>
        </div>
      </div>

      {/* Responsive Animated Gradient Beams */}
      <Beam containerRef={containerRef} fromRef={inTextRef} toRef={hubRef} curvature={-26} duration={2.6} active={mode === 't2s'} />
      <Beam containerRef={containerRef} fromRef={inMicRef} toRef={hubRef} curvature={0} duration={3.1} delay={0.35} active={mode === 't2s'} />
      <Beam containerRef={containerRef} fromRef={inCamRef} toRef={hubRef} curvature={26} duration={2.4} active={mode === 's2t'} />

      <Beam containerRef={containerRef} fromRef={hubRef} toRef={outPoseRef} curvature={-26} duration={2.5} delay={0.2} active={mode === 't2s'} />
      <Beam containerRef={containerRef} fromRef={hubRef} toRef={outVidRef} curvature={0} duration={2.9} delay={0.5} active={mode === 't2s'} />
      <Beam containerRef={containerRef} fromRef={hubRef} toRef={outTextRef} curvature={26} duration={2.3} delay={0.15} active={mode === 's2t'} />
    </div>
  );
};

export default AnimatedBeamFlow;
