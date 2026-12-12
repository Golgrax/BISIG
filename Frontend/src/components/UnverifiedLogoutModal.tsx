import React from "react";
import { AlertTriangle, MailCheck, Trash2, X } from "lucide-react";

interface UnverifiedLogoutModalProps {
  isOpen: boolean;
  username: string;
  deleting: boolean;
  onCancel: () => void;
  onVerifyInstead: () => void;
  onConfirmDeleteLogout: () => void;
}

const UnverifiedLogoutModal: React.FC<UnverifiedLogoutModalProps> = ({
  isOpen,
  username,
  deleting,
  onCancel,
  onVerifyInstead,
  onConfirmDeleteLogout,
}) => {
  if (!isOpen) return null;

  return (
    <div className="bsg-overlay" onClick={onCancel}>
      <div
        className="bsg-sheet"
        style={{ width: "100%", maxWidth: 460, padding: 24, display: "grid", gap: 16 }}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unverified-logout-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span
              style={{
                width: 36,
                height: 36,
                borderRadius: "50%",
                background: "var(--danger-soft)",
                color: "var(--danger)",
                display: "grid",
                placeItems: "center",
                flexShrink: 0,
              }}
              aria-hidden="true"
            >
              <AlertTriangle size={18} />
            </span>
            <div>
              <h2 id="unverified-logout-title" style={{ fontSize: "var(--text-lg)", fontWeight: 600 }}>
                Delete unverified account on sign out?
              </h2>
              <span className="badge badge-amber" style={{ marginTop: 4 }}>
                Email unverified
              </span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ width: 32, padding: 0 }}
            aria-label="Close warning dialog"
            onClick={onCancel}
            disabled={deleting}
          >
            <X size={16} />
          </button>
        </div>

        <div
          style={{
            padding: "12px 14px",
            borderRadius: 10,
            border: "1px solid color-mix(in srgb, var(--danger) 35%, transparent)",
            background: "var(--danger-soft)",
            color: "var(--fg)",
            fontSize: "var(--text-sm)",
            lineHeight: 1.55,
          }}
        >
          Your account <strong style={{ wordBreak: "break-all" }}>{username}</strong> has not completed email verification. Signing out now will <strong>permanently delete</strong> this unverified account and all its translation history.
        </div>

        <div style={{ display: "grid", gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onVerifyInstead}
            disabled={deleting}
          >
            <MailCheck size={15} aria-hidden="true" />
            Verify email now
          </button>

          <button
            type="button"
            className="btn btn-danger"
            onClick={onConfirmDeleteLogout}
            disabled={deleting}
          >
            <Trash2 size={15} aria-hidden="true" />
            {deleting ? "Deleting unverified account…" : "Sign out & delete account permanently"}
          </button>

          <button
            type="button"
            className="btn btn-outline"
            onClick={onCancel}
            disabled={deleting}
          >
            Stay signed in
          </button>
        </div>
      </div>
    </div>
  );
};

export default UnverifiedLogoutModal;
