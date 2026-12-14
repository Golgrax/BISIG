import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  Activity,
  Anchor,
  ArrowLeftRight,
  Camera,
  Check,
  Clipboard,
  ClipboardPaste,
  Compass,
  Copy,
  Download,
  Eye,
  EyeOff,
  Film,
  FlipHorizontal2,
  Hand,
  KeyRound,
  Layers,
  Move,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Scaling,
  Scissors,
  Send,
  SkipBack,
  SkipForward,
  Sliders,
  Smile,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type { PoseFrame } from '../artwork/poseRetargeter';
import { useToast } from '../Toast';
import SpotlightTour, { type TourStep } from '../SpotlightTour';
import StudioViewport3D, { type GizmoTool } from './StudioViewport3D';
import StudioCanvas2D from './StudioCanvas2D';
import {
  anchorHandsToWrists,
  applyFaceControls,
  applyHandControls,
  applyHandPreset,
  applyMultiJointMove,
  applyMultiJointRotate,
  applyMultiJointStretch,
  applyWeightedDeltaToSequence,
  bakeSpeedRetiming,
  blendRestEnds,
  cloneFrame,
  cloneFrames,
  computeScopeWeights,
  copyHandShapeToIndices,
  copyHandShapeToRange,
  createNeutralPoseFrame,
  createNeutralSequence,
  ensureClipFaces,
  extractFaceControls,
  extractHandControls,
  healClipRotationsAndProportions,
  interpolateRange,
  mirrorHandToOpposite,
  mirrorPoseFrame,
  resetJointToNeutral,
  reverseSequence,
  rollHandLocal,
  smoothTimelineFrames,
  STUDIO_VISIBILITY_PARTS,
  isStudioPartHidden,
  restoreAllPartsVisible,
  setStudioPartHidden,
  tweenAllMarkedKeyframes,
  type FaceControlsState,
  type FrameEditScope,
  type HandControlsState,
  type HandPresetId,
  type HandSide,
  type HandTargetMode,
  type StudioJointId,
  type TweenEasingMode,
} from './studioMath';
import {
  drawHolisticOverlay,
  extractFramesFromVideoFile,
  loadBrowserHolistic,
  resultsToPoseFrame,
} from './videoCaptureExtractor';

const LOCAL_API = '/api';
const VM_API = '/vm-api';

function resolveStudioMediaUrl(data: any, cleanWord: string, fallbackLang: 'fsl' | 'asl'): string {
  const rawUrl = typeof data?.url === 'string' ? data.url : '';
  const remoteUrl = typeof data?.remote_url === 'string' ? data.remote_url : '';
  if (rawUrl) {
    try {
      const u = new URL(rawUrl, window.location.origin);
      if (u.pathname.startsWith('/videos/') || u.pathname.startsWith('/skeleton_videos/')) {
        return `${VM_API}${u.pathname}${u.search}`;
      }
      return rawUrl;
    } catch {
      if (rawUrl.startsWith('/videos/')) return `${VM_API}${rawUrl}`;
      return rawUrl;
    }
  }
  if (remoteUrl.startsWith('http')) return remoteUrl;
  return `${VM_API}/videos/${fallbackLang}/${encodeURIComponent(cleanWord)}.mp4`;
}

export interface StudioPageProps {
  user: any;
  initialWord?: string | null;
  initialLang?: 'fsl' | 'asl';
  reviewEditId?: number | null;
  onConsumedInitial?: () => void;
  onOpenAuth: () => void;
  onTestInTranslator?: (word: string, lang: 'fsl' | 'asl') => void;
}

const JOINT_LABELS: { id: StudioJointId; label: string }[] = [
  { id: 'R_WRIST', label: 'R Wrist' },
  { id: 'L_WRIST', label: 'L Wrist' },
  { id: 'R_ELBOW', label: 'R Elbow' },
  { id: 'L_ELBOW', label: 'L Elbow' },
  { id: 'R_SHOULDER', label: 'R Shoulder' },
  { id: 'L_SHOULDER', label: 'L Shoulder' },
  { id: 'HEAD', label: 'Head' },
  { id: 'TORSO', label: 'Torso' },
];

const FINGER_NAMES = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'] as const;
const PRESET_LIST: { id: HandPresetId; label: string; tip?: string }[] = [
  { id: 'open', label: 'Open 5' },
  { id: 'point', label: 'Point (You)', tip: 'Fingers only — keeps existing wrist angle' },
  { id: 'point_fwd', label: 'Point', tip: 'Orients hand forward toward front + extends index finger' },
  { id: 'fist', label: 'Fist (Sorry)' },
  { id: 'ily', label: 'ILY' },
  { id: 'pinch', label: 'Pinch / O' },
  { id: 'three', label: 'Three / W' },
  { id: 'relaxed', label: 'Relaxed' },
];

const QUICK_WORDS = ['you', 'good morning', 'thank you', 'sorry', 'help', 'water'];

const STUDIO_TOUR_STEPS: TourStep[] = [
  {
    anchor: null,
    chapter: 'Studio',
    title: 'Welcome to the 3D Pose & Sign Studio',
    body: 'Load an FSL/ASL sign, import a video or JSON file, or record via webcam, then refine body joints, hands, and facial expressions frame-by-frame.',
  },
  {
    anchor: 'studio-viewports',
    chapter: 'Viewports',
    title: '3D Rig, Split, and 2D Separated views',
    body: 'Drag colored axes in 3D or scroll to orbit/zoom. Use Split 3D + 2D or Split 3D + 2D Sep to keep 3D Rig synced live with 2D Body & zoomed Left/Right Hands, or switch to full 2D Separated.',
  },
  {
    anchor: 'studio-toolbar',
    chapter: 'Gizmo & Rig',
    title: 'Transform modes, Local space & Unlock Limits',
    body: 'Press V, G, R, or S for Select, Move, Rotate, or Stretch. Toggle Local/World bone axes, 15° snap, or Unlock Limits to push hands/arms freely forward, back, up, and down without safety clamps.',
  },
  {
    anchor: 'studio-inspector',
    chapter: 'Hands & Clip',
    title: 'Handshapes, Expressions & Cleanup',
    body: 'Use Point (You) to point upward, or Point to aim the palm and index forward. Fine-tune finger curl/splay sliders and run Heal Rotations or Smooth Jitter Pass in the Clip tab.',
  },
  {
    anchor: 'studio-timeline',
    chapter: 'Timeline',
    title: 'Multi-frame selection & Tweening',
    body: 'Edits safely target 1 Frame by default. Hold Shift+Click or Ctrl+Click on timeline cells to batch-edit or delete frames, blend smoothly with Tween A→B, and use unlimited Undo/Redo (Ctrl+Z).',
  },
];

interface HistoryEntry {
  frames: PoseFrame[];
  frameIdx: number;
  keyframes: number[];
  label: string;
}

interface TimelineState {
  frames: PoseFrame[];
  frameIdx: number;
  keyframes: number[];
  past: HistoryEntry[];
  future: HistoryEntry[];
}

type TimelineAction =
  | { type: 'LOAD_CLIP'; frames: PoseFrame[]; frameIdx?: number; keyframes?: number[] }
  | { type: 'PREVIEW_SEQUENCE'; frames: PoseFrame[] }
  | {
      type: 'COMMIT_STROKE';
      baselineFrames: PoseFrame[];
      baselineIdx: number;
      baselineKeyframes: number[];
      label: string;
      markKeyframeAt?: number;
    }
  | {
      type: 'APPLY_MUTATION';
      nextFrames: PoseFrame[];
      nextIdx?: number;
      nextKeyframes?: number[];
      markKeyframe?: number;
      label: string;
    }
  | { type: 'SET_FRAME_IDX'; idx: number }
  | { type: 'STEP_FRAME_PLAY'; loop: boolean; minIdx?: number; maxIdx?: number; onStopPlay: () => void }
  | { type: 'TOGGLE_KEYFRAME'; idx: number }
  | { type: 'TOGGLE_KEYFRAMES_BATCH'; indices: number[] }
  | { type: 'UNDO' }
  | { type: 'REDO' };

function clampIdx(i: number, len: number): number {
  return Math.min(Math.max(0, i), Math.max(0, len - 1));
}

function timelineReducer(state: TimelineState, action: TimelineAction): TimelineState {
  switch (action.type) {
    case 'LOAD_CLIP': {
      const baseFrames = action.frames.length > 0 ? action.frames : createNeutralSequence(28);
      const f = ensureClipFaces(baseFrames);
      const kf = action.keyframes || [0, f.length - 1];
      return {
        frames: f,
        frameIdx: clampIdx(action.frameIdx ?? 0, f.length),
        keyframes: kf,
        past: [],
        future: [],
      };
    }
    case 'PREVIEW_SEQUENCE': {
      return {
        ...state,
        frames: action.frames,
        frameIdx: clampIdx(state.frameIdx, action.frames.length),
      };
    }
    case 'COMMIT_STROKE': {
      const nextKf =
        action.markKeyframeAt !== undefined && !state.keyframes.includes(action.markKeyframeAt)
          ? [...state.keyframes, action.markKeyframeAt]
          : state.keyframes;
      return {
        ...state,
        keyframes: nextKf,
        past: [
          ...state.past,
          {
            frames: action.baselineFrames,
            frameIdx: action.baselineIdx,
            keyframes: action.baselineKeyframes,
            label: action.label,
          },
        ],
        future: [],
      };
    }
    case 'APPLY_MUTATION': {
      const nextFrames = action.nextFrames.length > 0 ? action.nextFrames : state.frames;
      const nextIdx = clampIdx(action.nextIdx ?? state.frameIdx, nextFrames.length);
      let nextKf = action.nextKeyframes ?? state.keyframes;
      if (action.markKeyframe !== undefined && !nextKf.includes(action.markKeyframe)) {
        nextKf = [...nextKf, action.markKeyframe];
      }
      nextKf = nextKf.filter((k) => k >= 0 && k < nextFrames.length);
      return {
        frames: nextFrames,
        frameIdx: nextIdx,
        keyframes: nextKf,
        past: [
          ...state.past,
          {
            frames: cloneFrames(state.frames),
            frameIdx: state.frameIdx,
            keyframes: [...state.keyframes],
            label: action.label,
          },
        ],
        future: [],
      };
    }
    case 'SET_FRAME_IDX': {
      return {
        ...state,
        frameIdx: clampIdx(action.idx, state.frames.length),
      };
    }
    case 'STEP_FRAME_PLAY': {
      const minI = clampIdx(action.minIdx ?? 0, state.frames.length);
      const maxI = clampIdx(action.maxIdx ?? state.frames.length - 1, state.frames.length);
      const lo = Math.min(minI, maxI);
      const hi = Math.max(minI, maxI);
      const next = state.frameIdx + 1;
      if (next > hi || state.frameIdx < lo) {
        if (action.loop) return { ...state, frameIdx: lo };
        action.onStopPlay();
        return { ...state, frameIdx: hi };
      }
      return { ...state, frameIdx: next };
    }
    case 'TOGGLE_KEYFRAME': {
      const exists = state.keyframes.includes(action.idx);
      const nextKf = exists
        ? state.keyframes.filter((k) => k !== action.idx)
        : [...state.keyframes, action.idx].sort((a, b) => a - b);
      return {
        ...state,
        keyframes: nextKf,
      };
    }
    case 'TOGGLE_KEYFRAMES_BATCH': {
      const valid = action.indices.filter((i) => i >= 0 && i < state.frames.length);
      if (valid.length === 0) return state;
      const kfSet = new Set(state.keyframes);
      const allMarked = valid.every((i) => kfSet.has(i));
      if (allMarked) {
        for (const i of valid) kfSet.delete(i);
      } else {
        for (const i of valid) kfSet.add(i);
      }
      return {
        ...state,
        keyframes: Array.from(kfSet).sort((a, b) => a - b),
      };
    }
    case 'UNDO': {
      if (state.past.length === 0) return state;
      const prevEntry = state.past[state.past.length - 1];
      const currentSnapshot: HistoryEntry = {
        frames: cloneFrames(state.frames),
        frameIdx: state.frameIdx,
        keyframes: [...state.keyframes],
        label: prevEntry.label,
      };
      return {
        frames: cloneFrames(prevEntry.frames),
        frameIdx: clampIdx(prevEntry.frameIdx, prevEntry.frames.length),
        keyframes: [...prevEntry.keyframes],
        past: state.past.slice(0, -1),
        future: [currentSnapshot, ...state.future],
      };
    }
    case 'REDO': {
      if (state.future.length === 0) return state;
      const nextEntry = state.future[0];
      const currentSnapshot: HistoryEntry = {
        frames: cloneFrames(state.frames),
        frameIdx: state.frameIdx,
        keyframes: [...state.keyframes],
        label: nextEntry.label,
      };
      return {
        frames: cloneFrames(nextEntry.frames),
        frameIdx: clampIdx(nextEntry.frameIdx, nextEntry.frames.length),
        keyframes: [...nextEntry.keyframes],
        past: [...state.past, currentSnapshot],
        future: state.future.slice(1),
      };
    }
  }
}

