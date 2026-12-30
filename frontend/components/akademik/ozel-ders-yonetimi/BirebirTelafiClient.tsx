'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import {
  CalendarPlus,
  Check,
  ChevronDown,
  Repeat2,
  Undo2,
  X,
} from 'lucide-react';
import {
  createTelafi,
  fetchOturum,
  fetchOturumlar,
  geriAlTelafiVazgec,
  resolveDersLabel,
  setOturumDurum,
  updateOturum,
  vazgecTelafi,
  vazgecTelafiToplu,
  withWarningText,
  type BirebirOturum,
  type UpdateOturumPayload,
} from '@/lib/ozel-ders-api';
import { trIncludes } from '@/lib/text-format';
import { akademikTabHref } from '@/lib/akademik-routes';
import { exportOzelDersTelafiPdf } from '@/lib/ozel-ders-telafi-pdf';
import { useKurum } from '@/lib/contexts/KurumContext';
import { brandingFromContext, getPdfHeaderLogo } from '@/lib/kurum-branding';
import { useOzelDersMeta } from './useOzelDersMeta';
import { useDersDisplayPref } from './useDersDisplayPref';
import { useAkademikWrite } from '../AkademikAccessContext';
import { Drawer } from './ozelDersUi';
import OturumWaIcon from './OturumWaIcon';
import TelafiToolbar from './TelafiToolbar';
import TelafiInspector from './TelafiInspector';
import {
  AGE_BUCKET_META,
  computeTelafiDistribution,
  daysSinceSession,
  getAgeBucket,
  isInstitutionDebt,
  matchesTelafiRail,
  readTelafiGroup,
  saveTelafiGroup,
  telafiSourceLabel,
  type TelafiGroupBy,
  type TelafiRailFilter,
  type TelafiTab,
} from './telafiUtils';
import './ozel-ders.css';
import './oturum-workbench.css';
import './telafi.css';

dayjs.locale('tr');

type ToastState = {
  id: number;
  message: string;
  tone: 'info' | 'error';
  undo?: () => void;
  durationMs: number;
};

type SectionGroup = {
  key: string;
  title: string;
  tone: 'overdue' | 'today' | 'normal';
  rows: BirebirOturum[];
};

const SECTION_STEP = 25;

