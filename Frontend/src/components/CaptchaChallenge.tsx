import React, { useCallback, useEffect, useState } from "react";
import { Calculator, RefreshCw, ShieldCheck, Type } from "lucide-react";

export interface CaptchaPayload {
  captchaId: string;
  captchaAnswer: string;
  website: string;
}

interface CaptchaChallengeProps {
  refreshSignal?: number;
  value: CaptchaPayload;
  onChange: (next: CaptchaPayload) => void;
}

const CaptchaChallenge: React.FC<CaptchaChallengeProps> = ({
  refreshSignal = 0,
  value,
  onChange,
}) => {
  const [mode, setMode] = useState<"svg" | "math">("svg");
  const [svgHtml, setSvgHtml] = useState<string>("");
  const [loading, setLoading] = useState(false);

  const loadChallenge = useCallback(
    async (nextMode: "svg" | "math" = mode) => {
      setLoading(true);
      try {
        const res = await fetch(`/api/captcha?mode=${nextMode}`);
        const data = await res.json();
        if (data?.success && data?.id && data?.svg) {
          setSvgHtml(data.svg);
          onChange({ captchaId: data.id, captchaAnswer: "", website: "" });
        }
      } catch {
        /* ignore offline challenge errors */
      } finally {
        setLoading(false);
      }
    },
    // Intentionally omit `onChange` so parent callback identities don't re-trigger loads
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode],
  );

  useEffect(() => {
    loadChallenge(mode);
  }, [mode, refreshSignal, loadChallenge]);

  return (
    <div
      style={{
        padding: 12,
        borderRadius: 10,
        border: "1px solid var(--border)",
        background: "var(--bg-alt)",
        display: "grid",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: "var(--text-xs)",
            fontWeight: 600,
            color: "var(--fg)",
          }}
        >
          <ShieldCheck size={14} style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
          Human verification
        </span>

        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ height: 26, padding: "0 8px", fontSize: 11 }}
            title={mode === "svg" ? "Switch to simple math challenge" : "Switch to character challenge"}
            onClick={() => setMode((m) => (m === "svg" ? "math" : "svg"))}
          >
            {mode === "svg" ? <Calculator size={12} aria-hidden="true" /> : <Type size={12} aria-hidden="true" />}
            {mode === "svg" ? "Math mode" : "Text mode"}
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ width: 26, height: 26, padding: 0 }}
            aria-label="New verification challenge"
            title="New challenge"
            disabled={loading}
            onClick={() => loadChallenge(mode)}
          >
            <RefreshCw size={12} className={loading ? "bsg-spin" : ""} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div
          style={{
            width: 170,
            height: 52,
            borderRadius: 8,
            border: "1px solid var(--border)",
            background: "var(--card)",
            color: "var(--fg)",
            display: "grid",
            placeItems: "center",
            overflow: "hidden",
            userSelect: "none",
            flexShrink: 0,
          }}
          dangerouslySetInnerHTML={{ __html: svgHtml }}
        />
        <div style={{ flex: "1 1 120px", minWidth: 110 }}>
          <input
            type="text"
            className="input mono"
            autoComplete="off"
            spellCheck={false}
            placeholder={mode === "math" ? "Enter sum…" : "Enter code…"}
            aria-label="Enter security check answer"
            value={value.captchaAnswer}
            onChange={(e) => onChange({ ...value, captchaAnswer: e.target.value })}
            required
          />
        </div>
      </div>

      {/* Off-screen honeypot trap for automated spam bots */}
      <div style={{ position: "absolute", left: -9999, width: 1, height: 1, overflow: "hidden" }} aria-hidden="true">
        <label htmlFor="bisig-hp-website">Website</label>
        <input
          id="bisig-hp-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={value.website}
          onChange={(e) => onChange({ ...value, website: e.target.value })}
        />
      </div>
    </div>
  );
};

export default CaptchaChallenge;
