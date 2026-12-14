import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  Bookmark,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Languages,
  Lock,
  MailCheck,
  RefreshCw,
  Search,
  Shield,
  Sliders,
  TrendingUp,
} from "lucide-react";
import { TiltCard } from "./TiltCard";
import { useToast } from "./Toast";
import { TablePaginationBar, paginateList } from "./TableControls";
import type { PageId } from "./Navbar";
import type { TranslatorPrefill } from "./LandingPage";

const LOCAL_API = "/api";

interface DashboardPageProps {
  user: any;
  history?: Array<{ mode: "t2s" | "s2t"; text: string; time?: string; timestamp?: string }>;
  onNavigate?: (page: PageId) => void;
  onOpenTranslator?: (prefill?: TranslatorPrefill) => void;
  onOpenDictionary?: (category?: string) => void;
  onOpenStudio?: (opts?: { word?: string; lang?: "fsl" | "asl"; editId?: number }) => void;
  onOpenVerifyEmail?: () => void;
  onOpenAuth?: () => void;
}

const getSavedCount = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem("bisig_favs") || "[]");
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
};

const formatDateLabel = (raw?: string) => {
  if (!raw) return "Recently";
  const parsed = new Date(raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};

const DashboardPage: React.FC<DashboardPageProps> = ({
  user,
  history = [],
  onNavigate,
  onOpenTranslator,
  onOpenDictionary,
  onOpenStudio,
  onOpenVerifyEmail,
  onOpenAuth,
}) => {
  const toast = useToast();
  const [stats, setStats] = useState<any>({
    points: 0,
    donations: 0,
    historyCount: 0,
    approvedCount: 0,
    pendingCount: 0,
    hasRecoveryKey: false,
    rank: "#1",
    level: 1,
    feedbacks: [],
    recentHistory: [],
  });
  const [savedCount, setSavedCount] = useState<number>(getSavedCount);
  const [loading, setLoading] = useState(false);

  // Account Security state
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwSaving, setPwSaving] = useState(false);
  const [keyPw, setKeyPw] = useState("");
  const [keyGenerating, setKeyGenerating] = useState(false);
  const [newRecoveryKey, setNewRecoveryKey] = useState<string | null>(null);
  const [copiedRecKey, setCopiedRecKey] = useState(false);

  // Recent translations filter / sort / limit / page
  const [histSearch, setHistSearch] = useState("");
  const [histMode, setHistMode] = useState<"all" | "t2s" | "s2t">("all");
  const [histSort, setHistSort] = useState<"newest" | "oldest" | "az" | "za" | "mode">("newest");
  const [histLimit, setHistLimit] = useState<number>(8);
  const [histPage, setHistPage] = useState<number>(1);

  // Sign verification submissions filter / sort / limit / page
  const [revSearch, setRevSearch] = useState("");
  const [revStatus, setRevStatus] = useState<"ALL" | "PENDING" | "APPROVED" | "REJECTED">("ALL");
  const [revVote, setRevVote] = useState<"all" | "real" | "incorrect">("all");
  const [revSort, setRevSort] = useState<"newest" | "oldest" | "az" | "za" | "status">("newest");
  const [revLimit, setRevLimit] = useState<number>(8);
  const [revPage, setRevPage] = useState<number>(1);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const userId = user?.userId || user?.id;
    if (!userId) return;
    if (newPw.length < 6) {
      toast.error("New password must be at least 6 characters.");
      return;
    }
    if (newPw !== confirmPw) {
      toast.error("New passwords do not match.");
      return;
    }
    setPwSaving(true);
    try {
      const res = await fetch(`${LOCAL_API}/change-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, currentPassword: curPw, newPassword: newPw }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        toast.success("Password updated.");
        setCurPw("");
        setNewPw("");
        setConfirmPw("");
      } else {
        toast.error(data?.message || "Could not update password.");
      }
    } catch {
      toast.error("Unable to reach authentication service.");
    } finally {
      setPwSaving(false);
    }
  };

  const handleGenerateRecoveryKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const userId = user?.userId || user?.id;
    if (!userId || !keyPw) return;
    setKeyGenerating(true);
    try {
      const res = await fetch(`${LOCAL_API}/recovery-key/regenerate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, currentPassword: keyPw }),
      });
      const data = await res.json();
      if (res.ok && data?.recoveryKey) {
        setNewRecoveryKey(data.recoveryKey);
        setKeyPw("");
        setCopiedRecKey(false);
        setStats((prev: any) => ({ ...prev, hasRecoveryKey: true }));
        toast.success("Generated a new one-time recovery key.");
      } else {
        toast.error(data?.message || "Could not generate recovery key.");
      }
    } catch {
      toast.error("Unable to reach authentication service.");
    } finally {
      setKeyGenerating(false);
    }
  };

  const copyNewRecoveryKey = async () => {
    if (!newRecoveryKey) return;
    try {
      await navigator.clipboard.writeText(newRecoveryKey);
      setCopiedRecKey(true);
      toast.success("Recovery key copied.");
      window.setTimeout(() => setCopiedRecKey(false), 1800);
    } catch {
      toast.error("Could not copy recovery key.");
    }
  };

  const loadStats = useCallback(async () => {
    const userId = user?.userId || user?.id;
    if (!userId) return;
    setLoading(true);
    try {
      const res = await fetch(`${LOCAL_API}/user-stats/${userId}`);
      const data = await res.json();
      if (data?.success) setStats(data);
    } catch {
      /* ignore transient fetch failures */
    } finally {
      setLoading(false);
    }
    setSavedCount(getSavedCount());
  }, [user]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  const feedbacks = useMemo(
    () => (Array.isArray(stats.feedbacks) ? stats.feedbacks : []),
    [stats.feedbacks],
  );

  const recentTranslations = useMemo(() => {
    if (Array.isArray(stats.recentHistory) && stats.recentHistory.length > 0) {
      return stats.recentHistory;
    }
    return history;
  }, [stats.recentHistory, history]);

  const historyModeCounts = useMemo(() => {
    const t2s = recentTranslations.filter((item: any) => item.mode !== "s2t").length;
    const s2t = recentTranslations.filter((item: any) => item.mode === "s2t").length;
    return { t2s, s2t };
  }, [recentTranslations]);

  const filteredHistory = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    const list = recentTranslations.filter((item: any) => {
      const modeOk = histMode === "all" || (histMode === "s2t" ? item.mode === "s2t" : item.mode !== "s2t");
      const textOk = !q || String(item.text || "").toLowerCase().includes(q);
      return modeOk && textOk;
    });
    const sorted = [...list];
    if (histSort === "oldest") {
      sorted.reverse();
    } else if (histSort === "az") {
      sorted.sort((a, b) => String(a.text || "").localeCompare(String(b.text || "")));
    } else if (histSort === "za") {
      sorted.sort((a, b) => String(b.text || "").localeCompare(String(a.text || "")));
    } else if (histSort === "mode") {
      sorted.sort(
        (a, b) =>
          String(a.mode || "").localeCompare(String(b.mode || "")) ||
          String(a.text || "").localeCompare(String(b.text || "")),
      );
    }
    return sorted;
  }, [recentTranslations, histSearch, histMode, histSort]);

  const pagedHistory = useMemo(
    () => paginateList(filteredHistory, histPage, histLimit),
    [filteredHistory, histPage, histLimit],
  );

  const filteredReviews = useMemo(() => {
    const q = revSearch.trim().toLowerCase();
    const list = feedbacks.filter((f: any) => {
      const statusOk = revStatus === "ALL" || f.status === revStatus;
      const voteOk = revVote === "all" || (revVote === "real" ? !!f.is_real : !f.is_real);
      const queryOk =
        !q ||
        String(f.word || "").toLowerCase().includes(q) ||
        String(f.feedback || "").toLowerCase().includes(q);
      return statusOk && voteOk && queryOk;
    });
    const sorted = [...list];
    if (revSort === "oldest") {
      sorted.reverse();
    } else if (revSort === "az") {
      sorted.sort((a, b) => String(a.word || "").localeCompare(String(b.word || "")));
    } else if (revSort === "za") {
      sorted.sort((a, b) => String(b.word || "").localeCompare(String(a.word || "")));
    } else if (revSort === "status") {
      sorted.sort(
        (a, b) =>
          String(a.status || "").localeCompare(String(b.status || "")) ||
          String(a.word || "").localeCompare(String(b.word || "")),
      );
    }
    return sorted;
  }, [feedbacks, revSearch, revStatus, revVote, revSort]);

  const pagedReviews = useMemo(
    () => paginateList(filteredReviews, revPage, revLimit),
    [filteredReviews, revPage, revLimit],
  );

  if (!user) {
    return (
      <div className="bsg-container bisig-page">
        <div className="card" style={{ padding: "48px 24px", textAlign: "center", maxWidth: 560, margin: "24px auto" }}>
          <h1 style={{ fontSize: "var(--text-xl)", fontWeight: 600, marginBottom: 8 }}>Account overview</h1>
          <p style={{ color: "var(--fg-muted)", fontSize: "var(--text-sm)", marginBottom: 20 }}>
            Sign in to view your translation activity log, sign verification submissions, and contributor standing.
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            {onOpenAuth && (
              <button type="button" className="btn btn-primary" onClick={onOpenAuth}>
                Sign in
              </button>
            )}
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => (onOpenDictionary ? onOpenDictionary("All") : onNavigate?.("learn"))}
            >
              Browse Dictionary
            </button>
          </div>
        </div>
      </div>
    );
  }

  const approvedCount =
    typeof stats.approvedCount === "number"
      ? stats.approvedCount
      : feedbacks.filter((f: any) => f.status === "APPROVED").length;
  const pendingCount =
    typeof stats.pendingCount === "number"
      ? stats.pendingCount
      : feedbacks.filter((f: any) => f.status === "PENDING").length;
  const historyTotal = typeof stats.historyCount === "number" ? stats.historyCount : recentTranslations.length;

  const points = Number(stats.points || 0);
  const level = Number(stats.level || Math.floor(points / 100) + 1);
  const levelStart = (level - 1) * 100;
  const pointsInLevel = Math.max(0, points - levelStart);
  const levelProgressPct = Math.min(100, Math.round((pointsInLevel / 100) * 100));
  const pointsRemaining = Math.max(0, 100 - pointsInLevel);
  const initial = (user.username || "U").charAt(0).toUpperCase();
  const isEmailUnverified = user.emailVerified === false;

  return (
    <div className="bsg-container bisig-page" style={{ display: "grid", gap: 20 }}>
      {isEmailUnverified && (
        <div
          role="alert"
          className="card"
          style={{
            padding: "16px 20px",
            borderColor: "color-mix(in srgb, var(--amber) 45%, transparent)",
            background: "var(--amber-soft)",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div style={{ display: "grid", gap: 4, maxWidth: 680 }}>
            <strong style={{ display: "inline-flex", alignItems: "center", gap: 7, color: "var(--amber)", fontSize: "var(--text-sm)" }}>
              <AlertTriangle size={16} aria-hidden="true" />
              Email verification required — security settings locked
            </strong>
            <span style={{ fontSize: "var(--text-xs)", color: "var(--fg)", lineHeight: 1.5 }}>
              While your email is unverified, you cannot change your password or use password recovery. Note that unverified accounts are{" "}
              <strong>permanently deleted</strong> if you sign out before verifying.
            </span>
          </div>
          {onOpenVerifyEmail && (
            <button type="button" className="btn btn-primary btn-sm" onClick={onOpenVerifyEmail}>
              <MailCheck size={14} aria-hidden="true" /> Verify email now
            </button>
          )}
        </div>
      )}

      {/* Account Profile Header */}
      <div className="card bsg-account-hero">
        <div className="bsg-account-hero__top">
          <div className="bsg-account-id">
            <div className="bsg-avatar" aria-hidden="true">
              {initial}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h1 style={{ fontSize: "clamp(1.25rem, 2.2vw, 1.6rem)", fontWeight: 600, letterSpacing: "-0.02em" }}>
                  Account overview
                </h1>
                <span className={`badge ${user.isAdmin ? "badge-green" : "badge-sage"}`}>
                  {user.isAdmin ? "Administrator" : "Community reviewer"}
                </span>
                <span className={`badge ${isEmailUnverified ? "badge-amber" : "badge-green"}`}>
                  {isEmailUnverified ? "Email unverified" : "Email verified"}
                </span>
                <span className="badge badge-sage">
                  Rank {stats.rank || "#1"} · Level {level}
                </span>
              </div>
              <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)", marginTop: 4 }}>
                Signed in as <strong style={{ color: "var(--fg)" }}>{user.username}</strong>
              </p>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={loadStats}
              disabled={loading}
              aria-label="Refresh overview"
            >
              <RefreshCw size={14} className={loading ? "bsg-spin" : ""} aria-hidden="true" /> Refresh
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => (onOpenDictionary ? onOpenDictionary("Numbers") : onNavigate?.("learn"))}
            >
              <BookOpen size={14} aria-hidden="true" /> Review unverified signs
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => (onOpenStudio ? onOpenStudio({ word: "you" }) : onNavigate?.("studio"))}
            >
              <Sliders size={14} aria-hidden="true" /> Pose Studio
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => (onOpenTranslator ? onOpenTranslator() : onNavigate?.("translator"))}
            >
              <Languages size={14} aria-hidden="true" /> Open Translator
            </button>
            {user.isAdmin && onNavigate && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => onNavigate("admin")}
              >
                <Shield size={14} aria-hidden="true" /> Admin panel
              </button>
            )}
          </div>
        </div>

        <div className="bsg-progress-wrap">
          <div className="bsg-progress-meta">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--fg)" }}>
              <TrendingUp size={13} style={{ color: "var(--green-ink)" }} aria-hidden="true" />
              Level {level} progression
            </span>
            <span className="mono">
              {pointsInLevel} / 100 pts ({pointsRemaining} pts to Level {level + 1})
            </span>
          </div>
          <div className="bsg-progress-track" role="progressbar" aria-valuenow={levelProgressPct} aria-valuemin={0} aria-valuemax={100}>
            <div className="bsg-progress-fill" style={{ width: `${Math.max(levelProgressPct, points > 0 ? 4 : 0)}%` }} />
          </div>
        </div>
      </div>

      {/* 4-column Key Metrics */}
      <div className="bsg-stats">
        <TiltCard className="bsg-stat">
          <div className="bsg-stat__h">
            <span>Contribution points</span>
            <Award aria-hidden="true" />
          </div>
          <b>{points.toLocaleString()}</b>
          <small>10 pts per logged translation · 50 pts per sign review</small>
        </TiltCard>

        <TiltCard className="bsg-stat">
          <div className="bsg-stat__h">
            <span>Translations logged</span>
            <Activity aria-hidden="true" />
          </div>
          <b>{historyTotal.toLocaleString()}</b>
          <small>
            {historyModeCounts.t2s} text-to-sign · {historyModeCounts.s2t} sign-to-text
          </small>
        </TiltCard>

        <TiltCard className="bsg-stat">
          <div className="bsg-stat__h">
            <span>Sign reviews</span>
            <CheckCircle2 aria-hidden="true" />
          </div>
          <b>{Number(stats.donations || 0).toLocaleString()}</b>
          <small>
            {approvedCount} approved · {pendingCount} awaiting moderation
          </small>
        </TiltCard>

        <TiltCard className="bsg-stat">
          <div className="bsg-stat__h">
            <span>Saved bookmarks</span>
            <Bookmark aria-hidden="true" />
          </div>
          <b>{savedCount.toLocaleString()}</b>
          <small>Saved Filipino Sign Language dictionary cards</small>
        </TiltCard>
      </div>

      {/* Two-Column Activity & Verification Split */}
      <div className="bsg-dash-split">
        {/* Recent Translations */}
        <section className="card" style={{ overflow: "hidden" }} aria-label="Recent translations">
          <div
            style={{
              padding: "14px 18px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <h2 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>Recent translations</h2>
            <span className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
              {historyTotal} logged
            </span>
          </div>

          {recentTranslations.length === 0 ? (
            <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--fg-muted)" }}>
              <p style={{ fontSize: "var(--text-sm)", marginBottom: 14 }}>
                No translations saved to your account yet. Translate a phrase or sign to build your history log.
              </p>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => (onOpenTranslator ? onOpenTranslator({ text: "good morning", tab: "t2s" }) : onNavigate?.("translator"))}
              >
                Try sample phrase <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <>
              <div className="bsg-toolbar" aria-label="Filter recent translations">
                <div className="bsg-toolbar__search">
                  <Search size={13} aria-hidden="true" />
                  <input
                    type="text"
                    className="input"
                    placeholder="Filter phrases…"
                    aria-label="Filter recent translations"
                    value={histSearch}
                    onChange={(e) => {
                      setHistSearch(e.target.value);
                      setHistPage(1);
                    }}
                  />
                </div>
                <select
                  className="bsg-select"
                  aria-label="Filter translation direction"
                  value={histMode}
                  onChange={(e) => {
                    setHistMode(e.target.value as any);
                    setHistPage(1);
                  }}
                >
                  <option value="all">All modes</option>
                  <option value="t2s">Text → Sign</option>
                  <option value="s2t">Sign → Text</option>
                </select>
                <select
                  className="bsg-select"
                  aria-label="Sort translations"
                  value={histSort}
                  onChange={(e) => {
                    setHistSort(e.target.value as any);
                    setHistPage(1);
                  }}
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="az">Phrase A–Z</option>
                  <option value="za">Phrase Z–A</option>
                  <option value="mode">By direction</option>
                </select>
                <select
                  className="bsg-select"
                  aria-label="Translations per page"
                  style={{ minWidth: 86 }}
                  value={histLimit}
                  onChange={(e) => {
                    setHistLimit(Number(e.target.value));
                    setHistPage(1);
                  }}
                >
                  <option value={5}>5 / page</option>
                  <option value={8}>8 / page</option>
                  <option value={15}>15 / page</option>
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                </select>
              </div>

              {pagedHistory.rows.length === 0 ? (
                <div style={{ padding: "32px 20px", textAlign: "center", color: "var(--fg-muted)" }}>
                  <p style={{ fontSize: "var(--text-sm)", marginBottom: 10 }}>No translations match your filters.</p>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      setHistSearch("");
                      setHistMode("all");
                      setHistSort("newest");
                      setHistPage(1);
                    }}
                  >
                    Reset filters
                  </button>
                </div>
              ) : (
                <div className="scroll-x">
                  <table className="bsg-tbl">
                    <thead>
                      <tr>
                        <th>Phrase / Gloss</th>
                        <th>Direction</th>
                        <th>Logged</th>
                        <th style={{ textAlign: "right" }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedHistory.rows.map((entry: any, idx: number) => (
                        <tr key={`${entry.id || idx}-${entry.text}`}>
                          <td style={{ fontWeight: 500, maxWidth: 210, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {entry.text}
                          </td>
                          <td>
                            <span className={`badge ${entry.mode === "s2t" ? "badge-amber" : "badge-sage"}`}>
                              {entry.mode === "s2t" ? "Sign → Text" : "Text → Sign"}
                            </span>
                          </td>
                          <td className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
                            {formatDateLabel(entry.timestamp || entry.time)}
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() =>
                                onOpenTranslator
                                  ? onOpenTranslator({
                                      text: entry.mode === "s2t" ? "" : entry.text,
                                      tab: entry.mode === "s2t" ? "s2t" : "t2s",
                                    })
                                  : onNavigate?.("translator")
                              }
                            >
                              Open <ArrowRight size={13} aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <TablePaginationBar
                page={pagedHistory.page}
                totalPages={pagedHistory.totalPages}
                totalItems={pagedHistory.totalItems}
                startNum={pagedHistory.startNum}
                endNum={pagedHistory.endNum}
                onPageChange={setHistPage}
                label="entries"
              />
            </>
          )}
        </section>

        {/* Verification Submissions */}
        <section className="card" style={{ overflow: "hidden" }} aria-label="Verification submissions">
          <div
            style={{
              padding: "14px 18px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <h2 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>Sign verification submissions</h2>
            <span className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
              {feedbacks.length} total
            </span>
          </div>

          {feedbacks.length === 0 ? (
            <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--fg-muted)" }}>
              <p style={{ fontSize: "var(--text-sm)", marginBottom: 14 }}>
                No sign verifications submitted yet. Open unverified entries (such as the Numbers signs) in the Dictionary to submit a review.
              </p>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => (onOpenDictionary ? onOpenDictionary("Numbers") : onNavigate?.("learn"))}
              >
                Review Numbers signs <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <>
              <div className="bsg-toolbar" aria-label="Filter verification submissions">
                <div className="bsg-toolbar__search">
                  <Search size={13} aria-hidden="true" />
                  <input
                    type="text"
                    className="input"
                    placeholder="Filter terms or notes…"
                    aria-label="Filter verification submissions"
                    value={revSearch}
                    onChange={(e) => {
                      setRevSearch(e.target.value);
                      setRevPage(1);
                    }}
                  />
                </div>
                <select
                  className="bsg-select"
                  aria-label="Filter submission status"
                  value={revStatus}
                  onChange={(e) => {
                    setRevStatus(e.target.value as any);
                    setRevPage(1);
                  }}
                >
                  <option value="ALL">All statuses</option>
                  <option value="PENDING">Pending</option>
                  <option value="APPROVED">Approved</option>
                  <option value="REJECTED">Rejected</option>
                </select>
                <select
                  className="bsg-select"
                  aria-label="Filter assessment vote"
                  value={revVote}
                  onChange={(e) => {
                    setRevVote(e.target.value as any);
                    setRevPage(1);
                  }}
                >
                  <option value="all">All votes</option>
                  <option value="real">Authentic</option>
                  <option value="incorrect">Needs correction</option>
                </select>
                <select
                  className="bsg-select"
                  aria-label="Sort verification submissions"
                  value={revSort}
                  onChange={(e) => {
                    setRevSort(e.target.value as any);
                    setRevPage(1);
                  }}
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="az">Term A–Z</option>
                  <option value="za">Term Z–A</option>
                  <option value="status">By status</option>
                </select>
                <select
                  className="bsg-select"
                  aria-label="Submissions per page"
                  style={{ minWidth: 86 }}
                  value={revLimit}
                  onChange={(e) => {
                    setRevLimit(Number(e.target.value));
                    setRevPage(1);
                  }}
                >
                  <option value={5}>5 / page</option>
                  <option value={8}>8 / page</option>
                  <option value={15}>15 / page</option>
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                </select>
              </div>

              {pagedReviews.rows.length === 0 ? (
                <div style={{ padding: "32px 20px", textAlign: "center", color: "var(--fg-muted)" }}>
                  <p style={{ fontSize: "var(--text-sm)", marginBottom: 10 }}>No verification submissions match your filters.</p>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      setRevSearch("");
                      setRevStatus("ALL");
                      setRevVote("all");
                      setRevSort("newest");
                      setRevPage(1);
                    }}
                  >
                    Reset filters
                  </button>
                </div>
              ) : (
                <div className="scroll-x">
                  <table className="bsg-tbl">
                    <thead>
                      <tr>
                        <th>Term</th>
                        <th>Assessment</th>
                        <th>Moderation</th>
                        <th>Submitted</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedReviews.rows.map((f: any) => (
                        <tr key={f.id}>
                          <td style={{ fontWeight: 600 }} title={f.feedback || ""}>{f.word}</td>
                          <td>
                            <span className={`badge ${f.is_real ? "badge-green" : "badge-red"}`}>
                              {f.is_real ? "Authentic" : "Needs correction"}
                            </span>
                          </td>
                          <td>
                            <span
                              className={`badge ${
                                f.status === "APPROVED"
                                  ? "badge-green"
                                  : f.status === "REJECTED"
                                  ? "badge-red"
                                  : "badge-amber"
                              }`}
                            >
                              {f.status}
                            </span>
                          </td>
                          <td className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
                            {formatDateLabel(f.timestamp)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <TablePaginationBar
                page={pagedReviews.page}
                totalPages={pagedReviews.totalPages}
                totalItems={pagedReviews.totalItems}
                startNum={pagedReviews.startNum}
                endNum={pagedReviews.endNum}
                onPageChange={setRevPage}
                label="submissions"
              />
            </>
          )}
        </section>
      </div>

      {/* Animation Studio Edits */}
      <section className="card" style={{ overflow: "hidden" }} aria-label="Studio animation edits">
        <div
          style={{
            padding: "14px 18px",
            borderBottom: "1px solid var(--border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sliders size={16} style={{ color: "var(--green-ink)" }} aria-hidden="true" />
            <h2 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>3D Pose &amp; Sign Studio submissions</h2>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
              {Array.isArray(stats.studioEdits) ? stats.studioEdits.length : 0} edits · {stats.approvedStudioCount || 0} live
            </span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => (onOpenStudio ? onOpenStudio({ word: "you" }) : onNavigate?.("studio"))}
            >
              <Sliders size={13} aria-hidden="true" /> Edit a sign
            </button>
          </div>
        </div>
        {!Array.isArray(stats.studioEdits) || stats.studioEdits.length === 0 ? (
          <div style={{ padding: "28px 20px", textAlign: "center", color: "var(--fg-muted)" }}>
            <p style={{ fontSize: "var(--text-sm)", marginBottom: 12 }}>
              No 3D pose fixes submitted yet. Open Pose Studio to refine frames or record webcam clips for any word.
            </p>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => (onOpenStudio ? onOpenStudio({ word: "you" }) : onNavigate?.("studio"))}
            >
              Open 3D Pose Studio <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="scroll-x">
            <table className="bsg-tbl">
              <thead>
                <tr>
                  <th>Word</th>
                  <th>Dataset</th>
                  <th>Frames</th>
                  <th>Status</th>
                  <th>Notes</th>
                  <th style={{ textAlign: "right" }}>Open</th>
                </tr>
              </thead>
              <tbody>
                {stats.studioEdits.map((se: any) => (
                  <tr key={se.id}>
                    <td style={{ fontWeight: 600 }}>{se.word}</td>
                    <td className="mono">{String(se.lang || "fsl").toUpperCase()}</td>
                    <td className="mono">{se.frame_count}</td>
                    <td>
                      <span
                        className={`badge ${
                          se.status === "APPROVED"
                            ? "badge-green"
                            : se.status === "REJECTED"
                            ? "badge-red"
                            : "badge-amber"
                        }`}
                      >
                        {se.status}
                      </span>
                    </td>
                    <td style={{ color: "var(--fg-muted)", maxWidth: 260 }}>
                      {se.review_notes || se.notes || "—"}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {onOpenStudio && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => onOpenStudio({ editId: se.id })}
                        >
                          Open <ArrowRight size={13} aria-hidden="true" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Account Security: Password & Recovery Key */}
      <div className="bsg-dash-split">
        <section className="card" style={{ padding: 20, display: "grid", gap: 14 }} aria-label="Change password">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Lock size={16} style={{ color: "var(--green-ink)" }} aria-hidden="true" />
              <h2 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>Change password</h2>
            </div>
            <span className="mono" style={{ fontSize: 11, color: "var(--fg-muted)" }}>
              Account security
            </span>
          </div>

          {isEmailUnverified ? (
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 8,
                border: "1px solid color-mix(in srgb, var(--amber) 38%, transparent)",
                background: "var(--amber-soft)",
                fontSize: "var(--text-xs)",
                lineHeight: 1.5,
                display: "grid",
                gap: 8,
              }}
            >
              <strong style={{ color: "var(--amber)" }}>Disabled until email is verified</strong>
              <span>Verify your email address first before changing your password or using Forgot Password.</span>
              {onOpenVerifyEmail && (
                <button type="button" className="btn btn-outline btn-sm" style={{ justifySelf: "start" }} onClick={onOpenVerifyEmail}>
                  Verify email now
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={handleChangePassword} style={{ display: "grid", gap: 10 }}>
              <div>
                <label className="bsg-label" htmlFor="dash-cur-pw">
                  Current password
                </label>
                <input
                  id="dash-cur-pw"
                  type="password"
                  autoComplete="current-password"
                  className="input"
                  value={curPw}
                  onChange={(e) => setCurPw(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div>
                  <label className="bsg-label" htmlFor="dash-new-pw">
                    New password
                  </label>
                  <input
                    id="dash-new-pw"
                    type="password"
                    autoComplete="new-password"
                    className="input"
                    placeholder="6+ characters"
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                    minLength={6}
                    required
                  />
                </div>
                <div>
                  <label className="bsg-label" htmlFor="dash-confirm-pw">
                    Confirm new
                  </label>
                  <input
                    id="dash-confirm-pw"
                    type="password"
                    autoComplete="new-password"
                    className="input"
                    placeholder="Repeat password"
                    value={confirmPw}
                    onChange={(e) => setConfirmPw(e.target.value)}
                    minLength={6}
                    required
                  />
                </div>
              </div>

              <button type="submit" className="btn btn-outline btn-sm" style={{ justifySelf: "start", marginTop: 4 }} disabled={pwSaving}>
                {pwSaving ? "Updating…" : "Update password"}
              </button>
            </form>
          )}
        </section>

        <section className="card" style={{ padding: 20, display: "grid", gap: 14 }} aria-label="Recovery key">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <KeyRound size={16} style={{ color: "var(--green-ink)" }} aria-hidden="true" />
              <h2 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>One-time recovery key</h2>
            </div>
            <span className={`badge ${stats.hasRecoveryKey ? "badge-green" : "badge-amber"}`}>
              {stats.hasRecoveryKey ? "Key configured" : "Not configured"}
            </span>
          </div>

          <p style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)", lineHeight: 1.5 }}>
            {stats.hasRecoveryKey
              ? "Your account has an active recovery key stored as a one-way hash. Rotating it generates a fresh key and invalidates the previous one."
              : "This account does not have a backup recovery key yet. Enter your current password to generate one so you can reset your password without email."}
          </p>

          {newRecoveryKey && (
            <div
              className="mono"
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                border: "1px solid color-mix(in srgb, var(--green) 35%, transparent)",
                background: "var(--green-soft)",
                color: "var(--green-ink)",
                fontSize: 14,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <span>{newRecoveryKey}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={copyNewRecoveryKey}>
                {copiedRecKey ? <Check size={13} /> : <Copy size={13} />}
                {copiedRecKey ? "Copied" : "Copy"}
              </button>
            </div>
          )}

          {isEmailUnverified ? (
            <div
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                border: "1px solid color-mix(in srgb, var(--amber) 38%, transparent)",
                background: "var(--amber-soft)",
                fontSize: "var(--text-xs)",
                color: "var(--amber)",
              }}
            >
              Verify your email address first before rotating or downloading a recovery key.
            </div>
          ) : (
            <form onSubmit={handleGenerateRecoveryKey} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <div style={{ flex: "1 1 180px" }}>
                <label className="bsg-label" htmlFor="dash-key-pw">
                  Confirm password
                </label>
                <input
                  id="dash-key-pw"
                  type="password"
                  autoComplete="current-password"
                  className="input"
                  placeholder="Current password"
                  value={keyPw}
                  onChange={(e) => setKeyPw(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ height: 38 }} disabled={keyGenerating}>
                {keyGenerating ? "Generating…" : stats.hasRecoveryKey ? "Rotate recovery key" : "Generate recovery key"}
              </button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
};

export default DashboardPage;