const StudioPage: React.FC<StudioPageProps> = ({
  user,
  initialWord = null,
  initialLang = 'fsl',
  reviewEditId = null,
  onConsumedInitial,
  onOpenAuth,
  onTestInTranslator,
}) => {
  const toast = useToast();

  // Do NOT default-load "you" on bare Studio launch; stay clean unless explicitly prefilled
  const [word, setWord] = useState<string>(initialWord || '');
  const [lang, setLang] = useState<'fsl' | 'asl'>(initialLang || 'fsl');
  const [saveLang, setSaveLang] = useState<'fsl' | 'asl'>(initialLang || 'fsl');
  const [sourceType, setSourceType] = useState<'manual' | 'video_import' | 'webcam' | 'blank'>('blank');
  const [notes, setNotes] = useState<string>('');
  const [refVideoUrl, setRefVideoUrl] = useState<string | null>(
    initialWord ? `/videos/${encodeURIComponent(initialWord)}.mp4` : null,
  );
  const [showRefPip, setShowRefPip] = useState<boolean>(false);

  const [tlState, dispatch] = useReducer(timelineReducer, undefined, () => {
    const seed = createNeutralSequence(28);
    return {
      frames: seed,
      frameIdx: 0,
      keyframes: [0, seed.length - 1],
      past: [],
      future: [],
    };
  });

  const { frames, frameIdx, keyframes, past, future } = tlState;
  const safeIdx = clampIdx(frameIdx, frames.length);
  const currentFrame = frames[safeIdx] || createNeutralPoseFrame();
  const keyframeSet = useMemo(() => new Set(keyframes), [keyframes]);

  const [tweenAnchorA, setTweenAnchorA] = useState<number>(0);
  const [tweenAnchorB, setTweenAnchorB] = useState<number>(27);
  const [copiedPose, setCopiedPose] = useState<PoseFrame | null>(null);

  // Multi-frame dopesheet selection (Shift+Click range, Ctrl/Cmd+Click toggle)
  const [selectedFrames, setSelectedFrames] = useState<number[]>([0]);
  const [frameAnchorIdx, setFrameAnchorIdx] = useState<number>(0);
  const validSelectedFrames = useMemo(() => {
    const clean = selectedFrames.filter((i) => i >= 0 && i < frames.length);
    return clean.length > 0 ? clean : [safeIdx];
  }, [selectedFrames, frames.length, safeIdx]);
  const selectedFrameSet = useMemo(() => new Set(validSelectedFrames), [validSelectedFrames]);

  // Edit scope: defaults to 'single' (1 Frame) so editing a frame NEVER alters other frames unless user picks Smooth/Selected/Range/All
  const [editScope, setEditScope] = useState<FrameEditScope>('single');
  const [featherRadius, setFeatherRadius] = useState<number>(6);

  // Selected fingers for multi-finger batch editing in Hands tab
  const [selectedFingers, setSelectedFingers] = useState<Set<number>>(() => new Set([1, 2, 3, 4]));
  const [handDraft, setHandDraft] = useState<HandControlsState | null>(null);
  const [faceDraft, setFaceDraft] = useState<FaceControlsState | null>(null);

  // Stroke baseline capture so interactive 3D gizmos & range sliders undo cleanly in 1 step
  const strokeRef = useRef<{
    baselineFrames: PoseFrame[];
    baselineIdx: number;
    baselineKeyframes: number[];
    baseFrame: PoseFrame;
    label: string;
  } | null>(null);

  // Transport & playback controls
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loopPlay, setLoopPlay] = useState<boolean>(true);
  const [loopRangeOnly, setLoopRangeOnly] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [bakeSpeed, setBakeSpeed] = useState<number>(1.0);
  const [tweenEasing, setTweenEasing] = useState<TweenEasingMode>('easeInOut');
  const baseFps = 24;

  // Viewport & gizmo tools
  const [viewMode, setViewMode] = useState<'3d' | 'split' | 'split_sep' | '2d' | '2d_sep'>('3d');
  const [gizmoTool, setGizmoTool] = useState<GizmoTool>('translate');
  const [gizmoSpace, setGizmoSpace] = useState<'world' | 'local'>('world');
  const [snapEnabled, setSnapEnabled] = useState<boolean>(false);
  const [selectedJoints, setSelectedJoints] = useState<StudioJointId[]>(['R_WRIST']);
  const [multiSelectJoints, setMultiSelectJoints] = useState<boolean>(false);
  const [mirrorSymmetry, setMirrorSymmetry] = useState<boolean>(true);
  const [showRig, setShowRig] = useState<boolean>(true);
  const [autoElbowIk, setAutoElbowIk] = useState<boolean>(true);
  const [unlockLimits, setUnlockLimits] = useState<boolean>(false);
  const [onionSkin, setOnionSkin] = useState<boolean>(true);

  // Inspector controls
  const [inspectorTab, setInspectorTab] = useState<'hand' | 'transform' | 'face' | 'clip'>('hand');
  const [handTarget, setHandTarget] = useState<HandTargetMode>('right');
  const [refreshFromVideo, setRefreshFromVideo] = useState<boolean>(false);
  const [lookupMode, setLookupMode] = useState<'mixed' | 'pure'>('mixed');
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const primaryJoint: StudioJointId | null = selectedJoints[0] ?? null;
  const targetHandSides: HandSide[] = useMemo(
    () => (handTarget === 'both' ? ['right', 'left'] : [handTarget]),
    [handTarget],
  );
  const selectedJointsLabel = useMemo(() => {
    if (selectedJoints.length === 0) return 'None';
    if (selectedJoints.length <= 2) return selectedJoints.join(' + ');
    return `${selectedJoints.length} joints (${selectedJoints[0]}…)`;
  }, [selectedJoints]);

  const [tourOpen, setTourOpen] = useState(false);

  // Submission / review modals
  const [loadingWord, setLoadingWord] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [activeReviewEdit, setActiveReviewEdit] = useState<any | null>(null);
  const [reviewNotes, setReviewNotes] = useState<string>('');
  const [reviewLang, setReviewLang] = useState<'fsl' | 'asl'>('fsl');
  const [pendingReviewCount, setPendingReviewCount] = useState<number>(0);
  const [queueModalOpen, setQueueModalOpen] = useState<boolean>(false);
  const [queueRows, setQueueRows] = useState<any[]>([]);

  // Import video modal
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [importFps, setImportFps] = useState<number>(24);
  const [importProgress, setImportProgress] = useState<{ active: boolean; pct: number; frames: number; error: string }>({
    active: false,
    pct: 0,
    frames: 0,
    error: '',
  });
  const importAbortRef = useRef<AbortController | null>(null);

  // Webcam record modal
  const [webcamModalOpen, setWebcamModalOpen] = useState<boolean>(false);
  const [webcamStatus, setWebcamStatus] = useState<'idle' | 'loading' | 'ready' | 'countdown' | 'recording' | 'error'>('idle');
  const [webcamError, setWebcamError] = useState<string>('');
  const [countdownNum, setCountdownNum] = useState<number>(0);
  const [recordedFrames, setRecordedFrames] = useState<PoseFrame[]>([]);
  const webcamVideoRef = useRef<HTMLVideoElement>(null);
  const webcamCanvasRef = useRef<HTMLCanvasElement>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const webcamHolisticRef = useRef<any>(null);
  const webcamRafRef = useRef<number | null>(null);
  const webcamRecordingRef = useRef<boolean>(false);
  const webcamProcessingRef = useRef<boolean>(false);
  const webcamLatestResultsRef = useRef<any>(null);

  // Clear local slider drafts whenever frame index or target hand changes
  useEffect(() => {
    setHandDraft(null);
    setFaceDraft(null);
  }, [safeIdx, handTarget]);

  const handleSelectJoint = useCallback(
    (joint: StudioJointId | null, forceMultiToggle?: boolean) => {
      const toggleMode = Boolean(forceMultiToggle || multiSelectJoints);
      if (!joint) {
        if (!toggleMode) setSelectedJoints([]);
        return;
      }
      setSelectedJoints((prev) => {
        if (!toggleMode) return [joint];
        return prev.includes(joint) ? prev.filter((id) => id !== joint) : [...prev, joint];
      });
    },
    [multiSelectJoints],
  );

  const selectJointGroup = useCallback((group: StudioJointId[], handMode?: HandTargetMode) => {
    setSelectedJoints(group);
    if (handMode) setHandTarget(handMode);
  }, []);

  const beginStroke = useCallback(
    (label: string) => {
      if (strokeRef.current) return;
      strokeRef.current = {
        baselineFrames: cloneFrames(frames),
        baselineIdx: safeIdx,
        baselineKeyframes: [...keyframes],
        baseFrame: cloneFrame(currentFrame),
        label,
      };
    },
    [frames, safeIdx, keyframes, currentFrame],
  );

  const endStroke = useCallback(() => {
    const s = strokeRef.current;
    if (!s) return;
    strokeRef.current = null;
    dispatch({
      type: 'COMMIT_STROKE',
      baselineFrames: s.baselineFrames,
      baselineIdx: s.baselineIdx,
      baselineKeyframes: s.baselineKeyframes,
      label: s.label,
      markKeyframeAt: s.baselineIdx,
    });
  }, []);

  // Ensure slider/canvas pointer releases anywhere on the window close open strokes cleanly
  useEffect(() => {
    const finishAnyStroke = () => {
      if (strokeRef.current) endStroke();
    };
    window.addEventListener('pointerup', finishAnyStroke);
    window.addEventListener('pointercancel', finishAnyStroke);
    return () => {
      window.removeEventListener('pointerup', finishAnyStroke);
      window.removeEventListener('pointercancel', finishAnyStroke);
    };
  }, [endStroke]);

  /** Propagates a live edit of `currentFrame` cleanly across the active `editScope`. */
  const handleLiveFrameEdit = useCallback(
    (updatedCurrentFrame: PoseFrame) => {
      const weights = computeScopeWeights(frames.length, safeIdx, editScope, tweenAnchorA, tweenAnchorB, featherRadius, validSelectedFrames);
      const s = strokeRef.current;
      if (s) {
        const propagated = applyWeightedDeltaToSequence(s.baselineFrames, s.baseFrame, updatedCurrentFrame, weights);
        dispatch({ type: 'PREVIEW_SEQUENCE', frames: propagated });
      } else {
        const nextFrames = applyWeightedDeltaToSequence(frames, currentFrame, updatedCurrentFrame, weights);
        dispatch({
          type: 'APPLY_MUTATION',
          nextFrames,
          markKeyframe: safeIdx,
          label: `Edit ${selectedJointsLabel}`,
        });
      }
    },
    [frames, safeIdx, editScope, tweenAnchorA, tweenAnchorB, featherRadius, validSelectedFrames, currentFrame, selectedJointsLabel],
  );

  /** Atomic multi-frame or single-frame transformation with clean 1-step Undo entry. */
  const applyScopedUpdater = useCallback(
    (label: string, updater: (frame: PoseFrame, weight: number, idx: number) => PoseFrame) => {
      if (strokeRef.current) endStroke();
      const weights = computeScopeWeights(frames.length, safeIdx, editScope, tweenAnchorA, tweenAnchorB, featherRadius, validSelectedFrames);
      const nextFrames = frames.map((orig, i) => {
        const w = weights[i] ?? 0;
        if (w <= 1e-4) return orig;
        return updater(orig, w, i);
      });
      dispatch({
        type: 'APPLY_MUTATION',
        nextFrames,
        markKeyframe: safeIdx,
        label,
      });
    },
    [frames, safeIdx, editScope, tweenAnchorA, tweenAnchorB, featherRadius, validSelectedFrames, endStroke],
  );

  // Load skeleton for a word or multi-word phrase from VM2
  const loadWordSkeleton = useCallback(
    async (
      targetWord: string,
      targetLang: 'fsl' | 'asl' = lang,
      forceRefresh = refreshFromVideo,
      modeOverride: 'mixed' | 'pure' = lookupMode,
    ) => {
      const clean = targetWord.trim().toLowerCase();
      if (!clean) {
        toast.info('Type a word or pick a preset chip first.');
        return;
      }
      strokeRef.current = null;
      setLoadingWord(true);
      setIsPlaying(false);
      setActiveReviewEdit(null);
      try {
        const refreshParam = forceRefresh ? '&refresh=1' : '';
        const res = await fetch(`${VM_API}/skeleton/${targetLang}/${encodeURIComponent(clean)}?mode=${modeOverride}${refreshParam}`);
        const data = await res.json().catch(() => null);
        if (res.ok && Array.isArray(data?.frames) && data.frames.length > 0) {
          const loadedLang: 'fsl' | 'asl' = data.lang === 'asl' ? 'asl' : 'fsl';
          setWord(data.word || clean);
          setLang(loadedLang);
          setSaveLang(loadedLang);
          dispatch({
            type: 'LOAD_CLIP',
            frames: data.frames,
            frameIdx: 0,
            keyframes: [0, data.frames.length - 1],
          });
          setTweenAnchorA(0);
          setTweenAnchorB(data.frames.length - 1);
          setSelectedFrames([0]);
          setFrameAnchorIdx(0);
          setEditScope((prev) => (prev === 'selected' ? 'single' : prev));
          setSourceType('manual');
          setRefVideoUrl(resolveStudioMediaUrl(data, clean, loadedLang));
          const note = data.source === 'phrase_combined' ? ' • full phrase' : data.source === 'video_reextracted' ? ' • refreshed MP4' : '';
          toast.success(`Loaded ${loadedLang.toUpperCase()} "${data.word || clean}" (${data.frames.length} frames${note})`);
        } else {
          toast.info(`No ${modeOverride === 'pure' ? targetLang.toUpperCase() + ' ' : ''}skeleton yet for "${clean}". Ready on neutral rig so you can author or record it.`);
          const fresh = createNeutralSequence(28);
          setWord(clean);
          setLang(targetLang);
          setSaveLang(targetLang);
          dispatch({
            type: 'LOAD_CLIP',
            frames: fresh,
            frameIdx: 0,
            keyframes: [0, fresh.length - 1],
          });
          setTweenAnchorA(0);
          setTweenAnchorB(fresh.length - 1);
          setSelectedFrames([0]);
          setFrameAnchorIdx(0);
          setSourceType('blank');
          setRefVideoUrl(`${VM_API}/videos/${targetLang}/${encodeURIComponent(clean)}.mp4`);
        }
      } catch {
        toast.error('Could not reach sign API. Initialized clean neutral rig.');
      } finally {
        setLoadingWord(false);
      }
    },
    [lang, lookupMode, refreshFromVideo, toast],
  );

  // Load volunteer submission for Admin Review
  const loadEditSubmission = useCallback(
    async (editId: number) => {
      if (!user) return;
      setLoadingWord(true);
      setIsPlaying(false);
      try {
        const uid = user.userId || user.id;
        const res = await fetch(`${LOCAL_API}/studio/edit/${editId}`, {
          headers: { 'x-user-id': String(uid) },
        });
        const data = await res.json();
        if (res.ok && data?.success && data.edit?.frames?.length > 0) {
          const e = data.edit;
          setActiveReviewEdit(e);
          setReviewNotes(e.reviewNotes || '');
          const eLang: 'fsl' | 'asl' = e.lang === 'asl' ? 'asl' : 'fsl';
          setWord(e.word);
          setLang(eLang);
          setSaveLang(eLang);
          setReviewLang(eLang);
          setNotes(e.notes || '');
          setSourceType(e.sourceType || 'manual');
          dispatch({
            type: 'LOAD_CLIP',
            frames: e.frames,
            frameIdx: 0,
            keyframes: [0, e.frames.length - 1],
          });
          setTweenAnchorA(0);
          setTweenAnchorB(e.frames.length - 1);
          setSelectedFrames([0]);
          setFrameAnchorIdx(0);
          setRefVideoUrl(`/videos/${encodeURIComponent(e.word)}.mp4`);
          setQueueModalOpen(false);
          toast.info(`Inspecting edit #${e.id} by ${e.username} for "${e.word}"`);
        } else {
          toast.error(data?.message || 'Failed to load animation submission.');
        }
      } catch {
        toast.error('Could not load submission.');
      } finally {
        setLoadingWord(false);
      }
    },
    [toast, user],
  );

  const loadAdminQueue = useCallback(async () => {
    if (!user?.isAdmin) return;
    try {
      const uid = user.userId || user.id;
      const res = await fetch(`${LOCAL_API}/studio/queue`, {
        headers: { 'x-user-id': String(uid) },
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data?.edits)) {
        setQueueRows(data.edits);
        setPendingReviewCount(data.edits.filter((r: any) => r.status === 'PENDING').length);
      }
    } catch {
      /* ignore */
    }
  }, [user]);

  const loadedInitialRef = useRef<string | null>(null);
  useEffect(() => {
    const sig = reviewEditId ? `edit:${reviewEditId}` : initialWord ? `word:${initialWord}:${initialLang}` : 'blank';
    if (loadedInitialRef.current === sig) return;
    loadedInitialRef.current = sig;

    if (reviewEditId && user) {
      loadEditSubmission(reviewEditId);
    } else if (initialWord) {
      loadWordSkeleton(initialWord, initialLang);
    }
    onConsumedInitial?.();
  }, [reviewEditId, initialWord, initialLang, user, loadEditSubmission, loadWordSkeleton, onConsumedInitial]);

  useEffect(() => {
    if (user?.isAdmin) loadAdminQueue();
  }, [user, loadAdminQueue]);

  // Animation playback loop
  useEffect(() => {
    if (!isPlaying || frames.length <= 1) return;
    const intervalMs = Math.max(12, 1000 / (baseFps * playbackSpeed));
    const timer = window.setInterval(() => {
      dispatch({
        type: 'STEP_FRAME_PLAY',
        loop: loopPlay,
        minIdx: loopRangeOnly ? tweenAnchorA : undefined,
        maxIdx: loopRangeOnly ? tweenAnchorB : undefined,
        onStopPlay: () => setIsPlaying(false),
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, frames.length, playbackSpeed, loopPlay, loopRangeOnly, tweenAnchorA, tweenAnchorB]);

  // Blender-like Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (importModalOpen || webcamModalOpen || queueModalOpen) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'REDO' : 'UNDO' });
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        dispatch({ type: 'REDO' });
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedFrames(frames.map((_, i) => i));
        setFrameAnchorIdx(0);
        setEditScope('selected');
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (strokeRef.current) endStroke();
        setIsPlaying(false);
        const target = Math.min(Math.max(0, frames.length - 1), safeIdx + 1);
        dispatch({ type: 'SET_FRAME_IDX', idx: target });
        if (e.shiftKey) {
          const lo = Math.min(frameAnchorIdx, target);
          const hi = Math.max(frameAnchorIdx, target);
          const range = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
          setSelectedFrames(range);
          if (range.length >= 2) setEditScope('selected');
        } else {
          setSelectedFrames([target]);
          setFrameAnchorIdx(target);
          setEditScope((prev) => (prev === 'selected' ? 'single' : prev));
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (strokeRef.current) endStroke();
        setIsPlaying(false);
        const target = Math.max(0, safeIdx - 1);
        dispatch({ type: 'SET_FRAME_IDX', idx: target });
        if (e.shiftKey) {
          const lo = Math.min(frameAnchorIdx, target);
          const hi = Math.max(frameAnchorIdx, target);
          const range = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
          setSelectedFrames(range);
          if (range.length >= 2) setEditScope('selected');
        } else {
          setSelectedFrames([target]);
          setFrameAnchorIdx(target);
          setEditScope((prev) => (prev === 'selected' ? 'single' : prev));
        }
      } else if (e.key.toLowerCase() === 'g') {
        setGizmoTool('translate');
      } else if (e.key.toLowerCase() === 'r') {
        setGizmoTool('rotate');
      } else if (e.key.toLowerCase() === 's') {
        setGizmoTool('scale');
      } else if (e.key.toLowerCase() === 'v') {
        setGizmoTool('select');
      } else if (e.key.toLowerCase() === 'o') {
        setEditScope((prev) => (prev === 'feather' ? 'single' : 'feather'));
      } else if (e.key.toLowerCase() === 'k') {
        if (validSelectedFrames.length > 1) {
          dispatch({ type: 'TOGGLE_KEYFRAMES_BATCH', indices: validSelectedFrames });
        } else {
          dispatch({ type: 'TOGGLE_KEYFRAME', idx: safeIdx });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [safeIdx, frames, frameAnchorIdx, validSelectedFrames, importModalOpen, webcamModalOpen, queueModalOpen]);

  // Live extracted controls + interactive pointer drag drafts (eliminates slider snap-back!)
  const inspectHandSide: HandSide = useMemo(() => {
    if (handTarget === 'left') return 'left';
    if (handTarget === 'right') return 'right';
    const hasRight = Array.isArray(currentFrame.right_hand) && currentFrame.right_hand.length >= 21;
    const hasLeft = Array.isArray(currentFrame.left_hand) && currentFrame.left_hand.length >= 21;
    return !hasRight && hasLeft ? 'left' : 'right';
  }, [handTarget, currentFrame.right_hand, currentFrame.left_hand]);

  const extractedHandCtrls = useMemo(
    () => extractHandControls(currentFrame, inspectHandSide),
    [currentFrame, inspectHandSide],
  );
  const handCtrls = handDraft || extractedHandCtrls;

  const extractedFaceCtrls = useMemo(() => extractFaceControls(currentFrame), [currentFrame]);
  const faceCtrls = faceDraft || extractedFaceCtrls;

  useEffect(() => {
    if (selectedJoints.length === 0) return;
    const hasL = selectedJoints.some((j) => j === 'L_WRIST' || j === 'L_ELBOW' || j === 'L_SHOULDER');
    const hasR = selectedJoints.some((j) => j === 'R_WRIST' || j === 'R_ELBOW' || j === 'R_SHOULDER');
    if (hasL && hasR) {
      setHandTarget('both');
    } else if (hasL) {
      setHandTarget('left');
    } else if (hasR) {
      setHandTarget('right');
    } else if (selectedJoints.length === 1 && selectedJoints[0] === 'HEAD') {
      setInspectorTab('face');
    }
  }, [selectedJoints]);

  // Smooth live preview updater for Hand sliders (supports Right, Left, or Both Hands simultaneously)
  const previewHandCtrlsLive = (
    nextCtrls: HandControlsState,
    strokeLabel: string,
    patch?: { fingerIndices?: number[]; patchScale?: boolean },
  ) => {
    setHandDraft(nextCtrls);
    const baseState = strokeRef.current;
    const refFrames = baseState ? baseState.baselineFrames : frames;
    const weights = computeScopeWeights(refFrames.length, safeIdx, editScope, tweenAnchorA, tweenAnchorB, featherRadius, validSelectedFrames);
    const partialSet = patch?.fingerIndices ? new Set(patch.fingerIndices) : null;

    const applySideWithWeight = (src: PoseFrame, side: HandSide, w: number): PoseFrame => {
      if (!partialSet && !patch?.patchScale && (w >= 0.98 || editScope === 'selected' || editScope === 'range' || editScope === 'all')) {
        return applyHandControls(src, side, nextCtrls);
      }
      const origC = extractHandControls(src, side);
      const effScale =
        !partialSet || patch?.patchScale ? origC.scale + (nextCtrls.scale - origC.scale) * w : origC.scale;
      const blended: HandControlsState = {
        detected: true,
        scale: effScale,
        fingers: origC.fingers.map((fp, idx) => {
          if (partialSet && !partialSet.has(idx)) return { ...fp };
          return {
            curl: fp.curl + (nextCtrls.fingers[idx].curl - fp.curl) * w,
            splay: fp.splay + (nextCtrls.fingers[idx].splay - fp.splay) * w,
          };
        }) as HandControlsState['fingers'],
      };
      return applyHandControls(src, side, blended);
    };

    const updatedFrames = refFrames.map((orig, i) => {
      const w = weights[i] ?? 0;
      if (w <= 1e-4) return orig;
      let nextFrame = orig;
      for (const side of targetHandSides) {
        nextFrame = applySideWithWeight(nextFrame, side, w);
      }
      return nextFrame;
    });

    if (!strokeRef.current) beginStroke(strokeLabel);
    dispatch({ type: 'PREVIEW_SEQUENCE', frames: updatedFrames });
  };

  const previewFaceCtrlsLive = (nextFace: FaceControlsState, strokeLabel: string) => {
    setFaceDraft(nextFace);
    const baseState = strokeRef.current;
    const refFrames = baseState ? baseState.baselineFrames : frames;
    const weights = computeScopeWeights(refFrames.length, safeIdx, editScope, tweenAnchorA, tweenAnchorB, featherRadius, validSelectedFrames);

    const updatedFrames = refFrames.map((orig, i) => {
      const w = weights[i] ?? 0;
      if (w <= 1e-4) return orig;
      if (w >= 0.98 || editScope === 'selected' || editScope === 'range' || editScope === 'all') {
        return applyFaceControls(orig, nextFace);
      }
      const origF = extractFaceControls(orig);
      return applyFaceControls(orig, {
        hasFace: true,
        headYaw: origF.headYaw + (nextFace.headYaw - origF.headYaw) * w,
        headPitch: origF.headPitch + (nextFace.headPitch - origF.headPitch) * w,
        headRoll: origF.headRoll + (nextFace.headRoll - origF.headRoll) * w,
        smile: origF.smile + (nextFace.smile - origF.smile) * w,
        jawOpen: origF.jawOpen + (nextFace.jawOpen - origF.jawOpen) * w,
        browUp: origF.browUp + (nextFace.browUp - origF.browUp) * w,
      });
    });

    if (!strokeRef.current) beginStroke(strokeLabel);
    dispatch({ type: 'PREVIEW_SEQUENCE', frames: updatedFrames });
  };

  // Computed group average for selected fingers
  const groupCurlAvg = useMemo(() => {
    const arr = Array.from(selectedFingers);
    if (arr.length === 0) return 0;
    const sum = arr.reduce((acc, idx) => acc + (handCtrls.fingers[idx]?.curl ?? 0), 0);
    return sum / arr.length;
  }, [selectedFingers, handCtrls.fingers]);

  const groupSplayAvg = useMemo(() => {
    const arr = Array.from(selectedFingers);
    if (arr.length === 0) return 0;
    const sum = arr.reduce((acc, idx) => acc + (handCtrls.fingers[idx]?.splay ?? 0), 0);
    return sum / arr.length;
  }, [selectedFingers, handCtrls.fingers]);

  // Timeline & multi-frame Shift/Ctrl selection ops
  const handleFrameCellClick = (
    idx: number,
    mod?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
  ) => {
    if (strokeRef.current) endStroke();
    setIsPlaying(false);
    const shift = Boolean(mod?.shiftKey);
    const ctrl = Boolean(mod?.ctrlKey || mod?.metaKey);

    if (shift && ctrl) {
      const lo = Math.min(frameAnchorIdx, idx);
      const hi = Math.max(frameAnchorIdx, idx);
      const merged = new Set(validSelectedFrames);
      for (let i = lo; i <= hi; i++) merged.add(i);
      const nextSel = Array.from(merged).sort((a, b) => a - b);
      setSelectedFrames(nextSel);
      dispatch({ type: 'SET_FRAME_IDX', idx });
      if (nextSel.length >= 2) setEditScope('selected');
      return;
    }

    if (shift) {
      const lo = Math.min(frameAnchorIdx, idx);
      const hi = Math.max(frameAnchorIdx, idx);
      const nextSel = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
      setSelectedFrames(nextSel);
      dispatch({ type: 'SET_FRAME_IDX', idx });
      if (nextSel.length >= 2) setEditScope('selected');
      return;
    }

    if (ctrl) {
      const exists = selectedFrameSet.has(idx);
      if (exists) {
        if (validSelectedFrames.length <= 1) {
          dispatch({ type: 'SET_FRAME_IDX', idx });
          return;
        }
        const nextSel = validSelectedFrames.filter((f) => f !== idx);
        setSelectedFrames(nextSel);
        if (safeIdx === idx) {
          dispatch({ type: 'SET_FRAME_IDX', idx: nextSel[nextSel.length - 1] });
        }
        if (nextSel.length === 1) {
          setFrameAnchorIdx(nextSel[0]);
          setEditScope((prev) => (prev === 'selected' ? 'single' : prev));
        }
      } else {
        const nextSel = [...validSelectedFrames, idx].sort((a, b) => a - b);
        setSelectedFrames(nextSel);
        setFrameAnchorIdx(idx);
        dispatch({ type: 'SET_FRAME_IDX', idx });
        if (nextSel.length >= 2) setEditScope('selected');
      }
      return;
    }

    // Plain click: select only this 1 frame and exit temporary multi-frame 'selected' mode cleanly
    setSelectedFrames([idx]);
    setFrameAnchorIdx(idx);
    if (editScope === 'selected') setEditScope('single');
    dispatch({ type: 'SET_FRAME_IDX', idx });
  };

  const insertFrameAfter = () => {
    const next = frames.slice();
    next.splice(safeIdx + 1, 0, cloneFrame(currentFrame));
    dispatch({
      type: 'APPLY_MUTATION',
      nextFrames: next,
      nextIdx: safeIdx + 1,
      markKeyframe: safeIdx + 1,
      label: 'Duplicate frame',
    });
    setSelectedFrames([safeIdx + 1]);
    setFrameAnchorIdx(safeIdx + 1);
  };

  const deleteSelectedFrames = () => {
    const targets =
      validSelectedFrames.length > 1 || editScope === 'selected' ? validSelectedFrames : [safeIdx];
    const targetSet = new Set(targets);
    const remaining = frames.length - targetSet.size;
    if (remaining < 2) {
      toast.info('Animation must keep at least 2 frames.');
      return;
    }
    const next = frames.filter((_, i) => !targetSet.has(i));
    const fallbackIdx = Math.min(targets[0] ?? safeIdx, next.length - 1);
    dispatch({
      type: 'APPLY_MUTATION',
      nextFrames: next,
      nextIdx: fallbackIdx,
      label: targetSet.size > 1 ? `Delete ${targetSet.size} frames` : 'Delete frame',
    });
    setSelectedFrames([fallbackIdx]);
    setFrameAnchorIdx(fallbackIdx);
    if (targetSet.size > 1) toast.info(`Deleted ${targetSet.size} selected frames.`);
  };

  const handleTweenRange = (easing: TweenEasingMode = tweenEasing) => {
    const a = Math.min(tweenAnchorA, tweenAnchorB);
    const b = Math.max(tweenAnchorA, tweenAnchorB);
    if (b - a < 2) {
      toast.info('Pick Anchor A and Anchor B at least 2 frames apart to tween.');
      return;
    }
    dispatch({
      type: 'APPLY_MUTATION',
      nextFrames: interpolateRange(frames, a, b, easing),
      label: `Tween ${a + 1}→${b + 1}`,
    });
    toast.success(`Interpolated frames ${a + 1} → ${b + 1} (${easing})`);
  };

  const handleTweenAllKeyframes = () => {
    if (keyframes.length < 2) {
      toast.info('Mark at least 2 keyframes (K) first.');
      return;
    }
    dispatch({
      type: 'APPLY_MUTATION',
      nextFrames: tweenAllMarkedKeyframes(frames, keyframes, tweenEasing),
      label: 'Tween all keyframes',
    });
    toast.success(`Blended transitions between all marked keyframes (${tweenEasing}).`);
  };

  const handleTrimToAnchors = () => {
    const a = clampIdx(Math.min(tweenAnchorA, tweenAnchorB), frames.length);
    const b = clampIdx(Math.max(tweenAnchorA, tweenAnchorB), frames.length);
    if (b - a < 2) {
      toast.info('Select a valid range (A < B) before trimming.');
      return;
    }
    const sliced = cloneFrames(frames.slice(a, b + 1));
    dispatch({
      type: 'APPLY_MUTATION',
      nextFrames: sliced,
      nextIdx: 0,
      nextKeyframes: [0, sliced.length - 1],
      label: 'Trim timeline',
    });
    setTweenAnchorA(0);
    setTweenAnchorB(sliced.length - 1);
    setSelectedFrames([0]);
    setFrameAnchorIdx(0);
    toast.success(`Trimmed clip to ${sliced.length} frames.`);
  };

  // Submission & Admin review handlers
  const handleSubmitForReview = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    const cleanWord = word.trim().toLowerCase();
    if (!cleanWord) {
      toast.error('Enter a target word name in the top box before submitting.');
      return;
    }
    setSubmitting(true);
    try {
      const uid = user.userId || user.id;
      const res = await fetch(`${LOCAL_API}/studio/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': String(uid),
        },
        body: JSON.stringify({
          userId: uid,
          word: cleanWord,
          lang: saveLang,
          sourceType,
          notes,
          speedScale: bakeSpeed,
          frames,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        toast.success(`Submitted "${cleanWord}" as ${saveLang.toUpperCase()} (${data.frameCount} frames) for admin review.`);
        if (user.isAdmin) loadAdminQueue();
      } else {
        toast.error(data?.message || 'Submission failed.');
      }
    } catch {
      toast.error('Could not submit animation edit.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDirectAdminPush = async () => {
    if (!user?.isAdmin) return;
    const cleanWord = word.trim().toLowerCase();
    if (!cleanWord) {
      toast.error('Enter a target word name before pushing.');
      return;
    }
    setSubmitting(true);
    try {
      const uid = user.userId || user.id;
      const res = await fetch(`${LOCAL_API}/studio/direct-push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': String(uid),
        },
        body: JSON.stringify({
          adminUserId: uid,
          word: cleanWord,
          lang: saveLang,
          sourceType,
          notes,
          speedScale: bakeSpeed,
          frames,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        toast.success(`Pushed live override for "${cleanWord}" (${saveLang.toUpperCase()})!`);
        loadAdminQueue();
      } else {
        toast.error(data?.message || 'Live push failed.');
      }
    } catch {
      toast.error('Could not reach backend server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewDecision = async (action: 'APPROVE' | 'REJECT') => {
    if (!user?.isAdmin || !activeReviewEdit) return;
    setSubmitting(true);
    try {
      const uid = user.userId || user.id;
      const res = await fetch(`${LOCAL_API}/studio/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': String(uid),
        },
        body: JSON.stringify({
          adminUserId: uid,
          id: activeReviewEdit.id,
          action,
          lang: reviewLang,
          reviewNotes,
          frames: action === 'APPROVE' ? frames : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        toast.success(
          action === 'APPROVE'
            ? `Approved & pushed live fix for "${activeReviewEdit.word}" (${reviewLang.toUpperCase()})!`
            : `Rejected submission #${activeReviewEdit.id}.`,
        );
        setActiveReviewEdit(null);
        loadAdminQueue();
      } else {
        toast.error(data?.message || 'Review update failed.');
      }
    } catch {
      toast.error('Review update failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(frames, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${word.trim().toLowerCase() || 'custom_sign'}_${saveLang}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      const rawFrames: PoseFrame[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.frames)
          ? parsed.frames
          : [];
      if (rawFrames.length === 0) {
        toast.error('JSON file does not contain any valid pose frames.');
        return;
      }
      strokeRef.current = null;
      const baseMatch = file.name.replace(/\.json$/i, '').match(/^(.+?)_(fsl|asl)$/i);
      if (baseMatch) {
        const nextL = baseMatch[2].toLowerCase() === 'asl' ? 'asl' : 'fsl';
        setWord(baseMatch[1].replace(/_/g, ' '));
        setLang(nextL);
        setSaveLang(nextL);
      } else if (typeof parsed?.word === 'string' && parsed.word.trim()) {
        setWord(parsed.word.trim());
        if (parsed.lang === 'asl' || parsed.lang === 'fsl') {
          setLang(parsed.lang);
          setSaveLang(parsed.lang);
        }
      }
      dispatch({
        type: 'APPLY_MUTATION',
        nextFrames: ensureClipFaces(rawFrames),
        nextIdx: 0,
        nextKeyframes: [0, rawFrames.length - 1],
        label: `Import ${file.name}`,
      });
      setTweenAnchorA(0);
      setTweenAnchorB(rawFrames.length - 1);
      setSelectedFrames([0]);
      setFrameAnchorIdx(0);
      setSourceType('manual');
      toast.success(`Imported ${rawFrames.length} frames from ${file.name}`);
    } catch {
      toast.error('Failed to parse JSON clip file.');
    }
  };

  // Video file upload -> browser MediaPipe Holistic extractor
  const handleVideoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const abortCtrl = new AbortController();
    importAbortRef.current = abortCtrl;
    setImportProgress({ active: true, pct: 0, frames: 0, error: '' });
    try {
      const extracted = await extractFramesFromVideoFile(file, {
        targetFps: importFps,
        maxFrames: 600,
        signal: abortCtrl.signal,
        onProgress: (pct, fCount) => {
          setImportProgress({ active: true, pct, frames: fCount, error: '' });
        },
      });
      const anchored = ensureClipFaces(anchorHandsToWrists(extracted));
      dispatch({
        type: 'APPLY_MUTATION',
        nextFrames: anchored,
        nextIdx: 0,
        nextKeyframes: [0, anchored.length - 1],
        label: 'Import video clip',
      });
      setSourceType('video_import');
      setTweenAnchorA(0);
      setTweenAnchorB(Math.max(1, anchored.length - 1));
      setSelectedFrames([0]);
      setFrameAnchorIdx(0);
      setImportModalOpen(false);
      setImportProgress({ active: false, pct: 100, frames: anchored.length, error: '' });
      toast.success(`Imported ${anchored.length} tracked frames from ${file.name}`);
    } catch (err: any) {
      setImportProgress({
        active: false,
        pct: 0,
        frames: 0,
        error: err?.message || 'Failed to extract landmarks from video.',
      });
    }
  };

  // Webcam capture session
  const stopWebcamSession = useCallback(() => {
    webcamRecordingRef.current = false;
    if (webcamRafRef.current) {
      cancelAnimationFrame(webcamRafRef.current);
      webcamRafRef.current = null;
    }
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
    }
    try {
      webcamHolisticRef.current?.close?.();
    } catch {
      /* ignore */
    }
    webcamHolisticRef.current = null;
    setWebcamStatus('idle');
  }, []);

  const openWebcamModal = async () => {
    setWebcamModalOpen(true);
    setRecordedFrames([]);
    setWebcamError('');
    setWebcamStatus('loading');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      webcamStreamRef.current = stream;

      const holistic = await loadBrowserHolistic(0);
      holistic.onResults((results: any) => {
        webcamLatestResultsRef.current = results;
        webcamProcessingRef.current = false;
        if (webcamRecordingRef.current) {
          const f = resultsToPoseFrame(results);
          if (f.pose && f.pose.length >= 17) {
            setRecordedFrames((prev) => (prev.length < 300 ? [...prev, f] : prev));
          }
        }
      });
      webcamHolisticRef.current = holistic;

      if (webcamVideoRef.current) {
        webcamVideoRef.current.srcObject = stream;
        await webcamVideoRef.current.play();
      }
      setWebcamStatus('ready');

      const pump = () => {
        const v = webcamVideoRef.current;
        const c = webcamCanvasRef.current;
        if (!webcamStreamRef.current || !v || !c) return;
        if (v.readyState >= 2) {
          const ctx = c.getContext('2d');
          if (ctx) {
            ctx.save();
            ctx.clearRect(0, 0, c.width, c.height);
            ctx.translate(c.width, 0);
            ctx.scale(-1, 1);
            ctx.drawImage(v, 0, 0, c.width, c.height);
            ctx.restore();
            if (webcamLatestResultsRef.current) {
              drawHolisticOverlay(ctx, webcamLatestResultsRef.current, true);
            }
          }
          if (webcamHolisticRef.current && !webcamProcessingRef.current) {
            webcamProcessingRef.current = true;
            try {
              webcamHolisticRef.current.send({ image: v });
            } catch {
              webcamProcessingRef.current = false;
            }
          }
        }
        webcamRafRef.current = requestAnimationFrame(pump);
      };
      webcamRafRef.current = requestAnimationFrame(pump);
    } catch (err: any) {
      setWebcamStatus('error');
      setWebcamError(err?.message || 'Camera permission denied or unavailable.');
    }
  };

  useEffect(() => {
    return () => {
      stopWebcamSession();
    };
  }, [stopWebcamSession]);

  const startWebcamRecordingWithCountdown = () => {
    setRecordedFrames([]);
    setWebcamStatus('countdown');
    setCountdownNum(3);
    let left = 3;
    const iv = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        window.clearInterval(iv);
        setCountdownNum(0);
        webcamRecordingRef.current = true;
        setWebcamStatus('recording');
      } else {
        setCountdownNum(left);
      }
    }, 850);
  };

  const applyWebcamRecording = () => {
    if (recordedFrames.length < 3) {
      toast.error('Record at least a few frames with your upper body visible first.');
      return;
    }
    const cleanFrames = ensureClipFaces(anchorHandsToWrists(recordedFrames));
    dispatch({
      type: 'APPLY_MUTATION',
      nextFrames: cleanFrames,
      nextIdx: 0,
      nextKeyframes: [0, cleanFrames.length - 1],
      label: 'Load webcam recording',
    });
    setSourceType('webcam');
    setTweenAnchorA(0);
    setTweenAnchorB(cleanFrames.length - 1);
    setSelectedFrames([0]);
    setFrameAnchorIdx(0);
    stopWebcamSession();
    setWebcamModalOpen(false);
    toast.success(`Loaded ${cleanFrames.length} recorded frames into timeline!`);
  };

  return (
    <div className="bsg-container studio-page">
      {/* Header & Word Bar (Clean — no Admin Publish Mode badge & no forced default word) */}
      <div className="studio-header">
        <div className="studio-title-row">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ fontSize: 'clamp(1.25rem, 2.2vw, 1.65rem)', fontWeight: 600, letterSpacing: '-0.02em' }}>
                3D Pose &amp; Sign Studio
              </h1>
              {activeReviewEdit && (
                <span className="badge badge-amber">
                  Reviewing Edit #{activeReviewEdit.id} ({activeReviewEdit.username})
                </span>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setTourOpen(true)}>
              <Compass size={15} aria-hidden="true" /> Quick guide
            </button>
            {user?.isAdmin && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  loadAdminQueue();
                  setQueueModalOpen(true);
                }}
              >
                <Layers size={14} aria-hidden="true" />
                Review Queue ({pendingReviewCount})
              </button>
            )}
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setImportModalOpen(true)}>
              <Upload size={14} aria-hidden="true" /> Import Video
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={openWebcamModal}>
              <Camera size={14} aria-hidden="true" /> Record Webcam
            </button>
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={handleImportJsonFile}
            />
            <button type="button" className="btn btn-outline btn-sm" onClick={() => jsonInputRef.current?.click()}>
              <Upload size={14} aria-hidden="true" /> Import JSON
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={handleExportJson}>
              <Download size={14} aria-hidden="true" /> Export JSON
            </button>
          </div>
        </div>

        {/* Word Loader & Publish Toolbar */}
        <div className="studio-topbar card">
          <form
            className="studio-word-loader"
            onSubmit={(e) => {
              e.preventDefault();
              loadWordSkeleton(word, lang);
            }}
          >
            <div className="bsg-seg" role="group" aria-label="Sign language dataset">
              <button
                type="button"
                aria-pressed={lang === 'fsl'}
                title="Filipino Sign Language dataset"
                onClick={() => {
                  setLang('fsl');
                  setSaveLang('fsl');
                  if (word.trim() && past.length === 0 && sourceType !== 'blank') {
                    loadWordSkeleton(word, 'fsl', refreshFromVideo, lookupMode);
                  } else if (word.trim()) {
                    toast.info('Dataset set to FSL (your edits stay intact — click Load FSL Sign to replace).');
                  }
                }}
              >
                FSL
              </button>
              <button
                type="button"
                aria-pressed={lang === 'asl'}
                title="American Sign Language dataset"
                onClick={() => {
                  setLang('asl');
                  setSaveLang('asl');
                  if (word.trim() && past.length === 0 && sourceType !== 'blank') {
                    loadWordSkeleton(word, 'asl', refreshFromVideo, lookupMode);
                  } else if (word.trim()) {
                    toast.info('Dataset set to ASL (your edits stay intact — click Load ASL Sign to replace).');
                  }
                }}
              >
                ASL
              </button>
            </div>
            <input
              type="text"
              className="input"
              aria-label="Target sign word"
              placeholder="Enter sign word to load or create…"
              value={word}
              onChange={(e) => setWord(e.target.value)}
              style={{ minWidth: 200, maxWidth: 240 }}
            />
            <button type="submit" className="btn btn-outline btn-sm" disabled={loadingWord}>
              <RefreshCw size={13} className={loadingWord ? 'bsg-spin' : ''} aria-hidden="true" />
              Load {lang.toUpperCase()} Sign
            </button>
            <button
              type="button"
              className={`studio-mini-pill${lookupMode === 'pure' ? ' is-on' : ''}`}
              title={
                lookupMode === 'pure'
                  ? `Pure ${lang.toUpperCase()} only (no fallback to ${lang === 'fsl' ? 'ASL' : 'FSL'})`
                  : 'Mixed mode (falls back across ASL/FSL if missing in chosen language)'
              }
              onClick={() => setLookupMode((m) => (m === 'mixed' ? 'pure' : 'mixed'))}
            >
              {lookupMode === 'pure' ? `Strict ${lang.toUpperCase()}` : 'Mixed L/A'}
            </button>
            <button
              type="button"
              className={`studio-mini-pill${refreshFromVideo ? ' is-on' : ''}`}
              title="When active, Load Sign re-extracts all raw frames directly from the source MP4 video instead of cached JSON"
              onClick={() => setRefreshFromVideo((v) => !v)}
            >
              Fresh MP4
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                const fresh = createNeutralSequence(28);
                dispatch({
                  type: 'APPLY_MUTATION',
                  nextFrames: fresh,
                  nextIdx: 0,
                  nextKeyframes: [0, fresh.length - 1],
                  label: 'Reset to neutral rig',
                });
                setTweenAnchorA(0);
                setTweenAnchorB(fresh.length - 1);
                setSelectedFrames([0]);
                setFrameAnchorIdx(0);
                setSourceType('blank');
                setActiveReviewEdit(null);
                toast.info('Reset to 28-frame neutral timeline.');
              }}
            >
              <Plus size={13} aria-hidden="true" /> Blank Rig
            </button>
          </form>

          <div className="studio-quick-chips" aria-label="Quick sample signs">
            {QUICK_WORDS.map((w) => (
              <button
                key={w}
                type="button"
                className={`bsg-chip${word.trim().toLowerCase() === w ? ' is-active' : ''}`}
                onClick={() => loadWordSkeleton(w, lang)}
              >
                {w}
              </button>
            ))}
          </div>

          <div className="studio-publish-group">
            <div className="studio-save-lang" title="Choose whether to save, submit, push live, or export this sign as FSL or ASL">
              <span className="studio-save-lang__label">Save as</span>
              <div className="bsg-seg" role="group" aria-label="Save target language">
                <button
                  type="button"
                  aria-pressed={saveLang === 'fsl'}
                  onClick={() => setSaveLang('fsl')}
                >
                  FSL
                </button>
                <button
                  type="button"
                  aria-pressed={saveLang === 'asl'}
                  onClick={() => setSaveLang('asl')}
                >
                  ASL
                </button>
              </div>
            </div>
            {onTestInTranslator && word.trim() && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onTestInTranslator(word.trim(), saveLang)}
              >
                <Sparkles size={13} aria-hidden="true" /> Test Live
              </button>
            )}
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={handleSubmitForReview}
              disabled={submitting}
            >
              <Send size={13} aria-hidden="true" /> Submit {saveLang.toUpperCase()}
            </button>
            {user?.isAdmin && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleDirectAdminPush}
                disabled={submitting}
              >
                <Check size={14} aria-hidden="true" /> Push Live ({saveLang.toUpperCase()})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Review Mode Banner */}
      {activeReviewEdit && (
        <div
          className="card"
          style={{
            padding: '10px 14px',
            marginBottom: 10,
            borderColor: 'color-mix(in srgb, var(--amber) 45%, transparent)',
            background: 'var(--amber-soft)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div style={{ display: 'grid', gap: 2 }}>
            <strong style={{ fontSize: 'var(--text-sm)', color: 'var(--fg)' }}>
              Admin Review · #{activeReviewEdit.id} "{activeReviewEdit.word}" ({activeReviewEdit.lang.toUpperCase()}) by {activeReviewEdit.username}
            </strong>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)' }}>
              {activeReviewEdit.notes || 'No submitter notes'} · Source: {activeReviewEdit.sourceType}
            </span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div className="bsg-seg" role="group" aria-label="Review target language">
              <button type="button" aria-pressed={reviewLang === 'fsl'} onClick={() => setReviewLang('fsl')}>
                FSL
              </button>
              <button type="button" aria-pressed={reviewLang === 'asl'} onClick={() => setReviewLang('asl')}>
                ASL
              </button>
            </div>
            <input
              type="text"
              className="input"
              placeholder="Optional review note…"
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              style={{ width: 200, padding: '6px 10px', fontSize: 12 }}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={submitting}
              onClick={() => handleReviewDecision('APPROVE')}
            >
              <Check size={13} aria-hidden="true" /> Approve &amp; Push Live
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={submitting}
              onClick={() => handleReviewDecision('REJECT')}
            >
              <X size={13} aria-hidden="true" /> Reject
            </button>
          </div>
        </div>
      )}

      {/* Main Workbench Grid: Tool Strip + Viewport + Right Inspector */}
      <div className="studio-workbench">
        {/* Left Vertical Mode Toolbar */}
        <aside className="studio-left-tools card" aria-label="Transform tools" data-tour="studio-toolbar">
          <button
            type="button"
            className={`studio-tool-btn${gizmoTool === 'select' ? ' is-active' : ''}`}
            title="Select Joint (V)"
            onClick={() => setGizmoTool('select')}
          >
            <KeyRound size={15} aria-hidden="true" />
            <span>Select</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${gizmoTool === 'translate' ? ' is-active' : ''}`}
            title="Drag / Move Joint (G)"
            onClick={() => setGizmoTool('translate')}
          >
            <Move size={15} aria-hidden="true" />
            <span>Move</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${gizmoTool === 'rotate' ? ' is-active' : ''}`}
            title="Rotate Joint (R)"
            onClick={() => setGizmoTool('rotate')}
          >
            <RotateCw size={15} aria-hidden="true" />
            <span>Rotate</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${gizmoTool === 'scale' ? ' is-active' : ''}`}
            title="Stretch / Scale Limb or Hand (S)"
            onClick={() => setGizmoTool('scale')}
          >
            <Scaling size={15} aria-hidden="true" />
            <span>Stretch</span>
          </button>

          <button
            type="button"
            className="studio-tool-btn"
            title="Toggle Gizmo Axis Space (World vs Local Bone Axes)"
            onClick={() => setGizmoSpace((s) => (s === 'world' ? 'local' : 'world'))}
          >
            <FlipHorizontal2 size={14} aria-hidden="true" />
            <span>{gizmoSpace === 'world' ? 'World' : 'Local'}</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${snapEnabled ? ' is-active' : ''}`}
            title="Snap Rotation (15° steps) and Move (2cm)"
            onClick={() => setSnapEnabled((v) => !v)}
          >
            <RotateCw size={14} aria-hidden="true" />
            <span>Snap 15°</span>
          </button>

          <div className="studio-tool-sep" />

          <button
            type="button"
            className={`studio-tool-btn${showRig ? ' is-active' : ''}`}
            title="Show 3D Armature Bones"
            onClick={() => setShowRig((v) => !v)}
          >
            <Activity size={15} aria-hidden="true" />
            <span>Rig</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${autoElbowIk ? ' is-active' : ''}`}
            title="Natural Auto-Elbow IK"
            onClick={() => setAutoElbowIk((v) => !v)}
          >
            <Anchor size={15} aria-hidden="true" />
            <span>IK</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${onionSkin ? ' is-active' : ''}`}
            title="2D Onion Skin Ghosting"
            onClick={() => setOnionSkin((v) => !v)}
          >
            <Layers size={15} aria-hidden="true" />
            <span>Onion</span>
          </button>

          <div className="studio-tool-sep" />

          <button
            type="button"
            className="studio-tool-btn"
            title={past.length > 0 ? `Undo: ${past[past.length - 1].label} (Ctrl+Z)` : 'Nothing to undo'}
            disabled={past.length === 0}
            onClick={() => dispatch({ type: 'UNDO' })}
          >
            <Undo2 size={15} aria-hidden="true" />
            <span>Undo{past.length > 0 ? ` (${past.length})` : ''}</span>
          </button>
          <button
            type="button"
            className="studio-tool-btn"
            title={future.length > 0 ? `Redo: ${future[0].label} (Ctrl+Y)` : 'Nothing to redo'}
            disabled={future.length === 0}
            onClick={() => dispatch({ type: 'REDO' })}
          >
            <Redo2 size={15} aria-hidden="true" />
            <span>Redo{future.length > 0 ? ` (${future.length})` : ''}</span>
          </button>
        </aside>

        {/* Center Interactive Stage */}
        <section className="studio-stage-card card" data-tour="studio-viewports">
          <div className="studio-stage-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <div className="bsg-seg" role="group" aria-label="Viewport layout">
                <button type="button" aria-pressed={viewMode === '3d'} onClick={() => setViewMode('3d')}>
                  3D Rig
                </button>
                <button type="button" aria-pressed={viewMode === 'split'} onClick={() => setViewMode('split')}>
                  Split 3D + 2D
                </button>
                <button
                  type="button"
                  title="Side-by-side 3D Avatar synced live with Separated 2D Body & Zoomed Hands"
                  aria-pressed={viewMode === 'split_sep'}
                  onClick={() => setViewMode('split_sep')}
                >
                  Split 3D + 2D Sep
                </button>
                <button type="button" aria-pressed={viewMode === '2d'} onClick={() => setViewMode('2d')}>
                  2D Landmarks
                </button>
                <button
                  type="button"
                  title="Separate 2D Body Pose, Zoomed Right Hand, and Zoomed Left Hand panels"
                  aria-pressed={viewMode === '2d_sep'}
                  onClick={() => setViewMode('2d_sep')}
                >
                  2D Separated
                </button>
              </div>
              {refVideoUrl && (
                <button
                  type="button"
                  className={`btn btn-sm ${showRefPip ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => setShowRefPip((v) => !v)}
                >
                  <Video size={13} aria-hidden="true" /> Reference
                </button>
              )}
            </div>

            {/* Frame Edit Scope Switcher */}
            <div className="bsg-seg studio-scope-seg" role="group" aria-label="Frame edit scope">
              <button
                type="button"
                title="Only edit the current frame"
                aria-pressed={editScope === 'single'}
                onClick={() => setEditScope('single')}
              >
                1 Frame
              </button>
              <button
                type="button"
                title="Proportional Editing (O) — smoothly blends across nearby frames"
                aria-pressed={editScope === 'feather'}
                onClick={() => setEditScope('feather')}
              >
                Smooth ±{featherRadius}
              </button>
              <button
                type="button"
                title="Edit multiple selected frames (Shift+Click for range, Ctrl/Cmd+Click to toggle frames)"
                aria-pressed={editScope === 'selected'}
                onClick={() => setEditScope('selected')}
              >
                Selected ({validSelectedFrames.length})
              </button>
              <button
                type="button"
                title="Apply edits across Anchor A to B"
                aria-pressed={editScope === 'range'}
                onClick={() => setEditScope('range')}
              >
                Range A–B
              </button>
              <button
                type="button"
                title="Apply edits across ALL frames in the clip"
                aria-pressed={editScope === 'all'}
                onClick={() => setEditScope('all')}
              >
                All Frames
              </button>
            </div>
          </div>

          <div className="studio-joint-strip">
            <div className="studio-joint-pills" aria-label="Active joint target">
              {JOINT_LABELS.map((j) => (
                <button
                  key={j.id}
                  type="button"
                  className={`studio-joint-pill${selectedJoints.includes(j.id) ? ' is-active' : ''}`}
                  title={multiSelectJoints ? 'Click to toggle in multi-selection' : 'Click to select (Shift+Click for multi-select)'}
                  onClick={(e) => handleSelectJoint(j.id, e.shiftKey || e.ctrlKey || e.metaKey)}
                >
                  {j.label}
                </button>
              ))}
            </div>
            <div className="studio-joint-pills" aria-label="Multi-joint groups">
              <button
                type="button"
                className={`studio-mini-pill${selectedJoints.includes('R_WRIST') && selectedJoints.includes('L_WRIST') && selectedJoints.length === 2 ? ' is-on' : ''}`}
                onClick={() => selectJointGroup(['R_WRIST', 'L_WRIST'], 'both')}
              >
                Both Wrists
              </button>
              <button
                type="button"
                className={`studio-mini-pill${selectedJoints.includes('R_ELBOW') && selectedJoints.includes('L_ELBOW') && selectedJoints.length === 2 ? ' is-on' : ''}`}
                onClick={() => selectJointGroup(['R_ELBOW', 'L_ELBOW'])}
              >
                Both Elbows
              </button>
              <button
                type="button"
                className={`studio-mini-pill${selectedJoints.length === 4 && selectedJoints.includes('R_WRIST') && selectedJoints.includes('L_ELBOW') ? ' is-on' : ''}`}
                onClick={() => selectJointGroup(['R_WRIST', 'L_WRIST', 'R_ELBOW', 'L_ELBOW'], 'both')}
              >
                Both Arms
              </button>
              <button
                type="button"
                className={`studio-mini-pill${multiSelectJoints ? ' is-on' : ''}`}
                title="Allow clicking multiple joints (or hold Shift while clicking joints in 3D)"
                onClick={() => setMultiSelectJoints((v) => !v)}
              >
                + Multi ({selectedJoints.length})
              </button>
              <button
                type="button"
                className={`studio-mini-pill${mirrorSymmetry ? ' is-on' : ''}`}
                title="Mirror X movement & rotations symmetrically when L+R joints are selected"
                onClick={() => setMirrorSymmetry((v) => !v)}
              >
                Mirror Sync
              </button>
              <button
                type="button"
                className={`studio-mini-pill${unlockLimits ? ' is-on' : ''}`}
                aria-pressed={unlockLimits}
                title="Unlock range, Z depth, cuff angle, and body-avoidance clamps so hands can move freely forward, back, up, down, or close to chest"
                onClick={() => setUnlockLimits((v) => !v)}
              >
                Unlock Limits
              </button>
            </div>
          </div>

          <div
            className={`studio-canvas-area${
              viewMode === 'split'
                ? ' is-split'
                : viewMode === 'split_sep'
                  ? ' is-split is-split-sep'
                  : ''
            }`}
          >
            {viewMode !== '2d' && viewMode !== '2d_sep' && (
              <StudioViewport3D
                frame={currentFrame}
                isPlaying={isPlaying}
                selectedJoints={selectedJoints}
                gizmoTool={gizmoTool}
                gizmoSpace={gizmoSpace}
                snapEnabled={snapEnabled}
                mirrorSymmetry={mirrorSymmetry}
                unlockLimits={unlockLimits}
                showRig={showRig}
                autoElbowIk={autoElbowIk}
                onSelectJoint={handleSelectJoint}
                onLiveFrameChange={handleLiveFrameEdit}
                onBeginStroke={() => beginStroke(`Gizmo ${gizmoTool} ${selectedJointsLabel}`)}
                onEndStroke={endStroke}
              />
            )}
            {viewMode !== '3d' && (
              <StudioCanvas2D
                frame={currentFrame}
                prevFrame={safeIdx > 1 ? frames[safeIdx - 2] : frames[0]}
                nextFrame={safeIdx + 2 < frames.length ? frames[safeIdx + 2] : frames[frames.length - 1]}
                onionSkin={onionSkin}
                unlockLimits={unlockLimits}
                layout={viewMode === '2d_sep' || viewMode === 'split_sep' ? 'separated' : 'combined'}
                selectedJoints={selectedJoints}
                onSelectJoint={handleSelectJoint}
                onLiveFrameChange={handleLiveFrameEdit}
                onBeginStroke={() => beginStroke('Drag 2D landmark')}
                onEndStroke={endStroke}
              />
            )}

            {showRefPip && refVideoUrl && (
              <div className="studio-ref-pip">
                <div className="studio-ref-pip__bar">
                  <span>Reference · {word || 'preview'}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '0 4px' }}
                    onClick={() => setShowRefPip(false)}
                  >
                    <X size={12} />
                  </button>
                </div>
                <video src={refVideoUrl} controls loop autoPlay muted playsInline />
              </div>
            )}
          </div>
        </section>

        {/* Right Inspector Panel */}
        <aside className="studio-inspector card" data-tour="studio-inspector">
          <div className="bsg-seg studio-inspector-tabs" role="tablist">
            <button type="button" aria-pressed={inspectorTab === 'hand'} onClick={() => setInspectorTab('hand')}>
              <Hand size={13} aria-hidden="true" /> Hands
            </button>
            <button type="button" aria-pressed={inspectorTab === 'transform'} onClick={() => setInspectorTab('transform')}>
              <Sliders size={13} aria-hidden="true" /> Joint
            </button>
            <button type="button" aria-pressed={inspectorTab === 'face'} onClick={() => setInspectorTab('face')}>
              <Smile size={13} aria-hidden="true" /> Face
            </button>
            <button type="button" aria-pressed={inspectorTab === 'clip'} onClick={() => setInspectorTab('clip')}>
              <Film size={13} aria-hidden="true" /> Clip
            </button>
          </div>

          <div className="studio-inspector-body">
            {inspectorTab === 'hand' && (
              <div className="studio-insp-stack">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <div className="bsg-seg" role="group" aria-label="Target hand">
                    <button type="button" aria-pressed={handTarget === 'right'} onClick={() => setHandTarget('right')}>
                      Right
                    </button>
                    <button type="button" aria-pressed={handTarget === 'left'} onClick={() => setHandTarget('left')}>
                      Left
                    </button>
                    <button type="button" aria-pressed={handTarget === 'both'} onClick={() => setHandTarget('both')}>
                      Both Hands
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    title={
                      validSelectedFrames.length >= 2 || editScope === 'selected'
                        ? 'Copy this handshape onto every selected frame without erasing arm movement'
                        : 'Copy this handshape across Anchor A to B without erasing arm movement'
                    }
                    onClick={() => {
                      if (validSelectedFrames.length >= 2 || editScope === 'selected') {
                        let next = frames;
                        for (const side of targetHandSides) {
                          next = copyHandShapeToIndices(next, validSelectedFrames, currentFrame, side);
                        }
                        dispatch({
                          type: 'APPLY_MUTATION',
                          nextFrames: next,
                          label: `Copy handshape → ${validSelectedFrames.length} frames`,
                        });
                        toast.success(`Applied ${handTarget === 'both' ? 'both hands' : handTarget} handshape to ${validSelectedFrames.length} selected frames`);
                      } else {
                        const a = Math.min(tweenAnchorA, tweenAnchorB);
                        const b = Math.max(tweenAnchorA, tweenAnchorB);
                        let next = frames;
                        for (const side of targetHandSides) {
                          next = copyHandShapeToRange(next, a, b, currentFrame, side);
                        }
                        dispatch({
                          type: 'APPLY_MUTATION',
                          nextFrames: next,
                          label: `Copy handshape ${a + 1}→${b + 1}`,
                        });
                        toast.success(`Applied ${handTarget === 'both' ? 'both hands' : handTarget} handshape to frames ${a + 1}–${b + 1}`);
                      }
                    }}
                  >
                    {validSelectedFrames.length >= 2 || editScope === 'selected'
                      ? `Apply → Sel (${validSelectedFrames.length})`
                      : 'Apply → A–B'}
                  </button>
                </div>

                {/* Quick Hand Presets */}
                <div>
                  <span className="bsg-label" style={{ marginBottom: 5 }}>
                    Quick Handshapes ({editScope === 'all' ? 'All frames' : editScope === 'selected' ? `${validSelectedFrames.length} selected` : editScope === 'range' ? 'A–B' : editScope === 'feather' ? `±${featherRadius}` : 'Frame'})
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {PRESET_LIST.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="bsg-chip"
                        title={p.tip}
                        onClick={() => {
                          setHandDraft(null);
                          applyScopedUpdater(`${p.label} preset`, (f) => {
                            let out = f;
                            for (const side of targetHandSides) {
                              out = applyHandPreset(out, side, p.id);
                            }
                            return out;
                          });
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="bsg-chip"
                      title={`Mirror ${inspectHandSide} hand shape & orientation onto the opposite hand`}
                      onClick={() => applyScopedUpdater(`Mirror ${inspectHandSide} → opposite`, (f) => mirrorHandToOpposite(f, inspectHandSide))}
                    >
                      Mirror {inspectHandSide === 'right' ? 'R→L' : 'L→R'}
                    </button>
                  </div>
                </div>

                {/* Biomechanical Wrist Spin / Flex */}
                <div>
                  <span className="bsg-label" style={{ marginBottom: 5 }}>Palm Rotation (Wrist Axis)</span>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        applyScopedUpdater('Roll palm −', (f, w) => {
                          let out = f;
                          for (const side of targetHandSides) {
                            const sgn = targetHandSides.length > 1 && side === 'left' ? -1 : 1;
                            out = rollHandLocal(out, side, -0.35 * w * sgn, 0, 0);
                          }
                          return out;
                        })
                      }
                    >
                      Spin −
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        applyScopedUpdater('Roll palm +', (f, w) => {
                          let out = f;
                          for (const side of targetHandSides) {
                            const sgn = targetHandSides.length > 1 && side === 'left' ? -1 : 1;
                            out = rollHandLocal(out, side, 0.35 * w * sgn, 0, 0);
                          }
                          return out;
                        })
                      }
                    >
                      Spin +
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        applyScopedUpdater('Tilt palm fwd', (f, w) => {
                          let out = f;
                          for (const side of targetHandSides) {
                            const sgn = targetHandSides.length > 1 && side === 'left' ? -1 : 1;
                            out = rollHandLocal(out, side, 0, 0.28 * w * sgn, 0);
                          }
                          return out;
                        })
                      }
                    >
                      Flex +
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        applyScopedUpdater('Tilt palm back', (f, w) => {
                          let out = f;
                          for (const side of targetHandSides) {
                            const sgn = targetHandSides.length > 1 && side === 'left' ? -1 : 1;
                            out = rollHandLocal(out, side, 0, -0.28 * w * sgn, 0);
                          }
                          return out;
                        })
                      }
                    >
                      Extend
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        applyScopedUpdater('Turn yaw −', (f, w) => {
                          let out = f;
                          for (const side of targetHandSides) {
                            const sgn = targetHandSides.length > 1 && side === 'left' ? -1 : 1;
                            out = rollHandLocal(out, side, 0, 0, -0.28 * w * sgn);
                          }
                          return out;
                        })
                      }
                    >
                      Turn −
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        applyScopedUpdater('Turn yaw +', (f, w) => {
                          let out = f;
                          for (const side of targetHandSides) {
                            const sgn = targetHandSides.length > 1 && side === 'left' ? -1 : 1;
                            out = rollHandLocal(out, side, 0, 0, 0.28 * w * sgn);
                          }
                          return out;
                        })
                      }
                    >
                      Turn +
                    </button>
                  </div>
                </div>

                {/* Multi-Finger Group Master Sliders */}
                <div className="studio-finger-card" style={{ borderColor: 'color-mix(in srgb, var(--green) 35%, transparent)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 12 }}>Multi-Finger Group</strong>
                    <div style={{ display: 'flex', gap: 3 }}>
                      <button
                        type="button"
                        className="studio-mini-pill"
                        onClick={() => setSelectedFingers(new Set([0, 1, 2, 3, 4]))}
                      >
                        All 5
                      </button>
                      <button
                        type="button"
                        className="studio-mini-pill"
                        onClick={() => setSelectedFingers(new Set([1, 2, 3, 4]))}
                      >
                        4 Fingers
                      </button>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, margin: '2px 0 4px' }}>
                    {FINGER_NAMES.map((fn, i) => {
                      const on = selectedFingers.has(i);
                      return (
                        <button
                          key={fn}
                          type="button"
                          className={`studio-mini-pill${on ? ' is-on' : ''}`}
                          onClick={() => {
                            setSelectedFingers((prev) => {
                              const n = new Set(prev);
                              if (n.has(i)) n.delete(i);
                              else n.add(i);
                              return n;
                            });
                          }}
                        >
                          {fn}
                        </button>
                      );
                    })}
                  </div>
                  <div className="studio-slider-head">
                    <span>Selected Curl</span>
                    <span className="mono">{Math.round(groupCurlAvg * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    aria-label="Selected fingers group curl"
                    value={groupCurlAvg}
                    onPointerDown={() => beginStroke('Group finger curl')}
                    onChange={(e) => {
                      const curl = Number(e.target.value);
                      const nextFingers = handCtrls.fingers.map((fp, i) =>
                        selectedFingers.has(i) ? { ...fp, curl } : { ...fp },
                      ) as HandControlsState['fingers'];
                      previewHandCtrlsLive({ ...handCtrls, fingers: nextFingers }, 'Group finger curl', {
                        fingerIndices: Array.from(selectedFingers),
                      });
                    }}
                    onPointerUp={endStroke}
                    onBlur={endStroke}
                  />
                  <div className="studio-splay-row">
                    <span>Spread</span>
                    <input
                      type="range"
                      min={-0.35}
                      max={0.4}
                      step={0.02}
                      aria-label="Selected fingers group splay"
                      value={groupSplayAvg}
                      onPointerDown={() => beginStroke('Group finger splay')}
                      onChange={(e) => {
                        const splay = Number(e.target.value);
                        const nextFingers = handCtrls.fingers.map((fp, i) =>
                          selectedFingers.has(i) ? { ...fp, splay } : { ...fp },
                        ) as HandControlsState['fingers'];
                        previewHandCtrlsLive({ ...handCtrls, fingers: nextFingers }, 'Group finger splay', {
                          fingerIndices: Array.from(selectedFingers),
                        });
                      }}
                      onPointerUp={endStroke}
                      onBlur={endStroke}
                    />
                  </div>
                </div>

                {/* Hand Scale */}
                <div className="studio-slider-row">
                  <div className="studio-slider-head">
                    <span>Hand Scale / Size</span>
                    <span className="mono">{handCtrls.scale.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.7}
                    max={1.4}
                    step={0.02}
                    value={handCtrls.scale}
                    onPointerDown={() => beginStroke('Hand scale')}
                    onChange={(e) =>
                      previewHandCtrlsLive({ ...handCtrls, scale: Number(e.target.value) }, 'Hand scale', {
                        patchScale: true,
                      })
                    }
                    onPointerUp={endStroke}
                    onBlur={endStroke}
                  />
                </div>

                {/* Individual Finger Curl & Splay */}
                <div className="studio-finger-list">
                  <span className="bsg-label" style={{ marginBottom: 2 }}>Individual Fingers</span>
                  {FINGER_NAMES.map((fname, idx) => {
                    const param = handCtrls.fingers[idx];
                    return (
                      <div key={fname} className="studio-finger-card">
                        <div className="studio-slider-head">
                          <strong>{fname}</strong>
                          <span className="mono">{Math.round(param.curl * 100)}% curl</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          aria-label={`${fname} curl`}
                          value={param.curl}
                          onPointerDown={() => beginStroke(`${fname} curl`)}
                          onChange={(e) => {
                            const curl = Number(e.target.value);
                            const nextFingers = handCtrls.fingers.map((fp, i) =>
                              i === idx ? { ...fp, curl } : { ...fp },
                            ) as HandControlsState['fingers'];
                            previewHandCtrlsLive({ ...handCtrls, fingers: nextFingers }, `${fname} curl`, {
                              fingerIndices: [idx],
                            });
                          }}
                          onPointerUp={endStroke}
                          onBlur={endStroke}
                        />
                        <div className="studio-splay-row">
                          <span>Splay</span>
                          <span className="mono" style={{ minWidth: 34 }}>{param.splay >= 0 ? '+' : ''}{param.splay.toFixed(2)}</span>
                          <input
                            type="range"
                            min={-0.35}
                            max={0.4}
                            step={0.01}
                            aria-label={`${fname} splay`}
                            value={param.splay}
                            onPointerDown={() => beginStroke(`${fname} splay`)}
                            onChange={(e) => {
                              const splay = Number(e.target.value);
                              const nextFingers = handCtrls.fingers.map((fp, i) =>
                                i === idx ? { ...fp, splay } : { ...fp },
                              ) as HandControlsState['fingers'];
                              previewHandCtrlsLive({ ...handCtrls, fingers: nextFingers }, `${fname} splay`, {
                                fingerIndices: [idx],
                              });
                            }}
                            onPointerUp={endStroke}
                            onBlur={endStroke}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {inspectorTab === 'transform' && (
              <div className="studio-insp-stack">
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)' }}>
                  Precision nudges for <strong style={{ color: 'var(--fg)' }}>{selectedJointsLabel}</strong> ({editScope}).
                </p>

                {primaryJoint ? (
                  <>
                    <div>
                      <span className="bsg-label">Nudge Position (Move)</span>
                      <div className="studio-nudge-grid">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Move ${selectedJointsLabel} X−`, (f, w) => applyMultiJointMove(f, primaryJoint, selectedJoints, -0.025 * w, 0, 0, autoElbowIk, mirrorSymmetry))}>X −</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Move ${selectedJointsLabel} X+`, (f, w) => applyMultiJointMove(f, primaryJoint, selectedJoints, 0.025 * w, 0, 0, autoElbowIk, mirrorSymmetry))}>X +</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Move ${selectedJointsLabel} Up`, (f, w) => applyMultiJointMove(f, primaryJoint, selectedJoints, 0, -0.025 * w, 0, autoElbowIk, mirrorSymmetry))}>Up</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Move ${selectedJointsLabel} Down`, (f, w) => applyMultiJointMove(f, primaryJoint, selectedJoints, 0, 0.025 * w, 0, autoElbowIk, mirrorSymmetry))}>Down</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Move ${selectedJointsLabel} Fwd`, (f, w) => applyMultiJointMove(f, primaryJoint, selectedJoints, 0, 0, -0.05 * w, autoElbowIk, mirrorSymmetry))}>Fwd</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Move ${selectedJointsLabel} Back`, (f, w) => applyMultiJointMove(f, primaryJoint, selectedJoints, 0, 0, 0.05 * w, autoElbowIk, mirrorSymmetry))}>Back</button>
                      </div>
                    </div>

                    <div>
                      <span className="bsg-label">Rotate Euler Step (12 deg)</span>
                      <div className="studio-nudge-grid">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Pitch+ ${selectedJointsLabel}`, (f, w) => applyMultiJointRotate(f, primaryJoint, selectedJoints, 0.21 * w, 0, 0, mirrorSymmetry))}>Pitch +</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Pitch− ${selectedJointsLabel}`, (f, w) => applyMultiJointRotate(f, primaryJoint, selectedJoints, -0.21 * w, 0, 0, mirrorSymmetry))}>Pitch −</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Yaw+ ${selectedJointsLabel}`, (f, w) => applyMultiJointRotate(f, primaryJoint, selectedJoints, 0, 0.21 * w, 0, mirrorSymmetry))}>Yaw +</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Yaw− ${selectedJointsLabel}`, (f, w) => applyMultiJointRotate(f, primaryJoint, selectedJoints, 0, -0.21 * w, 0, mirrorSymmetry))}>Yaw −</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Roll+ ${selectedJointsLabel}`, (f, w) => applyMultiJointRotate(f, primaryJoint, selectedJoints, 0, 0, 0.21 * w, mirrorSymmetry))}>Roll +</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => applyScopedUpdater(`Roll− ${selectedJointsLabel}`, (f, w) => applyMultiJointRotate(f, primaryJoint, selectedJoints, 0, 0, -0.21 * w, mirrorSymmetry))}>Roll −</button>
                      </div>
                    </div>

                    <div>
                      <span className="bsg-label">Stretch / Reach</span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button type="button" className="btn btn-outline btn-sm" style={{ flex: 1 }} onClick={() => applyScopedUpdater(`Shrink ${selectedJointsLabel}`, (f, w) => applyMultiJointStretch(f, selectedJoints, 1 - 0.08 * w))}>
                          Shrink 8%
                        </button>
                        <button type="button" className="btn btn-outline btn-sm" style={{ flex: 1 }} onClick={() => applyScopedUpdater(`Stretch ${selectedJointsLabel}`, (f, w) => applyMultiJointStretch(f, selectedJoints, 1 + 0.08 * w))}>
                          Stretch 8%
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <p style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)' }}>
                    Click one or more joint spheres in the 3D scene (or choose a preset strip above) to edit them.
                  </p>
                )}

                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, display: 'grid', gap: 8 }}>
                  <div className="studio-slider-row">
                    <div className="studio-slider-head">
                      <span>Proportional Smooth Radius</span>
                      <span className="mono">±{featherRadius} frames</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={20}
                      step={1}
                      value={featherRadius}
                      onChange={(e) => setFeatherRadius(Number(e.target.value))}
                    />
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => applyScopedUpdater('Mirror L ↔ R', (f) => mirrorPoseFrame(f))}
                    >
                      <FlipHorizontal2 size={14} aria-hidden="true" /> Mirror L ↔ R
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={!primaryJoint}
                      onClick={() =>
                        applyScopedUpdater(`Reset ${selectedJointsLabel}`, (f) => {
                          let out = f;
                          for (const j of selectedJoints) out = resetJointToNeutral(out, j);
                          return out;
                        })
                      }
                    >
                      <RotateCcw size={14} aria-hidden="true" /> Reset Joint
                    </button>
                  </div>
                </div>
              </div>
            )}

            {inspectorTab === 'face' && (
              <div className="studio-insp-stack">
                <div className="studio-slider-row">
                  <div className="studio-slider-head">
                    <span>Head Yaw (Turn)</span>
                    <span className="mono">{Math.round((faceCtrls.headYaw * 180) / Math.PI)}°</span>
                  </div>
                  <input
                    type="range"
                    min={-0.45}
                    max={0.45}
                    step={0.02}
                    value={faceCtrls.headYaw}
                    onPointerDown={() => beginStroke('Head yaw')}
                    onChange={(e) => previewFaceCtrlsLive({ ...faceCtrls, headYaw: Number(e.target.value) }, 'Head yaw')}
                    onPointerUp={endStroke}
                    onBlur={endStroke}
                  />
                </div>
                <div className="studio-slider-row">
                  <div className="studio-slider-head">
                    <span>Head Pitch (Nod)</span>
                    <span className="mono">{Math.round((faceCtrls.headPitch * 180) / Math.PI)}°</span>
                  </div>
                  <input
                    type="range"
                    min={-0.35}
                    max={0.35}
                    step={0.02}
                    value={faceCtrls.headPitch}
                    onPointerDown={() => beginStroke('Head pitch')}
                    onChange={(e) => previewFaceCtrlsLive({ ...faceCtrls, headPitch: Number(e.target.value) }, 'Head pitch')}
                    onPointerUp={endStroke}
                    onBlur={endStroke}
                  />
                </div>
                <div className="studio-slider-row">
                  <div className="studio-slider-head">
                    <span>Head Roll (Tilt)</span>
                    <span className="mono">{Math.round((faceCtrls.headRoll * 180) / Math.PI)}°</span>
                  </div>
                  <input
                    type="range"
                    min={-0.35}
                    max={0.35}
                    step={0.02}
                    value={faceCtrls.headRoll}
                    onPointerDown={() => beginStroke('Head roll')}
                    onChange={(e) => previewFaceCtrlsLive({ ...faceCtrls, headRoll: Number(e.target.value) }, 'Head roll')}
                    onPointerUp={endStroke}
                    onBlur={endStroke}
                  />
                </div>
                <div className="studio-slider-row">
                  <div className="studio-slider-head">
                    <span>Smile Expression</span>
                    <span className="mono">{Math.round(faceCtrls.smile * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.03}
                    value={faceCtrls.smile}
                    onPointerDown={() => beginStroke('Smile')}
                    onChange={(e) => previewFaceCtrlsLive({ ...faceCtrls, smile: Number(e.target.value) }, 'Smile')}
                    onPointerUp={endStroke}
                    onBlur={endStroke}
                  />
                </div>
                <div className="studio-slider-row">
                  <div className="studio-slider-head">
                    <span>Mouth Open</span>
                    <span className="mono">{Math.round(faceCtrls.jawOpen * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.03}
                    value={faceCtrls.jawOpen}
                    onPointerDown={() => beginStroke('Mouth open')}
                    onChange={(e) => previewFaceCtrlsLive({ ...faceCtrls, jawOpen: Number(e.target.value) }, 'Mouth open')}
                    onPointerUp={endStroke}
                    onBlur={endStroke}
                  />
                </div>
                <div className="studio-slider-row">
                  <div className="studio-slider-head">
                    <span>Eyebrow Raise</span>
                    <span className="mono">{Math.round(faceCtrls.browUp * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={-0.4}
                    max={1}
                    step={0.04}
                    value={faceCtrls.browUp}
                    onPointerDown={() => beginStroke('Eyebrow raise')}
                    onChange={(e) => previewFaceCtrlsLive({ ...faceCtrls, browUp: Number(e.target.value) }, 'Eyebrow raise')}
                    onPointerUp={endStroke}
                    onBlur={endStroke}
                  />
                </div>
              </div>
            )}

            {inspectorTab === 'clip' && (
              <div className="studio-insp-stack">
                <div style={{ display: 'grid', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="bsg-label" style={{ margin: 0 }}>
                      Hide / Show Parts ({editScope === 'all' ? 'Word' : editScope === 'selected' ? `${validSelectedFrames.length}f` : editScope === 'range' ? 'A–B' : 'Frame'})
                    </span>
                    <div className="bsg-seg" role="group" aria-label="Visibility target scope">
                      <button
                        type="button"
                        aria-pressed={editScope === 'single'}
                        style={{ fontSize: 10, padding: '2px 6px' }}
                        onClick={() => setEditScope('single')}
                      >
                        Frame
                      </button>
                      <button
                        type="button"
                        aria-pressed={editScope === 'selected'}
                        style={{ fontSize: 10, padding: '2px 6px' }}
                        onClick={() => setEditScope('selected')}
                      >
                        Sel ({validSelectedFrames.length})
                      </button>
                      <button
                        type="button"
                        aria-pressed={editScope === 'all'}
                        style={{ fontSize: 10, padding: '2px 6px' }}
                        onClick={() => setEditScope('all')}
                      >
                        Whole Word
                      </button>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {STUDIO_VISIBILITY_PARTS.map((p) => {
                      const hidden = isStudioPartHidden(currentFrame, p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`bsg-chip${hidden ? ' is-active' : ''}`}
                          aria-pressed={hidden}
                          title={`${hidden ? 'Show' : 'Hide'} ${p.label} on ${editScope === 'all' ? 'every frame in this word' : 'selected scope'}`}
                          onClick={() => {
                            const nextHidden = !hidden;
                            applyScopedUpdater(`${nextHidden ? 'Hide' : 'Show'} ${p.label}`, (f) =>
                              setStudioPartHidden(f, p.id, nextHidden),
                            );
                          }}
                        >
                          {hidden ? <EyeOff size={11} aria-hidden="true" style={{ marginRight: 4 }} /> : <Eye size={11} aria-hidden="true" style={{ marginRight: 4 }} />}
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => applyScopedUpdater('Restore visible body parts', (f) => restoreAllPartsVisible(f))}
                  >
                    <Eye size={13} aria-hidden="true" /> Show Upper Body + Face
                  </button>
                </div>

                <div className="studio-slider-row">
                  <div className="studio-slider-head">
                    <span>Resample Speed (Bake)</span>
                    <span className="mono">{bakeSpeed.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.1}
                    value={bakeSpeed}
                    onChange={(e) => setBakeSpeed(Number(e.target.value))}
                  />
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ marginTop: 4 }}
                    onClick={() => {
                      const next = bakeSpeedRetiming(frames, bakeSpeed);
                      dispatch({ type: 'APPLY_MUTATION', nextFrames: next, nextIdx: 0, label: `Bake ${bakeSpeed.toFixed(1)}x speed` });
                      setBakeSpeed(1.0);
                      toast.success(`Resampled clip to ${next.length} frames.`);
                    }}
                  >
                    Bake {bakeSpeed.toFixed(1)}x Timing Into Frames
                  </button>
                </div>

                <div style={{ display: 'grid', gap: 5 }}>
                  <span className="bsg-label">Whole-Clip &amp; Keyframe Tools</span>
                  <div className="studio-slider-row">
                    <div className="studio-slider-head">
                      <span>Tween Curve Easing</span>
                      <select
                        className="bsg-select"
                        aria-label="Tween easing curve"
                        value={tweenEasing}
                        onChange={(e) => setTweenEasing(e.target.value as TweenEasingMode)}
                        style={{ width: 120, padding: '2px 6px', fontSize: 11 }}
                      >
                        <option value="easeInOut">Smooth (Ease)</option>
                        <option value="linear">Linear</option>
                        <option value="easeIn">Ease In</option>
                        <option value="easeOut">Ease Out</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={handleTweenAllKeyframes}
                  >
                    <KeyRound size={13} aria-hidden="true" /> Tween All Marked Keyframes
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      dispatch({ type: 'APPLY_MUTATION', nextFrames: blendRestEnds(frames, 6), label: 'Blend rest ends' });
                      toast.success('Added smooth ease-in/out rest transitions at ends.');
                    }}
                  >
                    <Sparkles size={13} aria-hidden="true" /> Blend Start/End Into Neutral
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      const next = healClipRotationsAndProportions(frames);
                      dispatch({ type: 'APPLY_MUTATION', nextFrames: next, label: 'Heal rotations & proportions' });
                      toast.success('Repaired collapsed hand proportions, wrist anchors, and palm rotations.');
                    }}
                  >
                    <Sparkles size={13} aria-hidden="true" /> Heal Rotations &amp; Proportions
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      const targetIdxs =
                        editScope === 'selected' && validSelectedFrames.length >= 2
                          ? validSelectedFrames
                          : editScope === 'range'
                            ? Array.from(
                                { length: Math.abs(tweenAnchorB - tweenAnchorA) + 1 },
                                (_, k) => Math.min(tweenAnchorA, tweenAnchorB) + k,
                              )
                            : undefined;
                      dispatch({
                        type: 'APPLY_MUTATION',
                        nextFrames: smoothTimelineFrames(frames, 1, targetIdxs),
                        label: targetIdxs ? `Smooth jitter (${targetIdxs.length}f)` : 'Smooth jitter (SLERP)',
                      });
                      toast.success(
                        targetIdxs
                          ? `Smoothed ${targetIdxs.length} selected frames with bone-safe SLERP.`
                          : 'Applied bone-safe quaternion SLERP jitter pass across clip.',
                      );
                    }}
                  >
                    <Activity size={13} aria-hidden="true" /> Smooth Jitter Pass (SLERP)
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      dispatch({ type: 'APPLY_MUTATION', nextFrames: reverseSequence(frames), label: 'Reverse clip' });
                      toast.success('Reversed timeline frame order.');
                    }}
                  >
                    <ArrowLeftRight size={13} aria-hidden="true" /> Reverse Clip Order
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      dispatch({ type: 'APPLY_MUTATION', nextFrames: anchorHandsToWrists(frames), label: 'Anchor wrists' });
                      toast.success('Re-anchored all hands to pose wrists.');
                    }}
                  >
                    <Anchor size={13} aria-hidden="true" /> Anchor All Hands to Wrists
                  </button>
                </div>

                <div>
                  <label className="bsg-label" htmlFor="studio-notes">Submission / Fix Notes</label>
                  <textarea
                    id="studio-notes"
                    className="input"
                    rows={2}
                    placeholder="Notes about this sign fix…"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Bottom Roblox/Blender Style Timeline & Dopesheet */}
      <section className="studio-timeline card" aria-label="Animation timeline and dopesheet" data-tour="studio-timeline">
        <div className="studio-timeline-toolbar">
          <div className="studio-transport">
            <button type="button" className="btn btn-ghost btn-sm" title="First frame" onClick={() => { setIsPlaying(false); dispatch({ type: 'SET_FRAME_IDX', idx: 0 }); }}>
              <SkipBack size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              title="Play / Pause (Space)"
              onClick={() => setIsPlaying((p) => !p)}
            >
              {isPlaying ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" title="Last frame" onClick={() => { setIsPlaying(false); dispatch({ type: 'SET_FRAME_IDX', idx: frames.length - 1 }); }}>
              <SkipForward size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`btn btn-sm ${loopPlay ? 'btn-outline' : 'btn-ghost'}`}
              onClick={() => setLoopPlay((l) => !l)}
            >
              Loop
            </button>
            <button
              type="button"
              className={`btn btn-sm ${loopRangeOnly ? 'btn-primary' : 'btn-ghost'}`}
              title={`Loop playback strictly inside Anchors A–B (${Math.min(tweenAnchorA, tweenAnchorB) + 1}–${Math.max(tweenAnchorA, tweenAnchorB) + 1})`}
              onClick={() => setLoopRangeOnly((v) => !v)}
            >
              A–B Loop
            </button>
            <select
              className="bsg-select"
              aria-label="Preview playback speed"
              value={playbackSpeed}
              onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
              style={{ width: 76, padding: '4px 8px', fontSize: 12 }}
            >
              <option value={0.25}>0.25x</option>
              <option value={0.5}>0.5x</option>
              <option value={0.75}>0.75x</option>
              <option value={1}>1.0x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
              <option value={2}>2.0x</option>
            </select>
            <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)', marginLeft: 4 }}>
              Frame {safeIdx + 1} / {frames.length}
            </span>
            {validSelectedFrames.length > 1 ? (
              <span className="studio-sel-pill" title="Shift+Click for range, Ctrl/Cmd+Click to toggle frames">
                {validSelectedFrames.length} selected
              </span>
            ) : (
              <span style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                Shift / Ctrl+Click frames
              </span>
            )}
          </div>

          <div className="studio-timeline-ops">
            <button
              type="button"
              className={`btn btn-sm ${keyframeSet.has(safeIdx) ? 'btn-primary' : 'btn-outline'}`}
              title={validSelectedFrames.length > 1 ? `Toggle Keyframes on ${validSelectedFrames.length} selected frames (K)` : 'Toggle Keyframe marker (K)'}
              onClick={() => {
                if (validSelectedFrames.length > 1) {
                  dispatch({ type: 'TOGGLE_KEYFRAMES_BATCH', indices: validSelectedFrames });
                } else {
                  dispatch({ type: 'TOGGLE_KEYFRAME', idx: safeIdx });
                }
              }}
            >
              <KeyRound size={12} aria-hidden="true" /> {validSelectedFrames.length > 1 ? `Key (${validSelectedFrames.length})` : 'Key'}
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={insertFrameAfter}>
              <Copy size={13} aria-hidden="true" /> + Dup Frame
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={deleteSelectedFrames}
              title={validSelectedFrames.length > 1 ? `Delete ${validSelectedFrames.length} selected frames` : 'Delete current frame'}
            >
              <Trash2 size={13} aria-hidden="true" /> {validSelectedFrames.length > 1 ? `Del (${validSelectedFrames.length})` : 'Del'}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                setCopiedPose(cloneFrame(currentFrame));
                toast.info(`Copied pose from frame ${safeIdx + 1}`);
              }}
            >
              <Clipboard size={13} aria-hidden="true" /> Copy Pose
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={!copiedPose}
              onClick={() =>
                copiedPose &&
                applyScopedUpdater('Paste pose', () => cloneFrame(copiedPose))
              }
            >
              <ClipboardPaste size={13} aria-hidden="true" /> Paste
            </button>
          </div>

          <div className="studio-tween-ops">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTweenAnchorA(safeIdx)}>
              Set A ({tweenAnchorA + 1})
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTweenAnchorB(safeIdx)}>
              Set B ({tweenAnchorB + 1})
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title="Span Anchors A–B across the entire clip"
              onClick={() => {
                setTweenAnchorA(0);
                setTweenAnchorB(Math.max(0, frames.length - 1));
              }}
            >
              A–B All (1–{frames.length})
            </button>
            {validSelectedFrames.length >= 2 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                title="Set Anchors A and B from current Shift/Ctrl frame selection"
                onClick={() => {
                  setTweenAnchorA(validSelectedFrames[0]);
                  setTweenAnchorB(validSelectedFrames[validSelectedFrames.length - 1]);
                }}
              >
                Sel → A–B
              </button>
            )}
            <button type="button" className="btn btn-outline btn-sm" onClick={() => handleTweenRange(tweenEasing)}>
              <ArrowLeftRight size={13} aria-hidden="true" /> Tween A→B
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={handleTrimToAnchors}>
              <Scissors size={13} aria-hidden="true" /> Trim A–B
            </button>
          </div>
        </div>

        {/* Interactive Range Scrubber + Dopesheet Keyframe Track */}
        <div className="studio-scrubber-wrap">
          <input
            type="range"
            min={0}
            max={Math.max(0, frames.length - 1)}
            value={safeIdx}
            aria-label="Animation timeline scrubber"
            onChange={(e) => {
              if (strokeRef.current) endStroke();
              setIsPlaying(false);
              const idx = Number(e.target.value);
              setSelectedFrames([idx]);
              setFrameAnchorIdx(idx);
              if (editScope === 'selected') setEditScope('single');
              dispatch({ type: 'SET_FRAME_IDX', idx });
            }}
            className="studio-scrubber-input"
          />
          <div className="studio-dopesheet-cells">
            {frames.map((_, idx) => {
              const isCur = idx === safeIdx;
              const isSelected = selectedFrameSet.has(idx);
              const isKey = keyframeSet.has(idx);
              const inRange =
                idx >= Math.min(tweenAnchorA, tweenAnchorB) &&
                idx <= Math.max(tweenAnchorA, tweenAnchorB);
              return (
                <button
                  key={idx}
                  type="button"
                  title={`Frame ${idx + 1}${isSelected ? ' (Selected)' : ''}${isKey ? ' (Keyframe)' : ''} · Shift+Click range · Ctrl+Click toggle`}
                  className={`studio-frame-cell${isCur ? ' is-current' : ''}${isSelected ? ' is-selected' : ''}${isKey ? ' is-key' : ''}${inRange ? ' is-in-range' : ''}`}
                  onClick={(e) => handleFrameCellClick(idx, e)}
                >
                  {isKey && <span className="studio-key-diamond" />}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Import Video Modal */}
      {importModalOpen && (
        <div className="bsg-overlay" onClick={() => !importProgress.active && setImportModalOpen(false)}>
          <div className="bsg-sheet" style={{ maxWidth: 480, width: '100%', padding: 22 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>Import Video to Editable Frames</h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  importAbortRef.current?.abort();
                  setImportModalOpen(false);
                }}
              >
                <X size={16} />
              </button>
            </div>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)', marginBottom: 14 }}>
              Extract pose, hand, and face landmarks from an MP4 or WebM video directly in your browser. Zero upload to the sign server required until you submit.
            </p>
            <div style={{ display: 'grid', gap: 12 }}>
              <div>
                <label className="bsg-label" htmlFor="studio-import-fps">Sample Rate</label>
                <select
                  id="studio-import-fps"
                  className="bsg-select"
                  value={importFps}
                  onChange={(e) => setImportFps(Number(e.target.value))}
                  disabled={importProgress.active}
                >
                  <option value={15}>15 FPS (Fast · compact)</option>
                  <option value={24}>24 FPS (Recommended)</option>
                  <option value={30}>30 FPS (Smooth)</option>
                </select>
              </div>
              <label className="btn btn-primary" style={{ justifyContent: 'center', cursor: importProgress.active ? 'wait' : 'pointer' }}>
                <Upload size={15} aria-hidden="true" />
                {importProgress.active ? `Extracting ${importProgress.pct}% (${importProgress.frames} frames)…` : 'Choose Video File (.mp4 / .webm)'}
                <input
                  type="file"
                  accept="video/*"
                  style={{ display: 'none' }}
                  disabled={importProgress.active}
                  onChange={handleVideoFileChange}
                />
              </label>
              {importProgress.error && (
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)' }}>{importProgress.error}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Webcam Recorder Modal */}
      {webcamModalOpen && (
        <div
          className="bsg-overlay"
          onClick={() => {
            stopWebcamSession();
            setWebcamModalOpen(false);
          }}
        >
          <div className="bsg-sheet" style={{ maxWidth: 660, width: '100%', padding: 22 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>Record Sign With Webcam</h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  stopWebcamSession();
                  setWebcamModalOpen(false);
                }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="studio-webcam-stage">
              <video ref={webcamVideoRef} muted playsInline style={{ display: 'none' }} />
              <canvas ref={webcamCanvasRef} width={640} height={480} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              {countdownNum > 0 && <div className="studio-webcam-countdown">{countdownNum}</div>}
              {webcamStatus === 'loading' && (
                <div className="studio-webcam-overlay">Initializing MediaPipe Holistic…</div>
              )}
              {webcamStatus === 'error' && (
                <div className="studio-webcam-overlay" style={{ color: '#f87171' }}>{webcamError}</div>
              )}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', marginTop: 14, alignItems: 'center' }}>
              <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                Captured frames: {recordedFrames.length}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                {webcamStatus !== 'recording' ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={webcamStatus !== 'ready'}
                    onClick={startWebcamRecordingWithCountdown}
                  >
                    <Camera size={14} aria-hidden="true" /> Start Capture (3s)
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => {
                      webcamRecordingRef.current = false;
                      setWebcamStatus('ready');
                    }}
                  >
                    <Square size={14} aria-hidden="true" /> Stop Recording
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={recordedFrames.length < 3 || webcamStatus === 'recording'}
                  onClick={applyWebcamRecording}
                >
                  <Check size={14} aria-hidden="true" /> Load Into Studio
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Queue Drawer Modal */}
      {queueModalOpen && user?.isAdmin && (
        <div className="bsg-overlay" onClick={() => setQueueModalOpen(false)}>
          <div className="bsg-sheet" style={{ maxWidth: 760, width: '100%', padding: 22 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>Animation Studio Submissions</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setQueueModalOpen(false)}>
                <X size={16} />
              </button>
            </div>
            {queueRows.length === 0 ? (
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', padding: '20px 0' }}>No animation submissions yet.</p>
            ) : (
              <div className="scroll-x" style={{ maxHeight: 380 }}>
                <table className="bsg-tbl">
                  <thead>
                    <tr>
                      <th>Word</th>
                      <th>Lang</th>
                      <th>Contributor</th>
                      <th>Frames</th>
                      <th>Status</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {queueRows.map((row) => (
                      <tr key={row.id}>
                        <td style={{ fontWeight: 600 }}>{row.word}</td>
                        <td className="mono">{String(row.lang || 'fsl').toUpperCase()}</td>
                        <td>{row.username}</td>
                        <td className="mono">{row.frame_count}</td>
                        <td>
                          <span className={`badge ${row.status === 'APPROVED' ? 'badge-green' : row.status === 'REJECTED' ? 'badge-red' : 'badge-amber'}`}>
                            {row.status}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => loadEditSubmission(row.id)}
                          >
                            Inspect in 3D
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
      <SpotlightTour open={tourOpen} onClose={() => setTourOpen(false)} steps={STUDIO_TOUR_STEPS} />
    </div>
  );
};

export default StudioPage;
