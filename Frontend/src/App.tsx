import React, { useCallback, useEffect, useState } from "react";
import Navbar, { type PageId } from "./components/Navbar";
import Footer from "./components/Footer";
import LandingPage, { type TranslatorPrefill } from "./components/LandingPage";
import TranslatorPage from "./components/TranslatorPage";
import DictionaryPage from "./components/DictionaryPage";
import DirectoryPage from "./components/DirectoryPage";
import ResearchPage from "./components/ResearchPage";
import DashboardPage from "./components/DashboardPage";
import AdminDashboard from "./components/AdminDashboard";
import SidePanel from "./components/SidePanel";
import AccessibilityWidget from "./components/AccessibilityWidget";
import { ToastProvider, useToast } from "./components/Toast";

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
  const [page, setPage] = useState<PageId>(() => (initialSharedSign ? "learn" : "home"));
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
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [user, setUser] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);

  const [translatorPrefill, setTranslatorPrefill] = useState<TranslatorPrefill | null>(null);
  const [dictionaryCategory, setDictionaryCategory] = useState<string>("All");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    try {
      localStorage.setItem("bisig_theme_pref", themePref);
    } catch {
      /* ignore storage errors */
    }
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
        fetchHistory(u.userId);
      } catch {
        /* ignore malformed session */
      }
    }
  }, [fetchHistory]);

  const onLogin = async (email: string, pass: string): Promise<string | null> => {
    try {
      const response = await fetch(`${LOCAL_API}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: email, password: pass }),
      });
      const data = await response.json();
      if (data.success) {
        const u = {
          userId: data.userId,
          username: data.username,
          isAdmin: data.isAdmin,
        };
        setUser(u);
        localStorage.setItem("bisig_user", JSON.stringify(u));
        fetchHistory(data.userId);
        setIsPanelOpen(false);
        toast.success(`Signed in as ${data.username}`);
        return null;
      }
      return data.message || "Invalid credentials";
    } catch {
      return "Unable to reach authentication service.";
    }
  };

  const onSignup = async (email: string, pass: string): Promise<string | null> => {
    try {
      const response = await fetch(`${LOCAL_API}/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: email, password: pass }),
      });
      const data = await response.json();
      if (data.success) {
        return await onLogin(email, pass);
      }
      return data.message || "Could not create account";
    } catch {
      return "Unable to reach authentication service.";
    }
  };

  const onLogout = () => {
    setUser(null);
    setHistory([]);
    localStorage.removeItem("bisig_user");
    setIsPanelOpen(false);
    if (page === "dashboard" || page === "admin") setPage("home");
    toast.info("Signed out.");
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
        {page === "translator" && (
          <TranslatorPage
            addToHistory={addToHistory}
            user={user}
            fetchHistory={fetchHistory}
            prefill={translatorPrefill}
            onConsumedPrefill={() => setTranslatorPrefill(null)}
          />
        )}
        {page === "learn" && (
          <DictionaryPage
            initialCategory={dictionaryCategory}
            initialSign={initialSharedSign}
            onOpenInTranslator={(word) =>
              openTranslator({ text: word, lang: "fsl", format: "skeleton", tab: "t2s" })
            }
          />
        )}
        {page === "directory" && <DirectoryPage />}
        {page === "about" && <ResearchPage />}
        {page === "dashboard" && <DashboardPage user={user} />}
        {page === "admin" && <AdminDashboard />}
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
        onOpenDashboard={() => setPage("dashboard")}
        onLogout={onLogout}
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
