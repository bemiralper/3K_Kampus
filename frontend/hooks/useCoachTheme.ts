"use client";

import { useCallback, useEffect, useState } from "react";

export type CoachTheme = "light" | "dark";

const STORAGE_KEY = "coach-portal-theme";
const THEME_EVENT = "coach-theme-change";

function readInitialTheme(): CoachTheme {
  if (typeof window === "undefined") return "light";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    /* localStorage kullanılamıyor */
  }
  return "light";
}

function applyTheme(next: CoachTheme) {
  document.documentElement.setAttribute("data-coach-theme", next);
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent<CoachTheme>(THEME_EVENT, { detail: next }));
}

export function useCoachTheme() {
  const [theme, setThemeState] = useState<CoachTheme>("light");

  useEffect(() => {
    const initial = readInitialTheme();
    setThemeState(initial);
    document.documentElement.setAttribute("data-coach-theme", initial);

    const onSync = (e: Event) => {
      const next = (e as CustomEvent<CoachTheme>).detail;
      if (next === "dark" || next === "light") {
        setThemeState(next);
      }
    };
    window.addEventListener(THEME_EVENT, onSync);
    return () => {
      window.removeEventListener(THEME_EVENT, onSync);
    };
  }, []);

  const setTheme = useCallback((next: CoachTheme) => {
    setThemeState(next);
    applyTheme(next);
  }, []);

  const toggleTheme = useCallback(() => {
    const current = readInitialTheme();
    const next: CoachTheme = current === "dark" ? "light" : "dark";
    setThemeState(next);
    applyTheme(next);
  }, []);

  return { theme, isDark: theme === "dark", setTheme, toggleTheme };
}
