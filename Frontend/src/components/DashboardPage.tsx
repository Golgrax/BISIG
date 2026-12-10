import React, { useEffect, useState } from "react";
import { Award, CheckCircle2, History, RefreshCw } from "lucide-react";
import { TiltCard } from "./TiltCard";

const LOCAL_API = "/api";

const DashboardPage: React.FC<{ user: any }> = ({ user }) => {
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    fetch(`${LOCAL_API}/user-stats/${user.userId || user.id}`)
      .then(async (r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then((data) => {
        setStats(data);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [user]);

  if (!user) return null;

  if (loading || !stats) {
    return (
      <div className="kw-container bisig-page" style={{ textAlign: "center", padding: "96px 16px" }}>
        <RefreshCw size={28} className="kw-spin" style={{ color: "var(--green-ink)", margin: "0 auto 12px", display: "block" }} />
        <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)" }}>Loading account activity…</p>
      </div>
    );
  }

  const feedbacks = Array.isArray(stats.feedbacks) ? stats.feedbacks : [];

  return (
    <div className="kw-container bisig-page">
      <div className="kw-page-h">
        <div>
          <h1>Account overview</h1>
          <p>
            Signed in as <strong style={{ color: "var(--fg)" }}>{user.username}</strong>
          </p>
        </div>
      </div>

      <div className="kw-stats" style={{ marginBottom: 28 }}>
        <TiltCard className="kw-stat">
          <div className="kw-stat__h">
            <span>Contribution points</span>
            <Award aria-hidden="true" />
          </div>
          <b>{(stats.points ?? 0).toLocaleString()}</b>
          <small>10 pts per history entry · 50 pts per sign review</small>
        </TiltCard>

        <TiltCard className="kw-stat">
          <div className="kw-stat__h">
            <span>Sign reviews</span>
            <CheckCircle2 aria-hidden="true" />
          </div>
          <b>{stats.donations ?? feedbacks.length}</b>
          <small>Submitted dictionary verifications</small>
        </TiltCard>

        <TiltCard className="kw-stat">
          <div className="kw-stat__h">
            <span>Approved</span>
            <CheckCircle2 aria-hidden="true" />
          </div>
          <b>{feedbacks.filter((f: any) => f.status === "APPROVED").length}</b>
          <small>Accepted by moderation</small>
        </TiltCard>

        <TiltCard className="kw-stat">
          <div className="kw-stat__h">
            <span>Pending review</span>
            <History aria-hidden="true" />
          </div>
          <b>{feedbacks.filter((f: any) => f.status === "PENDING").length}</b>
          <small>Awaiting admin check</small>
        </TiltCard>
      </div>

      <div className="card" style={{ overflow: "hidden" }}>
        <div className="kw-card-h">
          <h2>Recent verification submissions</h2>
          <span className="mono" style={{ fontSize: 12, color: "var(--fg-muted)" }}>
            {feedbacks.length} total
          </span>
        </div>

        {feedbacks.length === 0 ? (
          <div style={{ padding: "36px 20px", textAlign: "center", fontSize: "var(--text-sm)", color: "var(--fg-muted)" }}>
            No sign verifications submitted yet. Open any unverified term in the Dictionary to submit feedback.
          </div>
        ) : (
          <div className="scroll-x">
            <table className="kw-tbl">
              <thead>
                <tr>
                  <th>Sign word</th>
                  <th>Verdict</th>
                  <th>Notes</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {feedbacks.map((f: any, idx: number) => (
                  <tr key={f.id ?? idx}>
                    <td style={{ fontWeight: 600 }}>{f.word}</td>
                    <td>
                      <span className={`badge ${f.is_real ? "badge-green" : "badge-red"}`}>
                        {f.is_real ? "Authentic" : "Incorrect"}
                      </span>
                    </td>
                    <td style={{ color: "var(--fg-muted)" }}>{f.feedback || "—"}</td>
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
                        {f.status || "PENDING"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default DashboardPage;
