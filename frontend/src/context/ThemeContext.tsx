import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n";

export type StudioTheme = "light" | "dark";
export type ExperienceMode = "simple" | "pro";

const THEME_KEY = "ach.theme";
const EXP_KEY = "ach.expMode";

function readInitialTheme(): StudioTheme {
  if (typeof window === "undefined") return "light";
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // ignore storage errors
  }
  return "light";
}

function readInitialExpMode(): ExperienceMode {
  if (typeof window === "undefined") return "simple";
  try {
    const saved = window.localStorage.getItem(EXP_KEY);
    if (saved === "pro" || saved === "simple") return saved;
  } catch {
    // ignore storage errors
  }
  return "simple";
}

interface ThemeContextValue {
  theme: StudioTheme;
  isDark: boolean;
  setTheme: (next: StudioTheme) => void;
  toggleTheme: () => void;
  expMode: ExperienceMode;
  isPro: boolean;
  isSimple: boolean;
  setExpMode: (next: ExperienceMode) => void;
  toggleExpMode: () => void;
  /** Returns approachable plain language in Simple mode, or precise engineering terminology in Pro mode. */
  label: (simpleZh: string, simpleEn: string, proZh?: string, proEn?: string) => string;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "light",
  isDark: false,
  setTheme: () => {},
  toggleTheme: () => {},
  expMode: "simple",
  isPro: false,
  isSimple: true,
  setExpMode: () => {},
  toggleExpMode: () => {},
  label: (zh) => zh,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { isEn } = useI18n();
  const [theme, setThemeState] = useState<StudioTheme>(readInitialTheme);
  const [expMode, setExpModeState] = useState<ExperienceMode>(readInitialExpMode);

  const setTheme = useCallback((next: StudioTheme) => {
    setThemeState(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [setTheme, theme]);

  const setExpMode = useCallback((next: ExperienceMode) => {
    setExpModeState(next);
    try {
      window.localStorage.setItem(EXP_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const toggleExpMode = useCallback(() => {
    setExpMode(expMode === "simple" ? "pro" : "simple");
  }, [expMode, setExpMode]);

  useEffect(() => {
    if (theme === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
  }, [theme]);

  const label = useCallback(
    (simpleZh: string, simpleEn: string, proZh?: string, proEn?: string) => {
      if (expMode === "pro" && proZh !== undefined) {
        return isEn ? proEn || simpleEn : proZh;
      }
      return isEn ? simpleEn : simpleZh;
    },
    [expMode, isEn]
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      isDark: theme === "dark",
      setTheme,
      toggleTheme,
      expMode,
      isPro: expMode === "pro",
      isSimple: expMode === "simple",
      setExpMode,
      toggleExpMode,
      label,
    }),
    [expMode, label, setExpMode, setTheme, theme, toggleExpMode, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
