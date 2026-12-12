import React, { useEffect, useState } from "react";
import { ExternalLink, Globe, MapPin, Users } from "lucide-react";
import { TiltCard } from "./TiltCard";

const LOCAL_API = "/api";

const EXTERNAL_RESOURCES = [
  {
    name: "Gallaudet University ASL Connect",
    desc: "Courses and reference materials from Gallaudet University, dedicated to Deaf education.",
    links: [{ label: "Visit site", href: "https://gallaudet.edu/asl-connect/" }],
  },
  {
    name: "National Association of the Deaf",
    desc: "Authoritative resources on sign language, Deaf culture, language rights, and advocacy.",
    links: [{ label: "Visit site", href: "https://nad.org/resources/american-sign-language/" }],
  },
  {
    name: "Lifeprint ASL University",
    desc: "Structured sign lessons, dictionary references, and educational material by Dr. Bill Vicars.",
    links: [{ label: "Visit site", href: "https://lifeprint.com/" }],
  },
  {
    name: "INC Sign Language",
    desc: "Filipino and inclusive sign language resources and mobile directory from Christian Era Broadcasting Service International.",
    links: [
      { label: "Web portal", href: "https://signlanguage.iglesianicristo.net/" },
      {
        label: "Android app",
        href: "https://play.google.com/store/apps/details?id=org.iglesianicristo.cfo.csd.incsignlanguageapp",
      },
    ],
  },
];

const DirectoryPage: React.FC = () => {
  const [, setInterpreters] = useState<any[]>([]);
  const [, setSpots] = useState<any[]>([]);

  useEffect(() => {
    fetch(`${LOCAL_API}/interpreters`)
      .then((r) => r.json())
      .then(setInterpreters)
      .catch(() => {});
    fetch(`${LOCAL_API}/establishments`)
      .then((r) => r.json())
      .then(setSpots)
      .catch(() => {});
  }, []);

  return (
    <div className="bsg-container bisig-page">
      <div className="bsg-page-h">
        <div>
          <h1>Sign-Link Directory</h1>
          <p>Verified Filipino Sign Language interpreters, inclusive spaces, and trusted external learning resources.</p>
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 48 }}>
        <div className="card" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
            <Users size={18} style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
            <h2 style={{ fontSize: "var(--text-lg)", fontWeight: 600 }}>FSL Interpreters</h2>
          </div>

          <div
            style={{
              padding: "36px 20px",
              borderRadius: 10,
              border: "1px dashed var(--border-strong)",
              background: "var(--bg)",
              textAlign: "center",
            }}
          >
            <Users size={28} style={{ color: "var(--fg-muted)", opacity: 0.45, margin: "0 auto 10px", display: "block" }} />
            <h3 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>Registry opening soon</h3>
            <p style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)", marginTop: 4, maxWidth: "34ch", marginInline: "auto" }}>
              Certified FSL interpreter profiles will appear here once verification onboarding is finalized.
            </p>
          </div>
        </div>

        <div className="card" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
            <MapPin size={18} style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
            <h2 style={{ fontSize: "var(--text-lg)", fontWeight: 600 }}>Inclusive Spaces</h2>
          </div>

          <div
            style={{
              padding: "36px 20px",
              borderRadius: 10,
              border: "1px dashed var(--border-strong)",
              background: "var(--bg)",
              textAlign: "center",
            }}
          >
            <MapPin size={28} style={{ color: "var(--fg-muted)", opacity: 0.45, margin: "0 auto 10px", display: "block" }} />
            <h3 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>No spaces listed yet</h3>
            <p style={{ fontSize: "var(--text-xs)", color: "var(--fg-muted)", marginTop: 4, maxWidth: "34ch", marginInline: "auto" }}>
              Deaf-friendly clinics, schools, and service establishments will be published here as partnerships complete.
            </p>
          </div>
        </div>
      </div>

      <div style={{ borderTop: "1px solid var(--border)", paddingTop: 32 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
          <Globe size={20} style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
          <h2 style={{ fontSize: "var(--text-xl)", fontWeight: 600 }}>Trusted external sign language resources</h2>
        </div>

        <div className="grid-2">
          {EXTERNAL_RESOURCES.map((res) => (
            <TiltCard
              key={res.name}
              style={{ padding: 20, display: "flex", flexDirection: "column", gap: 10 }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                <h3 style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>{res.name}</h3>
                <ExternalLink size={15} style={{ color: "var(--fg-muted)", flexShrink: 0 }} aria-hidden="true" />
              </div>
              <p style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)", lineHeight: 1.55, flex: 1 }}>
                {res.desc}
              </p>
              <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                {res.links.map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-outline btn-sm"
                  >
                    {link.label}
                  </a>
                ))}
              </div>
            </TiltCard>
          ))}
        </div>
      </div>
    </div>
  );
};

export default DirectoryPage;
