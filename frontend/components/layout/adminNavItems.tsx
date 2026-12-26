import type { ReactNode } from "react";
import {
  Activity,
  BookMarked,
  Building2,
  CalendarDays,
  ClipboardCheck,
  Compass,
  DatabaseBackup,
  FileCheck2,
  GraduationCap,
  LayoutDashboard,
  Library,
  MessageSquare,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  Users,
  Wallet,
} from "lucide-react";
import {
  AKADEMIK_MODULE_LABEL,
  akademikCommandPaletteItems,
  akademikSidebarChildren,
} from "@/lib/akademik-routes";
import { ADMIN_ETUT_BASE, ETUT_NAV_ITEMS, etutHref } from "@/lib/etut-merkezi-routes";
import { PermissionChecks } from "@/app/roles/role.permissions";

export const ODEV_KONTROL_HREF = "/admin/odev/kontrol";
export const MESAJLAR_HREF = "/admin/iletisim/sohbetler";

export type AdminNavGroupKey =
  | "genel"
  | "egitim"
  | "olcme-kaynak"
  | "finans-iletisim"
  | "sistem";

export const ADMIN_NAV_GROUPS: { key: AdminNavGroupKey; label: string }[] = [
  { key: "genel", label: "Genel" },
  { key: "egitim", label: "Eğitim & Öğrenci" },
  { key: "olcme-kaynak", label: "Ölçme & Kaynak" },
  { key: "finans-iletisim", label: "Finans & İletişim" },
  { key: "sistem", label: "Sistem" },
];

export interface AdminSubMenuItem {
  label: string;
  href: string;
  group?: string;
  badge?: number;
  /** Aktif state için href yerine kullanılacak önek (grup sayfaları) */
  matchPrefix?: string;
  /** Birden fazla yol aynı menü öğesini aktif sayar */
  matchPrefixes?: string[];
  /** Henüz yazılmamış / kırık rotaları menüde gizle */
  hidden?: boolean;
  requiredPermissions?: string[];
}

export interface AdminMenuItem {
  id: string;
  label: string;
  navGroup: AdminNavGroupKey;
  href?: string;
  icon: ReactNode;
  children?: AdminSubMenuItem[];
  badge?: number;
  /** Boş/undefined = herkes; aksi halde kullanıcının bunlardan birine sahip olması gerekir */
  requiredPermissions?: string[];
}

export interface CommandPaletteItem {
  key: string;
  label: string;
  href: string;
  section: string;
  requiredPermissions?: string[];
}

/** Türkçe yerel kurallarıyla küçük harf dönüşümü (İ → i, I → ı). */
export function trLower(value: string): string {
  return value.toLocaleLowerCase("tr");
}

const ICON_PROPS = { size: 18, strokeWidth: 1.9, "aria-hidden": true as const };

