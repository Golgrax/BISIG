import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera as CameraIcon,
  Copy,
  HelpCircle,
  Layers,
  RefreshCw,
  StopCircle,
  Trash2,
  X,
} from "lucide-react";
import { useToast } from "./Toast";

const loadScript = (src: string): Promise<void> => {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.crossOrigin = "anonymous";
    script.onload = () => resolve();
    script.onerror = () => reject();
    document.head.appendChild(script);
  });
};

interface SignToTextProps {
  userId: number | null;
  onNewHistoryEntry?: () => void;
  renderTabSwitcher?: () => React.ReactNode;
  onStepChange?: (step: number) => void;
}

export default function SignToText({
  userId,
  onNewHistoryEntry,
  renderTabSwitcher,
  onStepChange,
}: SignToTextProps) {
  const toast = useToast();

  const [status, setStatus] = useState<"idle" | "loading_libs" | "loading_models" | "active" | "error">("idle");
  const [lang, setLang] = useState<"asl" | "fsl" | "all">("fsl");
  const [strictness, setStrictness] = useState<number>(60);
  const threshold = 0.60 - strictness / 200;
  const [wsStatus, setWsStatus] = useState<"disconnected" | "connecting" | "connected">("disconnected");
  const [isInIframe, setIsInIframe] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [transcripts, setTranscripts] = useState<
    { word: string; time: string; confidence: number; method?: string }[]
  >([]);
  const [handsVisible, setHandsVisible] = useState<boolean>(true);
  const [colabUrl, setColabUrl] = useState<string>(() => {
    try {
      return localStorage.getItem("bisig_colab_url") || "";
    } catch {
      return "";
    }
  });
  const [appliedColabUrl, setAppliedColabUrl] = useState<string>(() => {
    try {
      return localStorage.getItem("bisig_colab_url") || "";
    } catch {
      return "";
    }
  });
  const [visionConfigured, setVisionConfigured] = useState<boolean>(false);
  const [useLlm, setUseLlm] = useState<boolean>(false);
  const [liveTrace, setLiveTrace] = useState<{ candidate: string | null; distance: number; threshold: number } | null>(
    null,
  );
  const [showTips, setShowTips] = useState<boolean>(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const holisticRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const lastResultsRef = useRef<any>(null);
  const isProcessingRef = useRef<boolean>(false);
  const wsRef = useRef<WebSocket | null>(null);
  const handsVisibleRef = useRef<boolean>(true);
  const lastHandSeenRef = useRef<number>(Date.now());
  const useLlmRef = useRef<boolean>(false);

  useEffect(() => {
    useLlmRef.current = useLlm;
  }, [useLlm]);

  useEffect(() => {
    setIsInIframe(window.self !== window.top);
  }, []);

  useEffect(() => {
    if (!onStepChange) return;
    if (status !== "active") onStepChange(0);
    else if (transcripts.length === 0) onStepChange(1);
    else onStepChange(2);
  }, [status, transcripts.length, onStepChange]);

  const captureFrame = () => {
    if (!canvasRef.current) return null;
    const offscreen = document.createElement("canvas");
    offscreen.width = 320;
    offscreen.height = 240;
    const octx = offscreen.getContext("2d");
    if (!octx) return null;
    if (videoRef.current) {
      octx.save();
      octx.translate(offscreen.width, 0);
      octx.scale(-1, 1);
      octx.drawImage(videoRef.current, 0, 0, offscreen.width, offscreen.height);
      octx.restore();
    }
    return offscreen.toDataURL("image/jpeg", 0.5);
  };

  const initializeMediaPipe = async () => {
    stopTracking();

    try {
      setStatus("loading_libs");

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        stream.getTracks().forEach((track) => track.stop());
      } catch (err: any) {
        console.error("Initial camera check failed:", err);
        setStatus("error");
        setErrorMessage(
          "Camera permission denied or camera device not found. Please grant camera access in your browser.",
        );
        return;
      }

      await loadScript("https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils/drawing_utils.js");
      await loadScript("https://cdn.jsdelivr.net/npm/@mediapipe/holistic/holistic.js");

      setStatus("loading_models");
      await setupTracker();
    } catch (err) {
      console.error("Failed to load MediaPipe libs from CDN:", err);
      setStatus("error");
      setErrorMessage("Could not load tracking libraries. Check your internet connection.");
    }
  };

  const setupTracker = async () => {
    const win = window as any;
    if (!win.Holistic) {
      setStatus("error");
      setErrorMessage("MediaPipe Holistic is not available in this browser session.");
      return;
    }

    try {
      const holistic = new win.Holistic({
        locateFile: (file: string) => `https://cdn.jsdelivr.net/npm/@mediapipe/holistic/${file}`,
      });

      holistic.setOptions({
        modelComplexity: 0,
        smoothLandmarks: true,
        enableSegmentation: false,
        refineFaceLandmarks: false,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });

      holistic.onResults((results: any) => {
        lastResultsRef.current = results;
        isProcessingRef.current = false;

        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          const frameData: any = {
            pose: results.poseLandmarks || null,
            left_hand: results.leftHandLandmarks || null,
            right_hand: results.rightHandLandmarks || null,
            face: results.faceLandmarks || null,
          };

          if (useLlmRef.current) {
            frameData.image = captureFrame();
          }

          wsRef.current.send(
            JSON.stringify({
              type: "frame",
              frame: frameData,
            }),
          );
        }
      });
      holisticRef.current = holistic;

      if (videoRef.current) {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            facingMode: "user",
          },
          audio: false,
        });
        streamRef.current = stream;
        videoRef.current.srcObject = stream;

        await new Promise<void>((resolve, reject) => {
          if (!videoRef.current) return reject(new Error("Video element not found"));
          videoRef.current.onloadedmetadata = () => {
            videoRef.current?.play().then(() => resolve()).catch((err) => reject(err));
          };
          if (videoRef.current.readyState >= 2) {
            videoRef.current.play().then(() => resolve()).catch((err) => reject(err));
          }
        });

        setStatus("active");
        connectWebSocket();
        lastHandSeenRef.current = Date.now();
        handsVisibleRef.current = true;
        setHandsVisible(true);

        startRenderLoop();
      }
    } catch (err: any) {
      console.error("Holistic setup error:", err);
      setStatus("error");
      setErrorMessage(
        err.message ||
          "Failed to initialize skeleton tracking models or access camera. Ensure your camera is not in use.",
      );
    }
  };

  const startRenderLoop = () => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }

    const run = async () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (!streamRef.current || !video || !canvas) {
        animationFrameRef.current = null;
        return;
      }

      if (video.readyState >= 2) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.save();
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.translate(canvas.width, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          ctx.restore();

          if (lastResultsRef.current) {
            drawSkeleton(ctx, lastResultsRef.current);
          }
        }

        const now = Date.now();
        const hasLh = !!(
          lastResultsRef.current?.leftHandLandmarks && lastResultsRef.current.leftHandLandmarks.length > 0
        );
        const hasRh = !!(
          lastResultsRef.current?.rightHandLandmarks && lastResultsRef.current.rightHandLandmarks.length > 0
        );

        if (hasLh || hasRh) {
          lastHandSeenRef.current = now;
        }

        const isVisible = now - lastHandSeenRef.current < 1500;
        if (isVisible !== handsVisibleRef.current) {
          handsVisibleRef.current = isVisible;
          setHandsVisible(isVisible);
        }

        if (holisticRef.current && !isProcessingRef.current) {
          isProcessingRef.current = true;
          try {
            holisticRef.current.send({ image: video });
          } catch (e) {
            console.error("MediaPipe frame send error:", e);
            isProcessingRef.current = false;
          }
        }
      }

      animationFrameRef.current = requestAnimationFrame(run);
    };

    animationFrameRef.current = requestAnimationFrame(run);
  };

  const drawSkeleton = (ctx: CanvasRenderingContext2D, results: any) => {
    const win = window as any;
    const drawConnectors = win.drawConnectors;
    const drawLandmarks = win.drawLandmarks;
    const POSE_CONNECTIONS = win.POSE_CONNECTIONS;
    const HAND_CONNECTIONS = win.HAND_CONNECTIONS;
    const FACEMESH_CONTOURS = win.FACEMESH_CONTOURS;

    ctx.save();

    const mirrorLandmarks = (lms: any[]) => {
      if (!lms) return null;
      return lms.map((lm) => ({ ...lm, x: 1.0 - lm.x }));
    };

    const pose = mirrorLandmarks(results.poseLandmarks);
    const leftHand = mirrorLandmarks(results.leftHandLandmarks);
    const rightHand = mirrorLandmarks(results.rightHandLandmarks);
    const face = mirrorLandmarks(results.faceLandmarks);

    if (pose && drawConnectors) {
      drawConnectors(ctx, pose, POSE_CONNECTIONS, { color: "#5fd39a", lineWidth: 3 });
      drawLandmarks(ctx, pose, { color: "#7bbf98", lineWidth: 1, radius: 4 });
    }

    if (leftHand && drawConnectors) {
      drawConnectors(ctx, leftHand, HAND_CONNECTIONS, { color: "#FF00FF", lineWidth: 2 });
      drawLandmarks(ctx, leftHand, { color: "#FFFFFF", lineWidth: 1, radius: 2 });
    }

    if (rightHand && drawConnectors) {
      drawConnectors(ctx, rightHand, HAND_CONNECTIONS, { color: "#00FFFF", lineWidth: 2 });
      drawLandmarks(ctx, rightHand, { color: "#FFFFFF", lineWidth: 1, radius: 2 });
    }

    if (face && drawConnectors && FACEMESH_CONTOURS) {
      drawConnectors(ctx, face, FACEMESH_CONTOURS, { color: "rgba(226, 232, 240, 0.35)", lineWidth: 1 });
    }

    ctx.restore();
  };

  const connectWebSocket = () => {
    setWsStatus("connecting");
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const wsUrl = `${protocol}://${window.location.host}/ws-match`;

    try {
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        setWsStatus("connected");
        ws.send(JSON.stringify({ type: "config", lang, threshold, colabUrl: appliedColabUrl, useLlm }));
      };

      ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === "config_ack") {
          if (data.use_llm !== undefined) {
            setUseLlm(data.use_llm);
          }
          if (data.vision_configured !== undefined) {
            setVisionConfigured(Boolean(data.vision_configured));
          }
          if (typeof data.colab_url === "string" && data.colab_url && !appliedColabUrl) {
            setColabUrl((prev) => prev || data.colab_url);
            setAppliedColabUrl((prev) => prev || data.colab_url);
          }
        } else if (data.type === "trace") {
          setLiveTrace({
            candidate: data.candidate,
            distance: data.distance,
            threshold: data.threshold,
          });
        } else if (data.type === "match") {
          const newWord = data.word;
          const confidence = data.confidence;
          const method = data.method;
          const time = new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          });

          setTranscripts((prev) => [{ word: newWord, time, confidence, method }, ...prev]);

          if (userId) {
            fetch("/api/history", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ userId, mode: "s2t", text: newWord }),
            })
              .then(() => onNewHistoryEntry?.())
              .catch((e) => console.error("Error saving search history:", e));
          }
        }
      };

      ws.onclose = () => {
        setWsStatus("disconnected");
      };

      ws.onerror = (err) => {
        console.error("WebSocket matching error:", err);
        setWsStatus("disconnected");
      };

      wsRef.current = ws;
    } catch (err) {
      console.error("WebSocket connection failure:", err);
      setWsStatus("disconnected");
    }
  };

  useEffect(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "config", lang, threshold, colabUrl: appliedColabUrl, useLlm }));
    }
  }, [lang, threshold, appliedColabUrl, useLlm]);

  const applyColabUrl = () => {
    const clean = colabUrl.trim().replace(/\/+$/, "");
    if (!clean) {
      setAppliedColabUrl("");
      try {
        localStorage.removeItem("bisig_colab_url");
      } catch {}
      return;
    }
    if (!/^https?:\/\/.+/.test(clean)) {
      toast.error("Enter a valid https:// or http:// tunnel URL from Colab.");
      return;
    }
    setColabUrl(clean);
    setAppliedColabUrl(clean);
    try {
      localStorage.setItem("bisig_colab_url", clean);
    } catch {}
    toast.success("Vision endpoint URL updated.");
  };

  const stopTracking = () => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    lastResultsRef.current = null;
    isProcessingRef.current = false;
    setHandsVisible(true);
    handsVisibleRef.current = true;
    setLiveTrace(null);
    setStatus("idle");
    setWsStatus("disconnected");
  };

  const resetBuffer = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "reset" }));
    }
    setLiveTrace(null);
    toast.info("Sequence buffer cleared.");
  };

  useEffect(() => {
    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  const copyTranscript = () => {
    if (transcripts.length === 0) return;
    const text = [...transcripts]
      .reverse()
      .map((t) => t.word)
      .join(" ");
    navigator.clipboard.writeText(text);
    toast.success("Transcript copied to clipboard.");
  };

  return (
    <>
      <div className="tr-grid">
        {/* LEFT COLUMN: Controls & Transcript */}
        <div className="tr-col-input">
          <div className="card tr-panel">
            {renderTabSwitcher && <div style={{ marginBottom: 16 }}>{renderTabSwitcher()}</div>}

            {status === "idle" && (
              <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 16, padding: "12px 0" }}>
                {isInIframe && (
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      border: "1px solid color-mix(in srgb, var(--amber) 35%, transparent)",
                      background: "var(--amber-soft)",
                      color: "var(--amber)",
                      fontSize: "var(--text-xs)",
                      lineHeight: 1.5,
                    }}
                  >
                    <strong style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                      <AlertTriangle size={14} /> Embedded preview detected
                    </strong>
                    Camera access may be blocked inside editor previews. Open this page in an external browser tab if permission fails.
                  </div>
                )}

                <div>
                  <span className="eyebrow">Sign-to-Text setup</span>
                  <h2 style={{ fontSize: "var(--text-xl)", fontWeight: 600, marginTop: 4 }}>
                    Translate signs from your camera
                  </h2>
                  <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)", marginTop: 6 }}>
                    MediaPipe Holistic extracts 543 body, hand, and face coordinates locally before matching signs over WebSocket.
                  </p>
                </div>

                <div
                  style={{
                    display: "grid",
                    gap: 8,
                    padding: 12,
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    background: "var(--bg)",
                    fontSize: "var(--text-xs)",
                    color: "var(--fg-muted)",
                  }}
                >
                  <div>
                    <strong style={{ color: "var(--fg)" }}>1. Allow camera</strong> — browser prompts for webcam permission.
                  </div>
                  <div>
                    <strong style={{ color: "var(--fg)" }}>2. Frame upper body</strong> — keep head to waist and both hands visible.
                  </div>
                  <div>
                    <strong style={{ color: "var(--fg)" }}>3. Sign clearly</strong> — return hands to a resting pose between signs.
                  </div>
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={initializeMediaPipe}>
                    <CameraIcon size={16} aria-hidden="true" /> Enable camera
                  </button>
                  <button type="button" className="btn btn-outline" onClick={() => setShowTips(true)}>
                    <HelpCircle size={15} aria-hidden="true" /> Posing tips
                  </button>
                </div>
              </div>
            )}

            {(status === "loading_libs" || status === "loading_models") && (
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  textAlign: "center",
                  gap: 12,
                  padding: "32px 12px",
                }}
              >
                <RefreshCw size={32} className="bsg-spin" style={{ color: "var(--green-ink)" }} />
                <h3 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>
                  {status === "loading_libs" ? "Loading tracking utilities…" : "Initializing MediaPipe Holistic…"}
                </h3>
                <p style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)", maxWidth: 280 }}>
                  Downloading landmark estimation modules from CDN. This takes a few seconds on first run.
                </p>
              </div>
            )}

            {status === "error" && (
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  textAlign: "center",
                  gap: 12,
                  padding: "32px 12px",
                }}
              >
                <span className="badge badge-red">Camera error</span>
                <h3 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>Unable to start tracking</h3>
                <p style={{ fontSize: "var(--text-xs)", color: "var(--danger)", maxWidth: 320, lineHeight: 1.5 }}>
                  {errorMessage}
                </p>
                <button type="button" className="btn btn-outline" onClick={() => setStatus("idle")}>
                  Try again
                </button>
              </div>
            )}

            {status === "active" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14, flex: 1 }}>
                {/* Vision Endpoint */}
                <div className="tr-switch-row">
                  <div>
                    <div style={{ fontSize: "var(--text-sm)", fontWeight: 500 }}>LLM Vision mode</div>
                    <div className="bsg-hint">Include compressed video frames for Qwen2-VL</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={useLlm}
                    aria-label="Toggle LLM Vision mode"
                    className="bsg-switch"
                    onClick={() => setUseLlm(!useLlm)}
                  />
                </div>

                {useLlm && (
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                      <label className="bsg-label" htmlFor="colab-url-input" style={{ marginBottom: 0 }}>
                        Colab Vision Server URL
                      </label>
                      {visionConfigured && (
                        <span className="mono" style={{ fontSize: 10, color: "var(--green-ink)" }}>
                          Endpoint active
                        </span>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        id="colab-url-input"
                        type="url"
                        className="input"
                        placeholder="https://xxxx.trycloudflare.com"
                        value={colabUrl}
                        onChange={(e) => setColabUrl(e.target.value)}
                        onBlur={() => {
                          const clean = colabUrl.trim().replace(/\/+$/, "");
                          if (clean && /^https?:\/\/.+/.test(clean) && clean !== appliedColabUrl) {
                            applyColabUrl();
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            applyColabUrl();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={applyColabUrl}
                        style={{ flexShrink: 0 }}
                      >
                        Apply
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <span className="bsg-label">Target dictionary</span>
                  <div className="bsg-seg" style={{ width: "100%" }}>
                    <button type="button" style={{ flex: 1 }} aria-pressed={lang === "fsl"} onClick={() => setLang("fsl")}>
                      FSL
                    </button>
                    <button type="button" style={{ flex: 1 }} aria-pressed={lang === "asl"} onClick={() => setLang("asl")}>
                      ASL
                    </button>
                    <button type="button" style={{ flex: 1 }} aria-pressed={lang === "all"} onClick={() => setLang("all")}>
                      All
                    </button>
                  </div>
                </div>

                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <label htmlFor="strictness-slider" className="bsg-label" style={{ marginBottom: 0 }}>
                        Match threshold
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowTips(true)}
                        className="btn btn-ghost btn-sm"
                        style={{ minHeight: 24, padding: "0 4px" }}
                        title="Posing tips"
                        aria-label="Posing tips"
                      >
                        <HelpCircle size={14} />
                      </button>
                    </div>
                    <span className="mono num" style={{ fontSize: "var(--text-xs)", color: "var(--green-ink)", fontWeight: 600 }}>
                      {strictness}%
                    </span>
                  </div>
                  <input
                    id="strictness-slider"
                    type="range"
                    min="10"
                    max="95"
                    step="5"
                    value={strictness}
                    onChange={(e) => setStrictness(parseInt(e.target.value, 10))}
                    style={{ width: "100%", accentColor: "var(--green)", cursor: "pointer" }}
                  />
                </div>

                <div
                  style={{
                    borderTop: "1px solid var(--border)",
                    paddingTop: 12,
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    minHeight: 0,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                    <span className="eyebrow">Transcript</span>
                    {transcripts.length > 0 && (
                      <div style={{ display: "flex", gap: 4 }}>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={copyTranscript} style={{ minHeight: 26, padding: "0 8px" }}>
                          <Copy size={12} /> Copy
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTranscripts([])} style={{ minHeight: 26, padding: "0 8px" }}>
                          <Trash2 size={12} /> Clear
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="s2t-transcript-list">
                    {transcripts.length === 0 ? (
                      <div style={{ margin: "auto", textAlign: "center", color: "var(--fg-muted)", fontSize: "var(--text-xs)", padding: "24px 8px" }}>
                        <Layers size={24} style={{ opacity: 0.35, margin: "0 auto 8px", display: "block" }} />
                        Sign in front of your camera to see recognized words appear here.
                      </div>
                    ) : (
                      transcripts.map((t, idx) => (
                        <div key={`${t.word}-${t.time}-${idx}`} className={`s2t-transcript-item${idx === 0 ? " is-latest" : ""}`}>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: "var(--text-sm)", color: idx === 0 ? "var(--green-ink)" : "var(--fg)" }}>
                              {t.word}
                            </div>
                            <div className="mono" style={{ fontSize: 11, color: "var(--fg-muted)" }}>
                              {Math.round(t.confidence * 100)}% confidence{t.method ? ` · ${t.method}` : ""}
                            </div>
                          </div>
                          <span className="mono num" style={{ fontSize: 11, color: "var(--fg-muted)" }}>
                            {t.time}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Camera Feed Viewport */}
        <div className="tr-col-output">
          <div className="card tr-panel" data-tour="output-viewport">
            <div className="tr-viewport-head">
              <div className="tr-viewport-meta">
                <span style={{ fontWeight: 600, color: "var(--fg)" }}>Camera feed &amp; pose overlay</span>
                <span className={`badge ${status === "active" ? "badge-green" : "badge-sage"}`}>
                  {status === "active" ? "Camera on" : "Camera off"}
                </span>
                {status === "active" && (
                  <span
                    className={`badge ${
                      wsStatus === "connected"
                        ? "badge-green"
                        : wsStatus === "connecting"
                          ? "badge-amber"
                          : "badge-red"
                    }`}
                  >
                    {wsStatus === "connected"
                      ? "Vision connected"
                      : wsStatus === "connecting"
                        ? "Connecting…"
                        : "Vision disconnected"}
                  </span>
                )}
              </div>

              {status === "active" && liveTrace?.candidate && (
                <span className="mono" style={{ fontSize: 11, color: "var(--fg-muted)" }}>
                  {liveTrace.candidate}
                </span>
              )}
            </div>

            <div className="tr-viewport">
              {/* Always mounted so videoRef and canvasRef stay bound */}
              <video
                ref={videoRef}
                style={{ position: "absolute", left: "-9999px", top: "-9999px", width: 640, height: 480 }}
                playsInline
                muted
              />

              <canvas
                ref={canvasRef}
                width={640}
                height={480}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  display: status === "active" ? "block" : "none",
                }}
              />

              {!handsVisible && status === "active" && (
                <div
                  style={{
                    position: "absolute",
                    top: 14,
                    left: "50%",
                    transform: "translateX(-50%)",
                    background: "var(--danger)",
                    color: "#fff",
                    padding: "6px 14px",
                    borderRadius: 999,
                    fontSize: "var(--text-xs)",
                    fontWeight: 600,
                    zIndex: 20,
                    pointerEvents: "none",
                    whiteSpace: "nowrap",
                  }}
                >
                  Keep both hands inside the frame
                </div>
              )}

              {transcripts.length > 0 && status === "active" && (
                <div
                  style={{
                    position: "absolute",
                    bottom: 16,
                    left: "50%",
                    transform: "translateX(-50%)",
                    background: "rgba(18, 19, 17, 0.88)",
                    border: "1px solid rgba(123, 191, 152, 0.45)",
                    borderRadius: 10,
                    padding: "8px 18px",
                    color: "#ecebe5",
                    fontSize: "1.15rem",
                    fontWeight: 600,
                    zIndex: 10,
                    pointerEvents: "none",
                  }}
                >
                  {transcripts[0].word}
                </div>
              )}

              {status !== "active" && (
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    textAlign: "center",
                    padding: 24,
                    background: "#121311",
                    color: "#ecebe5",
                  }}
                >
                  {status.startsWith("loading") ? (
                    <>
                      <RefreshCw size={32} className="bsg-spin" style={{ color: "#7bbf98", marginBottom: 12 }} />
                      <p style={{ fontSize: "var(--text-sm)", fontWeight: 600 }}>
                        {status === "loading_libs" ? "Loading tracking utilities…" : "Preparing Holistic models…"}
                      </p>
                      <p style={{ fontSize: "var(--text-xs)", color: "#a9a69d", marginTop: 4 }}>
                        Please keep this tab open while trackers initialize.
                      </p>
                    </>
                  ) : status === "error" ? (
                    <>
                      <CameraIcon size={40} style={{ color: "#f08b7f", marginBottom: 12 }} />
                      <p style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "#f08b7f" }}>
                        Camera unavailable
                      </p>
                      <p style={{ fontSize: "var(--text-xs)", color: "#a9a69d", maxWidth: 300, marginTop: 4 }}>
                        {errorMessage || "Check browser camera permissions and try again."}
                      </p>
                    </>
                  ) : (
                    <>
                      <CameraIcon size={40} style={{ color: "#6e6b64", marginBottom: 12 }} />
                      <p style={{ fontSize: "var(--text-sm)", fontWeight: 500, color: "#ecebe5" }}>
                        Camera preview inactive
                      </p>
                      <p style={{ fontSize: "var(--text-xs)", color: "#a9a69d", maxWidth: 300, marginTop: 4 }}>
                        Click “Enable camera” on the left to start tracking landmarks locally.
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>

            {status === "active" && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 12 }}>
                <button type="button" className="btn btn-outline btn-sm" onClick={resetBuffer}>
                  <RefreshCw size={14} aria-hidden="true" /> Reset sequence
                </button>
                <button type="button" className="btn btn-danger btn-sm" onClick={stopTracking}>
                  <StopCircle size={14} aria-hidden="true" /> Stop camera
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Posing Tips Dialog */}
      {showTips && (
        <div className="bsg-overlay" onClick={() => setShowTips(false)}>
          <div
            className="bsg-sheet"
            style={{ width: "100%", maxWidth: 440, padding: 24 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="posing-tips-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <HelpCircle size={18} style={{ color: "var(--green-ink)" }} />
                <h3 id="posing-tips-title" style={{ fontSize: "var(--text-lg)", fontWeight: 600 }}>
                  Posing guidelines
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ width: 32, padding: 0 }}
                onClick={() => setShowTips(false)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)", marginBottom: 12 }}>
              Follow these steps for the clearest coordinate tracking:
            </p>
            <ul style={{ display: "grid", gap: 10, paddingLeft: 18, fontSize: "var(--text-sm)", color: "var(--fg-muted)", marginBottom: 18 }}>
              <li>
                <strong style={{ color: "var(--fg)" }}>Upper-body framing:</strong> Keep your head to waist visible inside the camera frame.
              </li>
              <li>
                <strong style={{ color: "var(--fg)" }}>Both hands visible:</strong> Avoid cropping wrists or fingers at the bottom edge.
              </li>
              <li>
                <strong style={{ color: "var(--fg)" }}>Moderate pacing:</strong> Perform movements clearly so MediaPipe tracks joints accurately.
              </li>
              <li>
                <strong style={{ color: "var(--fg)" }}>Neutral pause:</strong> Lower hands briefly between signs so sequences segment cleanly.
              </li>
            </ul>

            <button type="button" className="btn btn-primary" style={{ width: "100%" }} onClick={() => setShowTips(false)}>
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
