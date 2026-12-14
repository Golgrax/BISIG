import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Compass, Mic, Play, Radio, Sliders, StopCircle, X } from "lucide-react";
import dictionaryData from "../data/fsl_dictionary.json";
import SkeletonPlayer from "./SkeletonPlayer";
import SignToText from "./SignToText";
import SpotlightTour from "./SpotlightTour";
import { useToast } from "./Toast";
import type { TranslatorPrefill } from "./LandingPage";

const AvatarPosePlayer = lazy(() => import("./artwork/AvatarPosePlayer"));

const VM_API = "/vm-api";
const LOCAL_API = "/api";

interface ReferenceItem {
  word: string;
  primaryUrl: string;
  fallbackUrl: string;
  startFrame: number;
  endFrame: number;
}

/**
 * Resolves language-accurate primary and fallback media URLs from a backend result item.
 * Keeps ASL (`/videos/asl/...`) and FSL (`/videos/fsl/...`) distinct instead of routing everything to FSL `/videos`.
 */
function resolveResultMedia(item: any): { primaryUrl: string; fallbackUrl: string } {
  const rawUrl = typeof item === "string" ? item : item?.url || item?.local_url || "";
  const rawRemote = typeof item === "object" ? item?.remote_url || "" : "";

  let primaryUrl = "";
  let fallbackUrl = "";

  if (rawUrl) {
    if (rawUrl.startsWith("data:")) {
      return { primaryUrl: rawUrl, fallbackUrl: "" };
    }
    try {
      const urlObj = new URL(rawUrl, window.location.origin);
      const path = `${urlObj.pathname}${urlObj.search}`;
      if (path.startsWith("/videos/") || path.startsWith("/skeleton_videos/")) {
        primaryUrl = `${VM_API}${path}`;
      } else {
        primaryUrl = rawUrl;
      }
      if (rawRemote.startsWith("https://")) {
        fallbackUrl = rawRemote;
      } else if (urlObj.pathname.includes("/videos/fsl/")) {
        const fname = urlObj.pathname.split("/").pop();
        if (fname) fallbackUrl = `/videos/${fname}`;
      } else if (rawRemote.includes("161.118.197.176")) {
        const fname = new URL(rawRemote).pathname.split("/").pop();
        if (fname) fallbackUrl = `/videos/${fname}`;
      }
    } catch {
      primaryUrl = rawUrl;
    }
  } else if (rawRemote) {
    primaryUrl = rawRemote.includes("161.118.197.176")
      ? `/videos/${rawRemote.split("/").pop()}`
      : rawRemote;
  }

  return { primaryUrl, fallbackUrl };
}

const isValidHand = (hand: any): hand is any[] => {
  if (!Array.isArray(hand) || hand.length < 21) return false;
  const wrist = hand[0];
  const mid = hand[9];
  if (!wrist || !mid) return false;
  if (Math.hypot(mid.x - wrist.x, mid.y - wrist.y, (mid.z || 0) - (wrist.z || 0)) <= 0.012) return false;
  const thumb = hand[4];
  const pinky = hand[20];
  return (
    Boolean(thumb && pinky) &&
    (Math.abs(thumb.x - pinky.x) > 0.002 ||
      Math.abs(thumb.y - pinky.y) > 0.002 ||
      Math.abs((thumb.z || 0) - (pinky.z || 0)) > 0.002)
  );
};

const anchorHandToWrist = (hand: any, wrist: any) => {
  if (!isValidHand(hand) || !wrist) return null;
  const dx = wrist.x - hand[0].x;
  const dy = wrist.y - hand[0].y;
  const dz = (wrist.z || 0) - (hand[0].z || 0);
  return hand.map((pt: any) => ({
    x: pt.x + dx,
    y: pt.y + dy,
    z: (pt.z || 0) + dz,
  }));
};

