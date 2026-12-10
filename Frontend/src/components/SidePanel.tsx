import React, { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, EyeOff, History, User, X } from "lucide-react";

interface SidePanelProps {
  isOpen: boolean;
  type: "history" | "auth" | "profile";
  initialAuthMode?: "login" | "signup";
  onClose: () => void;
  data: any[];
  user: any;
  onLogin: (email: string, password: string) => Promise<string | null>;
  onSignup: (email: string, password: string) => Promise<string | null>;
  onOpenDashboard?: () => void;
  onLogout?: () => void;
}

const SidePanel: React.FC<SidePanelProps> = ({
  isOpen,
  type,
  onClose,
  data,
  user,
  onLogin,
  onSignup,
  initialAuthMode = "login",
  onOpenDashboard,
  onLogout,
}) => {
  const [authMode, setAuthMode] = useState<"login" | "signup">(initialAuthMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [historyFilter, setHistoryFilter] = useState<"all" | "t2s" | "s2t">("all");
  const itemsPerPage = 6;

  useEffect(() => {
    if (isOpen && initialAuthMode) setAuthMode(initialAuthMode);
    if (isOpen) {
      setCurrentPage(1);
      setAuthError(null);
    }
  }, [isOpen, initialAuthMode]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const filteredHistory = data.filter((item) =>
    historyFilter === "all" ? true : item.mode === historyFilter,
  );
  const totalPages = Math.ceil(filteredHistory.length / itemsPerPage);
  const currentData = filteredHistory.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setLoading(true);
    const err = authMode === "login" ? await onLogin(email, password) : await onSignup(email, password);
    if (err) setAuthError(err);
    setLoading(false);
  };

  return (
    <>
      <div className="kw-drawer-overlay" onClick={onClose} />
      <aside
        className="kw-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label={
          type === "history" ? "Translation activity" : type === "auth" ? "Sign in" : "Account profile"
        }
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
          <h2 style={{ fontSize: "var(--text-xl)", fontWeight: 600 }}>
            {type === "history"
              ? "Translation activity"
              : type === "auth"
                ? authMode === "login"
                  ? "Sign in to BISIG"
                  : "Create an account"
                : "Account profile"}
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ width: 32, padding: 0 }}
            onClick={onClose}
            aria-label="Close panel"
          >
            <X size={18} />
          </button>
        </div>

        {type === "history" ? (
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
            <div className="kw-seg" style={{ marginBottom: 14, width: "100%" }}>
              <button
                type="button"
                style={{ flex: 1 }}
                aria-pressed={historyFilter === "all"}
                onClick={() => {
                  setHistoryFilter("all");
                  setCurrentPage(1);
                }}
              >
                All
              </button>
              <button
                type="button"
                style={{ flex: 1 }}
                aria-pressed={historyFilter === "t2s"}
                onClick={() => {
                  setHistoryFilter("t2s");
                  setCurrentPage(1);
                }}
              >
                Text-to-Sign
              </button>
              <button
                type="button"
                style={{ flex: 1 }}
                aria-pressed={historyFilter === "s2t"}
                onClick={() => {
                  setHistoryFilter("s2t");
                  setCurrentPage(1);
                }}
              >
                Sign-to-Text
              </button>
            </div>

            <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8, paddingRight: 4 }}>
              {currentData.length === 0 ? (
                <div style={{ textAlign: "center", padding: "48px 16px", color: "var(--fg-muted)" }}>
                  <History size={32} style={{ opacity: 0.25, margin: "0 auto 10px", display: "block" }} />
                  <p style={{ fontSize: "var(--text-sm)" }}>No translation activity recorded yet.</p>
                </div>
              ) : (
                currentData.map((item, i) => (
                  <div
                    key={`${item.text}-${item.time}-${i}`}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      border: "1px solid var(--border)",
                      background: "var(--bg)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                      <span className={`badge ${item.mode === "s2t" ? "badge-green" : "badge-sage"}`}>
                        {item.mode === "s2t" ? "Sign to Text" : "Text to Sign"}
                      </span>
                      <span className="mono" style={{ fontSize: 11, color: "var(--fg-muted)" }}>
                        {item.time || item.timestamp || "Saved"}
                      </span>
                    </div>
                    <p style={{ fontSize: "var(--text-sm)", fontWeight: 500 }}>{item.text}</p>
                  </div>
                ))
              )}
            </div>

            {totalPages > 1 && (
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginTop: 14,
                  paddingTop: 12,
                  borderTop: "1px solid var(--border)",
                }}
              >
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage((p) => p - 1)}
                >
                  <ChevronLeft size={15} /> Previous
                </button>
                <span className="mono num" style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)" }}>
                  {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={currentPage === totalPages}
                  onClick={() => setCurrentPage((p) => p + 1)}
                >
                  Next <ChevronRight size={15} />
                </button>
              </div>
            )}
          </div>
        ) : type === "auth" ? (
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)" }}>
              {authMode === "login"
                ? "Sign in to sync translation history and submit sign verifications."
                : "Create an account to earn contribution points for sign verification."}
            </p>

            {authError && (
              <div
                role="alert"
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  border: "1px solid color-mix(in srgb, var(--danger) 35%, transparent)",
                  background: "var(--danger-soft)",
                  color: "var(--danger)",
                  fontSize: "var(--text-xs)",
                }}
              >
                {authError}
              </div>
            )}

            <div>
              <label className="kw-label" htmlFor="auth-email">
                Email or username
              </label>
              <input
                id="auth-email"
                type="text"
                className="input"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div>
              <label className="kw-label" htmlFor="auth-password">
                Password
              </label>
              <div style={{ position: "relative" }}>
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  className="input"
                  style={{ paddingRight: 40 }}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  style={{
                    position: "absolute",
                    right: 6,
                    top: "50%",
                    transform: "translateY(-50%)",
                    width: 28,
                    height: 28,
                    display: "grid",
                    placeItems: "center",
                    color: "var(--fg-muted)",
                  }}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <button type="submit" className="btn btn-primary" style={{ marginTop: 4 }} disabled={loading}>
              {loading ? "Signing in…" : authMode === "login" ? "Sign in" : "Create account"}
            </button>

            <p style={{ textAlign: "center", fontSize: "var(--text-sm)", color: "var(--fg-muted)", marginTop: 4 }}>
              {authMode === "login" ? "New to BISIG?" : "Already have an account?"}{" "}
              <button
                type="button"
                style={{ fontWeight: 600, color: "var(--green-ink)", textDecoration: "underline", textUnderlineOffset: 3 }}
                onClick={() => {
                  setAuthError(null);
                  setAuthMode(authMode === "login" ? "signup" : "login");
                }}
              >
                {authMode === "login" ? "Create account" : "Sign in"}
              </button>
            </p>
          </form>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div
              style={{
                padding: 20,
                borderRadius: 12,
                border: "1px solid var(--border)",
                background: "var(--bg)",
                textAlign: "center",
              }}
            >
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: "50%",
                  border: "1px solid var(--border)",
                  background: "var(--card)",
                  margin: "0 auto 12px",
                  display: "grid",
                  placeItems: "center",
                }}
              >
                <User size={24} style={{ color: "var(--green-ink)" }} />
              </div>
              <h3 style={{ fontSize: "var(--text-base)", fontWeight: 600, wordBreak: "break-all" }}>
                {user?.username || "Guest"}
              </h3>
              <p style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)", marginTop: 4 }}>
                {user?.isAdmin ? "Administrator account" : "Community volunteer"}
              </p>
            </div>

            {onOpenDashboard && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  onClose();
                  onOpenDashboard();
                }}
              >
                View account overview
              </button>
            )}

            {onLogout && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
              >
                Sign out
              </button>
            )}
          </div>
        )}
      </aside>
    </>
  );
};

export default SidePanel;
