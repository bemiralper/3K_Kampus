import type { ReactNode } from "react";
import {
  BarChart3,
  BookOpen,
  Calendar,
  CheckSquare,
  ClipboardCheck,
  GraduationCap,
  Home,
  MessageSquare,
  PackageCheck,
  Users,
} from "lucide-react";
import {
  COACH_KUTUPHANE_BASE,
  KUTUPHANE_NAV_ITEMS,
  kutuphaneHref,
} from "@/lib/kutuphane-routes";
import { COACH_OLCME_BASE, isCoachOlcmeListPath } from "@/lib/olcme-routes";

export type CoachNavGroupKey = "workspace" | "tracking" | "academic" | "communication";

export const COACH_NAV_GROUPS: { key: CoachNavGroupKey; label: string }[] = [
  { key: "workspace", label: "Çalışma Masam" },
  { key: "tracking", label: "Takip & Süreç" },
  { key: "academic", label: "Akademik" },
  { key: "communication", label: "İletişim" },
];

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
  group?: CoachNavGroupKey;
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
    group: "workspace",
    matchPrefix: "/coach/dashboard",
    icon: <Home size={18} strokeWidth={1.9} aria-hidden />,
  },
  {
    id: "ogrenciler",
    href: "/coach/ogrenciler",
    label: "Öğrencilerim",
    group: "workspace",
    matchPrefix: "/coach/ogrenciler",
    icon: <Users size={18} strokeWidth={1.9} aria-hidden />,
  },
  {
    id: "takvim",
    href: "/coach/takvim",
    label: "Takvim",
    group: "workspace",
    matchPrefix: "/coach/takvim",
    icon: <Calendar size={18} strokeWidth={1.9} aria-hidden />,
  },
  {
    id: "odevler",
    href: "/coach/odev/kontrol",
    label: "Ödevler",
    group: "tracking",
    children: [
      { id: "odev-kontrol", href: "/coach/odev/kontrol", label: "Ödev Kontrol", matchPrefix: "/coach/odev/kontrol", badgeKey: "homework" },
      { id: "odev-paketleri", href: "/coach/odev/paketler", label: "Ödev Paketleri", matchPrefix: "/coach/odev/paketler" },
      { id: "kaynaklar", href: "/coach/odev/kaynaklar", label: "Eğitim Kaynakları", matchPrefix: "/coach/odev/kaynaklar" },
      { id: "kaynak-havuzu", href: "/coach/odev/kaynak-havuzu", label: "Kitap Atamaları", matchPrefix: "/coach/odev/kaynak-havuzu" },
    ],
    icon: <PackageCheck size={18} strokeWidth={1.9} aria-hidden />,
  },
  {
    id: "gorevler",
    href: "/coach/gorevler",
    label: "Görevler",
    group: "tracking",
    matchPrefix: "/coach/gorevler",
    icon: <CheckSquare size={18} strokeWidth={1.9} aria-hidden />,
  },
  {
    id: "yoklama-grubu",
    href: "/coach/yoklama",
    label: "Devam Takibi",
    group: "tracking",
    children: [
      { id: "yoklama", href: "/coach/yoklama", label: "Günlük Yoklama", matchPrefix: "/coach/yoklama", exact: true },
      { id: "yoklama-takibi", href: "/coach/yoklama-takibi", label: "Devam Analizi", matchPrefix: "/coach/yoklama-takibi" },
    ],
    icon: <ClipboardCheck size={18} strokeWidth={1.9} aria-hidden />,
  },
  {
    id: "olcme",
    href: COACH_OLCME_BASE,
    label: "Ölçme & Sınav",
    group: "academic",
    matchPrefix: COACH_OLCME_BASE,
    children: [
      {
        id: "olcme-liste",
        href: COACH_OLCME_BASE,
        label: "Sınav Listesi",
        matchPrefix: COACH_OLCME_BASE,
      },
      {
        id: "olcme-oturum",
        href: `${COACH_OLCME_BASE}/oturum-gruplari`,
        label: "Oturum Grupları",
        matchPrefix: `${COACH_OLCME_BASE}/oturum-gruplari`,
      },
      {
        id: "olcme-salon",
        href: `${COACH_OLCME_BASE}/salonlar`,
        label: "Sınav Salonları",
        matchPrefix: `${COACH_OLCME_BASE}/salonlar`,
      },
    ],
    icon: <GraduationCap size={18} strokeWidth={1.9} aria-hidden />,
  },
  {
    id: "kutuphane",
    href: COACH_KUTUPHANE_BASE,
    label: "Kütüphane",
    group: "academic",
    matchPrefix: COACH_KUTUPHANE_BASE,
    children: COACH_KUTUPHANE_CHILDREN,
    icon: <BookOpen size={18} strokeWidth={1.9} aria-hidden />,
  },
  {
    id: "etut-merkezi",
    href: "/coach/etut-merkezi",
    label: "Etüt Merkezi",
    group: "academic",
    matchPrefix: "/coach/etut-merkezi",
    icon: <BookOpen size={18} strokeWidth={1.9} aria-hidden />,
  },
  {
    id: "raporlar",
    href: "/coach/raporlar",
    label: "Raporlar",
    group: "academic",
    matchPrefix: "/coach/raporlar",
    icon: <BarChart3 size={18} strokeWidth={1.9} aria-hidden />,
  },
  {
    id: "iletisim",
    href: "/coach/sohbetler",
    label: "İletişim",
    group: "communication",
    children: [
      { id: "mesajlar", href: "/coach/sohbetler", label: "Sohbetler", matchPrefix: "/coach/sohbetler", badgeKey: "messages" },
      { id: "gorusmeler", href: "/coach/gorusmeler", label: "Görüşmeler", matchPrefix: "/coach/gorusmeler" },
      { id: "toplu-gonder", href: "/coach/toplu-gonder", label: "Toplu Gönder", matchPrefix: "/coach/toplu-gonder" },
      { id: "bildirim-sablonlari", href: "/coach/iletisim/bildirim-sablonlari", label: "Bildirim Şablonları", matchPrefix: "/coach/iletisim/bildirim-sablonlari", requiredPermissions: ["communication.config", "communication.manage", "sistem.admin"] },
      { id: "dogum-gunleri", href: "/coach/dogum-gunleri", label: "Doğum Günleri", matchPrefix: "/coach/dogum-gunleri" },
    ],
    icon: <MessageSquare size={18} strokeWidth={1.9} aria-hidden />,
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
