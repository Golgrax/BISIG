import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

interface ThreeWireframeTerrainProps {
  className?: string;
}

/**
 * Full-bleed atmospheric 3D WebGL background for the #why band.
 * Features a multi-octave GLSL topological emerald wave surface + undulating GPU particle ribbon.
 * Runs exclusively on vertex/fragment shaders and pauses automatically off-screen.
 */
const ThreeWireframeTerrain: React.FC<ThreeWireframeTerrainProps> = ({ className = '' }) => {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const reduceMotion = () =>
      document.documentElement.classList.contains('a11y-reduce-motion') ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: 'default' });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    const width = host.clientWidth || 1200;
    const height = host.clientHeight || 560;
    renderer.setSize(width, height);
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, width / height, 0.1, 100);
    camera.position.set(0, 2.2, 6.4);
    camera.lookAt(0, -0.35, 0);

    // 1. Wide undulating topological wireframe mesh across full section width
    const planeGeo = new THREE.PlaneGeometry(18, 10, 48, 26);
    const planeMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorLow: { value: new THREE.Color('#134e2e') },
        uColorHigh: { value: new THREE.Color('#3fb950') },
      },
      vertexShader: `
        uniform float uTime;
        varying float vWave;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 pos = position;
          float w1 = sin(pos.x * 0.55 + uTime * 0.8) * 0.42;
          float w2 = cos(pos.y * 0.85 - uTime * 0.65) * 0.34;
          float w3 = sin((pos.x + pos.y) * 0.42 + uTime * 0.5) * 0.25;
          pos.z += w1 + w2 + w3;
          vWave = clamp((pos.z + 0.85) / 1.7, 0.0, 1.0);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColorLow;
        uniform vec3 uColorHigh;
        varying float vWave;
        varying vec2 vUv;
        void main() {
          float fadeX = smoothstep(0.0, 0.24, vUv.x) * smoothstep(1.0, 0.76, vUv.x);
          float fadeY = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.68, vUv.y);
          vec3 col = mix(uColorLow, uColorHigh, vWave);
          float alpha = fadeX * fadeY * (0.14 + vWave * 0.26);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      wireframe: true,
      transparent: true,
    });

    const planeMesh = new THREE.Mesh(planeGeo, planeMat);
    planeMesh.rotation.x = -Math.PI / 2.28;
    planeMesh.position.y = -0.95;
    scene.add(planeMesh);

    // 2. GPU Particle Harmonic Wave Field (soft glowing depth particles flowing smoothly)
    const cols = 48;
    const rows = 20;
    const totalPts = cols * rows;
    const positions = new Float32Array(totalPts * 3);
    const seeds = new Float32Array(totalPts);
    let idx = 0;
    for (let x = 0; x < cols; x++) {
      for (let z = 0; z < rows; z++) {
        positions[idx * 3] = (x / (cols - 1) - 0.5) * 16.0;
        positions[idx * 3 + 1] = -0.5;
        positions[idx * 3 + 2] = (z / (rows - 1) - 0.5) * 8.5;
        seeds[idx] = (x * 0.28 + z * 0.42);
        idx++;
      }
    }

    const ptsGeo = new THREE.BufferGeometry();
    ptsGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    ptsGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    const ptsMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uPixelRatio;
        attribute float aSeed;
        varying float vAlpha;
        void main() {
          vec3 pos = position;
          float wave = sin(pos.x * 0.6 + uTime * 0.9) * cos(pos.z * 0.75 + uTime * 0.6) * 0.52;
          pos.y += wave + 0.15;
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp((16.0 * uPixelRatio) / max(-mv.z, 1.0), 1.5, 5.5);
          float distFade = 1.0 - smoothstep(2.0, 9.5, abs(pos.x));
          vAlpha = distFade * (0.25 + clamp((wave + 0.5) * 0.45, 0.0, 0.5));
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          if (d > 0.5) discard;
          float soft = smoothstep(0.5, 0.05, d);
          gl_FragColor = vec4(0.49, 0.91, 0.53, soft * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const particleWave = new THREE.Points(ptsGeo, ptsMat);
    scene.add(particleWave);

    let visible = true;
    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.02 },
    );
    io.observe(host);

    const ro = new ResizeObserver(() => {
      if (!host || !renderer) return;
      const w = host.clientWidth || 1200;
      const h = host.clientHeight || 560;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(host);

    let raf = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      raf = window.requestAnimationFrame(animate);
      if (!visible || document.hidden || !renderer) return;

      const dt = Math.min(clock.getDelta(), 0.05);
      if (!reduceMotion()) {
        planeMat.uniforms.uTime.value += dt;
        ptsMat.uniforms.uTime.value += dt;
      }
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      window.cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      planeGeo.dispose();
      planeMat.dispose();
      ptsGeo.dispose();
      ptsMat.dispose();
      if (renderer) {
        renderer.dispose();
        renderer.domElement.remove();
      }
    };
  }, []);

  return <div ref={hostRef} className={`bsg-three-host ${className}`.trim()} aria-hidden="true" />;
};

export default ThreeWireframeTerrain;
