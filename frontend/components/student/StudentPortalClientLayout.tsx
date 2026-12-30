'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  Flame,
  Home,
  LogOut,
  MessageCircle,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sun,
  Trophy,
  UserCircle2,
} from 'lucide-react';
import { useAuth } from '@/lib/contexts/AuthContext';
import { clearPortalCache } from '@/lib/student-portal-cache';
import {
  syncExistingPushSubscriptionSilently,
  unsubscribeCurrentDeviceFromPush,
} from '@/lib/student-push';
import { StudentPortalProvider, useStudentPortal } from '@/lib/student-portal-context';
import FirstPasswordGate from '@/components/student/FirstPasswordGate';
import FocusModeOverlay from '@/components/student/FocusModeOverlay';
import YksCountdownWidget from '@/components/student/YksCountdownWidget';

const NoteSplitViewer = dynamic(() => import('@/components/student/NoteSplitViewer'), {
  ssr: false,
});
const CommandPaletteModal = dynamic(
  () => import('@/components/student/CommandPaletteModal'),
  { ssr: false },
);
const PwaInstallOnboardingModal = dynamic(
  () => import('@/components/student/PwaInstallOnboardingModal'),
  { ssr: false },
);

const RAIL_LINKS = [
  { href: '/ogrenci', label: 'Bugün', mobileLabel: 'Bugün', icon: Home, dock: true, section: 'study' as const },
  {
    href: '/ogrenci/takvim',
    label: 'Takvim & Yoklama',
    railLabel: 'Takvim',
    mobileLabel: 'Takvim',
    icon: CalendarDays,
    dock: true,
    section: 'study' as const,
  },
  {
    href: '/ogrenci/calisma',
    label: 'Plan & Odak',
    mobileLabel: 'Odak',
    icon: Flame,
    dock: true,
    section: 'study' as const,
  },
  {
    href: '/ogrenci/dersler',
    label: 'Dersler & Notlar',
    mobileLabel: 'Dersler',
    icon: BookOpen,
    dock: true,
    section: 'study' as const,
  },
  {
    href: '/ogrenci/sinavlar',
    label: 'Sınav Radarı',
    mobileLabel: 'Sınavlar',
    icon: BarChart3,
    dock: true,
    section: 'growth' as const,
  },
  {
    href: '/ogrenci/basari-merkezi',
    label: 'Başarı Merkezi',
    mobileLabel: 'Başarı',
    icon: Trophy,
    dock: false,
    section: 'growth' as const,
  },
  {
    href: '/ogrenci/iletisim',
    label: 'İletişim Merkezi',
    railLabel: 'İletişim',
    mobileLabel: 'İletişim',
    icon: MessageCircle,
    dock: false,
    section: 'growth' as const,
  },
  {
    href: '/ogrenci/profil',
    label: 'Profil & Ayarlar',
    mobileLabel: 'Profil',
    icon: UserCircle2,
    dock: false,
    section: 'settings' as const,
  },
];

function isActiveRoute(pathname: string, href: string): boolean {
  if (href === '/ogrenci') return pathname === '/ogrenci';
  return pathname === href || pathname.startsWith(`${href}/`);
}

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/);
  return `${parts[0]?.[0] || ''}${parts[1]?.[0] || ''}`.toUpperCase() || '3K';
}

function resolvePortalLogoUrl(
  branding:
    | {
        app_logo_url: string | null;
        dark_logo_url: string | null;
      }
    | undefined,
  theme: 'light' | 'dark',
): string {
  if (theme === 'dark') {
    return branding?.dark_logo_url || branding?.app_logo_url || '/img/beyaz-logo.png';
  }
  return branding?.app_logo_url || branding?.dark_logo_url || '/img/3k-logo.png';
}

function AdaptiveStudentShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [railCollapsed, setRailCollapsed] = useState(false);
  const { logout, user } = useAuth();
  const {
    identity,
    loading,
    error,
    resolvedTheme,
    setThemePref,
    refreshIdentity,
    splitNote,
    paletteOpen,
    setPaletteOpen,
    unreadCoachCount,
    unreadAnnouncementCount,
    focusSession,
    isOnline,
  } = useStudentPortal();

  useEffect(() => {
    const stored = window.localStorage.getItem('sp-rail-collapsed');
    if (stored === '1' || stored === '0') {
      setRailCollapsed(stored === '1');
    } else {
      // Tablet (768px–1199px) varsayılan olarak 80px kompakt ikon rayıyla başlar
      setRailCollapsed(window.innerWidth >= 768 && window.innerWidth < 1200);
    }
  }, []);

  const toggleRail = () => {
    setRailCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem('sp-rail-collapsed', next ? '1' : '0');
      return next;
    });
  };

  // Apply dynamic branch/institution favicon and register isolated Service Worker
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const favUrl = identity?.institution?.branding?.favicon_url;
    if (favUrl) {
      let iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!iconLink) {
        iconLink = document.createElement('link');
        iconLink.rel = 'icon';
        document.head.appendChild(iconLink);
      }
      iconLink.href = favUrl;
    }

    if ('serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker
        .register('/student-sw.js', { scope: '/ogrenci' })
        .then(() => {
          if (identity && !identity.must_change_password) {
            void syncExistingPushSubscriptionSilently();
          }
        })
        .catch(() => {
          /* ignore unsupported SW environments */
        });
    }

    const onVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        identity &&
        !identity.must_change_password
      ) {
        void syncExistingPushSubscriptionSilently();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [identity?.institution?.branding?.favicon_url, identity?.student?.id, identity?.must_change_password]);

  if (loading) {
    return (
      <div className="sp-root" data-sp-theme={resolvedTheme}>
        <div className="sp-page" style={{ maxWidth: 960, paddingTop: 48 }}>
          <PageLoadingCard label="Öğrenci portalı yükleniyor…" />
        </div>
      </div>
    );
  }

  if (error || !identity) {
    return (
      <div className="sp-root" data-sp-theme={resolvedTheme}>
        <div className="sp-gate-backdrop">
          <div className="sp-gate-card">
            <h1>Öğrenci Portalı Açılamadı</h1>
            <p className="sp-gate-desc">
              {error || 'Hesabınız aktif bir öğrenci kaydıyla eşleşmiyor olabilir.'}
            </p>
            <div className="sp-gate-actions">
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                onClick={() => refreshIdentity()}
              >
                Tekrar Dene
              </button>
              <button
                type="button"
                className="sp-btn sp-btn-ghost"
                onClick={() => {
                  void unsubscribeCurrentDeviceFromPush().finally(() => {
                    clearPortalCache();
                    logout();
                  });
                }}
              >
                <LogOut size={16} /> Çıkış Yap
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (identity.must_change_password && !user?.impersonation?.active) {
    return (
      <div className="sp-root" data-sp-theme={resolvedTheme}>
        <FirstPasswordGate />
      </div>
    );
  }

  const totalCommUnread = unreadCoachCount + unreadAnnouncementCount;
  const branding = identity.institution.branding;
  const activeLogoSrc = resolvePortalLogoUrl(branding, resolvedTheme);
  const railBrandMain =
    identity.institution.kurum_name || branding?.display_name || '3K Kampüs';
  const railBrandSub =
    identity.institution.sube_name && identity.institution.sube_name !== railBrandMain
      ? identity.institution.sube_name
      : identity.institution.egitim_yili_name || '';
  const brandTitle = railBrandMain;
  const isFocusRunning = Boolean(focusSession?.running);
  const studyLinks = RAIL_LINKS.filter((l) => l.section === 'study');
  const growthLinks = RAIL_LINKS.filter((l) => l.section === 'growth');
  const settingsLinks = RAIL_LINKS.filter((l) => l.section === 'settings');
  const xpProgressPct = Math.min(
    100,
    Math.max(0, identity.gamification?.level?.level_progress_percent ?? 0),
  );
  const activeNavItem =
    RAIL_LINKS.find((item) => isActiveRoute(pathname, item.href)) || RAIL_LINKS[0];
  const ActiveNavIcon = activeNavItem.icon;
  const contextSubLabel = [
    identity.student.sinif?.name || identity.student.sinif_seviyesi?.name || '',
    identity.active_term?.name || identity.institution.egitim_yili_name || '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="sp-root" data-sp-theme={resolvedTheme}>
      <div className="sp-frame" data-rail-collapsed={railCollapsed ? '1' : '0'}>
        {/* Tablet Compact Rail & PC Full Cockpit Rail */}
        <aside className="sp-rail" aria-label="Öğrenci Portalı Navigasyon">
          <div className="sp-rail-top">
            <div className="sp-rail-head">
              <Link href="/ogrenci" className="sp-rail-brand" title={`${railBrandMain}${railBrandSub ? ` · ${railBrandSub}` : ''}`}>
                <div className="sp-brand-logo-wrap">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={activeLogoSrc}
                    alt={brandTitle}
                    className="sp-brand-logo-img"
                  />
                </div>
                <div className="sp-rail-brand-copy">
                  <strong>{railBrandMain}</strong>
                  {railBrandSub ? <span>{railBrandSub}</span> : null}
                </div>
              </Link>

              <button
                type="button"
                className="sp-rail-toggle-inline"
                onClick={toggleRail}
                aria-label={railCollapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
                aria-expanded={!railCollapsed}
                title={railCollapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
              >
                {railCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
              </button>
            </div>

            <nav className="sp-rail-nav">
              <span className="sp-rail-group-title">Çalışma</span>
              {studyLinks.map((item) => {
                const Icon = item.icon;
                const active = isActiveRoute(pathname, item.href);
                const liveFocus = item.href === '/ogrenci/calisma' && isFocusRunning;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="sp-rail-link"
                    data-active={active ? '1' : '0'}
                    aria-current={active ? 'page' : undefined}
                    title={item.label}
                    data-label={item.label}
                  >
                    <Icon size={18} />
                    <span className="sp-rail-label">
                      {'railLabel' in item ? item.railLabel : item.label}
                    </span>
                    {liveFocus ? (
                      <span className="sp-rail-live-pill" title="Odak sayacı aktif">
                        <span className="sp-live-dot" />
                        <span className="sp-rail-live-txt">Odak</span>
                      </span>
                    ) : null}
                  </Link>
                );
              })}

              <span className="sp-rail-group-title">Gelişim &amp; İletişim</span>
              {growthLinks.map((item) => {
                const Icon = item.icon;
                const active = isActiveRoute(pathname, item.href);
                const badge =
                  item.href === '/ogrenci/iletisim' && totalCommUnread > 0
                    ? totalCommUnread
                    : 0;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="sp-rail-link"
                    data-active={active ? '1' : '0'}
                    aria-current={active ? 'page' : undefined}
                    title={item.label}
                    data-label={item.label}
                  >
                    <Icon size={18} />
                    <span className="sp-rail-label">
                      {'railLabel' in item ? item.railLabel : item.label}
                    </span>
                    {badge > 0 ? <span className="sp-chip sp-chip-warm">{badge}</span> : null}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="sp-rail-footer">
            <div className="sp-rail-settings-sep" />
            {settingsLinks.map((item) => {
              const Icon = item.icon;
              const active = isActiveRoute(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="sp-rail-link"
                  data-active={active ? '1' : '0'}
                  aria-current={active ? 'page' : undefined}
                  title={item.label}
                  data-label={item.label}
                >
                  <Icon size={18} />
                  <span className="sp-rail-label">{item.label}</span>
                </Link>
              );
            })}

            <Link
              href="/ogrenci/basari-merkezi"
              className="sp-rail-student"
              title={`${identity.student.full_name} · Başarı Merkezi`}
            >
              <div className="sp-rail-student-row">
                <div
                  className="sp-avatar sp-rail-avatar-sm"
                  style={{
                    boxShadow: '0 0 0 2px var(--sp-warm)',
                    position: 'relative',
                  }}
                >
                  {identity.student.photo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={identity.student.photo_url} alt={identity.student.full_name} />
                  ) : (
                    initialsOf(identity.student.full_name)
                  )}
                </div>
                <div className="sp-rail-student-copy">
                  <strong>{identity.student.full_name}</strong>
                  {identity.gamification ? (
                    <span className="sp-rail-level-tag">
                      Lv.{identity.gamification.level.level}
                    </span>
                  ) : (
                    <span>
                      {identity.student.sinif?.name ||
                        identity.student.sinif_seviyesi?.name ||
                        `No: ${identity.student.okul_no || identity.student.id}`}
                    </span>
                  )}
                </div>
              </div>
              {identity.gamification ? (
                <div className="sp-rail-student-rank-row">
                  <span className="sp-rail-student-rank">
                    {identity.gamification.pinned_badge
                      ? `${identity.gamification.pinned_badge.icon} `
                      : ''}
                    {identity.gamification.level.rank_title}
                  </span>
                  <span className="sp-rail-student-xp-pct">%{xpProgressPct}</span>
                </div>
              ) : null}
              {identity.gamification ? (
                <div className="sp-rail-xp-track" aria-hidden="true">
                  <div className="sp-rail-xp-fill" style={{ width: `${xpProgressPct}%` }} />
                </div>
              ) : null}
            </Link>
          </div>
        </aside>

        {/* Main Workspace + Optional Tablet/PC Split-View Note Pane */}
        <div className="sp-workspace" data-split={splitNote ? '1' : '0'}>
          <div className="sp-main-column">
            <header className="sp-topbar">
              {/* Mobil (< 768px): Sol menü olmadığı için logo + öğrenci özeti görünür */}
              <Link
                href="/ogrenci/basari-merkezi"
                className="sp-topbar-brand sp-topbar-brand-link sp-topbar-mobile-brand"
                title="Başarı Merkezi"
              >
                <div className="sp-brand-logo-wrap">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={activeLogoSrc}
                    alt={brandTitle}
                    className="sp-brand-logo-img"
                  />
                </div>
                <div className="sp-topbar-meta">
                  <strong>
                    {identity.gamification?.pinned_badge
                      ? `${identity.gamification.pinned_badge.icon} `
                      : ''}
                    {identity.student.full_name}
                  </strong>
                  <span>
                    {identity.gamification
                      ? `Lv.${identity.gamification.level.level} ${identity.gamification.level.rank_title}`
                      : contextSubLabel}
                  </span>
                </div>
              </Link>

              {/* iPad & PC (>= 768px): Tekrar eden logo/isim yerine temiz aktif sayfa başlığı */}
              <div className="sp-topbar-context">
                <span className="sp-topbar-context-ic" aria-hidden="true">
                  <ActiveNavIcon size={16} />
                </span>
                <div className="sp-topbar-context-copy">
                  <strong>{activeNavItem.label}</strong>
                  {contextSubLabel ? <span>{contextSubLabel}</span> : null}
                </div>
              </div>

              <div className="sp-topbar-actions">
                <YksCountdownWidget variant="topbar" />

                <button
                  type="button"
                  className="sp-cmd-trigger"
                  onClick={() => setPaletteOpen(true)}
                  aria-label="Hızlı ara"
                >
                  <Search size={14} />
                  <span>Ara</span>
                  <kbd>⌘K</kbd>
                </button>

                <button
                  type="button"
                  className="sp-icon-btn sp-mobile-search"
                  onClick={() => setPaletteOpen(true)}
                  aria-label="Hızlı ara"
                  title="Hızlı Ara"
                >
                  <Search size={17} />
                </button>

                <Link
                  href="/ogrenci/iletisim"
                  className="sp-icon-btn"
                  aria-label="Bildirimler ve iletişim"
                  title="İletişim Merkezi"
                  style={{ position: 'relative' }}
                >
                  <Bell size={17} />
                  {totalCommUnread > 0 ? (
                    <span
                      className="sp-badge-dot"
                      style={{ top: -5, right: -5 }}
                    >
                      {totalCommUnread}
                    </span>
                  ) : null}
                </Link>

                <button
                  type="button"
                  className="sp-icon-btn sp-theme-toggle"
                  onClick={() =>
                    setThemePref(resolvedTheme === 'dark' ? 'light' : 'dark')
                  }
                  title={resolvedTheme === 'dark' ? 'Açık Temaya Geç' : 'Koyu Temaya Geç'}
                  aria-label={resolvedTheme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}
                >
                  {resolvedTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
                </button>

                <Link
                  href="/ogrenci/profil"
                  className="sp-topbar-avatar-btn"
                  aria-label="Profil ve ayarlar"
                  title={`${identity.student.full_name} · Profil & Ayarlar`}
                >
                  {identity.student.photo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={identity.student.photo_url} alt={identity.student.full_name} />
                  ) : (
                    <span>{initialsOf(identity.student.full_name)}</span>
                  )}
                </Link>
              </div>
            </header>

            {!isOnline ? (
              <div className="sp-offline-banner" role="status" aria-live="polite">
                Bağlantı kesildi — son yüklenen veriler gösteriliyor. İnternet dönünce otomatik güncellenecek.
              </div>
            ) : null}

            <main className="sp-page">{children}</main>
          </div>

          {splitNote ? <NoteSplitViewer /> : null}
        </div>
      </div>

      {/* Phone Floating Bottom Dock (< 768px) */}
      <nav className="sp-mobile-dock" aria-label="Mobil Alt Menü">
        {RAIL_LINKS.filter((l) => l.dock).map((item) => {
          const Icon = item.icon;
          const active = isActiveRoute(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className="sp-dock-link"
              data-active={active ? '1' : '0'}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={19} />
              <span>{item.mobileLabel}</span>
            </Link>
          );
        })}
      </nav>

      <FocusModeOverlay />
      {paletteOpen ? <CommandPaletteModal /> : null}
      <PwaInstallOnboardingModal />
    </div>
  );
}

export default function StudentPortalClientLayout({ children }: { children: ReactNode }) {
  return (
    <StudentPortalProvider>
      <AdaptiveStudentShell>{children}</AdaptiveStudentShell>
    </StudentPortalProvider>
  );
}
