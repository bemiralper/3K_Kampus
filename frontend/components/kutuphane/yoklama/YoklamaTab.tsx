'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { CalendarRange, Bell, Check, ClipboardList, LayoutGrid, Plus } from 'lucide-react';
import {
  fetchAttendanceSessions,
  openAttendanceSession,
  fetchAttendanceSessionDetail,
  fetchAttendanceRecords,
  saveAttendanceRecords,
  openLessonAttendanceSessions,
  fetchAttendanceSheetData,
  fetchWeeklyAttendanceSummary,
  downloadAttendanceSheetExport,
  fetchAttendanceNotifyStatus,
  fetchSubeler,
  type AttendanceSession,
  type AttendanceRecord,
  type AttendanceStatus,
  type AttendanceSheetData,
  type WeeklySummary,
  type SubeInfo,
  type AttendanceNotifyStatusResponse,
  type AttendanceNotifyEventType,
  type AttendancePendingNotification,
} from '@/lib/kutuphane-api';
import { useKurum } from '@/lib/contexts/KurumContext';
import { brandingFromKurum } from '@/lib/kurum-branding';
import {
  buildYoklamaPrintHtml,
  openYoklamaPrintWindow,
  getWeekRange,
  formatWeekRangeLabel,
  type WeekDayBlock,
} from '@/lib/yoklama-sheet-print';
import { downloadBlob } from '@/lib/download-file';
import YoklamaSessionDrawer from './YoklamaSessionDrawer';
import LibraryAttendanceNotifySheet from './LibraryAttendanceNotifySheet';
import YoklamaModalPortal from './YoklamaModalPortal';
import OpenSessionModal from './OpenSessionModal';
import AttendanceSheetModal from './AttendanceSheetModal';
import WeeklySummaryModal from './WeeklySummaryModal';
import styles from '@/components/attendance/Yoklama.module.css';
import {
  ALL_PERIYOT_OPTIONS,
  ATTENDANCE_STATUS_LABELS,
  PERIOD_LABELS,
  PERIYOT_SIRA,
  roundTo5Min,
  safeDate,
  toISODateLocal,
} from './yoklama-constants';
import './yoklama-sheet.css';
import './yoklama-drawer.css';
import '@/app/admin/kutuphane/salonlar/[id]/salon-detail-polish.css';

export interface YoklamaTabProps {
  initialDate?: string;
  controlledDate?: string;
  onDateChange?: (nextDate: string) => void;
  libraryId: string;
  libraryName: string;
  librarySubeId?: number;
  librarySubeAdi?: string;
}

