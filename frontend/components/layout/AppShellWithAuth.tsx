"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useAuth } from "@/lib/contexts/AuthContext";
import {
  getDefaultHomePath,
  isStudentUser,
  isCoachOnlyUser,
  isMuhasebeOnlyUser,
  canEnterTeacherPortal,
  isTeacherPortalUser,
  assignedPortalCodes,
  needsPortalPicker,
  resolveActivePortal,
  toPortalInboxPath,
} from "@/lib/auth-routes";
import { toMuhasebeAkademikPath } from "@/lib/akademik-routes";
import { clearContextGate, getContextGate, STORAGE_POST_LOGIN_ROUTING } from "@/lib/post-login-routing";
import AppShell from "@/components/layout/AppShell";
import ForcePasswordChangeModal from "@/components/auth/ForcePasswordChangeModal";
import GhostModeBanner from "@/components/profile/GhostModeBanner";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import "@/components/auth/context-picker.css";

/** router.replace yerine — Next.js 14 parallelRoutes.get önbellek hatasını önler */
function hardReplace(path: string) {
  if (typeof window === "undefined") return;
  const target = path.startsWith("/") ? path : `/${path}`;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === target) return;
  window.location.replace(target);
}

// Routes that don't require authentication
const PUBLIC_ROUTE_PREFIXES = [
  "/login",
  "/yasal",
  "/duyurular",
  "/3k-sistemi",
  "/hakkimizda",
  "/sayfa",
  "/iletisim",
  "/veri-silme",
];
const CONTEXT_PICKER_ROUTES = ["/kurum-sec", "/sube-sec", "/portal-sec"];
const PRINT_ROUTES = ["/print"];

function isPublicPath(pathname: string): boolean {
  if (pathname === "/") return true;
  return PUBLIC_ROUTE_PREFIXES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
}

/** Giriş ekranı ve ana sayfa — oturum açmış kullanıcı doğrudan paneline yönlendirilir. */
function isEntryOnlyPath(pathname: string): boolean {
  return pathname === "/" || pathname === "/login" || pathname.startsWith("/login/");
}

function isContextPickerPath(pathname: string): boolean {
  return CONTEXT_PICKER_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
}

function AuthLoadingSpinner() {
  return (
    <div className="auth-picker-page" style={{ padding: 24 }}>
      <PageLoadingCard
        label="Oturum doğrulanıyor…"
        showLabel
        size="default"
        className="aura-loading-card--compact"
      />
    </div>
  );
}

