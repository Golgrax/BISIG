import type { PoseFrame, PoseLandmark } from '../artwork/poseRetargeter';

const loadScript = (src: string): Promise<void> => {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
};

const roundLms = (lms: any[] | undefined): PoseLandmark[] | undefined => {
  if (!Array.isArray(lms) || lms.length === 0) return undefined;
  return lms.map((lm) => {
    const item: PoseLandmark = {
      x: Math.round((Number(lm.x) || 0) * 10000) / 10000,
      y: Math.round((Number(lm.y) || 0) * 10000) / 10000,
      z: Math.round((Number(lm.z) || 0) * 10000) / 10000,
    };
    if (lm.visibility !== undefined && lm.visibility !== null) {
      item.visibility = Math.round((Number(lm.visibility) || 0) * 10000) / 10000;
    }
    return item;
  });
};

export function resultsToPoseFrame(results: any): PoseFrame {
  return {
    pose: roundLms(results?.poseLandmarks),
    left_hand: roundLms(results?.leftHandLandmarks),
    right_hand: roundLms(results?.rightHandLandmarks),
    face: roundLms(results?.faceLandmarks),
  };
}

export async function loadBrowserHolistic(modelComplexity: 0 | 1 = 1): Promise<any> {
  await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils/drawing_utils.js');
  await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/holistic/holistic.js');
  const win = window as any;
  if (!win.Holistic) {
    throw new Error('MediaPipe Holistic runtime failed to initialize in this browser.');
  }
  const holistic = new win.Holistic({
    locateFile: (file: string) => `https://cdn.jsdelivr.net/npm/@mediapipe/holistic/${file}`,
  });
  holistic.setOptions({
    modelComplexity,
    smoothLandmarks: true,
    enableSegmentation: false,
    refineFaceLandmarks: false,
    minDetectionConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  return holistic;
}

export interface VideoExtractOptions {
  targetFps?: number;
  maxFrames?: number;
  onProgress?: (pct: number, frameCount: number) => void;
  signal?: AbortSignal;
}

/**
 * Extracts MediaPipe Holistic pose/hand/face frames directly from an uploaded local video file
 * inside the browser, consuming zero VM2 backend memory.
 */
export async function extractFramesFromVideoFile(
  file: File,
  options: VideoExtractOptions = {},
): Promise<PoseFrame[]> {
  const targetFps = options.targetFps ?? 24;
  const maxFrames = options.maxFrames ?? 260;

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  let holistic: any = null;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Could not decode video file format. Try MP4 or WebM.'));
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (duration <= 0) {
      throw new Error('Video duration could not be read.');
    }

    const totalSamples = Math.min(maxFrames, Math.max(4, Math.floor(duration * targetFps)));
    const canvas = document.createElement('canvas');
    const maxW = 480;
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
    canvas.width = Math.max(64, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(64, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable.');

    holistic = await loadBrowserHolistic(1);

    let pendingResolve: ((res: any) => void) | null = null;
    holistic.onResults((results: any) => {
      if (pendingResolve) {
        const fn = pendingResolve;
        pendingResolve = null;
        fn(results);
      }
    });

    const frames: PoseFrame[] = [];
    for (let i = 0; i < totalSamples; i++) {
      if (options.signal?.aborted) {
        throw new Error('Import cancelled.');
      }
      const targetTime = Math.min(duration - 0.02, (i / targetFps));
      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked, { once: true });
        video.currentTime = Math.max(0, targetTime);
      });

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const res = await new Promise<any>((resolve) => {
        pendingResolve = resolve;
        holistic.send({ image: canvas });
      });

      const poseFrame = resultsToPoseFrame(res);
      if (poseFrame.pose && poseFrame.pose.length >= 17) {
        frames.push(poseFrame);
      }
      options.onProgress?.(Math.round(((i + 1) / totalSamples) * 100), frames.length);
    }

    if (frames.length === 0) {
      throw new Error('No body pose landmarks detected in the uploaded video.');
    }
    return frames;
  } finally {
    try {
      holistic?.close?.();
    } catch {
      /* ignore */
    }
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

export function drawHolisticOverlay(ctx: CanvasRenderingContext2D, results: any, mirrored = true) {
  const win = window as any;
  const drawConnectors = win.drawConnectors;
  const drawLandmarks = win.drawLandmarks;
  const POSE_CONNECTIONS = win.POSE_CONNECTIONS;
  const HAND_CONNECTIONS = win.HAND_CONNECTIONS;

  const mirror = (lms: any[]) => (lms && mirrored ? lms.map((p) => ({ ...p, x: 1 - p.x })) : lms);

  const pose = mirror(results?.poseLandmarks);
  const lh = mirror(results?.leftHandLandmarks);
  const rh = mirror(results?.rightHandLandmarks);

  if (pose && drawConnectors) {
    drawConnectors(ctx, pose, POSE_CONNECTIONS, { color: '#5fd39a', lineWidth: 2.5 });
    drawLandmarks(ctx, pose, { color: '#9ae6b4', lineWidth: 1, radius: 3 });
  }
  if (lh && drawConnectors) {
    drawConnectors(ctx, lh, HAND_CONNECTIONS, { color: '#f472b6', lineWidth: 2 });
    drawLandmarks(ctx, lh, { color: '#ffffff', lineWidth: 1, radius: 2 });
  }
  if (rh && drawConnectors) {
    drawConnectors(ctx, rh, HAND_CONNECTIONS, { color: '#38bdf8', lineWidth: 2 });
    drawLandmarks(ctx, rh, { color: '#ffffff', lineWidth: 1, radius: 2 });
  }
}