export default function YoklamaTab({
  initialDate,
  controlledDate,
  onDateChange,
  libraryId,
  libraryName,
  librarySubeId,
  librarySubeAdi,
}: YoklamaTabProps) {
  const { activeKurum } = useKurum();

  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [internalDate, setInternalDate] = useState(() => initialDate ?? toISODateLocal(new Date()));
  const selectedDate = controlledDate ?? internalDate;
  const setSelectedDate = useCallback((nextDate: string) => {
    if (onDateChange) onDateChange(nextDate);
    else setInternalDate(nextDate);
  }, [onDateChange]);

  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const toastTimer = useRef<number | null>(null);

  const [detailSession, setDetailSession] = useState<AttendanceSession | null>(null);
  const [detailRecords, setDetailRecords] = useState<AttendanceRecord[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailDirty, setDetailDirty] = useState(false);
  const [savingRecords, setSavingRecords] = useState(false);
  const savingRef = useRef(false);

  const [notifyStatus, setNotifyStatus] = useState<AttendanceNotifyStatusResponse | null>(null);
  const [notifySheetOpen, setNotifySheetOpen] = useState(false);
  const [notifyInitialEvent, setNotifyInitialEvent] = useState<AttendanceNotifyEventType | undefined>(undefined);
  const [previewOgrenciIds, setPreviewOgrenciIds] = useState<number[] | undefined>(undefined);
  const [pendingBanner, setPendingBanner] = useState<AttendancePendingNotification | null>(null);

  const [showOpenModal, setShowOpenModal] = useState(false);
  const [openingSession, setOpeningSession] = useState(false);
  const [openType, setOpenType] = useState<'PERIOD' | 'LESSON'>('PERIOD');
  const [selectedPeriyot, setSelectedPeriyot] = useState('MORNING');
  const [subeler, setSubeler] = useState<SubeInfo[]>([]);
  const [selectedSube, setSelectedSube] = useState<number | null>(null);

  const [showSheet, setShowSheet] = useState(false);
  const [sheetData, setSheetData] = useState<(AttendanceSheetData & { weekDays?: WeekDayBlock[] }) | null>(null);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetMode, setSheetMode] = useState<'daily' | 'weekly'>('daily');
  const [sheetOrientation, setSheetOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [sheetSortBy, setSheetSortBy] = useState<'desk' | 'student'>('desk');
  const [sheetExportFormat, setSheetExportFormat] = useState<'csv' | 'xlsx' | null>(null);

  const [showWeekly, setShowWeekly] = useState(false);
  const [weeklyData, setWeeklyData] = useState<WeeklySummary | null>(null);
  const [weeklyLoading, setWeeklyLoading] = useState(false);

  const [dersProgrami, setDersProgrami] = useState<any>(null);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const showToastMsg = useCallback((type: 'success' | 'error', msg: string) => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast({ type, msg });
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  const getActivePeriyotlar = useCallback((tarih: string): string[] => {
    if (!dersProgrami || !dersProgrami.gun_bazli_aktiflik) return ['MORNING', 'AFTERNOON', 'EVENING'];
    const d = safeDate(tarih);
    const jsDay = d.getDay();
    const pyDay = jsDay === 0 ? 6 : jsDay - 1;
    const gunConf = dersProgrami.gun_bazli_aktiflik[String(pyDay)];
    if (!gunConf || !gunConf.aktif) return [];
    return gunConf.periyotlar || [];
  }, [dersProgrami]);

  const periodOptions = useMemo(() => {
    const aktifler = getActivePeriyotlar(selectedDate);
    return ALL_PERIYOT_OPTIONS.map((p) => ({
      ...p,
      disabled: !aktifler.includes(p.key),
    }));
  }, [selectedDate, getActivePeriyotlar]);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setListError('');
    try {
      const res = await fetchAttendanceSessions(libraryId, { tarih: selectedDate });
      if (res.success && res.data) {
        setSessions(Array.isArray(res.data) ? res.data : []);
      } else {
        setListError((res as { error?: string }).error || 'Yoklama oturumları yüklenemedi.');
      }
    } catch (e) {
      setListError(e instanceof Error ? e.message : 'Yoklama oturumları yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [libraryId, selectedDate]);

  useEffect(() => { void loadSessions(); }, [loadSessions]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetchSubeler();
        if (res.data) {
          const subs = res.data as SubeInfo[];
          setSubeler(subs);
          const targetSubeId = librarySubeId || subs.find((s) => s.program_var)?.id;
          if (targetSubeId) {
            setSelectedSube(targetSubeId);
            try {
              const { fetchDersProgramlari } = await import('@/lib/kutuphane-api');
              const pRes = await fetchDersProgramlari({ sube_id: targetSubeId });
              if (pRes.success && pRes.data) {
                const prog = Array.isArray(pRes.data) ? pRes.data[0] : pRes.data;
                if (prog) setDersProgrami(prog);
              }
            } catch { /* ders programı opsiyonel */ }
          }
        }
      } catch { /* şube listesi opsiyonel */ }
    })();
  }, [librarySubeId]);

  useEffect(() => {
    if (!showOpenModal && !showSheet && !showWeekly) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showOpenModal) setShowOpenModal(false);
      else if (showSheet) { setShowSheet(false); setSheetData(null); }
      else if (showWeekly) { setShowWeekly(false); setWeeklyData(null); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showOpenModal, showSheet, showWeekly]);

  const handleOpenSession = async () => {
    if (openingSession) return;
    if (!selectedPeriyot) { showToastMsg('error', 'Lütfen bir periyot seçin'); return; }
    setOpeningSession(true);
    try {
      if (openType === 'LESSON') {
        if (!selectedSube) { showToastMsg('error', 'Ders bazlı yoklama için şube seçin'); return; }
        const res = await openLessonAttendanceSessions(libraryId, {
          periyot_kodu: selectedPeriyot,
          tarih: selectedDate,
          sube_id: selectedSube,
        });
        if (res.success) {
          const count = Array.isArray(res.data) ? res.data.length : 0;
          showToastMsg('success', `${count} ders yoklaması açıldı`);
          setShowOpenModal(false);
          void loadSessions();
        } else {
          showToastMsg('error', (res as { error?: string }).error || 'Yoklama açılamadı');
        }
      } else {
        const res = await openAttendanceSession(libraryId, {
          periyot_kodu: selectedPeriyot,
          tarih: selectedDate,
        });
        if (res.success) {
          showToastMsg('success', 'Yoklama oturumu açıldı');
          setShowOpenModal(false);
          void loadSessions();
        } else {
          showToastMsg('error', (res as { error?: string }).error || 'Yoklama açılamadı');
        }
      }
    } catch (err) {
      showToastMsg('error', err instanceof Error ? err.message : 'Yoklama açılamadı');
    } finally {
      setOpeningSession(false);
    }
  };

  const handleOpenAllPeriods = async () => {
    if (openingSession) return;
    const aktifler = getActivePeriyotlar(selectedDate);
    if (aktifler.length === 0) {
      showToastMsg('error', 'Bu gün için aktif periyot yok');
      return;
    }
    const toOpen = aktifler.filter(
      (pk) => !sessions.some((s) => s.periyot_kodu === pk && s.yoklama_tipi !== 'LESSON'),
    );
    if (!toOpen.length) {
      showToastMsg('error', 'Tüm aktif periyotlar için yoklama zaten açık');
      return;
    }
    setOpeningSession(true);
    try {
      const results = await Promise.allSettled(
        toOpen.map((pk) => openAttendanceSession(libraryId, { periyot_kodu: pk, tarih: selectedDate })),
      );
      const opened = results.filter((r) => r.status === 'fulfilled' && r.value.success).length;
      const skipped = aktifler.length - toOpen.length;
      if (opened > 0) {
        showToastMsg('success', `${opened} periyot yoklaması açıldı${skipped ? ` (${skipped} zaten vardı)` : ''}`);
        setShowOpenModal(false);
        void loadSessions();
      } else {
        showToastMsg('error', 'Yoklama açılamadı');
      }
    } finally {
      setOpeningSession(false);
    }
  };

  const openYoklamaModal = () => {
    const firstActive = periodOptions.find((p) => !p.disabled)?.key || 'MORNING';
    setSelectedPeriyot(firstActive);
    if (librarySubeId) setSelectedSube(librarySubeId);
    setShowOpenModal(true);
  };

  const loadNotifyData = useCallback(async (sessionId: string) => {
    try {
      const statusRes = await fetchAttendanceNotifyStatus(libraryId, sessionId);
      if (statusRes.success && statusRes.data) setNotifyStatus(statusRes.data);
    } catch { /* bildirim durumu opsiyonel */ }
  }, [libraryId]);

  const loadDetail = async (session: AttendanceSession) => {
    setDetailSession(session);
    setDetailLoading(true);
    setDetailDirty(false);
    setPendingBanner(null);
    try {
      const res = await fetchAttendanceSessionDetail(libraryId, session.id);
      if (res.success && res.data) {
        setDetailRecords((res.data as { records?: AttendanceRecord[] }).records || []);
      } else {
        showToastMsg('error', (res as { error?: string }).error || 'Oturum kayıtları yüklenemedi');
      }
      await loadNotifyData(session.id);
    } catch (e) {
      showToastMsg('error', e instanceof Error ? e.message : 'Oturum kayıtları yüklenemedi');
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshLiveLessons = useCallback(async (sessionId: string) => {
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      const res = await fetchAttendanceRecords(libraryId, sessionId);
      if (!res.success || !res.data) return;
      const fresh = res.data;
      setDetailRecords((prev) => prev.map((row) => {
        const next = fresh.find((item) => item.id === row.id);
        return next ? { ...row, canli_ders: next.canli_ders } : row;
      }));
    } catch { /* canlı yoklama sessiz yenileme */ }
  }, [libraryId]);

  useEffect(() => {
    if (!detailSession || detailSession.tarih !== toISODateLocal(new Date())) return;
    const timer = window.setInterval(() => {
      void refreshLiveLessons(detailSession.id);
    }, 45000);
    return () => window.clearInterval(timer);
  }, [detailSession, refreshLiveLessons]);

  const openNotifyPreview = (event?: AttendanceNotifyEventType, ogrenciIds?: number[]) => {
    setNotifyInitialEvent(event);
    setPreviewOgrenciIds(ogrenciIds);
    setNotifySheetOpen(true);
  };

  const handleNotifySent = async (sent: number, errors?: string[]) => {
    if (sent > 0) {
      showToastMsg('success', `${sent} veliye WhatsApp mesajı iletildi`);
      if (errors?.length) showToastMsg('error', errors[0]);
    } else {
      showToastMsg('error', errors?.[0] || 'Mesaj gönderilemedi. WhatsApp hattı veya şablon ayarını kontrol edin.');
    }
    if (detailSession) await loadNotifyData(detailSession.id);
    setPendingBanner(null);
  };

  const handleSaveRecords = async () => {
    if (!detailSession || savingRef.current) return;
    savingRef.current = true;
    setSavingRecords(true);
    try {
      const records = detailRecords.map((r) => ({
        ogrenci_id: r.ogrenci_id,
        durum: r.durum,
        notlar: r.notlar || '',
        giris_saati: r.giris_saati || '',
        cikis_saati: r.cikis_saati || '',
      }));
      const res = await saveAttendanceRecords(libraryId, detailSession.id, records);
      if (res.success) {
        const data = res.data as { saved?: number; records?: AttendanceRecord[]; pending_notifications?: AttendancePendingNotification[] } | undefined;
        showToastMsg('success', `${data?.saved || records.length} öğrenci güncellendi`);
        setDetailDirty(false);
        if (data?.records) setDetailRecords(data.records);
        if (data?.pending_notifications?.length) setPendingBanner(data.pending_notifications[0]);
        await loadNotifyData(detailSession.id);
        void loadSessions();
      } else {
        showToastMsg('error', (res as { error?: string }).error || 'Kaydetme başarısız');
      }
    } catch (err) {
      showToastMsg('error', err instanceof Error ? err.message : 'Kaydetme başarısız');
    } finally {
      savingRef.current = false;
      setSavingRecords(false);
    }
  };

  const updateRecord = (recordId: string, field: string, value: string) => {
    setDetailDirty(true);
    setDetailRecords((prev) => prev.map((r) => {
      if (r.id !== recordId) return r;
      const updated = { ...r, [field]: value };
      if (field === 'durum') {
        if (value === 'LATE' && !r.giris_saati) updated.giris_saati = roundTo5Min(new Date());
        else if (value !== 'LATE') updated.giris_saati = null;
        if (value === 'ABSENT' || value === 'EXCUSED') updated.cikis_saati = null;
      }
      return updated;
    }));
  };

  const setAllStatus = (status: AttendanceStatus) => {
    const now = roundTo5Min(new Date());
    setDetailDirty(true);
    setDetailRecords((prev) => prev.map((r) => {
      if (r.izinli_mi) return r;
      const updated = { ...r, durum: status };
      if (status === 'LATE') {
        if (!r.giris_saati) updated.giris_saati = now;
      } else {
        updated.giris_saati = null;
      }
      return updated;
    }));
  };

  const loadSheet = async (mode: 'daily' | 'weekly' = 'daily') => {
    setSheetMode(mode);
    setShowSheet(true);
    setSheetLoading(true);
    try {
      if (mode === 'weekly') {
        const { monday, sunday, days } = getWeekRange(selectedDate);
        const baslangic = toISODateLocal(monday);
        const bitis = toISODateLocal(sunday);
        const res = await fetchAttendanceSheetData(libraryId, { baslangic, bitis });
        if (!res.success || !res.data) {
          showToastMsg('error', (res as { error?: string }).error || 'Haftalık çizelge yüklenemedi');
          setSheetData(null);
          return;
        }
        const sd = res.data as AttendanceSheetData & { columns: Array<any> };
        const colsByDay = new Map<string, any[]>();
        (sd.columns || []).forEach((col: any) => {
          const dayKey = col.tarih || baslangic;
          if (!colsByDay.has(dayKey)) colsByDay.set(dayKey, []);
          colsByDay.get(dayKey)!.push(col);
        });

        const weekDays: WeekDayBlock[] = days.map((d) => {
          const tarih = toISODateLocal(d);
          const gunAdi = d.toLocaleDateString('tr-TR', { weekday: 'long' });
          const aktifPeriyotlar = getActivePeriyotlar(tarih);
          const gunKapali = aktifPeriyotlar.length === 0;
          const dayColumns: any[] = (colsByDay.get(tarih) || [])
            .filter((col) => gunKapali || aktifPeriyotlar.includes(col.periyot))
            .map((col) => ({ ...col, id: col.id, original_id: col.id, gun_tarih: tarih }));

          if (!gunKapali && dayColumns.length === 0 && aktifPeriyotlar.length > 0) {
            aktifPeriyotlar.forEach((pk) => {
              const lbl = ALL_PERIYOT_OPTIONS.find((p) => p.key === pk)?.shortLabel || pk;
              dayColumns.push({ id: `${tarih}_empty_${pk}`, label: lbl, periyot: pk, ders_no: null, original_id: `empty_${pk}`, gun_tarih: tarih, empty: true });
            });
          }

          dayColumns.sort((a, b) => {
            const sa = PERIYOT_SIRA[a.periyot] ?? 99;
            const sb = PERIYOT_SIRA[b.periyot] ?? 99;
            return sa !== sb ? sa - sb : (a.ders_no || 0) - (b.ders_no || 0);
          });
          return { tarih, gunAdi, columns: dayColumns, kapali: gunKapali };
        });

        const allColumns: any[] = [];
        weekDays.forEach((day) => {
          day.columns.forEach((col) => allColumns.push({ ...col, gun_adi: day.gunAdi, gun_tarih: day.tarih }));
        });
        setSheetData({
          salon_adi: libraryName,
          tarih: formatWeekRangeLabel(monday, sunday),
          columns: allColumns,
          students: sd.students || [],
          weekDays,
        });
      } else {
        const res = await fetchAttendanceSheetData(libraryId, { tarih: selectedDate });
        if (res.success && res.data) {
          const sd = res.data as AttendanceSheetData;
          sd.salon_adi = libraryName;
          const aktifPeriyotlar = getActivePeriyotlar(selectedDate);
          if (aktifPeriyotlar.length > 0) {
            sd.columns = sd.columns.filter((col) => aktifPeriyotlar.includes(col.periyot));
          }
          sd.columns.sort((a, b) => {
            const sa = PERIYOT_SIRA[a.periyot] ?? 99;
            const sb = PERIYOT_SIRA[b.periyot] ?? 99;
            return sa !== sb ? sa - sb : (a.ders_no || 0) - (b.ders_no || 0);
          });
          setSheetData(sd);
        } else {
          showToastMsg('error', (res as { error?: string }).error || 'Günlük çizelge yüklenemedi');
          setSheetData(null);
        }
      }
    } catch (e) {
      showToastMsg('error', e instanceof Error ? e.message : 'Çizelge yüklenemedi');
      setSheetData(null);
    } finally {
      setSheetLoading(false);
    }
  };

  const sortStudents = (students: any[]) => [...students].sort((a, b) => {
    if (sheetSortBy === 'desk') {
      const nA = parseInt(a.masa_no || '', 10) || 9999;
      const nB = parseInt(b.masa_no || '', 10) || 9999;
      if (nA !== nB) return nA - nB;
      return (a.masa_no || '').localeCompare(b.masa_no || '', 'tr');
    }
    return (a.ogrenci_adi || '').localeCompare(b.ogrenci_adi || '', 'tr');
  });

  const handlePrintSheet = () => {
    if (!sheetData) return;
    const branding = activeKurum ? brandingFromKurum(activeKurum) : null;
    const html = buildYoklamaPrintHtml({
      meta: {
        mode: sheetMode,
        salonAdi: libraryName,
        subeAdi: librarySubeAdi,
        tarihLabel: sheetData.tarih,
        kurumBranding: branding,
        orientation: sheetOrientation,
      },
      students: sheetData.students,
      columns: sheetData.columns,
      weekDays: sheetData.weekDays,
      sortStudents,
    });
    openYoklamaPrintWindow(html);
  };

  const handleDownloadAttendanceExport = async (format: 'csv' | 'xlsx') => {
    if (!sheetData || sheetData.students.length === 0) return;
    const isWeekly = sheetMode === 'weekly';
    const sorted = sortStudents(sheetData.students);

    const columns: { key: string; label: string }[] = [
      { key: 'sira', label: '#' },
      { key: 'ogrenci', label: 'Öğrenci' },
      { key: 'masa', label: 'Masa' },
    ];

    const statusLabel = (yk: { izinli_mi?: boolean; durum?: string | null } | undefined) => {
      if (!yk) return '';
      if (yk.izinli_mi || yk.durum === 'EXCUSED') return 'İzinli';
      if (yk.durum) return ATTENDANCE_STATUS_LABELS[yk.durum]?.label || yk.durum;
      return '';
    };

    const rows: Record<string, string>[] = [];
    if (isWeekly && sheetData.weekDays) {
      const P: Record<string, string> = { MORNING: 'Sabah', AFTERNOON: 'Öğle', EVENING: 'Akşam' };
      sheetData.weekDays.forEach((day) => {
        const gunLabel = day.gunAdi.charAt(0).toLocaleUpperCase('tr-TR') + day.gunAdi.slice(1);
        if (day.columns.length > 0) {
          day.columns.forEach((col: any) => {
            columns.push({
              key: `${day.tarih}_${col.id}`,
              label: `${gunLabel} - ${P[col.periyot || ''] || col.label || ''}`,
            });
          });
        } else {
          columns.push({ key: `${day.tarih}_empty`, label: gunLabel });
        }
      });
      sorted.forEach((stu, idx) => {
        const row: Record<string, string> = { sira: String(idx + 1), ogrenci: stu.ogrenci_adi, masa: stu.masa_no || '' };
        sheetData.weekDays!.forEach((day) => {
          if (day.columns.length > 0) {
            day.columns.forEach((col: any) => {
              row[`${day.tarih}_${col.id}`] = statusLabel(stu.yoklamalar[col.id]);
            });
          } else {
            row[`${day.tarih}_empty`] = '';
          }
        });
        rows.push(row);
      });
    } else {
      sheetData.columns.forEach((col) => columns.push({ key: col.id, label: col.label }));
      sorted.forEach((stu, idx) => {
        const row: Record<string, string> = { sira: String(idx + 1), ogrenci: stu.ogrenci_adi, masa: stu.masa_no || '' };
        sheetData.columns.forEach((col) => {
          row[col.id] = statusLabel(stu.yoklamalar[col.id]);
        });
        rows.push(row);
      });
    }

    setSheetExportFormat(format);
    try {
      const blob = await downloadAttendanceSheetExport(libraryId, {
        columns,
        rows,
        meta: { tarih: sheetData.tarih || '', mode: isWeekly ? 'weekly' : 'daily' },
        format,
      });
      downloadBlob(blob, `yoklama_${isWeekly ? 'haftalik' : 'gunluk'}_${sheetData.tarih?.replace(/\s/g, '_') || 'liste'}.${format}`);
      showToastMsg('success', `${format === 'xlsx' ? 'Excel' : 'CSV'} dosyası indirildi`);
    } catch (e) {
      showToastMsg('error', e instanceof Error ? e.message : 'Dışa aktarma başarısız');
    } finally {
      setSheetExportFormat(null);
    }
  };

  const loadWeekly = async () => {
    setShowWeekly(true);
    setWeeklyLoading(true);
    try {
      const { monday, sunday } = getWeekRange(selectedDate);
      const res = await fetchWeeklyAttendanceSummary(libraryId, {
        baslangic: toISODateLocal(monday),
        bitis: toISODateLocal(sunday),
      });
      if (res.success && res.data) {
        setWeeklyData(res.data as WeeklySummary);
      } else {
        showToastMsg('error', (res as { error?: string }).error || 'Haftalık özet yüklenemedi');
        setWeeklyData(null);
      }
    } catch (e) {
      showToastMsg('error', e instanceof Error ? e.message : 'Haftalık özet yüklenemedi');
      setWeeklyData(null);
    } finally {
      setWeeklyLoading(false);
    }
  };

  return (
    <div className={styles.stack}>
      {toast && (
        <div className={styles.libToast} data-tone={toast.type} role="status">{toast.msg}</div>
      )}

      <div className={styles.libBar}>
        <div className={styles.libMeta}>
          {!controlledDate && (
            <input
              className="sd-input"
              style={{ width: 'auto' }}
              type="date"
              value={selectedDate}
              aria-label="Yoklama tarihi"
              onChange={(e) => { if (e.target.value) setSelectedDate(e.target.value); }}
            />
          )}
          <span><strong>{sessions.length}</strong> oturum</span>
        </div>
        <div className={styles.libActions}>
          <button type="button" className={styles.btn} onClick={() => void loadWeekly()}>
            <CalendarRange size={15} aria-hidden /> Haftalık özet
          </button>
          <button type="button" className={styles.btn} onClick={() => { setSheetOrientation('portrait'); void loadSheet('daily'); }}>
            <ClipboardList size={15} aria-hidden /> Günlük çizelge
          </button>
          <button type="button" className={styles.btn} onClick={() => { setSheetOrientation('landscape'); void loadSheet('weekly'); }}>
            <LayoutGrid size={15} aria-hidden /> Haftalık çizelge
          </button>
          <button type="button" className={styles.btnPrimary} onClick={openYoklamaModal}>
            <Plus size={15} aria-hidden /> Yoklama aç
          </button>
        </div>
      </div>

      {listError ? (
        <div role="alert" className={styles.alert}>
          <span>{listError}</span>
          <button type="button" className={styles.btn} onClick={() => void loadSessions()}>Tekrar dene</button>
        </div>
      ) : loading ? (
        <PageLoadingCard variant="inline" label="Yoklamalar yükleniyor…" />
      ) : sessions.length === 0 ? (
        <div className={styles.state}>
          <h3>Bu tarihte yoklama oturumu yok</h3>
          <p>Yeni yoklama açmak için &ldquo;Yoklama aç&rdquo; butonunu kullanın.</p>
        </div>
      ) : (
        <div className={styles.libList}>
          {sessions.map((s) => {
            const titleText = s.oturum_adi || PERIOD_LABELS[s.periyot_kodu || ''] || 'Yoklama';
            const hasRecords = (s.toplam_kayit ?? 0) > 0;
            return (
              <div key={s.id} className={styles.libRow}>
                <div className={styles.libRowMain}>
                  <div className={styles.libRowHead}>
                    <strong className={styles.libRowTitle}>
                      {titleText}
                      {s.ders_no ? ` · ${s.ders_no}. ders` : ''}
                    </strong>
                    <span className={styles.libStateBadge} data-state={hasRecords ? 'open' : 'closed'}>
                      {hasRecords ? 'Alındı' : 'Bekliyor'}
                    </span>
                  </div>
                  <span className={styles.libRowSub}>
                    {s.yoklama_tipi === 'LESSON' ? 'Ders bazlı' : 'Periyot bazlı'}
                    {s.toplam_kayit != null && ` · ${s.toplam_kayit} kayıt`}
                    {s.katilim_orani != null && ` · %${s.katilim_orani} katılım`}
                  </span>
                  {s.toplam_kayit ? (
                    <>
                      <div className={styles.libStats}>
                        {(s.var_sayisi ?? 0) > 0 && <span className={styles.libStatPill} data-tone="PRESENT">{s.var_sayisi} Var</span>}
                        {(s.gec_sayisi ?? 0) > 0 && <span className={styles.libStatPill} data-tone="LATE">{s.gec_sayisi} Geç</span>}
                        {(s.yok_sayisi ?? 0) > 0 && <span className={styles.libStatPill} data-tone="ABSENT">{s.yok_sayisi} Yok</span>}
                        {(s.izinli_sayisi ?? 0) > 0 && <span className={styles.libStatPill} data-tone="EXCUSED">{s.izinli_sayisi} İzinli</span>}
                        {(s.masada_degil_sayisi ?? 0) > 0 && <span className={styles.libStatPill} data-tone="NOT_AT_DESK">{s.masada_degil_sayisi} Masada Değil</span>}
                      </div>
                      {((s.bildirim_bekleyen ?? 0) > 0 || (s.bildirim_gonderilen ?? 0) > 0) && (
                        <div className={styles.libNotifyRow}>
                          {(s.bildirim_bekleyen ?? 0) > 0 ? (
                            <span className={styles.libNotifyPill}>
                              <Bell size={12} aria-hidden />{' '}
                              {(s.bildirim_gonderilen ?? 0) > 0
                                ? `${s.bildirim_gonderilen} gönderildi · ${s.bildirim_bekleyen} bekliyor`
                                : `${s.bildirim_bekleyen} bildirim bekliyor`}
                            </span>
                          ) : (
                            <span className={styles.libNotifyPill} data-tone="sent">
                              <Check size={12} aria-hidden /> {s.bildirim_gonderilen} bildirim gönderildi
                            </span>
                          )}
                        </div>
                      )}
                    </>
                  ) : null}
                </div>
                <div className={styles.libRowActions}>
                  <button type="button" className={styles.btnPrimary} onClick={() => void loadDetail(s)}>
                    <ClipboardList size={15} aria-hidden />
                    {hasRecords ? 'Yoklamayı aç' : 'Yoklama al'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <OpenSessionModal
        open={showOpenModal}
        libraryName={libraryName}
        librarySubeAdi={librarySubeAdi}
        openType={openType}
        onOpenTypeChange={setOpenType}
        selectedPeriyot={selectedPeriyot}
        onPeriyotChange={setSelectedPeriyot}
        periodOptions={periodOptions}
        subeler={subeler}
        selectedSube={selectedSube}
        onSubeChange={setSelectedSube}
        selectedDate={selectedDate}
        onDateChange={setSelectedDate}
        busy={openingSession}
        onClose={() => setShowOpenModal(false)}
        onOpenAllPeriods={() => void handleOpenAllPeriods()}
        onSubmit={() => void handleOpenSession()}
      />

      {detailSession && (
        <YoklamaModalPortal>
          <YoklamaSessionDrawer
            session={detailSession}
            sessions={sessions}
            onSelectSession={(target) => void loadDetail(target)}
            libraryName={libraryName}
            records={detailRecords}
            loading={detailLoading}
            saving={savingRecords}
            dirty={detailDirty}
            onClose={() => { setDetailSession(null); setDetailDirty(false); }}
            onSave={() => void handleSaveRecords()}
            onUpdateRecord={updateRecord}
            onSetAllStatus={setAllStatus}
            notifyStatus={notifyStatus}
            notifyOpen={notifySheetOpen}
            onOpenNotify={() => openNotifyPreview()}
            pendingBanner={pendingBanner}
            onDismissPending={() => setPendingBanner(null)}
            onPreviewPending={() => {
              if (pendingBanner) openNotifyPreview(pendingBanner.event_type, pendingBanner.ogrenci_ids);
            }}
            attendanceStatusLabels={ATTENDANCE_STATUS_LABELS}
          />
        </YoklamaModalPortal>
      )}

      {notifySheetOpen && detailSession && (
        <YoklamaModalPortal>
          <LibraryAttendanceNotifySheet
            key={`${detailSession.id}-${notifyInitialEvent || 'auto'}`}
            libraryId={libraryId}
            sessionId={detailSession.id}
            title={`${detailSession.oturum_adi || 'Yoklama'} bildirimi`}
            initialEvent={notifyInitialEvent}
            initialOgrenciIds={previewOgrenciIds}
            notifyStatus={notifyStatus}
            onClose={() => { setNotifySheetOpen(false); setNotifyInitialEvent(undefined); setPreviewOgrenciIds(undefined); }}
            onSent={handleNotifySent}
          />
        </YoklamaModalPortal>
      )}

      <AttendanceSheetModal
        open={showSheet}
        loading={sheetLoading}
        mode={sheetMode}
        data={sheetData}
        libraryName={libraryName}
        librarySubeAdi={librarySubeAdi}
        sortBy={sheetSortBy}
        onSortByChange={setSheetSortBy}
        orientation={sheetOrientation}
        onOrientationChange={setSheetOrientation}
        exportFormat={sheetExportFormat}
        onExport={(format) => void handleDownloadAttendanceExport(format)}
        onPrint={handlePrintSheet}
        onClose={() => { setShowSheet(false); setSheetData(null); }}
        sortStudents={sortStudents}
      />

      <WeeklySummaryModal
        open={showWeekly}
        loading={weeklyLoading}
        data={weeklyData}
        onJumpToDate={(iso) => setSelectedDate(iso)}
        onOpenWeeklySheet={() => { setShowWeekly(false); setSheetOrientation('landscape'); void loadSheet('weekly'); }}
        onClose={() => { setShowWeekly(false); setWeeklyData(null); }}
      />
    </div>
  );
}
