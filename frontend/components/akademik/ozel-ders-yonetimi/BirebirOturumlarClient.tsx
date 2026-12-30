'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'next/navigation';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import { AlertTriangle, Calendar, Undo2, X } from 'lucide-react';
import {
  createTelafi,
  ensureOturumlar,
  fetchOturum,
  fetchOturumlar,
  fetchOturumOzet,
  fetchTatiller,
  resolveDersLabel,
  setOturumDurum,
  topluChangeOturumOgretmen,
  topluSetOturumDurum,
  updateOturum,
  withWarningText,
  type BirebirOturum,
  type OturumOzetSayac,
  type OzelDersTatil,
  type SetOturumDurumPayload,
  type UpdateOturumPayload,
} from '@/lib/ozel-ders-api';
import { trIncludes } from '@/lib/text-format';
import { exportOzelDersYoklamaPdf, type YoklamaPdfGroupBy, type YoklamaPdfOrientation } from '@/lib/ozel-ders-yoklama-pdf';
import { useKurum } from '@/lib/contexts/KurumContext';
import { brandingFromContext, getPdfHeaderLogo } from '@/lib/kurum-branding';
import { fetchEtkilenenDersler } from '@/lib/takvim-api';
import { useOzelDersMeta } from './useOzelDersMeta';
import { useDersDisplayPref } from './useDersDisplayPref';
import { useAkademikWrite } from '../AkademikAccessContext';
import { OTURUM_DURUM_LABELS } from './oturumDurum';
import { Drawer } from './ozelDersUi';
import OturumToolbar from './OturumToolbar';
import OturumAgendaView from './OturumAgendaView';
import OturumTimelineView from './OturumTimelineView';
import OturumTeacherMatrixView from './OturumTeacherMatrixView';
import OturumInspector from './OturumInspector';
import OturumQuickCloseView, { type QuickCloseDecision } from './OturumQuickCloseView';
import OturumCreateDrawer, { type CreatePrefill } from './OturumCreateDrawer';
import OturumPdfModal from './OturumPdfModal';
import {
  computeDistribution,
  getSessionPhase,
  isAttendanceAllowedNow,
  matchesRailFilter,
  readWaOnIslendi,
  readWorkbenchGroup,
  readWorkbenchView,
  saveWaOnIslendi,
  saveWorkbenchGroup,
  saveWorkbenchView,
  stepDateRange,
  type DatePreset,
  type GroupByMode,
  type RailFilter,
  type WorkbenchView,
} from './oturumUtils';
import './ozel-ders.css';
import './oturum-workbench.css';

dayjs.locale('tr');

type ToastState = {
  id: number;
  message: string;
  tone: 'info' | 'error';
  undo?: () => void;
  durationMs: number;
};

