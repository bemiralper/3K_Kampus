"use client";

import { useCallback, useEffect, useState } from "react";
import { useMediaQuery } from "@/hooks/useMediaQuery";

const DESKTOP_STORAGE_KEY = "admin-sidebar-expanded";

export function useAdminSidebarCollapse() {
  const isDesktop = useMediaQuery("(min-width: 992px)");
  const [desktopExpanded, setDesktopExpanded] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(DESKTOP_STORAGE_KEY);
      if (saved === "false") setDesktopExpanded(false);
      else if (saved === "true") setDesktopExpanded(true);
      const legacy = localStorage.getItem("sidebarOpen");
      if (legacy !== null && saved === null) {
        setDesktopExpanded(JSON.parse(legacy));
      }
      localStorage.removeItem("sidebarOpen");
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (isDesktop) setMobileDrawerOpen(false);
  }, [isDesktop]);

  // Resize geçişlerinde stale mobile drawer açık kalmasın
  const effectiveMobileOpen = isDesktop ? false : mobileDrawerOpen;
  const isSidebarWide = isDesktop ? desktopExpanded : effectiveMobileOpen;

  const toggle = useCallback(() => {
    if (isDesktop) {
      setDesktopExpanded((prev) => {
        const next = !prev;
        try {
          localStorage.setItem(DESKTOP_STORAGE_KEY, String(next));
        } catch {
          /* ignore */
        }
        return next;
      });
      return;
    }
    setMobileDrawerOpen((prev) => !prev);
  }, [isDesktop]);

  const openMobileDrawer = useCallback(() => setMobileDrawerOpen(true), []);
  const closeMobileDrawer = useCallback(() => setMobileDrawerOpen(false), []);

  return {
    isSidebarWide,
    isDesktop,
    mobileDrawerOpen: effectiveMobileOpen,
    desktopExpanded,
    toggle,
    openMobileDrawer,
    closeMobileDrawer,
  };
}