const interpolateFrames = (frameA: any, frameB: any, count = 15) => {
  const interpolated: any[] = [];
  const LEFT_WRIST = 15;
  const RIGHT_WRIST = 16;
  for (let i = 1; i <= count; i++) {
    const alpha = i / (count + 1);
    const newFrame: any = { pose: null, left_hand: null, right_hand: null, face: null };
    ["pose", "left_hand", "right_hand", "face"].forEach((key) => {
      let lmsA = frameA[key];
      let lmsB = frameB[key];
      if (key === "left_hand" || key === "right_hand") {
        const wristIdx = key === "left_hand" ? LEFT_WRIST : RIGHT_WRIST;
        const validA = isValidHand(lmsA) ? lmsA : null;
        const validB = isValidHand(lmsB) ? lmsB : null;
        if (!validA && validB && frameA.pose?.[wristIdx]) {
          lmsA = anchorHandToWrist(validB, frameA.pose[wristIdx]);
          lmsB = validB;
        } else if (!validB && validA && frameB.pose?.[wristIdx]) {
          lmsA = validA;
          lmsB = anchorHandToWrist(validA, frameB.pose[wristIdx]);
        } else {
          lmsA = validA;
          lmsB = validB;
        }
      }
      if (lmsA && lmsB && lmsA.length === lmsB.length) {
        newFrame[key] = lmsA.map((la: any, idx: number) => {
          const lb = lmsB[idx];
          const res: any = {
            x: la.x * (1 - alpha) + lb.x * alpha,
            y: la.y * (1 - alpha) + lb.y * alpha,
            z: (la.z || 0) * (1 - alpha) + (lb.z || 0) * alpha,
          };
          if (la.visibility !== undefined) {
            res.visibility = la.visibility * (1 - alpha) + lb.visibility * alpha;
          }
          return res;
        });
      } else if (lmsA) newFrame[key] = lmsA;
      else if (lmsB) newFrame[key] = lmsB;
    });
    interpolated.push(newFrame);
  }
  return interpolated;
};

interface TranslatorPageProps {
  addToHistory: (entry: { mode: "t2s" | "s2t"; text: string; time?: string }) => void;
  user: any;
  fetchHistory: (userId: string) => void;
  prefill?: TranslatorPrefill | null;
  onConsumedPrefill?: () => void;
  onOpenStudio?: (word: string, lang: "fsl" | "asl") => void;
}

