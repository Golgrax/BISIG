import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Languages,
  LayoutDashboard,
  Mail,
  MailCheck,
  Shield,
  User,
  X,
} from "lucide-react";
import CaptchaChallenge, { type CaptchaPayload } from "./CaptchaChallenge";
import type { PageId } from "./Navbar";

const LOCAL_API = "/api";

type AuthMode = "login" | "signup" | "forgot" | "verifyEmail" | "onboardingDone";
type RecoveryMethod = "code" | "recovery";

export interface SignupParams {
  email: string;
  password: string;
  captchaId: string;
  captchaAnswer: string;
  website: string;
}

interface SidePanelProps {
  isOpen: boolean;
  type: "history" | "auth" | "profile";
  initialAuthMode?: "login" | "signup" | "verifyEmail";
  onClose: () => void;
  data: any[];
  user: any;
  onLogin: (
    email: string,
    password: string,
  ) => Promise<{ error?: string | null; emailVerified?: boolean } | string | null>;
  onSignup: (
    params: SignupParams,
  ) => Promise<string | { error?: string | null; recoveryKey?: string; emailSent?: boolean } | null>;
  onEmailVerified?: () => void;
  onOpenVerifyEmail?: () => void;
  onOpenDashboard?: () => void;
  onNavigate?: (page: PageId) => void;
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
  onEmailVerified,
  onOpenVerifyEmail,
  onOpenDashboard,
  onNavigate,
  onLogout,
}) => {
  const [authMode, setAuthMode] = useState<AuthMode>(initialAuthMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmSignupPassword, setConfirmSignupPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authWarning, setAuthWarning] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // CAPTCHA challenge state (used on signup and forgot password)
  const [captcha, setCaptcha] = useState<CaptchaPayload>({
    captchaId: "",
    captchaAnswer: "",
    website: "",
  });
  const [captchaSignal, setCaptchaSignal] = useState(0);

  // Email verification step & onboarding flow state
  const [verifyCode, setVerifyCode] = useState("");
  const [resendLoading, setResendLoading] = useState(false);
  const [cameFromSignup, setCameFromSignup] = useState(false);

  // Post-signup or post-reset one-time Recovery Key display
  const [createdRecoveryKey, setCreatedRecoveryKey] = useState<string | null>(null);
  const [pendingRecoveryKey, setPendingRecoveryKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Forgot password state
  const [recoveryMethod, setRecoveryMethod] = useState<RecoveryMethod>("code");
  const [forgotStep, setForgotStep] = useState<"request" | "verify">("request");
  const [emailResetEnabled, setEmailResetEnabled] = useState(true);
  const [resetSecret, setResetSecret] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [requestLoading, setRequestLoading] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const [historyFilter, setHistoryFilter] = useState<"all" | "t2s" | "s2t">("all");
  const itemsPerPage = 6;

  useEffect(() => {
    if (isOpen && initialAuthMode) {
      setAuthMode(initialAuthMode);
    }
    if (isOpen) {
      setCurrentPage(1);
      setAuthError(null);
      setAuthWarning(null);
      setAuthNotice(null);
      setCreatedRecoveryKey(null);
      if (initialAuthMode !== "verifyEmail") {
        setPendingRecoveryKey(null);
        setCameFromSignup(false);
      }
      setCopiedKey(false);
      setVerifyCode("");
      setForgotStep("request");
      setResetSecret("");
      setNewPassword("");
      setConfirmNewPassword("");
      setCaptchaSignal((s) => s + 1);
    }
  }, [isOpen, initialAuthMode]);

  useEffect(() => {
    if (!isOpen || type !== "auth") return;
    fetch(`${LOCAL_API}/auth/capabilities`)
      .then((r) => r.json())
      .then((d) => {
        if (typeof d?.emailResetEnabled === "boolean") {
          setEmailResetEnabled(d.emailResetEnabled);
        }
      })
      .catch(() => {});
  }, [isOpen, type]);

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

  const refreshCaptcha = () => setCaptchaSignal((s) => s + 1);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthWarning(null);
    setAuthNotice(null);

    if (authMode === "login") {
      setLoading(true);
      const res = await onLogin(email, password);
      if (typeof res === "string") {
        setAuthError(res);
      } else if (res?.error) {
        setAuthError(res.error);
      } else if (res && res.emailVerified === false) {
        setCameFromSignup(false);
        setAuthMode("verifyEmail");
        setAuthWarning(
          "Your email is still unverified. Verify now to unlock password changes, recovery, and avoid account deletion on sign out.",
        );
      }
      setLoading(false);
      return;
    }

    if (authMode === "signup") {
      if (password.trim().length < 6) {
        setAuthError("Password must be at least 6 characters.");
        return;
      }
      if (password !== confirmSignupPassword) {
        setAuthError("Passwords do not match.");
        return;
      }
      if (!captcha.captchaAnswer.trim()) {
        setAuthError("Complete the anti-spam verification check.");
        return;
      }
      setLoading(true);
      const res = await onSignup({
        email: email.trim(),
        password,
        captchaId: captcha.captchaId,
        captchaAnswer: captcha.captchaAnswer,
        website: captcha.website,
      });
      refreshCaptcha();
      if (typeof res === "string") {
        setAuthError(res);
      } else if (res?.error) {
        setAuthError(res.error);
      } else {
        setCameFromSignup(true);
        if (res?.recoveryKey) {
          setPendingRecoveryKey(res.recoveryKey);
        }
        setVerifyCode("");
        setConfirmSignupPassword("");
        setAuthNotice(
          res?.emailSent
            ? `Verification code emailed to ${email.trim()} (expires in 15 minutes).`
            : "Account created in pending verification state. Click Resend code if email is configured.",
        );
        setAuthMode("verifyEmail");
      }
      setLoading(false);
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthWarning(null);
    setAuthNotice(null);
    const uid = user?.userId || user?.id;
    if (!uid) {
      setAuthError("Sign in again to verify this email address.");
      return;
    }
    if (!verifyCode.trim()) {
      setAuthError("Enter the 6-digit code sent to your email.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${LOCAL_API}/verify-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: uid, code: verifyCode.trim() }),
      });
      const result = await res.json();
      if (res.ok && result?.success) {
        onEmailVerified?.();
        setVerifyCode("");
        if (pendingRecoveryKey) {
          setCreatedRecoveryKey(pendingRecoveryKey);
          setPendingRecoveryKey(null);
        } else {
          setAuthMode("onboardingDone");
        }
      } else {
        setAuthError(result?.message || "Invalid verification code.");
      }
    } catch {
      setAuthError("Unable to reach verification service.");
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setAuthError(null);
    setAuthNotice(null);
    const uid = user?.userId || user?.id;
    if (!uid) return;
    setResendLoading(true);
    try {
      const res = await fetch(`${LOCAL_API}/resend-verification`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: uid }),
      });
      const result = await res.json();
      if (res.ok && result?.success) {
        setAuthNotice(result.message || "Fresh verification email sent.");
      } else {
        setAuthError(result?.message || "Could not resend verification code.");
      }
    } catch {
      setAuthError("Unable to reach verification service.");
    } finally {
      setResendLoading(false);
    }
  };

  const handleRequestReset = async (channel: "email" | "admin") => {
    setAuthError(null);
    setAuthWarning(null);
    setAuthNotice(null);
    if (!email.trim()) {
      setAuthError("Enter your account email or username first.");
      return;
    }
    if (!captcha.captchaAnswer.trim()) {
      setAuthError("Complete the anti-spam verification check.");
      return;
    }
    setRequestLoading(true);
    try {
      const res = await fetch(`${LOCAL_API}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: email.trim(),
          channel,
          captchaId: captcha.captchaId,
          captchaAnswer: captcha.captchaAnswer,
          website: captcha.website,
        }),
      });
      const result = await res.json();
      refreshCaptcha();
      if (res.status === 403 && result?.code === "EMAIL_UNVERIFIED") {
        setAuthWarning(result.message);
      } else if (res.ok && result?.success) {
        setAuthNotice(result.message);
        setResetSecret("");
        setNewPassword("");
        setConfirmNewPassword("");
        setForgotStep("verify");
      } else {
        setAuthError(result?.message || "Could not process reset request.");
      }
    } catch {
      setAuthError("Unable to reach recovery service.");
    } finally {
      setRequestLoading(false);
    }
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthWarning(null);
    setAuthNotice(null);
    if (!resetSecret.trim()) {
      setAuthError(
        recoveryMethod === "recovery"
          ? "Enter your saved recovery key."
          : "Enter the 6-digit verification code.",
      );
      return;
    }
    if (newPassword.trim().length < 6) {
      setAuthError("New password must be at least 6 characters.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setAuthError("New passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${LOCAL_API}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: email.trim(),
          method: recoveryMethod,
          secret: resetSecret,
          newPassword,
        }),
      });
      const result = await res.json();
      if (res.status === 403 && result?.code === "EMAIL_UNVERIFIED") {
        setAuthWarning(result.message);
      } else if (res.ok && result?.success) {
        setResetSecret("");
        setNewPassword("");
        setConfirmNewPassword("");
        setForgotStep("request");
        if (result.recoveryKey) {
          setCameFromSignup(false);
          setCreatedRecoveryKey(result.recoveryKey);
        } else {
          setAuthMode("login");
          setPassword("");
          setAuthNotice(result.message || "Password updated. You can sign in now.");
        }
      } else {
        setAuthError(result?.message || "Reset failed.");
      }
    } catch {
      setAuthError("Unable to reach recovery service.");
    } finally {
      setLoading(false);
    }
  };

  const copyRecoveryKey = async () => {
    if (!createdRecoveryKey) return;
    try {
      await navigator.clipboard.writeText(createdRecoveryKey);
      setCopiedKey(true);
      window.setTimeout(() => setCopiedKey(false), 1800);
    } catch {
      /* ignore clipboard fallback */
    }
  };

  const renderWizardBar = (step: number, total: number, label: string) => (
    <div style={{ display: "grid", gap: 6, marginBottom: 4 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--fg-muted)" }}>
        <span className="mono">
          Step {step} of {total}
        </span>
        <span>{label}</span>
      </div>
      <div className="bsg-progress-track">
        <div className="bsg-progress-fill" style={{ width: `${Math.round((step / total) * 100)}%` }} />
      </div>
    </div>
  );

  const panelTitle =
    type === "history"
      ? "Translation activity"
      : type === "auth"
        ? createdRecoveryKey
          ? "Save your recovery key"
          : authMode === "verifyEmail"
            ? "Verify your email"
            : authMode === "onboardingDone"
              ? "Welcome to BISIG"
              : authMode === "login"
                ? "Sign in to BISIG"
                : authMode === "signup"
                  ? "Create an account"
                  : "Reset password"
        : "Account profile";

  const displayEmail = user?.username || email;

  return (
    <>
      <div className="bsg-drawer-overlay" onClick={onClose} />
      <aside
        className="bsg-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label={panelTitle}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
          <h2 style={{ fontSize: "var(--text-xl)", fontWeight: 600 }}>{panelTitle}</h2>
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
            <div className="bsg-seg" style={{ marginBottom: 14, width: "100%" }}>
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
          createdRecoveryKey ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 14, overflowY: "auto" }}>
              {cameFromSignup && renderWizardBar(3, 4, "Backup recovery key")}
              <div
                style={{
                  padding: 16,
                  borderRadius: 10,
                  border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)",
                  background: "var(--accent-soft)",
                  display: "grid",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--accent-ink)", fontWeight: 600 }}>
                  <KeyRound size={16} aria-hidden="true" />
                  One-time account recovery key
                </div>
                <p style={{ fontSize: "var(--text-xs)", color: "var(--fg)", lineHeight: 1.5 }}>
                  Store this key somewhere safe. If you ever forget your password, this key resets it without needing email or admin approval. It is only shown once.
                </p>
                <div
                  className="mono"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    border: "1px solid var(--border)",
                    background: "var(--card)",
                    color: "var(--fg)",
                    fontSize: 15,
                    fontWeight: 600,
                    letterSpacing: "0.06em",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span>{createdRecoveryKey}</span>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={copyRecoveryKey}
                    aria-label="Copy recovery key"
                  >
                    {copiedKey ? <Check size={14} /> : <Copy size={14} />}
                    {copiedKey ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>

              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setCreatedRecoveryKey(null);
                  if (cameFromSignup) {
                    setAuthMode("onboardingDone");
                  } else if (user) {
                    onClose();
                  } else {
                    setAuthMode("login");
                    setPassword("");
                    setAuthNotice("Recovery key confirmed. Sign in with your new password.");
                  }
                }}
              >
                {cameFromSignup ? "Saved key — continue setup →" : user ? "I saved this key — continue" : "I saved this key — sign in"}
              </button>
            </div>
          ) : authMode === "verifyEmail" ? (
            <form
              onSubmit={handleVerifyEmail}
              style={{ display: "flex", flexDirection: "column", gap: 14, overflowY: "auto", paddingRight: 2 }}
            >
              {renderWizardBar(2, cameFromSignup ? 4 : 2, "Verify email address")}

              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 10,
                  border: "1px solid color-mix(in srgb, var(--amber) 38%, transparent)",
                  background: "var(--amber-soft)",
                  color: "var(--fg)",
                  fontSize: "var(--text-xs)",
                  lineHeight: 1.5,
                  display: "grid",
                  gap: 4,
                }}
              >
                <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--amber)" }}>
                  <AlertTriangle size={14} aria-hidden="true" />
                  Verification required for {displayEmail}
                </strong>
                <span>
                  While unverified, you cannot change your password or use Forgot Password, and your account will be{" "}
                  <strong>permanently deleted</strong> if you sign out.
                </span>
              </div>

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

              {authNotice && (
                <div
                  role="status"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)",
                    background: "var(--accent-soft)",
                    color: "var(--accent-ink)",
                    fontSize: "var(--text-xs)",
                  }}
                >
                  {authNotice}
                </div>
              )}

              <div>
                <label className="bsg-label" htmlFor="verify-email-code">
                  6-digit email verification code
                </label>
                <input
                  id="verify-email-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  className="input mono"
                  placeholder="Enter 6-digit code…"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  required
                />
              </div>

              <button type="submit" className="btn btn-primary" disabled={loading}>
                <MailCheck size={15} aria-hidden="true" />
                {loading ? "Verifying email…" : "Verify email & continue"}
              </button>

              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={resendLoading}
                onClick={handleResendVerification}
              >
                <Mail size={14} aria-hidden="true" />
                {resendLoading ? "Sending code…" : "Resend verification code"}
              </button>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ alignSelf: "center" }}
                onClick={onClose}
              >
                Verify later (keep unverified session)
              </button>
            </form>
          ) : authMode === "onboardingDone" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 16, overflowY: "auto" }}>
              {renderWizardBar(4, 4, "Setup complete")}

              <div
                style={{
                  padding: 18,
                  borderRadius: 12,
                  border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)",
                  background: "var(--accent-soft)",
                  display: "grid",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--accent-ink)", fontWeight: 600 }}>
                  <CheckCircle2 size={18} aria-hidden="true" />
                  Email verified and account active
                </div>
                <p style={{ fontSize: "var(--text-xs)", color: "var(--fg)", lineHeight: 1.5 }}>
                  Welcome, <strong>{user?.username}</strong>. Password security, recovery tools, translation logging, and FSL dictionary reviews are now unlocked.
                </p>
              </div>

              <div style={{ display: "grid", gap: 8 }}>
                <span className="eyebrow">Choose where to start</span>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    onClose();
                    onOpenDashboard ? onOpenDashboard() : onNavigate?.("dashboard");
                  }}
                >
                  <LayoutDashboard size={15} aria-hidden="true" />
                  Open Account Overview <ArrowRight size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    onClose();
                    onNavigate?.("translator");
                  }}
                >
                  <Languages size={15} aria-hidden="true" />
                  Launch Sign Translator
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    onClose();
                    onNavigate?.("learn");
                  }}
                >
                  <BookOpen size={15} aria-hidden="true" />
                  Browse &amp; Verify FSL Dictionary
                </button>
              </div>
            </div>
          ) : authMode === "forgot" ? (
            forgotStep === "request" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 14, overflowY: "auto", paddingRight: 2 }}>
                <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)" }}>
                  Step 1 of 2 — Verify you are human and select how to reset your password.
                </p>

                {authWarning && (
                  <div
                    role="alert"
                    style={{
                      padding: "10px 12px",
                      borderRadius: 8,
                      border: "1px solid color-mix(in srgb, var(--amber) 38%, transparent)",
                      background: "var(--amber-soft)",
                      color: "var(--amber)",
                      fontSize: "var(--text-xs)",
                      lineHeight: 1.45,
                      display: "grid",
                      gap: 4,
                    }}
                  >
                    <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <AlertTriangle size={14} aria-hidden="true" /> Email not verified
                    </strong>
                    <span>{authWarning}</span>
                  </div>
                )}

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
                  <label className="bsg-label" htmlFor="reset-email">
                    Account email or username
                  </label>
                  <input
                    id="reset-email"
                    type="text"
                    className="input"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>

                <div className="bsg-seg" style={{ width: "100%" }} role="tablist" aria-label="Reset method">
                  <button
                    type="button"
                    style={{ flex: 1 }}
                    aria-pressed={recoveryMethod === "code"}
                    onClick={() => {
                      setRecoveryMethod("code");
                      setResetSecret("");
                      setAuthError(null);
                      setAuthWarning(null);
                    }}
                  >
                    Email / Admin code
                  </button>
                  <button
                    type="button"
                    style={{ flex: 1 }}
                    aria-pressed={recoveryMethod === "recovery"}
                    onClick={() => {
                      setRecoveryMethod("recovery");
                      setResetSecret("");
                      setAuthError(null);
                      setAuthWarning(null);
                    }}
                  >
                    Recovery key
                  </button>
                </div>

                {recoveryMethod === "code" ? (
                  <div style={{ display: "grid", gap: 10 }}>
                    <CaptchaChallenge
                      refreshSignal={captchaSignal}
                      value={captcha}
                      onChange={setCaptcha}
                    />

                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={requestLoading || !emailResetEnabled}
                      title={!emailResetEnabled ? "SMTP not configured on server" : "Send 6-digit code via email"}
                      onClick={() => handleRequestReset("email")}
                    >
                      <Mail size={15} aria-hidden="true" />
                      {requestLoading ? "Sending verification code…" : "Send verification email"}
                    </button>

                    <button
                      type="button"
                      className="btn btn-outline"
                      disabled={requestLoading}
                      onClick={() => handleRequestReset("admin")}
                    >
                      <Shield size={15} aria-hidden="true" />
                      Request admin reset code
                    </button>

                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setAuthError(null);
                        setAuthWarning(null);
                        if (!email.trim()) {
                          setAuthError("Enter your account email or username first.");
                          return;
                        }
                        setAuthNotice("Enter the 6-digit code sent to your inbox or shared by an administrator.");
                        setResetSecret("");
                        setNewPassword("");
                        setConfirmNewPassword("");
                        setForgotStep("verify");
                      }}
                    >
                      I already have a 6-digit code →
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setAuthError(null);
                      setAuthWarning(null);
                      if (!email.trim()) {
                        setAuthError("Enter your account email or username first.");
                        return;
                      }
                      setAuthNotice(null);
                      setResetSecret("");
                      setNewPassword("");
                      setConfirmNewPassword("");
                      setForgotStep("verify");
                    }}
                  >
                    <KeyRound size={15} aria-hidden="true" />
                    Continue with recovery key →
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ alignSelf: "center" }}
                  onClick={() => {
                    setAuthError(null);
                    setAuthWarning(null);
                    setAuthNotice(null);
                    setForgotStep("request");
                    setAuthMode("login");
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" /> Back to sign in
                </button>
              </div>
            ) : (
              <form
                onSubmit={handleCompleteReset}
                autoComplete="off"
                style={{ display: "flex", flexDirection: "column", gap: 14, overflowY: "auto", paddingRight: 2 }}
              >
                <div
                  style={{
                    padding: "9px 12px",
                    borderRadius: 8,
                    border: "1px solid var(--border)",
                    background: "var(--bg)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    fontSize: "var(--text-xs)",
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    Step 2 of 2 · <strong style={{ color: "var(--fg)" }}>{email}</strong>
                  </span>
                  <button
                    type="button"
                    style={{ color: "var(--accent-ink)", fontWeight: 600, flexShrink: 0 }}
                    onClick={() => {
                      setAuthError(null);
                      setAuthWarning(null);
                      setAuthNotice(null);
                      setResetSecret("");
                      setNewPassword("");
                      setConfirmNewPassword("");
                      setForgotStep("request");
                    }}
                  >
                    Change
                  </button>
                </div>

                {authWarning && (
                  <div
                    role="alert"
                    style={{
                      padding: "10px 12px",
                      borderRadius: 8,
                      border: "1px solid color-mix(in srgb, var(--amber) 38%, transparent)",
                      background: "var(--amber-soft)",
                      color: "var(--amber)",
                      fontSize: "var(--text-xs)",
                    }}
                  >
                    {authWarning}
                  </div>
                )}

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

                {authNotice && (
                  <div
                    role="status"
                    style={{
                      padding: "10px 12px",
                      borderRadius: 8,
                      border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)",
                      background: "var(--accent-soft)",
                      color: "var(--accent-ink)",
                      fontSize: "var(--text-xs)",
                    }}
                  >
                    {authNotice}
                  </div>
                )}

                <div>
                  <label className="bsg-label" htmlFor="reset-secret">
                    {recoveryMethod === "recovery" ? "Saved recovery key" : "6-digit verification code"}
                  </label>
                  <input
                    id="reset-secret"
                    name="bisig-reset-secret"
                    type="text"
                    inputMode={recoveryMethod === "recovery" ? "text" : "numeric"}
                    autoComplete="one-time-code"
                    className="input mono"
                    placeholder={recoveryMethod === "recovery" ? "BSG-XXXX-XXXX-XXXX" : "123456"}
                    value={resetSecret}
                    onChange={(e) => setResetSecret(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label className="bsg-label" htmlFor="reset-new-pass">
                    New password
                  </label>
                  <div style={{ position: "relative" }}>
                    <input
                      id="reset-new-pass"
                      name="bisig-reset-new-password"
                      type={showNewPassword ? "text" : "password"}
                      autoComplete="new-password"
                      className="input"
                      style={{ paddingRight: 40 }}
                      placeholder="Enter a new password (6+ characters)"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      minLength={6}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((s) => !s)}
                      aria-label={showNewPassword ? "Hide new password" : "Show new password"}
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
                      {showNewPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="bsg-label" htmlFor="reset-confirm-pass">
                    Confirm new password
                  </label>
                  <input
                    id="reset-confirm-pass"
                    name="bisig-reset-confirm-password"
                    type={showNewPassword ? "text" : "password"}
                    autoComplete="new-password"
                    className="input"
                    placeholder="Re-enter your new password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    minLength={6}
                    required
                  />
                </div>

                <button type="submit" className="btn btn-primary" disabled={loading}>
                  {loading ? "Updating password…" : "Update password"}
                </button>

                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ alignSelf: "center" }}
                  onClick={() => {
                    setAuthError(null);
                    setAuthWarning(null);
                    setAuthNotice(null);
                    setForgotStep("request");
                    setAuthMode("login");
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" /> Back to sign in
                </button>
              </form>
            )
          ) : (
            <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 13, overflowY: "auto", paddingRight: 2 }}>
              {authMode === "signup" && renderWizardBar(1, 4, "Credentials & verification check")}

              <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)" }}>
                {authMode === "login"
                  ? "Sign in to sync translation history and submit sign verifications."
                  : "Create an account and verify your email address before activating security settings."}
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

              {authNotice && (
                <div
                  role="status"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)",
                    background: "var(--accent-soft)",
                    color: "var(--accent-ink)",
                    fontSize: "var(--text-xs)",
                  }}
                >
                  {authNotice}
                </div>
              )}

              <div>
                <label className="bsg-label" htmlFor="auth-email">
                  {authMode === "signup" ? "Email address" : "Email or username"}
                </label>
                <input
                  id="auth-email"
                  type={authMode === "signup" ? "email" : "text"}
                  autoComplete={authMode === "login" ? "username" : "email"}
                  className="input"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <label className="bsg-label" htmlFor="auth-password" style={{ marginBottom: 0 }}>
                    Password
                  </label>
                  {authMode === "login" && (
                    <button
                      type="button"
                      style={{
                        fontSize: "var(--text-xs)",
                        color: "var(--accent-ink)",
                        fontWeight: 500,
                      }}
                      onClick={() => {
                        setAuthError(null);
                        setAuthWarning(null);
                        setAuthNotice(null);
                        setForgotStep("request");
                        setResetSecret("");
                        setNewPassword("");
                        setConfirmNewPassword("");
                        refreshCaptcha();
                        setAuthMode("forgot");
                      }}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div style={{ position: "relative" }}>
                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={authMode === "login" ? "current-password" : "new-password"}
                    className="input"
                    style={{ paddingRight: 40 }}
                    placeholder={authMode === "signup" ? "At least 6 characters" : undefined}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    minLength={authMode === "signup" ? 6 : undefined}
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

              {authMode === "signup" && (
                <>
                  <div>
                    <label className="bsg-label" htmlFor="auth-confirm-password">
                      Confirm password
                    </label>
                    <input
                      id="auth-confirm-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      className="input"
                      placeholder="Re-enter password"
                      value={confirmSignupPassword}
                      onChange={(e) => setConfirmSignupPassword(e.target.value)}
                      minLength={6}
                      required
                    />
                  </div>

                  <CaptchaChallenge
                    refreshSignal={captchaSignal}
                    value={captcha}
                    onChange={setCaptcha}
                  />
                </>
              )}

              <button type="submit" className="btn btn-primary" style={{ marginTop: 4 }} disabled={loading}>
                {loading
                  ? authMode === "login"
                    ? "Signing in…"
                    : "Creating account…"
                  : authMode === "login"
                    ? "Sign in"
                    : "Create account & verify email →"}
              </button>

              <p style={{ textAlign: "center", fontSize: "var(--text-sm)", color: "var(--fg-muted)", marginTop: 4 }}>
                {authMode === "login" ? "New to BISIG?" : "Already have an account?"}{" "}
                <button
                  type="button"
                  style={{ fontWeight: 600, color: "var(--accent-ink)", textDecoration: "underline", textUnderlineOffset: 3 }}
                  onClick={() => {
                    setAuthError(null);
                    setAuthWarning(null);
                    setAuthNotice(null);
                    setConfirmSignupPassword("");
                    refreshCaptcha();
                    setAuthMode(authMode === "login" ? "signup" : "login");
                  }}
                >
                  {authMode === "login" ? "Create account" : "Sign in"}
                </button>
              </p>
            </form>
          )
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
                <User size={24} style={{ color: "var(--accent-ink)" }} />
              </div>
              <h3 style={{ fontSize: "var(--text-base)", fontWeight: 600, wordBreak: "break-all" }}>
                {user?.username || "Guest"}
              </h3>
              <div style={{ display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap", marginTop: 8 }}>
                <span className={`badge ${user?.isAdmin ? "badge-green" : "badge-sage"}`}>
                  {user?.isAdmin ? "Administrator" : "Community volunteer"}
                </span>
                {user && (
                  <span className={`badge ${user.emailVerified === false ? "badge-amber" : "badge-green"}`}>
                    {user.emailVerified === false ? "Email unverified" : "Email verified"}
                  </span>
                )}
              </div>
            </div>

            {user?.emailVerified === false && (
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 10,
                  border: "1px solid color-mix(in srgb, var(--amber) 38%, transparent)",
                  background: "var(--amber-soft)",
                  fontSize: "var(--text-xs)",
                  lineHeight: 1.5,
                  display: "grid",
                  gap: 8,
                }}
              >
                <strong style={{ color: "var(--amber)" }}>Action required: Verify your email</strong>
                <span>
                  Signing out before verification permanently deletes this unverified account.
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    if (onOpenVerifyEmail) {
                      onOpenVerifyEmail();
                    } else if (onOpenDashboard) {
                      onClose();
                      onOpenDashboard();
                    }
                  }}
                >
                  Verify email now
                </button>
              </div>
            )}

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
                  onLogout();
                }}
              >
                {user?.emailVerified === false ? "Sign out (deletes account)" : "Sign out"}
              </button>
            )}
          </div>
        )}
      </aside>
    </>
  );
};

export default SidePanel;
