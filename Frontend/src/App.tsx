import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import Navbar, { type PageId } from "./components/Navbar";
import Footer from "./components/Footer";
import LandingPage, { type TranslatorPrefill } from "./components/LandingPage";
import SidePanel, { type SignupParams } from "./components/SidePanel";
import AccessibilityWidget from "./components/AccessibilityWidget";
import UnverifiedLogoutModal from "./components/UnverifiedLogoutModal";
import { ToastProvider, useToast } from "./components/Toast";

const TranslatorPage = lazy(() => import("./components/TranslatorPage"));
const DictionaryPage = lazy(() => import("./components/DictionaryPage"));
const DirectoryPage = lazy(() => import("./components/DirectoryPage"));
const ResearchPage = lazy(() => import("./components/ResearchPage"));
const StudioPage = lazy(() => import("./components/studio/StudioPage"));
const DashboardPage = lazy(() => import("./components/DashboardPage"));
const AdminDashboard = lazy(() => import("./components/AdminDashboard"));

export type ThemePref = "system" | "light" | "dark";

const LOCAL_API = "/api";

function getInitialThemePref(): ThemePref {
  try {
    const saved = localStorage.getItem("bisig_theme_pref");
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
  } catch {
    /* ignore storage errors */
  }
  return "system";
}

