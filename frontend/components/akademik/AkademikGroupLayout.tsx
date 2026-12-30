"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Alert, Result } from "antd";
import { BookOpenCheck, Layers } from "lucide-react";
import {
  AKADEMIK_MODULE_LABEL,
  akademikPortalHomeHref,
  akademikTabHref,
  resolveAkademikBase,
  type AkademikGroupDef,
} from "@/lib/akademik-routes";
import { AkademikAccessProvider } from "./AkademikAccessContext";
import AkademikShell from "./ui/AkademikShell";
import {
  canReadAkademik,
  canReadOzelDers,
  canWriteAkademik,
  canWriteOzelDers,
} from "@/lib/akademik-permissions";
import { useAuth } from "@/lib/contexts/AuthContext";
import "./akademik-operasyon.css";

type Props = {
  group: AkademikGroupDef;
  children: React.ReactNode;
};

export default function AkademikGroupLayout({ group, children }: Props) {
  const pathname = usePathname();
  const basePath = resolveAkademikBase(pathname);
  const homeHref = akademikPortalHomeHref(basePath);
  const { user } = useAuth();
  const tabScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const active = tabScrollRef.current?.querySelector('.akademik-tab.is-active');
    if (active instanceof HTMLElement) {
      active.scrollIntoView({ inline: 'center', block: 'nearest' });
    }
  }, [pathname]);

  const perms = user?.permissions || [];
  const isOzelDersGroup = group.slug === 'ozel-ders-yonetimi';
  const canReadCurrentGroup = isOzelDersGroup
    ? canReadOzelDers(perms, user)
    : canReadAkademik(perms, user);
  const entitlementOnly = Boolean(
    perms.includes('ozel_ders.hakedis_approve') && !canReadOzelDers(perms, user),
  );
  const normalizedPath = (pathname || '').replace(/\/+$/, '');
  const isLegacySetupRoute =
    normalizedPath.endsWith('/tanimlar/ders-saatleri') ||
    normalizedPath.endsWith('/tanimlar/haftalik-gun-yapilari') ||
    normalizedPath.endsWith('/planlama/sinif-ders-planlari') ||
    normalizedPath.endsWith('/planlama/ders-programi');
  const isAuraCustomHero =
    normalizedPath.endsWith('/planlama/program-kurulumu') ||
    normalizedPath.endsWith('/ders-operasyonlari/ogretmen-yoklamalari');
  const isStudent360Route =
    isOzelDersGroup && normalizedPath.endsWith('/ogrenci-ozel-ders');
  const entitlementTab =
    isOzelDersGroup && normalizedPath.endsWith('/hakedis-takibi');

  const canWriteCurrentGroup = isOzelDersGroup
    ? canWriteOzelDers(perms, user)
    : canWriteAkademik(perms, user);
  const showReadOnlyNotice =
    Boolean(user) &&
    canReadCurrentGroup &&
    !canWriteCurrentGroup &&
    !(entitlementOnly && entitlementTab);

  if (user && !canReadCurrentGroup && !(entitlementOnly && entitlementTab)) {
    return (
      <div className="akademik-page">
        <Result
          status="403"
          title="Yetkiniz Yok"
          subTitle="Akademik Operasyonlar modülünü görüntülemek için gerekli yetkiye sahip değilsiniz. Erişim gerekiyorsa yöneticinizden 'Sınıf' veya 'Eğitim Tanımları' yetkisi talep edin."
          extra={<Link href={homeHref}>Ana Sayfaya Dön</Link>}
        />
      </div>
    );
  }

  const visibleTabs = group.tabs.filter(
    (tab) => !tab.hidden && (!entitlementOnly || tab.segment === "hakedis-takibi"),
  );
  const showTabNav = visibleTabs.length > 1 || isLegacySetupRoute;
  const isPremiumPackagesActive =
    isOzelDersGroup && normalizedPath.endsWith("/premium-paketler");
  const premiumPackagesHref = akademikTabHref(
    "ozel-ders-yonetimi",
    "premium-paketler",
    basePath,
  );

  return (
    <AkademikShell mountMobileCards={!basePath.startsWith("/muhasebe")}>
      <div className={`akademik-page${isOzelDersGroup ? " akademik-page--ozel-ders" : ""}`}>
        {!isAuraCustomHero && !isStudent360Route && (
          isOzelDersGroup ? (
            <header className="akademik-hero akademik-hero--aura">
              <div className="akademik-hero-aura-left">
                <div className="akademik-hero-aura-ico" aria-hidden="true">
                  <BookOpenCheck size={22} />
                </div>
                <div className="akademik-hero-aura-copy">
                  <nav className="akademik-breadcrumb" aria-label="Breadcrumb">
                    <Link href={homeHref}>Ana Sayfa</Link>
                    <span>/</span>
                    <Link href={basePath}>{AKADEMIK_MODULE_LABEL}</Link>
                    <span>/</span>
                    <span>{group.label}</span>
                  </nav>
                  <h1>{group.label}</h1>
                  <p className="akademik-hero-sub">
                    Öğrenci planları, birebir oturum yoklaması, telafi ve öğretmen hakediş yönetimi.
                  </p>
                </div>
              </div>
              {!entitlementOnly && (
                <div className="akademik-hero-aura-actions">
                  <Link
                    href={premiumPackagesHref}
                    className={`akademik-hero-chip${isPremiumPackagesActive ? " is-active" : ""}`}
                    aria-current={isPremiumPackagesActive ? "page" : undefined}
                  >
                    <Layers size={15} />
                    <span>Paket Kotaları</span>
                  </Link>
                </div>
              )}
            </header>
          ) : (
            <div className="akademik-hero">
              <div>
                <h1>{group.label}</h1>
                <nav className="akademik-breadcrumb" aria-label="Breadcrumb">
                  <Link href={homeHref}>Ana Sayfa</Link>
                  <span>/</span>
                  <Link href={basePath}>{AKADEMIK_MODULE_LABEL}</Link>
                  <span>/</span>
                  <span>{group.label}</span>
                </nav>
              </div>
            </div>
          )
        )}

        {showTabNav && !isStudent360Route && (
          <nav
            className={`akademik-tab-nav${isOzelDersGroup ? " akademik-tab-nav--aura" : ""}`}
            aria-label={`${group.label} sekmeleri`}
          >
            <div className="akademik-tab-nav-scroll" ref={tabScrollRef}>
              {visibleTabs.map((tab) => {
                const href = akademikTabHref(group.slug, tab.segment, basePath);
                const isMergedStudentTab =
                  group.slug === "ozel-ders-yonetimi" &&
                  tab.segment === "ogrenci-programlari" &&
                  pathname?.includes("/ogrenci-ozel-ders");
                const active =
                  pathname === href ||
                  pathname?.startsWith(`${href}/`) ||
                  Boolean(isMergedStudentTab);
                return (
                  <Link
                    key={tab.segment}
                    href={href}
                    className={`akademik-tab${active ? " is-active" : ""}`}
                    aria-current={active ? "page" : undefined}
                  >
                    {tab.label}
                  </Link>
                );
              })}
            </div>
          </nav>
        )}

        {isLegacySetupRoute && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="Bu ekran klasik görünümde açıldı"
            description={
              <span>
                Zaman yapısı, sınıf/öğretmen ataması ve haftalık programı tek akışta kurmak için{' '}
                <Link href={akademikTabHref("planlama", "program-kurulumu", basePath)}>
                  3 Adımlı Program Kurulumu
                </Link>
                {' '}ekranını kullanabilirsiniz.
              </span>
            }
          />
        )}

        {showReadOnlyNotice && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="Salt okuma görünümü"
            description="Bu modülde yalnızca görüntüleme yetkiniz var. Değişiklik işlemleri sunucu tarafından engellenir."
          />
        )}

        <AkademikAccessProvider canWrite={canWriteCurrentGroup || Boolean(entitlementOnly && entitlementTab)}>
          <div className="akademik-tab-panel akademik-tab-panel--wide">{children}</div>
        </AkademikAccessProvider>
      </div>
    </AkademikShell>
  );
}
