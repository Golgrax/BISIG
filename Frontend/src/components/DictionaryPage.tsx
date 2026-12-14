import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Heart,
  Link2,
  Mail,
  MessageSquare,
  Search,
  Share2,
  Shield,
  Sliders,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import dictionaryData from "../data/fsl_dictionary.json";
import verifiedSigns from "../data/verified_signs.json";
import { TiltCard } from "./TiltCard";
import { useToast } from "./Toast";

const LOCAL_API = "/api";

type ShareFormat = "link" | "message" | "email";
type LinkTarget = "video" | "post";

interface DictionaryPageProps {
  initialCategory?: string;
  initialSign?: string | null;
  onOpenInTranslator?: (word: string) => void;
  onOpenStudio?: (word: string) => void;
}

const DictionaryPage: React.FC<DictionaryPageProps> = ({
  initialCategory = "All",
  initialSign = null,
  onOpenInTranslator,
  onOpenStudio,
}) => {
  const toast = useToast();

  const [searchTerm, setSearchTerm] = useState("");
  const [sortBy, setSortBy] = useState("a-z");
  const [filterCategory, setFilterCategory] = useState(initialCategory);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [onlyPending, setOnlyPending] = useState(false);
  const [verifiedList, setVerifiedList] = useState<string[]>(verifiedSigns as string[]);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedWord, setSelectedWord] = useState<any>(null);
  const [loadedThumbIds, setLoadedThumbIds] = useState<Set<number>>(() => new Set());
  const [hoveredThumbId, setHoveredThumbId] = useState<number | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [shareFormat, setShareFormat] = useState<ShareFormat>("link");
  const [linkTarget, setLinkTarget] = useState<LinkTarget>("video");
  const [shareDraft, setShareDraft] = useState("");
  const [copiedRecently, setCopiedRecently] = useState(false);
  const [isReal, setIsReal] = useState<boolean | null>(null);
  const [feedbackText, setFeedbackText] = useState("");
  const [favorites, setFavorites] = useState<Set<string>>(
    new Set(JSON.parse(localStorage.getItem("bisig_favs") || "[]")),
  );
  const consumedInitialSignRef = useRef(false);

  useEffect(() => {
    setFilterCategory(initialCategory || "All");
  }, [initialCategory]);

  useEffect(() => {
    let active = true;
    fetch(`${LOCAL_API}/verified-signs`)
      .then((res) => res.json())
      .then((data) => {
        if (active && Array.isArray(data?.verified)) {
          setVerifiedList(data.verified);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!initialSign || consumedInitialSignRef.current) return;
    consumedInitialSignRef.current = true;
    const match = (dictionaryData as any[]).find(
      (item) => item.word.toLowerCase() === initialSign.trim().toLowerCase(),
    );
    if (match) setSelectedWord(match);
  }, [initialSign]);

  const itemsPerPage = 12;

  const toggleFavorite = (e: React.MouseEvent, word: string) => {
    e.stopPropagation();
    const newFavs = new Set(favorites);
    if (newFavs.has(word)) newFavs.delete(word);
    else newFavs.add(word);
    setFavorites(newFavs);
    localStorage.setItem("bisig_favs", JSON.stringify(Array.from(newFavs)));
  };

  const categories = useMemo(() => {
    const cats = new Set(dictionaryData.map((item: any) => item.category));
    return ["All", ...Array.from(cats)].sort();
  }, []);

  const verifiedSet = useMemo(() => new Set(verifiedList), [verifiedList]);
  const unverifiedCount = useMemo(
    () => (dictionaryData as any[]).reduce((acc, item) => (verifiedSet.has(item.word) ? acc : acc + 1), 0),
    [verifiedSet],
  );

  const filteredData = useMemo(() => {
    const data = [...dictionaryData].filter((item: any) => {
      const catMatch = filterCategory === "All" || item.category === filterCategory;
      const searchMatch = item.word.toLowerCase().includes(searchTerm.toLowerCase());
      const favMatch = !onlyFavorites || favorites.has(item.word);
      const pendingMatch = !onlyPending || !verifiedSet.has(item.word);
      return catMatch && searchMatch && favMatch && pendingMatch;
    });

    if (sortBy === "a-z") data.sort((a: any, b: any) => a.word.localeCompare(b.word));
    else if (sortBy === "z-a") data.sort((a: any, b: any) => b.word.localeCompare(a.word));
    else if (sortBy === "category") {
      data.sort(
        (a: any, b: any) => a.category.localeCompare(b.category) || a.word.localeCompare(b.word),
      );
    }
    return data;
  }, [searchTerm, sortBy, filterCategory, onlyFavorites, onlyPending, favorites, verifiedSet]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, sortBy, filterCategory, onlyFavorites, onlyPending]);

  const totalPages = Math.ceil(filteredData.length / itemsPerPage);
  const currentData = filteredData.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage,
  );

  const buildShareText = (wordItem: any, format: ShareFormat, target: LinkTarget) => {
    const videoUrl = `${window.location.origin}/videos/${encodeURIComponent(wordItem.word)}.mp4`;
    const postUrl = `${window.location.origin}/?sign=${encodeURIComponent(wordItem.word)}`;
    const primaryUrl = target === "video" ? videoUrl : postUrl;

    if (format === "message") {
      return `Learn how to sign "${wordItem.word}" in Filipino Sign Language (${wordItem.category}):\n${primaryUrl}`;
    }
    if (format === "email") {
      return `Hi,\n\nWatch how "${wordItem.word}" is signed in Filipino Sign Language (${wordItem.category}):\n${videoUrl}\n\nExplore more signs and two-way FSL translation on BISIG:\n${postUrl}`;
    }
    return primaryUrl;
  };

  useEffect(() => {
    if (!selectedWord || !isSharing) return;
    setShareDraft(buildShareText(selectedWord, shareFormat, linkTarget));
    setCopiedRecently(false);
  }, [selectedWord, isSharing, shareFormat, linkTarget]);

  const closeModal = () => {
    setSelectedWord(null);
    setIsVerifying(false);
    setIsSharing(false);
    if (window.location.search.includes("sign=")) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  };

  const openShareView = (wordItem: any) => {
    setIsVerifying(false);
    setShareFormat("link");
    setLinkTarget("video");
    setShareDraft(buildShareText(wordItem, "link", "video"));
    setCopiedRecently(false);
    setIsSharing(true);
  };

  const copyShareContent = async () => {
    if (!selectedWord) return;
    const content = shareDraft || buildShareText(selectedWord, shareFormat, linkTarget);
    try {
      await navigator.clipboard.writeText(content);
      setCopiedRecently(true);
      toast.success(shareFormat === "link" ? "Link copied to clipboard." : "Share text copied to clipboard.");
      window.setTimeout(() => setCopiedRecently(false), 1800);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  };

  const triggerNativeShare = async () => {
    if (!selectedWord || typeof navigator === "undefined" || !navigator.share) return;
    const videoUrl = `${window.location.origin}/videos/${encodeURIComponent(selectedWord.word)}.mp4`;
    const postUrl = `${window.location.origin}/?sign=${encodeURIComponent(selectedWord.word)}`;
    const activeUrl = linkTarget === "video" ? videoUrl : postUrl;
    try {
      if (shareFormat === "link") {
        await navigator.share({ title: `FSL: ${selectedWord.word}`, url: activeUrl });
      } else {
        await navigator.share({
          title: `FSL Sign: ${selectedWord.word}`,
          text: shareDraft,
          url: activeUrl,
        });
      }
    } catch {
      /* user dismissed native share dialog */
    }
  };

  const submitVerification = async (user: any) => {
    if (!user) {
      toast.error("Please sign in to submit sign verification feedback.");
      return;
    }
    if (isReal === null) {
      toast.error("Select whether this sign is authentic or needs correction.");
      return;
    }
    try {
      await fetch(`${LOCAL_API}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.userId || user.id,
          word: selectedWord.word,
          isReal,
          feedback: feedbackText,
        }),
      });
      toast.success("Verification feedback recorded (+50 points).");
      setIsVerifying(false);
      setIsReal(null);
      setFeedbackText("");
    } catch (e) {
      console.error(e);
      toast.error("Could not submit feedback right now.");
    }
  };

  const renderPagination = () => {
    if (totalPages <= 1) return null;
    const maxVisible = typeof window !== "undefined" && window.innerWidth < 768 ? 4 : 7;
    let start = Math.max(1, currentPage - Math.floor(maxVisible / 2));
    const end = Math.min(totalPages, start + maxVisible - 1);
    if (end === totalPages) start = Math.max(1, end - maxVisible + 1);

    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, marginTop: 32 }}>
        <p className="mono num" style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)" }}>
          Showing {(currentPage - 1) * itemsPerPage + 1}–{Math.min(currentPage * itemsPerPage, filteredData.length)} of{" "}
          {filteredData.length.toLocaleString()}
        </p>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => currentPage > 1 && setCurrentPage((p) => p - 1)}
            disabled={currentPage === 1}
          >
            Previous
          </button>
          {Array.from({ length: end - start + 1 }).map((_, i) => {
            const pageNum = start + i;
            return (
              <button
                key={pageNum}
                type="button"
                className={`btn btn-sm ${currentPage === pageNum ? "btn-primary" : "btn-outline"}`}
                style={{ minWidth: 38 }}
                onClick={() => setCurrentPage(pageNum)}
              >
                {pageNum}
              </button>
            );
          })}
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => currentPage < totalPages && setCurrentPage((p) => p + 1)}
            disabled={currentPage === totalPages}
          >
            Next
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="bsg-container bisig-page">
      <div className="bsg-page-h">
        <div>
          <h1>FSL Dictionary</h1>
          <p>
            {dictionaryData.length.toLocaleString()} indexed Filipino Sign Language terms ·{" "}
            {verifiedSet.size.toLocaleString()} community verified
            {unverifiedCount > 0 ? ` · ${unverifiedCount.toLocaleString()} pending review` : ""}
          </p>
        </div>

        <div className="dict-controls">
          <div>
            <label className="eyebrow" htmlFor="dict-category" style={{ display: "block", marginBottom: 4 }}>
              Category
            </label>
            <select
              id="dict-category"
              className="bsg-select"
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              style={{ minWidth: 140 }}
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="eyebrow" htmlFor="dict-sort" style={{ display: "block", marginBottom: 4 }}>
              Sort
            </label>
            <select
              id="dict-sort"
              className="bsg-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              style={{ minWidth: 120 }}
            >
              <option value="a-z">A–Z</option>
              <option value="z-a">Z–A</option>
              <option value="category">Category</option>
            </select>
          </div>

          <div style={{ minWidth: 210 }}>
            <label className="eyebrow" htmlFor="dict-search" style={{ display: "block", marginBottom: 4 }}>
              Search
            </label>
            <div style={{ position: "relative" }}>
              <Search
                size={15}
                style={{
                  position: "absolute",
                  left: 11,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--fg-muted)",
                }}
                aria-hidden="true"
              />
              <input
                id="dict-search"
                type="text"
                className="input"
                placeholder="Search sign word…"
                style={{ paddingLeft: 34 }}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
          </div>

          <button
            type="button"
            className={`bsg-chip${onlyPending ? " is-active" : ""}`}
            aria-pressed={onlyPending}
            onClick={() => setOnlyPending((v) => !v)}
            style={{ height: 38 }}
          >
            <AlertCircle size={14} aria-hidden="true" />
            Pending ({unverifiedCount})
          </button>

          <button
            type="button"
            className={`bsg-chip${onlyFavorites ? " is-active" : ""}`}
            aria-pressed={onlyFavorites}
            onClick={() => setOnlyFavorites((v) => !v)}
            style={{ height: 38 }}
          >
            <Heart
              size={14}
              fill={onlyFavorites ? "currentColor" : "none"}
              aria-hidden="true"
            />
            Saved ({favorites.size})
          </button>
        </div>
      </div>

      {currentData.length === 0 ? (
        <div className="card" style={{ padding: "48px 24px", textAlign: "center" }}>
          <p style={{ fontSize: "var(--text-base)", fontWeight: 500 }}>No matching signs found</p>
          <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)", marginTop: 4, marginBottom: 16 }}>
            Try clearing your search query or switching back to all categories.
          </p>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              setSearchTerm("");
              setFilterCategory("All");
              setOnlyFavorites(false);
              setOnlyPending(false);
            }}
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="dict-grid">
          {currentData.map((item: any) => {
            const isVerified = verifiedSet.has(item.word);
            const isFav = favorites.has(item.word);
            return (
              <TiltCard
                key={item.id}
                className="dict-card"
                role="button"
                tabIndex={0}
                onClick={() => setSelectedWord(item)}
                onKeyDown={(e: React.KeyboardEvent) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedWord(item);
                  }
                }}
              >
                <div className="dict-thumb" style={{ position: "relative", background: "var(--bg-alt)" }}>
                  <video
                    src={`/videos/${encodeURIComponent(item.word)}.mp4#t=0.5`}
                    muted
                    loop
                    playsInline
                    preload={hoveredThumbId === item.id ? "auto" : "metadata"}
                    style={{ opacity: loadedThumbIds.has(item.id) ? 1 : 0, transition: "opacity 0.28s ease" }}
                    onLoadedData={() =>
                      setLoadedThumbIds((prev) => {
                        if (prev.has(item.id)) return prev;
                        const next = new Set(prev);
                        next.add(item.id);
                        return next;
                      })
                    }
                    onMouseOver={(e) => {
                      setHoveredThumbId(item.id);
                      (e.target as HTMLVideoElement).play().catch(() => {});
                    }}
                    onMouseOut={(e) => {
                      if (hoveredThumbId === item.id) setHoveredThumbId(null);
                      const v = e.target as HTMLVideoElement;
                      v.pause();
                      v.currentTime = 0.5;
                    }}
                  />
                  {!loadedThumbIds.has(item.id) && (
                    <div
                      style={{
                        position: "absolute",
                        inset: 0,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        padding: 12,
                        textAlign: "center",
                        pointerEvents: "none",
                      }}
                    >
                      <span className="eyebrow" style={{ marginBottom: 4 }}>{item.category}</span>
                      <span
                        style={{
                          fontSize: "var(--text-base)",
                          fontWeight: 600,
                          color: "var(--fg)",
                          maxWidth: "100%",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {item.word}
                      </span>
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <h4
                      style={{
                        fontSize: "var(--text-sm)",
                        fontWeight: 600,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {item.word}
                    </h4>
                    <span className="mono" style={{ fontSize: 11, color: "var(--fg-muted)" }}>
                      {item.category}
                    </span>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                    {isVerified ? (
                      <span title="Verified sign">
                        <CheckCircle2 size={15} style={{ color: "var(--green-ink)" }} aria-label="Verified sign" />
                      </span>
                    ) : (
                      <span title="Pending verification">
                        <AlertCircle size={15} style={{ color: "var(--amber)" }} aria-label="Pending verification" />
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => toggleFavorite(e, item.word)}
                      aria-label={isFav ? `Remove ${item.word} from saved` : `Save ${item.word}`}
                      style={{
                        display: "grid",
                        placeItems: "center",
                        width: 28,
                        height: 28,
                        borderRadius: 6,
                      }}
                    >
                      <Heart
                        size={15}
                        fill={isFav ? "var(--danger)" : "none"}
                        color={isFav ? "var(--danger)" : "var(--fg-muted)"}
                      />
                    </button>
                  </div>
                </div>
              </TiltCard>
            );
          })}
        </div>
      )}

      {renderPagination()}

      {selectedWord && (
        <div
          className="bsg-overlay"
          onClick={closeModal}
        >
          <div
            className="bsg-sheet"
            style={{ width: "100%", maxWidth: 740, padding: 24 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dict-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 16 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <h2 id="dict-modal-title" style={{ fontSize: "var(--text-2xl)", fontWeight: 600 }}>
                    {selectedWord.word}
                  </h2>
                  <span className="badge badge-sage">{selectedWord.category}</span>
                  {verifiedSet.has(selectedWord.word) ? (
                    <span className="badge badge-green">Verified</span>
                  ) : (
                    <span className="badge badge-amber">Pending verification</span>
                  )}
                </div>
              </div>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ width: 34, padding: 0 }}
                aria-label="Close modal"
                onClick={closeModal}
              >
                <X size={18} />
              </button>
            </div>

            {isSharing ? (
              (() => {
                const videoUrl = `${window.location.origin}/videos/${encodeURIComponent(selectedWord.word)}.mp4`;
                const postUrl = `${window.location.origin}/?sign=${encodeURIComponent(selectedWord.word)}`;
                const activeUrl = linkTarget === "video" ? videoUrl : postUrl;
                const emailSubject = encodeURIComponent(`Filipino Sign Language: "${selectedWord.word}"`);
                const emailBody = encodeURIComponent(shareDraft);
                const encodedMessage = encodeURIComponent(
                  shareFormat === "link" ? activeUrl : shareDraft,
                );
                return (
                  <div style={{ display: "grid", gap: 14 }}>
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                      <div className="bsg-seg" role="group" aria-label="Share format">
                        <button
                          type="button"
                          aria-pressed={shareFormat === "link"}
                          onClick={() => setShareFormat("link")}
                        >
                          <Link2 size={13} aria-hidden="true" /> Link
                        </button>
                        <button
                          type="button"
                          aria-pressed={shareFormat === "message"}
                          onClick={() => setShareFormat("message")}
                        >
                          <MessageSquare size={13} aria-hidden="true" /> Post / Reel
                        </button>
                        <button
                          type="button"
                          aria-pressed={shareFormat === "email"}
                          onClick={() => setShareFormat("email")}
                        >
                          <Mail size={13} aria-hidden="true" /> Email
                        </button>
                      </div>

                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className={`bsg-chip${linkTarget === "video" ? " is-active" : ""}`}
                          aria-pressed={linkTarget === "video"}
                          onClick={() => setLinkTarget("video")}
                        >
                          Video link (MP4)
                        </button>
                        <button
                          type="button"
                          className={`bsg-chip${linkTarget === "post" ? " is-active" : ""}`}
                          aria-pressed={linkTarget === "post"}
                          onClick={() => setLinkTarget("post")}
                        >
                          Dictionary link
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="bsg-label" htmlFor="share-preview-box">
                        {shareFormat === "link"
                          ? "Direct share link"
                          : shareFormat === "message"
                            ? "Caption & link for reels or messages"
                            : "Email message"}
                      </label>
                      {shareFormat === "link" ? (
                        <input
                          id="share-preview-box"
                          type="text"
                          readOnly
                          className="input mono"
                          style={{ fontSize: "var(--text-xs)" }}
                          value={shareDraft}
                          onFocus={(e) => e.currentTarget.select()}
                        />
                      ) : (
                        <textarea
                          id="share-preview-box"
                          className="input"
                          style={{ minHeight: shareFormat === "email" ? 132 : 90, resize: "vertical", fontSize: "var(--text-sm)", lineHeight: 1.5 }}
                          value={shareDraft}
                          onChange={(e) => setShareDraft(e.target.value)}
                        />
                      )}
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ flex: 1, minWidth: 140 }}
                        onClick={copyShareContent}
                      >
                        {copiedRecently ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                        {copiedRecently ? "Copied" : shareFormat === "link" ? "Copy link" : "Copy text"}
                      </button>

                      <a
                        href={`mailto:?subject=${emailSubject}&body=${emailBody}`}
                        className="btn btn-outline"
                      >
                        <Mail size={15} aria-hidden="true" /> Open Email
                      </a>

                      <a
                        href={`https://wa.me/?text=${encodedMessage}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-outline"
                      >
                        <MessageSquare size={15} aria-hidden="true" /> WhatsApp
                      </a>

                      <a
                        href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(activeUrl)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-outline"
                      >
                        <ExternalLink size={15} aria-hidden="true" /> Facebook
                      </a>

                      {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
                        <button type="button" className="btn btn-outline" onClick={triggerNativeShare}>
                          <Share2 size={15} aria-hidden="true" /> More apps
                        </button>
                      )}
                    </div>

                    <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setIsSharing(false)}>
                        <ArrowLeft size={14} aria-hidden="true" /> Back to video
                      </button>
                      <span className="mono" style={{ fontSize: 11, color: "var(--fg-muted)" }}>
                        {linkTarget === "video" ? "Direct MP4 URL" : "Opens sign modal"}
                      </span>
                    </div>
                  </div>
                );
              })()
            ) : !isVerifying ? (
              <>
                <div
                  style={{
                    background: "#0d0f0e",
                    borderRadius: 10,
                    overflow: "hidden",
                    aspectRatio: "16/9",
                    marginBottom: 18,
                    border: "1px solid var(--border)",
                  }}
                >
                  <video
                    src={`/videos/${encodeURIComponent(selectedWord.word)}.mp4`}
                    style={{ width: "100%", height: "100%" }}
                    controls
                    autoPlay
                    loop
                  />
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {onOpenInTranslator && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ flex: 1 }}
                      onClick={() => {
                        const w = selectedWord.word;
                        setSelectedWord(null);
                        onOpenInTranslator(w);
                      }}
                    >
                      Open in Translator <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  )}
                  {onOpenStudio && (
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => {
                        const w = selectedWord.word;
                        setSelectedWord(null);
                        onOpenStudio(w);
                      }}
                    >
                      <Sliders size={15} aria-hidden="true" /> Edit in Studio
                    </button>
                  )}
                  <a
                    href={`/videos/${encodeURIComponent(selectedWord.word)}.mp4`}
                    download
                    className="btn btn-outline"
                  >
                    <Download size={15} aria-hidden="true" /> Download
                  </a>
                  <button type="button" className="btn btn-outline" onClick={() => openShareView(selectedWord)}>
                    <Share2 size={15} aria-hidden="true" /> Share
                  </button>
                  {!verifiedSet.has(selectedWord.word) && (
                    <button type="button" className="btn btn-outline" onClick={() => setIsVerifying(true)}>
                      <Shield size={15} aria-hidden="true" /> Verify sign
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div style={{ display: "grid", gap: 14 }}>
                <h3 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>Is this sign performed accurately?</h3>
                <div style={{ display: "flex", gap: 10 }}>
                  <button
                    type="button"
                    className={`btn ${isReal === true ? "btn-primary" : "btn-outline"}`}
                    style={{ flex: 1 }}
                    onClick={() => setIsReal(true)}
                  >
                    <ThumbsUp size={16} aria-hidden="true" /> Authentic
                  </button>
                  <button
                    type="button"
                    className={`btn ${isReal === false ? "btn-danger" : "btn-outline"}`}
                    style={{ flex: 1 }}
                    onClick={() => setIsReal(false)}
                  >
                    <ThumbsDown size={16} aria-hidden="true" /> Incorrect
                  </button>
                </div>

                <div>
                  <label className="bsg-label" htmlFor="verify-feedback">
                    Reviewer notes (optional)
                  </label>
                  <textarea
                    id="verify-feedback"
                    className="input"
                    style={{ minHeight: 100, resize: "vertical" }}
                    placeholder="Add feedback on handshape, movement, or variant…"
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                  />
                </div>

                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    onClick={() =>
                      submitVerification(JSON.parse(localStorage.getItem("bisig_user") || "null"))
                    }
                  >
                    Submit feedback
                  </button>
                  <button type="button" className="btn btn-outline" onClick={() => setIsVerifying(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default DictionaryPage;
