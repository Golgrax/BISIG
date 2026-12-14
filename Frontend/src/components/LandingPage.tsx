import React, { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Camera,
  FileText,
  Languages,
  Pause,
  Play,
  RefreshCw,
  Video,
} from 'lucide-react';
import Stepper, { Step } from './Stepper';
import { TiltCard } from './TiltCard';
import CobeGlobe from './artwork/CobeGlobe';
import AnimatedBeamFlow from './artwork/AnimatedBeamFlow';
import type { PageId } from './Navbar';

const SkeletonPlayer = lazy(() => import('./SkeletonPlayer'));
const ThreeWireframeTerrain = lazy(() => import('./artwork/ThreeWireframeTerrain'));
const Hero3DMan = lazy(() => import('./artwork/Hero3DMan'));

const DICTIONARY_TOTAL = 9814;
const DEFAULT_VERIFIED_COUNT = 9737;
const DICTIONARY_CATEGORIES = [
  { name: 'General', count: 9006 },
  { name: 'Greetings', count: 221 },
  { name: 'People', count: 131 },
  { name: 'Food', count: 96 },
  { name: 'Numbers', count: 77 },
  { name: 'Places', count: 71 },
  { name: 'Casual', count: 58 },
  { name: 'Time', count: 58 },
  { name: 'Family', count: 39 },
  { name: 'Fun', count: 33 },
  { name: 'Medical', count: 24 },
];

export interface TranslatorPrefill {
  text?: string;
  lang?: 'fsl' | 'asl';
  mode?: 'mixed' | 'pure';
  format?: 'skeleton' | 'avatar' | 'video' | 'full_skeleton_video';
  tab?: 't2s' | 's2t';
}

interface LandingPageProps {
  onOpenTranslator: (prefill?: TranslatorPrefill) => void;
  onOpenDictionary: (category?: string) => void;
  onNavigate: (page: PageId) => void;
}

const CAPABILITIES = ['text-to-sign', 'sign-to-text', 'pose blending', 'FSL dictionary'];

const SAMPLE_SIGNS = [
  { word: 'good morning', category: 'Greetings', note: 'Two-sign polite greeting' },
  { word: 'thank you (Variant A)', label: 'thank you', category: 'Greetings', note: 'Common gratitude sign' },
  { word: 'water', category: 'Food', note: 'Everyday essential sign' },
  { word: 'sorry', category: 'Casual', note: 'Apology expression' },
  { word: 'help', category: 'General', note: 'Assistance & support sign' },
];

const WORKBENCH_PHRASES = [
  { phrase: 'good morning', tokens: ['good', 'morning'], note: 'Direct FSL lookup across 2 words' },
  { phrase: 'thank you', tokens: ['thank you'], note: 'Matches FSL variant A/B automatically' },
  { phrase: 'water please', tokens: ['water', 'please'], note: '20-frame transition between signs' },
  { phrase: 'sorry help', tokens: ['sorry', 'help'], note: 'Blends neutral pose into action sign' },
];

const FAQS = [
  {
    q: 'How does BISIG handle missing Filipino Sign Language words?',
    a: 'In Mixed mode, the translation engine looks up the requested term in the FSL dataset first and falls back to ASL or letter-by-letter fingerspelling if an entry is unavailable. Pure mode restricts results strictly to the selected language.',
  },
  {
    q: 'Does Sign-to-Text send raw webcam video continuously to external servers?',
    a: 'MediaPipe Holistic runs directly in your browser to extract 543 body, hand, and face coordinates. The vision backend monitors wrist movement spread and only forwards subsampled frames when active signing movement exceeds the 4% activity threshold.',
  },
  {
    q: 'What visual formats can Text-to-Sign output?',
    a: 'You can render lightweight 30 FPS MediaPipe skeleton animations on canvas with smooth linear coordinate interpolation, play original sign reference clips, or generate combined skeleton video sequences with an optional human reference overlay.',
  },
  {
    q: 'How do community sign verifications work?',
    a: 'Signed-in users can review signs inside the Dictionary and submit whether a recorded sign is authentic or needs correction. Approved verifications earn contribution points and update the verified sign registry via the moderation panel.',
  },
  {
    q: 'Which browsers work best for camera tracking and voice input?',
    a: 'Modern desktop or mobile versions of Google Chrome, Microsoft Edge, and Safari support WebRTC camera access and MediaPipe Holistic. Voice input in Text-to-Sign uses the browser SpeechRecognition API where available.',
  },
];

const VIEWPORT_REVEAL = { once: false, amount: 0.12 } as const;
const REVEAL_EASE = [0.22, 1, 0.36, 1] as const;