export default function BirebirOturumlarClient() {
  const searchParams = useSearchParams();
  const canWrite = useAkademikWrite();
  const { meta, ready, egitimYiliId, error: metaError } = useOzelDersMeta();
  const { activeKurum, activeSube } = useKurum();
  const { useKisaAd, setUseKisaAd } = useDersDisplayPref();

  const urlDate = searchParams.get('date') || '';
  const urlOturumId = Number(searchParams.get('oturum_id') || 0) || null;
  const urlProgramId = Number(searchParams.get('program_id') || 0) || null;
  const urlOgrenciId = Number(searchParams.get('ogrenci_id') || 0) || null;

  // Date & view state
  const [start, setStart] = useState(() =>
    urlDate || dayjs().startOf('week').format('YYYY-MM-DD'),
  );
  const [end, setEnd] = useState(() =>
    urlDate || dayjs().endOf('week').format('YYYY-MM-DD'),
  );
  const [preset, setPreset] = useState<DatePreset>(urlDate ? 'custom' : 'week');
  const [activeDay, setActiveDay] = useState(() => urlDate || dayjs().format('YYYY-MM-DD'));
  const [view, setView] = useState<WorkbenchView>('akis');
  const [groupBy, setGroupBy] = useState<GroupByMode>('gun');
  const [waOnIslendi, setWaOnIslendi] = useState(false);

  // Filter state
  const [railFilter, setRailFilter] = useState<RailFilter>('');
  const [search, setSearch] = useState('');
  const [teacherFilter, setTeacherFilter] = useState('');
  const [dersFilter, setDersFilter] = useState('');
  const [turFilter, setTurFilter] = useState('');

  // Data state
  const [rows, setRows] = useState<BirebirOturum[]>([]);
  const [holidays, setHolidays] = useState<OzelDersTatil[]>([]);
  const [holidayCounts, setHolidayCounts] = useState<Record<string, number>>({});
  const [ozet, setOzet] = useState<OturumOzetSayac | null>(null);
  const [loading, setLoading] = useState(false);
  const [listLoaded, setListLoaded] = useState(false);

  // Selection & inspector state
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<BirebirOturum | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [pendingDurumHint, setPendingDurumHint] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<number | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());
  const [holidayFocus, setHolidayFocus] = useState<OzelDersTatil | null>(null);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);

  // Quick Close Mode
  const [quickCloseOpen, setQuickCloseOpen] = useState(false);
  const [quickCloseSessions, setQuickCloseSessions] = useState<BirebirOturum[]>([]);
  const [quickCloseLoading, setQuickCloseLoading] = useState(false);

  // Action busy & create drawer
  const [busyId, setBusyId] = useState<number | null>(null);
  const [panelBusy, setPanelBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createPrefill, setCreatePrefill] = useState<CreatePrefill | null>(null);

  // Responsive check: hem 1119px medya kuralını hem @container (max-width: 960px) kuralını izler
  // (örn. iPad Air 4 yatay 1180×820 açıkken yan menü yüzünden owbW ≈ 850px olur ve sağ sütun gizlenir).
  const [isNarrow, setIsNarrow] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [toastMounted, setToastMounted] = useState(false);
  const [deeplinkApplied, setDeeplinkApplied] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const inspectorColRef = useRef<HTMLDivElement>(null);
  const detailFetchRef = useRef<number | null>(null);
  const loadSeq = useRef(0);
  const toastSeq = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setView(readWorkbenchView());
    setGroupBy(readWorkbenchGroup());
    setWaOnIslendi(readWaOnIslendi());
    setToastMounted(true);
    const mq = window.matchMedia('(max-width: 1119px)');
    const sync = () => {
      const containerW = rootRef.current?.getBoundingClientRect().width ?? window.innerWidth;
      setIsNarrow(mq.matches || containerW <= 960);
    };
    sync();
    mq.addEventListener('change', sync);
    const ro = typeof ResizeObserver !== 'undefined' && rootRef.current
      ? new ResizeObserver(sync)
      : null;
    if (ro && rootRef.current) ro.observe(rootRef.current);
    return () => {
      mq.removeEventListener('change', sync);
      ro?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!urlDate) return;
    setStart(urlDate);
    setEnd(urlDate);
    setActiveDay(urlDate);
    setPreset('custom');
  }, [urlDate]);

  // Keep activeDay inside [start, end]
  useEffect(() => {
    if (activeDay < start || activeDay > end) {
      const today = dayjs().format('YYYY-MM-DD');
      setActiveDay(today >= start && today <= end ? today : start);
    }
  }, [start, end, activeDay]);

  const showToast = useCallback(
    (message: string, opts?: { tone?: 'info' | 'error'; undo?: () => void; durationMs?: number }) => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      const id = ++toastSeq.current;
      const durationMs = opts?.durationMs ?? (opts?.tone === 'error' ? 5600 : opts?.undo ? 5200 : 3200);
      setToast({ id, message, tone: opts?.tone || 'info', undo: opts?.undo, durationMs });
      toastTimer.current = window.setTimeout(() => {
        setToast((cur) => (cur?.id === id ? null : cur));
      }, durationMs);
    },
    [],
  );

  const refreshOzet = useCallback(() => {
    if (!ready) return;
    fetchOturumOzet(egitimYiliId)
      .then((d) => setOzet(d))
      .catch(() => {
        /* opsiyonel özet */
      });
  }, [ready, egitimYiliId]);

  const load = useCallback(async () => {
    if (!ready) return;
    const seq = ++loadSeq.current;
    const listParams = {
      start_date: start,
      end_date: end,
      program_id: urlProgramId || undefined,
      ogrenci_id: urlOgrenciId || undefined,
      skip_materialize: 1,
    };
    setLoading(true);
    try {
      const [oturumlar, tatiller] = await Promise.all([
        fetchOturumlar(listParams),
        fetchTatiller(start, end).catch(() => [] as OzelDersTatil[]),
      ]);
      if (seq !== loadSeq.current) return;
      setRows(oturumlar);
      setHolidays(tatiller);
      setLoading(false);
      setListLoaded(true);
      refreshOzet();

      if (tatiller.length) {
        Promise.all(
          tatiller.map(async (h) => {
            try {
              const res = await fetchEtkilenenDersler(h.date);
              return [h.date, res.success && res.data ? res.data.count : 0] as const;
            } catch {
              return [h.date, 0] as const;
            }
          }),
        ).then((entries) => {
          if (seq === loadSeq.current) setHolidayCounts(Object.fromEntries(entries));
        });
      } else {
        setHolidayCounts({});
      }

      if (canWrite) {
        try {
          const ensured = await ensureOturumlar(start, end, urlOgrenciId || undefined);
          if (seq !== loadSeq.current) return;
          if ((ensured.created || 0) + (ensured.updated || 0) > 0) {
            const fresh = await fetchOturumlar(listParams);
            if (seq === loadSeq.current) {
              setRows(fresh);
              refreshOzet();
            }
          }
        } catch {
          /* opsiyonel */
        }
      }
    } catch (e) {
      if (seq === loadSeq.current) {
        showToast(e instanceof Error ? e.message : 'Oturumlar yüklenemedi', { tone: 'error' });
      }
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [ready, canWrite, start, end, urlProgramId, urlOgrenciId, showToast, refreshOzet]);

  useEffect(() => {
    void load();
  }, [load]);

  // Derive teacher & subject dropdown options strictly from sessions in the loaded range
  const availableTeachers = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of rows) {
      if (r.ogretmen && r.ogretmen_ad && !map.has(r.ogretmen)) {
        map.set(r.ogretmen, r.ogretmen_ad);
      }
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [rows]);

  const availableDersler = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of rows) {
      if (r.ders && !map.has(r.ders)) {
        map.set(r.ders, resolveDersLabel(r, useKisaAd) || r.ders_ad);
      }
    }
    return [...map.entries()]
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'tr'));
  }, [rows, useKisaAd]);

  // Clear stale teacher / ders selection when switching to a date range where they don't exist
  useEffect(() => {
    if (!listLoaded || loading) return;
    if (teacherFilter && !rows.some((r) => String(r.ogretmen) === teacherFilter)) {
      setTeacherFilter('');
    }
    if (dersFilter && !rows.some((r) => String(r.ders) === dersFilter)) {
      setDersFilter('');
    }
  }, [listLoaded, loading, rows, teacherFilter, dersFilter]);

  // Client-side filters (öğretmen, ders, tür, search, rail)
  const baseFilteredRows = useMemo(() => {
    const q = search.trim();
    return rows.filter((r) => {
      if (teacherFilter && String(r.ogretmen) !== teacherFilter) return false;
      if (turFilter && r.oturum_turu !== turFilter) return false;
      if (dersFilter && String(r.ders) !== dersFilter) return false;
      if (q) {
        const hit = [r.ogrenci_ad, resolveDersLabel(r, useKisaAd), r.ders_ad, r.ogretmen_ad, r.oda_ad]
          .filter(Boolean)
          .some((v) => trIncludes(v, q));
        if (!hit) return false;
      }
      return true;
    });
  }, [rows, teacherFilter, turFilter, dersFilter, search, useKisaAd]);

  const distribution = useMemo(() => computeDistribution(baseFilteredRows), [baseFilteredRows]);

  const visibleRows = useMemo(
    () => baseFilteredRows.filter((r) => matchesRailFilter(r, railFilter)),
    [baseFilteredRows, railFilter],
  );

  // Sync full detail from backend when selecting a session
  const openSession = useCallback(
    async (id: number, opts?: { initialDurum?: string }) => {
      setHolidayFocus(null);
      setSelectedId(id);
      setFocusedId(id);
      setPendingDurumHint(opts?.initialDurum || null);
      const colHidden =
        !inspectorColRef.current || getComputedStyle(inspectorColRef.current).display === 'none';
      if (isNarrow || colHidden) {
        setIsNarrow(true);
        setMobileInspectorOpen(true);
      }

      const local = rows.find((r) => r.id === id) || null;
      if (local) setSelectedDetail(local);

      if (detailFetchRef.current === id) return;
      detailFetchRef.current = id;
      setDetailLoading(true);
      try {
        const fresh = await fetchOturum(id);
        setSelectedDetail(fresh);
        setRows((prev) => prev.map((r) => (r.id === fresh.id ? { ...r, ...fresh } : r)));
      } catch {
        /* keep local snapshot */
      } finally {
        if (detailFetchRef.current === id) detailFetchRef.current = null;
        setDetailLoading(false);
      }
    },
    [rows, isNarrow],
  );

  // Deep link support (?oturum_id=...)
  useEffect(() => {
    if (!ready || deeplinkApplied || !urlOturumId || loading || !listLoaded) return;
    setDeeplinkApplied(true);
    void openSession(urlOturumId);
  }, [ready, deeplinkApplied, urlOturumId, loading, listLoaded, openSession]);

  const applyRowUpdate = useCallback((updated: BirebirOturum) => {
    setRows((prev) => {
      const exists = prev.some((r) => r.id === updated.id);
      if (!exists) return prev;
      return prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r));
    });
    setSelectedDetail((cur) => (cur?.id === updated.id ? { ...cur, ...updated } : cur));
  }, []);

  // True 1-click approve with 5s Undo! Respects waOnIslendi toggle.
  const handleQuickApprove = useCallback(
    async (r: BirebirOturum) => {
      if (!canWrite || busyId === r.id) return;
      setBusyId(r.id);
      try {
        const updated = await setOturumDurum(r.id, { durum: 'ISLENDI', send_whatsapp: waOnIslendi });
        applyRowUpdate(updated);
        refreshOzet();
        if (waOnIslendi) {
          window.setTimeout(() => {
            void fetchOturum(r.id)
              .then((fresh) => applyRowUpdate(fresh))
              .catch(() => {});
          }, 450);
        }
        showToast(
          waOnIslendi
            ? `${r.ogrenci_ad} — İşlendi onaylandı ve WhatsApp kuyruğa alındı`
            : `${r.ogrenci_ad} — İşlendi olarak onaylandı`,
          {
            undo: waOnIslendi
              ? undefined
              : async () => {
                  try {
                    const reverted = await setOturumDurum(r.id, { durum: 'PLANLANDI' });
                    applyRowUpdate(reverted);
                    refreshOzet();
                    showToast(`${r.ogrenci_ad} — Planlandı durumuna geri alındı`);
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Geri alınamadı', { tone: 'error' });
                  }
                },
          },
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Onaylanamadı', { tone: 'error' });
      } finally {
        setBusyId(null);
      }
    },
    [canWrite, busyId, waOnIslendi, applyRowUpdate, refreshOzet, showToast],
  );

  const handleSendWhatsappNow = useCallback(
    async (oturum: BirebirOturum, veliNotu?: string) => {
      setPanelBusy(true);
      try {
        const prevCount = oturum.bildirimler?.length || 0;
        const updated = await setOturumDurum(oturum.id, {
          durum: oturum.durum,
          send_whatsapp: true,
          ...(veliNotu ? { veli_notu: veliNotu } : {}),
        });
        applyRowUpdate(updated);
        // on_commit sonrası oluşan BirebirOturumBildirimLog kaydını yakalamak için kısa yenileme
        let fresh = updated;
        if ((fresh.bildirimler?.length || 0) <= prevCount) {
          await new Promise((res) => window.setTimeout(res, 450));
          try {
            fresh = await fetchOturum(oturum.id);
            applyRowUpdate(fresh);
          } catch {
            /* ignore */
          }
        }
        const nextCount = fresh.bildirimler?.length || 0;
        if (nextCount > prevCount) {
          showToast('WhatsApp mesajı veliye gönderilmek üzere kuyruğa alındı.');
        } else {
          showToast(
            'Mesaj oluşturulamadı: öğrencinin veli telefonu eksik veya WhatsApp izni kapalı olabilir.',
            { tone: 'error' },
          );
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'WhatsApp mesajı gönderilemedi', {
          tone: 'error',
        });
      } finally {
        setPanelBusy(false);
      }
    },
    [applyRowUpdate, showToast],
  );

  const handleSetDurum = useCallback(
    async (id: number, payload: SetOturumDurumPayload) => {
      setPanelBusy(true);
      try {
      const updated = await setOturumDurum(id, payload);
      applyRowUpdate(updated);
      refreshOzet();
      if (payload.send_whatsapp) {
        window.setTimeout(() => {
          void fetchOturum(id)
            .then((fresh) => applyRowUpdate(fresh))
            .catch(() => {});
        }, 450);
      }
      const isOneClickApprove = payload.durum === 'ISLENDI' && !payload.send_whatsapp;
      showToast(
        payload.send_whatsapp
          ? `Durum: ${OTURUM_DURUM_LABELS[payload.durum] || payload.durum} · WhatsApp kuyruğa alındı`
          : `Durum: ${OTURUM_DURUM_LABELS[payload.durum] || payload.durum}`,
        {
          undo: isOneClickApprove
            ? async () => {
                try {
                  const reverted = await setOturumDurum(id, { durum: 'PLANLANDI' });
                  applyRowUpdate(reverted);
                  refreshOzet();
                  showToast('Planlandı durumuna geri alındı');
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Geri alınamadı', { tone: 'error' });
                }
              }
            : undefined,
        },
      );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Durum güncellenemedi', { tone: 'error' });
      } finally {
        setPanelBusy(false);
      }
    },
    [applyRowUpdate, refreshOzet, showToast],
  );

  const handleUpdateOturum = useCallback(
    async (id: number, payload: UpdateOturumPayload) => {
      setPanelBusy(true);
      try {
        const updated = await updateOturum(id, payload);
        applyRowUpdate(updated);
        refreshOzet();
        showToast(withWarningText('Oturum güncellendi.', updated));
        if (payload.session_date && (payload.session_date < start || payload.session_date > end)) {
          await load();
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Güncellenemedi', { tone: 'error' });
      } finally {
        setPanelBusy(false);
      }
    },
    [applyRowUpdate, refreshOzet, showToast, start, end, load],
  );

  const handleQuickCreateTelafi = useCallback(
    async (
      kaynakId: number,
      slot: { session_date: string; start_time: string; end_time: string; send_whatsapp: boolean },
    ) => {
      setPanelBusy(true);
      try {
        const created = await createTelafi(kaynakId, slot);
        showToast(withWarningText('Telafi dersi planlandı.', created));
        const freshSource = await fetchOturum(kaynakId);
        applyRowUpdate(freshSource);
        refreshOzet();
        await load();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Telafi planlanamadı', { tone: 'error' });
      } finally {
        setPanelBusy(false);
      }
    },
    [applyRowUpdate, refreshOzet, showToast, load],
  );

  const handleBulkApprove = useCallback(
    async (ids: number[], sendWhatsapp: boolean) => {
      setPanelBusy(true);
      try {
        const res = await topluSetOturumDurum(ids, 'ISLENDI', undefined, sendWhatsapp);
        const byId = new Map(res.sessions.map((s) => [s.id, s]));
        setRows((prev) => prev.map((r) => (byId.has(r.id) ? { ...r, ...byId.get(r.id)! } : r)));
        setCheckedIds(new Set());
        refreshOzet();
        showToast(`${res.updated_count} oturum işlendi olarak onaylandı.`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Toplu onay başarısız', { tone: 'error' });
      } finally {
        setPanelBusy(false);
      }
    },
    [refreshOzet, showToast],
  );

  const handleBulkTeacher = useCallback(
    async (ids: number[], teacherId: number) => {
      setPanelBusy(true);
      try {
        const res = await topluChangeOturumOgretmen(ids, teacherId);
        const byId = new Map(res.sessions.map((s) => [s.id, s]));
        setRows((prev) => prev.map((r) => (byId.has(r.id) ? { ...r, ...byId.get(r.id)! } : r)));
        setCheckedIds(new Set());
        showToast(
          res.warnings.length
            ? `${res.updated_count} ders devredildi. Uyarı: ${res.warnings.join(' · ')}`
            : `${res.updated_count} ders yeni öğretmene devredildi.`,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Öğretmen devri başarısız', { tone: 'error' });
      } finally {
        setPanelBusy(false);
      }
    },
    [showToast],
  );

  // Quick Close Mode loader (pulls real past-due sessions even if user is on another date range)
  const openQuickClose = useCallback(async () => {
    if (quickCloseOpen) {
      setQuickCloseOpen(false);
      return;
    }
    setQuickCloseOpen(true);
    setQuickCloseLoading(true);
    try {
      const today = dayjs().format('YYYY-MM-DD');
      const nowHm = dayjs().format('HH:mm');
      const defaultStart = dayjs().subtract(90, 'day').format('YYYY-MM-DD');
      const startFrom =
        ozet?.oldest_overdue_date && ozet.oldest_overdue_date < defaultStart
          ? ozet.oldest_overdue_date
          : defaultStart;
      const past = await fetchOturumlar({
        start_date: startFrom,
        end_date: today,
        durum: 'PLANLANDI',
        ogretmen_id: teacherFilter ? Number(teacherFilter) : undefined,
        skip_materialize: 1,
      });
      const eligible = past.filter(
        (r) =>
          r.session_date.slice(0, 10) < today ||
          (r.session_date.slice(0, 10) === today && (r.end_time || '').slice(0, 5) <= nowHm),
      );
      setQuickCloseSessions(eligible);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gecikmiş oturumlar yüklenemedi', { tone: 'error' });
      setQuickCloseOpen(false);
    } finally {
      setQuickCloseLoading(false);
    }
  }, [quickCloseOpen, teacherFilter, ozet?.oldest_overdue_date, showToast]);

  const commitQuickClose = useCallback(
    async (
      items: { oturum: BirebirOturum; decision: QuickCloseDecision }[],
      sendWhatsappForDone: boolean,
    ) => {
      setPanelBusy(true);
      try {
        const doneIds = items
          .filter((x) => x.decision.action === 'ISLENDI')
          .map((x) => x.oturum.id);
        const exceptions = items.filter((x) => x.decision.action !== 'ISLENDI');

        let doneCount = 0;
        let missCount = 0;
        const failures: string[] = [];
        // Backend toplu-durum uç noktası tek istekte en fazla 200 id kabul eder.
        const CHUNK_SIZE = 150;
        for (let i = 0; i < doneIds.length; i += CHUNK_SIZE) {
          const chunk = doneIds.slice(i, i + CHUNK_SIZE);
          try {
            const res = await topluSetOturumDurum(chunk, 'ISLENDI', undefined, sendWhatsappForDone);
            doneCount += res.updated_count;
          } catch (err) {
            failures.push(
              `Toplu onay (${chunk.length} ders): ${err instanceof Error ? err.message : 'Hata'}`,
            );
          }
        }
        for (const ex of exceptions) {
          try {
            await setOturumDurum(ex.oturum.id, {
              durum: ex.decision.action,
              sebep_kodu: ex.decision.sebep_kodu,
              sebep_aciklama: ex.decision.sebep_aciklama.trim() || undefined,
              telafi_durumu:
                ex.decision.action === 'OGRENCI_GELMEDI' || ex.decision.action === 'IPTAL'
                  ? ex.decision.telafi_durumu
                  : undefined,
              send_whatsapp: ex.decision.send_whatsapp,
            });
            missCount += 1;
          } catch (err) {
            failures.push(`${ex.oturum.ogrenci_ad}: ${err instanceof Error ? err.message : 'Hata'}`);
          }
        }
        setQuickCloseOpen(false);
        await load();
        if (failures.length > 0) {
          showToast(
            `${doneCount} işlendi, ${missCount} istisna kaydedildi. ${failures.length} hata: ${failures[0]}`,
            { tone: 'error' },
          );
        } else {
          showToast(`${doneCount} işlendi, ${missCount} istisna kaydedildi.`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Toplu kapatma başarısız', { tone: 'error' });
      } finally {
        setPanelBusy(false);
      }
    },
    [load, showToast],
  );

  const exportPdf = useCallback(
    async (
      sessions: BirebirOturum[],
      opts?: {
        groupBy?: YoklamaPdfGroupBy;
        orientation?: YoklamaPdfOrientation;
        includeSignature?: boolean;
        includeNotes?: boolean;
      },
    ) => {
      if (pdfBusy) return;
      if (!sessions.length) {
        showToast('Yoklama listesi için oturum yok.', { tone: 'error' });
        return;
      }
      setPdfBusy(true);
      try {
        const branding = brandingFromContext(activeKurum, activeSube);
        await exportOzelDersYoklamaPdf({
          sessions,
          useKisaAd,
          groupBy: opts?.groupBy ?? 'gun',
          orientation: opts?.orientation ?? 'landscape',
          includeSignature: opts?.includeSignature ?? true,
          includeNotes: opts?.includeNotes ?? true,
          branding: {
            kurumAd: branding.gorunen_ad || activeKurum?.ad || 'Kurum',
            subeAd: activeSube?.ad,
            logoUrl: getPdfHeaderLogo(branding),
            temaRengi: branding.tema_rengi,
          },
        });
        setPdfModalOpen(false);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'PDF oluşturulamadı', { tone: 'error' });
      } finally {
        setPdfBusy(false);
      }
    },
    [pdfBusy, activeKurum, activeSube, useKisaAd, showToast],
  );

  // Keyboard shortcuts
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === '/' && !inEditable && !createOpen) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (inEditable || createOpen) return;

      if (e.key === 'Escape') {
        if (quickCloseOpen) setQuickCloseOpen(false);
        else if (holidayFocus) setHolidayFocus(null);
        else if (checkedIds.size > 0) setCheckedIds(new Set());
        else if (selectedId != null) {
          setSelectedId(null);
          setSelectedDetail(null);
          setMobileInspectorOpen(false);
        }
        return;
      }
      if ((e.key === 'n' || e.key === 'N') && canWrite && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setCreatePrefill({ session_date: activeDay });
        setCreateOpen(true);
        return;
      }
      if (quickCloseOpen || visibleRows.length === 0) return;

      if (e.key === 'j' || e.key === 'k') {
        e.preventDefault();
        const dir = e.key === 'j' ? 1 : -1;
        const curIdx = visibleRows.findIndex((r) => r.id === (focusedId ?? selectedId));
        const nextIdx =
          curIdx === -1
            ? dir === 1
              ? 0
              : visibleRows.length - 1
            : Math.max(0, Math.min(visibleRows.length - 1, curIdx + dir));
        const targetRow = visibleRows[nextIdx];
        if (targetRow) {
          setFocusedId(targetRow.id);
          const el = document.querySelector(`[data-owb-row-id="${targetRow.id}"]`);
          el?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      if ((e.key === 'i' || e.key === 'I') && canWrite) {
        const hit = visibleRows.find((r) => r.id === (focusedId ?? selectedId));
        if (hit && isAttendanceAllowedNow(hit)) {
          e.preventDefault();
          void handleQuickApprove(hit);
        }
        return;
      }
      if ((e.key === 'g' || e.key === 'G') && canWrite) {
        const hit = visibleRows.find((r) => r.id === (focusedId ?? selectedId));
        if (hit && isAttendanceAllowedNow(hit)) {
          e.preventDefault();
          void openSession(hit.id, { initialDurum: 'OGRENCI_GELMEDI' });
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    createOpen,
    quickCloseOpen,
    holidayFocus,
    checkedIds.size,
    selectedId,
    focusedId,
    visibleRows,
    canWrite,
    activeDay,
    handleQuickApprove,
    openSession,
  ]);

  // Preset & step handlers
  const applyPreset = (p: Exclude<DatePreset, 'custom'>) => {
    setPreset(p);
    if (p === 'today') {
      const t = dayjs().format('YYYY-MM-DD');
      setStart(t);
      setEnd(t);
      setActiveDay(t);
    } else if (p === 'week') {
      setStart(dayjs().startOf('week').format('YYYY-MM-DD'));
      setEnd(dayjs().endOf('week').format('YYYY-MM-DD'));
    } else {
      setStart(dayjs().startOf('month').format('YYYY-MM-DD'));
      setEnd(dayjs().endOf('month').format('YYYY-MM-DD'));
    }
    setRailFilter('');
  };

  const handleStep = (dir: -1 | 1) => {
    const next = stepDateRange(start, end, preset, dir);
    setStart(next.start);
    setEnd(next.end);
    setActiveDay(next.start);
  };

  const handleJumpOverdue = () => {
    if (ozet?.oldest_overdue_date) {
      setStart(ozet.oldest_overdue_date);
      setEnd(dayjs().format('YYYY-MM-DD'));
      setPreset('custom');
    }
    setRailFilter('overdue');
    setView('akis');
    setGroupBy('gun');
    setMobileInspectorOpen(false);
  };

  const handleJumpToday = () => {
    applyPreset('today');
    setMobileInspectorOpen(false);
  };

  const handleOpenTelafiFilter = () => {
    setStart(dayjs().subtract(90, 'day').format('YYYY-MM-DD'));
    setEnd(dayjs().add(30, 'day').format('YYYY-MM-DD'));
    setPreset('custom');
    setRailFilter('telafi_pending');
    setView('akis');
    setMobileInspectorOpen(false);
  };

  const checkedSessions = useMemo(
    () => rows.filter((r) => checkedIds.has(r.id)),
    [rows, checkedIds],
  );

  const inspectorMode: 'overview' | 'detail' | 'bulk' | 'holiday' = holidayFocus
    ? 'holiday'
    : checkedIds.size >= 2
      ? 'bulk'
      : selectedDetail && selectedId != null
        ? 'detail'
        : 'overview';

  // Öğretmen görünümü tam genişlik ister; sağdaki özet/detay paneli gerektiğinde Drawer olarak açılır.
  const fullWidthMain = view === 'ogretmen' && !quickCloseOpen;
  const useDrawerInspector = isNarrow || fullWidthMain;

  // Sync full detail from backend when selecting a session
  const openSessionForView = useCallback(
    (id: number, opts?: { initialDurum?: string }) => {
      if (fullWidthMain) setMobileInspectorOpen(true);
      void openSession(id, opts);
    },
    [fullWidthMain, openSession],
  );

  const hasActiveFilters = Boolean(search || teacherFilter || dersFilter || turFilter || railFilter);
  const globalOverdue = ozet?.overdue_pending_count ?? 0;
  const overdueOutsideCurrentView = globalOverdue > 0 && distribution.overdue === 0 && !railFilter;

  const inspectorContent = (
    <OturumInspector
      mode={inspectorMode}
      inDrawer={useDrawerInspector && mobileInspectorOpen}
      detail={selectedDetail}
      detailLoading={detailLoading}
      initialPendingDurum={pendingDurumHint}
      onClearPendingDurum={() => setPendingDurumHint(null)}
      checkedSessions={checkedSessions}
      onUncheckOne={(id) =>
        setCheckedIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        })
      }
      onClearChecked={() => setCheckedIds(new Set())}
      holiday={holidayFocus}
      onCloseFocus={() => {
        setHolidayFocus(null);
        setSelectedId(null);
        setSelectedDetail(null);
        setMobileInspectorOpen(false);
      }}
      ozet={ozet}
      rows={rows}
      meta={meta}
      useKisaAd={useKisaAd}
      waOnIslendi={waOnIslendi}
      onToggleWaOnIslendi={() => {
        const next = !waOnIslendi;
        setWaOnIslendi(next);
        saveWaOnIslendi(next);
        showToast(
          next
            ? 'İşlendi onaylarında veliye otomatik WhatsApp gönderilecek.'
            : 'İşlendi onayları sessiz moda alındı.',
        );
      }}
      canWrite={canWrite}
      busy={panelBusy}
      pdfBusy={pdfBusy}
      onSetDurum={handleSetDurum}
      onSendWhatsappNow={handleSendWhatsappNow}
      onUpdateOturum={handleUpdateOturum}
      onQuickCreateTelafi={handleQuickCreateTelafi}
      onBulkApprove={handleBulkApprove}
      onBulkTeacher={handleBulkTeacher}
      onExportSelectedPdf={(list) => void exportPdf(list)}
      onJumpOturum={(id) => void openSession(id)}
      onJumpOverdue={handleJumpOverdue}
      onJumpToday={handleJumpToday}
      onOpenQuickClose={() => {
        setMobileInspectorOpen(false);
        void openQuickClose();
      }}
      onOpenTelafiFilter={handleOpenTelafiFilter}
    />
  );

  return (
    <div ref={rootRef} className="od-scope owb-root">
      {metaError && <div className="od-banner-error">{metaError}</div>}

      <div className="owb-shell">
        <OturumToolbar
          start={start}
          end={end}
          preset={preset}
          onStep={handleStep}
          onPreset={applyPreset}
          onCustomRange={(s, e) => {
            setStart(s);
            setEnd(e);
            setPreset('custom');
          }}
          view={view}
          onViewChange={(v) => {
            setView(v);
            saveWorkbenchView(v);
            setQuickCloseOpen(false);
          }}
          groupBy={groupBy}
          onGroupByChange={(g) => {
            setGroupBy(g);
            saveWorkbenchGroup(g);
          }}
          distribution={distribution}
          railFilter={railFilter}
          onRailFilterChange={setRailFilter}
          holidays={holidays}
          holidayCounts={holidayCounts}
          onOpenHoliday={(h) => {
            setHolidayFocus(h);
            if (useDrawerInspector) setMobileInspectorOpen(true);
          }}
          search={search}
          onSearchChange={setSearch}
          searchInputRef={searchInputRef}
          teacherFilter={teacherFilter}
          onTeacherFilterChange={setTeacherFilter}
          dersFilter={dersFilter}
          onDersFilterChange={setDersFilter}
          turFilter={turFilter}
          onTurFilterChange={setTurFilter}
          availableTeachers={availableTeachers}
          availableDersler={availableDersler}
          useKisaAd={useKisaAd}
          onToggleKisaAd={() => setUseKisaAd(!useKisaAd)}
          waOnIslendi={waOnIslendi}
          onToggleWaOnIslendi={() => {
            const next = !waOnIslendi;
            setWaOnIslendi(next);
            saveWaOnIslendi(next);
            showToast(
              next
                ? 'İşlendi onaylarında veliye otomatik WhatsApp gönderilecek.'
                : 'İşlendi onayları sessiz moda alındı.',
            );
          }}
          canWrite={canWrite}
          loading={loading}
          pdfBusy={pdfBusy}
          hasRows={visibleRows.length > 0}
          overdueCount={Math.max(globalOverdue, distribution.overdue)}
          quickCloseOpen={quickCloseOpen}
          onToggleQuickClose={() => void openQuickClose()}
          onOpenCreate={() => {
            setCreatePrefill({ session_date: activeDay });
            setCreateOpen(true);
          }}
          onExportPdf={() => setPdfModalOpen(true)}
          onRefresh={() => void load()}
          onOpenMobileSummary={() => {
            setHolidayFocus(null);
            setSelectedId(null);
            setSelectedDetail(null);
            setMobileInspectorOpen(true);
          }}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={() => {
            setSearch('');
            setTeacherFilter('');
            setDersFilter('');
            setTurFilter('');
            setRailFilter('');
          }}
        />

        <div className={`owb-workspace${fullWidthMain ? ' is-full' : ''}`}>
          <section id="owb-workspace-panel" role="tabpanel" className="owb-main" aria-label="Oturum listesi">
            {useDrawerInspector && checkedIds.size > 0 && !quickCloseOpen && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '8px 12px',
                  borderBottom: '1px solid var(--owb-line-strong)',
                  background: 'var(--owb-accent-soft)',
                  fontSize: '0.79rem',
                  fontWeight: 620,
                  color: 'var(--owb-accent-ink)',
                }}
              >
                <span>{checkedIds.size} oturum seçili</span>
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  <button
                    type="button"
                    className="owb-btn owb-btn-sm owb-btn-ghost"
                    onClick={() => setCheckedIds(new Set())}
                  >
                    Temizle
                  </button>
                  <button
                    type="button"
                    className="owb-btn owb-btn-sm owb-btn-primary"
                    onClick={() => setMobileInspectorOpen(true)}
                  >
                    Toplu İşlem
                  </button>
                </div>
              </div>
            )}

            {overdueOutsideCurrentView && !quickCloseOpen && (
              <div className="owb-global-nudge">
                <span className="owb-global-nudge-left">
                  <AlertTriangle size={14} strokeWidth={2} />
                  Bu aralık dışında saati geçmiş <strong>{globalOverdue}</strong> bekleyen oturum var.
                </span>
                <button type="button" className="owb-link-btn" onClick={handleJumpOverdue}>
                  Gecikmişleri göster
                </button>
              </div>
            )}

            {quickCloseOpen ? (
              quickCloseLoading ? (
                <div>
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div key={i} className="owb-skel-row">
                      <div className="owb-skel" style={{ width: 48 }} />
                      <div className="owb-skel" style={{ width: '65%' }} />
                      <div className="owb-skel" />
                    </div>
                  ))}
                </div>
              ) : (
                <OturumQuickCloseView
                  sessions={quickCloseSessions}
                  egitimYiliId={egitimYiliId}
                  useKisaAd={useKisaAd}
                  busy={panelBusy}
                  onCancel={() => setQuickCloseOpen(false)}
                  onCommit={commitQuickClose}
                  onError={(msg) => showToast(msg, { tone: 'error' })}
                  onBacklogClosed={async (closedCount, beforeDate) => {
                    setQuickCloseOpen(false);
                    await load();
                    showToast(
                      `${dayjs(beforeDate).format('DD.MM.YYYY')} öncesi ${closedCount} eski oturum sessizce kapatıldı (0 hakediş, 0 WhatsApp).`,
                    );
                  }}
                />
              )
            ) : loading ? (
              <div>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="owb-skel-row">
                    <div className="owb-skel" style={{ width: 48 }} />
                    <div className="owb-skel" style={{ width: `${55 + (i % 3) * 14}%` }} />
                    <div className="owb-skel" />
                  </div>
                ))}
              </div>
            ) : visibleRows.length === 0 ? (
              <div className="owb-empty">
                <Calendar size={24} strokeWidth={1.7} />
                <h4>Bu görünümde oturum yok</h4>
                <p>
                  {hasActiveFilters
                    ? 'Seçili filtrelerle eşleşen ders bulunamadı. Filtreleri temizleyerek tüm oturumları görebilirsiniz.'
                    : 'Haftalık planı olan öğrencilerin oturumları otomatik üretilir. İsterseniz yeni birebir ders ekleyebilirsiniz.'}
                </p>
                <div style={{ display: 'inline-flex', gap: 8, marginTop: 4 }}>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      className="owb-btn owb-btn-sm"
                      onClick={() => {
                        setSearch('');
                        setTeacherFilter('');
                        setDersFilter('');
                        setTurFilter('');
                        setRailFilter('');
                      }}
                    >
                      Filtreleri temizle
                    </button>
                  )}
                  {canWrite && (
                    <button
                      type="button"
                      className="owb-btn owb-btn-sm owb-btn-primary"
                      onClick={() => {
                        setCreatePrefill({ session_date: activeDay });
                        setCreateOpen(true);
                      }}
                    >
                      Ders Ekle
                    </button>
                  )}
                </div>
              </div>
            ) : view === 'akis' ? (
              <OturumAgendaView
                rows={visibleRows}
                groupBy={groupBy}
                useKisaAd={useKisaAd}
                holidays={holidays}
                selectedId={selectedId}
                focusedId={focusedId}
                checkedIds={checkedIds}
                canWrite={canWrite}
                busyId={busyId}
                onSelect={(r) => void openSession(r.id)}
                onToggleCheck={(id) =>
                  setCheckedIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    if (isNarrow && next.size >= 2) setMobileInspectorOpen(true);
                    return next;
                  })
                }
                onCheckMany={(ids, checked) =>
                  setCheckedIds((prev) => {
                    const next = new Set(prev);
                    ids.forEach((id) => (checked ? next.add(id) : next.delete(id)));
                    return next;
                  })
                }
                onQuickApprove={(r) => void handleQuickApprove(r)}
                onQuickAbsent={(r) => void openSession(r.id, { initialDurum: 'OGRENCI_GELMEDI' })}
                onOpenQuickClose={() => void openQuickClose()}
              />
            ) : view === 'saat' ? (
              <OturumTimelineView
                start={start}
                end={end}
                activeDate={activeDay}
                onActiveDateChange={setActiveDay}
                rows={visibleRows}
                holidays={holidays}
                useKisaAd={useKisaAd}
                selectedId={selectedId}
                canWrite={canWrite}
                onSelect={(r) => void openSession(r.id)}
                onCreateAt={(prefill) => {
                  setCreatePrefill(prefill);
                  setCreateOpen(true);
                }}
              />
            ) : (
              <OturumTeacherMatrixView
                start={start}
                end={end}
                activeDate={activeDay}
                onActiveDateChange={setActiveDay}
                rows={visibleRows}
                rangeTeachers={availableTeachers}
                holidays={holidays}
                useKisaAd={useKisaAd}
                selectedId={selectedId}
                canWrite={canWrite}
                onSelect={(r) => openSessionForView(r.id)}
                onSelectMany={(ids) => {
                  setCheckedIds(new Set(ids));
                  if (useDrawerInspector && ids.length >= 1) setMobileInspectorOpen(true);
                }}
                onCreateAt={(prefill) => {
                  setCreatePrefill(prefill);
                  setCreateOpen(true);
                }}
              />
            )}
          </section>

          <div ref={inspectorColRef} className="owb-inspector-col">
            <div className="owb-inspector-sticky">{inspectorContent}</div>
          </div>
        </div>

        <footer className="owb-shortcut-strip" aria-label="Klavye kısayolları">
          <span className="owb-shortcut-item"><kbd className="owb-kbd">J</kbd><kbd className="owb-kbd">K</kbd> Gez</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">I</kbd> İşlendi onayla</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">G</kbd> Gelmedi gir</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">N</kbd> Yeni ders</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">/</kbd> Ara</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">Esc</kbd> Kapat</span>
        </footer>
      </div>

      {/* Narrow / Mobile / Full-width Teacher Matrix slide-over inspector */}
      <Drawer
        open={useDrawerInspector && mobileInspectorOpen}
        onClose={() => setMobileInspectorOpen(false)}
        title={
          inspectorMode === 'bulk'
            ? `${checkedIds.size} oturum seçili`
            : inspectorMode === 'holiday' && holidayFocus
              ? holidayFocus.title
              : inspectorMode === 'detail' && selectedDetail
                ? selectedDetail.ogrenci_ad
                : 'Günlük Özet'
        }
      >
        <div className="owb-root is-in-drawer">{inspectorContent}</div>
      </Drawer>

      {/* Create Drawer */}
      <OturumCreateDrawer
        open={createOpen}
        prefill={createPrefill}
        ready={ready}
        egitimYiliId={egitimYiliId}
        urlOgrenciId={urlOgrenciId}
        meta={meta}
        useKisaAd={useKisaAd}
        onClose={() => setCreateOpen(false)}
        onCreated={(msg) => {
          showToast(msg);
          void load();
        }}
        onError={(msg) => showToast(msg, { tone: 'error' })}
      />

      {/* Modern Yoklama PDF Export Modal */}
      <OturumPdfModal
        open={pdfModalOpen}
        busy={pdfBusy}
        visibleCount={visibleRows.length}
        selectedCount={checkedSessions.length}
        onClose={() => setPdfModalOpen(false)}
        onConfirm={(opts) => {
          const targets = opts.scope === 'selected' && checkedSessions.length > 0 ? checkedSessions : visibleRows;
          void exportPdf(targets, {
            groupBy: opts.groupBy,
            orientation: opts.orientation,
            includeSignature: opts.includeSignature,
            includeNotes: opts.includeNotes,
          });
        }}
      />

      {/* Undo-capable floating toast */}
      {toastMounted &&
        toast &&
        createPortal(
          <div
            key={toast.id}
            role="status"
            aria-live="polite"
            className={`owb-toast${toast.tone === 'error' ? ' is-error' : ''}`}
            style={{ ['--owb-toast-ms' as string]: `${toast.durationMs}ms` }}
          >
            <div className="owb-toast-body">
              <span className="owb-toast-msg">{toast.message}</span>
              {toast.undo && (
                <button
                  type="button"
                  className="owb-toast-undo"
                  onClick={() => {
                    const fn = toast.undo;
                    setToast(null);
                    fn?.();
                  }}
                >
                  <Undo2 size={12} strokeWidth={2.2} /> Geri Al
                </button>
              )}
              <button
                type="button"
                className="owb-toast-close"
                aria-label="Bildirimi kapat"
                onClick={() => setToast(null)}
              >
                <X size={14} />
              </button>
            </div>
            {toast.tone !== 'error' && <div className="owb-toast-bar" />}
          </div>,
          document.body,
        )}
    </div>
  );
}
