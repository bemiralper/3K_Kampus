export const AKADEMIK_BASE = '/akademik-planlama';
export const MUHASEBE_AKADEMIK_BASE = '/muhasebe/akademik-planlama';

export const AKADEMIK_MODULE_LABEL = 'Akademik Operasyon';

export type AkademikNavGroup =
  | 'Tanımlar'
  | 'Planlama'
  | 'Ders Takip & Telafi'
  | 'Özel Dersler'
  | 'Görüntüleme'
  | 'Analiz';

export type AkademikTabItem = {
  segment: string;
  label: string;
  /** Sidebar/tab nav'da gizle; rota yine çalışır */
  hidden?: boolean;
};

export type AkademikGroupDef = {
  slug: string;
  label: AkademikNavGroup;
  /** Menü/ana sayfa/komut paletinde gizle; rotalar çalışmaya devam eder */
  hidden?: boolean;
  tabs: AkademikTabItem[];
};

export const AKADEMIK_GROUPS: AkademikGroupDef[] = [
  {
    slug: 'tanimlar',
    label: 'Tanımlar',
    // Program Kurulumu (3 adım) tüm bu tanımları tek akışta yönetir; rotalar çalışmaya devam eder.
    hidden: true,
    tabs: [
      { segment: 'ders-saatleri', label: 'Ders Saatleri', hidden: true },
      { segment: 'haftalik-gun-yapilari', label: 'Çalışma Takvimi', hidden: true },
    ],
  },
  {
    slug: 'planlama',
    label: 'Planlama',
    tabs: [
      { segment: 'program-kurulumu', label: 'Program Kurulumu' },
      { segment: 'sinif-ders-planlari', label: 'Sınıf Ders Planları', hidden: true },
      { segment: 'ders-programi', label: 'Ders Programı', hidden: true },
    ],
  },
  {
    slug: 'ders-operasyonlari',
    label: 'Ders Takip & Telafi',
    tabs: [
      { segment: 'ogretmen-yoklamalari', label: 'Ders Takip & Telafi' },
      { segment: 'program-revizyonlari', label: 'Program Revizyonları', hidden: true },
    ],
  },
  {
    slug: 'ozel-ders-yonetimi',
    label: 'Özel Dersler',
    tabs: [
      { segment: 'ogrenci-programlari', label: 'Öğrenci Planları' },
      { segment: 'ogrenci-ozel-ders', label: 'Öğrenci Özel Ders', hidden: true },
      { segment: 'birebir-ders-oturumlari', label: 'Oturum & Yoklama' },
      { segment: 'birebir-telafi-dersleri', label: 'Telafiler' },
      { segment: 'premium-paketler', label: 'Paket Kotaları', hidden: true },
      { segment: 'hakedis-takibi', label: 'Hakediş & Bordro' },
    ],
  },
  {
    slug: 'goruntuleme',
    label: 'Görüntüleme',
    tabs: [
      { segment: 'sinif-programi', label: 'Sınıf Programı' },
      { segment: 'ogretmen-programi', label: 'Öğretmen Programı' },
      { segment: 'derslik-programi', label: 'Derslik Programı' },
      { segment: 'brans-programi', label: 'Branş Programı' },
      { segment: 'canli-ders-durumu', label: 'Canlı Ders Durumu' },
    ],
  },
  {
    slug: 'analiz',
    label: 'Analiz',
    // Ekranlar henüz yazılmadı; hazır olana kadar menüde görünmez.
    hidden: true,
    tabs: [
      { segment: 'ders-yukleri', label: 'Ders Yükleri' },
      { segment: 'derslik-kullanimi', label: 'Derslik Kullanımı' },
      { segment: 'ogretmen-yogunlugu', label: 'Öğretmen Yoğunluğu' },
      { segment: 'devamsizlik-analizleri', label: 'Devamsızlık Analizleri' },
      { segment: 'ders-gerceklestirme-oranlari', label: 'Ders Gerçekleşme Oranları' },
      { segment: 'program-istatistikleri', label: 'Program İstatistikleri' },
    ],
  },
];

