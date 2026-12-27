export const ADMIN_ETUT_BASE = '/admin/etut-merkezi';
export const MUHASEBE_ETUT_BASE = '/muhasebe/etut-merkezi';
export const COACH_ETUT_BASE = '/coach/etut-merkezi';

export type EtutTabKey = 'salonlar' | 'kaynak' | 'dolaplar' | 'program' | 'raporlar';

export interface EtutNavItem {
  key: EtutTabKey;
  segment: string;
  label: string;
}

/** Eski 5/7 CRUD sekmesi kaldırıldı — yalnızca 3 odaklı görünüm! */
export const ETUT_NAV_ITEMS: EtutNavItem[] = [
  { key: 'salonlar', segment: '', label: 'Salonlar' },
  { key: 'program', segment: 'program-izin', label: 'Zaman & İzin' },
  { key: 'raporlar', segment: 'raporlar', label: 'Analiz' },
];

export function etutHref(basePath: string, segment?: string): string {
  if (!segment) return basePath;
  return `${basePath}/${segment.replace(/^\//, '')}`;
}

export function getEtutBasePath(pathname?: string | null): string {
  if (pathname?.startsWith(COACH_ETUT_BASE)) return COACH_ETUT_BASE;
  if (pathname?.startsWith(MUHASEBE_ETUT_BASE)) return MUHASEBE_ETUT_BASE;
  return ADMIN_ETUT_BASE;
}

export function isCoachEtutPath(pathname?: string | null): boolean {
  return Boolean(pathname?.startsWith(COACH_ETUT_BASE));
}

export function student360Href(isCoachMode: boolean, studentId: number): string {
  return isCoachMode ? `/coach/ogrenciler/${studentId}` : `/ogrenciler/${studentId}`;
}
