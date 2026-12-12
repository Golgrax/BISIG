import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Camera,
  CheckCircle2,
  FileText,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Video,
} from 'lucide-react';
import Stepper, { Step } from './Stepper';
import { TiltCard } from './TiltCard';
import type { PageId } from './Navbar';

const DICTIONARY_TOTAL = 9814;
const DEFAULT_VERIFIED_COUNT = 9737;
const DICTIONARY_CATEGORIES = [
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
  { name: 'General', count: 9006 },
];

export interface TranslatorPrefill {
  text?: string;
  lang?: 'fsl' | 'asl';
  mode?: 'mixed' | 'pure';
  format?: 'skeleton' | 'video' | 'full_skeleton_video';
  tab?: 't2s' | 's2t';
}

interface LandingPageProps {
  onOpenTranslator: (prefill?: TranslatorPrefill) => void;
  onOpenDictionary: (category?: string) => void;
  onNavigate: (page: PageId) => void;
}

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

const LandingPage: React.FC<LandingPageProps> = ({
  onOpenTranslator,
  onOpenDictionary,
  onNavigate,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);

  const [verifiedCount, setVerifiedCount] = useState<number>(DEFAULT_VERIFIED_COUNT);
  const [totalCount, setTotalCount] = useState<number>(DICTIONARY_TOTAL);

  useEffect(() => {
    let active = true;
    fetch('/api/verified-signs')
      .then((res) => res.json())
      .then((data) => {
        if (active && typeof data?.count === 'number') {
          setVerifiedCount(data.count);
        }
        if (active && typeof data?.total === 'number') {
          setTotalCount(data.total);
        }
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
  const [wbFormat, setWbFormat] = useState<'skeleton' | 'video' | 'full_skeleton_video'>('skeleton');

  const [walkStep, setWalkStep] = useState(0);
  const [openFaqs, setOpenFaqs] = useState<Set<string>>(() => new Set([FAQS[0].q]));

  const currentSample = SAMPLE_SIGNS[sampleIdx];
  const nextSample = SAMPLE_SIGNS[(sampleIdx + 1) % SAMPLE_SIGNS.length];
  const currentPhrase = WORKBENCH_PHRASES[phraseIdx];

  const selectSample = (idx: number) => {
    setIsPaused(false);
    setSampleIdx(idx % SAMPLE_SIGNS.length);
  };

  const advanceSample = () => {
    selectSample(sampleIdx + 1);
  };

  const markVideoFailed = (word: string) => {
    setFailedWords((prev) => {
      if (prev.has(word)) return prev;
      const next = new Set(prev);
      next.add(word);
      return next;
    });
  };

  const togglePlay = () => {
    const v = videoRef.current;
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
    <div className="bsg-home">
      {/* ══ Hero Workspace Preview ═════════════════════════════════════════ */}
      <section className="bsg-hero" aria-label="Introduction">
        <div className="bsg-container">
          <div className="bsg-hero__grid">
            <div className="bsg-hero__copy">
              <p className="eyebrow" style={{ color: 'var(--green-ink)' }}>
                Filipino Sign Language &amp; Speech
              </p>

              <h1 className="bsg-hero__title">
                Signs to Speech,{' '}
                <em className="bsg-hero__accent">Bridged.</em>
              </h1>

              <p className="bsg-hero__lede">
                A bidirectional sign language translator in your browser — convert typed or spoken phrases into 30 FPS pose sequences, or recognize webcam signs into live text.
              </p>

              {/* Synced interactive phrase selector */}
              <div className="bsg-try" role="region" aria-label="Quick sign preview">
                <div className="bsg-try__top">
                  <span className="eyebrow">Quick preview phrase</span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                    {currentSample.category} · FSL
                  </span>
                </div>

                <div className="bsg-try__chips">
                  {SAMPLE_SIGNS.map((item, idx) => {
                    const label = item.label || item.word;
                    const active = idx === sampleIdx;
                    return (
                      <button
                        key={item.word}
                        type="button"
                        aria-pressed={active}
                        className={`bsg-chip${active ? ' is-active' : ''}`}
                        onClick={() => selectSample(idx)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <div className="bsg-try__bottom">
                  <span style={{ fontSize: 'var(--text-sm)', fontWeight: 500, color: 'var(--fg)' }}>
                    Previewing “{currentSample.label || currentSample.word}”
                  </span>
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
                    Translate phrase <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="bsg-hero__actions">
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
                  className="btn btn-outline btn-lg"
                >
                  <Camera size={16} aria-hidden="true" /> Camera Sign-to-Text
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDictionary('All')}
                  className="btn btn-ghost btn-lg"
                >
                  Browse Dictionary
                </button>
              </div>
            </div>

            {/* Right: Studio Sign Clip Inspector */}
            <div className="bsg-studio">
              <div className="bsg-studio__head">
                <span className="badge badge-sage">{currentSample.category}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ minHeight: 28, padding: '0 8px' }}
                    onClick={togglePlay}
                    aria-label={isPaused ? 'Play preview' : 'Pause preview'}
                  >
                    {isPaused ? <Play size={13} /> : <Pause size={13} />}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ minHeight: 28, padding: '0 10px' }}
                    onClick={advanceSample}
                  >
                    <RefreshCw size={12} aria-hidden="true" /> Next
                  </button>
                </div>
              </div>

              <div className="bsg-studio__media">
                {/* Metadata-only preloader for next sign so playback stays smooth without high VRAM */}
                <video
                  src={`/videos/${encodeURIComponent(nextSample.word)}.mp4`}
                  preload="metadata"
                  muted
                  playsInline
                  aria-hidden="true"
                  style={{ display: 'none' }}
                />

                <AnimatePresence initial={false}>
                  <motion.div
                    key={currentSample.word}
                    initial={{ opacity: 0, scale: 1.02 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.99 }}
                    transition={{ duration: 0.42, ease: 'easeOut' }}
                    className="bsg-studio__layer"
                  >
                    {failedWords.has(currentSample.word) ? (
                      <div
                        style={{
                          width: '100%',
                          height: '100%',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          textAlign: 'center',
                          padding: 20,
                          gap: 8,
                          background: 'var(--bg-alt)',
                        }}
                      >
                        <span className="badge badge-sage">{currentSample.category}</span>
                        <div style={{ fontSize: 'var(--text-xl)', fontWeight: 600, color: 'var(--fg)' }}>
                          “{currentSample.label || currentSample.word}”
                        </div>
                        <p style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)', maxWidth: 260 }}>
                          Video preview offline. Open Skeleton mode in the Translator to render this sign directly.
                        </p>
                      </div>
                    ) : (
                      <>
                        {!firstVideoLoaded && (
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
                              background: 'var(--bg-alt)',
                              zIndex: 1,
                            }}
                          >
                            <span className="badge badge-sage">{currentSample.category}</span>
                            <div style={{ fontSize: 'var(--text-xl)', fontWeight: 600, color: 'var(--fg)' }}>
                              “{currentSample.label || currentSample.word}”
                            </div>
                          </div>
                        )}
                        <video
                          ref={videoRef}
                          src={`/videos/${encodeURIComponent(currentSample.word)}.mp4`}
                          autoPlay
                          muted
                          playsInline
                          preload="auto"
                          style={{ opacity: firstVideoLoaded ? 1 : 0, transition: 'opacity 0.42s ease' }}
                          onLoadedData={(e) => {
                            (e.currentTarget as HTMLVideoElement).playbackRate = 0.85;
                            setFirstVideoLoaded(true);
                          }}
                          onError={() => markVideoFailed(currentSample.word)}
                          onEnded={advanceSample}
                        />
                      </>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>

              <div className="bsg-studio__foot">
                <div>
                  <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--fg)' }}>
                    {currentSample.label || currentSample.word}
                  </div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)' }}>
                    {currentSample.note}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => onOpenDictionary(currentSample.category)}
                >
                  Open in Dictionary
                </button>
              </div>
            </div>
          </div>

          {/* Clickable Category Filter Index */}
          <div className="bsg-cats" aria-label="Dictionary categories">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <span className="eyebrow">Explore dictionary categories</span>
              <button
                type="button"
                style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--green-ink)' }}
                onClick={() => onOpenDictionary('All')}
              >
                View all {totalCount.toLocaleString()} signs →
              </button>
            </div>
            <div className="bsg-cats__row">
              {DICTIONARY_CATEGORIES.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  className="bsg-cat-pill"
                  onClick={() => onOpenDictionary(c.name)}
                >
                  {c.name}
                  <span>{c.count.toLocaleString()}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ══ Dataset & Pipeline Specs (TiltCard Metrics) ════════════════════ */}
      <section className="bsg-section bsg-section--alt" aria-label="BISIG dataset and pipeline specifications">
        <div className="bsg-container">
          <div className="bsg-stats">
            <TiltCard className="bsg-stat">
              <div className="bsg-stat__h">
                <span>Indexed FSL signs</span>
                <BookOpen aria-hidden="true" />
              </div>
              <b>{totalCount.toLocaleString()}</b>
              <small>Searchable across 11 topical categories</small>
            </TiltCard>

            <TiltCard className="bsg-stat">
              <div className="bsg-stat__h">
                <span>Verified in registry</span>
                <CheckCircle2 aria-hidden="true" />
              </div>
              <b>{verifiedCount.toLocaleString()}</b>
              <small>Reviewed and moderated community terms</small>
            </TiltCard>

            <TiltCard className="bsg-stat">
              <div className="bsg-stat__h">
                <span>Holistic landmarks</span>
                <Layers aria-hidden="true" />
              </div>
              <b>543 pts</b>
              <small>Body, both hands, and face keypoints on-device</small>
            </TiltCard>

            <TiltCard className="bsg-stat">
              <div className="bsg-stat__h">
                <span>Pose interpolation</span>
                <Activity aria-hidden="true" />
              </div>
              <b>20 frames</b>
              <small>Linear coordinate blending between signs</small>
            </TiltCard>
          </div>
        </div>
      </section>

      {/* ══ Interactive Pipeline Playground ════════════════════════════════ */}
      <section id="how" className="bsg-section" aria-label="How BISIG works">
        <div className="bsg-container">
          <div className="bsg-sec-head">
            <div>
              <h2>From phrase or gesture to clear communication</h2>
              <p>
                Configure either translation direction below and launch the Translator pre-loaded with your chosen options.
              </p>
            </div>
            <div className="bsg-seg" role="group" aria-label="Select pipeline">
              <button
                type="button"
                aria-pressed={pipelineTab === 't2s'}
                onClick={() => setPipelineTab('t2s')}
              >
                Text-to-Sign
              </button>
              <button
                type="button"
                aria-pressed={pipelineTab === 's2t'}
                onClick={() => setPipelineTab('s2t')}
              >
                Sign-to-Text
              </button>
            </div>
          </div>

          <div className="bsg-wb">
            {pipelineTab === 't2s' ? (
              <>
                <div className="bsg-wb__bar">
                  <span className="eyebrow">Sample phrases</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Choose sample phrase">
                    {WORKBENCH_PHRASES.map((p, idx) => (
                      <button
                        key={p.phrase}
                        type="button"
                        aria-pressed={idx === phraseIdx}
                        className={`bsg-chip${idx === phraseIdx ? ' is-active' : ''}`}
                        onClick={() => setPhraseIdx(idx)}
                      >
                        “{p.phrase}”
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bsg-wb__split">
                  <div className="bsg-wb__pane">
                    <div>
                      <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>1. Configure lookup &amp; blending</h3>
                      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', marginTop: 4 }}>
                        Pick FSL or ASL priority and inspect how tokens connect with smooth coordinate transitions.
                      </p>
                    </div>

                    <div className="bsg-wb__meta-grid">
                      <div>
                        <span className="eyebrow" style={{ display: 'block', marginBottom: 6 }}>Language</span>
                        <div className="bsg-seg" style={{ width: '100%' }}>
                          <button type="button" style={{ flex: 1 }} aria-pressed={wbLang === 'fsl'} onClick={() => setWbLang('fsl')}>
                            FSL
                          </button>
                          <button type="button" style={{ flex: 1 }} aria-pressed={wbLang === 'asl'} onClick={() => setWbLang('asl')}>
                            ASL
                          </button>
                        </div>
                      </div>

                      <div>
                        <span className="eyebrow" style={{ display: 'block', marginBottom: 6 }}>Lookup mode</span>
                        <div className="bsg-seg" style={{ width: '100%' }}>
                          <button type="button" style={{ flex: 1 }} aria-pressed={wbMode === 'mixed'} onClick={() => setWbMode('mixed')}>
                            Mixed
                          </button>
                          <button type="button" style={{ flex: 1 }} aria-pressed={wbMode === 'pure'} onClick={() => setWbMode('pure')}>
                            Pure
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="bsg-wb__tokens">
                      <span className="eyebrow">Interpolated token sequence</span>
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
                      <p style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)', lineHeight: 1.5 }}>
                        {currentPhrase.note}. Smooth coordinate blending keeps transitions natural between consecutive words.
                      </p>
                    </div>
                  </div>

                  <div className="bsg-wb__pane">
                    <div>
                      <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>2. Select output format</h3>
                      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', marginTop: 4 }}>
                        Render as a 30 FPS canvas skeleton, reference MP4 clips, or merged video.
                      </p>
                    </div>

                    <div style={{ display: 'grid', gap: 8 }}>
                      {(
                        [
                          { id: 'skeleton', label: 'Skeleton Data', sub: '30 FPS interactive landmark canvas + optional PiP clip' },
                          { id: 'video', label: 'Original Video', sub: 'Sequential human sign video playlist' },
                          { id: 'full_skeleton_video', label: 'Combined Video', sub: 'Merged server-rendered sequence stream' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setWbFormat(opt.id)}
                          style={{
                            textAlign: 'left',
                            padding: '10px 12px',
                            borderRadius: 8,
                            border: `1px solid ${wbFormat === opt.id ? 'var(--green)' : 'var(--border)'}`,
                            background: wbFormat === opt.id ? 'var(--green-soft)' : 'var(--bg-alt)',
                            transition: 'background-color 0.15s ease, border-color 0.15s ease',
                          }}
                        >
                          <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--fg)' }}>{opt.label}</div>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)', marginTop: 2 }}>{opt.sub}</div>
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
                </div>
              </>
            ) : (
              <>
                <div className="bsg-wb__bar">
                  <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                    Sign-to-Text Vision Pipeline
                  </span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                    On-device extraction · WebSocket decoding
                  </span>
                </div>

                <div className="bsg-wb__split">
                  <div className="bsg-wb__pane">
                    <div>
                      <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>Local MediaPipe Holistic tracking</h3>
                      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', marginTop: 4 }}>
                        Your browser extracts coordinates directly on a mirrored canvas without uploading continuous raw video.
                      </p>
                    </div>

                    <div className="bsg-wb__tokens">
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-sm)' }}>
                        <span style={{ color: 'var(--fg-muted)' }}>Pose &amp; Torso</span>
                        <strong className="mono">33 upper-body landmarks</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-sm)' }}>
                        <span style={{ color: 'var(--fg-muted)' }}>Left &amp; Right Hands</span>
                        <strong className="mono">42 keypoints (21 per hand)</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-sm)' }}>
                        <span style={{ color: 'var(--fg-muted)' }}>Face Contour Mesh</span>
                        <strong className="mono">468 facial landmarks</strong>
                      </div>
                    </div>
                  </div>

                  <div className="bsg-wb__pane">
                    <div>
                      <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>Activity gating &amp; live transcript</h3>
                      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', marginTop: 4 }}>
                        Wrist movement spread filtering separates active signing from idle pauses before sending 12 subsampled frames for matching across FSL, ASL, or both.
                      </p>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: '100%', marginTop: 'auto' }}
                      onClick={() => onOpenTranslator({ tab: 's2t' })}
                    >
                      Launch Camera Translator <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* ══ Two-Way Capabilities Bento Grid (Light & Dark Native) ═══════════ */}
      <section id="features" className="bsg-section bsg-section--alt" aria-label="Core modules and two-way translation">
        <div className="bsg-container">
          <div className="bsg-sec-head">
            <div>
              <h2>Designed for two-way communication</h2>
              <p>
                Connecting hearing speakers and the estimated 1.53 million Filipinos with hearing disabilities (PSA 2023) inside one accessible web workspace.
              </p>
            </div>
          </div>

          <div className="bsg-bento">
            <TiltCard className="bsg-bento__card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 8,
                    background: 'var(--green-soft)',
                    color: 'var(--green-ink)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Video size={18} aria-hidden="true" />
                </span>
                <div>
                  <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--fg)' }}>
                    Expression · Text &amp; Voice → Sign
                  </h3>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)' }}>
                    Text composer, microphone input &amp; live WebSocket streaming
                  </span>
                </div>
              </div>

              <ul className="bsg-bento__list" style={{ flex: 1 }}>
                <li>Translates typed phrases or spoken input into 30 FPS FSL or ASL sequences.</li>
                <li>Applies smooth linear transition blending so movement between words stays readable.</li>
                <li>Pairs the skeleton canvas with an optional synchronized human reference overlay.</li>
              </ul>

              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => onOpenTranslator({ tab: 't2s' })}
              >
                Open Text-to-Sign <ArrowRight size={14} aria-hidden="true" />
              </button>
            </TiltCard>

            <TiltCard className="bsg-bento__card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 8,
                    background: 'var(--green-soft)',
                    color: 'var(--green-ink)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Camera size={18} aria-hidden="true" />
                </span>
                <div>
                  <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--fg)' }}>
                    Recognition · Camera Sign → Text
                  </h3>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)' }}>
                    Browser pose extraction &amp; confidence-scored transcripts
                  </span>
                </div>
              </div>

              <ul className="bsg-bento__list" style={{ flex: 1 }}>
                <li>Extracts 543 MediaPipe Holistic landmarks on-device without specialized hardware.</li>
                <li>Uses wrist movement spread checks to separate active signing from idle resting pauses.</li>
                <li>Streams active sequences over WebSockets to Vision-Language decoding models.</li>
              </ul>

              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => onOpenTranslator({ tab: 's2t' })}
              >
                Open Camera Mode <ArrowRight size={14} aria-hidden="true" />
              </button>
            </TiltCard>

            <TiltCard className="bsg-bento__card bsg-bento__wide">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, maxWidth: 680 }}>
                  <span
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 8,
                      background: 'var(--green-soft)',
                      color: 'var(--green-ink)',
                      display: 'grid',
                      placeItems: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <BookOpen size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--fg)' }}>
                      Corpus &amp; Verification · {totalCount.toLocaleString()}-Sign FSL Dictionary
                    </h3>
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', lineHeight: 1.55, marginTop: 4 }}>
                      Search across 11 topical categories, preview human sign recordings on demand, save local bookmarks, share direct video or post links, and submit community verification feedback for moderation review.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onOpenDictionary('All')}
                >
                  Explore Dictionary <ArrowRight size={14} aria-hidden="true" />
                </button>
              </div>
            </TiltCard>
          </div>
        </div>
      </section>

      {/* ══ Interactive 4-Step Guide ═══════════════════════════════════════ */}
      <section id="walkthrough" className="bsg-section" aria-label="Step-by-step guide">
        <div className="bsg-container">
          <div className="bsg-sec-head">
            <div>
              <h2>Get started in four steps</h2>
              <p>A quick walkthrough of what you can do inside BISIG.</p>
            </div>
          </div>

          <div className="card" style={{ padding: 24 }}>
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
                    Filter signs by category, bookmark favorites locally, and verify your email account to submit verification reviews that keep the FSL corpus accurate.
                  </p>
                </div>
              </Step>
            </Stepper>
          </div>
        </div>
      </section>

      {/* ══ FAQ Accordion ══════════════════════════════════════════════════ */}
      <section id="faq" className="bsg-section bsg-section--alt" aria-label="Frequently asked questions">
        <div className="bsg-container">
          <div className="bsg-sec-head">
            <div>
              <h2>Questions people ask</h2>
              <p>How BISIG translates, processes webcam coordinates privately, and moderates sign entries.</p>
            </div>
          </div>

          <div className="bsg-faq-list">
            {FAQS.map((f) => {
              const isOpen = openFaqs.has(f.q);
              return (
                <div key={f.q} className={`bsg-faq__item${isOpen ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="bsg-faq__q"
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
                  <div className="bsg-faq__a-wrap">
                    <p className="bsg-faq__a">{f.a}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ══ Contained Final Call to Action ═════════════════════════════════ */}
      <section className="bsg-section" aria-label="Start translating">
        <div className="bsg-container">
          <div className="bsg-cta-box">
            <h2>
              Start bridging <em>FSL &amp; spoken language</em>
            </h2>
            <p>
              Try live bidirectional translation, explore the dictionary, or read our thesis manuscript.
            </p>
            <div className="bsg-cta-box__actions">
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
            <p style={{ marginTop: 14, fontSize: 'var(--text-xs)', color: 'var(--fg-muted)' }}>
              Free, open source, no login required.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};

export default LandingPage;
