"use client";

import type { ReactNode } from "react";
import { Suspense, useEffect, useMemo } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/contexts/AuthContext";
import { canStayOnMuhasebePortal, getDefaultHomePath, toPortalInboxPath } from "@/lib/auth-routes";
import { KurumProvider } from "@/lib/contexts/KurumContext";
import MuhasebeSidebar, { MuhasebeBottomNav } from "@/components/muhasebe/MuhasebeSidebar";
import MuhasebeTopbar from "@/components/muhasebe/MuhasebeTopbar";
import { useMuhasebeSidebarCollapse } from "@/hooks/useMuhasebeSidebarCollapse";
import GorevEkranMesajiOverlay from "@/components/gorev/GorevEkranMesajiOverlay";
import { ActiveKurumBranding } from "@/components/branding/KurumLogo";
import { CommunicationChatProvider } from "@/components/communication/CommunicationChatProvider";
import MobileTableCards from "@/components/mobile/MobileTableCards";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import "./muhasebe.css";

const PAGE_TITLES: Record<string, string> = {
  "/muhasebe/dashboard": "Dashboard",
  "/muhasebe/bildirimler": "Bildirimler",
  "/muhasebe/ogrenci/liste": "Öğrenci Listesi",
  "/muhasebe/ogrenci/yeni-kayit": "Yeni Kayıt",
  "/muhasebe/ogrenci/misafir": "Tek Deneme Kayıt",
  "/muhasebe/olcme-degerlendirme": "Ölçme & Değerlendirme",
  "/muhasebe/odeme-takip": "Sözleşme/Tahsilat",
  "/muhasebe/iletisim/sohbetler": "WhatsApp",
  "/muhasebe/iletisim/sablonlar": "WhatsApp Şablonları",
  "/muhasebe/iletisim/toplu-gonder": "Toplu Gönderim",
  "/muhasebe/iletisim/kampanyalar": "Gönderim Takibi",
  "/muhasebe/finans": "Finans",
  "/muhasebe/personel": "Personel",
  "/muhasebe/personel/gorevlendirmeler": "Görevlendirmeler",
  "/muhasebe/gorevler": "Görevler",
  "/muhasebe/takvim": "Takvim",
  "/muhasebe/profil": "Profilim",
  "/muhasebe/kurum/egitim-tanimlari": "Eğitim Tanımları",
  "/muhasebe/kurum/egitim-paketleri": "Eğitim Paketleri",
  "/muhasebe/kurum/kimlik-cakismalari": "Kimlik Çakışmaları",
  "/muhasebe/etut-merkezi": "Etüt Merkezi",
  "/muhasebe/kutuphane": "Kütüphane",
};

function resolvePageTitle(pathname: string): string {
  if (pathname.startsWith("/muhasebe/ogrenci/liste/")) return "Öğrenci Detayı";
  if (pathname.startsWith("/muhasebe/ogrenci/misafir/yeni")) return "Tek deneme kayıt";
  if (pathname.startsWith("/muhasebe/ogrenci/misafir")) return "Tek Deneme Kayıt";
  if (pathname.startsWith("/muhasebe/olcme-degerlendirme")) {
    if (pathname.includes("/yeni")) return "Yeni Sınav";
    if (pathname.includes("/deneme-takvimi")) return "Deneme Takvimi";
    if (pathname.includes("/kazanimlar")) return "Konu & Kazanımlar";
    if (pathname.includes("/ayarlar")) return "Puan Katsayıları";
    if (pathname.includes("/oturum-gruplari")) return "Oturum grupları";
    if (pathname.includes("/salonlar")) return "Sınav salonları";
    if (pathname.includes("/daire-dizisi") || pathname.includes("/optik-formlar")) return "Optik Formlar";
    if (pathname.includes("/optik-okuma")) return "Optik Okuma";
    if (pathname.includes("/analiz")) return "Sonuç Analizi";
    if (pathname.includes("/karsilastirma")) return "Karşılaştırma";
    if (/\/olcme-degerlendirme\/\d+/.test(pathname)) return "Sınav";
    return "Sınav Listesi";
  }
  if (pathname.startsWith("/muhasebe/personel/") && !pathname.includes("gorevlendirmeler")) {
    if (/^\/muhasebe\/personel\/\d+/.test(pathname)) return "Personel Detayı";
  }
  if (pathname.startsWith("/muhasebe/finans/")) {
    if (pathname.includes("cari-hesaplar")) return "Finans · Cari Hesaplar";
    if (pathname.includes("gelir")) return "Finans · Gelir";
    if (pathname.includes("gider")) return "Finans · Gider";
    if (pathname.includes("rapor")) return "Finans · Raporlama";
    return "Finans";
  }
  if (pathname.startsWith("/muhasebe/odeme-takip/")) return "Sözleşme/Tahsilat";
  if (pathname.startsWith("/muhasebe/iletisim")) {
    if (pathname.includes("sablonlar")) return "WhatsApp · Şablonlar";
    if (pathname.includes("kampanyalar")) return "WhatsApp · Gönderim Takibi";
    if (pathname.includes("toplu-gonder")) return "WhatsApp · Toplu Gönderim";
    return "WhatsApp";
  }
  if (pathname.startsWith("/muhasebe/kurum/")) {
    if (pathname.includes("kimlik-cakismalari")) return "Kimlik Çakışmaları";
    if (pathname.includes("egitim-paketleri")) return "Eğitim Paketleri";
    if (pathname.includes("egitim-tanimlari")) return "Eğitim Tanımları";
    return "Kurum";
  }
  if (pathname.startsWith("/muhasebe/etut-merkezi/")) {
    if (pathname.includes("program-izin")) return "Etüt Merkezi · Zaman & İzin";
    if (pathname.includes("raporlar")) return "Etüt Merkezi · Analiz";
    if (pathname.includes("dolaplar")) return "Etüt Merkezi · Dolaplar";
    if (pathname.includes("ogrenci-kaynak")) return "Etüt Merkezi · Öğrenci Kaynak";
    return "Etüt Merkezi";
  }
  if (pathname.startsWith("/muhasebe/kutuphane/")) {
    if (pathname.includes("salonlar")) return "Kütüphane · Salonlar";
    if (pathname.includes("dolaplar")) return "Kütüphane · Dolaplar";
    if (pathname.includes("atamalar")) return "Kütüphane · Atamalar";
    if (pathname.includes("ders-programi")) return "Kütüphane · Ders Programı";
    if (pathname.includes("izinler")) return "Kütüphane · İzinler";
    if (pathname.includes("analitik")) return "Kütüphane · Analitik";
    return "Kütüphane";
  }
  if (pathname.startsWith("/muhasebe/akademik-planlama")) {
    if (pathname.includes("ders-operasyonlari")) return "Akademik · Ders Operasyonları";
    if (pathname.includes("ders-programi")) return "Akademik · Ders Programı";
    if (pathname.includes("planlama")) return "Akademik · Planlama";
    if (pathname.includes("ozel-ders")) return "Akademik · Özel Ders";
    return "Akademik Operasyon";
  }
  const sorted = Object.keys(PAGE_TITLES).sort((a, b) => b.length - a.length);
  const match = sorted.find((p) => pathname.startsWith(p));
  return match ? PAGE_TITLES[match] : "Muhasebe Portalı";
}