export const ADMIN_NAV_ITEMS: AdminMenuItem[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    navGroup: "genel",
    href: "/dashboard",
    icon: <LayoutDashboard {...ICON_PROPS} />,
  },
  {
    id: "kurum",
    label: "Kurum",
    navGroup: "egitim",
    icon: <Building2 {...ICON_PROPS} />,
    requiredPermissions: [
      "kurum.read",
      "kurum.write",
      "kurum.manage",
      "sube.read",
      "sube.write",
      "sube.manage",
      "egitim_tanimlari.read",
      "egitim_tanimlari.write",
      "egitim_tanimlari.manage",
      "egitim_paketleri.read",
      "egitim_paketleri.write",
      "egitim_paketleri.manage",
    ],
    children: [
      { label: "Kurum Yönetimi", href: "/kurum-yonetimi/kurumlar" },
      { label: "Okullar", href: "/kurum-yonetimi/okullar" },
      { label: "Kimlik Çakışmaları", href: "/kurum-yonetimi/kimlik-cakismalari" },
      { label: "Eğitim Tanımları", href: "/egitim-tanimlari" },
      { label: "Eğitim Paketleri", href: "/egitim-paketleri" },
    ],
  },
  {
    id: "akademik",
    label: "Akademik",
    navGroup: "egitim",
    icon: <GraduationCap {...ICON_PROPS} />,
    requiredPermissions: [
      "sinif.read",
      "sinif.write",
      "sinif.manage",
      "egitim_tanimlari.read",
      "egitim_tanimlari.write",
      "egitim_tanimlari.manage",
    ],
    children: akademikSidebarChildren(),
  },
  {
    id: "ogrenci",
    label: "Öğrenciler",
    navGroup: "egitim",
    icon: <Users {...ICON_PROPS} />,
    requiredPermissions: [
      "ogrenci.read",
      "ogrenci.write",
      "ogrenci.manage",
    ],
    children: [
      { label: "Öğrenci Listesi", href: "/ogrenciler" },
      { label: "Tek Deneme Kayıt", href: "/ogrenciler/misafir" },
    ],
  },
  {
    id: "personel",
    label: "Personel",
    navGroup: "egitim",
    icon: <UserCog {...ICON_PROPS} />,
    requiredPermissions: [
      "personel.read",
      "personel.write",
      "personel.manage",
    ],
    children: [
      { label: "Personel Tanımları", href: "/personel" },
      { label: "Görevlendirmeler", href: "/personel/gorevlendirmeler" },
      { label: "Sözleşmeler", href: "/admin/personel/sozlesmeler" },
    ],
  },
  {
    id: "yoklama",
    label: "Devam Takibi",
    navGroup: "egitim",
    icon: <ClipboardCheck {...ICON_PROPS} />,
    children: [
      { label: "Günlük Yoklama", href: "/admin/yoklama" },
      { label: "Devam Analizi", href: "/admin/yoklama/takip" },
    ],
  },
  {
    id: "kocluk",
    label: "Koçluk",
    navGroup: "egitim",
    icon: <Compass {...ICON_PROPS} />,
    children: [
      { label: "Koç Yönetimi", href: "/admin/coaching/coaches", group: "Yönetim" },
      { label: "Koç-Öğrenci Atama", href: "/admin/coaching/assignments", group: "Yönetim" },
      { label: "Çalışma Programı", href: "/admin/coaching/study-program", group: "Takip" },
      { label: "Görüşmeler", href: "/admin/coaching/meetings", group: "Takip" },
      { label: "Hedefler", href: "/admin/coaching/goals", group: "Takip" },
      { label: "Risk Merkezi", href: "/admin/coaching/risk", group: "Takip" },
      { label: "Tahminsel Skor", href: "/admin/coaching/predictive", group: "Analiz" },
      { label: "Analitikler", href: "/admin/coaching/analytics", group: "Analiz" },
      { label: "Bildirim Kuralları", href: "/admin/coaching/notifications", group: "Ayarlar" },
      { label: "PDF Şablonları", href: "/admin/coaching/templates", group: "Ayarlar" },
      { label: "Koçluk Ayarları", href: "/admin/coaching/settings", group: "Ayarlar" },
    ],
  },
  {
    id: "odev",
    label: "Kaynak Yönetimi",
    navGroup: "olcme-kaynak",
    icon: <BookMarked {...ICON_PROPS} />,
    children: [
      { label: "Kaynak Analizleri", href: "/admin/odev/analizler" },
      { label: "Eğitim Kaynakları", href: "/admin/odev/kaynaklar" },
      { label: "Kitap Atamaları", href: "/admin/odev/kaynak-havuzu" },
      { label: "Ödev Ver", href: "/admin/odev/ver", group: "Ödev Takibi" },
      { label: "Ödev Kontrol", href: "/admin/odev/kontrol", group: "Ödev Takibi" },
      { label: "Ödev Paketleri", href: "/admin/odev/paketler", group: "Ödev Takibi" },
    ],
  },
  {
    id: "olcme",
    label: "Ölçme & Sınav",
    navGroup: "olcme-kaynak",
    icon: <FileCheck2 {...ICON_PROPS} />,
    requiredPermissions: ["olcme.read", "olcme.write", "olcme.manage"],
    children: [
      { label: "Sınav Listesi", href: "/admin/olcme-degerlendirme", group: "Sınavlar" },
      {
        label: "Deneme Takvimi",
        href: "/admin/olcme-degerlendirme/deneme-takvimi",
        matchPrefix: "/admin/olcme-degerlendirme/deneme-takvimi",
        group: "Sınavlar",
      },
      // Henüz oluşturulmamış rotalar — sayfa yazılana kadar menüden gizlenir.
      {
        label: "Sonuç Analizi",
        href: "/admin/olcme-degerlendirme/analiz",
        matchPrefix: "/admin/olcme-degerlendirme/analiz",
        group: "Analiz",
        hidden: true,
      },
      {
        label: "Karşılaştırma",
        href: "/admin/olcme-degerlendirme/karsilastirma",
        matchPrefix: "/admin/olcme-degerlendirme/karsilastirma",
        group: "Analiz",
        hidden: true,
      },
      {
        label: "Tanımlar",
        href: "/admin/olcme-degerlendirme/kazanimlar",
        matchPrefixes: [
          "/admin/olcme-degerlendirme/kazanimlar",
          "/admin/olcme-degerlendirme/ayarlar",
          "/admin/olcme-degerlendirme/oturum-gruplari",
          "/admin/olcme-degerlendirme/salonlar",
          "/admin/olcme-degerlendirme/daire-dizisi",
          "/admin/olcme-degerlendirme/optik-okuma",
          "/admin/olcme-degerlendirme/optik-formlar",
        ],
        group: "Tanımlar",
      },
    ],
  },
  {
    id: "etut-merkezi",
    label: "Etüt Merkezi",
    navGroup: "olcme-kaynak",
    icon: <Library {...ICON_PROPS} />,
    children: ETUT_NAV_ITEMS.map((item) => ({
      label: item.label,
      href: etutHref(ADMIN_ETUT_BASE, item.segment),
    })),
  },
  {
    id: "takvim",
    label: "Takvim",
    navGroup: "olcme-kaynak",
    icon: <CalendarDays {...ICON_PROPS} />,
    children: [
      { label: "Genel Takvim", href: "/admin/takvim/genel" },
      { label: "Resmi Tatiller", href: "/admin/takvim/resmi-tatiller" },
      { label: "Görevler", href: "/admin/gorevler" },
      { label: "Performans Analitiği", href: "/admin/gorevler/analitik" },
      { label: "Tekrarlayan Görevler", href: "/admin/gorevler/tekrar" },
      { label: "Görev Takvimi", href: "/admin/gorevler/takvim" },
      { label: "Salon Planlama", href: "/admin/takvim/salon-planlama" },
      { label: "Etkinlik Türleri", href: "/admin/takvim/etkinlik-turleri" },
      { label: "Hatırlatma Ayarları", href: "/admin/takvim/hatirlatma-ayarlari" },
      { label: "Bildirimler", href: "/admin/takvim/bildirimler" },
      { label: "Bildirim Tercihleri", href: "/admin/takvim/bildirim-tercihleri" },
    ],
  },
  {
    id: "finans",
    label: "Finans",
    navGroup: "finans-iletisim",
    icon: <Wallet {...ICON_PROPS} />,
    requiredPermissions: [
      "finans.read",
      "finans.write",
      "finans.manage",
      "rapor.read",
    ],
    children: [
      { label: "Dashboard", href: "/finans" },
      { label: "Sözleşme/Tahsilat", href: "/odeme-takip" },
      { label: "Cari Hesaplar", href: "/finans/cari-hesaplar-v2" },
      { label: "Gelir İşlemleri", href: "/finans/gelir-v2" },
      { label: "Gider İşlemleri", href: "/finans/gider-v2" },
      { label: "Çek / Senet", href: "/finans/cek-senet-v2" },
      { label: "Virman", href: "/finans/virman" },
      { label: "Raporlar", href: "/finans/tahsilat-raporlar" },
      { label: "Finansman Tanımları", href: "/finans/gelir-gider-v2/tanimlar" },
      { label: "E-Belge Ayarları", href: "/finans/e-belge" },
    ],
  },
  {
    id: "iletisim",
    label: "İletişim",
    navGroup: "finans-iletisim",
    icon: <MessageSquare {...ICON_PROPS} />,
    children: [
      { label: "Sohbetler", href: "/admin/iletisim/sohbetler" },
      { label: "Toplu Gönderim", href: "/admin/iletisim/toplu-gonder" },
      { label: "Gönderim Takibi", href: "/admin/iletisim/kampanyalar" },
      { label: "Şablonlar", href: "/admin/iletisim/sablonlar" },
      { label: "Ayarlar", href: "/admin/iletisim/whatsapp-hesaplari" },
    ],
  },
  {
    id: "roller",
    label: "Roller",
    navGroup: "sistem",
    href: "/roles",
    icon: <ShieldCheck {...ICON_PROPS} />,
    requiredPermissions: ["roller.read", "roller.write", "roller.manage"],
  },
  {
    id: "sistem-yonetimi",
    label: "Sistem Yönetimi",
    navGroup: "sistem",
    icon: <Activity {...ICON_PROPS} />,
    requiredPermissions: [
      "sistem_yonetimi.read",
      "sistem_yonetimi.manage",
      "sistem_yonetimi.ops",
      "sistem.admin",
    ],
    children: [
      { label: "Genel Durum", href: "/admin/sistem-yonetimi?tab=overview" },
      { label: "Sistem Sağlığı", href: "/admin/sistem-yonetimi?tab=health" },
      { label: "Servisler", href: "/admin/sistem-yonetimi?tab=services" },
      { label: "Log Merkezi", href: "/admin/sistem-yonetimi?tab=logs" },
      { label: "Hata Merkezi", href: "/admin/sistem-yonetimi?tab=errors" },
      { label: "Arka Plan Görevleri", href: "/admin/sistem-yonetimi?tab=jobs" },
      { label: "Audit Log", href: "/admin/sistem-yonetimi?tab=audit" },
      { label: "Performans", href: "/admin/sistem-yonetimi?tab=performance" },
      { label: "Depolama", href: "/admin/sistem-yonetimi?tab=storage" },
      { label: "Günlükler", href: "/admin/sistem-yonetimi?tab=timeline" },
      { label: "Ayarlar", href: "/admin/sistem-yonetimi?tab=settings" },
    ],
  },
  {
    id: "yedekleme",
    label: "Yedekleme",
    navGroup: "sistem",
    icon: <DatabaseBackup {...ICON_PROPS} />,
    requiredPermissions: ["sistem_yonetimi.manage", "sistem_yonetimi.ops", "sistem.admin"],
    children: [
      { label: "Genel Durum", href: "/admin/yedekleme?tab=dashboard" },
      { label: "Manuel Yedek", href: "/admin/yedekleme?tab=manual" },
      { label: "Otomatik Yedekleme", href: "/admin/yedekleme?tab=schedule" },
      { label: "Kaynaklar", href: "/admin/yedekleme?tab=resources" },
      { label: "Yedek Geçmişi", href: "/admin/yedekleme?tab=history" },
      { label: "Geri Yükleme", href: "/admin/yedekleme?tab=restore" },
      { label: "Günlükler", href: "/admin/yedekleme?tab=logs" },
      { label: "Ayarlar", href: "/admin/yedekleme?tab=settings" },
    ],
  },
  {
    id: "ayarlar",
    label: "Ayarlar",
    navGroup: "sistem",
    icon: <SlidersHorizontal {...ICON_PROPS} />,
    requiredPermissions: [
      "sistem.settings",
      "sistem.admin",
      "website.read",
      "website.write",
      "website.manage",
    ],
    children: [
      {
        label: "Demo Yönetimi",
        href: "/ayarlar/demo-yonetimi",
        requiredPermissions: ["sistem.settings", "sistem.admin"],
      },
      {
        label: "Web Sitesi",
        href: "/website-yonetimi",
        requiredPermissions: ["website.read", "website.write", "website.manage", "sistem.admin"],
      },
    ],
  },
];

