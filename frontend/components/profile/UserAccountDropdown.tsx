"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  BookOpen,
  Check,
  ChevronDown,
  Ghost,
  GraduationCap,
  Loader2,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
  Target,
  User as UserIcon,
  Wallet,
} from "lucide-react";
import { useAuth, type User } from "@/lib/contexts/AuthContext";
import { resolveActivePortal } from "@/lib/auth-routes";
import CoachAvatar from "@/components/coach/CoachAvatar";
import { isAdminOperatorUser } from "@/components/profile/AdminPortalReturn";
import {
  activatePortal,
  portalHomePath,
  stopImpersonation,
  type PortalView,
} from "@/lib/profile-api";
import { clearContextGate } from "@/lib/post-login-routing";
import "./user-account-dropdown.css";

export type AccountMenuLink = {
  href: string;
  label: string;
  description?: string;
  icon?: ReactNode;
};

type UserAccountDropdownProps = {
  user: User | null;
  profileHref: string;
  onLogout: () => void | Promise<void>;
  roleLabel?: string;
  avatarSrc?: string | null;
  extraLinks?: AccountMenuLink[];
  theme?: "light" | "dark";
  onToggleTheme?: () => void;
};

function getInitials(user: User | null): string {
  if (user?.first_name && user?.last_name) {
    return `${user.first_name[0]}${user.last_name[0]}`.toLocaleUpperCase("tr-TR");
  }
  if (user?.username) return user.username.slice(0, 2).toLocaleUpperCase("tr-TR");
  return "U";
}

function getDisplayName(user: User | null): string {
  if (user?.first_name || user?.last_name) {
    return `${user.first_name || ""} ${user.last_name || ""}`.trim();
  }
  return user?.username || "Kullanıcı";
}

function defaultRoleLabel(user: User | null): string {
  if (!user) return "Kullanıcı";
  if (user.is_superuser) return "Süper Admin";
  if (user.role_name) return user.role_name;
  if (user.is_staff || user.is_admin_operator) return "Yönetici";
  if (user.role_code === "muhasebe") return "Muhasebe";
  if (user.role_code === "koc") return "Koç";
  if (user.role_code === "ogretmen") return "Öğretmen";
  return user.role_code || "Kullanıcı";
}

type PortalOption = {
  code: PortalView | "teacher";
  label: string;
  description: string;
  icon: typeof ShieldCheck;
};

const ALL_PORTALS: PortalOption[] = [
  {
    code: "admin",
    label: "Yönetici Paneli",
    description: "Kurum, personel ve tüm yönetim",
    icon: ShieldCheck,
  },
  {
    code: "coach",
    label: "Koç Portalı",
    description: "Öğrenciler, ödev ve görüşmeler",
    icon: Target,
  },
  {
    code: "muhasebe",
    label: "Muhasebe Portalı",
    description: "Finans, sözleşme ve tahsilat",
    icon: Wallet,
  },
];

