"use client";

import type { ReactNode } from "react";
import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Sidebar from "@/components/layout/Sidebar";
import Topbar from "@/components/layout/Topbar";
import AdminBottomNav from "@/components/layout/AdminBottomNav";
import GorevEkranMesajiOverlay from "@/components/gorev/GorevEkranMesajiOverlay";
import { ActiveKurumBranding } from "@/components/branding/KurumLogo";
import { KurumProvider } from "@/lib/contexts/KurumContext";
import { useAdminSidebarCollapse } from "@/hooks/useAdminSidebarCollapse";
import { useAdminTheme } from "@/hooks/useAdminTheme";
import "@/app/admin-aura-clay.css";

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const {
    isSidebarWide,
    isDesktop,
    mobileDrawerOpen,
    toggle: toggleSidebar,
    openMobileDrawer,
    closeMobileDrawer,
  } = useAdminSidebarCollapse();
  const { theme, toggleTheme } = useAdminTheme();
  const prevIsDesktopRef = useRef(isDesktop);
  const [bpSwitching, setBpSwitching] = useState(false);

  useEffect(() => {
    if (prevIsDesktopRef.current === isDesktop) return;
    prevIsDesktopRef.current = isDesktop;
    setBpSwitching(true);
    const raf = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => setBpSwitching(false));
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isDesktop]);

  useEffect(() => {
    closeMobileDrawer();
  }, [pathname, closeMobileDrawer]);

  // Global klavye kısayolu: [ (masaüstünde sidebar aç/kapat — Koç portalıyla aynı)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "[" || !isDesktop || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      e.preventDefault();
      toggleSidebar();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isDesktop, toggleSidebar]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMobileDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileDrawerOpen, closeMobileDrawer]);

  useEffect(() => {
    if (isDesktop || !mobileDrawerOpen) return;
    const scrollY = window.scrollY;
    const body = document.body;
    const prev = {
      overflow: body.style.overflow,
      position: body.style.position,
      top: body.style.top,
      width: body.style.width,
    };
    body.style.overflow = "hidden";
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.width = "100%";
    return () => {
      body.style.overflow = prev.overflow;
      body.style.position = prev.position;
      body.style.top = prev.top;
      body.style.width = prev.width;
      window.scrollTo(0, scrollY);
    };
  }, [isDesktop, mobileDrawerOpen]);

  const shellClass = [
    "app-container",
    isDesktop && isSidebarWide ? "admin-sidebar-expanded" : "admin-sidebar-collapsed",
    !isDesktop && mobileDrawerOpen ? "admin-mobile-drawer-open" : "",
    !isDesktop ? "admin-mobile-shell" : "",
    bpSwitching ? "admin-bp-switching" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <KurumProvider>
      <div className={shellClass} data-admin-theme={theme}>
        <Suspense fallback={null}>
          <Sidebar
            isOpen={isSidebarWide}
            isDesktop={isDesktop}
            onToggle={toggleSidebar}
            onCloseMobile={closeMobileDrawer}
            theme={theme}
          />
        </Suspense>
        {!isDesktop && mobileDrawerOpen && (
          <button
            type="button"
            className="sidebar-overlay show admin-sidebar-backdrop"
            aria-label="Menüyü kapat"
            onClick={closeMobileDrawer}
          />
        )}
        <div className="app-main">
          <Topbar
            onMenuClick={() => {
              if (!isDesktop) {
                if (mobileDrawerOpen) closeMobileDrawer();
                else openMobileDrawer();
                return;
              }
              toggleSidebar();
            }}
            isMobile={!isDesktop}
            isSidebarOpen={isSidebarWide}
            onSearchClick={() => {
              window.dispatchEvent(new CustomEvent("admin-open-command-palette"));
            }}
            theme={theme}
            onToggleTheme={toggleTheme}
          />
          <main className="app-content">{children}</main>
        </div>
        {!isDesktop && (
          <AdminBottomNav
            menuOpen={mobileDrawerOpen}
            onMenuClick={() => {
              if (mobileDrawerOpen) closeMobileDrawer();
              else openMobileDrawer();
            }}
            onSearchClick={() => {
              window.dispatchEvent(new CustomEvent("admin-open-command-palette"));
            }}
          />
        )}
        <ActiveKurumBranding />
        <GorevEkranMesajiOverlay />
      </div>
    </KurumProvider>
  );
}
