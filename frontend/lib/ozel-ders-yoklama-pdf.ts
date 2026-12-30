/**
 * Özel ders modern yoklama PDF dışa aktarma (jsPDF + autoTable).
 * - Güne göre / Öğretmene göre / Tek liste
 * - 4'lü özet şeridi, vektör onay kutuları, imza & not sütunu, koordinatör onayı altlığı.
 */
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { downloadJsPdf } from '@/lib/download-file';
import { resolveDersLabel, type BirebirOturum } from '@/lib/ozel-ders-api';
import type { OgrenciListPdfBranding } from '@/app/ogrenciler/lib/ogrenciListPdfExport';

export type YoklamaPdfGroupBy = 'gun' | 'ogretmen' | 'tek';
export type YoklamaPdfOrientation = 'landscape' | 'portrait';

export type YoklamaPdfOptions = {
  sessions: BirebirOturum[];
  branding: OgrenciListPdfBranding;
  useKisaAd?: boolean;
  groupBy?: YoklamaPdfGroupBy;
  orientation?: YoklamaPdfOrientation;
  includeSignature?: boolean;
  includeNotes?: boolean;
  title?: string;
};

export const YOKLAMA_PDF_COLUMN_KEYS = [
  'saat',
  'ogrenci',
  'ders',
  'ogretmen',
  'oda',
  'islendi',
  'ogretmen_gelmedi',
  'ogrenci_gelmedi',
  'iptal',
] as const;

export const YOKLAMA_PDF_COLUMN_LABELS = [
  'Saat',
  'Öğrenci',
  'Ders',
  'Öğretmen',
  'Oda',
  'İşlendi',
  'Öğrt. gelmedi',
  'Öğr. gelmedi',
  'İptal',
];

export const YOKLAMA_PDF_CHECKBOX_KEYS = [
  'islendi',
  'ogretmen_gelmedi',
  'ogrenci_gelmedi',
  'iptal',
] as const;

const DAY_TR = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const MONTH_TR = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
];

const DEFAULT_PRIMARY: [number, number, number] = [0, 94, 162];
const INK: [number, number, number] = [15, 23, 42];
const MUTED: [number, number, number] = [82, 97, 117];
const LINE: [number, number, number] = [214, 224, 235];
const ROW_ALT: [number, number, number] = [247, 250, 252];
const GREEN: [number, number, number] = [5, 150, 105];
const ROSE: [number, number, number] = [225, 29, 72];
const AMBER: [number, number, number] = [217, 119, 6];
const SLATE: [number, number, number] = [100, 116, 139];

let fontPromise: Promise<{ regular: string; bold: string }> | null = null;

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

async function fetchFontBuffer(url: string): Promise<ArrayBuffer> {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`PDF yazı tipi yüklenemedi: ${url}`);
  return resp.arrayBuffer();
}

async function loadFonts() {
  if (fontPromise) return fontPromise;
  fontPromise = (async () => {
    const [reg, bold] = await Promise.all([
      fetchFontBuffer('/fonts/Roboto-Regular.ttf'),
      fetchFontBuffer('/fonts/Roboto-Bold.ttf'),
    ]);
    return { regular: arrayBufferToBase64(reg), bold: arrayBufferToBase64(bold) };
  })().catch((err) => {
    fontPromise = null;
    throw err;
  });
  return fontPromise;
}

async function loadLogo(url: string | null | undefined): Promise<{ dataUri: string; ratio: number } | null> {
  if (!url) return null;
  try {
    const resp = await fetch(url, { credentials: 'include' });
    if (!resp.ok) return null;
    const buf = await resp.arrayBuffer();
    const ct = (resp.headers.get('content-type') || 'image/png').split(';')[0].trim();
    const dataUri = `data:${ct};base64,${arrayBufferToBase64(buf)}`;
    const ratio = await new Promise<number>((resolve) => {
      const img = new Image();
      img.onload = () => resolve((img.naturalWidth || 1) / (img.naturalHeight || 1));
      img.onerror = () => resolve(1);
      img.src = dataUri;
    });
    return { dataUri, ratio };
  } catch {
    return null;
  }
}

