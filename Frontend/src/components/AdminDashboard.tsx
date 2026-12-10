import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useToast } from "./Toast";

const LOCAL_API = "/api";

const AdminDashboard: React.FC = () => {
  const toast = useToast();
  const [feedbacks, setFeedbacks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const loadQueue = () => {
    fetch(`${LOCAL_API}/admin/feedbacks`)
      .then((r) => r.json())
      .then((data) => {
        setFeedbacks(Array.isArray(data) ? data : []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    loadQueue();
  }, []);

  const adminAction = async (id: number, word: string, action: "APPROVE" | "REJECT") => {
    try {
      await fetch(`${LOCAL_API}/admin/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, word, action }),
      });
      toast.success(`"${word}" ${action === "APPROVE" ? "approved" : "rejected"}.`);
      loadQueue();
    } catch (e) {
      console.error(e);
      toast.error("Action failed. Please try again.");
    }
  };

  if (loading) {
    return (
      <div className="kw-container bisig-page" style={{ textAlign: "center", padding: "96px 16px" }}>
        <RefreshCw size={28} className="kw-spin" style={{ color: "var(--green-ink)", margin: "0 auto 12px", display: "block" }} />
        <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)" }}>Loading moderation queue…</p>
      </div>
    );
  }

  return (
    <div className="kw-container bisig-page">
      <div className="kw-page-h">
        <div>
          <h1>Moderation queue</h1>
          <p>Review community sign verifications before updating the verified registry.</p>
        </div>
        <span className="badge badge-sage">{feedbacks.length} pending</span>
      </div>

      <div className="card" style={{ overflow: "hidden" }}>
        {feedbacks.length === 0 ? (
          <div style={{ padding: "48px 20px", textAlign: "center", fontSize: "var(--text-sm)", color: "var(--fg-muted)" }}>
            No pending verification submissions.
          </div>
        ) : (
          <div className="scroll-x">
            <table className="kw-tbl">
              <thead>
                <tr>
                  <th>Sign word</th>
                  <th>Reviewer</th>
                  <th>Verdict</th>
                  <th>Feedback notes</th>
                  <th>Decision</th>
                </tr>
              </thead>
              <tbody>
                {feedbacks.map((f, i) => (
                  <tr key={f.id ?? i}>
                    <td style={{ fontWeight: 600 }}>{f.word}</td>
                    <td>{f.username}</td>
                    <td>
                      <span className={`badge ${f.is_real ? "badge-green" : "badge-red"}`}>
                        {f.is_real ? "Authentic" : "Incorrect"}
                      </span>
                    </td>
                    <td style={{ color: "var(--fg-muted)" }}>{f.feedback || "No notes"}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => adminAction(f.id, f.word, "APPROVE")}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => adminAction(f.id, f.word, "REJECT")}
                        >
                          Reject
                        </button>
                      </div>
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

export default AdminDashboard;
