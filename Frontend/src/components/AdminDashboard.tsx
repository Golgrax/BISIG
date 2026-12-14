import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  RefreshCw,
  Search,
  Shield,
  ShieldOff,
  Sliders,
  Users,
  Video,
  X,
} from "lucide-react";
import { TiltCard } from "./TiltCard";
import { useToast } from "./Toast";
import { TablePaginationBar, paginateList } from "./TableControls";
import type { PageId } from "./Navbar";

const LOCAL_API = "/api";

type AdminTab = "queue" | "studio" | "corpus" | "users" | "log";

interface AdminDashboardProps {
  user?: any;
  onNavigate?: (page: PageId) => void;
  onOpenStudioEdit?: (editId: number) => void;
}

const formatDateTime = (raw?: string) => {
  if (!raw) return "—";
  const parsed = new Date(raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const AdminDashboard: React.FC<AdminDashboardProps> = ({ user, onNavigate, onOpenStudioEdit }) => {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<AdminTab>("queue");
  const [overview, setOverview] = useState<any>({
    summary: {
      pendingCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      studioPendingCount: 0,
      pendingResetsCount: 0,
      totalUsers: 0,
      adminUsers: 0,
      totalTranslations: 0,
      verifiedCount: 0,
      totalDictionaryCount: 9814,
      unverifiedCount: 0,
    },
    pending: [],
    recentModerated: [],
    users: [],
    unverifiedTerms: [],
    passwordResets: [],
    studioEdits: [],
  });
  const [loading, setLoading] = useState(true);
  const [previewWord, setPreviewWord] = useState<string | null>(null);
  const [revokeWordInput, setRevokeWordInput] = useState("");
  const [issuedReset, setIssuedReset] = useState<{ username: string; code: string; expiresInMinutes: number } | null>(null);
  const [copiedResetCode, setCopiedResetCode] = useState(false);

  // Queue filters / sort / limit
  const [queueSearch, setQueueSearch] = useState("");
  const [queueVote, setQueueVote] = useState<"all" | "real" | "incorrect">("all");
  const [queueSort, setQueueSort] = useState<"newest" | "oldest" | "term-az" | "user-az">("newest");
  const [queueLimit, setQueueLimit] = useState<number>(10);
  const [queuePage, setQueuePage] = useState<number>(1);

  // Corpus filters / sort / limit
  const [corpusSearch, setCorpusSearch] = useState("");
  const [corpusCategory, setCorpusCategory] = useState("All");
  const [corpusSort, setCorpusSort] = useState<"az" | "za" | "category">("az");
  const [corpusLimit, setCorpusLimit] = useState<number>(25);
  const [corpusPage, setCorpusPage] = useState<number>(1);

  // Accounts filters / sort / limit
  const [userSearch, setUserSearch] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState<"all" | "admin" | "standard">("all");
  const [userActivityFilter, setUserActivityFilter] = useState<"all" | "active" | "inactive" | "no-key" | "unverified">("all");
  const [userSort, setUserSort] = useState<"points-desc" | "points-asc" | "trans-desc" | "rev-desc" | "az" | "id-desc">("points-desc");
  const [userLimit, setUserLimit] = useState<number>(10);
  const [userPage, setUserPage] = useState<number>(1);

  // Moderation log filters / sort / limit
  const [logSearch, setLogSearch] = useState("");
  const [logDecision, setLogDecision] = useState<"all" | "APPROVED" | "REJECTED">("all");
  const [logVote, setLogVote] = useState<"all" | "real" | "incorrect">("all");
  const [logSort, setLogSort] = useState<"newest" | "oldest" | "term-az" | "user-az">("newest");
  const [logLimit, setLogLimit] = useState<number>(10);
  const [logPage, setLogPage] = useState<number>(1);

  const userId = user?.userId || user?.id;

  const loadOverview = useCallback(async () => {
    if (!userId || !user?.isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${LOCAL_API}/admin/overview?adminUserId=${encodeURIComponent(String(userId))}`, {
        headers: { "x-user-id": String(userId) },
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setOverview(data);
      } else {
        toast.error(data?.message || "Failed to load admin overview.");
      }
    } catch {
      toast.error("Failed to reach admin service.");
    } finally {
      setLoading(false);
    }
  }, [userId, user?.isAdmin, toast]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleReviewStudioEdit = async (id: number, word: string, action: "APPROVE" | "REJECT") => {
    try {
      const res = await fetch(`${LOCAL_API}/studio/review`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(userId ? { "x-user-id": String(userId) } : {}),
        },
        body: JSON.stringify({ id, action, adminUserId: userId }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        toast.success(
          action === "APPROVE"
            ? `Approved & pushed live override for "${word}".`
            : `Rejected animation submission #${id} for "${word}".`,
        );
        await loadOverview();
      } else {
        toast.error(data?.message || "Studio review failed.");
      }
    } catch {
      toast.error("Studio review failed.");
    }
  };

  const handleAction = async (id: number, word: string, action: "APPROVE" | "REJECT") => {
    try {
      const res = await fetch(`${LOCAL_API}/admin/action`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(userId ? { "x-user-id": String(userId) } : {}),
        },
        body: JSON.stringify({ id, word, action, adminUserId: userId }),
      });
      const data = await res.json();
      if (data?.success) {
        toast.success(
          action === "APPROVE" ? `Verified and published "${word}".` : `Rejected submission for "${word}".`,
        );
        await loadOverview();
      } else {
        toast.error("Moderation update failed.");
      }
    } catch {
      toast.error("Moderation update failed.");
    }
  };

  const handleToggleVerified = async (word: string, verified: boolean) => {
    const clean = word.trim();
    if (!clean) return;
    try {
      const res = await fetch(`${LOCAL_API}/admin/toggle-verified`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": String(userId),
        },
        body: JSON.stringify({ adminUserId: userId, word: clean, verified }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        toast.success(verified ? `Marked "${clean}" verified.` : `Moved "${clean}" back to unverified.`);
        if (!verified) setRevokeWordInput("");
        await loadOverview();
      } else {
        toast.error(data?.message || "Failed to update verification status.");
      }
    } catch {
      toast.error("Failed to update verification status.");
    }
  };

  const handleToggleRole = async (targetUserId: number, username: string, makeAdmin: boolean) => {
    try {
      const res = await fetch(`${LOCAL_API}/admin/toggle-role`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": String(userId),
        },
        body: JSON.stringify({ adminUserId: userId, targetUserId, isAdmin: makeAdmin }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        toast.success(
          makeAdmin ? `Granted admin access to ${username}.` : `Removed admin access from ${username}.`,
        );
        await loadOverview();
      } else {
        toast.error(data?.message || "Could not update user role.");
      }
    } catch {
      toast.error("Could not update user role.");
    }
  };

  const handleAdminVerifyUser = async (targetUserId: number, username: string) => {
    try {
      const res = await fetch(`${LOCAL_API}/admin/verify-user`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": String(userId),
        },
        body: JSON.stringify({ adminUserId: userId, targetUserId }),
      });
      if (res.ok) {
        toast.success(`Verified email for ${username}.`);
        await loadOverview();
      } else {
        toast.error("Could not verify user.");
      }
    } catch {
      toast.error("Could not verify user.");
    }
  };

  const handleIssueResetCode = async (targetUserId: number) => {
    try {
      const res = await fetch(`${LOCAL_API}/admin/issue-reset-code`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": String(userId),
        },
        body: JSON.stringify({ adminUserId: userId, targetUserId }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setIssuedReset({
          username: data.username,
          code: data.code,
          expiresInMinutes: data.expiresInMinutes || 15,
        });
        setCopiedResetCode(false);
        toast.success(`Issued 15-minute reset code for ${data.username}.`);
        await loadOverview();
      } else {
        toast.error(data?.message || "Could not issue reset code.");
      }
    } catch {
      toast.error("Could not issue reset code.");
    }
  };

  const handleDismissReset = async (resetId: number) => {
    try {
      const res = await fetch(`${LOCAL_API}/admin/dismiss-reset`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": String(userId),
        },
        body: JSON.stringify({ adminUserId: userId, resetId }),
      });
      if (res.ok) await loadOverview();
    } catch {
      /* ignore */
    }
  };

  const copyIssuedResetCode = async () => {
    if (!issuedReset) return;
    try {
      await navigator.clipboard.writeText(issuedReset.code);
      setCopiedResetCode(true);
      toast.success("Reset code copied.");
      window.setTimeout(() => setCopiedResetCode(false), 1800);
    } catch {
      toast.error("Could not copy reset code.");
    }
  };

  const unverifiedCategories = useMemo(() => {
    const cats = new Set<string>(
      (overview.unverifiedTerms || []).map((t: any) => t.category || "General"),
    );
    return ["All", ...Array.from(cats).sort()];
  }, [overview.unverifiedTerms]);

  const filteredQueue = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    const list = (overview.pending || []).filter((item: any) => {
      const voteOk = queueVote === "all" || (queueVote === "real" ? !!item.is_real : !item.is_real);
      const qOk =
        !q ||
        String(item.word || "").toLowerCase().includes(q) ||
        String(item.username || "").toLowerCase().includes(q) ||
        String(item.feedback || "").toLowerCase().includes(q);
      return voteOk && qOk;
    });
    const sorted = [...list];
    if (queueSort === "oldest") sorted.reverse();
    else if (queueSort === "term-az") sorted.sort((a, b) => String(a.word || "").localeCompare(String(b.word || "")));
    else if (queueSort === "user-az") sorted.sort((a, b) => String(a.username || "").localeCompare(String(b.username || "")));
    return sorted;
  }, [overview.pending, queueSearch, queueVote, queueSort]);

  const pagedQueue = useMemo(
    () => paginateList(filteredQueue, queuePage, queueLimit),
    [filteredQueue, queuePage, queueLimit],
  );

  const filteredUnverified = useMemo(() => {
    const q = corpusSearch.trim().toLowerCase();
    const list = (overview.unverifiedTerms || []).filter((item: any) => {
      const catOk = corpusCategory === "All" || item.category === corpusCategory;
      const searchOk = !q || item.word.toLowerCase().includes(q);
      return catOk && searchOk;
    });
    const sorted = [...list];
    if (corpusSort === "az") sorted.sort((a, b) => String(a.word || "").localeCompare(String(b.word || "")));
    else if (corpusSort === "za") sorted.sort((a, b) => String(b.word || "").localeCompare(String(a.word || "")));
    else if (corpusSort === "category") {
      sorted.sort(
        (a, b) =>
          String(a.category || "").localeCompare(String(b.category || "")) ||
          String(a.word || "").localeCompare(String(b.word || "")),
      );
    }
    return sorted;
  }, [overview.unverifiedTerms, corpusSearch, corpusCategory, corpusSort]);

  const pagedUnverified = useMemo(
    () => paginateList(filteredUnverified, corpusPage, corpusLimit),
    [filteredUnverified, corpusPage, corpusLimit],
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    const list = (overview.users || []).filter((u: any) => {
      const roleOk =
        userRoleFilter === "all" || (userRoleFilter === "admin" ? !!u.is_admin : !u.is_admin);
      const actOk =
        userActivityFilter === "all" ||
        (userActivityFilter === "active"
          ? u.history_count > 0 || u.verify_count > 0
          : userActivityFilter === "inactive"
          ? u.history_count === 0 && u.verify_count === 0
          : userActivityFilter === "unverified"
          ? !u.email_verified
          : !u.has_recovery_key);
      const qOk = !q || String(u.username || "").toLowerCase().includes(q);
      return roleOk && actOk && qOk;
    });
    const sorted = [...list];
    if (userSort === "points-asc") sorted.sort((a, b) => a.points - b.points || a.id - b.id);
    else if (userSort === "trans-desc") sorted.sort((a, b) => b.history_count - a.history_count || b.points - a.points);
    else if (userSort === "rev-desc") sorted.sort((a, b) => b.verify_count - a.verify_count || b.points - a.points);
    else if (userSort === "az") sorted.sort((a, b) => String(a.username || "").localeCompare(String(b.username || "")));
    else if (userSort === "id-desc") sorted.sort((a, b) => b.id - a.id);
    return sorted;
  }, [overview.users, userSearch, userRoleFilter, userActivityFilter, userSort]);

  const pagedUsers = useMemo(
    () => paginateList(filteredUsers, userPage, userLimit),
    [filteredUsers, userPage, userLimit],
  );

  const filteredLog = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    const list = (overview.recentModerated || []).filter((item: any) => {
      const decOk = logDecision === "all" || item.status === logDecision;
      const voteOk = logVote === "all" || (logVote === "real" ? !!item.is_real : !item.is_real);
      const qOk =
        !q ||
        String(item.word || "").toLowerCase().includes(q) ||
        String(item.username || "").toLowerCase().includes(q) ||
        String(item.feedback || "").toLowerCase().includes(q);
      return decOk && voteOk && qOk;
    });
    const sorted = [...list];
    if (logSort === "oldest") sorted.reverse();
    else if (logSort === "term-az") sorted.sort((a, b) => String(a.word || "").localeCompare(String(b.word || "")));
    else if (logSort === "user-az") sorted.sort((a, b) => String(a.username || "").localeCompare(String(b.username || "")));
    return sorted;
  }, [overview.recentModerated, logSearch, logDecision, logVote, logSort]);

  const pagedLog = useMemo(
    () => paginateList(filteredLog, logPage, logLimit),
    [filteredLog, logPage, logLimit],
  );

  if (!user?.isAdmin) {
    return (
      <div className="bsg-container bisig-page">
        <div className="card" style={{ padding: "48px 24px", textAlign: "center", maxWidth: 540, margin: "24px auto" }}>
          <h1 style={{ fontSize: "var(--text-xl)", fontWeight: 600, marginBottom: 8 }}>
            Administrator access required
          </h1>
          <p style={{ color: "var(--fg-muted)", fontSize: "var(--text-sm)", marginBottom: 20 }}>
            Sign in with an administrator account to review sign verifications, manage corpus status, and assign roles.
          </p>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => onNavigate?.(user ? "dashboard" : "home")}
          >
            {user ? "Return to Dashboard" : "Return Home"}
          </button>
        </div>
      </div>
    );
  }

  const { summary, pending, recentModerated, users, passwordResets = [] } = overview;

  return (
    <div className="bsg-container bisig-page" style={{ display: "grid", gap: 20 }}>
      {/* Header */}
      <div className="bsg-page-h" style={{ marginBottom: 0 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h1>Moderation &amp; Admin</h1>
            <span className={`badge ${summary.pendingCount > 0 ? "badge-amber" : "badge-green"}`}>
              {summary.pendingCount} pending
            </span>
          </div>
          <p>
            Review community verification feedback, inspect unverified dictionary terms, and manage account permissions.
          </p>
        </div>

        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={loadOverview}
          disabled={loading}
        >
          <RefreshCw size={14} className={loading ? "bsg-spin" : ""} aria-hidden="true" /> Refresh
        </button>
      </div>

      {/* 4 Summary Metric Cards */}
      <div className="bsg-stats">
        <TiltCard className="bsg-stat">
          <div className="bsg-stat__h">
            <span>Pending queue</span>
            <Clock aria-hidden="true" />
          </div>
          <b>{Number(summary.pendingCount || 0).toLocaleString()}</b>
          <small>
            {summary.approvedCount} approved · {summary.rejectedCount} rejected to date
          </small>
        </TiltCard>

        <TiltCard className="bsg-stat">
          <div className="bsg-stat__h">
            <span>Unverified signs</span>
            <AlertCircle aria-hidden="true" />
          </div>
          <b>{Number(summary.unverifiedCount || 0).toLocaleString()}</b>
          <small>
            {Number(summary.verifiedCount || 0).toLocaleString()} of{" "}
            {Number(summary.totalDictionaryCount || 0).toLocaleString()} terms verified
          </small>
        </TiltCard>

        <TiltCard className="bsg-stat">
          <div className="bsg-stat__h">
            <span>Logged translations</span>
            <Activity aria-hidden="true" />
          </div>
          <b>{Number(summary.totalTranslations || 0).toLocaleString()}</b>
          <small>Total phrases and signs stored across sessions</small>
        </TiltCard>

        <TiltCard className="bsg-stat">
          <div className="bsg-stat__h">
            <span>Registered accounts</span>
            <Users aria-hidden="true" />
          </div>
          <b>{Number(summary.totalUsers || 0).toLocaleString()}</b>
          <small>
            {summary.adminUsers} admin · {Math.max(0, (summary.totalUsers || 0) - (summary.adminUsers || 0))} standard
          </small>
        </TiltCard>
      </div>

      {/* Workspace Tabs */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div className="bsg-seg" role="tablist" aria-label="Admin sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "queue"}
            aria-pressed={activeTab === "queue"}
            onClick={() => setActiveTab("queue")}
          >
            Moderation queue ({pending.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "studio"}
            aria-pressed={activeTab === "studio"}
            onClick={() => setActiveTab("studio")}
          >
            Studio Edits ({summary.studioPendingCount || 0})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "corpus"}
            aria-pressed={activeTab === "corpus"}
            onClick={() => setActiveTab("corpus")}
          >
            Unverified corpus ({summary.unverifiedCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "users"}
            aria-pressed={activeTab === "users"}
            onClick={() => setActiveTab("users")}
          >
            Accounts ({users.length}){summary.pendingResetsCount > 0 ? ` · ${summary.pendingResetsCount} reset` : ""}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "log"}
            aria-pressed={activeTab === "log"}
            onClick={() => setActiveTab("log")}
          >
            Moderation log ({recentModerated.length})
          </button>
        </div>

        <span className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
          Admin session: {user.username}
        </span>
      </div>

      {/* Tab 1: Moderation Queue */}
      {activeTab === "queue" && (
        loading ? (
          <div className="card" style={{ padding: 48, textAlign: "center", color: "var(--fg-muted)" }}>
            Loading submissions…
          </div>
        ) : pending.length === 0 ? (
          <div className="card" style={{ padding: "48px 24px", textAlign: "center", color: "var(--fg-muted)" }}>
            <CheckCircle2 size={28} style={{ color: "var(--green-ink)", margin: "0 auto 10px" }} aria-hidden="true" />
            <p style={{ fontSize: "var(--text-base)", fontWeight: 500, color: "var(--fg)" }}>
              No pending verification submissions
            </p>
            <p style={{ fontSize: "var(--text-sm)", marginTop: 4, marginBottom: 16 }}>
              Community reviews of unverified dictionary signs will appear here for approval or rejection.
            </p>
            {summary.unverifiedCount > 0 && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setActiveTab("corpus")}
              >
                Inspect {summary.unverifiedCount} unverified signs
              </button>
            )}
          </div>
        ) : (
          <div className="card" style={{ overflow: "hidden" }}>
            <div className="bsg-toolbar" aria-label="Filter moderation queue">
              <div className="bsg-toolbar__search">
                <Search size={13} aria-hidden="true" />
                <input
                  type="text"
                  className="input"
                  placeholder="Search term, submitter, or notes…"
                  value={queueSearch}
                  onChange={(e) => {
                    setQueueSearch(e.target.value);
                    setQueuePage(1);
                  }}
                />
              </div>
              <select
                className="bsg-select"
                aria-label="Filter queue vote"
                value={queueVote}
                onChange={(e) => {
                  setQueueVote(e.target.value as any);
                  setQueuePage(1);
                }}
              >
                <option value="all">All votes</option>
                <option value="real">Authentic only</option>
                <option value="incorrect">Needs correction</option>
              </select>
              <select
                className="bsg-select"
                aria-label="Sort moderation queue"
                value={queueSort}
                onChange={(e) => {
                  setQueueSort(e.target.value as any);
                  setQueuePage(1);
                }}
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="term-az">Term A–Z</option>
                <option value="user-az">Submitter A–Z</option>
              </select>
              <select
                className="bsg-select"
                aria-label="Queue page limit"
                style={{ minWidth: 92 }}
                value={queueLimit}
                onChange={(e) => {
                  setQueueLimit(Number(e.target.value));
                  setQueuePage(1);
                }}
              >
                <option value={10}>10 / page</option>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            {pagedQueue.rows.length === 0 ? (
              <div style={{ padding: 40, textAlign: "center", color: "var(--fg-muted)" }}>
                <p style={{ fontSize: "var(--text-sm)", marginBottom: 10 }}>No queue items match your filters.</p>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setQueueSearch("");
                    setQueueVote("all");
                    setQueueSort("newest");
                    setQueuePage(1);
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
                      <th>Sign term</th>
                      <th>Submitted by</th>
                      <th>Vote</th>
                      <th>Reviewer notes</th>
                      <th>Clip</th>
                      <th style={{ textAlign: "right" }}>Decision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedQueue.rows.map((item: any) => (
                      <tr key={item.id}>
                        <td style={{ fontWeight: 600 }}>{item.word}</td>
                        <td>{item.username}</td>
                        <td>
                          <span className={`badge ${item.is_real ? "badge-green" : "badge-red"}`}>
                            {item.is_real ? "Authentic" : "Needs correction"}
                          </span>
                        </td>
                        <td style={{ color: "var(--fg-muted)", maxWidth: 280 }}>
                          {item.feedback || "No additional notes"}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setPreviewWord(item.word)}
                          >
                            <Video size={14} aria-hidden="true" /> Preview
                          </button>
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => handleAction(item.id, item.word, "APPROVE")}
                            >
                              <Check size={14} aria-hidden="true" /> Approve
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => handleAction(item.id, item.word, "REJECT")}
                            >
                              <X size={14} aria-hidden="true" /> Reject
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <TablePaginationBar
              page={pagedQueue.page}
              totalPages={pagedQueue.totalPages}
              totalItems={pagedQueue.totalItems}
              startNum={pagedQueue.startNum}
              endNum={pagedQueue.endNum}
              onPageChange={setQueuePage}
              label="submissions"
            />
          </div>
        )
      )}

      {/* Tab 2: Unverified Corpus + Unverify Tool */}
      {activeTab === "corpus" && (
        <div style={{ display: "grid", gap: 16 }}>
          <div
            className="card"
            style={{
              padding: 16,
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", flex: "1 1 360px" }}>
              <div style={{ position: "relative", width: 220, maxWidth: "100%" }}>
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
                  type="text"
                  className="input"
                  placeholder="Filter unverified signs…"
                  style={{ paddingLeft: 34 }}
                  value={corpusSearch}
                  onChange={(e) => {
                    setCorpusSearch(e.target.value);
                    setCorpusPage(1);
                  }}
                />
              </div>

              <select
                className="bsg-select"
                style={{ width: "auto", minWidth: 120 }}
                value={corpusCategory}
                onChange={(e) => {
                  setCorpusCategory(e.target.value);
                  setCorpusPage(1);
                }}
                aria-label="Filter unverified category"
              >
                {unverifiedCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <select
                className="bsg-select"
                style={{ width: "auto", minWidth: 118 }}
                value={corpusSort}
                onChange={(e) => {
                  setCorpusSort(e.target.value as any);
                  setCorpusPage(1);
                }}
                aria-label="Sort unverified terms"
              >
                <option value="az">Term A–Z</option>
                <option value="za">Term Z–A</option>
                <option value="category">By category</option>
              </select>

              <select
                className="bsg-select"
                style={{ width: "auto", minWidth: 96 }}
                value={corpusLimit}
                onChange={(e) => {
                  setCorpusLimit(Number(e.target.value));
                  setCorpusPage(1);
                }}
                aria-label="Unverified rows per page"
              >
                <option value={10}>10 / page</option>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            <form
              style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
              onSubmit={(e) => {
                e.preventDefault();
                if (revokeWordInput.trim()) handleToggleVerified(revokeWordInput, false);
              }}
            >
              <input
                type="text"
                className="input"
                placeholder="Mark sign unverified by term…"
                style={{ width: 210 }}
                value={revokeWordInput}
                onChange={(e) => setRevokeWordInput(e.target.value)}
              />
              <button type="submit" className="btn btn-outline btn-sm">
                Unverify term
              </button>
            </form>
          </div>

          <div className="card" style={{ overflow: "hidden" }}>
            {pagedUnverified.rows.length === 0 ? (
              <div style={{ padding: 40, textAlign: "center", color: "var(--fg-muted)" }}>
                All signs matching this filter are currently marked verified.
              </div>
            ) : (
              <div className="scroll-x">
                <table className="bsg-tbl">
                  <thead>
                    <tr>
                      <th>Term</th>
                      <th>Category</th>
                      <th>Status</th>
                      <th>Clip</th>
                      <th style={{ textAlign: "right" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedUnverified.rows.map((item: any) => (
                      <tr key={`${item.id}-${item.word}`}>
                        <td style={{ fontWeight: 600 }}>{item.word}</td>
                        <td>
                          <span className="badge badge-sage">{item.category}</span>
                        </td>
                        <td>
                          <span className="badge badge-amber">Pending verification</span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setPreviewWord(item.word)}
                          >
                            <Video size={14} aria-hidden="true" /> Preview
                          </button>
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => handleToggleVerified(item.word, true)}
                          >
                            <Check size={14} aria-hidden="true" /> Verify now
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <TablePaginationBar
              page={pagedUnverified.page}
              totalPages={pagedUnverified.totalPages}
              totalItems={pagedUnverified.totalItems}
              startNum={pagedUnverified.startNum}
              endNum={pagedUnverified.endNum}
              onPageChange={setCorpusPage}
              label="unverified signs"
            />
          </div>
        </div>
      )}

      {/* Tab 3: Accounts & Roles + Password Resets */}
      {activeTab === "users" && (
        <div style={{ display: "grid", gap: 16 }}>
          {issuedReset && (
            <div
              className="card"
              role="status"
              style={{
                padding: 16,
                borderColor: "color-mix(in srgb, var(--green) 40%, transparent)",
                background: "var(--green-soft)",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div style={{ display: "grid", gap: 4 }}>
                <strong style={{ color: "var(--green-ink)", fontSize: "var(--text-sm)" }}>
                  1-time reset code for {issuedReset.username}
                </strong>
                <span style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)" }}>
                  Share this code with the user to enter in Forgot password → Email / Admin code (valid {issuedReset.expiresInMinutes} min).
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  className="mono"
                  style={{
                    padding: "6px 12px",
                    borderRadius: 8,
                    background: "var(--card)",
                    border: "1px solid var(--border)",
                    fontSize: 16,
                    fontWeight: 700,
                    letterSpacing: "0.08em",
                    color: "var(--fg)",
                  }}
                >
                  {issuedReset.code}
                </span>
                <button type="button" className="btn btn-outline btn-sm" onClick={copyIssuedResetCode}>
                  {copiedResetCode ? <Check size={14} /> : <Copy size={14} />}
                  {copiedResetCode ? "Copied" : "Copy"}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" aria-label="Dismiss code notice" onClick={() => setIssuedReset(null)}>
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          {passwordResets.length > 0 && (
            <div className="card scroll-x">
              <div
                style={{
                  padding: "12px 16px",
                  borderBottom: "1px solid var(--border)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <strong style={{ fontSize: "var(--text-sm)" }}>Password reset requests</strong>
                <span className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
                  {passwordResets.length} active
                </span>
              </div>
              <table className="bsg-tbl">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Channel</th>
                    <th>Status</th>
                    <th>Expires</th>
                    <th style={{ textAlign: "right" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {passwordResets.map((req: any) => (
                    <tr key={req.id}>
                      <td style={{ fontWeight: 600 }}>{req.username}</td>
                      <td>
                        <span className="badge badge-sage">{req.channel}</span>
                      </td>
                      <td>
                        <span className={`badge ${req.status === "PENDING" ? "badge-amber" : "badge-green"}`}>
                          {req.status}
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
                        {formatDateTime(req.expires_at)}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handleIssueResetCode(req.user_id)}
                          >
                            <KeyRound size={13} aria-hidden="true" /> Issue reset code
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => handleDismissReset(req.id)}
                          >
                            Dismiss
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="card" style={{ overflow: "hidden" }}>
            <div className="bsg-toolbar" aria-label="Filter registered accounts">
              <div className="bsg-toolbar__search">
                <Search size={13} aria-hidden="true" />
                <input
                  type="text"
                  className="input"
                  placeholder="Search account email…"
                  value={userSearch}
                  onChange={(e) => {
                    setUserSearch(e.target.value);
                    setUserPage(1);
                  }}
                />
              </div>
              <select
                className="bsg-select"
                aria-label="Filter account role"
                value={userRoleFilter}
                onChange={(e) => {
                  setUserRoleFilter(e.target.value as any);
                  setUserPage(1);
                }}
              >
                <option value="all">All roles</option>
                <option value="admin">Admin only</option>
                <option value="standard">Standard only</option>
              </select>
              <select
                className="bsg-select"
                aria-label="Filter account activity or security"
                value={userActivityFilter}
                onChange={(e) => {
                  setUserActivityFilter(e.target.value as any);
                  setUserPage(1);
                }}
              >
                <option value="all">All status</option>
                <option value="unverified">Unverified email</option>
                <option value="active">Active contributors</option>
                <option value="inactive">Zero activity</option>
                <option value="no-key">Missing recovery key</option>
              </select>
              <select
                className="bsg-select"
                aria-label="Sort accounts"
                value={userSort}
                onChange={(e) => {
                  setUserSort(e.target.value as any);
                  setUserPage(1);
                }}
              >
                <option value="points-desc">Points: High to Low</option>
                <option value="points-asc">Points: Low to High</option>
                <option value="trans-desc">Most translations</option>
                <option value="rev-desc">Most sign reviews</option>
                <option value="az">Account A–Z</option>
                <option value="id-desc">Newest joined</option>
              </select>
              <select
                className="bsg-select"
                aria-label="Accounts per page"
                style={{ minWidth: 92 }}
                value={userLimit}
                onChange={(e) => {
                  setUserLimit(Number(e.target.value));
                  setUserPage(1);
                }}
              >
                <option value={10}>10 / page</option>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            {pagedUsers.rows.length === 0 ? (
              <div style={{ padding: 40, textAlign: "center", color: "var(--fg-muted)" }}>
                <p style={{ fontSize: "var(--text-sm)", marginBottom: 10 }}>No accounts match your filters.</p>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setUserSearch("");
                    setUserRoleFilter("all");
                    setUserActivityFilter("all");
                    setUserSort("points-desc");
                    setUserPage(1);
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
                      <th>Account</th>
                      <th>Role</th>
                      <th>Translations</th>
                      <th>Sign reviews</th>
                      <th>Points</th>
                      <th style={{ textAlign: "right" }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedUsers.rows.map((u: any) => {
                      const isSelf = Number(u.id) === Number(userId);
                      return (
                        <tr key={u.id}>
                          <td style={{ fontWeight: 600 }}>
                            {u.username}
                            {isSelf && (
                              <span className="mono" style={{ fontSize: 11, color: "var(--fg-muted)", marginLeft: 8 }}>
                                (you)
                              </span>
                            )}
                          </td>
                          <td>
                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                              <span className={`badge ${u.is_admin ? "badge-green" : "badge-sage"}`}>
                                {u.is_admin ? "Admin" : "Standard"}
                              </span>
                              {!u.email_verified && <span className="badge badge-amber">Unverified</span>}
                            </div>
                          </td>
                          <td className="mono">{u.history_count}</td>
                          <td className="mono">
                            {u.verify_count} ({u.approved_count} approved)
                          </td>
                          <td className="mono" style={{ fontWeight: 600 }}>
                            {u.points}
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
                              {!u.email_verified && (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => handleAdminVerifyUser(u.id, u.username)}
                                >
                                  <Check size={14} aria-hidden="true" /> Verify email
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                disabled={!u.email_verified}
                                title={!u.email_verified ? "Unverified accounts cannot use reset codes" : "Issue 15-min reset code"}
                                onClick={() => handleIssueResetCode(u.id)}
                              >
                                <KeyRound size={14} aria-hidden="true" /> Reset code
                              </button>
                              {u.is_admin ? (
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  disabled={isSelf}
                                  title={isSelf ? "Current signed-in admin cannot revoke own role" : "Revoke admin access"}
                                  onClick={() => handleToggleRole(u.id, u.username, false)}
                                >
                                  <ShieldOff size={14} aria-hidden="true" /> Revoke admin
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={() => handleToggleRole(u.id, u.username, true)}
                                >
                                  <Shield size={14} aria-hidden="true" /> Grant admin
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <TablePaginationBar
              page={pagedUsers.page}
              totalPages={pagedUsers.totalPages}
              totalItems={pagedUsers.totalItems}
              startNum={pagedUsers.startNum}
              endNum={pagedUsers.endNum}
              onPageChange={setUserPage}
              label="accounts"
            />
          </div>
        </div>
      )}

      {/* Tab 4: Moderation Log */}
      {activeTab === "log" && (
        <div className="card" style={{ overflow: "hidden" }}>
          {recentModerated.length === 0 ? (
            <div style={{ padding: 40, textAlign: "center", color: "var(--fg-muted)" }}>
              No moderation decisions have been recorded yet.
            </div>
          ) : (
            <>
              <div className="bsg-toolbar" aria-label="Filter moderation log">
                <div className="bsg-toolbar__search">
                  <Search size={13} aria-hidden="true" />
                  <input
                    type="text"
                    className="input"
                    placeholder="Search term, submitter, or notes…"
                    value={logSearch}
                    onChange={(e) => {
                      setLogSearch(e.target.value);
                      setLogPage(1);
                    }}
                  />
                </div>
                <select
                  className="bsg-select"
                  aria-label="Filter moderation decision"
                  value={logDecision}
                  onChange={(e) => {
                    setLogDecision(e.target.value as any);
                    setLogPage(1);
                  }}
                >
                  <option value="all">All decisions</option>
                  <option value="APPROVED">Approved only</option>
                  <option value="REJECTED">Rejected only</option>
                </select>
                <select
                  className="bsg-select"
                  aria-label="Filter moderation vote"
                  value={logVote}
                  onChange={(e) => {
                    setLogVote(e.target.value as any);
                    setLogPage(1);
                  }}
                >
                  <option value="all">All votes</option>
                  <option value="real">Authentic</option>
                  <option value="incorrect">Needs correction</option>
                </select>
                <select
                  className="bsg-select"
                  aria-label="Sort moderation log"
                  value={logSort}
                  onChange={(e) => {
                    setLogSort(e.target.value as any);
                    setLogPage(1);
                  }}
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="term-az">Term A–Z</option>
                  <option value="user-az">Submitter A–Z</option>
                </select>
                <select
                  className="bsg-select"
                  aria-label="Moderation log per page"
                  style={{ minWidth: 92 }}
                  value={logLimit}
                  onChange={(e) => {
                    setLogLimit(Number(e.target.value));
                    setLogPage(1);
                  }}
                >
                  <option value={10}>10 / page</option>
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                </select>
              </div>

              {pagedLog.rows.length === 0 ? (
                <div style={{ padding: 40, textAlign: "center", color: "var(--fg-muted)" }}>
                  <p style={{ fontSize: "var(--text-sm)", marginBottom: 10 }}>No moderation records match your filters.</p>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      setLogSearch("");
                      setLogDecision("all");
                      setLogVote("all");
                      setLogSort("newest");
                      setLogPage(1);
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
                        <th>Sign term</th>
                        <th>Submitted by</th>
                        <th>Vote</th>
                        <th>Notes</th>
                        <th>Decision</th>
                        <th>Recorded</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedLog.rows.map((item: any) => (
                        <tr key={item.id}>
                          <td style={{ fontWeight: 600 }}>{item.word}</td>
                          <td>{item.username}</td>
                          <td>
                            <span className={`badge ${item.is_real ? "badge-green" : "badge-red"}`}>
                              {item.is_real ? "Authentic" : "Needs correction"}
                            </span>
                          </td>
                          <td style={{ color: "var(--fg-muted)", maxWidth: 260 }}>
                            {item.feedback || "No notes"}
                          </td>
                          <td>
                            <span className={`badge ${item.status === "APPROVED" ? "badge-green" : "badge-red"}`}>
                              {item.status}
                            </span>
                          </td>
                          <td className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
                            {formatDateTime(item.timestamp)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <TablePaginationBar
                page={pagedLog.page}
                totalPages={pagedLog.totalPages}
                totalItems={pagedLog.totalItems}
                startNum={pagedLog.startNum}
                endNum={pagedLog.endNum}
                onPageChange={setLogPage}
                label="records"
              />
            </>
          )}
        </div>
      )}

      {/* Animation Studio Submissions Tab */}
      {activeTab === "studio" && (
        <div className="card" style={{ overflow: "hidden" }}>
          <div
            style={{
              padding: "14px 18px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            <div>
              <strong style={{ fontSize: "var(--text-base)" }}>3D Pose &amp; Sign Studio Queue</strong>
              <p style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)", marginTop: 2 }}>
                Inspect contributor-adjusted sign frames in 3D and approve overrides directly to the live translation engine.
              </p>
            </div>
            {onNavigate && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate("studio")}>
                <Sliders size={14} aria-hidden="true" /> Open Pose Studio
              </button>
            )}
          </div>
          {!Array.isArray(overview.studioEdits) || overview.studioEdits.length === 0 ? (
            <div style={{ padding: "48px 24px", textAlign: "center", color: "var(--fg-muted)" }}>
              <CheckCircle2 size={28} style={{ color: "var(--green-ink)", margin: "0 auto 10px" }} aria-hidden="true" />
              <p style={{ fontSize: "var(--text-base)", fontWeight: 500, color: "var(--fg)" }}>
                No studio animation edits submitted yet
              </p>
              <p style={{ fontSize: "var(--text-sm)", marginTop: 4 }}>
                Submitted frame fixes from volunteers and admins appear here for 3D review and live push.
              </p>
            </div>
          ) : (
            <div className="scroll-x">
              <table className="bsg-tbl">
                <thead>
                  <tr>
                    <th>Word</th>
                    <th>Lang</th>
                    <th>Submitter</th>
                    <th>Frames</th>
                    <th>Source / Notes</th>
                    <th>Status</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.studioEdits.map((se: any) => (
                    <tr key={se.id}>
                      <td style={{ fontWeight: 600 }}>{se.word}</td>
                      <td className="mono">{String(se.lang || "fsl").toUpperCase()}</td>
                      <td>{se.username}</td>
                      <td className="mono">{se.frame_count}</td>
                      <td style={{ color: "var(--fg-muted)", maxWidth: 260 }}>
                        {se.notes || se.source_type || "manual"}
                      </td>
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
                      <td>
                        <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                          {onOpenStudioEdit && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => onOpenStudioEdit(se.id)}
                            >
                              <Sliders size={13} aria-hidden="true" /> Inspect in 3D
                            </button>
                          )}
                          {se.status === "PENDING" && (
                            <>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => handleReviewStudioEdit(se.id, se.word, "APPROVE")}
                              >
                                <Check size={13} aria-hidden="true" /> Push Live
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                onClick={() => handleReviewStudioEdit(se.id, se.word, "REJECT")}
                              >
                                <X size={13} aria-hidden="true" /> Reject
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Video Preview Modal */}
      {previewWord && (
        <div className="bsg-overlay" onClick={() => setPreviewWord(null)}>
          <div
            className="bsg-sheet"
            style={{ width: "100%", maxWidth: 640, padding: 20 }}
            role="dialog"
            aria-modal="true"
            aria-label={`Preview sign video for ${previewWord}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
              <div>
                <h3 style={{ fontSize: "var(--text-lg)", fontWeight: 600 }}>{previewWord}</h3>
                <span className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
                  Reference sign video preview
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ width: 32, padding: 0 }}
                aria-label="Close video preview"
                onClick={() => setPreviewWord(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div
              style={{
                background: "#0d0f0e",
                borderRadius: 10,
                overflow: "hidden",
                aspectRatio: "16/9",
                border: "1px solid var(--border)",
              }}
            >
              <video
                src={`/videos/${encodeURIComponent(previewWord)}.mp4`}
                style={{ width: "100%", height: "100%" }}
                controls
                autoPlay
                loop
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminDashboard;