export function canSeeAdminNavEntry(
  entry: { requiredPermissions?: string[] },
  user: { is_superuser?: boolean; permissions?: string[] } | null | undefined,
): boolean {
  if (!entry.requiredPermissions?.length) return true;
  if (user?.is_superuser) return true;
  const userPermissions = user?.permissions || [];
  return PermissionChecks.hasAnyPermission(userPermissions, entry.requiredPermissions);
}

/** Query string içeren href'ler (`?tab=overview`) dahil eşleştirme. */
function splitHref(href: string): { path: string; tab: string | null } {
  const qIndex = href.indexOf("?");
  if (qIndex === -1) return { path: href, tab: null };
  const path = href.slice(0, qIndex);
  const params = new URLSearchParams(href.slice(qIndex + 1));
  return { path, tab: params.get("tab") };
}

function menuPrefixes(
  item: Pick<AdminSubMenuItem, "href" | "matchPrefix" | "matchPrefixes">,
): string[] {
  if (item.matchPrefixes && item.matchPrefixes.length > 0) return item.matchPrefixes;
  return [item.matchPrefix || splitHref(item.href).path];
}

function matchEntryScore(
  pathname: string,
  activeTab: string | null,
  item: Pick<AdminSubMenuItem, "href" | "matchPrefix" | "matchPrefixes">,
): number {
  const { path: hrefPath, tab: hrefTab } = splitHref(item.href);

  // Query tab içeren menü öğeleri (Sistem Yönetimi, Yedekleme)
  if (hrefTab !== null) {
    if (pathname !== hrefPath && !pathname.startsWith(`${hrefPath}/`)) return -1;
    if (activeTab === hrefTab) {
      return hrefPath.length + 1000;
    }
    return -1;
  }

  let bestLen = -1;
  for (const prefix of menuPrefixes(item)) {
    const matches =
      pathname === hrefPath || pathname === prefix || pathname.startsWith(`${prefix}/`);
    if (matches && prefix.length > bestLen) {
      bestLen = prefix.length;
    }
  }
  return bestLen;
}

