import React, { useEffect, useRef } from 'react';
import createGlobe, { type Arc, type Marker } from 'cobe';

interface CobeGlobeProps {
  className?: string;
}

interface GlobeRoute {
  id: string;
  from: [number, number];
  to: [number, number];
  phaseOffset: number;
  cycleSec: number;
}

const GLOBE_THETA = 0.24;
const GLOBE_INITIAL_PHI = 2.15;
const MARKER_ELEVATION = 0.008;

// Distributed 360° global corridors centered across upper & Pacific/Atlantic hemispheres
// so active trajectories & drop targets remain visible around the upper/right globe dome
const GLOBE_ROUTES: GlobeRoute[] = [
  { id: 'mnl-tyo', from: [14.5995, 120.9842], to: [35.6762, 139.6503], phaseOffset: 0.0, cycleSec: 4.4 },
  { id: 'mnl-sin', from: [14.5995, 120.9842], to: [1.3521, 103.8198], phaseOffset: 0.24, cycleSec: 4.8 },
  { id: 'tyo-anc', from: [35.6762, 139.6503], to: [61.2181, -149.9003], phaseOffset: 0.42, cycleSec: 4.6 },
  { id: 'anc-nyc', from: [61.2181, -149.9003], to: [40.7128, -74.006], phaseOffset: 0.65, cycleSec: 5.0 },
  { id: 'tyo-sfo', from: [35.6762, 139.6503], to: [37.7749, -122.4194], phaseOffset: 0.12, cycleSec: 5.2 },
  { id: 'sfo-lon', from: [37.7749, -122.4194], to: [51.5072, -0.1276], phaseOffset: 0.55, cycleSec: 5.4 },
  { id: 'lon-mow', from: [51.5072, -0.1276], to: [55.7558, 37.6173], phaseOffset: 0.78, cycleSec: 4.9 },
  { id: 'mnl-syd', from: [14.5995, 120.9842], to: [-33.8688, 151.2093], phaseOffset: 0.34, cycleSec: 4.7 },
];

// Matches cobe's spherical-to-NDC projection (`te(ee(I(latlng)))`) so drop target rings stay pixel-locked
function projectLatLng(
  [lat, lng]: [number, number],
  phi: number,
  theta: number,
): { xPct: number; yPct: number; zDepth: number; visible: boolean } {
  const latRad = (lat * Math.PI) / 180;
  const lngRad = (lng * Math.PI) / 180 - Math.PI;
  const cosLat = Math.cos(latRad);
  const r = 0.8 + MARKER_ELEVATION;

  const px = -cosLat * Math.cos(lngRad) * r;
  const py = Math.sin(latRad) * r;
  const pz = cosLat * Math.sin(lngRad) * r;

  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const rx = cosPhi * px + sinPhi * pz;
  const ry = py;
  const rz = cosPhi * pz - sinPhi * px;

  const cosTheta = Math.cos(theta);
  const sinTheta = Math.sin(theta);
  const screenY = cosTheta * ry - sinTheta * rz;
  const depthZ = sinTheta * ry + cosTheta * rz;

  return {
    xPct: ((rx + 1) / 2) * 100,
    yPct: ((-screenY + 1) / 2) * 100,
    zDepth: depthZ,
    visible: depthZ > 0.05,
  };
}

/**
 * Spinning 3D WebGL Earth Sphere powered by shuding/cobe v2 with native 3D WebGL great-circle
 * arcs & landing markers, paired with spin-locked concentric target rings at every drop coordinate.
 * Non-draggable and pauses cleanly when off-screen via IntersectionObserver.
 */