const TranslatorPage: React.FC<TranslatorPageProps> = ({
  addToHistory,
  user,
  fetchHistory,
  prefill,
  onConsumedPrefill,
  onOpenStudio,
}) => {
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<"t2s" | "s2t">("t2s");
  const [inputText, setInputText] = useState("");
  const [tokens, setTokens] = useState<{ text: string; isPill: boolean }[]>([]);
  const [isTranslating, setIsTranslating] = useState(false);
  const [status, setStatus] = useState("Ready");
  const [format, setFormat] = useState<"skeleton" | "avatar" | "video" | "full_skeleton_video">("skeleton");
  const [lang, setLang] = useState<"fsl" | "asl">("fsl");
  const [mode, setMode] = useState<"mixed" | "pure">("mixed");
  const [frames, setFrames] = useState<any[]>([]);
  const [videoPlaylist, setVideoPlaylist] = useState<any[]>([]);
  const [currentVideoIndex, setCurrentVideoIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [skeletonFinished, setSkeletonFinished] = useState(false);
  const [refPlaylist, setRefPlaylist] = useState<ReferenceItem[]>([]);
  const [refIndex, setRefIndex] = useState(0);
  const [refUseFallback, setRefUseFallback] = useState(false);
  const [showReference, setShowReference] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [suggestions, setSuggestions] = useState<{ word: string; isExact: boolean; isEdited?: boolean }[]>([]);
  const [publishedSigns, setPublishedSigns] = useState<{ word: string; lang: string; edited?: boolean; custom?: boolean }[]>([]);
  const [s2tStep, setS2tStep] = useState(0);
  const [tourOpen, setTourOpen] = useState(false);

  const API_BASE = VM_API;
  const wsRef = useRef<WebSocket | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const recognitionRef = useRef<any>(null);
  const sentWordsCountRef = useRef<number>(0);
  const prevListeningRef = useRef(false);
  const refAdvanceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (refAdvanceTimerRef.current) window.clearTimeout(refAdvanceTimerRef.current);
    };
  }, []);

  // Consume prefill coming from LandingPage or DictionaryPage
  useEffect(() => {
    if (!prefill) return;
    if (prefill.tab) setActiveTab(prefill.tab);
    if (prefill.lang) setLang(prefill.lang);
    if (prefill.mode) setMode(prefill.mode);
    if (prefill.format) setFormat(prefill.format);
    if (prefill.text) {
      setTokens([]);
      setInputText(prefill.text);
    }
    onConsumedPrefill?.();
  }, [prefill, onConsumedPrefill]);

  useEffect(() => {
    let active = true;
    fetch(`${LOCAL_API}/studio/published-signs`)
      .then((res) => res.json())
      .then((data) => {
        if (active && Array.isArray(data?.signs)) {
          setPublishedSigns(data.signs);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const searchableWords = useMemo(() => {
    const editedKeys = new Set<string>();
    const customExtras: { word: string; isEdited: boolean }[] = [];
    const seen = new Set<string>();
    for (const item of dictionaryData as any[]) {
      seen.add(String(item.word || "").toLowerCase());
    }
    for (const sign of publishedSigns) {
      const clean = String(sign?.word || "").trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      editedKeys.add(lower);
      if (!seen.has(lower)) {
        seen.add(lower);
        customExtras.push({ word: clean, isEdited: true });
      }
    }
    const base = (dictionaryData as any[]).map((item) => ({
      word: item.word as string,
      isEdited: editedKeys.has(String(item.word || "").toLowerCase()),
    }));
    return [...customExtras, ...base];
  }, [publishedSigns]);

  // Dynamic Word Suggester (Levenshtein + prefix matching + live edited/custom Studio signs)
  useEffect(() => {
    const fullInput = inputText.toLowerCase().trim();
    if (!fullInput) {
      setSuggestions([]);
      return;
    }

    const words = fullInput.split(/\s+/);
    const lastTypedWord = words[words.length - 1];

    if (lastTypedWord.length < 1) {
      setSuggestions([]);
      return;
    }

    const getDistance = (s1: string, s2: string) => {
      const track = Array(s2.length + 1)
        .fill(null)
        .map(() => Array(s1.length + 1).fill(null));
      for (let i = 0; i <= s1.length; i += 1) track[0][i] = i;
      for (let j = 0; j <= s2.length; j += 1) track[j][0] = j;
      for (let j = 1; j <= s2.length; j += 1) {
        for (let i = 1; i <= s1.length; i += 1) {
          const indicator = s1[i - 1] === s2[j - 1] ? 0 : 1;
          track[j][i] = Math.min(
            track[j][i - 1] + 1,
            track[j - 1][i] + 1,
            track[j - 1][i - 1] + indicator,
          );
        }
      }
      return track[s2.length][s1.length];
    };

    const scoredMatches = searchableWords
      .map((item) => {
        const word = item.word.toLowerCase();
        const cleanWord = word.replace(/\s*\(variant\s+[a-z]\)\s*/g, "").trim();
        let score = 100;
        let isPhraseMatch = false;

        if (cleanWord === fullInput || word === fullInput) {
          score = 0;
          isPhraseMatch = true;
        } else if (word.startsWith(fullInput)) {
          score = 2;
          isPhraseMatch = true;
        } else if (fullInput.length >= 2 && word.includes(fullInput)) {
          score = 8;
          isPhraseMatch = true;
        } else if (word === lastTypedWord || cleanWord === lastTypedWord) {
          score = 5;
        } else if (word.startsWith(lastTypedWord)) {
          score = 10;
        } else if (word.includes(lastTypedWord)) {
          score = 15;
        } else {
          const dist = getDistance(lastTypedWord, word);
          if (dist <= 2) score = 25 + dist;
        }

        const baseLength = isPhraseMatch ? fullInput.length : lastTypedWord.length;
        score += (word.length - baseLength) * 0.2;
        if (word.includes("(") && !item.isEdited) score += 1;
        if (item.isEdited) score -= 2;

        return { word: item.word, score, isExact: score < 5, isEdited: item.isEdited };
      })
      .filter((item) => item.score < 40)
      .sort((a, b) => a.score - b.score)
      .slice(0, 6);

    setSuggestions(scoredMatches);
  }, [inputText, searchableWords]);

  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onstart = () => {
        setIsListening(true);
        setStatus("Listening…");
      };

      recognition.onresult = (event: any) => {
        const transcript = Array.from(event.results)
          .map((result: any) => result[0])
          .map((result) => result.transcript)
          .join("");

        setInputText(transcript);

        const latestResult = event.results[event.results.length - 1];
        if (latestResult.isFinal && wsRef.current?.readyState === WebSocket.OPEN) {
          const words = transcript.trim().split(/\s+/);
          if (words.length > 0) {
            sendToWS(words[words.length - 1]);
          }
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognition.onerror = (e: any) => {
        console.error("Speech Recognition error:", e);
        if (e.error === "not-allowed") {
          setStatus("Microphone permission denied");
        } else {
          setStatus(`Microphone error: ${e.error}`);
        }
        setIsListening(false);
      };

      recognitionRef.current = recognition;
    }
  }, []);

  useEffect(() => {
    if (recognitionRef.current) {
      recognitionRef.current.lang = lang === "fsl" ? "fil-PH" : "en-US";
    }
  }, [lang]);

  const toggleListening = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setStatus("Speech input not supported in this browser");
      toast.error("Speech recognition is not supported in this browser. Try Chrome, Edge, or Safari.");
      return;
    }

    if (!recognitionRef.current) {
      setStatus("Speech input initializing…");
      return;
    }

    if (isListening) {
      recognitionRef.current.stop();
    } else {
      try {
        recognitionRef.current.start();
      } catch (err: any) {
        setStatus(`Error starting microphone: ${err.message}`);
      }
    }
  };

  const sendToWS = (word: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ word, lang, mode }));
      setStatus(`Streaming: ${word}`);
    }
  };

  const stopAll = () => {
    if (refAdvanceTimerRef.current) {
      window.clearTimeout(refAdvanceTimerRef.current);
      refAdvanceTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setIsPlaying(false);
    setSkeletonFinished(false);
    setFrames([]);
    setVideoPlaylist([]);
    setRefPlaylist([]);
    setRefIndex(0);
    setRefUseFallback(false);
    if (refAdvanceTimerRef.current) {
      window.clearTimeout(refAdvanceTimerRef.current);
      refAdvanceTimerRef.current = null;
    }
    setTokens([]);
    setInputText("");
    sentWordsCountRef.current = 0;
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.removeAttribute("src");
      videoRef.current.load();
    }
    setStatus("Stopped");
  };

  const startRealtime = async () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      const word = inputText.trim();
      if (word) {
        const words = word.split(/\s+/).filter((w) => w.length > 0);
        while (sentWordsCountRef.current < words.length) {
          sendToWS(words[sentWordsCountRef.current]);
          sentWordsCountRef.current++;
        }
      }
      return;
    }
    stopAll();
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/vm-api/ws/translate`;
    wsRef.current = new WebSocket(wsUrl);
    setStatus("Connecting stream…");
    wsRef.current.onopen = () => {
      setStatus("Streaming active — start typing");
      const word = inputText.trim();
      if (word) {
        const words = word.split(/\s+/).filter((w) => w.length > 0);
        while (sentWordsCountRef.current < words.length) {
          sendToWS(words[sentWordsCountRef.current]);
          sentWordsCountRef.current++;
        }
      }
    };
    wsRef.current.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.frames) {
        setFrames((prev) => [...prev, ...data.frames]);
        setIsPlaying(true);
      }
      if (data.word) setStatus(`Signing: ${data.word}`);
      else if (data.type === "idle") setStatus("Stream idle (neutral pose)");
    };
    wsRef.current.onclose = () => {
      setStatus("Stream closed");
      wsRef.current = null;
    };
    wsRef.current.onerror = (err) => {
      console.error("WebSocket Error:", err);
      setStatus("Connection error");
    };
  };

  const commitSuggestion = (word: string) => {
    const cleanInput = inputText.toLowerCase().trim();
    const targetLower = word.toLowerCase();
    const isFullPhraseReplacement =
      cleanInput.length > 0 && (targetLower.startsWith(cleanInput) || targetLower.includes(cleanInput));
    const parts = inputText.trim().split(/\s+/);
    const leadWords = isFullPhraseReplacement ? [] : parts.slice(0, -1);

    setTokens((prev) => {
      const newTokens = [...prev];
      leadWords.forEach((w) => {
        if (w) newTokens.push({ text: w, isPill: false });
      });
      newTokens.push({ text: word, isPill: true });
      return newTokens;
    });

    setInputText("");
    setSuggestions([]);
    addToHistory({ mode: "t2s", text: word });
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      sendToWS(word);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setInputText(val);

    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      if (!wsRef.current || wsRef.current.readyState === WebSocket.CONNECTING) return;
      startRealtime();
      return;
    }

    if (val.endsWith(" ")) {
      const newWord = val.trim();
      if (newWord) {
        setTokens((prev) => [...prev, { text: newWord, isPill: false }]);
        addToHistory({ mode: "t2s", text: newWord });
        sendToWS(newWord);
        setInputText("");
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Backspace" && inputText === "" && tokens.length > 0) {
      e.preventDefault();
      setTokens((prev) => prev.slice(0, -1));
      if (tokens.length === 1) stopAll();
    }

    if (e.key === "Tab" && suggestions.length > 0) {
      e.preventDefault();
      commitSuggestion(suggestions[0].word);
    }
  };

  const playCurrentVideoInPlaylist = (playlist: any[], index: number) => {
    if (!videoRef.current || index >= playlist.length) return;
    const videoData = playlist[index];
    const { primaryUrl, fallbackUrl } = resolveResultMedia(videoData);
    const activeSrc = videoData?.video_blob || primaryUrl || fallbackUrl;
    if (!activeSrc) return;

    videoRef.current.src = activeSrc;
    videoRef.current.play().catch(() => {
      if (fallbackUrl && fallbackUrl !== activeSrc && videoRef.current) {
        videoRef.current.src = fallbackUrl;
        videoRef.current.play().catch(() => {});
      }
    });

    const wordLabel = typeof videoData === "object" && videoData?.word ? videoData.word : `Sign ${index + 1}`;
    setRefPlaylist([
      {
        word: wordLabel,
        primaryUrl: activeSrc,
        fallbackUrl,
        startFrame: 0,
        endFrame: 0,
      },
    ]);
    setRefIndex(0);
    setRefUseFallback(false);
  };

  const translateText = async () => {
    const fullText = [...tokens.map((t) => t.text), inputText.trim()].join(" ").trim();
    if (!fullText) {
      toast.info("Enter a word or phrase first.");
      return;
    }

    setIsPlaying(false);
    setSkeletonFinished(false);
    setFrames([]);
    setVideoPlaylist([]);
    setRefPlaylist([]);
    setRefIndex(0);
    setRefUseFallback(false);
    if (refAdvanceTimerRef.current) {
      window.clearTimeout(refAdvanceTimerRef.current);
      refAdvanceTimerRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.removeAttribute("src");
      videoRef.current.load();
    }

    setIsTranslating(true);
    setStatus("Translating…");
    try {
      const apiFormat = format === "avatar" ? "skeleton" : format;
      const response = await fetch(
        `${API_BASE}/translate?text=${encodeURIComponent(fullText)}&lang=${lang}&mode=${mode}&format=${apiFormat}`,
      );
      const parsed = await response.json();
      if (parsed.error || parsed.detail) throw new Error(parsed.error || parsed.detail);

      if (parsed.video_blob) {
        setVideoPlaylist([parsed.video_blob]);
        setCurrentVideoIndex(0);
        setIsPlaying(true);
        playCurrentVideoInPlaylist([parsed.video_blob], 0);
        setStatus(`Playing: ${fullText}`);
        // Fetch per-word video references so Human Reference PIP works in combined-video mode too
        fetch(
          `${API_BASE}/translate?text=${encodeURIComponent(fullText)}&lang=${lang}&mode=${mode}&format=video`,
        )
          .then((r) => r.json())
          .then((meta) => {
            if (!Array.isArray(meta?.results)) return;
            const items: ReferenceItem[] = [];
            meta.results.forEach((res: any) => {
              const { primaryUrl, fallbackUrl } = resolveResultMedia(res);
              if (primaryUrl || fallbackUrl) {
                items.push({
                  word: res.word || "",
                  primaryUrl: primaryUrl || fallbackUrl,
                  fallbackUrl,
                  startFrame: 0,
                  endFrame: 0,
                });
              }
            });
            if (items.length > 0) {
              setRefPlaylist(items);
              setRefIndex(0);
              setRefUseFallback(false);
            }
          })
          .catch(() => {});
        addToHistory({ mode: "t2s", text: fullText, time: "Just now" });
        return;
      }

      if (parsed.results && Array.isArray(parsed.results)) {
        if (format === "video") {
          setVideoPlaylist(parsed.results);
          setCurrentVideoIndex(0);
          setIsPlaying(true);
          playCurrentVideoInPlaylist(parsed.results, 0);
          setStatus(`Playing: ${fullText}`);
        } else {
          let extractedFrames: any[] = [];
          const refItems: ReferenceItem[] = [];
          parsed.results.forEach((res: any) => {
            const wordStart = extractedFrames.length;
            if (res.skeleton && res.skeleton.length > 0) {
              if (extractedFrames.length > 0) {
                extractedFrames = extractedFrames.concat(
                  interpolateFrames(extractedFrames[extractedFrames.length - 1], res.skeleton[0], 15),
                );
              }
              extractedFrames = extractedFrames.concat(res.skeleton);
            }
            const wordEnd = extractedFrames.length;
            const { primaryUrl, fallbackUrl } = resolveResultMedia(res);
            if (primaryUrl || fallbackUrl) {
              refItems.push({
                word: res.word || "",
                primaryUrl: primaryUrl || fallbackUrl,
                fallbackUrl,
                startFrame: wordStart,
                endFrame: wordEnd,
              });
            }
          });
          if (extractedFrames.length > 0) {
            setFrames(extractedFrames);
            setRefPlaylist(refItems);
            setRefIndex(0);
            setRefUseFallback(false);
            setIsPlaying(true);
            setStatus(`Signing: ${fullText}`);
          } else {
            throw new Error("No signs found for this phrase.");
          }
        }
        addToHistory({ mode: "t2s", text: fullText, time: "Just now" });
      } else {
        const directFrames = Array.isArray(parsed) ? parsed : parsed.frames || parsed.skeleton;
        if (directFrames && directFrames.length > 0) {
          setFrames(directFrames);
          setIsPlaying(true);
          setStatus(`Signing: ${fullText}`);
        } else {
          throw new Error("No signs found for this phrase.");
        }
      }
    } catch (err: any) {
      setStatus(`Error: ${err.message}`);
      toast.error(err.message || "Translation request failed.");
    } finally {
      setIsTranslating(false);
    }
  };

  useEffect(() => {
    if (prevListeningRef.current && !isListening) {
      const trimmedText = inputText.trim();
      if (trimmedText && (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN)) {
        translateText();
      }
    }
    prevListeningRef.current = isListening;
  }, [isListening, inputText]);

  useEffect(() => {
    const textarea = document.getElementById("hiddenInput") as HTMLTextAreaElement;
    if (textarea) {
      textarea.style.height = "auto";
      textarea.style.height = `${textarea.scrollHeight}px`;
      const parent = textarea.parentElement;
      if (parent) parent.scrollTop = parent.scrollHeight;
    }
  }, [inputText]);

  const handleVideoEnd = () => {
    if (currentVideoIndex < videoPlaylist.length - 1) {
      const nextIndex = currentVideoIndex + 1;
      setCurrentVideoIndex(nextIndex);
      playCurrentVideoInPlaylist(videoPlaylist, nextIndex);
    } else {
      setIsPlaying(false);
      setStatus("Finished");
    }
  };

  const renderModeSwitcher = () => (
    <div className="bsg-seg" data-tour="mode-switch" role="group" aria-label="Translation direction">
      <button type="button" aria-pressed={activeTab === "t2s"} onClick={() => setActiveTab("t2s")}>
        Text-to-Sign
      </button>
      <button type="button" aria-pressed={activeTab === "s2t"} onClick={() => setActiveTab("s2t")}>
        Sign-to-Text
      </button>
    </div>
  );

  // Step progress indicator
  const t2sStep =
    isPlaying || frames.length > 0 || videoPlaylist.length > 0
      ? 2
      : tokens.length > 0 || inputText.trim().length > 0
        ? 1
        : 0;

  const stepLabels =
    activeTab === "t2s"
      ? ["Compose phrase", "Language & format", "Sign output"]
      : ["Enable camera", "Frame & calibrate", "Live transcript"];
  const activeStep = activeTab === "t2s" ? t2sStep : s2tStep;
  const hasOutput = frames.length > 0 || videoPlaylist.length > 0;

  const syncRefToFrame = (frameIdx: number) => {
    if (refPlaylist.length <= 1) return;
    const matchIdx = refPlaylist.findIndex(
      (item) => frameIdx >= item.startFrame && frameIdx < item.endFrame,
    );
    if (matchIdx !== -1 && matchIdx !== refIndex) {
      setRefUseFallback(false);
      setRefIndex(matchIdx);
    }
  };

  return (
    <div className="bsg-container bisig-page">
      <div className="bsg-page-h">
        <div>
          <h1>Sign Language Translator</h1>
          <p>
            Translate English or Filipino phrases into FSL/ASL poses, or recognize signs live from your webcam.
          </p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setTourOpen(true)}>
          <Compass size={15} aria-hidden="true" /> Quick guide
        </button>
      </div>

      {/* Step progress bar */}
      <div className="tr-stepbar">
        <ol className="tr-steps" aria-label="Translation workflow steps">
          {stepLabels.map((label, idx) => {
            const cls = idx < activeStep ? "is-done" : idx === activeStep ? "is-current" : "";
            return (
              <React.Fragment key={label}>
                {idx > 0 && <span className="tr-step__sep" aria-hidden="true" />}
                <li className={`tr-step ${cls}`}>
                  <span className="tr-step__num">{idx + 1}</span>
                  <span>{label}</span>
                </li>
              </React.Fragment>
            );
          })}
        </ol>
        <span style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)", fontWeight: 500 }}>
          {activeTab === "t2s"
            ? `${lang === "fsl" ? "Filipino Sign Language" : "American Sign Language"} (${mode === "mixed" ? "Mixed" : "Pure"})`
            : "Browser pose tracking"}
        </span>
      </div>

      {activeTab === "t2s" ? (
        <div className="tr-grid">
          {/* LEFT: Phrase Composer */}
          <div className="tr-col-input">
            <div className="card tr-panel">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
                {renderModeSwitcher()}
                <button
                  type="button"
                  className={`btn btn-sm ${isListening ? "btn-danger" : "btn-outline"}`}
                  onClick={toggleListening}
                  title={isListening ? "Stop voice input" : "Start voice input"}
                  aria-label={isListening ? "Stop voice input" : "Start voice input"}
                >
                  <Mic size={15} aria-hidden="true" />
                  <span>{isListening ? "Listening…" : "Voice"}</span>
                </button>
              </div>

              <div
                data-tour="phrase-composer"
                className="tr-composer"
                onClick={() => document.getElementById("hiddenInput")?.focus()}
              >
                {tokens.map((token, idx) =>
                  token.isPill ? (
                    <span key={idx} className="tr-token">
                      {token.text}
                      <button
                        type="button"
                        className="tr-token__x"
                        aria-label={`Remove ${token.text}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setTokens((prev) => prev.filter((_, i) => i !== idx));
                        }}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ) : (
                    <span key={idx} className="tr-word">
                      {token.text}
                    </span>
                  ),
                )}
                <textarea
                  id="hiddenInput"
                  className="tr-textarea"
                  placeholder={tokens.length === 0 ? "Type a phrase to sign…" : ""}
                  value={inputText}
                  onChange={handleInputChange}
                  onKeyDown={handleKeyDown}
                />
              </div>

              <div className="tr-settings">
                <div>
                  <label className="bsg-label" htmlFor="tr-lang">
                    Language
                  </label>
                  <select
                    id="tr-lang"
                    className="bsg-select"
                    value={lang}
                    onChange={(e) => setLang(e.target.value as "fsl" | "asl")}
                  >
                    <option value="fsl">FSL (Filipino)</option>
                    <option value="asl">ASL (American)</option>
                  </select>
                </div>

                <div>
                  <label className="bsg-label" htmlFor="tr-format">
                    Output format
                  </label>
                  <select
                    id="tr-format"
                    className="bsg-select"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as any)}
                  >
                    <option value="skeleton">Skeleton data</option>
                    <option value="avatar">3D Avatar</option>
                    <option value="video">Original video</option>
                    <option value="full_skeleton_video">Combined video</option>
                  </select>
                </div>

                <div>
                  <label className="bsg-label" htmlFor="tr-mode">
                    Lookup mode
                  </label>
                  <select
                    id="tr-mode"
                    className="bsg-select"
                    value={mode}
                    onChange={(e) => setMode(e.target.value as "mixed" | "pure")}
                  >
                    <option value="mixed">Mixed (smart fallback)</option>
                    <option value="pure">Pure (exact language)</option>
                  </select>
                </div>

                <div style={{ display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
                  <div className="tr-switch-row" style={{ gridColumn: "auto", minHeight: 38, padding: "6px 10px" }}>
                    <span style={{ fontSize: "var(--text-xs)", fontWeight: 500 }}>Human reference</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showReference}
                      aria-label="Show human reference video overlay"
                      className="bsg-switch"
                      onClick={() => setShowReference(!showReference)}
                    />
                  </div>
                </div>
              </div>

              <div className="tr-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={translateText}
                  disabled={isTranslating}
                >
                  <Play size={15} aria-hidden="true" />
                  {isTranslating ? "Translating…" : "Translate"}
                </button>
                <button type="button" className="btn btn-outline" onClick={startRealtime}>
                  <Radio size={15} aria-hidden="true" /> Live stream
                </button>
                <button type="button" className="btn btn-danger" onClick={stopAll}>
                  <StopCircle size={15} aria-hidden="true" /> Stop
                </button>
              </div>

              <div style={{ borderTop: "1px solid var(--border)", marginTop: 18, paddingTop: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <span className="eyebrow">
                    {suggestions.length > 0 ? "Dictionary matches (Tab to insert)" : "Sample phrases"}
                  </span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {(suggestions.length > 0
                    ? suggestions
                    : [
                        { word: "good morning", isExact: false },
                        { word: "thank you", isExact: false },
                        { word: "sorry", isExact: false },
                        { word: "help", isExact: false },
                        { word: "water", isExact: false },
                      ]
                  ).map((item) => (
                    <button
                      key={item.word}
                      type="button"
                      className={`bsg-chip${item.isExact ? " is-active" : ""}`}
                      title={item.isEdited ? "Studio edited / custom sign" : undefined}
                      onClick={() => commitSuggestion(item.word)}
                    >
                      {item.word}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT: Output Viewport */}
          <div className="tr-col-output">
            <div className="card tr-panel" data-tour="output-viewport">
              <div className="tr-viewport-head">
                <div className="tr-viewport-meta">
                  <span style={{ fontWeight: 600, color: "var(--fg)" }}>
                    {format === "skeleton"
                      ? "Pose skeleton renderer"
                      : format === "avatar"
                        ? "Interactive 3D Avatar signer"
                        : format === "video"
                          ? "Reference sign video"
                          : "Combined skeleton video"}
                  </span>
                  <span className={`badge ${status.startsWith("Error") ? "badge-red" : isPlaying ? "badge-green" : "badge-sage"}`}>
                    {status}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {onOpenStudio && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="Open active sign in 3D Pose & Sign Studio"
                      onClick={() => {
                        const activeWord =
                          refPlaylist[refIndex]?.word ||
                          tokens.map((t) => t.text).join(" ").trim() ||
                          inputText.trim() ||
                          "you";
                        onOpenStudio(activeWord, lang);
                      }}
                    >
                      <Sliders size={13} aria-hidden="true" /> Fix in Studio
                    </button>
                  )}
                  <span className="mono" style={{ fontSize: 11, color: "var(--fg-muted)" }}>
                    {format === "video" ? "MP4" : format === "avatar" ? "3D · 30 FPS" : "30 FPS"}
                  </span>
                </div>
              </div>

              <div className="tr-viewport">
                {format === "avatar" ? (
                  <Suspense
                    fallback={
                      <SkeletonPlayer
                        frames={frames}
                        isPlaying={isPlaying}
                        onFrame={syncRefToFrame}
                        onEnded={() => {
                          setSkeletonFinished(true);
                          setStatus("Finished");
                        }}
                      />
                    }
                  >
                    <AvatarPosePlayer
                      framing="stage"
                      mode={frames.length > 0 ? "sign" : "idle-still"}
                      frames={frames}
                      isPlaying={isPlaying}
                      onFrame={syncRefToFrame}
                      onEnded={() => {
                        setSkeletonFinished(true);
                        setStatus("Finished");
                      }}
                    />
                  </Suspense>
                ) : (
                  <SkeletonPlayer
                    frames={frames}
                    isPlaying={isPlaying && (format === "skeleton" || (format === "full_skeleton_video" && videoPlaylist.length === 0))}
                    onFrame={syncRefToFrame}
                    onEnded={() => {
                      setSkeletonFinished(true);
                      setStatus("Finished");
                    }}
                  />
                )}

                <video
                  ref={videoRef}
                  className={format === "video" || (format === "full_skeleton_video" && videoPlaylist.length > 0) ? "" : "hidden"}
                  autoPlay
                  onEnded={handleVideoEnd}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    objectPosition: "top center",
                    position: "absolute",
                    inset: 0,
                  }}
                />

                {!hasOutput && format !== "avatar" && (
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
                      color: "#ecebe5",
                      pointerEvents: "none",
                    }}
                  >
                    <p style={{ fontSize: "var(--text-sm)", fontWeight: 500 }}>
                      Ready to render sign output
                    </p>
                    <p style={{ fontSize: "var(--text-xs)", color: "#a9a69d", marginTop: 4, maxWidth: 320 }}>
                      Enter a phrase or pick a sample chip, then click Translate or Live stream.
                    </p>
                  </div>
                )}

                {refPlaylist.length > 0 && showReference && (format === "skeleton" || format === "avatar" || format === "full_skeleton_video") && (() => {
                  const activeRef = refPlaylist[refIndex] || refPlaylist[0];
                  const activeSrc = refUseFallback && activeRef.fallbackUrl
                    ? activeRef.fallbackUrl
                    : activeRef.primaryUrl;
                  const nextRef = refPlaylist.length > 1
                    ? refPlaylist[(refIndex + 1) % refPlaylist.length]
                    : null;
                  const advanceReference = (delayMs = 0) => {
                    if (refAdvanceTimerRef.current) {
                      window.clearTimeout(refAdvanceTimerRef.current);
                      refAdvanceTimerRef.current = null;
                    }
                    const step = () => {
                      setRefUseFallback(false);
                      setRefIndex((i) => (i + 1) % refPlaylist.length);
                    };
                    if (delayMs > 0) {
                      refAdvanceTimerRef.current = window.setTimeout(step, delayMs);
                    } else {
                      step();
                    }
                  };
                  return (
                    <div className="tr-ref-pip">
                      <div className="tr-ref-pip__bar" style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                        <span>Reference</span>
                        {activeRef.word && <span style={{ color: "var(--fg)", fontWeight: 600 }}>{activeRef.word}</span>}
                      </div>

                      {nextRef && (
                        <video
                          key={`preload-${nextRef.word}-${nextRef.primaryUrl}`}
                          src={nextRef.primaryUrl}
                          preload="metadata"
                          muted
                          playsInline
                          aria-hidden="true"
                          style={{ display: "none" }}
                        />
                      )}

                      <div className="tr-ref-pip__stage">
                        <AnimatePresence initial={false}>
                          <motion.div
                            key={`${refIndex}-${activeRef.word}`}
                            initial={{ opacity: 0, scale: 0.985 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.35, ease: "easeOut" }}
                            className="tr-ref-pip__layer"
                          >
                            <video
                              src={activeSrc}
                              autoPlay
                              muted
                              playsInline
                              preload="auto"
                              loop={refPlaylist.length === 1}
                              onLoadedData={(e) => {
                                (e.currentTarget as HTMLVideoElement).playbackRate = 0.9;
                              }}
                              onError={() => {
                                if (!refUseFallback && activeRef.fallbackUrl) {
                                  setRefUseFallback(true);
                                }
                              }}
                              onEnded={() => {
                                if (refPlaylist.length > 1 && (skeletonFinished || format === "full_skeleton_video")) {
                                  advanceReference(280);
                                }
                              }}
                            />
                          </motion.div>
                        </AnimatePresence>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <SignToText
          userId={user ? user.userId : null}
          onNewHistoryEntry={() => user && fetchHistory(user.userId)}
          renderTabSwitcher={renderModeSwitcher}
          onStepChange={setS2tStep}
        />
      )}

      <SpotlightTour open={tourOpen} onClose={() => setTourOpen(false)} />
    </div>
  );
};

export default TranslatorPage;