export function pathMatchesAdminMenuItem(
  pathname: string | null | undefined,
  activeTab: string | null,
  item: Pick<AdminSubMenuItem, "href" | "matchPrefix" | "matchPrefixes">,
): boolean {
  if (!pathname) return false;
  if (matchEntryScore(pathname, activeTab, item) >= 0) return true;
  // Query parametresiz ana sayfaya girildiğinde (?tab yok) üst menüyü yine de aç
  const { path: hrefPath, tab: hrefTab } = splitHref(item.href);
  if (hrefTab !== null && !activeTab && (pathname === hrefPath || pathname.startsWith(`${hrefPath}/`))) {
    return true;
  }
  return false;
}

/**
 * Kardeşler arasında en uzun / en kesin eşleşen öğeyi aktif say —
 * hem `/finans` vs `/finans/cek-senet-v2` hem de `?tab=` çakışmasını çözer.
 */
export function resolveActiveAdminSubHref(
  pathname: string | null | undefined,
  activeTab: string | null,
  siblings: AdminSubMenuItem[],
): string | null {
  if (!pathname || siblings.length === 0) return null;
  let best: AdminSubMenuItem | null = null;
  let bestScore = -1;
  for (const sibling of siblings) {
    const score = matchEntryScore(pathname, activeTab, sibling);
    if (score > bestScore) {
      best = sibling;
      bestScore = score;
    }
  }
  // Eğer sayfada ?tab= yoksa ve kardeşlerin hepsi ?tab= kullanıyorsa ilkini varsayılan aktif say
  if (!best && !activeTab) {
    const firstTabMatch = siblings.find((s) => {
      const { path: p, tab } = splitHref(s.href);
      return tab !== null && (pathname === p || pathname.startsWith(`${p}/`));
    });
    if (firstTabMatch) return firstTabMatch.href;
  }
  return best?.href ?? null;
}

