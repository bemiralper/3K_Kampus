/**
 * Özel ders Telafi Takip Listesi PDF dışa aktarma (jsPDF + autoTable).
 * - Türkçe Roboto font, kurum logosu, 4'lü KPI özet şeridi
 * - Yaşlandırma, kaynak türü, WA durumu ve koordinatör imza alanı.
 */
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { downloadJsPdf } from '@/lib/download-file';
import { resolveDersLabel, type BirebirOturum } from '@/lib/ozel-ders-api';
import type { OgrenciListPdfBranding } from '@/app/ogrenciler/lib/ogrenciListPdfExport';

export type TelafiPdfOptions = {
  rows: BirebirOturum[];
  branding: OgrenciListPdfBranding;
  title?: string;
  subtitle?: string;
  useKisaAd?: boolean;
};

const INK: [number, number, number] = [15, 23, 42];
const MUTED: [number, number, number] = [82, 97, 117];
const LINE: [number, number, number] = [214, 224, 235];
const ROW_ALT: [number, number, number] = [247, 250, 252];
const DEFAULT_PRIMARY: [number, number, number] = [0, 94, 162];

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

function hexToRgb(hex?: string | null): [number, number, number] {
  const clean = (hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return DEFAULT_PRIMARY;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function ageDays(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return 0;
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const rowUtc = Date.UTC(y, m - 1, d);
  return Math.max(0, Math.floor((todayUtc - rowUtc) / 86400000));
}

function formatDateShort(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}.${m}.${y}`;
}

export async function exportOzelDersTelafiPdf(opts: TelafiPdfOptions): Promise<void> {
  const { rows, branding, useKisaAd = false } = opts;
  if (!rows.length) throw new Error('PDF oluşturmak için kayıt yok.');

  const [fonts, logo] = await Promise.all([loadFonts(), loadLogo(branding.logoUrl)]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.addFileToVFS('Roboto-Regular.ttf', fonts.regular);
  doc.addFont('Roboto-Regular.ttf', 'Roboto', 'normal');
  doc.addFileToVFS('Roboto-Bold.ttf', fonts.bold);
  doc.addFont('Roboto-Bold.ttf', 'Roboto', 'bold');
  doc.setFont('Roboto', 'normal');

  const primary = hexToRgb(branding.temaRengi);
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 11;

  const teacherDebt = rows.filter((r) => r.durum === 'OGRETMEN_GELMEDI').length;
  const studentMiss = rows.filter((r) => r.durum === 'OGRENCI_GELMEDI').length;
  const stale60 = rows.filter((r) => r.telafi_durumu === 'BEKLENIYOR' && ageDays(r.session_date) >= 60).length;

  const now = new Date();
  const stamp = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const drawHeader = () => {
    doc.setFillColor(...primary);
    doc.rect(0, 0, pageW, 2.2, 'F');

    let textX = margin;
    if (logo) {
      const h = 11.5;
      const w = Math.min(28, h * logo.ratio);
      try {
        doc.addImage(logo.dataUri, 'PNG', margin, 6.2, w, h, undefined, 'FAST');
        textX = margin + w + 4;
      } catch {
        textX = margin;
      }
    }

    doc.setFont('Roboto', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(...INK);
    doc.text(opts.title || 'Özel Ders Telafi Takip Listesi', textX, 11.2);

    doc.setFont('Roboto', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(...MUTED);
    const kurumLine = [branding.kurumAd, branding.subeAd, opts.subtitle].filter(Boolean).join(' · ');
    doc.text(kurumLine, textX, 15.8);
    doc.text(`Oluşturulma: ${stamp}`, pageW - margin, 11.2, { align: 'right' });

    const kpis = [
      { label: 'TOPLAM KAYIT', value: String(rows.length) },
      { label: 'ÖĞRT. KAYNAKLI (KURUM)', value: String(teacherDebt) },
      { label: 'ÖĞR. KAYNAKLI', value: String(studentMiss) },
      { label: '60+ GÜN BEKLEYEN', value: String(stale60) },
    ];
    const kpiGap = 3.5;
    const kpiW = (pageW - margin * 2 - kpiGap * 3) / 4;
    kpis.forEach((k, idx) => {
      const x = margin + idx * (kpiW + kpiGap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.25);
      doc.roundedRect(x, 20.5, kpiW, 11, 1.8, 1.8, 'FD');
      doc.setFont('Roboto', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(...MUTED);
      doc.text(k.label, x + 3.2, 24.4);
      doc.setFont('Roboto', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(...INK);
      doc.text(k.value, x + 3.2, 29.5);
    });
  };

  drawHeader();

  const sorted = [...rows].sort(
    (a, b) => a.session_date.localeCompare(b.session_date) || a.start_time.localeCompare(b.start_time),
  );

  const body = sorted.map((r) => {
    const waCount = r.bildirim_ozeti?.count ?? r.bildirimler?.length ?? 0;
    const kaynakLabel =
      r.durum === 'OGRETMEN_GELMEDI'
        ? 'Öğrt. Gelmedi'
        : r.durum === 'OGRENCI_GELMEDI'
          ? 'Öğr. Gelmedi'
          : r.durum_display;
    const linkInfo = r.telafi_oturum
      ? `Planlandı: ${formatDateShort(r.telafi_oturum.session_date)} ${r.telafi_oturum.start_time.slice(0, 5)}`
      : r.kaynak_oturum
        ? `Kaynak: ${formatDateShort(r.kaynak_oturum.session_date)}`
        : r.telafi_durumu_display;
    return [
      `${formatDateShort(r.session_date)}\n${(r.start_time || '').slice(0, 5)}–${(r.end_time || '').slice(0, 5)}`,
      r.telafi_durumu === 'BEKLENIYOR' ? `${ageDays(r.session_date)} gün` : '—',
      r.ogrenci_ad,
      resolveDersLabel(r, useKisaAd),
      r.ogretmen_ad || '—',
      `${kaynakLabel}${r.sebep_display ? `\n${r.sebep_display}` : ''}`,
      waCount > 0 ? 'Gönderildi' : 'Bekliyor',
      linkInfo,
      '',
    ];
  });

  autoTable(doc, {
    startY: 35,
    margin: { left: margin, right: margin, top: 35, bottom: 18 },
    head: [['Tarih / Saat', 'Bekleme', 'Öğrenci', 'Ders', 'Öğretmen', 'Kaynak / Sebep', 'WA', 'Durum / Bağlantı', 'Arama / Not']],
    body,
    theme: 'grid',
    styles: {
      font: 'Roboto',
      fontSize: 7.4,
      cellPadding: 2.2,
      textColor: INK,
      lineColor: LINE,
      lineWidth: 0.2,
      valign: 'middle',
    },
    headStyles: {
      fillColor: primary,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.3,
    },
    alternateRowStyles: { fillColor: ROW_ALT },
    columnStyles: {
      0: { cellWidth: 23 },
      1: { cellWidth: 16, halign: 'center' },
      2: { cellWidth: 34, fontStyle: 'bold' },
      3: { cellWidth: 24 },
      4: { cellWidth: 31 },
      5: { cellWidth: 44 },
      6: { cellWidth: 18, halign: 'center' },
      7: { cellWidth: 34 },
      8: { cellWidth: 'auto' },
    },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) drawHeader();
    },
  });

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.22);
    doc.line(margin, pageH - 14, pageW - margin, pageH - 14);
    doc.setFont('Roboto', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(...MUTED);
    doc.text('Öğrt. Gelmedi = Kurum telafi borcu · Öğr. Gelmedi = Öğrenci mazereti', margin, pageH - 9.2);
    doc.text('Koordinatör İmza: _____________________', pageW - margin - 34, pageH - 9.2, { align: 'right' });
    doc.setFont('Roboto', 'bold');
    doc.setTextColor(...INK);
    doc.text(`Sayfa ${p} / ${pageCount}`, pageW - margin, pageH - 9.2, { align: 'right' });
  }

  const dStamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  await downloadJsPdf(doc, `telafi_takip_${dStamp}.pdf`);
}
