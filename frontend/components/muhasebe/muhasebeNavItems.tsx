import type { ReactNode } from "react";
import { isTahsilatRaporlarFinansPath, MUHASEBE_KURUM_BASE } from "@/lib/muhasebe-routes";
import {
  KUTUPHANE_NAV_ITEMS,
  MUHASEBE_KUTUPHANE_BASE,
  kutuphaneHref,
} from "@/lib/kutuphane-routes";
import {
  COACHING_NAV_ITEMS,
  MUHASEBE_COACHING_BASE,
  coachingHref,
} from "@/lib/coaching-routes";
import {
  MUHASEBE_AKADEMIK_BASE,
  akademikSidebarChildren,
} from "@/lib/akademik-routes";

export const MUHASEBE_FINANS_BASE = "/muhasebe/finans";
export { MUHASEBE_KURUM_BASE, MUHASEBE_AKADEMIK_BASE };

export type MuhasebeNavChildDef = {
  id: string;
  href: string;
  label: string;
  matchPrefix?: string;
  matchPrefixes?: string[];
  group?: string;
  /** Next.js client router yerine tam sayfa yükle (parallelRoutes atmasını önler). */
  hardNav?: boolean;
  /** Mobil alt çubukta kısayol olarak gösterilen alt öğeler için. */
  icon?: ReactNode;
};

export type MuhasebeNavItemDef = {
  id: string;
  href: string;
  label: string;
  icon: ReactNode;
  matchPrefix?: string;
  children?: MuhasebeNavChildDef[];
  badge?: number;
};

const FINANS_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 7h6m0 10v-3m-3 3h.01M9 17h.01M9 14h.01M12 14h.01M15 11h.01M12 11h.01M9 11h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
  </svg>
);

export const MUHASEBE_FINANS_CHILDREN: MuhasebeNavChildDef[] = [
  {
    id: "finans-dashboard",
    href: MUHASEBE_FINANS_BASE,
    label: "Dashboard",
    matchPrefix: MUHASEBE_FINANS_BASE,
  },
  {
    id: "cari-hesaplar-v2",
    href: `${MUHASEBE_FINANS_BASE}/cari-hesaplar-v2`,
    label: "Cari Hesaplar",
    matchPrefix: `${MUHASEBE_FINANS_BASE}/cari-hesaplar-v2`,
  },
  {
    id: "gelir-v2",
    href: `${MUHASEBE_FINANS_BASE}/gelir-v2`,
    label: "Gelir İşlemleri",
    matchPrefix: `${MUHASEBE_FINANS_BASE}/gelir-v2`,
  },
  {
    id: "gider-v2",
    href: `${MUHASEBE_FINANS_BASE}/gider-v2`,
    label: "Gider İşlemleri",
    matchPrefix: `${MUHASEBE_FINANS_BASE}/gider-v2`,
  },
  {
    id: "cek-senet",
    href: `${MUHASEBE_FINANS_BASE}/cek-senet-v2`,
    label: "Çek / Senet",
    matchPrefix: `${MUHASEBE_FINANS_BASE}/cek-senet`,
  },
  {
    id: "virman",
    href: `${MUHASEBE_FINANS_BASE}/virman`,
    label: "Virman",
    matchPrefix: `${MUHASEBE_FINANS_BASE}/virman`,
  },
  {
    id: "tahsilat-raporlar",
    href: `${MUHASEBE_FINANS_BASE}/tahsilat-raporlar`,
    label: "Raporlar",
    matchPrefix: `${MUHASEBE_FINANS_BASE}/tahsilat-raporlar`,
    hardNav: true,
  },
  {
    id: "gelir-gider-v2-tanimlar",
    href: `${MUHASEBE_FINANS_BASE}/gelir-gider-v2/tanimlar`,
    label: "Finansman Tanımları",
    matchPrefix: `${MUHASEBE_FINANS_BASE}/gelir-gider-v2/tanimlar`,
  },
  {
    id: "e-belge",
    href: `${MUHASEBE_FINANS_BASE}/e-belge`,
    label: "E-Belge Ayarları",
    matchPrefix: `${MUHASEBE_FINANS_BASE}/e-belge`,
  },
];

const KURUM_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
  </svg>
);

const KUTUPHANE_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
  </svg>
);

const COACHING_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
  </svg>
);

export const MUHASEBE_KURUM_CHILDREN: MuhasebeNavChildDef[] = [
  {
    id: "egitim-tanimlari",
    href: `${MUHASEBE_KURUM_BASE}/egitim-tanimlari`,
    label: "Eğitim Tanımları",
    matchPrefix: `${MUHASEBE_KURUM_BASE}/egitim-tanimlari`,
  },
  {
    id: "egitim-paketleri",
    href: `${MUHASEBE_KURUM_BASE}/egitim-paketleri`,
    label: "Eğitim Paketleri",
    matchPrefix: `${MUHASEBE_KURUM_BASE}/egitim-paketleri`,
  },
  {
    id: "kimlik-cakismalari",
    href: `${MUHASEBE_KURUM_BASE}/kimlik-cakismalari`,
    label: "Kimlik Çakışmaları",
    matchPrefix: `${MUHASEBE_KURUM_BASE}/kimlik-cakismalari`,
  },
];