const AppInner: React.FC = () => {
  const toast = useToast();

  const [initialSharedSign] = useState<string | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get("sign");
    } catch {
      return null;
    }
  });
  const [initialStudioWord] = useState<string | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get("studio");
    } catch {
      return null;
    }
  });
  const [page, setPage] = useState<PageId>(() =>
    initialStudioWord ? "studio" : initialSharedSign ? "learn" : "home",
  );
  const [themePref, setThemePref] = useState<ThemePref>(getInitialThemePref);
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches,
  );

  useEffect(() => {
    const mql = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mql) return;
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  const darkMode = themePref === "system" ? systemDark : themePref === "dark";

  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [activePanel, setActivePanel] = useState<"history" | "auth" | "profile">("history");
  const [authMode, setAuthMode] = useState<"login" | "signup" | "verifyEmail">("login");
  const [user, setUser] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [showLogoutWarn, setShowLogoutWarn] = useState(false);
  const [deletingUnverified, setDeletingUnverified] = useState(false);

  const [translatorPrefill, setTranslatorPrefill] = useState<TranslatorPrefill | null>(null);
  const [dictionaryCategory, setDictionaryCategory] = useState<string>("All");
  const [studioPrefill, setStudioPrefill] = useState<{
    word?: string | null;
    lang?: "fsl" | "asl";
    editId?: number | null;
  } | null>(() => (initialStudioWord ? { word: initialStudioWord, lang: "fsl" } : null));

  const didMountThemeRef = useRef(false);

  useEffect(() => {
    const root = document.documentElement;
    try {
      localStorage.setItem("bisig_theme_pref", themePref);
    } catch {
      /* ignore storage errors */
    }

    if (!didMountThemeRef.current) {
      didMountThemeRef.current = true;
      root.classList.toggle("dark", darkMode);
      return;
    }

    const reduceMotion =
      root.classList.contains("a11y-reduce-motion") ||
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

    if (reduceMotion) {
      root.classList.toggle("dark", darkMode);
      return;
    }

    root.classList.add("theme-smooth");
    root.classList.toggle("dark", darkMode);
    const t = window.setTimeout(() => {
      root.classList.remove("theme-smooth");
    }, 280);
    return () => window.clearTimeout(t);
  }, [darkMode, themePref]);

  const fetchHistory = useCallback(async (userId: string) => {
    try {
      const response = await fetch(`${LOCAL_API}/history/${userId}`);
      const data = await response.json();
      setHistory(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    const savedUser = localStorage.getItem("bisig_user");
    if (savedUser) {
      try {
        const u = JSON.parse(savedUser);
        setUser(u);
        if (u?.userId) {
          fetchHistory(u.userId);
          fetch(`${LOCAL_API}/user-stats/${u.userId}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (data?.success) {
                const synced = {
                  ...u,
                  username: data.username || u.username,
                  isAdmin: !!data.isAdmin,
                  emailVerified: data.emailVerified !== false,
                };
                setUser(synced);
                localStorage.setItem("bisig_user", JSON.stringify(synced));
              }
            })
            .catch(() => {});
        }
      } catch {
        /* ignore malformed session */
      }
    }
  }, [fetchHistory]);

  const onLogin = async (
    email: string,
    pass: string,
  ): Promise<{ error?: string | null; emailVerified?: boolean } | string | null> => {
    try {
      const response = await fetch(`${LOCAL_API}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: email, password: pass }),
      });
      const data = await response.json();
      if (data.success) {
        const emailVerified = data.emailVerified !== false;
        const u = {
          userId: data.userId,
          username: data.username,
          isAdmin: !!data.isAdmin,
          emailVerified,
        };
        setUser(u);
        localStorage.setItem("bisig_user", JSON.stringify(u));
        fetchHistory(data.userId);
        if (!emailVerified) {
          toast.info("Email verification required to unlock account security.");
          return { emailVerified: false };
        }
        setIsPanelOpen(false);
        toast.success(`Signed in as ${data.username}`);
        return { emailVerified: true };
      }
      return data.message || "Invalid credentials";
    } catch {
      return "Unable to reach authentication service.";
    }
  };

  const onSignup = async (
    params: SignupParams,
  ): Promise<string | { error?: string | null; recoveryKey?: string; emailSent?: boolean } | null> => {
    try {
      const response = await fetch(`${LOCAL_API}/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: params.email,
          password: params.password,
          captchaId: params.captchaId,
          captchaAnswer: params.captchaAnswer,
          website: params.website,
        }),
      });
      const data = await response.json();
      if (data.success) {
        const u = {
          userId: data.userId,
          username: data.username || params.email.trim(),
          isAdmin: !!data.isAdmin,
          emailVerified: false,
        };
        setUser(u);
        localStorage.setItem("bisig_user", JSON.stringify(u));
        fetchHistory(data.userId);
        return { recoveryKey: data.recoveryKey, emailSent: !!data.emailSent };
      }
      return data.message || "Could not create account";
    } catch {
      return "Unable to reach authentication service.";
    }
  };

  const handleEmailVerified = () => {
    setUser((prev: any) => {
      if (!prev) return prev;
      const updated = { ...prev, emailVerified: true };
      localStorage.setItem("bisig_user", JSON.stringify(updated));
      return updated;
    });
    toast.success("Email verified! Account security features are unlocked.");
  };

  const openVerifyEmailDrawer = () => {
    setAuthMode("verifyEmail");
    setActivePanel("auth");
    setIsPanelOpen(true);
  };

  const finishLogoutCleanup = (message: string) => {
    setUser(null);
    setHistory([]);
    localStorage.removeItem("bisig_user");
    setIsPanelOpen(false);
    setShowLogoutWarn(false);
    if (page === "dashboard" || page === "admin") setPage("home");
    toast.info(message);
  };

  const onLogout = () => {
    if (user && user.emailVerified === false) {
      setShowLogoutWarn(true);
      return;
    }
    finishLogoutCleanup("Signed out.");
  };

  const confirmDeleteUnverifiedLogout = async () => {
    if (!user?.userId) {
      finishLogoutCleanup("Signed out.");
      return;
    }
    setDeletingUnverified(true);
    try {
      await fetch(`${LOCAL_API}/auth/delete-unverified`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.userId }),
      });
    } catch {
      /* ensure client signs out cleanly */
    } finally {
      setDeletingUnverified(false);
    }
    finishLogoutCleanup("Unverified account permanently deleted.");
  };

  const addToHistory = async (entry: { mode: "t2s" | "s2t"; text: string; time?: string }) => {
    const normalizedText = entry.text.trim();
    if (!normalizedText) return;

    if (user) {
      try {
        await fetch(`${LOCAL_API}/history`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: user.userId,
            mode: entry.mode,
            text: normalizedText,
          }),
        });
        await fetchHistory(user.userId);
      } catch (err) {
        console.error(err);
      }
    } else {
      setHistory((prev) => {
        const filtered = prev.filter(
          (item) =>
            !(
              item.text.trim().toLowerCase() === normalizedText.toLowerCase() &&
              item.mode === entry.mode
            ),
        );
        return [{ ...entry, text: normalizedText, time: "Just now" }, ...filtered];
      });
    }
  };

  const openTranslator = (prefill?: TranslatorPrefill) => {
    if (prefill) setTranslatorPrefill(prefill);
    setPage("translator");
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const openDictionary = (category = "All") => {
    setDictionaryCategory(category);
    setPage("learn");
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const openStudio = (opts?: { word?: string | null; lang?: "fsl" | "asl"; editId?: number | null }) => {
    setStudioPrefill(opts || { word: "you", lang: "fsl" });
    setPage("studio");
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  return (
    <div className="bisig-app">
      <Navbar
        page={page}
        setPage={setPage}
        onOpenPanel={(t, m) => {
          setActivePanel(t);
          if (m) setAuthMode(m);
          setIsPanelOpen(true);
        }}
        user={user}
        onLogout={onLogout}
        themePref={themePref}
        setThemePref={setThemePref}
        darkMode={darkMode}
      />

      <main className="bisig-main">
        {page === "home" && (
          <LandingPage
            onOpenTranslator={openTranslator}
            onOpenDictionary={openDictionary}
            onNavigate={setPage}
          />
        )}
        <Suspense
          fallback={
            <div className="bsg-container bisig-page" style={{ padding: "56px 20px", textAlign: "center", color: "var(--fg-muted)" }}>
              Loading view…
            </div>
          }
        >
          {page === "translator" && (
            <TranslatorPage
              addToHistory={addToHistory}
              user={user}
              fetchHistory={fetchHistory}
              prefill={translatorPrefill}
              onConsumedPrefill={() => setTranslatorPrefill(null)}
              onOpenStudio={(word, lang) => openStudio({ word, lang })}
            />
          )}
          {page === "learn" && (
            <DictionaryPage
              initialCategory={dictionaryCategory}
              initialSign={initialSharedSign}
              onOpenInTranslator={(word) =>
                openTranslator({ text: word, lang: "fsl", format: "skeleton", tab: "t2s" })
              }
              onOpenStudio={(word) => openStudio({ word, lang: "fsl" })}
            />
          )}
          {page === "studio" && (
            <StudioPage
              user={user}
              initialWord={studioPrefill?.word}
              initialLang={studioPrefill?.lang}
              reviewEditId={studioPrefill?.editId}
              onConsumedInitial={() => setStudioPrefill(null)}
              onOpenAuth={() => {
                setActivePanel("auth");
                setAuthMode("login");
                setIsPanelOpen(true);
              }}
              onTestInTranslator={(word, lang) =>
                openTranslator({ text: word, lang, format: "avatar", tab: "t2s" })
              }
            />
          )}
          {page === "directory" && <DirectoryPage />}
          {page === "about" && <ResearchPage />}
          {page === "dashboard" && (
            <DashboardPage
              user={user}
              history={history}
              onNavigate={setPage}
              onOpenTranslator={openTranslator}
              onOpenDictionary={openDictionary}
              onOpenStudio={(opts) => openStudio(opts)}
              onOpenVerifyEmail={openVerifyEmailDrawer}
              onOpenAuth={() => {
                setActivePanel("auth");
                setAuthMode("login");
                setIsPanelOpen(true);
              }}
            />
          )}
          {page === "admin" && (
            <AdminDashboard
              user={user}
              onNavigate={setPage}
              onOpenStudioEdit={(editId) => openStudio({ editId })}
            />
          )}
        </Suspense>
      </main>

      <Footer setPage={setPage} />

      <SidePanel
        isOpen={isPanelOpen}
        type={activePanel}
        initialAuthMode={authMode}
        onClose={() => setIsPanelOpen(false)}
        data={history}
        user={user}
        onLogin={onLogin}
        onSignup={onSignup}
        onEmailVerified={handleEmailVerified}
        onOpenVerifyEmail={openVerifyEmailDrawer}
        onOpenDashboard={() => setPage("dashboard")}
        onNavigate={setPage}
        onLogout={onLogout}
      />

      <UnverifiedLogoutModal
        isOpen={showLogoutWarn}
        username={user?.username || ""}
        deleting={deletingUnverified}
        onCancel={() => setShowLogoutWarn(false)}
        onVerifyInstead={() => {
          setShowLogoutWarn(false);
          openVerifyEmailDrawer();
        }}
        onConfirmDeleteLogout={confirmDeleteUnverifiedLogout}
      />

      <AccessibilityWidget themePref={themePref} setThemePref={setThemePref} />
    </div>
  );
};

const App: React.FC = () => (
  <ToastProvider>
    <AppInner />
  </ToastProvider>
);

export default App;
