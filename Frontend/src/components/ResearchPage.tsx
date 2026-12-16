import React from "react";
import { ExternalLink, FileText, Github, User } from "lucide-react";
import { TEAM_MEMBERS } from "../constants";
import { TiltCard } from "./TiltCard";

const ARCHITECTURE_LAYERS = [
  {
    title: "3D Avatar & Pose Tracking",
    stack: "Three.js 98-Bone IK · MediaPipe · Canvas",
    detail:
      "Tracks 543 body, hand, and face landmarks directly in your browser and animates sign sequences across an interactive Three.js 3D Avatar and 30 FPS HTML5 Canvas.",
  },
  {
    title: "Sign Translation & Pose Studio",
    stack: "FastAPI · Blending · 3D/2D Sign Editor",
    detail:
      "Resolves FSL and ASL vocabulary plus Studio overrides, blends transitions cleanly, and lets volunteers author or refine multi-frame signs as FSL or ASL.",
  },
  {
    title: "Vision Recognition",
    stack: "Qwen2.5-VL / Qwen2-VL · WebSocket",
    detail:
      "Filters idle pauses via independent left/right wrist spread gating and decodes active signing sequences over WebSockets into real-time text transcripts.",
  },
];

const ResearchPage: React.FC = () => (
  <div className="bsg-container bisig-page">
    <div className="grid-2" style={{ alignItems: "center", marginBottom: 48 }}>
      <div>
        <h1
          style={{
            fontSize: "clamp(28px, 3vw + 12px, 42px)",
            fontWeight: 600,
            letterSpacing: "-0.03em",
            lineHeight: 1.1,
            marginBottom: 14,
          }}
        >
          Research &amp; System Architecture
        </h1>
        <p style={{ fontSize: "var(--text-base)", color: "var(--fg-muted)", lineHeight: 1.6, marginBottom: 22 }}>
          “BISIG — Bidirectional Interface for Sign Intelligence &amp; Gestures: Bridging FSL and Spoken Language via Pose-Based Transformers.” A Bachelor of Science in Information Technology thesis empowering accessible two-way communication for the Filipino deaf community.
        </p>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <a href="/public.pdf" target="_blank" rel="noopener noreferrer" className="btn btn-primary">
            <FileText size={15} aria-hidden="true" /> Read thesis paper
          </a>
          <a href="/CHAPTER%201-5%20BISIG.docx" download className="btn btn-outline">
            <FileText size={15} aria-hidden="true" /> Manuscript (DOCX)
          </a>
          <a
            href="https://huggingface.co/datasets/Golgrax/bisig-fsl-dataset"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-outline"
          >
            <ExternalLink size={15} aria-hidden="true" /> FSL Dataset
          </a>
          <a
            href="https://github.com/Golgrax/BISIG"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-outline"
          >
            <Github size={15} aria-hidden="true" /> Source repository
          </a>
        </div>
      </div>

      <TiltCard style={{ padding: 24 }}>
        <h2 style={{ fontSize: "var(--text-xl)", fontWeight: 600, marginBottom: 10 }}>
          Why bidirectional localization matters
        </h2>
        <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)", lineHeight: 1.6, marginBottom: 16 }}>
          Most existing sign language systems focus exclusively on American Sign Language and handle only one direction (recognition or production). BISIG unifies both directions, an interactive 3D Avatar signer, and a Pose Studio for Filipino Sign Language (FSL) in standard web browsers.
        </p>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: 10,
            paddingTop: 14,
            borderTop: "1px solid var(--border)",
          }}
        >
          <div>
            <div className="mono num" style={{ fontSize: 20, fontWeight: 600, color: "var(--green-ink)" }}>
              1.53M
            </div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)" }}>
              Filipinos with hearing disability (PSA 2023)
            </div>
          </div>
          <div>
            <div className="mono num" style={{ fontSize: 20, fontWeight: 600, color: "var(--green-ink)" }}>
              9,814
            </div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)" }}>
              Indexed FSL signs (9,737 verified + Studio overrides)
            </div>
          </div>
        </div>
      </TiltCard>
    </div>

    <div style={{ marginBottom: 48 }}>
      <h2 style={{ fontSize: "var(--text-xl)", fontWeight: 600, marginBottom: 16 }}>Architecture overview</h2>
      <div className="grid-3">
        {ARCHITECTURE_LAYERS.map((layer) => (
          <TiltCard key={layer.title} style={{ padding: 20 }}>
            <h3 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>{layer.title}</h3>
            <p className="mono" style={{ fontSize: 11, color: "var(--fg-muted)", marginTop: 4, marginBottom: 10 }}>
              {layer.stack}
            </p>
            <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)", lineHeight: 1.55 }}>{layer.detail}</p>
          </TiltCard>
        ))}
      </div>
    </div>

    <div>
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: "var(--text-xl)", fontWeight: 600 }}>Research &amp; Development Team</h2>
      </div>
      <div className="grid-4">
        {TEAM_MEMBERS.map((m) => (
          <TiltCard key={m.name} style={{ padding: 20, textAlign: "center" }}>
            <div className="team-avatar">
              {m.image ? (
                <img src={m.image} alt={m.displayName} />
              ) : (
                <User size={28} style={{ margin: "24px auto", color: "var(--fg-muted)" }} />
              )}
            </div>
            <h3 style={{ fontSize: "var(--text-sm)", fontWeight: 600 }}>{m.displayName}</h3>
            <p style={{ fontSize: "var(--text-xs)", fontWeight: 500, color: "var(--green-ink)", marginTop: 4 }}>
              {m.role}
            </p>
            <p style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)", marginTop: 8, lineHeight: 1.5 }}>
              {m.focus}
            </p>
          </TiltCard>
        ))}
      </div>
    </div>
  </div>
);

export default ResearchPage;