export default function MuhasebeLayout({ children }: { children: ReactNode }) {
  const { user, isLoading, isAuthenticated, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const {
    isSidebarWide,
    isDesktop,
    mobileDrawerOpen,
    toggle: toggleSidebar,
    closeMobileDrawer,
  } = useMuhasebeSidebarCollapse();

  const pageTitle = useMemo(() => resolvePageTitle(pathname), [pathname]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMobileDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileDrawerOpen, closeMobileDrawer]);

  // Menüden bir bağlantıya dokunulduğunda çekmece açık kalmasın
  useEffect(() => {
    closeMobileDrawer();
  }, [pathname, closeMobileDrawer]);

  // Çekmece açıkken arkadaki sayfa kaydırılmasın
  useEffect(() => {
    if (isDesktop || !mobileDrawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isDesktop, mobileDrawerOpen]);

  useEffect(() => {
    if (isLoading) return;

    if (!isAuthenticated) {
      router.replace("/?giris=1");
      return;
    }

    if (!canStayOnMuhasebePortal(user)) {
      const inbox = toPortalInboxPath(user, pathname, window.location.search);
      router.replace(inbox || getDefaultHomePath(user));
    }
  }, [isLoading, isAuthenticated, user, router, pathname]);

  const handleLogout = () => {
    logout().then(() => router.push("/?giris=1"));
  };

  if (isLoading || !isAuthenticated || !canStayOnMuhasebePortal(user) || !user) {
    return (
      <div className="muhasebe-auth-loading" style={{ padding: 24 }}>
        <PageLoadingCard label="Muhasebe portalı yükleniyor…" style={{ maxWidth: 420 }} />
      </div>
    );
  }

  const shellClass = isSidebarWide ? " muhasebe-sidebar-open" : " muhasebe-shell-collapsed";

  return (
    <KurumProvider>
      <CommunicationChatProvider inboxPortal="muhasebe">
      <div className={`muhasebe-shell${shellClass}`}>
        <Suspense fallback={null}>
          <MuhasebeSidebar
            isOpen={isSidebarWide}
            isDesktop={isDesktop}
            mobileDrawerOpen={mobileDrawerOpen}
            onToggle={toggleSidebar}
            onCloseMobile={closeMobileDrawer}
            onLogout={handleLogout}
          />
        </Suspense>

        {!isDesktop && mobileDrawerOpen && (
          <button
            type="button"
            className="muhasebe-sidebar-backdrop"
            aria-label="Menüyü kapat"
            onClick={closeMobileDrawer}
          />
        )}

        <div className="muhasebe-main">
          <MuhasebeTopbar
            title={pageTitle}
            user={user}
            sidebarOpen={isSidebarWide}
            onToggleSidebar={toggleSidebar}
            onLogout={handleLogout}
          />
          <main className="muhasebe-content mobile-cards">
            <MobileTableCards />
            {children}
          </main>
        </div>

        <MuhasebeBottomNav onMenuClick={toggleSidebar} menuOpen={mobileDrawerOpen} />
      </div>
      <ActiveKurumBranding />
      <GorevEkranMesajiOverlay />
      </CommunicationChatProvider>
    </KurumProvider>
  );
}