const RollingWord: React.FC<{ index: number }> = ({ index }) => {
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  const [width, setWidth] = useState<number>();

  useLayoutEffect(() => {
    const el = refs.current[index % CAPABILITIES.length];
    if (el) setWidth(Math.ceil(el.getBoundingClientRect().width) + 2);
  }, [index]);

  return (
    <span className="lp-roll" style={{ minWidth: width }} aria-hidden="true">
      <span
        className="lp-roll__track"
        style={{ transform: `translateY(-${(index % CAPABILITIES.length) * 1.5}em)` }}
      >
        {CAPABILITIES.map((word, i) => (
          <span
            key={word}
            ref={(el) => {
              refs.current[i] = el;
            }}
          >
            {word}
          </span>
        ))}
      </span>
    </span>
  );
};

const LandingPage: React.FC<LandingPageProps> = ({
  onOpenTranslator,
  onOpenDictionary,
  onNavigate,
}) => {
  const videoElsRef = useRef<Record<string, HTMLVideoElement | null>>({});
  const skelCacheRef = useRef<Record<string, any[]>>({});
  const threeSlotRef = useRef<HTMLDivElement>(null);

  const [showThree, setShowThree] = useState(false);

  useEffect(() => {
    const el = threeSlotRef.current;
    if (!el || showThree) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setShowThree(true);
          obs.disconnect();
        }
      },
      { rootMargin: '360px 0px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [showThree]);

  const [capIdx, setCapIdx] = useState(0);
  const [heroView, setHeroView] = useState<'video' | 'skeleton'>('video');
  const [heroSkelFrames, setHeroSkelFrames] = useState<any[]>([]);
  const [heroSkelLoading, setHeroSkelLoading] = useState(false);
  const [heroSkelError, setHeroSkelError] = useState(false);

  // Mount the Hero 3D Formal Man only on desktop viewports (skip mobile/tablet for speed & layout clarity)
  const [isDesktopHero, setIsDesktopHero] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(min-width: 981px)').matches
      : true,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 981px)');
    const onChange = () => setIsDesktopHero(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const [verifiedCount, setVerifiedCount] = useState<number>(DEFAULT_VERIFIED_COUNT);
  const [totalCount, setTotalCount] = useState<number>(DICTIONARY_TOTAL);

  useEffect(() => {
    let active = true;
    fetch('/api/verified-signs')
      .then((res) => res.json())
      .then((data) => {
        if (active && typeof data?.count === 'number') setVerifiedCount(data.count);
        if (active && typeof data?.total === 'number') setTotalCount(data.total);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const [sampleIdx, setSampleIdx] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [firstVideoLoaded, setFirstVideoLoaded] = useState(false);
  const [failedWords, setFailedWords] = useState<Set<string>>(() => new Set());

  const [pipelineTab, setPipelineTab] = useState<'t2s' | 's2t'>('t2s');
  const [phraseIdx, setPhraseIdx] = useState(0);
  const [wbLang, setWbLang] = useState<'fsl' | 'asl'>('fsl');
  const [wbMode, setWbMode] = useState<'mixed' | 'pure'>('mixed');
  const [wbFormat, setWbFormat] = useState<'skeleton' | 'avatar' | 'video' | 'full_skeleton_video'>('skeleton');
  const [walkStep, setWalkStep] = useState(0);
  const [openFaqs, setOpenFaqs] = useState<Set<string>>(() => new Set([FAQS[0].q]));

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCapIdx((i) => (i + 1) % CAPABILITIES.length);
    }, 2800);
    return () => window.clearInterval(timer);
  }, []);

  const currentSample = SAMPLE_SIGNS[sampleIdx];
  const nextSample = SAMPLE_SIGNS[(sampleIdx + 1) % SAMPLE_SIGNS.length];
  const currentPhrase = WORKBENCH_PHRASES[phraseIdx];

  const advanceSample = () => {
    setIsPaused(false);
    setSampleIdx((i) => (i + 1) % SAMPLE_SIGNS.length);
  };

  // Fetch skeleton frames on-demand only when Pose preview mode is active
  useEffect(() => {
    if (heroView !== 'skeleton') return;
    const lookupWord = (currentSample.label || currentSample.word).toLowerCase();
    const nextLookup = (nextSample.label || nextSample.word).toLowerCase();

    const prefetchNext = () => {
      if (skelCacheRef.current[nextLookup]) return;
      fetch(`/vm-api/translate?text=${encodeURIComponent(nextLookup)}&lang=fsl&mode=mixed&format=full_skeleton`)
        .then((r) => r.json())
        .then((p) => {
          const nf = Array.isArray(p) ? p : p?.frames || p?.skeleton || p?.results?.[0]?.skeleton || [];
          if (Array.isArray(nf) && nf.length > 0) skelCacheRef.current[nextLookup] = nf;
        })
        .catch(() => {});
    };

    const cached = skelCacheRef.current[lookupWord];
    if (cached && cached.length > 0) {
      setHeroSkelFrames(cached);
      setHeroSkelError(false);
      prefetchNext();
      return;
    }

    let active = true;
    setHeroSkelLoading(true);
    setHeroSkelError(false);
    fetch(`/vm-api/translate?text=${encodeURIComponent(lookupWord)}&lang=fsl&mode=mixed&format=full_skeleton`)
      .then((res) => res.json())
      .then((parsed) => {
        if (!active) return;
        const frames = Array.isArray(parsed)
          ? parsed
          : parsed?.frames || parsed?.skeleton || parsed?.results?.[0]?.skeleton || [];
        if (Array.isArray(frames) && frames.length > 0) {
          skelCacheRef.current[lookupWord] = frames;
          setHeroSkelFrames(frames);
          prefetchNext();
        } else {
          setHeroSkelError(true);
        }
      })
      .catch(() => {
        if (active) setHeroSkelError(true);
      })
      .finally(() => {
        if (active) setHeroSkelLoading(false);
      });
    return () => {
      active = false;
    };
  }, [heroView, currentSample, nextSample]);

  const markVideoFailed = (word: string) => {
    setFailedWords((prev) => {
      if (prev.has(word)) return prev;
      const next = new Set(prev);
      next.add(word);
      return next;
    });
  };

  const togglePlay = () => {
    if (heroView === 'skeleton') {
      setIsPaused((p) => !p);
      return;
    }
    const v = videoElsRef.current[currentSample.word];
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setIsPaused(false);
    } else {
      v.pause();
      setIsPaused(true);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="lp-page">
        {/* ══ Hero: COBE 3D WebGL Globe + Live Sample Stage + Horizon Curve ══ */}
        <section className="lp-hero-universe" aria-label="Introduction">
          <div className="lp-hero-universe__glow" aria-hidden="true" />
          <div className="lp-hero-universe__stars" aria-hidden="true" />

          <div className="bsg-container lp-hero-grid">
            {/* Left Copy & Quick Translator Bar */}
            <div className="lp-hero-copy">
              <h1 className="lp-hero-title">
                Signs to Speech,{' '}
                <em className="lp-shiny">
                  Bridged.
                  <svg viewBox="0 0 600 20" preserveAspectRatio="none" aria-hidden="true">
                    <path d="M4 14 C 150 2, 300 4, 596 10" />
                  </svg>
                </em>
              </h1>

              <p className="lp-hero-lede">
                A bidirectional sign language translator with <RollingWord index={capIdx} />
                <span className="sr-only">{CAPABILITIES[capIdx]}</span> in your browser.
              </p>

              <div className="lp-hero-ask" role="region" aria-label="Quick phrase translator">
                <div className="lp-hero-ask__phrase">
                  <Languages size={17} style={{ color: '#1a7f37', flexShrink: 0 }} aria-hidden="true" />
                  <span className="lp-hero-ask__txt">“{currentSample.label || currentSample.word}”</span>
                </div>
                <div className="lp-hero-ask__btns">
                  <button type="button" className="lp-hero-ask__next" onClick={advanceSample}>
                    Next sign
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      onOpenTranslator({
                        text: currentSample.label || currentSample.word,
                        lang: 'fsl',
                        format: 'skeleton',
                        tab: 't2s',
                      })
                    }
                  >
                    Translate <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="lp-hero-actions">
                <button
                  type="button"
                  onClick={() => onOpenTranslator({ tab: 't2s' })}
                  className="btn btn-primary btn-lg"
                >
                  Open Translator <ArrowRight size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenTranslator({ tab: 's2t' })}
                  className="lp-hero-ghost btn-lg"
                >
                  <Camera size={16} aria-hidden="true" /> Camera Sign-to-Text
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDictionary('All')}
                  className="lp-hero-link"
                >
                  Browse Dictionary
                </button>
              </div>
            </div>

            {/* Right Visual Stage: Ambient WebGL 3D Globe + Sample Card + 3D Human Explorer */}
            <div className="lp-hero-visual">
              <div className="lp-hero-globe-wrap">
                <CobeGlobe />
              </div>

              <div className="lp-hero-stage-row">
                <motion.div
                  className="lp-hero-frame"
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.48, ease: REVEAL_EASE }}
              >
                <div className="lp-hero-frame__head">
                  <span className="badge badge-green">{currentSample.category}</span>

                  <div className="lp-mode-toggle" role="group" aria-label="Preview renderer">
                    {(
                      [
                        { id: 'video', label: 'Video' },
                        { id: 'skeleton', label: 'Pose' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={heroView === m.id}
                        onClick={() => {
                          setIsPaused(false);
                          setHeroView(m.id);
                        }}
                      >
                        {heroView === m.id && (
                          <motion.span
                            layoutId="hero-media-pill"
                            className="lp-mode-toggle__pill"
                            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                          />
                        )}
                        <span>{m.label}</span>
                      </button>
                    ))}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ minHeight: 28, padding: '0 7px' }}
                      onClick={togglePlay}
                      aria-label={isPaused ? 'Play preview' : 'Pause preview'}
                    >
                      {isPaused ? <Play size={13} /> : <Pause size={13} />}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      style={{ minHeight: 28, padding: '0 9px' }}
                      onClick={advanceSample}
                    >
                      <RefreshCw size={12} aria-hidden="true" /> Next
                    </button>
                  </div>
                </div>

                <div className="lp-hero-frame__media">
                  <video
                    src={`/videos/${encodeURIComponent(nextSample.word)}.mp4`}
                    preload="metadata"
                    muted
                    playsInline
                    aria-hidden="true"
                    style={{ display: 'none' }}
                  />

                  {heroView === 'skeleton' ? (
                    <div className="lp-hero-frame__skel">
                      {heroSkelLoading ? (
                        <div className="lp-hero-frame__skel-state">
                          <RefreshCw size={22} className="bsg-spin" style={{ color: '#3fb950' }} />
                          <span>Loading 543-point pose sequence…</span>
                        </div>
                      ) : heroSkelError || heroSkelFrames.length === 0 ? (
                        <div className="lp-hero-frame__skel-state">
                          <Activity size={22} style={{ color: '#3fb950' }} />
                          <span>Pose sequence offline for “{currentSample.label || currentSample.word}”</span>
                        </div>
                      ) : (
                        <Suspense
                          fallback={
                            <div className="lp-hero-frame__skel-state">
                              <span>Preparing renderer…</span>
                            </div>
                          }
                        >
                          <SkeletonPlayer
                            key={`${currentSample.word}-${sampleIdx}`}
                            frames={heroSkelFrames}
                            isPlaying={!isPaused}
                            onEnded={advanceSample}
                          />
                        </Suspense>
                      )}
                      <span className="lp-hero-frame__tag mono">30 FPS · 543 keypoints</span>
                    </div>
                  ) : (
                    <AnimatePresence initial={false}>
                      <motion.div
                        key={currentSample.word}
                        initial={{ opacity: 0, scale: 1.02 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.99 }}
                        transition={{ duration: 0.35, ease: 'easeOut' }}
                        className="lp-hero-frame__layer"
                      >
                        {failedWords.has(currentSample.word) ? (
                          <div className="lp-hero-frame__skel-state" style={{ height: '100%', background: '#0b1812' }}>
                            <span className="badge badge-green">{currentSample.category}</span>
                            <div style={{ fontSize: 'var(--text-lg)', fontWeight: 600, color: '#f0f6fc' }}>
                              “{currentSample.label || currentSample.word}”
                            </div>
                            <p style={{ fontSize: 'var(--text-xs)', color: '#9bb8a8', maxWidth: 240 }}>
                              Video stream offline. Switch to Pose above or open the Translator.
                            </p>
                          </div>
                        ) : (
                          <>
                            <div
                              style={{
                                position: 'absolute',
                                inset: 0,
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center',
                                textAlign: 'center',
                                padding: 20,
                                gap: 8,
                                background: '#0d1914',
                                opacity: firstVideoLoaded ? 0 : 1,
                                transition: 'opacity 0.25s ease',
                                pointerEvents: 'none',
                                zIndex: 1,
                              }}
                              aria-hidden={firstVideoLoaded}
                            >
                              <span className="badge badge-green">{currentSample.category}</span>
                              <div style={{ fontSize: 'var(--text-lg)', fontWeight: 600, color: '#f0f6fc' }}>
                                “{currentSample.label || currentSample.word}”
                              </div>
                            </div>
                            <video
                              data-sample={currentSample.word}
                              ref={(el) => {
                                if (el) videoElsRef.current[currentSample.word] = el;
                              }}
                              src={`/videos/${encodeURIComponent(currentSample.word)}.mp4`}
                              autoPlay
                              muted
                              playsInline
                              preload="auto"
                              style={{
                                position: 'relative',
                                zIndex: 2,
                                opacity: firstVideoLoaded ? 1 : 0,
                                transition: 'opacity 0.22s ease',
                              }}
                              onLoadedData={(e) => {
                                const vid = e.currentTarget as HTMLVideoElement;
                                vid.playbackRate = 0.85;
                                videoElsRef.current[currentSample.word] = vid;
                                setFirstVideoLoaded(true);
                              }}
                              onError={() => markVideoFailed(currentSample.word)}
                              onEnded={advanceSample}
                            />
                          </>
                        )}
                      </motion.div>
                    </AnimatePresence>
                  )}
                </div>

                <div className="lp-hero-frame__foot">
                  <div>
                    <div className="lp-hero-frame__word">{currentSample.label || currentSample.word}</div>
                    <div className="lp-hero-frame__cat">{currentSample.note}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => onOpenDictionary(currentSample.category)}
                  >
                    Dictionary
                  </button>
                </div>
                </motion.div>
              </div>
            </div>
          </div>

          {/* Horizon Stats Bar anchored along the bottom sky edge */}
          <div className="bsg-container lp-hero-stats-wrap">
            <div className="lp-hero-stats">
              <div className="lp-hero-stat">
                <p className="lp-hero-stat__num">{totalCount.toLocaleString()}</p>
                <p className="lp-hero-stat__label">Indexed FSL dictionary entries</p>
              </div>
              <div className="lp-hero-stat">
                <p className="lp-hero-stat__num">{verifiedCount.toLocaleString()}</p>
                <p className="lp-hero-stat__label">Verified signs in registry</p>
              </div>
              <div className="lp-hero-stat">
                <p className="lp-hero-stat__num">
                  543<span> pts</span>
                </p>
                <p className="lp-hero-stat__label">MediaPipe pose, hand &amp; face landmarks</p>
              </div>
              <div className="lp-hero-stat">
                <p className="lp-hero-stat__num">
                  20<span> frames</span>
                </p>
                <p className="lp-hero-stat__label">Linear transition blending between signs</p>
              </div>
            </div>
          </div>

          {isDesktopHero && (
            <div className="lp-hero-man-slot">
              <Suspense fallback={null}>
                <Hero3DMan />
              </Suspense>
            </div>
          )}

          <svg
            className="lp-hero-curve"
            viewBox="0 0 1440 160"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d="M0 10 Q 720 210 1440 2 L1440 160 L0 160 Z" />
          </svg>
        </section>

        {/* ══ Continuous Smooth Category Marquee ══════════════════════════ */}
        <section className="lp-marquee-band" aria-label="Dictionary categories">
          <div className="lp-marquee">
            <div className="lp-marquee__track">
              {[...DICTIONARY_CATEGORIES, ...DICTIONARY_CATEGORIES].map((c, idx) => (
                <button
                  key={`${c.name}-${idx}`}
                  type="button"
                  tabIndex={idx >= DICTIONARY_CATEGORIES.length ? -1 : 0}
                  aria-hidden={idx >= DICTIONARY_CATEGORIES.length || undefined}
                  className="lp-marquee__item"
                  onClick={() => onOpenDictionary(c.name)}
                >
                  <span className="lp-marquee__name">{c.name}</span>
                  <span className="lp-marquee__cnt">{c.count}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* ══ Interactive Architecture Beams (Real Logo Hub + Workbench) ═════ */}
        <section id="how" className="lp-section" aria-label="How BISIG works">
          <div className="bsg-container">
            <motion.div
              className="lp-beam-banner"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={VIEWPORT_REVEAL}
              transition={{ duration: 0.48, ease: REVEAL_EASE }}
            >
              <div className="lp-beam-banner__copy">
                <h2>From phrase or gesture to clear communication</h2>
                <p className="lp-beam-banner__desc">
                  Watch the live data path reverse or route dynamically between Text-to-Sign synthesis and Camera Sign-to-Text recognition, then configure your own test below.
                </p>
                <div className="bsg-seg lp-seg-dark" role="group" aria-label="Select pipeline">
                  {(
                    [
                      { id: 't2s', label: 'Text-to-Sign' },
                      { id: 's2t', label: 'Sign-to-Text' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={pipelineTab === t.id}
                      onClick={() => setPipelineTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="lp-beam-banner__diagram">
                <AnimatedBeamFlow mode={pipelineTab} />
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={VIEWPORT_REVEAL}
              transition={{ duration: 0.45, ease: REVEAL_EASE }}
            >
              <AnimatePresence mode="wait">
              <motion.div
                key={pipelineTab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: REVEAL_EASE }}
              >
                {pipelineTab === 't2s' ? (
                  <div className="lp-flow">
                    <div className="lp-flow__bar">
                      <div className="lp-flow__shops" role="group" aria-label="Choose sample phrase">
                        {WORKBENCH_PHRASES.map((p, idx) => (
                          <button
                            key={p.phrase}
                            type="button"
                            aria-pressed={idx === phraseIdx}
                            className={`lp-flow__shop${idx === phraseIdx ? ' is-on' : ''}`}
                            onClick={() => setPhraseIdx(idx)}
                          >
                            “{p.phrase}”
                          </button>
                        ))}
                      </div>
                      <span className="lp-flow__hint">
                        {wbLang.toUpperCase()} · {wbMode === 'mixed' ? 'Mixed' : 'Pure'}
                      </span>
                    </div>

                    <div className="lp-flow__grid">
                      <article className="lp-flow__col">
                        <h3 className="lp-flow__title">Compose and target language</h3>
                        <p className="lp-flow__desc">
                          Type, speak with microphone input, or choose a dictionary phrase. Pick FSL or ASL and fallback priority.
                        </p>

                        <div className="lp-flow__card">
                          <dl className="lp-dna">
                            <div className="lp-dna__row">
                              <dt>Phrase</dt>
                              <dd>“{currentPhrase.phrase}”</dd>
                            </div>
                            <div className="lp-dna__row">
                              <dt>Language</dt>
                              <dd>
                                <div className="bsg-seg" style={{ marginTop: 4 }}>
                                  <button type="button" aria-pressed={wbLang === 'fsl'} onClick={() => setWbLang('fsl')}>
                                    FSL (Filipino)
                                  </button>
                                  <button type="button" aria-pressed={wbLang === 'asl'} onClick={() => setWbLang('asl')}>
                                    ASL (American)
                                  </button>
                                </div>
                              </dd>
                            </div>
                            <div className="lp-dna__row">
                              <dt>Lookup priority</dt>
                              <dd>
                                <div className="bsg-seg" style={{ marginTop: 4 }}>
                                  <button type="button" aria-pressed={wbMode === 'mixed'} onClick={() => setWbMode('mixed')}>
                                    Mixed fallback
                                  </button>
                                  <button type="button" aria-pressed={wbMode === 'pure'} onClick={() => setWbMode('pure')}>
                                    Pure only
                                  </button>
                                </div>
                              </dd>
                            </div>
                          </dl>
                        </div>
                      </article>

                      <article className="lp-flow__col">
                        <h3 className="lp-flow__title">Interpolate smooth transitions</h3>
                        <p className="lp-flow__desc">
                          Matches each word in your phrase and inserts transition frames between consecutive signs.
                        </p>

                        <div className="lp-flow__card">
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                            {currentPhrase.tokens.map((tok, idx) => (
                              <React.Fragment key={tok}>
                                <span className="badge badge-green">{tok}</span>
                                {idx < currentPhrase.tokens.length - 1 && (
                                  <span className="mono" style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                                    +20 frames →
                                  </span>
                                )}
                              </React.Fragment>
                            ))}
                          </div>
                          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)', lineHeight: 1.55 }}>
                            {currentPhrase.note}. Smooth coordinate blending keeps transitions natural between words.
                          </p>
                        </div>
                      </article>

                      <article className="lp-flow__col">
                        <h3 className="lp-flow__title">Render and review</h3>
                        <p className="lp-flow__desc">
                          Pick how to view the signed output, then open the live Translator with these exact options pre-loaded.
                        </p>

                        <div className="lp-flow__card">
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {(
                              [
                                { id: 'skeleton', label: 'Skeleton Data', sub: '30 FPS interactive landmark canvas' },
                                { id: 'avatar', label: '3D Avatar', sub: 'Interactive 3D suit model signing live' },
                                { id: 'video', label: 'Original Video', sub: 'Human sign video playlist' },
                                { id: 'full_skeleton_video', label: 'Combined Video', sub: 'Merged sequence video stream' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setWbFormat(opt.id)}
                                style={{
                                  textAlign: 'left',
                                  padding: '9px 11px',
                                  borderRadius: 8,
                                  border: `1px solid ${wbFormat === opt.id ? 'var(--green)' : 'var(--border)'}`,
                                  background: wbFormat === opt.id ? 'var(--green-soft)' : 'var(--card)',
                                  transition: 'background-color 0.15s ease, border-color 0.15s ease',
                                }}
                              >
                                <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--fg)' }}>{opt.label}</div>
                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)' }}>{opt.sub}</div>
                              </button>
                            ))}
                          </div>

                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ width: '100%', marginTop: 'auto' }}
                            onClick={() =>
                              onOpenTranslator({
                                text: currentPhrase.phrase,
                                lang: wbLang,
                                mode: wbMode,
                                format: wbFormat,
                                tab: 't2s',
                              })
                            }
                          >
                            Try “{currentPhrase.phrase}” in Translator <ArrowRight size={15} aria-hidden="true" />
                          </button>
                        </div>
                      </article>
                    </div>
                  </div>
                ) : (
                  <div className="lp-flow">
                    <div className="lp-flow__bar">
                      <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                        Sign-to-Text Vision Recognition
                      </span>
                      <span className="lp-flow__hint">543 landmarks · WebSocket</span>
                    </div>

                    <div className="lp-flow__grid">
                      <article className="lp-flow__col">
                        <h3 className="lp-flow__title">Extract coordinates in browser</h3>
                        <p className="lp-flow__desc">
                          Webcam frames are mirrored on a local HTML5 canvas while tracking pose, hands, and facial contours.
                        </p>
                        <div className="lp-flow__card">
                          <dl className="lp-dna">
                            <div className="lp-dna__row">
                              <dt>Pose &amp; Torso</dt>
                              <dd>33 upper-body &amp; shoulder landmarks</dd>
                            </div>
                            <div className="lp-dna__row">
                              <dt>Left &amp; Right Hands</dt>
                              <dd>21 keypoints per hand (42 total)</dd>
                            </div>
                            <div className="lp-dna__row">
                              <dt>Face Mesh</dt>
                              <dd>468 contour landmarks for non-manual cues</dd>
                            </div>
                          </dl>
                        </div>
                      </article>

                      <article className="lp-flow__col">
                        <h3 className="lp-flow__title">Detect intentional signing</h3>
                        <p className="lp-flow__desc">
                          Before invoking the recognition model, the pipeline checks wrist movement across recent frames to ignore resting posture.
                        </p>
                        <div className="lp-flow__card">
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)', lineHeight: 1.55 }}>
                            Wrist movement spread (&gt; 4% screen width) triggers subsampled frame buffering while idle pauses stay completely local.
                          </div>
                        </div>
                      </article>

                      <article className="lp-flow__col">
                        <h3 className="lp-flow__title">Live transcript log</h3>
                        <p className="lp-flow__desc">
                          Recognized signs appear immediately in the transcript feed with timestamp and confidence, and save to signed-in history.
                        </p>
                        <div className="lp-flow__card">
                          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)', lineHeight: 1.5 }}>
                            Supports filtering across FSL, ASL, or combined dictionaries, with an optional custom model tunnel URL.
                          </p>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ width: '100%', marginTop: 'auto' }}
                            onClick={() => onOpenTranslator({ tab: 's2t' })}
                          >
                            Launch Camera Translator <ArrowRight size={15} aria-hidden="true" />
                          </button>
                        </div>
                      </article>
                    </div>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
            </motion.div>
          </div>
        </section>

        {/* ══ Interactive 4-Step Guide & Core Modules ═════════════════════ */}
        <section id="walkthrough" className="lp-section lp-section--alt" aria-label="Step-by-step guide and modules">
          <div className="bsg-container" style={{ display: 'grid', gap: 48 }}>
            <div>
              <div className="lp-sec-title">
                <div>
                  <h2>Get started in four steps</h2>
                  <p>A quick walkthrough of everything you can do inside BISIG.</p>
                </div>
              </div>

              <motion.div
                className="card"
                style={{ padding: 24 }}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={VIEWPORT_REVEAL}
                transition={{ duration: 0.45, ease: REVEAL_EASE }}
              >
                <Stepper
                  index={walkStep}
                  onStepChange={setWalkStep}
                  onComplete={() => onOpenTranslator({ tab: 't2s' })}
                  finishLabel="Open Translator"
                >
                  <Step label="Choose direction">
                    <div style={{ display: 'grid', gap: 10 }}>
                      <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>
                        Switch between Text-to-Sign and Sign-to-Text
                      </h3>
                      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', maxWidth: '64ch' }}>
                        Use Text-to-Sign when typing or speaking to a deaf conversation partner, or switch to Sign-to-Text to translate camera gestures back into text.
                      </p>
                    </div>
                  </Step>
                  <Step label="Configure language">
                    <div style={{ display: 'grid', gap: 10 }}>
                      <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>
                        Select FSL or ASL and output format
                      </h3>
                      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', maxWidth: '64ch' }}>
                        Pick Filipino Sign Language (FSL) or American Sign Language (ASL), choose Mixed fallback or Pure lookup, and select Skeleton Data, Original Video, or Combined Video.
                      </p>
                    </div>
                  </Step>
                  <Step label="Translate or capture">
                    <div style={{ display: 'grid', gap: 10 }}>
                      <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>
                        Run instant translation or live WebSocket streaming
                      </h3>
                      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', maxWidth: '64ch' }}>
                        Type spaces to stream signs as you write, press Tab to accept dictionary matches, or click Translate to assemble a full interpolated sequence.
                      </p>
                    </div>
                  </Step>
                  <Step label="Verify signs">
                    <div style={{ display: 'grid', gap: 10 }}>
                      <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>
                        Browse the 9,814-sign dictionary and contribute feedback
                      </h3>
                      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', maxWidth: '64ch' }}>
                        Filter signs by category, bookmark favorites locally, and sign in to submit verification reviews that help keep the FSL corpus accurate.
                      </p>
                    </div>
                  </Step>
                </Stepper>
              </motion.div>
            </div>

            <div id="features">
              <div className="lp-sec-title">
                <div>
                  <h2>Core modules</h2>
                  <p>Everything needed for bidirectional translation, dictionary exploration, and community sign review.</p>
                </div>
              </div>

              <motion.div
                className="grid-3"
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={VIEWPORT_REVEAL}
                transition={{ duration: 0.45, ease: REVEAL_EASE }}
              >
                <TiltCard style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <span className="lp-mod-icon">
                    <Video size={18} aria-hidden="true" />
                  </span>
                  <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--fg)' }}>
                    Text &amp; Voice to Sign
                  </h3>
                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', lineHeight: 1.55, flex: 1 }}>
                    Translate typed phrases or microphone speech into 30 FPS MediaPipe skeleton poses, original sign clips, or combined videos with smooth 20-frame transition blending.
                  </p>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => onOpenTranslator({ tab: 't2s' })}
                  >
                    Open Text-to-Sign <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </TiltCard>

                <TiltCard style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <span className="lp-mod-icon">
                    <Camera size={18} aria-hidden="true" />
                  </span>
                  <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--fg)' }}>
                    Camera Sign-to-Text
                  </h3>
                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', lineHeight: 1.55, flex: 1 }}>
                    Extracts 543 body, hand, and facial landmarks directly in your browser using MediaPipe Holistic and decodes active signs into a live transcript feed.
                  </p>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => onOpenTranslator({ tab: 's2t' })}
                  >
                    Open Camera Mode <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </TiltCard>

                <TiltCard style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <span className="lp-mod-icon">
                    <BookOpen size={18} aria-hidden="true" />
                  </span>
                  <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--fg)' }}>
                    9,814-Sign FSL Dictionary
                  </h3>
                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', lineHeight: 1.55, flex: 1 }}>
                    Search across 11 sign categories, preview human sign recordings, save favorites locally, and submit verification feedback for community review.
                  </p>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => onOpenDictionary('All')}
                  >
                    Explore Dictionary <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </TiltCard>
              </motion.div>
            </div>
          </div>
        </section>

        {/* ══ Two-Way Story over Full-Bleed Three.js 3D Wave Background ═════ */}
        <section id="why" ref={threeSlotRef} className="lp-why-band" aria-label="Two-way translation">
          <div className="lp-why-bg-3d" aria-hidden="true">
            {showThree && (
              <Suspense fallback={null}>
                <ThreeWireframeTerrain />
              </Suspense>
            )}
          </div>

          <div className="bsg-container lp-why-grid">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={VIEWPORT_REVEAL}
              transition={{ duration: 0.45, ease: REVEAL_EASE }}
            >
              <h2 className="lp-why__heading">Why two-way translation matters</h2>
              <p className="lp-why__lede">
                Connecting the hearing community and the estimated 1.53 million Filipinos with hearing disabilities (PSA 2023) through a unified, two-way translation interface.
              </p>

              <div className="lp-why__cols">
                <article className="lp-why-col">
                  <h3>Expression</h3>
                  <p className="lp-why-col__sub">Text &amp; Voice → Sign Language</p>
                  <ul className="lp-why-col__list">
                    <li>Translates typed phrases or spoken microphone input into FSL or ASL sign sequences.</li>
                    <li>Applies 20-frame linear blending so transitions between signs stay clear and readable.</li>
                    <li>Includes an optional human reference video overlay alongside the skeleton canvas.</li>
                  </ul>
                </article>

                <article className="lp-why-col">
                  <h3>Recognition</h3>
                  <p className="lp-why-col__sub">Sign Language → Spoken / Written Text</p>
                  <ul className="lp-why-col__list">
                    <li>Extracts 543 MediaPipe Holistic landmarks on-device without specialized hardware.</li>
                    <li>Uses wrist movement spread checks to separate active signing from idle pauses.</li>
                    <li>Streams active sequences over WebSockets to Vision-Language decoding models.</li>
                  </ul>
                </article>
              </div>
            </motion.div>
          </div>
        </section>

        {/* ══ FAQ Accordion ════════════════════════════════════════════════ */}
        <section id="faq" className="lp-section" aria-label="Frequently asked questions">
          <motion.div
            className="bsg-container lp-faq-grid"
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={VIEWPORT_REVEAL}
            transition={{ duration: 0.45, ease: REVEAL_EASE }}
          >
            <div>
              <h2 className="lp-faq-grid__title">Questions people ask</h2>
              <p style={{ marginTop: 8, fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', maxWidth: '34ch' }}>
                Everything about how BISIG translates, handles camera data, and supports FSL research.
              </p>
            </div>

            <div className="lp-faq">
              {FAQS.map((f) => {
                const isOpen = openFaqs.has(f.q);
                return (
                  <div key={f.q} className={`lp-faq__item${isOpen ? ' is-open' : ''}`}>
                    <button
                      type="button"
                      className="lp-faq__q"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setOpenFaqs((prev) => {
                          const next = new Set(prev);
                          next.has(f.q) ? next.delete(f.q) : next.add(f.q);
                          return next;
                        })
                      }
                    >
                      {f.q}
                    </button>
                    <div className="lp-faq__a-wrap">
                      <p className="lp-faq__a">{f.a}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </section>

        {/* ══ Final CTA with Real BISIG Logo Mark ═══════════════════════════ */}
        <section className="lp-cta" aria-label="Start translating">
          <div className="bsg-container">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={VIEWPORT_REVEAL}
              transition={{ duration: 0.45, ease: REVEAL_EASE }}
            >
              <div className="lp-cta__mark">
                <img src="/logo.png" alt="BISIG logo" />
              </div>
              <h2>
                Start bridging <em>FSL &amp; spoken language</em>
              </h2>
              <p>
                Try live bidirectional translation, explore the dictionary, or read our thesis work.
              </p>
              <div className="lp-cta__actions">
                <button
                  type="button"
                  onClick={() => onOpenTranslator({ tab: 't2s' })}
                  className="btn btn-primary btn-lg"
                >
                  Launch Translator <ArrowRight size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('about')}
                  className="btn btn-outline btn-lg"
                >
                  <FileText size={16} aria-hidden="true" /> Read Research
                </button>
              </div>
              <p className="lp-cta__fine">Free, open source, no login required.</p>
            </motion.div>
          </div>
        </section>
      </div>
    </MotionConfig>
  );
};

export default LandingPage;