export default function AppShellWithAuth({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user, isAuthenticated, isLoading } = useAuth();
  const hasRedirectedRef = useRef(false);

  const isPublicRoute = isPublicPath(pathname);
  const isEntryRoute = isEntryOnlyPath(pathname);
  const isContextPickerRoute = isContextPickerPath(pathname);
  const isPrintRoute = PRINT_ROUTES.some(route => pathname.startsWith(route));
  const isCoachRoute = pathname.startsWith("/coach");
  const isMuhasebeRoute = pathname.startsWith("/muhasebe");
  const isTeacherRoute = pathname === "/ogretmen" || pathname.startsWith("/ogretmen/");
  const isStudentRoute = pathname === "/ogrenci" || pathname.startsWith("/ogrenci/");
  const isPortalRoute = isCoachRoute || isMuhasebeRoute || isTeacherRoute;

  useEffect(() => {
    // Reset redirect flag on path change
    hasRedirectedRef.current = false;
  }, [pathname]);

  useEffect(() => {
    // Wait for auth check to complete
    if (isLoading) {
      return;
    }

    // Prevent multiple redirects
    if (hasRedirectedRef.current) {
      return;
    }

    // Print route: token ile erişilir, auth yönlendirmesi yapma
    if (isPrintRoute) {
      return;
    }

    // Giriş formu resolvePostLoginRedirect çalışırken ana sayfaya atlama (race önleme)
    // Yasal/duyuru/iletişim/hakkımızda gibi bilgi sayfaları oturum açıkken de görüntülenebilir.
    if (isEntryRoute && isAuthenticated) {
      if (
        typeof sessionStorage !== "undefined" &&
        sessionStorage.getItem(STORAGE_POST_LOGIN_ROUTING) === "1"
      ) {
        return;
      }
      const gate = getContextGate();
      if (gate === "kurum") {
        hasRedirectedRef.current = true;
        hardReplace("/kurum-sec");
        return;
      }
      if (gate === "sube") {
        hasRedirectedRef.current = true;
        hardReplace("/sube-sec");
        return;
      }
      if (gate === "portal" || needsPortalPicker(user)) {
        hasRedirectedRef.current = true;
        hardReplace("/portal-sec");
        return;
      }
      const home = getDefaultHomePath(user);
      hasRedirectedRef.current = true;
      hardReplace(home);
      return;
    }

    // If on protected route and not authenticated, redirect to landing
    if (!isPublicRoute && !isAuthenticated) {
      hasRedirectedRef.current = true;
      hardReplace(isPortalRoute ? "/?giris=1" : "/");
      return;
    }

    if (isAuthenticated && isStudentUser(user) && !isStudentRoute && !isPublicRoute) {
      hasRedirectedRef.current = true;
      hardReplace("/ogrenci");
      return;
    }

    if (isAuthenticated && isStudentRoute && !isStudentUser(user)) {
      hasRedirectedRef.current = true;
      hardReplace(getDefaultHomePath(user));
      return;
    }

    // Seçili panelin dışında kalan rotaları o panelin evine taşı
    if (
      isAuthenticated &&
      !isPublicRoute &&
      !isContextPickerRoute &&
      !isPrintRoute
    ) {
      if (needsPortalPicker(user) && !(isTeacherRoute && canEnterTeacherPortal(user))) {
        hasRedirectedRef.current = true;
        hardReplace("/portal-sec");
        return;
      }

      const active = resolveActivePortal(user);
      const search = typeof window !== "undefined" ? window.location.search : "";
      const lockMuhasebe = active === "muhasebe" || isMuhasebeOnlyUser(user);
      const lockCoach = active === "coach" || isCoachOnlyUser(user);
      const teacherVisit = isTeacherRoute && canEnterTeacherPortal(user);

      if (lockMuhasebe && !isMuhasebeRoute && !teacherVisit) {
        if (
          pathname === "/akademik-planlama" ||
          pathname.startsWith("/akademik-planlama/")
        ) {
          hasRedirectedRef.current = true;
          hardReplace(toMuhasebeAkademikPath(pathname, search));
          return;
        }
        const inboxPath = toPortalInboxPath(user, pathname, search);
        if (inboxPath) {
          hasRedirectedRef.current = true;
          hardReplace(inboxPath);
          return;
        }
        hasRedirectedRef.current = true;
        hardReplace("/muhasebe/dashboard");
        return;
      }

      if (lockCoach && !isCoachRoute && !teacherVisit) {
        const inboxPath = toPortalInboxPath(user, pathname, search);
        if (inboxPath) {
          hasRedirectedRef.current = true;
          hardReplace(inboxPath);
          return;
        }
        hasRedirectedRef.current = true;
        hardReplace("/coach/dashboard");
        return;
      }

      if (isTeacherPortalUser(user) && !isTeacherRoute) {
        hasRedirectedRef.current = true;
        hardReplace("/ogretmen");
        return;
      }

      if (isTeacherRoute && !isTeacherPortalUser(user) && !canEnterTeacherPortal(user)) {
        hasRedirectedRef.current = true;
        hardReplace(getDefaultHomePath(user));
        return;
      }

      if (
        assignedPortalCodes(user).length > 1 &&
        active === "admin" &&
        isPortalRoute &&
        !teacherVisit
      ) {
        hasRedirectedRef.current = true;
        hardReplace("/dashboard");
        return;
      }

      const gate = getContextGate();
      if (gate === "kurum") {
        hasRedirectedRef.current = true;
        hardReplace("/kurum-sec");
        return;
      }
      if (gate === "sube") {
        hasRedirectedRef.current = true;
        hardReplace("/sube-sec");
        return;
      }
      if (gate === "portal") {
        clearContextGate();
      }
    }
  }, [isAuthenticated, isLoading, isPortalRoute, isStudentRoute, isTeacherRoute, isPublicRoute, isEntryRoute, isContextPickerRoute, isPrintRoute, pathname, user]);

  // Public sayfalar (landing vb.) auth kontrolü beklenmeden gösterilir
  if (isLoading && !isPrintRoute && !isPublicRoute) {
    return <AuthLoadingSpinner />;
  }

  // Print route: AppShell ve auth olmadan sadece içerik
  if (isPrintRoute) {
    return <>{children}</>;
  }

  // Kurum/şube seçim ekranları — sidebar olmadan tam sayfa
  if (isContextPickerRoute) {
    if (isLoading || !isAuthenticated) {
      return <AuthLoadingSpinner />;
    }
    return (
      <>
        <GhostModeBanner />
        {children}
      </>
    );
  }

  // For public routes (like login), render without AppShell
  if (isPublicRoute) {
    return <>{children}</>;
  }

  if (isStudentRoute) {
    if (isLoading || !isAuthenticated) {
      return <AuthLoadingSpinner />;
    }
    return (
      <>
        <GhostModeBanner />
        {children}
      </>
    );
  }

  // Personel / yönetici / koç / muhasebe / öğretmen için zorunlu şifre yenileme kapısı.
  // Hayalet modunda yöneticinin hedef personelin şifresini değiştirmeden ekranı görebilmesi
  // ve geri dönebilmesi için bu kapı atlanır.
  const isImpersonating = Boolean(user?.impersonation?.active);
  const mustForcePasswordChange = Boolean(
    isAuthenticated &&
      !isImpersonating &&
      !isPublicRoute &&
      !isPrintRoute &&
      !isStudentRoute &&
      !isContextPickerRoute &&
      user?.must_change_password,
  );
  if (mustForcePasswordChange) {
    return (
      <>
        <GhostModeBanner />
        <ForcePasswordChangeModal />
      </>
    );
  }

  // Portal rotaları kendi layout'larını kullanır (app/coach, app/muhasebe)
  if (isPortalRoute) {
    if (isLoading) {
      return <AuthLoadingSpinner />;
    }
    if (!isAuthenticated) {
      return <AuthLoadingSpinner />;
    }
    return (
      <>
        <GhostModeBanner />
        {children}
      </>
    );
  }

  // For protected routes, show loading while redirecting if not authenticated
  if (!isAuthenticated) {
    return <AuthLoadingSpinner />;
  }

  // Render protected content with AppShell
  return (
    <>
      <GhostModeBanner />
      <AppShell>{children}</AppShell>
    </>
  );
}