export const MUHASEBE_KUTUPHANE_CHILDREN: MuhasebeNavChildDef[] = KUTUPHANE_NAV_ITEMS.map((item) => {
  const href = kutuphaneHref(MUHASEBE_KUTUPHANE_BASE, item.segment);
  return {
    id: `kutuphane-${item.segment || "dashboard"}`,
    href,
    label: item.label,
    matchPrefix: href,
  };
});

export const MUHASEBE_COACHING_CHILDREN: MuhasebeNavChildDef[] = COACHING_NAV_ITEMS.map((item) => {
  const href = coachingHref(MUHASEBE_COACHING_BASE, item.segment);
  return {
    id: `coaching-${item.segment}`,
    href,
    label: item.label,
    matchPrefix: href,
  };
});

export const MUHASEBE_AKADEMIK_CHILDREN: MuhasebeNavChildDef[] = akademikSidebarChildren(
  MUHASEBE_AKADEMIK_BASE,
).map((item) => ({
  id: `akademik-${item.matchPrefix?.split("/").pop() || item.label}`,
  href: item.href,
  label: item.label,
  matchPrefix: item.matchPrefix,
}));

export const MUHASEBE_OLCME_BASE = "/muhasebe/olcme-degerlendirme";

const OLCME_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2" />
    <rect x="9" y="3" width="6" height="4" rx="1" />
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 14l2 2 4-4" />
  </svg>
);

const OLCME_TANIMLAR = [
  "kazanimlar",
  "ayarlar",
  "oturum-gruplari",
  "salonlar",
  "daire-dizisi",
  "optik-okuma",
  "optik-formlar",
].map((segment) => `${MUHASEBE_OLCME_BASE}/${segment}`);

export const MUHASEBE_OLCME_CHILDREN: MuhasebeNavChildDef[] = [
  {
    id: "olcme-liste",
    href: MUHASEBE_OLCME_BASE,
    label: "Sınav Listesi",
    matchPrefix: MUHASEBE_OLCME_BASE,
    group: "Sınavlar",
  },
  {
    id: "olcme-yeni",
    href: `${MUHASEBE_OLCME_BASE}/yeni`,
    label: "Yeni Sınav Oluştur",
    matchPrefix: `${MUHASEBE_OLCME_BASE}/yeni`,
    group: "Sınavlar",
  },
  {
    id: "olcme-takvim",
    href: `${MUHASEBE_OLCME_BASE}/deneme-takvimi`,
    label: "Deneme Takvimi",
    matchPrefix: `${MUHASEBE_OLCME_BASE}/deneme-takvimi`,
    group: "Sınavlar",
  },
  {
    id: "olcme-analiz",
    href: `${MUHASEBE_OLCME_BASE}/analiz`,
    label: "Sonuç Analizi",
    matchPrefix: `${MUHASEBE_OLCME_BASE}/analiz`,
    group: "Analiz",
  },
  {
    id: "olcme-karsilastirma",
    href: `${MUHASEBE_OLCME_BASE}/karsilastirma`,
    label: "Karşılaştırma",
    matchPrefix: `${MUHASEBE_OLCME_BASE}/karsilastirma`,
    group: "Analiz",
  },
  {
    id: "olcme-tanimlar",
    href: `${MUHASEBE_OLCME_BASE}/kazanimlar`,
    label: "Tanımlar",
    matchPrefixes: OLCME_TANIMLAR,
    group: "Tanımlar",
  },
];

const AKADEMIK_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
  </svg>
);

const OGRENCI_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
  </svg>
);

export const YENI_KAYIT_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
  </svg>
);

const PERSONEL_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
  </svg>
);

