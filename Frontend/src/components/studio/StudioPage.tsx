import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Anchor,
  ArrowLeftRight,
  Camera,
  Check,
  Clipboard,
  ClipboardPaste,
  Copy,
  Download,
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
import StudioViewport3D, { type GizmoTool } from './StudioViewport3D';
import StudioCanvas2D from './StudioCanvas2D';
import {
  anchorHandsToWrists,
  applyFaceControls,
  applyHandControls,
  applyHandPreset,
  bakeSpeedRetiming,
  cloneFrame,
  cloneFrames,
  createNeutralPoseFrame,
  createNeutralSequence,
  extractFaceControls,
  extractHandControls,
  interpolateRange,
  mirrorPoseFrame,
  moveJointMP,
  rotateJointEuler,
  smoothTimelineFrames,
  stretchJointScale,
  type HandPresetId,
  type HandSide,
  type StudioJointId,
} from './studioMath';
import {
  drawHolisticOverlay,
  extractFramesFromVideoFile,
  loadBrowserHolistic,
  resultsToPoseFrame,
} from './videoCaptureExtractor';

const LOCAL_API = '/api';
const VM_API = '/vm-api';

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
const PRESET_LIST: { id: HandPresetId; label: string }[] = [
  { id: 'open', label: 'Open 5' },
  { id: 'point', label: 'Point (You)' },
  { id: 'fist', label: 'Fist (Sorry)' },
  { id: 'ily', label: 'ILY' },
  { id: 'pinch', label: 'Pinch / O' },
  { id: 'three', label: 'Three / W' },
  { id: 'relaxed', label: 'Relaxed' },
];

