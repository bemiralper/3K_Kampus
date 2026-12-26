'use client';

import {
  ClipboardList,
  Download,
  FileSpreadsheet,
  ListOrdered,
  Printer,
  RectangleHorizontal,
  RectangleVertical,
  Users,
  X,
} from 'lucide-react';
import type { AttendanceSheetData } from '@/lib/kutuphane-api';
import { abbreviateDayName, weeklyTableMinWidth, type WeekDayBlock } from '@/lib/yoklama-sheet-print';
import YoklamaModalPortal from './YoklamaModalPortal';
import YoklamaSheetHeader from './YoklamaSheetHeader';
import { ATTENDANCE_STATUS_LABELS, safeDate } from './yoklama-constants';

interface AttendanceSheetModalProps {
  open: boolean;
  loading: boolean;
  mode: 'daily' | 'weekly';
  data: (AttendanceSheetData & { weekDays?: WeekDayBlock[] }) | null;
  libraryName: string;
  librarySubeAdi?: string;
  sortBy: 'desk' | 'student';
  onSortByChange: (next: 'desk' | 'student') => void;
  orientation: 'portrait' | 'landscape';
  onOrientationChange: (next: 'portrait' | 'landscape') => void;
  exportFormat: 'csv' | 'xlsx' | null;
  onExport: (format: 'csv' | 'xlsx') => void;
  onPrint: () => void;
  onClose: () => void;
  sortStudents: (students: any[]) => any[];
}

function SheetLegend() {
  return (
    <div className="yk-legend" style={{ marginTop: 10, marginBottom: 4 }}>
      <strong>Lejant:</strong>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <span className="yk-sheet-check-ok">✓</span>
        Var
      </span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <span style={{ display: 'inline-block', width: 15, height: 15, borderRadius: 4, backgroundColor: '#e0e7ff', border: '1.2px solid #6366f1', textAlign: 'center', lineHeight: '13px', fontSize: 9, fontWeight: 700, color: '#4338ca' }}>İ</span>
        İzinli
      </span>
      {Object.entries(ATTENDANCE_STATUS_LABELS)
        .filter(([k]) => k !== 'PRESENT' && k !== 'EXCUSED')
        .map(([, v]) => (
          <span key={v.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ display: 'inline-block', width: 15, height: 15, borderRadius: 4, backgroundColor: v.bg, border: `1.2px solid ${v.color}`, textAlign: 'center', lineHeight: '13px', fontSize: 9, fontWeight: 700, color: v.color }}>{v.label.charAt(0)}</span>
            {v.label}
          </span>
        ))}
    </div>
  );
}

function StatusCell({ yk }: { yk?: { izinli_mi?: boolean; durum?: string | null } }) {
  if (yk?.izinli_mi || yk?.durum === 'EXCUSED') {
    return <span className="yok-sheet-mark" style={{ backgroundColor: '#e0e7ff', border: '1.2px solid #6366f1', color: '#4338ca' }}>İ</span>;
  }
  if (yk && yk.durum && yk.durum !== 'PRESENT') {
    const meta = ATTENDANCE_STATUS_LABELS[yk.durum];
    return (
      <span
        className="yok-sheet-mark"
        style={{
          backgroundColor: meta?.bg || '#f3f4f6',
          border: `1.2px solid ${meta?.color || '#ccc'}`,
          color: meta?.color || '#999',
        }}
      >
        {(meta?.label || '').charAt(0)}
      </span>
    );
  }
  if (yk?.durum === 'PRESENT') {
    return <span className="yk-sheet-check-ok" aria-label="Var">✓</span>;
  }
  return <span className="yok-sheet-check" />;
}

function calcSummary(stu: any, colIds: string[]) {
  let presentOrLate = 0;
  let absent = 0;
  let late = 0;
  let counted = 0;
  colIds.forEach((cid) => {
    const yk = stu.yoklamalar?.[cid];
    if (!yk?.durum) return;
    if (yk.izinli_mi || yk.durum === 'EXCUSED') return;
    counted += 1;
    if (yk.durum === 'PRESENT' || yk.durum === 'LATE') presentOrLate += 1;
    if (yk.durum === 'ABSENT') absent += 1;
    if (yk.durum === 'LATE') late += 1;
  });
  const pct = counted > 0 ? Math.round((presentOrLate / counted) * 100) : null;
  return { presentOrLate, absent, late, counted, pct };
}