/**
 * Sidebar ile tek kaynaktan beslenen Komut Paleti (`⌘K`) listesi.
 * Tüm rotalar tekil `key` taşır ve gizli/kırık rotalar hariç tutulur.
 */
const EXTRA_COMMAND_ITEMS: Omit<CommandPaletteItem, "key">[] = [
  { label: AKADEMIK_MODULE_LABEL, href: "/akademik-planlama", section: "Akademik" },
  ...akademikCommandPaletteItems(),
  { label: "Yeni Sınav Oluştur", href: "/admin/olcme-degerlendirme/yeni", section: "Ölçme & Sınav", requiredPermissions: ["olcme.write", "olcme.manage"] },
  { label: "Konu & Kazanımlar", href: "/admin/olcme-degerlendirme/kazanimlar", section: "Ölçme & Sınav", requiredPermissions: ["olcme.read", "olcme.write", "olcme.manage"] },
  { label: "Puan Katsayıları", href: "/admin/olcme-degerlendirme/ayarlar", section: "Ölçme & Sınav", requiredPermissions: ["olcme.read", "olcme.write", "olcme.manage"] },
  { label: "Oturum Grupları", href: "/admin/olcme-degerlendirme/oturum-gruplari", section: "Ölçme & Sınav", requiredPermissions: ["olcme.read", "olcme.write", "olcme.manage"] },
  { label: "Sınav Salonları", href: "/admin/olcme-degerlendirme/salonlar", section: "Ölçme & Sınav", requiredPermissions: ["olcme.read", "olcme.write", "olcme.manage"] },
  { label: "Optik Formlar", href: "/admin/olcme-degerlendirme/daire-dizisi", section: "Ölçme & Sınav", requiredPermissions: ["olcme.read", "olcme.write", "olcme.manage"] },
  { label: "Optik Okuma", href: "/admin/olcme-degerlendirme/optik-okuma", section: "Ölçme & Sınav", requiredPermissions: ["olcme.read", "olcme.write", "olcme.manage"] },
  { label: "Profil & Hesap Ayarları", href: "/admin/profil", section: "Hesap" },
];