export const MUHASEBE_NAV_ITEMS: MuhasebeNavItemDef[] = [
  {
    id: "dashboard",
    href: "/muhasebe/dashboard",
    label: "Dashboard",
    matchPrefix: "/muhasebe/dashboard",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    ),
  },
  {
    id: "akademik",
    href: MUHASEBE_AKADEMIK_CHILDREN[0]?.href || MUHASEBE_AKADEMIK_BASE,
    label: "Akademik",
    matchPrefix: MUHASEBE_AKADEMIK_BASE,
    icon: AKADEMIK_ICON,
    children: MUHASEBE_AKADEMIK_CHILDREN,
  },
  {
    id: "ogrenciler",
    href: "/muhasebe/ogrenci/liste",
    label: "Öğrenciler",
    icon: OGRENCI_ICON,
    children: [
      { id: "ogrenci-liste", href: "/muhasebe/ogrenci/liste", label: "Öğrenci Listesi", matchPrefix: "/muhasebe/ogrenci/liste" },
      { id: "yeni-kayit", href: "/muhasebe/ogrenci/yeni-kayit", label: "Yeni Kayıt", matchPrefix: "/muhasebe/ogrenci/yeni-kayit", icon: YENI_KAYIT_ICON },
      { id: "deneme-ogrencileri", href: "/muhasebe/ogrenci/misafir", label: "Deneme Öğrencileri", matchPrefix: "/muhasebe/ogrenci/misafir" },
    ],
  },
  {
    id: "olcme",
    href: MUHASEBE_OLCME_BASE,
    label: "Ölçme & Değerlendirme",
    matchPrefix: MUHASEBE_OLCME_BASE,
    icon: OLCME_ICON,
    children: MUHASEBE_OLCME_CHILDREN,
  },
  {
    id: "odeme-takip",
    href: "/muhasebe/odeme-takip",
    label: "Sözleşme/Tahsilat",
    matchPrefix: "/muhasebe/odeme-takip",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
  {
    id: "iletisim",
    href: "/muhasebe/iletisim/sohbetler",
    label: "WhatsApp",
    matchPrefix: "/muhasebe/iletisim",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
      </svg>
    ),
    children: [
      {
        id: "iletisim-sohbetler",
        href: "/muhasebe/iletisim/sohbetler",
        label: "Sohbetler",
        matchPrefix: "/muhasebe/iletisim/sohbetler",
      },
      {
        id: "iletisim-sablonlar",
        href: "/muhasebe/iletisim/sablonlar",
        label: "Şablonlar",
        matchPrefix: "/muhasebe/iletisim/sablonlar",
      },
      {
        id: "iletisim-toplu",
        href: "/muhasebe/iletisim/toplu-gonder",
        label: "Toplu Gönderim",
        matchPrefix: "/muhasebe/iletisim/toplu-gonder",
      },
      {
        id: "iletisim-kampanyalar",
        href: "/muhasebe/iletisim/kampanyalar",
        label: "Gönderim Geçmişi",
        matchPrefix: "/muhasebe/iletisim/kampanyalar",
      },
      {
        id: "iletisim-kuyruk",
        href: "/muhasebe/iletisim/kuyruk",
        label: "Mesaj Kuyruğu",
        matchPrefix: "/muhasebe/iletisim/kuyruk",
      },
    ],
  },
  {
    id: "gorevler",
    href: "/muhasebe/gorevler",
    label: "Görevler",
    matchPrefix: "/muhasebe/gorevler",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
      </svg>
    ),
  },
  {
    id: "takvim",
    href: "/muhasebe/takvim",
    label: "Takvim",
    matchPrefix: "/muhasebe/takvim",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    ),
  },
  {
    id: "finans",
    href: MUHASEBE_FINANS_BASE,
    label: "Finans",
    matchPrefix: MUHASEBE_FINANS_BASE,
    icon: FINANS_ICON,
    children: MUHASEBE_FINANS_CHILDREN,
  },
  {
    id: "kurum",
    href: `${MUHASEBE_KURUM_BASE}/egitim-tanimlari`,
    label: "Kurum",
    matchPrefix: MUHASEBE_KURUM_BASE,
    icon: KURUM_ICON,
    children: MUHASEBE_KURUM_CHILDREN,
  },
  {
    id: "kutuphane",
    href: MUHASEBE_KUTUPHANE_BASE,
    label: "Kütüphane",
    matchPrefix: MUHASEBE_KUTUPHANE_BASE,
    icon: KUTUPHANE_ICON,
    children: MUHASEBE_KUTUPHANE_CHILDREN,
  },
  {
    id: "kocluk",
    href: `${MUHASEBE_COACHING_BASE}/coaches`,
    label: "Koçluk",
    matchPrefix: MUHASEBE_COACHING_BASE,
    icon: COACHING_ICON,
    children: MUHASEBE_COACHING_CHILDREN,
  },
  {
    id: "personel-grubu",
    href: "/muhasebe/personel",
    label: "Personel",
    icon: PERSONEL_ICON,
    children: [
      { id: "personel", href: "/muhasebe/personel", label: "Personel Tanımları", matchPrefix: "/muhasebe/personel" },
      { id: "gorevlendirmeler", href: "/muhasebe/personel/gorevlendirmeler", label: "Görevlendirmeler", matchPrefix: "/muhasebe/personel/gorevlendirmeler" },
    ],
  },
];