export default function AttendanceSheetModal({
  open,
  loading,
  mode,
  data,
  libraryName,
  librarySubeAdi,
  sortBy,
  onSortByChange,
  orientation,
  onOrientationChange,
  exportFormat,
  onExport,
  onPrint,
  onClose,
  sortStudents,
}: AttendanceSheetModalProps) {
  if (!open) return null;

  const weekDays = data?.weekDays || [];
  const sortedStudents = data ? sortStudents(data.students) : [];
  const PERIYOT_SHORT: Record<string, string> = { MORNING: 'S', AFTERNOON: 'Ö', EVENING: 'A', CUSTOM: 'Öz' };

  // Haftalık modda gerçek oturumu olmayan boş günleri tek "—" sütuna daralt
  const compactWeekDays = weekDays.map((day) => {
    const realCols = day.columns.filter((c: any) => !c.empty);
    return { ...day, displayCols: realCols };
  });
  const allWeeklyRealColIds = compactWeekDays.flatMap((d) => d.displayCols.map((c: any) => c.id));
  const dailyColIds = (data?.columns || []).map((c) => c.id);

  return (
    <YoklamaModalPortal>
      <div className="sd-veil" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div
          className={`yk-sheet-modal${mode === 'daily' ? ' is-daily' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="yk-sheet-title"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="yk-modal-head">
            <div>
              <h3 id="yk-sheet-title">
                <ClipboardList size={17} aria-hidden />
                Yoklama Çizelgesi — {mode === 'weekly' ? 'Haftalık' : 'Günlük'}
              </h3>
              {data && (
                <div className="yk-modal-sub">
                  {data.salon_adi} · {mode === 'daily'
                    ? safeDate(data.tarih).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' })
                    : data.tarih}
                </div>
              )}
            </div>
            <div className="yk-modal-controls">
              <div className="yk-seg" role="group" aria-label="Sıralama">
                <button type="button" aria-pressed={sortBy === 'desk'} onClick={() => onSortByChange('desk')}>
                  <ListOrdered size={13} aria-hidden /> Masa
                </button>
                <button type="button" aria-pressed={sortBy === 'student'} onClick={() => onSortByChange('student')}>
                  <Users size={13} aria-hidden /> Öğrenci
                </button>
              </div>
              <button type="button" className="sd-btn" onClick={() => onExport('xlsx')} disabled={exportFormat !== null}>
                <FileSpreadsheet size={14} aria-hidden />
                {exportFormat === 'xlsx' ? 'Hazırlanıyor…' : 'Excel'}
              </button>
              <button type="button" className="sd-btn" onClick={() => onExport('csv')} disabled={exportFormat !== null}>
                <Download size={14} aria-hidden />
                {exportFormat === 'csv' ? 'Hazırlanıyor…' : 'CSV'}
              </button>
              <div className="yk-seg" role="group" aria-label="Yazdırma yönü" title="PDF/Yazdır sayfa yönü">
                <button type="button" aria-pressed={orientation === 'portrait'} aria-label="Dikey yazdır" onClick={() => onOrientationChange('portrait')}>
                  <RectangleVertical size={13} aria-hidden />
                </button>
                <button type="button" aria-pressed={orientation === 'landscape'} aria-label="Yatay yazdır" onClick={() => onOrientationChange('landscape')}>
                  <RectangleHorizontal size={13} aria-hidden />
                </button>
              </div>
              <button type="button" className="sd-btn sd-btn-primary" onClick={onPrint}>
                <Printer size={14} aria-hidden /> Yazdır / PDF
              </button>
              <button type="button" className="yk-modal-close" aria-label="Pencereyi kapat" onClick={onClose}>
                <X size={16} aria-hidden />
              </button>
            </div>
          </div>

          <div className="yk-modal-body" id="yoklama-kagidi-print">
            {loading ? (
              <div className="sd-empty"><strong>Çizelge yükleniyor…</strong></div>
            ) : !data || data.students.length === 0 ? (
              <div className="sd-empty">
                <strong>Veri bulunamadı</strong>
                <span>Seçili tarih için yoklama verisi yok</span>
              </div>
            ) : mode === 'weekly' ? (
              <>
                <YoklamaSheetHeader
                  title="Haftalık Yoklama Çizelgesi"
                  salonAdi={libraryName}
                  subeAdi={librarySubeAdi}
                  tarihLabel={data.tarih}
                  ogrenciSayisi={sortedStudents.length}
                />
                <SheetLegend />
                <div className="yok-sheet-scroll">
                  <table className="yok-sheet-table" style={{ minWidth: weeklyTableMinWidth(compactWeekDays) + 78 }}>
                    <colgroup>
                      <col className="yok-col-num" />
                      <col className="yok-col-name" />
                      <col className="yok-col-desk" />
                      {compactWeekDays.flatMap((day) =>
                        (day.displayCols.length > 0 ? day.displayCols : [{ id: `${day.tarih}_empty` }]).map((col: any) => (
                          <col key={col.id} className="yok-col-period" />
                        )),
                      )}
                      <col className="yk-col-sum" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th rowSpan={2} className="yok-col-num yok-sticky-num">#</th>
                        <th rowSpan={2} className="yok-col-name yok-sticky-name">Öğrenci</th>
                        <th rowSpan={2} className="yok-col-desk">Masa</th>
                        {compactWeekDays.map((day) => (
                          <th
                            key={day.tarih}
                            colSpan={Math.max(day.displayCols.length, 1)}
                            className={`yok-day-head${day.displayCols.length === 0 ? ' closed' : ''}`}
                          >
                            {abbreviateDayName(day.gunAdi)}
                            <span className="yok-day-date">
                              {safeDate(day.tarih).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })}
                            </span>
                          </th>
                        ))}
                        <th rowSpan={2} className="yk-col-sum">Toplam</th>
                      </tr>
                      <tr>
                        {compactWeekDays.map((day) =>
                          day.displayCols.length > 0 ? day.displayCols.map((col: any) => (
                            <th key={col.id} className="yok-period-head">
                              {PERIYOT_SHORT[col.periyot] || (col.label || '').slice(0, 1)}
                              {col.ders_no ? <span className="yok-period-ders">{col.ders_no}</span> : null}
                            </th>
                          )) : (
                            <th key={`${day.tarih}_empty`} className="yok-period-head">—</th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {sortedStudents.map((stu, idx) => {
                        const sum = calcSummary(stu, allWeeklyRealColIds);
                        return (
                          <tr key={stu.ogrenci_id}>
                            <td className="yok-col-num yok-sticky-num">{idx + 1}</td>
                            <td className="yok-col-name yok-sticky-name" title={stu.ogrenci_adi}>{stu.ogrenci_adi}</td>
                            <td className="yok-col-desk">{stu.masa_no || '—'}</td>
                            {compactWeekDays.map((day) =>
                              day.displayCols.length > 0 ? day.displayCols.map((col: any) => (
                                <td key={col.id} className="yok-col-period">
                                  <StatusCell yk={stu.yoklamalar[col.id]} />
                                </td>
                              )) : (
                                <td key={`${day.tarih}_empty`} className="yok-col-period">—</td>
                              ),
                            )}
                            <td className="yk-col-sum">
                              {sum.counted > 0
                                ? `${sum.absent ? `${sum.absent}Y ` : ''}${sum.late ? `${sum.late}G ` : ''}%${sum.pct}`
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <>
                <YoklamaSheetHeader
                  title="Günlük Yoklama Çizelgesi"
                  salonAdi={libraryName}
                  subeAdi={librarySubeAdi}
                  tarihLabel={safeDate(data.tarih).toLocaleDateString('tr-TR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                  ogrenciSayisi={data.students.length}
                />
                <SheetLegend />
                <div className="yok-sheet-scroll">
                  <table className="yok-sheet-table" style={{ width: '100%' }}>
                    <colgroup>
                      <col className="yok-col-num" />
                      <col className="yok-col-name" />
                      <col className="yok-col-desk" />
                      {data.columns.map((col) => (
                        <col key={col.id} style={{ width: 64, minWidth: 52 }} />
                      ))}
                      <col className="yk-col-sum" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th className="yok-col-num">#</th>
                        <th className="yok-col-name">Öğrenci</th>
                        <th className="yok-col-desk">Masa</th>
                        {data.columns.map((col) => (
                          <th key={col.id} style={{ fontSize: 10.5, padding: '6px 4px' }}>
                            {(col.label || '').split(' ')[0]}
                          </th>
                        ))}
                        <th className="yk-col-sum">Katılım</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedStudents.map((stu, idx) => {
                        const sum = calcSummary(stu, dailyColIds);
                        return (
                          <tr key={stu.ogrenci_id}>
                            <td className="yok-col-num">{idx + 1}</td>
                            <td className="yok-col-name" title={stu.ogrenci_adi}>{stu.ogrenci_adi}</td>
                            <td className="yok-col-desk">{stu.masa_no || '—'}</td>
                            {data.columns.map((col) => (
                              <td key={col.id}>
                                <StatusCell yk={stu.yoklamalar[col.id]} />
                              </td>
                            ))}
                            <td className="yk-col-sum">
                              {sum.counted > 0 ? `${sum.presentOrLate}/${sum.counted}` : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </YoklamaModalPortal>
  );
}
