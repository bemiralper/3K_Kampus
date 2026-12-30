import type { BirebirHakedis } from '@/lib/ozel-ders-api';

export type HakedisTab = 'kuyruk' | 'ogretmenler' | 'bordro' | 'ucretsiz' | 'tumu';
export type HakedisGroupBy = 'durum' | 'ogretmen' | 'tarih' | 'ders';
export type HakedisRailFilter = '' | 'INCELEME' | 'TASLAK' | 'ONAYLANDI' | 'BORDOYA_ISLENDI' | 'UCRETSIZ' | 'IPTAL';

export const moneyFmt = new Intl.NumberFormat('tr-TR', {
  style: 'currency',
  currency: 'TRY',
});

export const UNIT_LABELS: Record<string, string> = {
  SAAT_BASI: 'saat',
  DERS_BASI: 'ders',
};

export const RULE_LABELS: Record<string, string> = {
  MESAI_DISI_SADECE: 'Sadece mesai dışında',
  HER_ZAMAN: 'Her zaman',
  HICBIR_ZAMAN: 'Ücretsiz',
};

export const STATUS_ORDER: Record<string, number> = {
  INCELEME: 0,
  TASLAK: 1,
  ONAYLANDI: 2,
  BORDOYA_ISLENDI: 3,
  UCRETSIZ: 4,
  IPTAL: 5,
};

export const STATUS_GROUP_META: Record<
  string,
  { title: string; tone: 'overdue' | 'today' | 'normal'; dot: string; tag: string }
> = {
  INCELEME: { title: 'İnceleme Gerekli', tone: 'overdue', dot: 'is-miss', tag: 'is-miss' },
  TASLAK: { title: 'Onay Bekleyen (Taslak)', tone: 'today', dot: 'is-overdue', tag: 'is-overdue' },
  ONAYLANDI: { title: 'Onaylandı · Bordroya Hazır', tone: 'normal', dot: 'is-done', tag: 'is-done' },
  BORDOYA_ISLENDI: { title: 'Bordroya İşlendi', tone: 'normal', dot: 'is-live', tag: 'is-live' },
  UCRETSIZ: { title: 'Ücretsiz (Mesai İçi)', tone: 'normal', dot: 'is-future', tag: 'is-cancel' },
  IPTAL: { title: 'İptal Edilenler', tone: 'normal', dot: 'is-cancel', tag: 'is-cancel' },
};

export function sumHakedisMoney(rows: BirebirHakedis[]): number {
  return rows.reduce((total, row) => total + Math.round((Number(row.tutar) || 0) * 100), 0) / 100;
}

export function formatHours(sureDk: number): string {
  const h = Math.round((sureDk / 60) * 10) / 10;
  return `${String(h).replace('.', ',')} sa`;
}

export function isActionableHakedis(row: BirebirHakedis): boolean {
  return row.durum === 'INCELEME' || row.durum === 'TASLAK' || row.durum === 'ONAYLANDI';
}

export function matchesHakedisTab(row: BirebirHakedis, tab: HakedisTab): boolean {
  if (tab === 'kuyruk') return isActionableHakedis(row);
  if (tab === 'bordro') return row.durum === 'BORDOYA_ISLENDI';
  if (tab === 'ucretsiz') return row.durum === 'UCRETSIZ' || row.durum === 'IPTAL';
  return true;
}

export function computeHakedisDistribution(rows: BirebirHakedis[]) {
  let inceleme = 0;
  let taslak = 0;
  let taslakTotal = 0;
  let onayli = 0;
  let onayliTotal = 0;
  let bordro = 0;
  let bordroTotal = 0;
  let ucretsiz = 0;
  let iptal = 0;
  let periodTotal = 0;

  for (const r of rows) {
    const cents = Math.round((Number(r.tutar) || 0) * 100);
    if (r.durum !== 'IPTAL') periodTotal += cents;
    switch (r.durum) {
      case 'INCELEME':
        inceleme += 1;
        break;
      case 'TASLAK':
        taslak += 1;
        taslakTotal += cents;
        break;
      case 'ONAYLANDI':
        onayli += 1;
        onayliTotal += cents;
        break;
      case 'BORDOYA_ISLENDI':
        bordro += 1;
        bordroTotal += cents;
        break;
      case 'UCRETSIZ':
        ucretsiz += 1;
        break;
      case 'IPTAL':
        iptal += 1;
        break;
      default:
        break;
    }
  }

  return {
    total: rows.length,
    actionable: inceleme + taslak + onayli,
    inceleme,
    taslak,
    taslakTotal: taslakTotal / 100,
    onayli,
    onayliTotal: onayliTotal / 100,
    bordro,
    bordroTotal: bordroTotal / 100,
    ucretsiz,
    iptal,
    periodTotal: periodTotal / 100,
  };
}