export function resolveAkademikBase(pathname?: string | null): string {
  const path =
    pathname ??
    (typeof window !== 'undefined' ? window.location.pathname : null);
  if (path?.startsWith(MUHASEBE_AKADEMIK_BASE) || path?.startsWith('/muhasebe/')) {
    return MUHASEBE_AKADEMIK_BASE;
  }
  return AKADEMIK_BASE;
}

export function akademikPortalHomeHref(basePath: string = AKADEMIK_BASE): string {
  return basePath.startsWith('/muhasebe') ? '/muhasebe/dashboard' : '/dashboard';
}

export function akademikGroupHref(groupSlug: string, basePath?: string): string {
  const base = basePath ?? resolveAkademikBase();
  return `${base}/${groupSlug.replace(/^\//, '')}`;
}

export function akademikTabHref(
  groupSlug: string,
  tabSegment: string,
  basePath?: string,
): string {
  const base = basePath ?? resolveAkademikBase();
  return `${akademikGroupHref(groupSlug, base)}/${tabSegment.replace(/^\//, '')}`;
}

/** Admin `/akademik-planlama/...` → muhasebe eşdeğeri (portal-only kullanıcılar için). */
export function toMuhasebeAkademikPath(pathname: string, search: string = ''): string {
  if (pathname.startsWith(MUHASEBE_AKADEMIK_BASE)) {
    return `${pathname}${search}`;
  }
  if (pathname === AKADEMIK_BASE || pathname.startsWith(`${AKADEMIK_BASE}/`)) {
    return `${MUHASEBE_AKADEMIK_BASE}${pathname.slice(AKADEMIK_BASE.length)}${search}`;
  }
  return `${MUHASEBE_AKADEMIK_BASE}${search}`;
}

export function findAkademikGroup(groupSlug: string): AkademikGroupDef | undefined {
  return AKADEMIK_GROUPS.find((group) => group.slug === groupSlug);
}

export function findAkademikTab(
  groupSlug: string,
  tabSegment: string,
): { group: AkademikGroupDef; tab: AkademikTabItem } | undefined {
  const group = findAkademikGroup(groupSlug);
  if (!group) return undefined;
  const tab = group.tabs.find((item) => item.segment === tabSegment);
  if (!tab) return undefined;
  return { group, tab };
}

export function akademikVisibleGroups(): AkademikGroupDef[] {
  return AKADEMIK_GROUPS.filter((group) => !group.hidden);
}

export function akademikFirstVisibleTab(group: AkademikGroupDef): AkademikTabItem {
  return group.tabs.find((tab) => !tab.hidden) ?? group.tabs[0];
}

export function akademikSidebarChildren(basePath: string = AKADEMIK_BASE) {
  return akademikVisibleGroups().map((group) => ({
    label: group.label,
    href: akademikTabHref(group.slug, akademikFirstVisibleTab(group).segment, basePath),
    /** Aktif menü eşlemesi — grup altındaki tüm sekmeler */
    matchPrefix: akademikGroupHref(group.slug, basePath),
  }));
}

export function akademikBreadcrumbMap(): Record<string, string> {
  const map: Record<string, string> = {
    'akademik-planlama': AKADEMIK_MODULE_LABEL,
  };
  for (const group of AKADEMIK_GROUPS) {
    map[group.slug] = group.label;
    for (const tab of group.tabs) {
      map[tab.segment] = tab.label;
    }
  }
  return map;
}

export function akademikCommandPaletteItems(basePath: string = AKADEMIK_BASE) {
  const items: { label: string; href: string; section: string }[] = [];

  for (const group of akademikVisibleGroups()) {
    for (const tab of group.tabs) {
      if (tab.hidden) continue;
      items.push({
        label: `${group.label} · ${tab.label}`,
        href: akademikTabHref(group.slug, tab.segment, basePath),
        section: AKADEMIK_MODULE_LABEL,
      });
    }
  }

  return items;
}