export default function BirebirTelafiClient() {
  const pathname = usePathname() || '/akademik-planlama/ozel-ders-yonetimi/birebir-telafi-dersleri';
  const basePath = pathname.startsWith('/muhasebe') ? '/muhasebe/akademik-planlama' : '/akademik-planlama';
  const oturumHrefBase = akademikTabHref('ozel-ders-yonetimi', 'birebir-ders-oturumlari', basePath);

  const canWrite = useAkademikWrite();
  const { meta, ready, error: metaError } = useOzelDersMeta();
  const { activeKurum, activeSube } = useKurum();
  const { useKisaAd, setUseKisaAd } = useDersDisplayPref();

  const [tab, setTab] = useState<TelafiTab>('kuyruk');
  const [groupBy, setGroupBy] = useState<TelafiGroupBy>('yas');
  const [railFilter, setRailFilter] = useState<TelafiRailFilter>('');
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [teacherFilter, setTeacherFilter] = useState('');
  const [dersFilter, setDersFilter] = useState('');
  const [ageFilter, setAgeFilter] = useState('');

  const [queueRows, setQueueRows] = useState<BirebirOturum[]>([]);
  const [telafiSessions, setTelafiSessions] = useState<BirebirOturum[]>([]);
  const [waivedRows, setWaivedRows] = useState<BirebirOturum[]>([]);
  const [loading, setLoading] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [limits, setLimits] = useState<Record<string, number>>({});

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<BirebirOturum | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [focusedId, setFocusedId] = useState<number | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());
  const [initialWaiveOpen, setInitialWaiveOpen] = useState(false);

  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [toast, setToast] = useState<ToastState | null>(null);
  const [toastMounted, setToastMounted] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const inspectorColRef = useRef<HTMLDivElement>(null);
  const detailFetchRef = useRef<number | null>(null);
  const loadSeq = useRef(0);
  const toastSeq = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setGroupBy(readTelafiGroup());
    setToastMounted(true);
    const mq = window.matchMedia('(max-width: 1119px)');
    const sync = () => {
      const containerW = rootRef.current?.getBoundingClientRect().width ?? window.innerWidth;
      const colHidden = inspectorColRef.current
        ? getComputedStyle(inspectorColRef.current).display === 'none'
        : false;
      setIsNarrow(mq.matches || containerW <= 960 || colHidden);
    };
    sync();
    mq.addEventListener('change', sync);
    const ro =
      typeof ResizeObserver !== 'undefined' && rootRef.current
        ? new ResizeObserver(sync)
        : null;
    if (ro && rootRef.current) ro.observe(rootRef.current);
    return () => {
      mq.removeEventListener('change', sync);
      ro?.disconnect();
    };
  }, []);

  const showToast = useCallback(
    (message: string, opts?: { tone?: 'info' | 'error'; undo?: () => void; durationMs?: number }) => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      const id = ++toastSeq.current;
      const durationMs = opts?.durationMs ?? (opts?.tone === 'error' ? 5600 : opts?.undo ? 5600 : 3400);
      setToast({ id, message, tone: opts?.tone || 'info', undo: opts?.undo, durationMs });
      toastTimer.current = window.setTimeout(() => {
        setToast((cur) => (cur?.id === id ? null : cur));
      }, durationMs);
    },
    [],
  );

  const load = useCallback(async () => {
    if (!ready) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      // Tarih kısıtlaması olmadan tüm kuyruğu, telafi oturumlarını ve vazgeçilenleri yükle
      const [bek, tel, vaz] = await Promise.all([
        fetchOturumlar({ telafi_durumu: 'BEKLENIYOR', skip_materialize: 1 }),
        fetchOturumlar({ oturum_turu: 'TELAFI', skip_materialize: 1 }),
        fetchOturumlar({ telafi_durumu: 'VAZGECILDI', skip_materialize: 1 }),
      ]);
      if (seq !== loadSeq.current) return;
      setQueueRows(bek);
      setTelafiSessions(
        tel.sort((a, b) => b.session_date.localeCompare(a.session_date) || b.start_time.localeCompare(a.start_time)),
      );
      setWaivedRows(
        vaz.sort((a, b) => b.session_date.localeCompare(a.session_date) || b.start_time.localeCompare(a.start_time)),
      );
    } catch (e) {
      if (seq === loadSeq.current) {
        showToast(e instanceof Error ? e.message : 'Telafiler yüklenemedi', { tone: 'error' });
      }
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [ready, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const plannedRows = useMemo(
    () => telafiSessions.filter((r) => r.durum === 'PLANLANDI'),
    [telafiSessions],
  );
  const completedRows = useMemo(
    () => telafiSessions.filter((r) => r.durum !== 'PLANLANDI'),
    [telafiSessions],
  );

  const tabPool = useMemo(() => {
    if (tab === 'kuyruk') return queueRows;
    if (tab === 'planlanan') return plannedRows;
    if (tab === 'tamamlanan') return completedRows;
    return waivedRows;
  }, [tab, queueRows, plannedRows, completedRows, waivedRows]);

  const availableTeachers = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of tabPool) {
      if (r.ogretmen && r.ogretmen_ad) map.set(r.ogretmen, r.ogretmen_ad);
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [tabPool]);

  const availableDersler = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of tabPool) {
      if (r.ders) map.set(r.ders, resolveDersLabel(r, useKisaAd) || r.ders_ad);
    }
    return [...map.entries()]
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'tr'));
  }, [tabPool, useKisaAd]);

  const baseFiltered = useMemo(() => {
    const q = search.trim();
    return tabPool.filter((r) => {
      if (teacherFilter && String(r.ogretmen) !== teacherFilter) return false;
      if (dersFilter && String(r.ders) !== dersFilter) return false;
      if (tab === 'kuyruk') {
        if (sourceFilter && r.durum !== sourceFilter) return false;
        if (ageFilter && getAgeBucket(daysSinceSession(r.session_date)) !== ageFilter) return false;
      }
      if (q) {
        const hit = [r.ogrenci_ad, r.ders_ad, r.ders_kisa_ad, r.ogretmen_ad, r.sebep_display]
          .filter(Boolean)
          .some((v) => trIncludes(v, q));
        if (!hit) return false;
      }
      return true;
    });
  }, [tabPool, teacherFilter, dersFilter, sourceFilter, ageFilter, search, tab]);

  const distribution = useMemo(
    () => computeTelafiDistribution(tab === 'kuyruk' ? baseFiltered : queueRows),
    [tab, baseFiltered, queueRows],
  );

  const visibleRows = useMemo(
    () => (tab === 'kuyruk' ? baseFiltered.filter((r) => matchesTelafiRail(r, railFilter)) : baseFiltered),
    [tab, baseFiltered, railFilter],
  );

  const sections = useMemo<SectionGroup[]>(() => {
    if (groupBy === 'ogrenci') {
      const map = new Map<string, BirebirOturum[]>();
      for (const r of visibleRows) {
        const k = r.ogrenci_ad || 'Öğrenci';
        const list = map.get(k);
        if (list) list.push(r);
        else map.set(k, [r]);
      }
      return [...map.entries()]
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'tr'))
        .map(([k, list]) => ({ key: `s-${k}`, title: k, tone: 'normal', rows: list }));
    }
    if (groupBy === 'ogretmen') {
      const map = new Map<string, BirebirOturum[]>();
      for (const r of visibleRows) {
        const k = r.ogretmen_ad || 'Öğretmen';
        const list = map.get(k);
        if (list) list.push(r);
        else map.set(k, [r]);
      }
      return [...map.entries()]
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'tr'))
        .map(([k, list]) => ({ key: `t-${k}`, title: k, tone: 'normal', rows: list }));
    }
    if (groupBy === 'ders') {
      const map = new Map<string, BirebirOturum[]>();
      for (const r of visibleRows) {
        const k = resolveDersLabel(r, useKisaAd) || r.ders_ad;
        const list = map.get(k);
        if (list) list.push(r);
        else map.set(k, [r]);
      }
      return [...map.entries()]
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'tr'))
        .map(([k, list]) => ({ key: `d-${k}`, title: k, tone: 'normal', rows: list }));
    }

    // Default: yaşlandırmaya göre grupla (60+g yüksek öncelik üstte!)
    if (tab !== 'kuyruk') {
      return [
        {
          key: `all-${tab}`,
          title:
            tab === 'planlanan'
              ? 'Planlanan Telafi Dersleri'
              : tab === 'tamamlanan'
                ? 'Tamamlanan & Geçmiş Telafiler'
                : 'Vazgeçilen Telafi Borçları',
          tone: tab === 'planlanan' ? 'today' : 'normal',
          rows: visibleRows,
        },
      ];
    }

    const buckets = new Map<string, BirebirOturum[]>();
    for (const r of visibleRows) {
      const b = getAgeBucket(daysSinceSession(r.session_date));
      const list = buckets.get(b);
      if (list) list.push(r);
      else buckets.set(b, [r]);
    }
    return [...buckets.entries()]
      .sort(
        (a, b) =>
          AGE_BUCKET_META[a[0] as keyof typeof AGE_BUCKET_META].order -
          AGE_BUCKET_META[b[0] as keyof typeof AGE_BUCKET_META].order,
      )
      .map(([k, list]) => {
        const m = AGE_BUCKET_META[k as keyof typeof AGE_BUCKET_META];
        return {
          key: `age-${k}`,
          title: m.label,
          tone: k === '61_plus' || k === '22_60' ? 'overdue' : k === '8_21' ? 'today' : 'normal',
          rows: list.sort((a, b) => a.session_date.localeCompare(b.session_date)),
        };
      });
  }, [visibleRows, groupBy, useKisaAd, tab]);

  const openSession = useCallback(
    async (id: number, opts?: { openWaive?: boolean }) => {
      setSelectedId(id);
      setFocusedId(id);
      setInitialWaiveOpen(Boolean(opts?.openWaive));
      const colHidden =
        !inspectorColRef.current || getComputedStyle(inspectorColRef.current).display === 'none';
      if (colHidden) {
        setIsNarrow(true);
        setDrawerOpen(true);
      }

      const local = tabPool.find((r) => r.id === id) || null;
      if (local) setSelectedDetail(local);

      if (detailFetchRef.current === id) return;
      detailFetchRef.current = id;
      setDetailLoading(true);
      try {
        const fresh = await fetchOturum(id);
        setSelectedDetail(fresh);
      } catch {
        /* keep local snapshot */
      } finally {
        if (detailFetchRef.current === id) detailFetchRef.current = null;
        setDetailLoading(false);
      }
    },
    [tabPool],
  );

  const handleTabChange = (next: TelafiTab) => {
    setTab(next);
    setRailFilter('');
    setSourceFilter('');
    setAgeFilter('');
    setCheckedIds(new Set());
    setSelectedId(null);
    setSelectedDetail(null);
    setDrawerOpen(false);
  };

  const handleCreateTelafi = useCallback(
    async (
      sourceId: number,
      payload: {
        session_date: string;
        start_time: string;
        end_time: string;
        ogretmen_id: number;
        oda_id: number | null;
        send_whatsapp: boolean;
        veli_notu: string;
      },
    ) => {
      setBusy(true);
      try {
        const created = await createTelafi(sourceId, payload);
        showToast(withWarningText('Telafi dersi planlandı.', created));
        setSelectedId(null);
        setSelectedDetail(null);
        setDrawerOpen(false);
        await load();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Telafi planlanamadı', { tone: 'error' });
      } finally {
        setBusy(false);
      }
    },
    [load, showToast],
  );

  const handleWaiveOne = useCallback(
    async (oturum: BirebirOturum, gerekce: string) => {
      setBusy(true);
      try {
        await vazgecTelafi(oturum.id, gerekce);
        setSelectedId(null);
        setSelectedDetail(null);
        setDrawerOpen(false);
        await load();
        showToast(`${oturum.ogrenci_ad} telafi borcu kapatıldı.`, {
          undo: async () => {
            try {
              await geriAlTelafiVazgec(oturum.id);
              await load();
              showToast(`${oturum.ogrenci_ad} yeniden kuyruğa alındı.`);
            } catch (e) {
              showToast(e instanceof Error ? e.message : 'Geri alınamadı', { tone: 'error' });
            }
          },
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Vazgeçilemedi', { tone: 'error' });
      } finally {
        setBusy(false);
      }
    },
    [load, showToast],
  );

  const handleWaiveBulk = useCallback(
    async (sessions: BirebirOturum[], gerekce: string) => {
      setBusy(true);
      try {
        const res = await vazgecTelafiToplu(
          sessions.map((s) => s.id),
          gerekce,
        );
        setCheckedIds(new Set());
        setDrawerOpen(false);
        await load();
        showToast(`${res.count} telafi borcu kapatıldı. Gerekirse Vazgeçilen sekmesinden geri alabilirsiniz.`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Toplu vazgeçme başarısız', { tone: 'error' });
      } finally {
        setBusy(false);
      }
    },
    [load, showToast],
  );

  const handleRestoreWaived = useCallback(
    async (oturum: BirebirOturum) => {
      setBusy(true);
      try {
        await geriAlTelafiVazgec(oturum.id);
        setSelectedId(null);
        setSelectedDetail(null);
        setDrawerOpen(false);
        await load();
        showToast(`${oturum.ogrenci_ad} yeniden telafi kuyruğuna eklendi.`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Geri alınamadı', { tone: 'error' });
      } finally {
        setBusy(false);
      }
    },
    [load, showToast],
  );

  const handleUpdatePlanned = useCallback(
    async (id: number, payload: UpdateOturumPayload) => {
      setBusy(true);
      try {
        const updated = await updateOturum(id, payload);
        showToast(withWarningText('Telafi dersi güncellendi.', updated));
        setSelectedDetail(updated);
        await load();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Güncellenemedi', { tone: 'error' });
      } finally {
        setBusy(false);
      }
    },
    [load, showToast],
  );

  const handleMarkPlannedStatus = useCallback(
    async (id: number, durum: 'ISLENDI' | 'IPTAL') => {
      setBusy(true);
      try {
        await setOturumDurum(id, {
          durum,
          ...(durum === 'IPTAL' ? { sebep_kodu: 'DIGER', sebep_aciklama: 'Telafi iptal edildi (kuyruğa döndü)' } : {}),
          send_whatsapp: false,
        });
        setSelectedId(null);
        setSelectedDetail(null);
        setDrawerOpen(false);
        await load();
        showToast(
          durum === 'ISLENDI'
            ? 'Telafi dersi İşlendi olarak kaydedildi.'
            : 'Telafi iptal edildi; ders yeniden bekleyen kuyruğuna döndü.',
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'İşlem başarısız', { tone: 'error' });
      } finally {
        setBusy(false);
      }
    },
    [load, showToast],
  );

  const handleExportPdf = useCallback(
    async (targets: BirebirOturum[]) => {
      if (pdfBusy || !targets.length) return;
      setPdfBusy(true);
      try {
        const branding = brandingFromContext(activeKurum, activeSube);
        await exportOzelDersTelafiPdf({
          rows: targets,
          useKisaAd,
          title:
            tab === 'kuyruk'
              ? 'Bekleyen Telafi Takip Listesi'
              : tab === 'planlanan'
                ? 'Planlanan Telafi Dersleri'
                : tab === 'tamamlanan'
                  ? 'Tamamlanan Telafi Dersleri'
                  : 'Vazgeçilen Telafi Kayıtları',
          branding: {
            kurumAd: branding.gorunen_ad || activeKurum?.ad || 'Kurum',
            subeAd: activeSube?.ad,
            logoUrl: getPdfHeaderLogo(branding),
            temaRengi: branding.tema_rengi,
          },
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'PDF hazırlanamadı', { tone: 'error' });
      } finally {
        setPdfBusy(false);
      }
    },
    [pdfBusy, activeKurum, activeSube, useKisaAd, tab, showToast],
  );

  const handleCopyPhone = useCallback(
    (phone: string) => {
      if (navigator.clipboard) {
        void navigator.clipboard.writeText(phone).then(
          () => showToast(`Telefon kopyalandı: ${phone}`),
          () => showToast(`Telefon: ${phone}`),
        );
      } else {
        showToast(`Telefon: ${phone}`);
      }
    },
    [showToast],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === '/' && !inEditable) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (inEditable) return;

      if (e.key === 'Escape') {
        if (drawerOpen) setDrawerOpen(false);
        else if (checkedIds.size > 0) setCheckedIds(new Set());
        else if (selectedId != null) {
          setSelectedId(null);
          setSelectedDetail(null);
        }
        return;
      }
      if (visibleRows.length === 0) return;
      if (e.key === 'j' || e.key === 'k') {
        e.preventDefault();
        const dir = e.key === 'j' ? 1 : -1;
        const idx = visibleRows.findIndex((r) => r.id === (focusedId ?? selectedId));
        const nextIdx =
          idx === -1
            ? dir === 1
              ? 0
              : visibleRows.length - 1
            : Math.max(0, Math.min(visibleRows.length - 1, idx + dir));
        const row = visibleRows[nextIdx];
        if (row) {
          setFocusedId(row.id);
          document.querySelector(`[data-tfw-row-id="${row.id}"]`)?.scrollIntoView({ block: 'nearest' });
        }
      } else if ((e.key === 'p' || e.key === 'P') && tab === 'kuyruk' && canWrite) {
        const hit = visibleRows.find((r) => r.id === (focusedId ?? selectedId));
        if (hit) {
          e.preventDefault();
          void openSession(hit.id);
        }
      } else if ((e.key === 'v' || e.key === 'V') && tab === 'kuyruk' && canWrite) {
        const hit = visibleRows.find((r) => r.id === (focusedId ?? selectedId));
        if (hit) {
          e.preventDefault();
          void openSession(hit.id, { openWaive: true });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, checkedIds.size, selectedId, focusedId, visibleRows, tab, canWrite, openSession]);

  const checkedSessions = useMemo(
    () => queueRows.filter((r) => checkedIds.has(r.id)),
    [queueRows, checkedIds],
  );
  const hasActiveFilters = Boolean(search || sourceFilter || teacherFilter || dersFilter || ageFilter || railFilter);

  const clearFilters = () => {
    setSearch('');
    setSourceFilter('');
    setTeacherFilter('');
    setDersFilter('');
    setAgeFilter('');
    setRailFilter('');
  };

  const inspectorNode = (
    <TelafiInspector
      tab={tab}
      inDrawer={isNarrow && drawerOpen}
      detail={selectedDetail}
      detailLoading={detailLoading}
      checkedSessions={checkedSessions}
      onUncheckOne={(id) =>
        setCheckedIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        })
      }
      onClearChecked={() => setCheckedIds(new Set())}
      queueRows={queueRows}
      meta={meta}
      useKisaAd={useKisaAd}
      canWrite={canWrite}
      busy={busy}
      pdfBusy={pdfBusy}
      oturumHrefBase={oturumHrefBase}
      initialWaiveOpen={initialWaiveOpen}
      onClearInitialWaive={() => setInitialWaiveOpen(false)}
      onCloseFocus={() => {
        setSelectedId(null);
        setSelectedDetail(null);
        setDrawerOpen(false);
      }}
      onCopyPhone={handleCopyPhone}
      onPickStudentFilter={(name) => {
        setTab('kuyruk');
        setSearch(name);
        setDrawerOpen(false);
      }}
      onPickTeacherFilter={(tid) => {
        setTab('kuyruk');
        setTeacherFilter(String(tid));
        setDrawerOpen(false);
      }}
      onCreateTelafi={handleCreateTelafi}
      onWaiveOne={handleWaiveOne}
      onWaiveBulk={handleWaiveBulk}
      onRestoreWaived={handleRestoreWaived}
      onUpdatePlanned={handleUpdatePlanned}
      onMarkPlannedStatus={handleMarkPlannedStatus}
      onExportSelectedPdf={(list) => void handleExportPdf(list)}
    />
  );

  return (
    <div ref={rootRef} className="od-scope owb-root">
      {metaError && <div className="od-banner-error">{metaError}</div>}

      <div className="owb-shell">
        <TelafiToolbar
          tab={tab}
          onTabChange={handleTabChange}
          tabCounts={{
            kuyruk: queueRows.length,
            planlanan: plannedRows.length,
            tamamlanan: completedRows.length,
            vazgecilen: waivedRows.length,
          }}
          distribution={distribution}
          railFilter={railFilter}
          onRailFilterChange={setRailFilter}
          search={search}
          onSearchChange={setSearch}
          searchInputRef={searchInputRef}
          sourceFilter={sourceFilter}
          onSourceFilterChange={setSourceFilter}
          teacherFilter={teacherFilter}
          onTeacherFilterChange={setTeacherFilter}
          dersFilter={dersFilter}
          onDersFilterChange={setDersFilter}
          ageFilter={ageFilter}
          onAgeFilterChange={setAgeFilter}
          availableTeachers={availableTeachers}
          availableDersler={availableDersler}
          groupBy={groupBy}
          onGroupByChange={(g) => {
            setGroupBy(g);
            saveTelafiGroup(g);
          }}
          useKisaAd={useKisaAd}
          onToggleKisaAd={() => setUseKisaAd(!useKisaAd)}
          loading={loading}
          pdfBusy={pdfBusy}
          hasRows={visibleRows.length > 0}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={clearFilters}
          onExportPdf={() => void handleExportPdf(checkedSessions.length > 0 ? checkedSessions : visibleRows)}
          onRefresh={() => void load()}
          onOpenMobileSummary={() => {
            setSelectedId(null);
            setSelectedDetail(null);
            setDrawerOpen(true);
          }}
        />

        <div className="owb-workspace">
          <section id="tfw-workspace-panel" role="tabpanel" className="owb-main" aria-label="Telafi listesi">
            {isNarrow && tab === 'kuyruk' && checkedIds.size > 0 && (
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
                <span>{checkedIds.size} telafi seçili</span>
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={() => setCheckedIds(new Set())}>
                    Temizle
                  </button>
                  <button type="button" className="owb-btn owb-btn-sm owb-btn-primary" onClick={() => setDrawerOpen(true)}>
                    Toplu İşlem
                  </button>
                </div>
              </div>
            )}

            {loading ? (
              <div>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="owb-skel-row">
                    <div className="owb-skel" style={{ width: 52 }} />
                    <div className="owb-skel" style={{ width: `${55 + (i % 3) * 12}%` }} />
                    <div className="owb-skel" />
                  </div>
                ))}
              </div>
            ) : visibleRows.length === 0 ? (
              <div className="owb-empty">
                <Repeat2 size={24} strokeWidth={1.7} />
                <h2>
                  {hasActiveFilters
                    ? 'Filtreye uygun telafi kaydı yok'
                    : tab === 'kuyruk'
                      ? 'Bekleyen telafi borcu yok'
                      : tab === 'planlanan'
                        ? 'Planlanmış aktif telafi dersi yok'
                        : tab === 'tamamlanan'
                          ? 'Tamamlanan telafi kaydı yok'
                          : 'Vazgeçilen telafi kaydı yok'}
                </h2>
                <p>
                  {hasActiveFilters
                    ? 'Filtreleri temizleyerek tüm kayıtları görebilirsiniz.'
                    : tab === 'kuyruk'
                      ? 'Tüm telafi gerektiren oturumlar planlandı veya kapatıldı.'
                      : 'Kuyruk sekmesinden yeni bir telafi dersi planlayabilirsiniz.'}
                </p>
                {hasActiveFilters && (
                  <button type="button" className="owb-btn owb-btn-sm" onClick={clearFilters}>
                    Filtreleri temizle
                  </button>
                )}
              </div>
            ) : (
              <div>
                {sections.map((section) => {
                  const ids = section.rows.map((r) => r.id);
                  const allChecked = tab === 'kuyruk' && ids.length > 0 && ids.every((id) => checkedIds.has(id));
                  const isCollapsed = collapsed.has(section.key);
                  const limit = limits[section.key] ?? (section.rows.length > 35 ? SECTION_STEP : section.rows.length);
                  const visibleSectionRows = isCollapsed ? [] : section.rows.slice(0, limit);
                  const remaining = section.rows.length - visibleSectionRows.length;

                  return (
                    <section className="owb-group" key={section.key}>
                      <div
                        className={`owb-group-head${section.tone === 'overdue' ? ' is-overdue' : section.tone === 'today' ? ' is-today' : ''}`}
                      >
                        <div className="owb-group-title-wrap">
                          {tab === 'kuyruk' && (
                            <input
                              type="checkbox"
                              className="owb-check"
                              checked={allChecked}
                              aria-label={`${section.title} grubundaki tüm telafileri seç`}
                              onChange={(e) =>
                                setCheckedIds((prev) => {
                                  const next = new Set(prev);
                                  ids.forEach((id) => (e.target.checked ? next.add(id) : next.delete(id)));
                                  return next;
                                })
                              }
                            />
                          )}
                          <button
                            type="button"
                            className="owb-link-btn"
                            style={{ padding: '2px 4px', gap: 5 }}
                            aria-expanded={!isCollapsed}
                            onClick={() =>
                              setCollapsed((prev) => {
                                const next = new Set(prev);
                                if (next.has(section.key)) next.delete(section.key);
                                else next.add(section.key);
                                return next;
                              })
                            }
                          >
                            <span className={`owb-chevron${isCollapsed ? ' is-collapsed' : ''}`}>
                              <ChevronDown size={14} strokeWidth={2.2} />
                            </span>
                            <h2 className="owb-group-title">{section.title}</h2>
                          </button>
                          <span className="owb-group-count">{section.rows.length} kayıt</span>
                        </div>
                      </div>

                      {visibleSectionRows.map((r) => {
                        const isSelected = selectedId === r.id;
                        const isFocused = focusedId === r.id;
                        const isChecked = checkedIds.has(r.id);
                        const age = daysSinceSession(r.session_date);
                        const ageMeta = AGE_BUCKET_META[getAgeBucket(age)];
                        const debt = isInstitutionDebt(r);

                        return (
                          <div
                            key={r.id}
                            data-tfw-row-id={r.id}
                            tabIndex={0}
                            className={`owb-row${isSelected ? ' is-selected' : ''}${isFocused ? ' is-focused' : ''}`}
                            onClick={() => void openSession(r.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && e.target === e.currentTarget) {
                                e.preventDefault();
                                void openSession(r.id);
                              }
                            }}
                          >
                            {tab === 'kuyruk' ? (
                              <input
                                type="checkbox"
                                className="owb-check"
                                checked={isChecked}
                                aria-label={`${r.ogrenci_ad} telafisini seç`}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() =>
                                  setCheckedIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(r.id)) next.delete(r.id);
                                    else next.add(r.id);
                                    if (isNarrow && next.size >= 2) setDrawerOpen(true);
                                    return next;
                                  })
                                }
                              />
                            ) : (
                              <span aria-hidden="true" />
                            )}

                            <div className="owb-row-time">
                              <span className="owb-row-date-sub">{dayjs(r.session_date).format('D MMM')}</span>
                              <strong>{(r.start_time || '').slice(0, 5)}</strong>
                              {tab === 'kuyruk' && <span>{age}g</span>}
                            </div>

                            <span
                              className={`owb-dot ${debt ? 'is-miss' : r.oturum_turu === 'TELAFI' ? 'is-makeup' : tab === 'vazgecilen' ? 'is-cancel' : 'is-overdue'}`}
                              aria-hidden="true"
                            />

                            <div className="owb-row-main">
                              <span className="owb-row-student">{r.ogrenci_ad}</span>
                              <span className="owb-row-meta">
                                <span className="owb-row-meta-item">{resolveDersLabel(r, useKisaAd)}</span>
                                {r.ogretmen_ad && (
                                  <span className="owb-row-meta-item">· {r.ogretmen_ad}</span>
                                )}
                                {r.sebep_display && r.sebep_display.trim().replace(/[.\-–—]/g, '') && tab === 'kuyruk' && (
                                  <span
                                    className="owb-row-meta-item tfw-meta-ellipsis"
                                    title={r.sebep_display}
                                  >
                                    · {r.sebep_display}
                                  </span>
                                )}
                                {r.kaynak_oturum && tab !== 'kuyruk' && (
                                  <span className="owb-row-meta-item">
                                    · Kaynak: {dayjs(r.kaynak_oturum.session_date).format('D MMM')}
                                  </span>
                                )}
                              </span>
                            </div>

                            <div className="owb-row-tags">
                              {tab === 'kuyruk' ? (
                                <>
                                  <span className={`owb-tag${debt ? ' is-miss' : ' is-overdue'}`}>
                                    {telafiSourceLabel(r)}
                                  </span>
                                  {age >= 22 && (
                                    <span className={`tfw-age-badge is-${ageMeta.tone}`}>{ageMeta.short}</span>
                                  )}
                                </>
                              ) : (
                                <span
                                  className={`owb-tag${r.durum === 'ISLENDI' || r.durum === 'ONLINE' ? ' is-done' : r.durum === 'IPTAL' || tab === 'vazgecilen' ? ' is-cancel' : ' is-makeup'}`}
                                >
                                  {tab === 'vazgecilen' ? 'Vazgeçildi' : r.durum_display}
                                </span>
                              )}
                            </div>

                            <OturumWaIcon oturum={r} onClick={() => void openSession(r.id)} />

                            <div className="owb-row-actions" onClick={(e) => e.stopPropagation()}>
                              {tab === 'kuyruk' && canWrite && (
                                <>
                                  <button
                                    type="button"
                                    className="owb-act is-approve"
                                    aria-label={`Planla — ${r.ogrenci_ad}`}
                                    onClick={() => void openSession(r.id)}
                                  >
                                    <CalendarPlus size={13} strokeWidth={2.2} /> Planla
                                  </button>
                                  <button
                                    type="button"
                                    className="owb-act owb-act-icon is-absent"
                                    aria-label={`Vazgeç — ${r.ogrenci_ad}`}
                                    title="Telafiden vazgeç"
                                    onClick={() => void openSession(r.id, { openWaive: true })}
                                  >
                                    <X size={13} strokeWidth={2.2} />
                                  </button>
                                </>
                              )}
                              {tab === 'planlanan' && canWrite && (
                                <button
                                  type="button"
                                  className="owb-act is-approve"
                                  disabled={busy}
                                  aria-label={`İşlendi — ${r.ogrenci_ad}`}
                                  onClick={() => void handleMarkPlannedStatus(r.id, 'ISLENDI')}
                                >
                                  <Check size={13} strokeWidth={2.3} /> İşlendi
                                </button>
                              )}
                              {tab === 'vazgecilen' && canWrite && (
                                <button
                                  type="button"
                                  className="owb-act"
                                  disabled={busy}
                                  aria-label={`Geri al — ${r.ogrenci_ad}`}
                                  onClick={() => void handleRestoreWaived(r)}
                                >
                                  <Undo2 size={13} strokeWidth={2.1} /> Geri Al
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {!isCollapsed && section.rows.length > SECTION_STEP && (
                        <div className="owb-more-bar">
                          <span className="owb-tnum">
                            {visibleSectionRows.length} / {section.rows.length} kayıt gösteriliyor
                          </span>
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            {remaining > 0 && (
                              <button
                                type="button"
                                className="owb-btn owb-btn-sm"
                                onClick={() =>
                                  setLimits((prev) => ({
                                    ...prev,
                                    [section.key]: section.rows.length,
                                  }))
                                }
                              >
                                Tümünü aç ({section.rows.length})
                              </button>
                            )}
                            {visibleSectionRows.length > SECTION_STEP && (
                              <button
                                type="button"
                                className="owb-btn owb-btn-sm owb-btn-ghost"
                                onClick={() =>
                                  setLimits((prev) => ({ ...prev, [section.key]: SECTION_STEP }))
                                }
                              >
                                Daralt
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </section>

          <div ref={inspectorColRef} className="owb-inspector-col">
            <div className="owb-inspector-sticky">{inspectorNode}</div>
          </div>
        </div>

        <footer className="owb-shortcut-strip" aria-label="Klavye kısayolları">
          <span className="owb-shortcut-item"><kbd className="owb-kbd">J</kbd><kbd className="owb-kbd">K</kbd> Gez</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">P</kbd> Planla</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">V</kbd> Vazgeç</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">/</kbd> Ara</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">Esc</kbd> Kapat</span>
        </footer>
      </div>

      {/* Narrow / Mobile / iPad Landscape slide-over Drawer */}
      <Drawer
        open={isNarrow && drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={
          tab === 'kuyruk' && checkedIds.size >= 2
            ? `${checkedIds.size} telafi seçili`
            : selectedDetail
              ? selectedDetail.ogrenci_ad
              : 'Telafi Özeti'
        }
      >
        <div className="owb-root is-in-drawer">{inspectorNode}</div>
      </Drawer>

      {/* Undo Toast */}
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
