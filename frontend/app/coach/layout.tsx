"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/contexts/AuthContext";
import { canStayOnCoachPortal, getDefaultHomePath, toPortalInboxPath } from "@/lib/auth-routes";
import { KurumProvider } from "@/lib/contexts/KurumContext";
import CoachSidebar, { CoachBottomNav } from "@/components/coach/CoachSidebar";
import CoachTopbar from "@/components/coach/CoachTopbar";
import CoachCommandPalette from "@/components/coach/CoachCommandPalette";
import { CommunicationChatProvider } from "@/components/communication/CommunicationChatProvider";
import { useCoachSidebarCollapse } from "@/hooks/useCoachSidebarCollapse";
import { useCoachTheme } from "@/hooks/useCoachTheme";
import GorevEkranMesajiOverlay from "@/components/gorev/GorevEkranMesajiOverlay";
import { ActiveKurumBranding } from "@/components/branding/KurumLogo";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import "./coach.css";
import "./coach-theme.css";
import "./coach-aura.css";

const PAGE_TITLES: Record<string, string> = {
  "/coach/dashboard": "Bugün",
  "/coach/bildirimler": "Bildirimler",
  "/coach/ogrenciler": "Öğrencilerim",
  "/coach/dogum-gunleri": "Doğum Günleri",
  "/coach/profil": "Profilim",
  "/coach/profil/istatistikler": "İstatistiklerim",
  "/coach/odev/kontrol": "Ödev Kontrol",
  "/coach/odev/ver": "Ödev Oluştur",
  "/coach/odev/calisma-programi": "Çalışma Programı",
  "/coach/odev/paketler": "Ödev Paketleri",
  "/coach/odev/kaynaklar": "Eğitim Kaynakları",
  "/coach/odev/kaynak-havuzu": "Kitap Atamaları",
  "/coach/yoklama": "Günlük Yoklama",
  "/coach/yoklama-takibi": "Devam Analizi",
  "/coach/olcme-degerlendirme": "Sınav Listesi",
  "/coach/olcme-degerlendirme/yeni": "Yeni Sınav Oluştur",
  "/coach/olcme-degerlendirme/oturum-gruplari": "Oturum Grupları",
  "/coach/olcme-degerlendirme/salonlar": "Sınav Salonları",
  "/coach/kutuphane": "Kütüphane",
  "/coach/etut-merkezi": "Etüt Merkezi",
  "/coach/haftalik-program": "Haftalık Program",
  "/coach/gorusmeler": "Görüşmeler",
  "/coach/gorevler": "Görevler",
  "/coach/takvim": "Takvim",
  "/coach/sohbetler": "Sohbetler",
  "/coach/toplu-gonder": "Toplu Gönder",
  "/coach/toplu-gonder/gecmis": "Gönderim Geçmişi",
  "/coach/raporlar": "Raporlar",
};

function resolvePageTitle(pathname: string): string {
  if (/^\/coach\/gorevler\/[^/]+/.test(pathname)) return "Görev";
  if (pathname.startsWith("/coach/ogrenciler/")) return "Öğrenci";
  if (pathname.startsWith("/coach/odev/kontrol/") && pathname.endsWith("/rapor")) return "Ödev Sonuç Raporu";
  if (pathname.startsWith("/coach/odev/kontrol/")) return "Ödev Detayı";
  if (pathname.startsWith("/coach/odev/kaynak-havuzu/")) return "Kitap Atamaları · Öğrenci";
  if (pathname.startsWith("/coach/odev/kaynak-havuzu")) return "Kitap Atamaları";
  if (pathname.startsWith("/coach/odev/kaynaklar")) return "Eğitim Kaynakları";
  if (/^\/coach\/olcme-degerlendirme\/\d+/.test(pathname)) return "Sınav";
  if (pathname.startsWith("/coach/kutuphane/")) {
    if (pathname.includes("/atamalar")) return "Kütüphane · Öğrenci Atamaları";
    if (pathname.includes("/salonlar")) return "Kütüphane · Salonlar";
    if (pathname.includes("/dolaplar")) return "Kütüphane · Dolaplar";
    if (pathname.includes("/izinler")) return "Kütüphane · İzinler";
    if (pathname.includes("/ders-programi")) return "Kütüphane · Ders Programı";
    if (pathname.includes("/analitik")) return "Kütüphane · Analitik";
  }
  const sorted = Object.keys(PAGE_TITLES).sort((a, b) => b.length - a.length);
  const match = sorted.find((p) => pathname.startsWith(p));
  return match ? PAGE_TITLES[match] : "Koç Portalı";
}

