import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type Locale = "zh" | "en";

const STORAGE_KEY = "ach.locale";

function detectInitialLocale(): Locale {
  if (typeof window !== "undefined") {
    try {
      const qs = new URLSearchParams(window.location.search).get("lang");
      if (qs === "en" || qs === "zh") {
        window.localStorage.setItem(STORAGE_KEY, qs);
        return qs;
      }
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "en" || saved === "zh") return saved;
      const nav = (window.navigator?.language || "").toLowerCase();
      if (nav && !nav.startsWith("zh")) return "en";
    } catch {
      // ignore storage/navigation access issues
    }
  }
  return "zh";
}

interface I18nContextValue {
  locale: Locale;
  isEn: boolean;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  tr: (zh: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "zh",
  isEn: false,
  setLocale: () => {},
  toggleLocale: () => {},
  tr: (zh) => zh,
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detectInitialLocale);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === "zh" ? "en" : "zh");
  }, [locale, setLocale]);

  useEffect(() => {
    document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
    document.title =
      locale === "en" ? "CodeCrew · Multi-Agent Coding Studio" : "CodeCrew · AI 研发团队工作台";
  }, [locale]);

  const tr = useCallback(
    (zh: string, en: string) => (locale === "en" ? en : zh),
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, isEn: locale === "en", setLocale, toggleLocale, tr }),
    [locale, setLocale, toggleLocale, tr]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