function parseHexRgb(hex?: string): [number, number, number] {
  if (!hex) return DEFAULT_PRIMARY;
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return DEFAULT_PRIMARY;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function formatYoklamaGunBaslik(iso: string): string {
  const [y, m, d] = (iso || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  const date = new Date(y, m - 1, d);
  return `${d} ${MONTH_TR[m - 1] || ''} ${y} ${DAY_TR[date.getDay()] || ''}`.trim();
}

function formatShortDate(iso: string): string {
  const [y, m, d] = (iso || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}`;
}

function timeRange(o: BirebirOturum): string {
  const s = (o.start_time || '').slice(0, 5);
  const e = (o.end_time || '').slice(0, 5);
  return s && e ? `${s}–${e}` : s || '—';
}

function dersCell(o: BirebirOturum, useKisaAd: boolean): string {
  const ad = resolveDersLabel(o, useKisaAd) || o.ders_ad || '—';
  if (o.oturum_turu === 'TELAFI') return `${ad} (Telafi)`;
  if (o.oturum_turu === 'EK') return `${ad} (Ek)`;
  if (o.oturum_turu === 'ETUT') return `${ad} (Etüt)`;
  return ad;
}

export function oturumToYoklamaPdfRow(
  oturum: BirebirOturum,
  useKisaAd = false,
): Record<string, string> {
  const durum = oturum.durum || '';
  return {
    saat: timeRange(oturum),
    ogrenci: oturum.ogrenci_ad || '—',
    ders: dersCell(oturum, useKisaAd),
    ogretmen: oturum.ogretmen_ad || '—',
    oda: oturum.oda_ad || '—',
    islendi: durum === 'ISLENDI' || durum === 'ONLINE' ? '1' : '',
    ogretmen_gelmedi: durum === 'OGRETMEN_GELMEDI' ? '1' : '',
    ogrenci_gelmedi: durum === 'OGRENCI_GELMEDI' ? '1' : '',
    iptal: durum === 'IPTAL' ? '1' : '',
  };
}

function sortSessions(rows: BirebirOturum[]): BirebirOturum[] {
  return [...rows].sort((a, b) => {
    const dCmp = (a.session_date || '').localeCompare(b.session_date || '');
    if (dCmp !== 0) return dCmp;
    return (a.start_time || '').localeCompare(b.start_time || '');
  });
}

function buildSections(
  sessions: BirebirOturum[],
  groupBy: YoklamaPdfGroupBy,
): { title: string; subtitle: string; rows: BirebirOturum[] }[] {
  const sorted = sortSessions(sessions);
  if (groupBy === 'tek') {
    const first = sorted[0]?.session_date?.slice(0, 10) || '';
    const last = sorted[sorted.length - 1]?.session_date?.slice(0, 10) || first;
    return [
      {
        title: first && last && first !== last
          ? `${formatYoklamaGunBaslik(first)} — ${formatYoklamaGunBaslik(last)}`
          : formatYoklamaGunBaslik(first),
        subtitle: `${sorted.length} oturum`,
        rows: sorted,
      },
    ];
  }

  const map = new Map<string, BirebirOturum[]>();
  for (const s of sorted) {
    const key =
      groupBy === 'ogretmen'
        ? s.ogretmen_ad || 'Öğretmen Atanmamış'
        : (s.session_date || '').slice(0, 10);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(s);
  }

  const entries = [...map.entries()];
  if (groupBy === 'ogretmen') {
    entries.sort((a, b) => a[0].localeCompare(b[0], 'tr'));
  }

  return entries.map(([key, list]) => ({
    title: groupBy === 'ogretmen' ? key : formatYoklamaGunBaslik(key),
    subtitle: `${list.length} oturum`,
    rows: list,
  }));
}

function drawVectorCheckbox(
  doc: jsPDF,
  cx: number,
  cy: number,
  checked: boolean,
  color: [number, number, number],
) {
  const size = 3.6;
  const x = cx - size / 2;
  const y = cy - size / 2;
  if (checked) {
    doc.setFillColor(...color);
    doc.setDrawColor(...color);
    doc.roundedRect(x, y, size, size, 0.7, 0.7, 'FD');
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.48);
    doc.line(x + 0.8, cy + 0.1, x + 1.5, cy + 0.9);
    doc.line(x + 1.5, cy + 0.9, x + 2.85, cy - 0.85);
    doc.setLineWidth(0.2);
  } else {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(168, 182, 198);
    doc.setLineWidth(0.26);
    doc.roundedRect(x, y, size, size, 0.7, 0.7, 'FD');
  }
}

export async function exportOzelDersYoklamaPdf(options: YoklamaPdfOptions): Promise<void> {
  const {
    sessions,
    branding,
    useKisaAd = false,
    groupBy = 'gun',
    orientation = 'landscape',
    includeSignature = true,
    includeNotes = true,
    title = 'Özel Ders Yoklama Listesi',
  } = options;

  if (!sessions.length) {
    throw new Error('Yoklama listesi için oturum bulunamadı.');
  }

  const [fonts, logo] = await Promise.all([
    loadFonts(),
    loadLogo(branding.logoUrl || '/img/beyaz-logo.png'),
  ]);

  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  doc.addFileToVFS('Roboto-Regular.ttf', fonts.regular);
  doc.addFont('Roboto-Regular.ttf', 'Roboto', 'normal');
  doc.addFileToVFS('Roboto-Bold.ttf', fonts.bold);
  doc.addFont('Roboto-Bold.ttf', 'Roboto', 'bold');
  doc.setFont('Roboto', 'normal');

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentW = pageW - margin * 2;
  const primary = parseHexRgb(branding.temaRengi);
  const sections = buildSections(sessions, groupBy);
  const nowStr = new Date().toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const drawHeader = (sectionTitle: string, sectionSubtitle: string, list: BirebirOturum[]) => {
    // Sleek brand header strip
    doc.setFillColor(...primary);
    doc.rect(0, 0, pageW, 20, 'F');

    let textX = margin;
    if (logo) {
      const h = 11;
      const w = Math.min(28, h * logo.ratio);
      doc.addImage(logo.dataUri, 'PNG', margin, 4.5, w, h, undefined, 'FAST');
      textX = margin + w + 4.5;
    }

    doc.setTextColor(255, 255, 255);
    doc.setFont('Roboto', 'bold');
    doc.setFontSize(12);
    doc.text(title, textX, 9.2);

    doc.setFont('Roboto', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(220, 234, 248);
    const orgLine = [branding.kurumAd, branding.subeAd].filter(Boolean).join(' · ');
    doc.text(orgLine || '3K Kampüs', textX, 14.2);

    // Right side: section title + timestamp
    doc.setTextColor(255, 255, 255);
    doc.setFont('Roboto', 'bold');
    doc.setFontSize(9.5);
    doc.text(sectionTitle, pageW - margin, 9.2, { align: 'right' });

    doc.setFont('Roboto', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(220, 234, 248);
    doc.text(`${sectionSubtitle} · Oluşturma: ${nowStr}`, pageW - margin, 14.2, { align: 'right' });

    // 4-metric executive summary strip
    const done = list.filter((x) => x.durum === 'ISLENDI' || x.durum === 'ONLINE').length;
    const planned = list.filter((x) => x.durum === 'PLANLANDI').length;
    const missed = list.filter((x) =>
      ['OGRENCI_GELMEDI', 'OGRETMEN_GELMEDI', 'IPTAL'].includes(x.durum),
    ).length;

    const kpis: { label: string; value: string; color: [number, number, number] }[] = [
      { label: 'Toplam Oturum', value: String(list.length), color: primary },
      { label: 'İşlendi', value: String(done), color: GREEN },
      { label: 'Planlandı (Bekleyen)', value: String(planned), color: AMBER },
      { label: 'Gelmedi / İptal', value: String(missed), color: ROSE },
    ];
    const gap = 3;
    const cardW = (contentW - gap * 3) / 4;
    const cardY = 23.5;
    const cardH = 10.5;

    kpis.forEach((k, idx) => {
      const cx = margin + idx * (cardW + gap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.2);
      doc.roundedRect(cx, cardY, cardW, cardH, 1.4, 1.4, 'FD');
      doc.setFont('Roboto', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(...k.color);
      doc.text(k.value, cx + 3.2, cardY + 5.1);
      doc.setFont('Roboto', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(...MUTED);
      doc.text(k.label, cx + 3.2, cardY + 8.6);
    });
  };

  sections.forEach((sec, secIdx) => {
    if (secIdx > 0) doc.addPage();
    drawHeader(sec.title, sec.subtitle, sec.rows);

    const showDateCol = groupBy !== 'gun';
    const showTeacherCol = groupBy !== 'ogretmen';

    type ColSpec = { key: string; header: string; width?: number; align?: 'left' | 'center' };
    const cols: ColSpec[] = [
      { key: 'no', header: '#', width: 7, align: 'center' },
      ...(showDateCol ? [{ key: 'tarih', header: 'Tarih', width: 13, align: 'center' as const }] : []),
      { key: 'saat', header: 'Saat', width: 20, align: 'center' },
      { key: 'ogrenci', header: 'Öğrenci' },
      { key: 'ders', header: 'Ders', width: orientation === 'landscape' ? 34 : 26 },
      ...(showTeacherCol
        ? [{ key: 'ogretmen', header: 'Öğretmen', width: orientation === 'landscape' ? 34 : 26 }]
        : []),
      { key: 'oda', header: 'Oda', width: 17, align: 'center' },
      { key: 'cb_islendi', header: 'İşl.', width: 10, align: 'center' },
      { key: 'cb_ogrt', header: 'Öğrt.G', width: 12, align: 'center' },
      { key: 'cb_ogr', header: 'Öğr.G', width: 11, align: 'center' },
      { key: 'cb_iptal', header: 'İpt.', width: 10, align: 'center' },
      ...(includeNotes ? [{ key: 'not', header: 'Not', width: orientation === 'landscape' ? 34 : 22 }] : []),
      ...(includeSignature ? [{ key: 'imza', header: 'İmza', width: orientation === 'landscape' ? 28 : 22, align: 'center' as const }] : []),
    ];

    const colStyles: Record<number, { cellWidth?: number; halign?: 'left' | 'center' }> = {};
    cols.forEach((c, idx) => {
      colStyles[idx] = {
        ...(c.width ? { cellWidth: c.width } : {}),
        ...(c.align ? { halign: c.align } : {}),
      };
    });

    const bodyRows = sec.rows.map((s, idx) =>
      cols.map((c) => {
        if (c.key === 'no') return String(idx + 1);
        if (c.key === 'tarih') return formatShortDate(s.session_date);
        if (c.key === 'saat') return timeRange(s);
        if (c.key === 'ogrenci') return s.ogrenci_ad || '—';
        if (c.key === 'ders') return dersCell(s, useKisaAd);
        if (c.key === 'ogretmen') return s.ogretmen_ad || '—';
        if (c.key === 'oda') return s.oda_ad || '—';
        if (c.key === 'not') return (s.notes || s.sebep_display || '').slice(0, 48);
        return '';
      }),
    );

    const cbCols = new Map<number, { field: 'islendi' | 'ogrt' | 'ogr' | 'iptal'; color: [number, number, number] }>();
    cols.forEach((c, idx) => {
      if (c.key === 'cb_islendi') cbCols.set(idx, { field: 'islendi', color: GREEN });
      if (c.key === 'cb_ogrt') cbCols.set(idx, { field: 'ogrt', color: AMBER });
      if (c.key === 'cb_ogr') cbCols.set(idx, { field: 'ogr', color: ROSE });
      if (c.key === 'cb_iptal') cbCols.set(idx, { field: 'iptal', color: SLATE });
    });

    autoTable(doc, {
      startY: 37,
      margin: { left: margin, right: margin, top: 37, bottom: 20 },
      head: [cols.map((c) => c.header)],
      body: bodyRows,
      theme: 'grid',
      columnStyles: colStyles,
      styles: {
        font: 'Roboto',
        fontSize: orientation === 'landscape' ? 8 : 7.3,
        cellPadding: { top: 2.8, bottom: 2.8, left: 2.4, right: 2.4 },
        textColor: INK,
        lineColor: LINE,
        lineWidth: 0.18,
        valign: 'middle',
        minCellHeight: 8.5,
      },
      headStyles: {
        font: 'Roboto',
        fontStyle: 'bold',
        fontSize: 7.3,
        fillColor: [241, 245, 249],
        textColor: INK,
        lineColor: [203, 213, 225],
        lineWidth: 0.22,
        minCellHeight: 7.5,
      },
      alternateRowStyles: {
        fillColor: ROW_ALT,
      },
      didDrawCell: (data) => {
        if (data.section !== 'body') return;
        const spec = cbCols.get(data.column.index);
        if (!spec) return;
        const oturum = sec.rows[data.row.index];
        if (!oturum) return;
        const d = oturum.durum || '';
        const checked =
          (spec.field === 'islendi' && (d === 'ISLENDI' || d === 'ONLINE')) ||
          (spec.field === 'ogrt' && d === 'OGRETMEN_GELMEDI') ||
          (spec.field === 'ogr' && d === 'OGRENCI_GELMEDI') ||
          (spec.field === 'iptal' && d === 'IPTAL');
        drawVectorCheckbox(
          doc,
          data.cell.x + data.cell.width / 2,
          data.cell.y + data.cell.height / 2,
          checked,
          spec.color,
        );
      },
      didDrawPage: (data) => {
        if (data.pageNumber > 1) {
          drawHeader(sec.title, sec.subtitle, sec.rows);
        }
      },
    });
  });

  // Page footer + coordinator signature block on every page
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.22);
    doc.line(margin, pageH - 14.5, pageW - margin, pageH - 14.5);

    doc.setFont('Roboto', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(...MUTED);
    doc.text(
      'İşl.: İşlendi · Öğrt.G: Öğretmen Gelmedi · Öğr.G: Öğrenci Gelmedi · İpt.: İptal',
      margin,
      pageH - 9.8,
    );
    doc.text(
      'Koordinatör Onay / İmza: _____________________',
      pageW - margin - 34,
      pageH - 9.8,
      { align: 'right' },
    );
    doc.setFont('Roboto', 'bold');
    doc.setTextColor(...INK);
    doc.text(`Sayfa ${p} / ${pageCount}`, pageW - margin, pageH - 9.8, { align: 'right' });
  }

  const sorted = sortSessions(sessions);
  const first = sorted[0]?.session_date?.slice(0, 10) || 'liste';
  const last = sorted[sorted.length - 1]?.session_date?.slice(0, 10) || first;
  const suffix = groupBy === 'ogretmen' ? 'ogretmen' : groupBy === 'tek' ? 'liste' : 'gunluk';
  const fileName =
    first !== last
      ? `yoklama_${suffix}_${first}_${last}.pdf`
      : `yoklama_${suffix}_${first}.pdf`;

  await downloadJsPdf(doc, fileName);
}