export type TeacherAggregate = {
  ogretmen: number;
  ogretmen_ad: string;
  dersler: string[];
  rows: BirebirHakedis[];
  draftRows: BirebirHakedis[];
  count: number;
  sureDk: number;
  inceleme: number;
  taslak: number;
  onayli: number;
  bordro: number;
  ucretsiz: number;
  iptal: number;
  tutar: number;
  onayliTutar: number;
  taslakTutar: number;
  bordroTutar: number;
  missingContract: number;
  missingRate: number;
};

export function aggregateTeachers(
  rows: BirebirHakedis[],
  resolveDers: (r: BirebirHakedis) => string,
): TeacherAggregate[] {
  const map = new Map<number, TeacherAggregate & { dersSet: Set<string>; cents: number; oCents: number; tCents: number; bCents: number }>();

  for (const r of rows) {
    let e = map.get(r.ogretmen);
    if (!e) {
      e = {
        ogretmen: r.ogretmen,
        ogretmen_ad: r.ogretmen_ad,
        dersler: [],
        dersSet: new Set<string>(),
        rows: [],
        draftRows: [],
        count: 0,
        sureDk: 0,
        inceleme: 0,
        taslak: 0,
        onayli: 0,
        bordro: 0,
        ucretsiz: 0,
        iptal: 0,
        tutar: 0,
        onayliTutar: 0,
        taslakTutar: 0,
        bordroTutar: 0,
        cents: 0,
        oCents: 0,
        tCents: 0,
        bCents: 0,
        missingContract: 0,
        missingRate: 0,
      };
      map.set(r.ogretmen, e);
    }
    const label = resolveDers(r);
    if (label) e.dersSet.add(label);
    e.rows.push(r);
    e.count += 1;
    e.sureDk += r.sure_dk || 0;
    const cents = Math.round((Number(r.tutar) || 0) * 100);
    if (r.durum !== 'IPTAL') e.cents += cents;

    if (r.durum === 'INCELEME') {
      e.inceleme += 1;
      const msg = (r.aciklama || '').toLocaleLowerCase('tr');
      if (msg.includes('sözleşme')) e.missingContract += 1;
      else if (msg.includes('ücret') || msg.includes('tarife')) e.missingRate += 1;
    } else if (r.durum === 'TASLAK') {
      e.taslak += 1;
      e.tCents += cents;
      e.draftRows.push(r);
    } else if (r.durum === 'ONAYLANDI') {
      e.onayli += 1;
      e.oCents += cents;
    } else if (r.durum === 'BORDOYA_ISLENDI') {
      e.bordro += 1;
      e.bCents += cents;
    } else if (r.durum === 'UCRETSIZ') {
      e.ucretsiz += 1;
    } else if (r.durum === 'IPTAL') {
      e.iptal += 1;
    }
  }

  return [...map.values()]
    .map(({ dersSet, cents, oCents, tCents, bCents, ...rest }) => ({
      ...rest,
      dersler: [...dersSet].sort((a, b) => a.localeCompare(b, 'tr')),
      tutar: cents / 100,
      onayliTutar: oCents / 100,
      taslakTutar: tCents / 100,
      bordroTutar: bCents / 100,
    }))
    .sort((a, b) => b.tutar - a.tutar || b.inceleme - a.inceleme || a.ogretmen_ad.localeCompare(b.ogretmen_ad, 'tr'));
}

export function statusTagTone(durum: string): string {
  return STATUS_GROUP_META[durum]?.tag || 'is-cancel';
}

export function statusDotTone(durum: string): string {
  return STATUS_GROUP_META[durum]?.dot || 'is-cancel';
}

export function monthShortLabel(yil: number, ay: number): string {
  const months = ['', 'Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  return `${months[ay] || ay} ${String(yil).slice(2)}`;
}

export function shortReviewLabel(row: BirebirHakedis): string {
  const msg = (row.aciklama || '').toLocaleLowerCase('tr');
  if (msg.includes('sözleşme')) return 'Sözleşme yok';
  if (msg.includes('ücret') || msg.includes('tarife')) return 'Ücret yok';
  if (msg.includes('kayıt yok')) return 'Kayıtsız';
  return row.durum_display;
}

export function partialMesaiLabel(row: BirebirHakedis): string | null {
  const payable = row.hesap_detayi?.ucretli_dakika;
  if (typeof payable !== 'number' || !row.sure_dk || payable <= 0 || payable >= row.sure_dk) {
    return null;
  }
  return `${payable}/${row.sure_dk} dk mesai dışı`;
}

const PREF_GROUP_KEY = 'ozel-ders-hkw-group';

export function readHakedisGroup(): HakedisGroupBy {
  if (typeof window === 'undefined') return 'durum';
  try {
    const v = localStorage.getItem(PREF_GROUP_KEY);
    if (v === 'durum' || v === 'ogretmen' || v === 'tarih' || v === 'ders') return v;
  } catch {
    /* ignore */
  }
  return 'durum';
}

export function saveHakedisGroup(g: HakedisGroupBy) {
  try {
    localStorage.setItem(PREF_GROUP_KEY, g);
  } catch {
    /* ignore */
  }
}
