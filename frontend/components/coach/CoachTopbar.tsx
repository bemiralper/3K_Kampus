"use client";

import Link from "next/link";
import { BarChart3, ChevronRight, Menu, Moon, Search, Sun } from "lucide-react";
import type { User } from "@/lib/contexts/AuthContext";
import type { CoachTheme } from "@/hooks/useCoachTheme";
import NotificationBell from "@/components/notification/NotificationBell";
import ContextSelector from "@/components/layout/ContextSelector";
import AdminPortalReturn from "@/components/profile/AdminPortalReturn";
import UserAccountDropdown from "@/components/profile/UserAccountDropdown";
import "@/components/profile/profile-portal.css";

type CoachTopbarProps = {
  title: string;
  user: User;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onLogout: () => void;
  theme: CoachTheme;
  onToggleTheme: () => void;
  onOpenCommandPalette: () => void;
};

export default function CoachTopbar({
  title,
  user,
  sidebarOpen,
  onToggleSidebar,
  onLogout,
  theme,
  onToggleTheme,
  onOpenCommandPalette,
}: CoachTopbarProps) {
  return (
    <header className="coach-topbar">
      <div className="coach-topbar-leading">
        <button
          type="button"
          className="coach-topbar-menu-btn"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? "Menüyü kapat" : "Menüyü aç"}
          aria-expanded={sidebarOpen}
        >
          <Menu size={19} strokeWidth={2} aria-hidden />
        </button>

        <nav className="coach-topbar-breadcrumb" aria-label="Sayfa konumu">
          <Link href="/coach/dashboard" className="coach-topbar-crumb-root">
            Koçluk
          </Link>
          <ChevronRight size={14} className="coach-topbar-crumb-sep" aria-hidden />
          <h1 className="coach-topbar-title">{title}</h1>
        </nav>
      </div>

      {/* Konsept 1: Ortada belirgin ⌘K Komut Paleti tetikleyicisi */}
      <button
        type="button"
        className="coach-cmd-trigger"
        onClick={onOpenCommandPalette}
        aria-label="Hızlı arama ve komut paletini aç"
      >
        <Search size={15} strokeWidth={2} aria-hidden />
        <span className="coach-cmd-trigger-text">Öğrenci veya işlem ara…</span>
        <kbd className="coach-cmd-kbd">⌘K</kbd>
      </button>

      {/* Sağ kapsül */}
      <div className="coach-topbar-trailing">
        <button
          type="button"
          className="coach-cmd-trigger-mobile"
          onClick={onOpenCommandPalette}
          aria-label="Ara"
          title="Hızlı arama (⌘K)"
        >
          <Search size={17} strokeWidth={2} aria-hidden />
        </button>

        <span className="coach-topbar-admin-return">
          <AdminPortalReturn variant="compact" />
        </span>

        <span className="coach-topbar-context">
          <ContextSelector />
        </span>

        <div className="coach-topbar-tools">
          <button
            type="button"
            className="coach-theme-toggle"
            onClick={onToggleTheme}
            aria-label={theme === "dark" ? "Açık moda geç" : "Karanlık moda geç"}
            title={theme === "dark" ? "Açık mod" : "Karanlık mod"}
          >
            {theme === "dark" ? <Sun size={17} strokeWidth={2} /> : <Moon size={17} strokeWidth={2} />}
          </button>
          <span className="coach-topbar-notifications">
            <NotificationBell />
          </span>
        </div>

        <span className="coach-topbar-account">
          <UserAccountDropdown
            user={user}
            profileHref="/coach/profil"
            onLogout={onLogout}
            roleLabel={user.role_code === "koc" ? "Koç" : user.role_code || "Personel"}
            avatarSrc={user.personel_fotograf}
            theme={theme}
            onToggleTheme={onToggleTheme}
            extraLinks={[
              {
                href: "/coach/profil/istatistikler",
                label: "İstatistiklerim",
                description: "Performans ve görüşme özeti",
                icon: <BarChart3 size={17} strokeWidth={2} aria-hidden />,
              },
            ]}
          />
        </span>
      </div>
    </header>
  );
}