const CobeGlobe: React.FC<CobeGlobeProps> = ({ className = '' }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ringRefs = useRef<Array<HTMLDivElement | null>>([]);
  const pulseRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let width = canvas.offsetWidth || 440;
    let autoPhi = GLOBE_INITIAL_PHI;
    let elapsedSec = 0;
    let isVisible = true;
    let rafId = 0;
    let prevTime = performance.now();

    const reduceMotion = () =>
      document.documentElement.classList.contains('a11y-reduce-motion') ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const obs = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 },
    );
    obs.observe(canvas);

    const onResize = () => {
      if (canvasRef.current) {
        width = canvasRef.current.offsetWidth || 440;
      }
    };
    window.addEventListener('resize', onResize);

    // Unique origin dots + destination dots rendered natively in WebGL by cobe v2
    const originKeys = new Set<string>();
    const originMarkers: Marker[] = [];
    GLOBE_ROUTES.forEach((r) => {
      const k = `${r.from[0]},${r.from[1]}`;
      if (!originKeys.has(k)) {
        originKeys.add(k);
        originMarkers.push({
          location: r.from,
          size: 0.026,
          color: [0.32, 0.85, 0.45],
        });
      }
    });

    const buildFrameGeometry = (timeSec: number, isStatic: boolean): { arcs: Arc[]; markers: Marker[]; dropProgress: number[] } => {
      const arcs: Arc[] = [];
      const dropProgress: number[] = [];
      const destMarkers: Marker[] = [];

      for (const route of GLOBE_ROUTES) {
        // Continuous base trajectory path across the globe all the way to the drop node
        arcs.push({
          from: route.from,
          to: route.to,
          color: [0.22, 0.68, 0.38],
          progress: 1,
        });

        const cyc = isStatic ? 0.65 : ((timeSec / route.cycleSec + route.phaseOffset) % 1);
        // Draws smoothly from origin [0] until landing [1] at cyc=0.58, stays connected until 0.88
        const head = cyc < 0.58 ? cyc / 0.58 : 1;
        const tailFade = cyc > 0.88 ? (cyc - 0.88) / 0.12 : 0;

        arcs.push({
          from: route.from,
          to: route.to,
          color: [
            0.64 - 0.38 * tailFade,
            1.0 - 0.38 * tailFade,
            0.72 - 0.34 * tailFade,
          ],
          progress: [0, head],
        });

        // Pulse intensity peaks right as head lands on `to`
        const landed = cyc >= 0.55 && cyc <= 0.85 ? Math.sin(((cyc - 0.55) / 0.3) * Math.PI) : 0;
        dropProgress.push(landed);

        destMarkers.push({
          location: route.to,
          size: 0.036 + landed * 0.014,
          color: [0.82, 0.99, 0.86],
        });
      }

      return {
        arcs,
        markers: [...originMarkers, ...destMarkers],
        dropProgress,
      };
    };

    const syncDropRingOverlays = (phi: number, dropProgress: number[]) => {
      GLOBE_ROUTES.forEach((route, idx) => {
        const el = ringRefs.current[idx];
        if (!el) return;
        const proj = projectLatLng(route.to, phi, GLOBE_THETA);
        if (!proj.visible) {
          el.style.opacity = '0';
          return;
        }
        const horizonAlpha = Math.min(1, Math.max(0, (proj.zDepth - 0.05) / 0.18));
        const landed = dropProgress[idx] ?? 0;
        el.style.left = `${proj.xPct.toFixed(3)}%`;
        el.style.top = `${proj.yPct.toFixed(3)}%`;
        el.style.opacity = horizonAlpha.toFixed(3);
        el.style.transform = `translate(-50%, -50%) scale(${(0.92 + landed * 0.34).toFixed(3)})`;

        const pulse = pulseRefs.current[idx];
        if (pulse) {
          pulse.style.opacity = (0.38 + landed * 0.62).toFixed(3);
          pulse.style.transform = `scale(${(1 + landed * 0.72).toFixed(3)})`;
        }
      });
    };

    const initial = buildFrameGeometry(0, reduceMotion());
    let globe: ReturnType<typeof createGlobe> | null = null;

    try {
      globe = createGlobe(canvas, {
        devicePixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
        width: width * 2,
        height: width * 2,
        phi: autoPhi,
        theta: GLOBE_THETA,
        dark: 1,
        diffuse: 1.45,
        mapSamples: 14000,
        mapBrightness: 7.5,
        baseColor: [0.05, 0.21, 0.13],
        markerColor: [0.49, 0.91, 0.53],
        glowColor: [0.07, 0.48, 0.25],
        arcColor: [0.55, 0.96, 0.65],
        arcWidth: 1.05,
        arcHeight: 0.25,
        markerElevation: MARKER_ELEVATION,
        markerSurface: 0.15,
        markers: initial.markers,
        arcs: initial.arcs,
      });
    } catch {
      // Graceful fallback if WebGL is unavailable
    }

    canvas.style.opacity = '1';
    syncDropRingOverlays(autoPhi, initial.dropProgress);

    const renderLoop = (now: number) => {
      rafId = window.requestAnimationFrame(renderLoop);
      const dt = Math.min((now - prevTime) / 1000, 0.05);
      prevTime = now;

      if (!globe || !isVisible || document.hidden) return;
      const isStatic = reduceMotion();
      if (!isStatic) {
        autoPhi += dt * 0.16;
        elapsedSec += dt;
      }

      const frame = buildFrameGeometry(elapsedSec, isStatic);
      globe.update({
        phi: autoPhi,
        width: width * 2,
        height: width * 2,
        arcs: frame.arcs,
        markers: frame.markers,
      });
      syncDropRingOverlays(autoPhi, frame.dropProgress);
    };

    if (globe) {
      rafId = window.requestAnimationFrame(renderLoop);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      obs.disconnect();
      window.removeEventListener('resize', onResize);
      globe?.destroy();
    };
  }, []);

  return (
    <div className={`bsg-cobe-wrap ${className}`.trim()} aria-hidden="true">
      <div className="bsg-cobe-halo" />
      <div className="bsg-cobe-stage">
        <canvas ref={canvasRef} className="bsg-cobe-canvas" />
      </div>
      {/* 3D Fresnel atmospheric specular glass highlight & rim dispersion */}
      <div className="bsg-cobe-atmosphere" />
      {/* Spin-locked concentric target rings aligned 1:1 with cobe WebGL landing markers */}
      <div className="bsg-cobe-rings">
        {GLOBE_ROUTES.map((route, idx) => (
          <div
            key={route.id}
            ref={(el) => {
              ringRefs.current[idx] = el;
            }}
            className="bsg-globe-drop-ring"
          >
            <span
              ref={(el) => {
                pulseRefs.current[idx] = el;
              }}
              className="bsg-globe-drop-ring__pulse"
            />
          </div>
        ))}
      </div>
    </div>
  );
};

export default CobeGlobe;