/** Gruba taşınan eski üst düzey öğeler: kayıtlı menü sırası ve sabitlemeler grup kimliğine aktarılır. */
export const MUHASEBE_NAV_ALIASES: Record<string, string> = {
  "ogrenci-liste": "ogrenciler",
  "yeni-kayit": "ogrenciler",
  "deneme-ogrencileri": "ogrenciler",
  personel: "personel-grubu",
  gorevlendirmeler: "personel-grubu",
};

export function migrateMuhasebeNavIds(ids: string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const next = MUHASEBE_NAV_ALIASES[id] ?? id;
    if (!out.includes(next)) out.push(next);
  }
  return out;
}

export function findMuhasebeNavEntry(id: string): MuhasebeNavItemDef | undefined {
  for (const item of MUHASEBE_NAV_ITEMS) {
    if (item.id === id) return item;
    const child = item.children?.find((c) => c.id === id);
    if (child) return { id: child.id, href: child.href, label: child.label, matchPrefix: child.matchPrefix, icon: child.icon ?? item.icon };
  }
  return undefined;
}

function childMatchScore(pathname: string, sibling: MuhasebeNavChildDef): number {
  if (sibling.id === "tahsilat-raporlar" && !isTahsilatRaporlarFinansPath(pathname, MUHASEBE_FINANS_BASE)) {
    return -1;
  }
  const prefixes = sibling.matchPrefixes?.length
    ? sibling.matchPrefixes
    : [sibling.matchPrefix || sibling.href];
  let best = -1;
  for (const prefix of prefixes) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      if (prefix.length > best) best = prefix.length;
    }
  }
  if (pathname === sibling.href && sibling.href.length > best) best = sibling.href.length;
  return best;
}

export function isMuhasebeNavChildActive(
  pathname: string,
  child: MuhasebeNavChildDef,
  siblings?: MuhasebeNavChildDef[],
): boolean {
  if (siblings?.length) {
    let best: MuhasebeNavChildDef | null = null;
    let bestLen = -1;
    for (const sibling of siblings) {
      const score = childMatchScore(pathname, sibling);
      if (score > bestLen) {
        best = sibling;
        bestLen = score;
      }
    }
    return best?.id === child.id;
  }

  if (child.matchPrefixes?.length) {
    return child.matchPrefixes.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
  }

  const prefix = child.matchPrefix || child.href;
  if (prefix === MUHASEBE_FINANS_BASE) {
    return pathname === MUHASEBE_FINANS_BASE || pathname === `${MUHASEBE_FINANS_BASE}/`;
  }
  if (prefix === MUHASEBE_KUTUPHANE_BASE) {
    return pathname === MUHASEBE_KUTUPHANE_BASE || pathname === `${MUHASEBE_KUTUPHANE_BASE}/`;
  }
  if (prefix === MUHASEBE_AKADEMIK_BASE) {
    return pathname === MUHASEBE_AKADEMIK_BASE || pathname === `${MUHASEBE_AKADEMIK_BASE}/`;
  }
  if (child.id === "tahsilat-raporlar") {
    return isTahsilatRaporlarFinansPath(pathname, MUHASEBE_FINANS_BASE);
  }
  return pathname === prefix || pathname.startsWith(`${prefix}/`) || pathname.startsWith(prefix);
}

export function isMuhasebeNavActive(pathname: string, item: MuhasebeNavItemDef): boolean {
  if (item.children?.length) {
    return item.children.some((child) => isMuhasebeNavChildActive(pathname, child, item.children));
  }

  const prefix = item.matchPrefix || item.href;
  if (prefix === "/muhasebe/dashboard") {
    return pathname === "/muhasebe" || pathname === "/muhasebe/dashboard";
  }
  if (prefix === "/muhasebe/personel") {
    return pathname === "/muhasebe/personel" || /^\/muhasebe\/personel\/\d+/.test(pathname);
  }
  if (prefix === "/muhasebe/personel/gorevlendirmeler") {
    return pathname.startsWith("/muhasebe/personel/gorevlendirmeler");
  }
  if (prefix === MUHASEBE_KURUM_BASE) {
    return pathname.startsWith(MUHASEBE_KURUM_BASE);
  }
  if (prefix === MUHASEBE_KUTUPHANE_BASE) {
    return pathname.startsWith(MUHASEBE_KUTUPHANE_BASE);
  }
  if (prefix === MUHASEBE_AKADEMIK_BASE) {
    return pathname.startsWith(MUHASEBE_AKADEMIK_BASE);
  }
  if (prefix === MUHASEBE_OLCME_BASE) {
    return pathname.startsWith(MUHASEBE_OLCME_BASE);
  }
  if (prefix === "/muhasebe/ogrenci/misafir") {
    return pathname.startsWith("/muhasebe/ogrenci/misafir");
  }
  return pathname.startsWith(prefix);
}
