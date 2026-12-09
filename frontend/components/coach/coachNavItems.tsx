import type { ReactNode } from "react";
import {
  COACH_KUTUPHANE_BASE,
  KUTUPHANE_NAV_ITEMS,
  kutuphaneHref,
} from "@/lib/kutuphane-routes";
import { COACH_OLCME_BASE, isCoachOlcmeListPath } from "@/lib/olcme-routes";

export type CoachNavChildDef = {
  id: string;
  href: string;
  label: string;
  matchPrefix?: string;
  exact?: boolean;
  badgeKey?: CoachNavBadgeKey;
  requiredPermissions?: string[];
};

export type CoachNavBadgeKey = "homework" | "messages";

export type CoachNavItemDef = {
  requiredPermissions?: string[];
  id: string;
  href: string;
  label: string;
  icon: ReactNode;
  matchPrefix?: string;
  children?: CoachNavChildDef[];
};

export const COACH_KUTUPHANE_CHILDREN: CoachNavChildDef[] = KUTUPHANE_NAV_ITEMS.map((item) => {
  const href = kutuphaneHref(COACH_KUTUPHANE_BASE, item.segment);
  return {
    id: `kutuphane-${item.segment || "dashboard"}`,
    href,
    label: item.label,
    matchPrefix: href,
  };
});

export const COACH_NAV_ITEMS: CoachNavItemDef[] = [
  {
    id: "dashboard",
    href: "/coach/dashboard",
    label: "Bugün",
    matchPrefix: "/coach/dashboard",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    ),
  },
  {
    id: "ogrenciler",
    href: "/coach/ogrenciler",
    label: "Öğrencilerim",
    matchPrefix: "/coach/ogrenciler",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
  {
    id: "haftalik-program",
    href: "/coach/haftalik-program",
    label: "Haftalık Program",
    matchPrefix: "/coach/haftalik-program",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    ),
  },
  {
    id: "takvim",
    href: "/coach/takvim",
    label: "Takvim",
    matchPrefix: "/coach/takvim",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    ),
  },
  {
    id: "gorevler",
    href: "/coach/gorevler",
    label: "Görevler",
    matchPrefix: "/coach/gorevler",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
      </svg>
    ),
  },
  {
    id: "odevler",
    href: "/coach/odev/kontrol",
    label: "Ödevler",
    children: [
      { id: "odev-kontrol", href: "/coach/odev/kontrol", label: "Ödev Kontrol", matchPrefix: "/coach/odev/kontrol", badgeKey: "homework" },
      { id: "odev-paketleri", href: "/coach/odev/paketler", label: "Ödev Paketleri", matchPrefix: "/coach/odev/paketler" },
      { id: "kaynaklar", href: "/coach/odev/kaynaklar", label: "Eğitim Kaynakları", matchPrefix: "/coach/odev/kaynaklar" },
      { id: "kaynak-havuzu", href: "/coach/odev/kaynak-havuzu", label: "Kitap Atamaları", matchPrefix: "/coach/odev/kaynak-havuzu" },
    ],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
      </svg>
    ),
  },
  {
    id: "yoklama-grubu",
    href: "/coach/yoklama",
    label: "Yoklama",
    children: [
      { id: "yoklama", href: "/coach/yoklama", label: "Yoklama Al", matchPrefix: "/coach/yoklama", exact: true },
      { id: "yoklama-takibi", href: "/coach/yoklama-takibi", label: "Devamsızlık Takibi", matchPrefix: "/coach/yoklama-takibi" },
    ],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
      </svg>
    ),
  },
  {
    id: "olcme",
    href: COACH_OLCME_BASE,
    label: "Ölçme & Değerlendirme",
    matchPrefix: COACH_OLCME_BASE,
    children: [
      {
        id: "olcme-liste",
        href: COACH_OLCME_BASE,
        label: "Sınav Listesi",
        matchPrefix: COACH_OLCME_BASE,
      },
      {
        id: "olcme-yeni",
        href: `${COACH_OLCME_BASE}/yeni`,
        label: "Yeni Sınav Oluştur",
        matchPrefix: `${COACH_OLCME_BASE}/yeni`,
      },
      {
        id: "olcme-oturum",
        href: `${COACH_OLCME_BASE}/oturum-gruplari`,
        label: "Oturum grupları",
        matchPrefix: `${COACH_OLCME_BASE}/oturum-gruplari`,
      },
      {
        id: "olcme-salon",
        href: `${COACH_OLCME_BASE}/salonlar`,
        label: "Sınav salonları",
        matchPrefix: `${COACH_OLCME_BASE}/salonlar`,
      },
    ],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2" />
        <rect x="9" y="3" width="6" height="4" rx="1" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 14l2 2 4-4" />
      </svg>
    ),
  },
  {
    id: "kutuphane",
    href: COACH_KUTUPHANE_BASE,
    label: "Kütüphane",
    matchPrefix: COACH_KUTUPHANE_BASE,
    children: COACH_KUTUPHANE_CHILDREN,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
      </svg>
    ),
  },
  {
    id: "iletisim",
    href: "/coach/sohbetler",
    label: "İletişim",
    children: [
      { id: "mesajlar", href: "/coach/sohbetler", label: "Sohbetler", matchPrefix: "/coach/sohbetler", badgeKey: "messages" },
      { id: "gorusmeler", href: "/coach/gorusmeler", label: "Görüşmeler", matchPrefix: "/coach/gorusmeler" },
      { id: "toplu-gonder", href: "/coach/toplu-gonder", label: "Toplu Gönder", matchPrefix: "/coach/toplu-gonder" },
      { id: "bildirim-sablonlari", href: "/coach/iletisim/bildirim-sablonlari", label: "Bildirim Şablonları", matchPrefix: "/coach/iletisim/bildirim-sablonlari", requiredPermissions: ["communication.config", "communication.manage", "sistem.admin"] },
      { id: "dogum-gunleri", href: "/coach/dogum-gunleri", label: "Doğum Günleri", matchPrefix: "/coach/dogum-gunleri" },
    ],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
      </svg>
    ),
  },
  {
    id: "raporlar",
    href: "/coach/raporlar",
    label: "Raporlar",
    matchPrefix: "/coach/raporlar",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
      </svg>
    ),
  },
];

export function isCoachNavChildActive(pathname: string, child: CoachNavChildDef): boolean {
  const prefix = child.matchPrefix || child.href;
  if (prefix === COACH_KUTUPHANE_BASE || prefix === COACH_OLCME_BASE) {
    if (prefix === COACH_OLCME_BASE) return isCoachOlcmeListPath(pathname);
    return pathname === COACH_KUTUPHANE_BASE || pathname === `${COACH_KUTUPHANE_BASE}/`;
  }
  if (child.exact) return pathname === prefix || pathname === `${prefix}/`;
  return pathname.startsWith(prefix);
}

export function isCoachNavActive(pathname: string, item: CoachNavItemDef): boolean {
  if (item.children?.length) {
    return item.children.some((child) => isCoachNavChildActive(pathname, child));
  }

  const prefix = item.matchPrefix || item.href;
  if (prefix === "/coach/dashboard") {
    return pathname === "/coach" || pathname === "/coach/dashboard";
  }
  return pathname.startsWith(prefix);
}

export function canSeeCoachNavEntry(
  entry: { requiredPermissions?: string[] },
  user: { is_superuser?: boolean; permissions?: string[] } | null | undefined,
): boolean {
  if (!entry.requiredPermissions || user?.is_superuser) return true;
  return entry.requiredPermissions.some((permission) => user?.permissions?.includes(permission));
}
