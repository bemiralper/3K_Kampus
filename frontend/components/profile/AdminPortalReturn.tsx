"use client";

import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/contexts/AuthContext";
import {
  activatePortal,
  getAdminPortalView,
  portalHomePath,
  setAdminPortalView,
  type PortalView,
} from "@/lib/profile-api";

type AdminPortalReturnProps = {
  variant?: "banner" | "dropdown-item" | "compact";
  dropdownItemClassName?: string;
  onNavigate?: () => void;
};

export function isAdminOperatorUser(user: ReturnType<typeof useAuth>["user"]): boolean {
  if (!user) return false;
  return !!(
    user.is_staff ||
    user.is_superuser ||
    user.is_admin_operator ||
    user.permissions?.includes("sistem.admin")
  );
}

export function canReturnToAdminPortal(user: ReturnType<typeof useAuth>["user"]): boolean {
  if (isAdminOperatorUser(user)) return true;
  const portals = user?.portals ?? [];
  return portals.length > 1 && portals.some((p) => p.code === "admin");
}

export function useAdminPortalSwitch() {
  const { user } = useAuth();
  const pathname = usePathname() || "";

  const inSecondaryPortal =
    pathname.startsWith("/coach") ||
    pathname.startsWith("/muhasebe") ||
    pathname === "/ogretmen" ||
    pathname.startsWith("/ogretmen/") ||
    user?.active_portal === "coach" ||
    user?.active_portal === "muhasebe" ||
    getAdminPortalView() !== "admin";

  const canSwitch = canReturnToAdminPortal(user) && inSecondaryPortal;

  const returnToAdmin = () => {
    void activatePortal("admin").then((res) => {
      if (res.success) {
        window.location.assign(portalHomePath("admin"));
      }
    });
  };

  const switchPortal = (view: PortalView) => {
    setAdminPortalView(view);
    void activatePortal(view).then((res) => {
      if (res.success) {
        window.location.assign(portalHomePath(view));
      }
    });
  };

  const currentView: PortalView = pathname.startsWith("/coach")
    ? "coach"
    : pathname.startsWith("/muhasebe")
      ? "muhasebe"
      : user?.active_portal || getAdminPortalView();

  return { canSwitch, returnToAdmin, switchPortal, currentView };
}

export default function AdminPortalReturn({
  variant = "banner",
  dropdownItemClassName = "user-dropdown-item",
  onNavigate,
}: AdminPortalReturnProps) {
  const { user } = useAuth();
  const { canSwitch, returnToAdmin } = useAdminPortalSwitch();

  // Hayalet modundayken ayrı "Yöneticiye Dön" banner'ı global GhostModeBanner tarafından gösterilir
  if (user?.impersonation?.active) return null;
  if (!canReturnToAdminPortal(user)) return null;

  if (variant === "dropdown-item") {
    if (!canSwitch) return null;
    const isModern = dropdownItemClassName.includes("uad-menu-item");
    if (isModern) {
      return (
        <button
          type="button"
          className={dropdownItemClassName}
          onClick={() => {
            onNavigate?.();
            returnToAdmin();
          }}
        >
          <span className="uad-menu-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
          </span>
          <span className="uad-menu-copy">
            <span className="uad-menu-label">Yönetici Paneline Dön</span>
            <span className="uad-menu-desc">Ana yönetici portalına geç</span>
          </span>
        </button>
      );
    }
    return (
      <button
        type="button"
        className={dropdownItemClassName}
        style={{ color: "#1d4ed8", fontWeight: 600 }}
        onClick={() => {
          onNavigate?.();
          returnToAdmin();
        }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        </svg>
        <span>Yönetici Paneline Dön</span>
      </button>
    );
  }

  if (variant === "compact") {
    if (!canSwitch) return null;
    return (
      <button
        type="button"
        className="admin-portal-return-compact"
        onClick={() => {
          onNavigate?.();
          returnToAdmin();
        }}
      >
        ← Yöneticiye Dön
      </button>
    );
  }

  if (!canSwitch) return null;

  return (
    <div className="admin-portal-return-banner">
      <span>Yönetici olarak farklı bir portalda geziniyorsunuz.</span>
      <button type="button" className="admin-portal-return-btn" onClick={returnToAdmin}>
        Yönetici Paneline Dön
      </button>
    </div>
  );
}
