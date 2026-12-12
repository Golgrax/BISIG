import React, { useCallback, useEffect, useState } from 'react';
import { Accessibility, BookOpen, Contrast, Link2, Minus, PauseCircle, Plus, RotateCcw, X } from 'lucide-react';
import type { ThemePref } from '../App';

interface AccessibilitySettings {
  fontLevel: 0 | 1 | 2 | 3;
  highContrast: boolean;
  highlightLinks: boolean;
  readableFont: boolean;
  reduceMotion: boolean;
}

const STORAGE_KEY = 'bisig_a11y';
const FONT_LABELS = ['Default', 'Large', 'Larger', 'Largest'] as const;

const DEFAULTS: AccessibilitySettings = {
  fontLevel: 0,
  highContrast: false,
  highlightLinks: false,
  readableFont: false,
  reduceMotion: false,
};

function loadSettings(): AccessibilitySettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return DEFAULTS;
  }
}

function applyClasses(s: AccessibilitySettings) {
  const html = document.documentElement;
  html.classList.remove('a11y-font-0', 'a11y-font-1', 'a11y-font-2', 'a11y-font-3');
  html.classList.add(`a11y-font-${s.fontLevel}`);
  html.classList.toggle('a11y-high-contrast', s.highContrast);
  html.classList.toggle('a11y-highlight-links', s.highlightLinks);
  html.classList.toggle('a11y-readable-font', s.readableFont);
  html.classList.toggle('a11y-reduce-motion', s.reduceMotion);
}

interface AccessibilityWidgetProps {
  themePref: ThemePref;
  setThemePref: (pref: ThemePref) => void;
}

/** Floating accessibility menu providing theme sync, text sizing, contrast, link underlines, readable font, and reduced motion. */
const AccessibilityWidget: React.FC<AccessibilityWidgetProps> = ({ themePref, setThemePref }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [settings, setSettings] = useState<AccessibilitySettings>(() => loadSettings());

  useEffect(() => {
    applyClasses(settings);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      /* ignore storage errors */
    }
  }, [settings]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const patch = useCallback((next: Partial<AccessibilitySettings>) => {
    setSettings((prev) => ({ ...prev, ...next }));
  }, []);

  const toggles: {
    key: keyof Omit<AccessibilitySettings, 'fontLevel'>;
    label: string;
    desc: string;
    Icon: typeof Contrast;
  }[] = [
    { key: 'highContrast', label: 'High contrast', desc: 'Stronger borders and text contrast.', Icon: Contrast },
    { key: 'highlightLinks', label: 'Highlight links', desc: 'Underline interactive links.', Icon: Link2 },
    { key: 'readableFont', label: 'System font', desc: 'Switch to standard system UI typography.', Icon: BookOpen },
    { key: 'reduceMotion', label: 'Reduce motion', desc: 'Disable non-essential animations.', Icon: PauseCircle },
  ];

  return (
    <div className="a11y-widget-root">
      {isOpen && (
        <div
          id="a11y-widget-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="a11y-widget-title"
          className="a11y-widget-panel"
        >
          <div className="bsg-card-h">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Accessibility size={16} style={{ color: 'var(--accent-ink)' }} aria-hidden="true" />
              <h2 id="a11y-widget-title">Accessibility</h2>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="btn btn-ghost btn-sm"
              style={{ width: 32, padding: 0 }}
              aria-label="Close accessibility panel"
            >
              <X size={15} />
            </button>
          </div>

          <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <p className="eyebrow" style={{ marginBottom: 8 }}>Theme</p>
              <div className="bsg-seg" style={{ width: '100%' }} role="group" aria-label="Theme preference">
                {(
                  [
                    { id: 'system', label: 'System' },
                    { id: 'light', label: 'Light' },
                    { id: 'dark', label: 'Dark' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    style={{ flex: 1 }}
                    aria-pressed={themePref === t.id}
                    onClick={() => setThemePref(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="eyebrow" style={{ marginBottom: 8 }}>Text size</p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => patch({ fontLevel: Math.max(0, settings.fontLevel - 1) as AccessibilitySettings['fontLevel'] })}
                  disabled={settings.fontLevel === 0}
                  className="btn btn-outline btn-sm"
                  style={{ width: 36, padding: 0 }}
                  aria-label="Decrease text size"
                >
                  <Minus size={15} />
                </button>
                <span
                  style={{
                    flex: 1,
                    textAlign: 'center',
                    fontSize: 'var(--text-sm)',
                    fontWeight: 500,
                    padding: '6px 0',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--muted)',
                  }}
                >
                  {FONT_LABELS[settings.fontLevel]}
                </span>
                <button
                  type="button"
                  onClick={() => patch({ fontLevel: Math.min(3, settings.fontLevel + 1) as AccessibilitySettings['fontLevel'] })}
                  disabled={settings.fontLevel === 3}
                  className="btn btn-outline btn-sm"
                  style={{ width: 36, padding: 0 }}
                  aria-label="Increase text size"
                >
                  <Plus size={15} />
                </button>
              </div>
            </div>

            {toggles.map(({ key, label, desc, Icon }) => {
              const active = settings[key];
              return (
                <div
                  key={key}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 6px',
                    borderRadius: 'var(--radius-md)',
                  }}
                >
                  <span
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 8,
                      border: '1px solid var(--border)',
                      display: 'grid',
                      placeItems: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Icon size={15} aria-hidden="true" />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 'var(--text-sm)', fontWeight: 500, color: 'var(--fg)' }}>{label}</div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-muted)' }}>{desc}</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={active}
                    aria-label={label}
                    className="bsg-switch"
                    onClick={() => patch({ [key]: !active })}
                  />
                </div>
              );
            })}
          </div>

          <div style={{ padding: '12px 14px', borderTop: '1px solid var(--border)', background: 'var(--muted)' }}>
            <button type="button" className="btn btn-outline btn-sm" style={{ width: '100%' }} onClick={() => setSettings(DEFAULTS)}>
              <RotateCcw size={14} aria-hidden="true" /> Reset to defaults
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setIsOpen((o) => !o)}
        className="a11y-widget-toggle"
        aria-expanded={isOpen}
        aria-controls="a11y-widget-panel"
        aria-label={isOpen ? 'Close accessibility options' : 'Accessibility options'}
        title="Accessibility options"
      >
        {isOpen ? <X size={18} /> : <Accessibility size={18} />}
      </button>
    </div>
  );
};

export default AccessibilityWidget;
