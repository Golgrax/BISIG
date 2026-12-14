import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Shield,
  Sun,
  User,
  X,
} from 'lucide-react';
import type { ThemePref } from '../App';

export type PageId = 'home' | 'translator' | 'learn' | 'studio' | 'directory' | 'about' | 'dashboard' | 'admin';

interface NavbarProps {
  page: PageId;
  setPage: (p: PageId) => void;
  onOpenPanel: (type: 'history' | 'auth' | 'profile', mode?: 'login' | 'signup') => void;
  user: any;
  onLogout: () => void;
  themePref: ThemePref;
  setThemePref: (pref: ThemePref) => void;
  darkMode: boolean;
}

const Navbar: React.FC<NavbarProps> = ({
  page,
  setPage,
  onOpenPanel,
  user,
  onLogout,
  themePref,
  setThemePref,
  darkMode,
}) => {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);

  const navRef = useRef<HTMLElement>(null);
  const progressRef = useRef<HTMLSpanElement>(null);
  const linkRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const accountRef = useRef<HTMLDivElement>(null);
  const themeRef = useRef<HTMLDivElement>(null);

  const navItems: { id: PageId; label: string }[] = [
    { id: 'home', label: 'Home' },
    { id: 'translator', label: 'Translator' },
    { id: 'learn', label: 'Dictionary' },
    { id: 'studio', label: 'Studio' },
    { id: 'directory', label: 'Directory' },
    { id: 'about', label: 'Research' },
    ...(user ? [{ id: 'dashboard' as PageId, label: 'Dashboard' }] : []),
    ...(user?.isAdmin ? [{ id: 'admin' as PageId, label: 'Admin' }] : []),
  ];

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const h = document.documentElement.scrollHeight - window.innerHeight;
      setScrolled((was) => (was ? y > 8 : y > 24));
      if (progressRef.current) {
        progressRef.current.style.transform = `scaleX(${h > 0 ? Math.min(1, Math.max(0, y / h)) : 0})`;
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [page, darkMode]);

  useLayoutEffect(() => {
    const measure = () => {
      const el = linkRefs.current[page];
      setPill(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [page, scrolled, user]);

  useEffect(() => {
    document.body.style.overflow = menuOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!accountOpen && !themeOpen) return;
    const onClick = (e: MouseEvent) => {
      if (accountOpen && accountRef.current && !accountRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
      if (themeOpen && themeRef.current && !themeRef.current.contains(e.target as Node)) {
        setThemeOpen(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [accountOpen, themeOpen]);

  const navigate = (target: PageId) => {
    setPage(target);
    setMenuOpen(false);
    setAccountOpen(false);
    setThemeOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const cls = ['lnav', scrolled && 'is-scrolled', menuOpen && 'is-menu']
    .filter(Boolean)
    .join(' ');

  const ThemeIcon = themePref === 'system' ? Monitor : darkMode ? Moon : Sun;
  const themeLabel =
    themePref === 'system'
      ? `Theme: System (${darkMode ? 'Dark' : 'Light'})`
      : `Theme: ${themePref === 'dark' ? 'Dark' : 'Light'}`;

  return (
    <>
      <nav ref={navRef} className={cls} aria-label="Main navigation">
        <div className="lnav__inner">
          <button
            type="button"
            className="lnav__brand"
            onClick={() => navigate('home')}
            aria-label="BISIG home"
          >
            <span className="lnav__mark">
              <img src="/logo.png" alt="" />
            </span>
            <span>BISIG</span>
          </button>

          <div className="lnav__links">
            <span
              className="lnav__pill"
              aria-hidden="true"
              style={pill ? { transform: `translateX(${pill.x}px)`, width: pill.w, opacity: 1 } : { opacity: 0 }}
            />
            {navItems.map((item) => (
              <button
                key={item.id}
                ref={(el) => {
                  linkRefs.current[item.id] = el;
                }}
                type="button"
                className={`lnav__link${page === item.id ? ' is-active' : ''}`}
                aria-current={page === item.id ? 'page' : undefined}
                onClick={() => navigate(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="lnav__actions">
            <div ref={themeRef} className="am">
              <button
                type="button"
                className="lnav__icon"
                onClick={() => setThemeOpen((o) => !o)}
                aria-expanded={themeOpen}
                aria-label={themeLabel}
                title={themeLabel}
              >
                <ThemeIcon aria-hidden="true" />
              </button>
              {themeOpen && (
                <div className="am__menu" role="menu" aria-label="Appearance theme" style={{ width: 176 }}>
                  <div className="am__who" style={{ padding: '8px 12px' }}>
                    <span style={{ marginTop: 0 }}>Appearance</span>
                  </div>
                  {(
                    [
                      { id: 'system', label: 'Sync with browser', Icon: Monitor },
                      { id: 'light', label: 'Light', Icon: Sun },
                      { id: 'dark', label: 'Dark', Icon: Moon },
                    ] as const
                  ).map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      className="am__item"
                      role="menuitemradio"
                      aria-checked={themePref === id}
                      onClick={() => {
                        setThemePref(id);
                        setThemeOpen(false);
                      }}
                    >
                      <Icon aria-hidden="true" />
                      <span style={{ flex: 1 }}>{label}</span>
                      {themePref === id && <Check size={14} style={{ color: 'var(--green-ink)' }} aria-hidden="true" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              className="lnav__icon"
              onClick={() => onOpenPanel('history')}
              aria-label="Translation activity"
              title="Translation activity"
            >
              <History aria-hidden="true" />
            </button>

            {user ? (
              <div ref={accountRef} className="am">
                <button
                  type="button"
                  className="am__btn"
                  onClick={() => setAccountOpen((o) => !o)}
                  aria-expanded={accountOpen}
                  aria-label="Account menu"
                >
                  <span className="am__avatar">
                    {(user.username || 'U').charAt(0).toUpperCase()}
                  </span>
                  <span style={{ maxWidth: 96, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {user.username}
                  </span>
                </button>
                {accountOpen && (
                  <div className="am__menu" role="menu">
                    <div className="am__who">
                      <b>{user.username}</b>
                      <span>
                        {user.isAdmin ? 'Administrator' : 'Community member'}
                        {user.emailVerified === false ? ' · Unverified email' : ''}
                      </span>
                    </div>
                    {user.emailVerified === false && (
                      <button
                        type="button"
                        className="am__item"
                        role="menuitem"
                        style={{ color: 'var(--amber)', fontWeight: 600 }}
                        onClick={() => {
                          setAccountOpen(false);
                          onOpenPanel('auth', 'verifyEmail' as any);
                        }}
                      >
                        <Shield aria-hidden="true" /> Verify email now
                      </button>
                    )}
                    <button
                      type="button"
                      className="am__item"
                      role="menuitem"
                      onClick={() => {
                        setAccountOpen(false);
                        onOpenPanel('profile');
                      }}
                    >
                      <User aria-hidden="true" /> Profile
                    </button>
                    <button
                      type="button"
                      className="am__item"
                      role="menuitem"
                      onClick={() => navigate('dashboard')}
                    >
                      <LayoutDashboard aria-hidden="true" /> Dashboard
                    </button>
                    {user.isAdmin && (
                      <button
                        type="button"
                        className="am__item"
                        role="menuitem"
                        onClick={() => navigate('admin')}
                      >
                        <Shield aria-hidden="true" /> Admin panel
                      </button>
                    )}
                    <button
                      type="button"
                      className="am__item am__item--out"
                      role="menuitem"
                      onClick={() => {
                        setAccountOpen(false);
                        onLogout();
                      }}
                    >
                      <LogOut aria-hidden="true" /> {user.emailVerified === false ? 'Sign out (deletes account)' : 'Sign out'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className="lnav__signin"
                  onClick={() => onOpenPanel('auth', 'login')}
                >
                  Sign in
                </button>
                {page !== 'translator' && (
                  <button
                    type="button"
                    className="lnav__cta"
                    onClick={() => navigate('translator')}
                  >
                    <span>Open Translator</span>
                    <ArrowRight aria-hidden="true" />
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              className="lnav__burger"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>

          <span
            ref={progressRef}
            className={`lnav__progress${page === 'home' ? ' is-visible' : ''}`}
            aria-hidden="true"
          />
        </div>
      </nav>

      <div className={`lnav-sheet${menuOpen ? ' is-open' : ''}`} aria-hidden={!menuOpen}>
        <div className="lnav-sheet__links">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`lnav-sheet__link${page === item.id ? ' is-active' : ''}`}
              onClick={() => navigate(item.id)}
            >
              <span>{item.label}</span>
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          ))}
        </div>
        <div style={{ padding: '10px 4px 2px' }}>
          <div className="bsg-seg" style={{ width: '100%' }} role="group" aria-label="Appearance theme">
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
        <div className="lnav-sheet__foot">
          {!user ? (
            <>
              <button
                type="button"
                className="btn btn-outline"
                style={{ flex: 1 }}
                onClick={() => {
                  setMenuOpen(false);
                  onOpenPanel('auth', 'login');
                }}
              >
                Sign in
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                onClick={() => navigate('translator')}
              >
                Open Translator
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-danger"
              style={{ flex: 1 }}
              onClick={() => {
                setMenuOpen(false);
                onLogout();
              }}
            >
              Sign out
            </button>
          )}
        </div>
      </div>

      {menuOpen && (
        <button
          type="button"
          className="lnav-scrim"
          aria-label="Close navigation menu"
          onClick={() => setMenuOpen(false)}
        />
      )}
    </>
  );
};

export default Navbar;