export default function CoachLayout({ children }: { children: ReactNode }) {
  const { user, isLoading, isAuthenticated, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const {
    isSidebarWide,
    isDesktop,
    isPhone,
    layoutMode,
    mobileDrawerOpen,
    toggle: toggleSidebar,
    closeMobileDrawer,
  } = useCoachSidebarCollapse();
  const { theme, toggleTheme } = useCoachTheme();
  const [commandOpen, setCommandOpen] = useState(false);

  const pageTitle = useMemo(() => resolvePageTitle(pathname), [pathname]);

  // Global klavye kısayolları: ⌘K / Ctrl+K (komut paleti) ve [ (Türkçe Q: ⌥8 / AltGr+8 — sidebar aç/kapat)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isK = e.key.toLowerCase() === "k" || e.code === "KeyK";
      if ((e.metaKey || e.ctrlKey) && !e.altKey && isK) {
        e.preventDefault();
        e.stopPropagation();
        setCommandOpen((prev) => !prev);
        return;
      }
      const isBracketLeft = e.key === "[" && !e.metaKey && (!e.ctrlKey || e.altKey);
      if (isBracketLeft && isDesktop && !commandOpen) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
          return;
        }
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isDesktop, commandOpen, toggleSidebar]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMobileDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileDrawerOpen, closeMobileDrawer]);

  useEffect(() => {
    if (isLoading) return;

    if (!isAuthenticated) {
      router.replace("/login");
      return;
    }

    if (!canStayOnCoachPortal(user)) {
      const inbox = toPortalInboxPath(user, pathname, window.location.search);
      router.replace(inbox || getDefaultHomePath(user));
    }
  }, [isLoading, isAuthenticated, user, router, pathname]);

  const handleLogout = () => {
    logout().then(() => router.push("/login"));
  };

  if (isLoading || !isAuthenticated || !canStayOnCoachPortal(user) || !user) {
    return (
      <div className="coach-auth-loading" style={{ padding: 24 }}>
        <PageLoadingCard label="Koç portalı yükleniyor…" style={{ maxWidth: 420 }} />
      </div>
    );
  }

  const shellClass = isSidebarWide ? " coach-sidebar-open" : " coach-shell-collapsed";

  return (
    <KurumProvider>
      <CommunicationChatProvider>
      <div className={`coach-shell coach-shell--${layoutMode}${shellClass}`} data-coach-theme={theme}>
        {!isDesktop && mobileDrawerOpen && (
          <button
            type="button"
            className="coach-sidebar-backdrop"
            aria-label="Menüyü kapat"
            onClick={closeMobileDrawer}
          />
        )}

        <CoachSidebar
          isOpen={isSidebarWide}
          isDesktop={isDesktop}
          isPhone={isPhone}
          mobileDrawerOpen={mobileDrawerOpen}
          onToggle={toggleSidebar}
          onCloseMobile={closeMobileDrawer}
          onLogout={handleLogout}
        />

        <div className="coach-main">
          <CoachTopbar
            title={pageTitle}
            user={user}
            sidebarOpen={isSidebarWide}
            onToggleSidebar={toggleSidebar}
            onLogout={handleLogout}
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenCommandPalette={() => setCommandOpen(true)}
          />
          <main className="coach-content">{children}</main>
        </div>

        <CoachBottomNav onMenuClick={toggleSidebar} menuOpen={mobileDrawerOpen} />
      </div>
      <CoachCommandPalette
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
      <ActiveKurumBranding />
      <GorevEkranMesajiOverlay />
      </CommunicationChatProvider>
    </KurumProvider>
  );
}