export function buildAdminCommandPaletteItems(
  user?: { is_superuser?: boolean; permissions?: string[] } | null,
): CommandPaletteItem[] {
  const result: CommandPaletteItem[] = [];
  const seenKeys = new Set<string>();
  const seenHrefs = new Set<string>();

  const pushUnique = (item: Omit<CommandPaletteItem, "key">, allowSameHref = false) => {
    if (user && !canSeeAdminNavEntry(item, user)) return;
    if (!allowSameHref && seenHrefs.has(item.href)) return;
    const key = `${item.section}|${item.label}|${item.href}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    seenHrefs.add(item.href);
    result.push({ ...item, key });
  };

  for (const menu of ADMIN_NAV_ITEMS) {
    if (user && !canSeeAdminNavEntry(menu, user)) continue;
    if (menu.href) {
      pushUnique({
        label: menu.label,
        href: menu.href,
        section: menu.label,
        requiredPermissions: menu.requiredPermissions,
      });
    }
    if (menu.children) {
      for (const child of menu.children) {
        if (child.hidden) continue;
        pushUnique({
          label: child.label,
          href: child.href,
          section: menu.label,
          requiredPermissions: child.requiredPermissions ?? menu.requiredPermissions,
        });
      }
    }
  }

  for (const extra of EXTRA_COMMAND_ITEMS) {
    pushUnique(extra, false);
  }

  return result;
}
