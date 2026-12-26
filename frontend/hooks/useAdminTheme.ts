"use client";

import { useCallback, useEffect, useState } from "react";

export type AdminTheme = "light" | "dark";

const STORAGE_KEY = "admin-portal-theme";
const THEME_EVENT = "admin-theme-change";

function readInitialTheme(): AdminTheme {
  if (typeof window === "undefined") return "light";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    /* localStorage kullanılamıyor */
  }
  return "light";
}

function applyTheme(next: AdminTheme) {
  document.documentElement.setAttribute("data-admin-theme", next);
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent<AdminTheme>(THEME_EVENT, { detail: next }));
}

export function useAdminTheme() {
  const [theme, setThemeState] = useState<AdminTheme>("light");

  useEffect(() => {
    const initial = readInitialTheme();
    setThemeState(initial);
    document.documentElement.setAttribute("data-admin-theme", initial);

    const onSync = (e: Event) => {
      const next = (e as CustomEvent<AdminTheme>).detail;
      if (next === "dark" || next === "light") {
        setThemeState(next);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && (e.newValue === "dark" || e.newValue === "light")) {
        setThemeState(e.newValue);
        document.documentElement.setAttribute("data-admin-theme", e.newValue);
      }
    };
    window.addEventListener(THEME_EVENT, onSync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(THEME_EVENT, onSync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setTheme = useCallback((next: AdminTheme) => {
    setThemeState(next);
    applyTheme(next);
  }, []);

  const toggleTheme = useCallback(() => {
    const current = readInitialTheme();
    const next: AdminTheme = current === "dark" ? "light" : "dark";
    setThemeState(next);
    applyTheme(next);
  }, []);

  return { theme, isDark: theme === "dark", setTheme, toggleTheme };
}