export default function UserAccountDropdown({
  user,
  profileHref,
  onLogout,
  roleLabel,
  avatarSrc,
  extraLinks = [],
  theme,
  onToggleTheme,
}: UserAccountDropdownProps) {
  const { checkAuth } = useAuth();
  const pathname = usePathname() || "";
  const [open, setOpen] = useState(false);
  const [switchingPortal, setSwitchingPortal] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [exitingGhost, setExitingGhost] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const displayName = getDisplayName(user);
  const badge = roleLabel || defaultRoleLabel(user);
  const effectiveAvatar = avatarSrc !== undefined ? avatarSrc : user?.personel_fotograf;
  const isImpersonating = Boolean(user?.impersonation?.active);
  const isAdminOp = isAdminOperatorUser(user);

  const currentPortal: PortalView | "teacher" = useMemo(() => {
    if (pathname.startsWith("/coach")) return "coach";
    if (pathname.startsWith("/muhasebe")) return "muhasebe";
    if (pathname === "/ogretmen" || pathname.startsWith("/ogretmen/")) return "teacher";
    return resolveActivePortal(user) || "admin";
  }, [pathname, user]);

  const portalOptions = useMemo(() => {
    const items: PortalOption[] = [];
    if (isAdminOp) {
      items.push(...ALL_PORTALS);
    } else {
      const assigned = new Set((user?.portals ?? []).map((p) => p.code));
      for (const opt of ALL_PORTALS) {
        if (opt.code !== "teacher" && assigned.has(opt.code)) {
          items.push(opt);
        }
      }
    }
    if (user?.teacher_portal) {
      items.push({
        code: "teacher",
        label: "Öğretmen Portalı",
        description: "Ders programı, sınıflar ve notlar",
        icon: BookOpen,
      });
    }
    return items;
  }, [isAdminOp, user?.portals, user?.teacher_portal]);

  const showPortalSection = portalOptions.length > 1;

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    setSwitchError(null);
  };

  const handlePortalSwitch = async (code: PortalView | "teacher") => {
    if (code === currentPortal) {
      close();
      return;
    }
    setSwitchError(null);
    if (code === "teacher") {
      clearContextGate();
      close();
      window.location.assign("/ogretmen");
      return;
    }
    setSwitchingPortal(code);
    const res = await activatePortal(code);
    if (!res.success) {
      setSwitchError(res.error || "Portal açılamadı.");
      setSwitchingPortal(null);
      return;
    }
    await checkAuth();
    window.location.assign(portalHomePath(code));
  };

  const handleExitGhost = async () => {
    setExitingGhost(true);
    setSwitchError(null);
    const res = await stopImpersonation();
    if (!res.success) {
      setSwitchError(res.error || "Yönetici oturumuna dönülemedi.");
      setExitingGhost(false);
      return;
    }
    await checkAuth();
    window.location.assign(res.redirect_path || "/dashboard");
  };

  return (
    <div className="uad-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`uad-trigger${open ? " is-open" : ""}${isImpersonating ? " is-ghost" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`${getInitials(user)} ${displayName} ${isImpersonating ? `Hayalet · ${badge}` : badge} — hesap menüsü`}
      >
        <span className="uad-avatar-wrap" aria-hidden>
          {effectiveAvatar ? (
            <CoachAvatar src={effectiveAvatar} name={displayName} size="md" />
          ) : (
            <span className="uad-avatar-fallback">{getInitials(user)}</span>
          )}
          <span
            className={`uad-status-dot${isImpersonating ? " is-ghost" : ""}`}
            aria-hidden
          />
        </span>
        <span className="uad-trigger-text">
          <span className="uad-trigger-name">{displayName}</span>
          <span className="uad-trigger-role">
            {isImpersonating ? `Hayalet · ${badge}` : badge}
          </span>
        </span>
        <ChevronDown size={14} strokeWidth={2.2} className="uad-chevron" aria-hidden />
      </button>

      {open && (
        <div className="uad-panel" role="menu">
          {/* Kimlik Başlığı */}
          <div className="uad-panel-head">
            <div className="uad-panel-avatar">
              {effectiveAvatar ? (
                <CoachAvatar src={effectiveAvatar} name={displayName} size="lg" />
              ) : (
                <span className="uad-avatar-fallback uad-avatar-fallback-lg">
                  {getInitials(user)}
                </span>
              )}
            </div>
            <div className="uad-panel-meta">
              <strong>{displayName}</strong>
              <span className="uad-panel-email">
                {user?.username ? `@${user.username}` : ""}
                {user?.username && user?.email ? " · " : ""}
                {user?.email || (!user?.username ? "—" : "")}
              </span>
              <div className="uad-panel-badges">
                <span className="uad-panel-badge">{badge}</span>
                {currentPortal !== "admin" && (
                  <span className="uad-panel-portal-chip">
                    {currentPortal === "coach"
                      ? "Koç Görünümü"
                      : currentPortal === "muhasebe"
                        ? "Muhasebe Görünümü"
                        : "Öğretmen Görünümü"}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Hayalet Modu Uyarı Kartı */}
          {isImpersonating && user?.impersonation && (
            <div className="uad-ghost-card">
              <div className="uad-ghost-info">
                <Ghost size={15} aria-hidden />
                <span>
                  Hayalet Modu · Asıl:{" "}
                  <strong>
                    {user.impersonation.original_name || user.impersonation.original_username}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                className="uad-ghost-exit-btn"
                disabled={exitingGhost}
                onClick={() => void handleExitGhost()}
              >
                {exitingGhost ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden />
                ) : null}
                <span>{exitingGhost ? "Dönülüyor…" : "Yöneticiye Dön"}</span>
              </button>
            </div>
          )}

          {switchError ? (
            <div className="uad-error-banner" role="alert">
              {switchError}
            </div>
          ) : null}

          {/* Hesap & Tercihler */}
          <div className="uad-panel-section">
            <div className="uad-section-title">Hesap & Tercihler</div>
            <Link
              href={profileHref}
              className="uad-menu-item uad-menu-item-primary"
              role="menuitem"
              onClick={close}
            >
              <span className="uad-menu-icon">
                <UserIcon size={17} strokeWidth={2} aria-hidden />
              </span>
              <span className="uad-menu-copy">
                <span className="uad-menu-label">Profil & Hesap Ayarları</span>
                <span className="uad-menu-desc">
                  Kimlik, güvenlik, oturum ve yetkiler
                </span>
              </span>
            </Link>

            {extraLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="uad-menu-item"
                role="menuitem"
                onClick={close}
              >
                <span className="uad-menu-icon">
                  {link.icon || <UserIcon size={17} strokeWidth={2} aria-hidden />}
                </span>
                <span className="uad-menu-copy">
                  <span className="uad-menu-label">{link.label}</span>
                  {link.description && (
                    <span className="uad-menu-desc">{link.description}</span>
                  )}
                </span>
              </Link>
            ))}

            {onToggleTheme && (
              <button
                type="button"
                className="uad-menu-item uad-theme-row"
                role="menuitem"
                onClick={onToggleTheme}
              >
                <span className="uad-menu-icon">
                  {theme === "dark" ? (
                    <Sun size={17} strokeWidth={2} aria-hidden />
                  ) : (
                    <Moon size={17} strokeWidth={2} aria-hidden />
                  )}
                </span>
                <span className="uad-menu-copy">
                  <span className="uad-menu-label">Görünüm Teması</span>
                  <span className="uad-menu-desc">
                    {theme === "dark"
                      ? "Koyu tema aktif · Açık temaya geç"
                      : "Açık tema aktif · Koyu temaya geç"}
                  </span>
                </span>
                <span
                  className={`uad-theme-pill${theme === "dark" ? " is-dark" : ""}`}
                  aria-hidden
                >
                  {theme === "dark" ? "Koyu" : "Açık"}
                </span>
              </button>
            )}
          </div>

          {/* Portal Geçişi */}
          {showPortalSection && (
            <div className="uad-panel-section uad-panel-section--bordered">
              <div className="uad-section-title">
                <span>Portal Geçişi</span>
                <ArrowLeftRight size={12} aria-hidden />
              </div>
              <div className="uad-portal-grid">
                {portalOptions.map((portal) => {
                  const Icon = portal.icon;
                  const isActive = portal.code === currentPortal;
                  const isBusy = switchingPortal === portal.code;
                  return (
                    <button
                      key={portal.code}
                      type="button"
                      role="menuitem"
                      disabled={switchingPortal !== null}
                      className={`uad-portal-item${isActive ? " is-active" : ""}`}
                      onClick={() => void handlePortalSwitch(portal.code)}
                    >
                      <span className="uad-portal-icon">
                        {isBusy ? (
                          <Loader2 size={16} className="animate-spin" aria-hidden />
                        ) : (
                          <Icon size={16} strokeWidth={2} aria-hidden />
                        )}
                      </span>
                      <span className="uad-portal-copy">
                        <span className="uad-portal-label">{portal.label}</span>
                        <span className="uad-portal-desc">{portal.description}</span>
                      </span>
                      {isActive ? (
                        <span className="uad-portal-active-tag">
                          <Check size={11} strokeWidth={2.5} aria-hidden />
                          <span>Aktif</span>
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Hayalet Kullanıcı Araçları */}
          {user?.can_impersonate && !isImpersonating && (
            <div className="uad-panel-section uad-panel-section--bordered">
              <div className="uad-section-title">Yönetici Araçları</div>
              <Link
                href="/admin/profil?tab=ghost&target=student"
                className="uad-menu-item uad-menu-item-student"
                role="menuitem"
                onClick={close}
              >
                <span className="uad-menu-icon">
                  <GraduationCap size={17} strokeWidth={2} aria-hidden />
                </span>
                <span className="uad-menu-copy">
                  <span className="uad-menu-label">Öğrenci Portalına Gir (Hayalet)</span>
                  <span className="uad-menu-desc">
                    Öğrenci seç ve portalı onun gözünden gör
                  </span>
                </span>
              </Link>
              <Link
                href="/admin/profil?tab=ghost&target=personel"
                className="uad-menu-item uad-menu-item-ghost"
                role="menuitem"
                onClick={close}
              >
                <span className="uad-menu-icon">
                  <Ghost size={17} strokeWidth={2} aria-hidden />
                </span>
                <span className="uad-menu-copy">
                  <span className="uad-menu-label">Personel Gözünden Gir (Hayalet)</span>
                  <span className="uad-menu-desc">
                    Koç, muhasebe, öğretmen veya yönetici
                  </span>
                </span>
              </Link>
            </div>
          )}

          {/* Çıkış */}
          <div className="uad-panel-foot">
            <button
              type="button"
              className="uad-menu-item uad-menu-item-danger"
              role="menuitem"
              onClick={() => {
                close();
                void onLogout();
              }}
            >
              <span className="uad-menu-icon">
                <LogOut size={17} strokeWidth={2} aria-hidden />
              </span>
              <span className="uad-menu-copy">
                <span className="uad-menu-label">Çıkış Yap</span>
                <span className="uad-menu-desc">Oturumu güvenle kapat</span>
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