const QUICK_WORDS = ['you', 'good morning', 'thank you', 'sorry', 'help', 'water'];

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

  // Document / clip metadata
  const [word, setWord] = useState<string>(initialWord || 'you');
  const [lang, setLang] = useState<'fsl' | 'asl'>(initialLang || 'fsl');
  const [sourceType, setSourceType] = useState<'manual' | 'video_import' | 'webcam' | 'blank'>('manual');
  const [notes, setNotes] = useState<string>('');
  const [refVideoUrl, setRefVideoUrl] = useState<string | null>('/videos/you.mp4');
  const [showRefPip, setShowRefPip] = useState<boolean>(false);

  // Timeline state + Undo/Redo stacks
  const [frames, setFrames] = useState<PoseFrame[]>(() => createNeutralSequence(28));
  const [frameIdx, setFrameIdx] = useState<number>(0);
  const [keyframes, setKeyframes] = useState<Set<number>>(() => new Set([0, 27]));
  const [tweenAnchorA, setTweenAnchorA] = useState<number>(0);
  const [tweenAnchorB, setTweenAnchorB] = useState<number>(15);
  const [copiedPose, setCopiedPose] = useState<PoseFrame | null>(null);

  const [undoStack, setUndoStack] = useState<PoseFrame[][]>([]);
  const [redoStack, setRedoStack] = useState<PoseFrame[][]>([]);
  const strokeBaselineRef = useRef<PoseFrame[] | null>(null);

  // Transport & playback controls
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loopPlay, setLoopPlay] = useState<boolean>(true);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [bakeSpeed, setBakeSpeed] = useState<number>(1.0);
  const baseFps = 24;

  // Viewport & gizmo tools
  const [viewMode, setViewMode] = useState<'3d' | 'split' | '2d'>('3d');
  const [gizmoTool, setGizmoTool] = useState<GizmoTool>('translate');
  const [selectedJoint, setSelectedJoint] = useState<StudioJointId | null>('R_WRIST');
  const [showRig, setShowRig] = useState<boolean>(true);
  const [autoElbowIk, setAutoElbowIk] = useState<boolean>(true);
  const [onionSkin, setOnionSkin] = useState<boolean>(true);

  // Inspector controls
  const [inspectorTab, setInspectorTab] = useState<'hand' | 'transform' | 'face' | 'clip'>('hand');
  const [activeHandSide, setActiveHandSide] = useState<HandSide>('right');

  // Loading & submission status
  const [loadingWord, setLoadingWord] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [activeReviewEdit, setActiveReviewEdit] = useState<any | null>(null);
  const [reviewNotes, setReviewNotes] = useState<string>('');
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

  const safeIdx = Math.min(Math.max(0, frameIdx), Math.max(0, frames.length - 1));
  const currentFrame = frames[safeIdx] || createNeutralPoseFrame();

  const pushUndoSnapshot = useCallback((snapshotFrames: PoseFrame[]) => {
    setUndoStack((prev) => [...prev.slice(-29), cloneFrames(snapshotFrames)]);
    setRedoStack([]);
  }, []);

  const commitFramesMutation = useCallback(
    (nextFrames: PoseFrame[], nextIdx?: number) => {
      pushUndoSnapshot(frames);
      setFrames(nextFrames);
      if (nextIdx !== undefined) {
        setFrameIdx(Math.min(Math.max(0, nextIdx), Math.max(0, nextFrames.length - 1)));
      }
    },
    [frames, pushUndoSnapshot],
  );

  const handleLiveCurrentFrameEdit = useCallback((updatedFrame: PoseFrame) => {
    setFrames((prev) => {
      if (safeIdx < 0 || safeIdx >= prev.length) return prev;
      const copy = prev.slice();
      copy[safeIdx] = updatedFrame;
      return copy;
    });
    setKeyframes((prev) => {
      if (prev.has(safeIdx)) return prev;
      const n = new Set(prev);
      n.add(safeIdx);
      return n;
    });
  }, [safeIdx]);

  const handleBeginStroke = useCallback(() => {
    strokeBaselineRef.current = cloneFrames(frames);
  }, [frames]);

  const handleEndStroke = useCallback(() => {
    if (strokeBaselineRef.current) {
      pushUndoSnapshot(strokeBaselineRef.current);
      strokeBaselineRef.current = null;
    }
  }, [pushUndoSnapshot]);

  const undo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setRedoStack((r) => [...r.slice(-29), cloneFrames(frames)]);
      setFrames(previous);
      setFrameIdx((idx) => Math.min(idx, Math.max(0, previous.length - 1)));
      return prev.slice(0, -1);
    });
  }, [frames]);

  const redo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const restored = prev[prev.length - 1];
      setUndoStack((u) => [...u.slice(-29), cloneFrames(frames)]);
      setFrames(restored);
      setFrameIdx((idx) => Math.min(idx, Math.max(0, restored.length - 1)));
      return prev.slice(0, -1);
    });
  }, [frames]);

  // Load skeleton for a word from VM2
  const loadWordSkeleton = useCallback(
    async (targetWord: string, targetLang: 'fsl' | 'asl' = lang) => {
      const clean = targetWord.trim().toLowerCase();
      if (!clean) return;
      setLoadingWord(true);
      setIsPlaying(false);
      setActiveReviewEdit(null);
      try {
        const res = await fetch(`${VM_API}/skeleton/${targetLang}/${encodeURIComponent(clean)}?mode=mixed`);
        const data = await res.json().catch(() => null);
        if (res.ok && Array.isArray(data?.frames) && data.frames.length > 0) {
          pushUndoSnapshot(frames);
          setWord(data.word || clean);
          setLang(data.lang === 'asl' ? 'asl' : targetLang);
          setFrames(data.frames);
          setFrameIdx(0);
          setKeyframes(new Set([0, data.frames.length - 1]));
          setTweenAnchorA(0);
          setTweenAnchorB(Math.min(15, data.frames.length - 1));
          setSourceType('manual');
          setRefVideoUrl(data.url || data.remote_url || `/videos/${encodeURIComponent(clean)}.mp4`);
          toast.success(`Loaded "${data.word || clean}" (${data.frames.length} frames)`);
        } else {
          toast.info(`No existing skeleton found for "${clean}". Loaded a neutral rig so you can author it fresh.`);
          pushUndoSnapshot(frames);
          const fresh = createNeutralSequence(28);
          setWord(clean);
          setFrames(fresh);
          setFrameIdx(0);
          setKeyframes(new Set([0, fresh.length - 1]));
          setSourceType('blank');
          setRefVideoUrl(`/videos/${encodeURIComponent(clean)}.mp4`);
        }
      } catch {
        toast.error('Could not reach sign API. Starting from neutral rig.');
      } finally {
        setLoadingWord(false);
      }
    },
    [frames, lang, pushUndoSnapshot, toast],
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
          pushUndoSnapshot(frames);
          setActiveReviewEdit(e);
          setReviewNotes(e.reviewNotes || '');
          setWord(e.word);
          setLang(e.lang === 'asl' ? 'asl' : 'fsl');
          setNotes(e.notes || '');
          setSourceType(e.sourceType || 'manual');
          setFrames(e.frames);
          setFrameIdx(0);
          setKeyframes(new Set([0, e.frames.length - 1]));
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
    [frames, pushUndoSnapshot, toast, user],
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

  // Consume initial word or reviewEditId on mount/navigation
  const loadedInitialRef = useRef<string | null>(null);
  useEffect(() => {
    const sig = reviewEditId ? `edit:${reviewEditId}` : initialWord ? `word:${initialWord}:${initialLang}` : 'default';
    if (loadedInitialRef.current === sig) return;
    loadedInitialRef.current = sig;

    if (reviewEditId && user) {
      loadEditSubmission(reviewEditId);
    } else if (initialWord) {
      loadWordSkeleton(initialWord, initialLang);
    } else {
      loadWordSkeleton('you', 'fsl');
    }
    onConsumedInitial?.();
  }, [reviewEditId, initialWord, initialLang, user, loadEditSubmission, loadWordSkeleton, onConsumedInitial]);

  useEffect(() => {
    if (user?.isAdmin) {
      loadAdminQueue();
    }
  }, [user, loadAdminQueue]);

  // Animation playback loop driven cleanly by playbackSpeed
  useEffect(() => {
    if (!isPlaying || frames.length <= 1) return;
    const intervalMs = Math.max(12, 1000 / (baseFps * playbackSpeed));
    const timer = window.setInterval(() => {
      setFrameIdx((idx) => {
        const next = idx + 1;
        if (next >= frames.length) {
          if (loopPlay) return 0;
          setIsPlaying(false);
          return frames.length - 1;
        }
        return next;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, frames.length, playbackSpeed, loopPlay]);

  // Blender-like Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (importModalOpen || webcamModalOpen || queueModalOpen) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setFrameIdx((i) => Math.min(frames.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setFrameIdx((i) => Math.max(0, i - 1));
      } else if (e.key.toLowerCase() === 'g') {
        setGizmoTool('translate');
      } else if (e.key.toLowerCase() === 'r') {
        setGizmoTool('rotate');
      } else if (e.key.toLowerCase() === 's') {
        setGizmoTool('scale');
      } else if (e.key.toLowerCase() === 'v') {
        setGizmoTool('select');
      } else if (e.key.toLowerCase() === 'k') {
        setKeyframes((prev) => {
          const next = new Set(prev);
          if (next.has(safeIdx)) next.delete(safeIdx);
          else next.add(safeIdx);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [frames.length, safeIdx, undo, redo, importModalOpen, webcamModalOpen, queueModalOpen]);

  // Hand & Face live derived state for active frame
  const handCtrls = useMemo(() => extractHandControls(currentFrame, activeHandSide), [currentFrame, activeHandSide]);
  const faceCtrls = useMemo(() => extractFaceControls(currentFrame), [currentFrame]);

  // Quick mutators for Inspector controls
  const mutateCurrentFrame = (updater: (f: PoseFrame) => PoseFrame) => {
    const nextFrames = frames.slice();
    nextFrames[safeIdx] = updater(currentFrame);
    commitFramesMutation(nextFrames);
    setKeyframes((prev) => new Set(prev).add(safeIdx));
  };

  // Sync hand panel automatically when selecting L/R wrist or elbow
  useEffect(() => {
    if (selectedJoint === 'L_WRIST' || selectedJoint === 'L_ELBOW' || selectedJoint === 'L_SHOULDER') {
      setActiveHandSide('left');
    } else if (selectedJoint === 'R_WRIST' || selectedJoint === 'R_ELBOW' || selectedJoint === 'R_SHOULDER') {
      setActiveHandSide('right');
    } else if (selectedJoint === 'HEAD') {
      setInspectorTab('face');
    }
  }, [selectedJoint]);

  // Timeline operations
  const insertFrameAfter = () => {
    const next = frames.slice();
    const copy = cloneFrame(currentFrame);
    next.splice(safeIdx + 1, 0, copy);
    commitFramesMutation(next, safeIdx + 1);
  };

  const deleteCurrentFrame = () => {
    if (frames.length <= 2) {
      toast.info('Animation must keep at least 2 frames.');
      return;
    }
    const next = frames.slice();
    next.splice(safeIdx, 1);
    commitFramesMutation(next, Math.min(safeIdx, next.length - 1));
  };

  const handleTweenRange = (easing: 'linear' | 'easeInOut') => {
    const a = Math.min(tweenAnchorA, tweenAnchorB);
    const b = Math.max(tweenAnchorA, tweenAnchorB);
    if (b - a < 2) {
      toast.info('Pick Anchor A and Anchor B at least 2 frames apart to tween.');
      return;
    }
    commitFramesMutation(interpolateRange(frames, a, b, easing));
    toast.success(`Interpolated frames ${a} -> ${b} (${easing})`);
  };

  const handleTrimToAnchors = () => {
    const a = clampVal(Math.min(tweenAnchorA, tweenAnchorB), 0, frames.length - 1);
    const b = clampVal(Math.max(tweenAnchorA, tweenAnchorB), 0, frames.length - 1);
    if (b - a < 2) {
      toast.info('Select a valid range (A < B) before trimming.');
      return;
    }
    const sliced = cloneFrames(frames.slice(a, b + 1));
    commitFramesMutation(sliced, 0);
    setTweenAnchorA(0);
    setTweenAnchorB(sliced.length - 1);
    setKeyframes(new Set([0, sliced.length - 1]));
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
      toast.error('Enter a target word first.');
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
          lang,
          sourceType,
          notes,
          speedScale: bakeSpeed,
          frames,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        toast.success(`Submitted "${cleanWord}" (${data.frameCount} frames) for admin review.`);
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
      toast.error('Enter a target word first.');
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
          lang,
          sourceType,
          notes,
          speedScale: bakeSpeed,
          frames,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        toast.success(`Pushed live override for "${cleanWord}" (${lang.toUpperCase()})!`);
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
          reviewNotes,
          frames: action === 'APPROVE' ? frames : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        toast.success(
          action === 'APPROVE'
            ? `Approved & pushed live fix for "${activeReviewEdit.word}"!`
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
    a.download = `${word.trim().toLowerCase() || 'sign'}_${lang}.json`;
    a.click();
    URL.revokeObjectURL(url);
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
        maxFrames: 240,
        signal: abortCtrl.signal,
        onProgress: (pct, fCount) => {
          setImportProgress({ active: true, pct, frames: fCount, error: '' });
        },
      });
      commitFramesMutation(anchorHandsToWrists(extracted), 0);
      setSourceType('video_import');
      setTweenAnchorA(0);
      setTweenAnchorB(Math.max(1, extracted.length - 1));
      setKeyframes(new Set([0, extracted.length - 1]));
      setImportModalOpen(false);
      setImportProgress({ active: false, pct: 100, frames: extracted.length, error: '' });
      toast.success(`Imported ${extracted.length} tracked frames from ${file.name}`);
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
    const cleanFrames = anchorHandsToWrists(recordedFrames);
    commitFramesMutation(cleanFrames, 0);
    setSourceType('webcam');
    setTweenAnchorA(0);
    setTweenAnchorB(cleanFrames.length - 1);
    setKeyframes(new Set([0, cleanFrames.length - 1]));
    stopWebcamSession();
    setWebcamModalOpen(false);
    toast.success(`Loaded ${cleanFrames.length} recorded webcam frames into timeline!`);
  };

  return (
    <div className="bsg-container studio-page">
      {/* Header & Word Bar */}
      <div className="studio-header">
        <div className="studio-title-row">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ fontSize: 'clamp(1.25rem, 2.2vw, 1.65rem)', fontWeight: 600, letterSpacing: '-0.02em' }}>
                3D Pose &amp; Sign Studio
              </h1>
              <span className="badge badge-green">
                {user?.isAdmin ? 'Admin Publish Mode' : user ? 'Contributor Mode' : 'Sandbox Preview'}
              </span>
              {activeReviewEdit && (
                <span className="badge badge-amber">
                  Reviewing Edit #{activeReviewEdit.id} ({activeReviewEdit.username})
                </span>
              )}
            </div>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)', marginTop: 3 }}>
              Drag, rotate, or stretch 3D joints frame-by-frame, import videos or record webcam clips, and submit fixes.
            </p>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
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
            <select
              className="bsg-select"
              aria-label="Sign language dataset"
              value={lang}
              onChange={(e) => setLang(e.target.value as 'fsl' | 'asl')}
              style={{ width: 92 }}
            >
              <option value="fsl">FSL</option>
              <option value="asl">ASL</option>
            </select>
            <input
              type="text"
              className="input"
              aria-label="Target sign word"
              placeholder="Word to edit (e.g. you)…"
              value={word}
              onChange={(e) => setWord(e.target.value)}
              style={{ minWidth: 165, maxWidth: 220 }}
            />
            <button type="submit" className="btn btn-outline btn-sm" disabled={loadingWord}>
              <RefreshCw size={13} className={loadingWord ? 'bsg-spin' : ''} aria-hidden="true" />
              Load Sign
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                commitFramesMutation(createNeutralSequence(28), 0);
                setSourceType('blank');
                setActiveReviewEdit(null);
                toast.info('Initialized fresh 28-frame neutral timeline.');
              }}
            >
              <Plus size={13} aria-hidden="true" /> New Blank
            </button>
          </form>

          <div className="studio-quick-chips" aria-label="Quick word presets">
            {QUICK_WORDS.map((w) => (
              <button
                key={w}
                type="button"
                className={`bsg-chip${word.toLowerCase() === w ? ' is-active' : ''}`}
                onClick={() => loadWordSkeleton(w, lang)}
              >
                {w}
              </button>
            ))}
          </div>

          <div className="studio-publish-group">
            {onTestInTranslator && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onTestInTranslator(word.trim() || 'you', lang)}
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
              <Send size={13} aria-hidden="true" /> Submit Edit
            </button>
            {user?.isAdmin && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleDirectAdminPush}
                disabled={submitting}
              >
                <Check size={14} aria-hidden="true" /> Push Live Fix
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
            padding: '12px 16px',
            marginBottom: 12,
            borderColor: 'color-mix(in srgb, var(--amber) 45%, transparent)',
            background: 'var(--amber-soft)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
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
        <aside className="studio-left-tools card" aria-label="Transform tools">
          <button
            type="button"
            className={`studio-tool-btn${gizmoTool === 'select' ? ' is-active' : ''}`}
            title="Select Joint (V)"
            onClick={() => setGizmoTool('select')}
          >
            <KeyRound size={16} aria-hidden="true" />
            <span>Select</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${gizmoTool === 'translate' ? ' is-active' : ''}`}
            title="Drag / Move Joint (G)"
            onClick={() => setGizmoTool('translate')}
          >
            <Move size={16} aria-hidden="true" />
            <span>Move</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${gizmoTool === 'rotate' ? ' is-active' : ''}`}
            title="Rotate Joint (R)"
            onClick={() => setGizmoTool('rotate')}
          >
            <RotateCw size={16} aria-hidden="true" />
            <span>Rotate</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${gizmoTool === 'scale' ? ' is-active' : ''}`}
            title="Stretch / Scale Limb or Hand (S)"
            onClick={() => setGizmoTool('scale')}
          >
            <Scaling size={16} aria-hidden="true" />
            <span>Stretch</span>
          </button>

          <div className="studio-tool-sep" />

          <button
            type="button"
            className={`studio-tool-btn${showRig ? ' is-active' : ''}`}
            title="Show 3D Armature Bones"
            onClick={() => setShowRig((v) => !v)}
          >
            <Activity size={16} aria-hidden="true" />
            <span>Rig</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${autoElbowIk ? ' is-active' : ''}`}
            title="Natural Auto-Elbow IK"
            onClick={() => setAutoElbowIk((v) => !v)}
          >
            <Anchor size={16} aria-hidden="true" />
            <span>IK</span>
          </button>
          <button
            type="button"
            className={`studio-tool-btn${onionSkin ? ' is-active' : ''}`}
            title="2D Onion Skin Ghosting"
            onClick={() => setOnionSkin((v) => !v)}
          >
            <Layers size={16} aria-hidden="true" />
            <span>Onion</span>
          </button>

          <div className="studio-tool-sep" />

          <button
            type="button"
            className="studio-tool-btn"
            title="Undo (Ctrl+Z)"
            disabled={undoStack.length === 0}
            onClick={undo}
          >
            <Undo2 size={16} aria-hidden="true" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            className="studio-tool-btn"
            title="Redo (Ctrl+Shift+Z)"
            disabled={redoStack.length === 0}
            onClick={redo}
          >
            <Redo2 size={16} aria-hidden="true" />
            <span>Redo</span>
          </button>
        </aside>

        {/* Center Interactive Stage */}
        <section className="studio-stage-card card">
          <div className="studio-stage-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <div className="bsg-seg" role="group" aria-label="Viewport layout">
                <button type="button" aria-pressed={viewMode === '3d'} onClick={() => setViewMode('3d')}>
                  3D Rig
                </button>
                <button type="button" aria-pressed={viewMode === 'split'} onClick={() => setViewMode('split')}>
                  Split 3D + 2D
                </button>
                <button type="button" aria-pressed={viewMode === '2d'} onClick={() => setViewMode('2d')}>
                  2D Landmarks
                </button>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${showRefPip ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setShowRefPip((v) => !v)}
              >
                <Video size={13} aria-hidden="true" /> Reference
              </button>
            </div>

            <div className="studio-joint-pills" aria-label="Active joint target">
              {JOINT_LABELS.map((j) => (
                <button
                  key={j.id}
                  type="button"
                  className={`studio-joint-pill${selectedJoint === j.id ? ' is-active' : ''}`}
                  onClick={() => setSelectedJoint(j.id)}
                >
                  {j.label}
                </button>
              ))}
            </div>
          </div>

          <div className={`studio-canvas-area${viewMode === 'split' ? ' is-split' : ''}`}>
            {viewMode !== '2d' && (
              <StudioViewport3D
                frame={currentFrame}
                isPlaying={isPlaying}
                selectedJoint={selectedJoint}
                gizmoTool={gizmoTool}
                showRig={showRig}
                autoElbowIk={autoElbowIk}
                onSelectJoint={setSelectedJoint}
                onLiveFrameChange={handleLiveCurrentFrameEdit}
                onBeginStroke={handleBeginStroke}
                onEndStroke={handleEndStroke}
              />
            )}
            {viewMode !== '3d' && (
              <StudioCanvas2D
                frame={currentFrame}
                prevFrame={safeIdx > 1 ? frames[safeIdx - 2] : frames[0]}
                nextFrame={safeIdx + 2 < frames.length ? frames[safeIdx + 2] : frames[frames.length - 1]}
                onionSkin={onionSkin}
                onLiveFrameChange={handleLiveCurrentFrameEdit}
                onBeginStroke={handleBeginStroke}
                onEndStroke={handleEndStroke}
              />
            )}

            {showRefPip && refVideoUrl && (
              <div className="studio-ref-pip">
                <div className="studio-ref-pip__bar">
                  <span>Reference · {word}</span>
                  <button type="button" className="btn btn-ghost btn-sm" style={{ padding: '0 4px' }} onClick={() => setShowRefPip(false)}>
                    <X size={12} />
                  </button>
                </div>
                <video src={refVideoUrl} controls loop autoPlay muted playsInline />
              </div>
            )}
          </div>
        </section>

        {/* Right Inspector Panel */}
        <aside className="studio-inspector card">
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
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div className="bsg-seg" role="group" aria-label="Target hand">
                    <button type="button" aria-pressed={activeHandSide === 'right'} onClick={() => setActiveHandSide('right')}>
                      Right Hand
                    </button>
                    <button type="button" aria-pressed={activeHandSide === 'left'} onClick={() => setActiveHandSide('left')}>
                      Left Hand
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    title="Rotate wrist axis"
                    onClick={() => {
                      setSelectedJoint(activeHandSide === 'right' ? 'R_WRIST' : 'L_WRIST');
                      setGizmoTool('rotate');
                    }}
                  >
                    <RotateCw size={13} /> Pivot
                  </button>
                </div>

                <div>
                  <span className="bsg-label" style={{ marginBottom: 6 }}>Quick Handshapes</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {PRESET_LIST.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="bsg-chip"
                        onClick={() => mutateCurrentFrame((f) => applyHandPreset(f, activeHandSide, p.id))}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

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
                    onChange={(e) => {
                      const nextScale = Number(e.target.value);
                      mutateCurrentFrame((f) => applyHandControls(f, activeHandSide, { ...handCtrls, scale: nextScale }));
                    }}
                  />
                </div>

                <div className="studio-finger-list">
                  <span className="bsg-label" style={{ marginBottom: 4 }}>Finger Curl &amp; Splay</span>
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
                          step={0.02}
                          aria-label={`${fname} curl`}
                          value={param.curl}
                          onChange={(e) => {
                            const curl = Number(e.target.value);
                            const nextFingers = handCtrls.fingers.map((fp, i) =>
                              i === idx ? { ...fp, curl } : { ...fp },
                            ) as typeof handCtrls.fingers;
                            mutateCurrentFrame((f) =>
                              applyHandControls(f, activeHandSide, { ...handCtrls, fingers: nextFingers }),
                            );
                          }}
                        />
                        <div className="studio-splay-row">
                          <span>Splay</span>
                          <input
                            type="range"
                            min={-0.35}
                            max={0.4}
                            step={0.02}
                            aria-label={`${fname} splay`}
                            value={param.splay}
                            onChange={(e) => {
                              const splay = Number(e.target.value);
                              const nextFingers = handCtrls.fingers.map((fp, i) =>
                                i === idx ? { ...fp, splay } : { ...fp },
                              ) as typeof handCtrls.fingers;
                              mutateCurrentFrame((f) =>
                                applyHandControls(f, activeHandSide, { ...handCtrls, fingers: nextFingers }),
                              );
                            }}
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
                  Precision nudges for <strong style={{ color: 'var(--fg)' }}>{selectedJoint || 'None'}</strong> (frame #{safeIdx}).
                </p>

                {selectedJoint ? (
                  <>
                    <div>
                      <span className="bsg-label">Nudge Position (Move)</span>
                      <div className="studio-nudge-grid">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => moveJointMP(f, selectedJoint, -0.025, 0, 0, autoElbowIk))}>X −</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => moveJointMP(f, selectedJoint, 0.025, 0, 0, autoElbowIk))}>X +</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => moveJointMP(f, selectedJoint, 0, -0.025, 0, autoElbowIk))}>Up</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => moveJointMP(f, selectedJoint, 0, 0.025, 0, autoElbowIk))}>Down</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => moveJointMP(f, selectedJoint, 0, 0, -0.05, autoElbowIk))}>Fwd</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => moveJointMP(f, selectedJoint, 0, 0, 0.05, autoElbowIk))}>Back</button>
                      </div>
                    </div>

                    <div>
                      <span className="bsg-label">Rotate Euler Step (12 deg)</span>
                      <div className="studio-nudge-grid">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => rotateJointEuler(f, selectedJoint, 0.21, 0, 0))}>Pitch +</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => rotateJointEuler(f, selectedJoint, -0.21, 0, 0))}>Pitch −</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => rotateJointEuler(f, selectedJoint, 0, 0.21, 0))}>Yaw +</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => rotateJointEuler(f, selectedJoint, 0, -0.21, 0))}>Yaw −</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => rotateJointEuler(f, selectedJoint, 0, 0, 0.21))}>Roll +</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => mutateCurrentFrame((f) => rotateJointEuler(f, selectedJoint, 0, 0, -0.21))}>Roll −</button>
                      </div>
                    </div>

                    <div>
                      <span className="bsg-label">Stretch / Reach</span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button type="button" className="btn btn-outline btn-sm" style={{ flex: 1 }} onClick={() => mutateCurrentFrame((f) => stretchJointScale(f, selectedJoint, 0.92))}>
                          Shrink 8%
                        </button>
                        <button type="button" className="btn btn-outline btn-sm" style={{ flex: 1 }} onClick={() => mutateCurrentFrame((f) => stretchJointScale(f, selectedJoint, 1.08))}>
                          Stretch 8%
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <p style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)' }}>
                    Click a joint sphere in the 3D scene to edit it.
                  </p>
                )}

                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'grid', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => mutateCurrentFrame((f) => mirrorPoseFrame(f))}
                  >
                    <FlipHorizontal2 size={14} aria-hidden="true" /> Mirror Left ↔ Right Frame
                  </button>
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
                    onChange={(e) =>
                      mutateCurrentFrame((f) => applyFaceControls(f, { ...faceCtrls, headYaw: Number(e.target.value) }))
                    }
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
                    onChange={(e) =>
                      mutateCurrentFrame((f) => applyFaceControls(f, { ...faceCtrls, headPitch: Number(e.target.value) }))
                    }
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
                    onChange={(e) =>
                      mutateCurrentFrame((f) => applyFaceControls(f, { ...faceCtrls, headRoll: Number(e.target.value) }))
                    }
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
                    step={0.04}
                    value={faceCtrls.smile}
                    onChange={(e) =>
                      mutateCurrentFrame((f) => applyFaceControls(f, { ...faceCtrls, smile: Number(e.target.value) }))
                    }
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
                    step={0.04}
                    value={faceCtrls.jawOpen}
                    onChange={(e) =>
                      mutateCurrentFrame((f) => applyFaceControls(f, { ...faceCtrls, jawOpen: Number(e.target.value) }))
                    }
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
                    step={0.05}
                    value={faceCtrls.browUp}
                    onChange={(e) =>
                      mutateCurrentFrame((f) => applyFaceControls(f, { ...faceCtrls, browUp: Number(e.target.value) }))
                    }
                  />
                </div>
              </div>
            )}

            {inspectorTab === 'clip' && (
              <div className="studio-insp-stack">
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
                    style={{ marginTop: 6 }}
                    onClick={() => {
                      const next = bakeSpeedRetiming(frames, bakeSpeed);
                      commitFramesMutation(next, 0);
                      setBakeSpeed(1.0);
                      toast.success(`Resampled clip to ${next.length} frames.`);
                    }}
                  >
                    Bake {bakeSpeed.toFixed(1)}x Timing Into Frames
                  </button>
                </div>

                <div style={{ display: 'grid', gap: 6 }}>
                  <span className="bsg-label">Whole-Clip Cleanup</span>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      commitFramesMutation(smoothTimelineFrames(frames, 1));
                      toast.success('Smoothed jitter across timeline.');
                    }}
                  >
                    <Sparkles size={13} aria-hidden="true" /> Smooth Jitter Pass
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      commitFramesMutation(anchorHandsToWrists(frames));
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
                    rows={3}
                    placeholder="Describe what you fixed (e.g. Straightened index finger on frames 8–22 for 'you')…"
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
      <section className="studio-timeline card" aria-label="Animation timeline and dopesheet">
        <div className="studio-timeline-toolbar">
          <div className="studio-transport">
            <button type="button" className="btn btn-ghost btn-sm" title="First frame" onClick={() => { setIsPlaying(false); setFrameIdx(0); }}>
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
            <button type="button" className="btn btn-ghost btn-sm" title="Last frame" onClick={() => { setIsPlaying(false); setFrameIdx(frames.length - 1); }}>
              <SkipForward size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`btn btn-sm ${loopPlay ? 'btn-outline' : 'btn-ghost'}`}
              onClick={() => setLoopPlay((l) => !l)}
            >
              Loop
            </button>
            <select
              className="bsg-select"
              aria-label="Preview playback speed"
              value={playbackSpeed}
              onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
              style={{ width: 78, padding: '4px 8px', fontSize: 12 }}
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
          </div>

          <div className="studio-timeline-ops">
            <button type="button" className="btn btn-outline btn-sm" onClick={insertFrameAfter}>
              <Copy size={13} aria-hidden="true" /> + Dup Frame
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={deleteCurrentFrame}>
              <Trash2 size={13} aria-hidden="true" /> Del Frame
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
              onClick={() => copiedPose && mutateCurrentFrame(() => cloneFrame(copiedPose))}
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
            <button type="button" className="btn btn-outline btn-sm" onClick={() => handleTweenRange('easeInOut')}>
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
              setIsPlaying(false);
              setFrameIdx(Number(e.target.value));
            }}
            className="studio-scrubber-input"
          />
          <div className="studio-dopesheet-cells">
            {frames.map((_, idx) => {
              const isCur = idx === safeIdx;
              const isKey = keyframes.has(idx);
              const inRange =
                idx >= Math.min(tweenAnchorA, tweenAnchorB) &&
                idx <= Math.max(tweenAnchorA, tweenAnchorB);
              return (
                <button
                  key={idx}
                  type="button"
                  title={`Frame ${idx + 1}${isKey ? ' (Keyframe)' : ''}`}
                  className={`studio-frame-cell${isCur ? ' is-current' : ''}${isKey ? ' is-key' : ''}${inRange ? ' is-in-range' : ''}`}
                  onClick={() => {
                    setIsPlaying(false);
                    setFrameIdx(idx);
                  }}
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
              {countdownNum > 0 && (
                <div className="studio-webcam-countdown">{countdownNum}</div>
              )}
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
    </div>
  );
};

function clampVal(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

export default StudioPage;
