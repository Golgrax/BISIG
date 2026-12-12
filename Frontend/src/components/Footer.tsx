import React, { useRef } from 'react';
import { ArrowUp, ExternalLink, FileText, Github, Mail } from 'lucide-react';
import type { PageId } from './Navbar';

interface FooterProps {
  setPage: (p: PageId) => void;
}

const Footer: React.FC<FooterProps> = ({ setPage }) => {
  const railRef = useRef<HTMLDivElement>(null);

  const navigate = (target: PageId) => {
    setPage(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer className="lp-foot">
      <div
        ref={railRef}
        className="lp-foot__rail"
        onPointerMove={(e) => {
          if (e.pointerType !== 'mouse' || document.documentElement.classList.contains('a11y-reduce-motion')) return;
          const el = railRef.current;
          if (!el) return;
          const rect = el.getBoundingClientRect();
          el.style.setProperty('--wx', `${(e.clientX - rect.left).toFixed(1)}px`);
          el.style.setProperty('--wy', `${(e.clientY - rect.top).toFixed(1)}px`);
        }}
      >
        <div className="lp-foot__glow" aria-hidden="true" />
        <div className="lp-foot__grid" aria-hidden="true" />
        <div className="lp-foot__spot" aria-hidden="true" />

        <div className="lp-foot__main">
          <div className="lp-foot__brand">
            <div className="lp-foot__brand-head">
              <span className="lnav__mark" style={{ width: 42, height: 42 }}>
                <img src="/logo.png" alt="" />
              </span>
              <span style={{ fontWeight: 700, fontSize: 18, letterSpacing: '-0.03em', color: '#f0f6fc' }}>
                BISIG
              </span>
            </div>
            <p className="lp-foot__desc">
              Bidirectional Interface for Sign Intelligence &amp; Gestures — connecting Filipino Sign Language and spoken English through pose estimation and vision-language models.
            </p>
          </div>

          <nav className="lp-foot__nav" aria-label="Footer navigation">
            <div>
              <p className="lp-foot__col-title">Workspace</p>
              <ul className="lp-foot__list">
                <li>
                  <button type="button" className="lp-foot__link" onClick={() => navigate('home')}>
                    Home
                  </button>
                </li>
                <li>
                  <button type="button" className="lp-foot__link" onClick={() => navigate('translator')}>
                    Translator
                  </button>
                </li>
                <li>
                  <button type="button" className="lp-foot__link" onClick={() => navigate('learn')}>
                    FSL Dictionary
                  </button>
                </li>
                <li>
                  <button type="button" className="lp-foot__link" onClick={() => navigate('directory')}>
                    Sign-Link Directory
                  </button>
                </li>
              </ul>
            </div>

            <div>
              <p className="lp-foot__col-title">Research</p>
              <ul className="lp-foot__list">
                <li>
                  <button type="button" className="lp-foot__link" onClick={() => navigate('about')}>
                    Research &amp; Team
                  </button>
                </li>
                <li>
                  <a href="/public.pdf" target="_blank" rel="noopener noreferrer" className="lp-foot__link">
                    Thesis Paper (PDF)
                  </a>
                </li>
                <li>
                  <a
                    href="https://huggingface.co/datasets/Golgrax/bisig-fsl-dataset"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="lp-foot__link"
                  >
                    FSL Dataset
                  </a>
                </li>
                <li>
                  <a
                    href="https://github.com/Golgrax/BISIG"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="lp-foot__link"
                  >
                    GitHub Repository
                  </a>
                </li>
              </ul>
            </div>
          </nav>

          <div className="lp-foot__meta">
            <button
              type="button"
              className="lp-foot__top"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            >
              <ArrowUp size={14} aria-hidden="true" />
              <span>Back to top</span>
            </button>
            <a
              href="mailto:benjo@pro.space"
              className="lp-foot__legal-btn"
              style={{ border: '1px solid #30363d' }}
            >
              <Mail size={14} aria-hidden="true" /> Contact team
            </a>
          </div>
        </div>

        <div className="lp-foot__legal">
          <span className="lp-foot__copy">
            © 2026 BISIG Initiative · Apache License 2.0
          </span>
          <div className="lp-foot__legal-links">
            <a
              href="https://github.com/Golgrax/BISIG"
              target="_blank"
              rel="noopener noreferrer"
              className="lp-foot__legal-btn"
            >
              <Github size={14} aria-hidden="true" /> GitHub
            </a>
            <a
              href="https://huggingface.co/datasets/Golgrax/bisig-fsl-dataset"
              target="_blank"
              rel="noopener noreferrer"
              className="lp-foot__legal-btn"
            >
              <ExternalLink size={14} aria-hidden="true" /> Hugging Face
            </a>
            <a href="/public.pdf" target="_blank" rel="noopener noreferrer" className="lp-foot__legal-btn">
              <FileText size={14} aria-hidden="true" /> Paper
            </a>
          </div>
        </div>

        <div className="lp-foot__wordmark" aria-hidden="true">
          <div className="lp-foot__big">BISIG</div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
