/** Deterministik sakin kurumsal renk paleti (3K Kampüs) — ders / öğretmen kimliğine göre. */

export type ScheduleColorBy = 'ders' | 'ogretmen' | 'none';

export type ScheduleColor = {
  /** Ultra-açık yüzey tinti (Excel/PDF ve diğer ekranlarla geriye dönük uyumlu) */
  bg: string;
  /** İnce kenarlık tonu */
  border: string;
  /** Sol şerit / nokta için net kurumsal vurgu rengi */
  accent: string;
  /** Koyu okunaklı metin tonu */
  text: string;
};

const STORAGE_KEY = 'dp-color-by';

const PALETTE: readonly ScheduleColor[] = [
  // 0: 3K Mavi (Matematik)
  { bg: '#eff6fc', border: '#c4def3', accent: '#0061a6', text: '#0f172a' },
  // 1: Zümrüt (Biyoloji)
  { bg: '#ecfdf5', border: '#b7ebd6', accent: '#059669', text: '#0f172a' },
  // 2: İndigo (Fizik)
  { bg: '#eef2ff', border: '#cdd7fb', accent: '#4f46e5', text: '#0f172a' },
  // 3: Mor (Kimya)
  { bg: '#f5f3ff', border: '#ddd6fe', accent: '#7c3aed', text: '#0f172a' },
  // 4: Gül (Türkçe / Edebiyat)
  { bg: '#fdf2f8', border: '#f5cbe0', accent: '#db2777', text: '#0f172a' },
  // 5: Petrol / Teal (Coğrafya)
  { bg: '#eefbf9', border: '#b8eae3', accent: '#0d9488', text: '#0f172a' },
  // 6: Kiremit (Tarih)
  { bg: '#fff7ed', border: '#f7d5b2', accent: '#ea580c', text: '#0f172a' },
  // 7: Gök Mavi (Geometri)
  { bg: '#f0f9ff', border: '#bee3f8', accent: '#0284c7', text: '#0f172a' },
  // 8: Kehribar (Felsefe / Din)
  { bg: '#fffbeb', border: '#f6df9d', accent: '#d97706', text: '#0f172a' },
  // 9: Camgöbeği (İngilizce / Dil)
  { bg: '#ecfeff', border: '#b4e9f2', accent: '#0891b2', text: '#0f172a' },
  // 10: Zeytin / Adaçayı
  { bg: '#f7fee7', border: '#d2eaad', accent: '#65a30d', text: '#0f172a' },
  // 11: Arduvaz
  { bg: '#f1f5f9', border: '#cbd5e1', accent: '#475569', text: '#0f172a' },
];

const LESSON_BRANCH_INDEX: readonly [string, number][] = [
  ['matematik', 0],
  ['biyoloji', 1],
  ['fizik', 2],
  ['kimya', 3],
  ['turkce', 4],
  ['turk dili', 4],
  ['edebiyat', 4],
  ['cografya', 5],
  ['tarih', 6],
  ['inkilap', 6],
  ['geometri', 7],
  ['felsefe', 8],
  ['din kultur', 8],
  ['ingilizce', 9],
  ['almanca', 9],
  ['yabanci dil', 9],
  ['fen', 1],
  ['sosyal', 6],
];

export function getScheduleColorBy(): ScheduleColorBy {
  if (typeof window === 'undefined') return 'ders';
  const v = window.localStorage.getItem(STORAGE_KEY);
  if (v === 'ogretmen' || v === 'none' || v === 'ders') return v;
  return 'ders';
}

export function setScheduleColorBy(value: ScheduleColorBy): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, value);
}

function hashId(id: number): number {
  let x = Math.imul(id ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return Math.abs(x);
}

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function normalizeLessonRoot(name: string): string {
  const cleaned = name
    .trim()
    .replace(/\s*[-–—]?\s*\d{1,2}$/, '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return cleaned;
}

/**
 * Kurumsal 12 tonluk paletten deterministik renk seçer.
 * `name` verildiğinde (ders modu) Biyoloji-1 ve Biyoloji-2 aynı rengi paylaşır.
 */
export function colorForKey(
  id: number | null | undefined,
  name?: string | null,
): ScheduleColor | null {
  if (name && name.trim()) {
    const root = normalizeLessonRoot(name);
    if (root) {
      for (const [token, idx] of LESSON_BRANCH_INDEX) {
        if (root.includes(token)) return PALETTE[idx];
      }
      return PALETTE[hashString(root) % PALETTE.length];
    }
  }
  if (id == null || id <= 0) return null;
  return PALETTE[hashId(id) % PALETTE.length];
}

/** PDF / export için hex (#RRGGBB). */
export function colorForKeyHex(
  id: number | null | undefined,
  name?: string | null,
): { bg: string; text: string; border: string; accent: string } | null {
  const c = colorForKey(id, name);
  if (!c) return null;
  return { bg: c.bg, text: c.text, border: c.border, accent: c.accent };
}
