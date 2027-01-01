'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import {
  AlertTriangle,
  Ban,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Globe,
  Info,
  RefreshCw,
  RotateCcw,
  Send,
  Undo2,
  Wallet,
  X,
} from 'lucide-react';
import {
  bordroAktar,
  bulkApproveHakedis,
  bulkRecalculateHakedis,
  changeHakedisDecision,
  downloadHakedisReport,
  fetchEffectiveUcretRules,
  fetchHakedisAcikDonemler,
  fetchHakedisAyar,
  fetchHakedisPage,
  previewHakedisTransfer,
  recalculateHakedis,
  resolveDersLabel,
  saveHakedisAyar,
  seedUcretKurallari,
  unapplyBordroHakedis,
  type BirebirHakedis,
  type BulkRecalculateResult,
  type HakedisAcikDonem,
  type HakedisAyar,
  type HakedisTransferPreview,
} from '@/lib/ozel-ders-api';
import { AppDatePicker } from '@/components/ui';
import { trIncludes } from '@/lib/text-format';
import { akademikTabHref } from '@/lib/akademik-routes';
import { useKurum } from '@/lib/contexts/KurumContext';
import { useDersDisplayPref } from './useDersDisplayPref';
import { AppModal, Drawer, avatarGradient, initials } from './ozelDersUi';
import HakedisToolbar from './HakedisToolbar';
import HakedisInspector from './HakedisInspector';
import {
  STATUS_GROUP_META,
  STATUS_ORDER,
  aggregateTeachers,
  computeHakedisDistribution,
  formatHours,
  matchesHakedisTab,
  moneyFmt,
  monthShortLabel,
  partialMesaiLabel,
  readHakedisGroup,
  saveHakedisGroup,
  shortReviewLabel,
  statusDotTone,
  statusTagTone,
  sumHakedisMoney,
  type HakedisGroupBy,
  type HakedisRailFilter,
  type HakedisTab,
} from './hakedisUtils';
import './ozel-ders.css';
import './oturum-workbench.css';
import './hakedis.css';

dayjs.locale('tr');

const SECTION_STEP = 25;

type ToastState = {
  id: number;
  message: string;
  tone: 'info' | 'error';
  durationMs: number;
};

type SectionGroup = {
  key: string;
  title: string;
  tone: 'overdue' | 'today' | 'normal';
  rows: BirebirHakedis[];
};

type Dialog =
  | { type: 'cancel' | 'undo' | 'restore' | 'recalculate'; row: BirebirHakedis }
  | { type: 'rules'; rows: Awaited<ReturnType<typeof fetchEffectiveUcretRules>> }
  | { type: 'seed' }
  | { type: 'approve'; rows: BirebirHakedis[] }
  | { type: 'transfer'; preview: HakedisTransferPreview; teacher?: number }
  | { type: 'unapply'; aylikHakedisId: number }
  | { type: 'multiRecalc'; months: HakedisAcikDonem[] }
  | { type: 'result'; failures: { row: BirebirHakedis; error: string }[] };

export default function HakedisTakibiClient() {
  const pathname = usePathname() || '/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi';
  const isMuhasebe = pathname.startsWith('/muhasebe');
  const basePath = isMuhasebe ? '/muhasebe/akademik-planlama' : '/akademik-planlama';
  const oturumHrefBase = akademikTabHref('ozel-ders-yonetimi', 'birebir-ders-oturumlari', basePath);

  const { activeKurum, activeSube, activeEgitimYili, initialized } = useKurum();
  const ready = Boolean(initialized && activeKurum && activeSube);
  const { useKisaAd, setUseKisaAd } = useDersDisplayPref();
  const uid = useId();
  const reasonId = `${uid}-reason`;

  const [period, setPeriod] = useState(() => dayjs().startOf('month'));
  const yil = period.year();
  const ay = period.month() + 1;
  const scopeKey = `${activeKurum?.id ?? ''}:${activeSube?.id ?? ''}:${activeEgitimYili?.id ?? ''}:${yil}:${ay}`;

  const [tab, setTab] = useState<HakedisTab>('kuyruk');
  const [groupBy, setGroupBy] = useState<HakedisGroupBy>('durum');
  const [railFilter, setRailFilter] = useState<HakedisRailFilter>('');
  const [search, setSearch] = useState('');
  const [teacherFilter, setTeacherFilter] = useState('');
  const [studentFilter, setStudentFilter] = useState('');
  const [dersFilter, setDersFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [multiSelectedKeys, setMultiSelectedKeys] = useState<Set<string>>(() => new Set());
  const urlHydratedRef = useRef(false);

  const [rows, setRows] = useState<BirebirHakedis[]>([]);
  const [caps, setCaps] = useState<{ can_manage: boolean; can_approve: boolean }>({
    can_manage: false,
    can_approve: false,
  });
  const [openPeriods, setOpenPeriods] = useState<HakedisAcikDonem[]>([]);
  const [cutoffDate, setCutoffDate] = useState<string | null>(null);
  const [ayarDraftDate, setAyarDraftDate] = useState<string>('');
  const [ayarDraftScope, setAyarDraftScope] = useState<'sube' | 'kurum'>('kurum');
  const [ayarInfo, setAyarInfo] = useState<HakedisAyar | null>(null);
  const [ayarSaving, setAyarSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [bulkRecalcResult, setBulkRecalcResult] = useState<BulkRecalculateResult | null>(null);

  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedTeacherId, setSelectedTeacherId] = useState<number | null>(null);
  const [focusedId, setFocusedId] = useState<number | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());

  const [busy, setBusy] = useState(false);
  const [bulkRecalcBusy, setBulkRecalcBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dialogError, setDialogError] = useState('');
  const [reason, setReason] = useState('');

  const [isNarrow, setIsNarrow] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [toastMounted, setToastMounted] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const inspectorColRef = useRef<HTMLDivElement>(null);
  const loadSeq = useRef(0);
  const activeMonthRef = useRef(`${yil}-${ay}`);
  activeMonthRef.current = `${yil}-${ay}`;
  const toastSeq = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setGroupBy(readHakedisGroup());
    setToastMounted(true);
    // Read deep-link query params (?yil=&ay=&ogretmen_id=&durum=&tab=) without requiring Suspense
    if (typeof window !== 'undefined' && !urlHydratedRef.current) {
      urlHydratedRef.current = true;
      const sp = new URLSearchParams(window.location.search);
      const qYil = Number(sp.get('yil') || 0);
      const qAy = Number(sp.get('ay') || 0);
      if (qYil >= 2000 && qYil <= 2100 && qAy >= 1 && qAy <= 12) {
        setPeriod(dayjs().year(qYil).month(qAy - 1).startOf('month'));
      }
      const qTeacher = sp.get('ogretmen_id');
      if (qTeacher && /^\d+$/.test(qTeacher)) setTeacherFilter(qTeacher);
      const qDurum = sp.get('durum');
      if (
        qDurum === 'INCELEME' ||
        qDurum === 'TASLAK' ||
        qDurum === 'ONAYLANDI' ||
        qDurum === 'BORDOYA_ISLENDI' ||
        qDurum === 'UCRETSIZ' ||
        qDurum === 'IPTAL'
      ) {
        setRailFilter(qDurum);
      }
      const qTab = sp.get('tab');
      if (qTab === 'kuyruk' || qTab === 'ogretmenler' || qTab === 'bordro' || qTab === 'ucretsiz' || qTab === 'tumu') {
        setTab(qTab);
      }
    }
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
      typeof ResizeObserver !== 'undefined' && rootRef.current ? new ResizeObserver(sync) : null;
    if (ro && rootRef.current) ro.observe(rootRef.current);
    return () => {
      mq.removeEventListener('change', sync);
      ro?.disconnect();
    };
  }, []);

  const showToast = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    const id = ++toastSeq.current;
    const durationMs = tone === 'error' ? 5600 : 3800;
    setToast({ id, message, tone, durationMs });
    toastTimer.current = window.setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, durationMs);
  }, []);

  const load = useCallback(async () => {
    if (!ready) return;
    const reqMonth = `${yil}-${ay}`;
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError('');
    try {
      const [pageRes, openList] = await Promise.all([
        fetchHakedisPage({ yil, ay }),
        fetchHakedisAcikDonemler(yil, ay).catch(() => [] as HakedisAcikDonem[]),
      ]);
      if (seq !== loadSeq.current || activeMonthRef.current !== reqMonth) return;
      setRows(pageRes.rows);
      setCaps(pageRes.capabilities || { can_manage: false, can_approve: false });
      setCutoffDate(pageRes.cutoffDate);
      setOpenPeriods(openList);
    } catch (err) {
      if (seq !== loadSeq.current || activeMonthRef.current !== reqMonth) return;
      setRows([]);
      setLoadError(err instanceof Error ? err.message : 'Hakedişler yüklenemedi.');
    } finally {
      if (seq === loadSeq.current && activeMonthRef.current === reqMonth) setLoading(false);
    }
  }, [ready, yil, ay]);

  useEffect(() => {
    setRows([]);
    setSelectedId(null);
    setSelectedTeacherId(null);
    setCheckedIds(new Set());
    setBulkRecalcResult(null);
    setDrawerOpen(false);
    setDialog(null);
    void load();
  }, [scopeKey, load]);

  useEffect(() => {
    if (!urlHydratedRef.current || typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    sp.set('yil', String(yil));
    sp.set('ay', String(ay));
    if (teacherFilter) sp.set('ogretmen_id', teacherFilter);
    else sp.delete('ogretmen_id');
    if (railFilter) sp.set('durum', railFilter);
    else sp.delete('durum');
    if (tab !== 'kuyruk') sp.set('tab', tab);
    else sp.delete('tab');
    const qs = sp.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [yil, ay, teacherFilter, railFilter, tab]);

  const distribution = useMemo(() => computeHakedisDistribution(rows), [rows]);
  const currentMonthMissingCount = useMemo(
    () => rows.filter((r) => r.id < 0).length,
    [rows],
  );

  const availableTeachers = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of rows) if (r.ogretmen && r.ogretmen_ad) map.set(r.ogretmen, r.ogretmen_ad);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [rows]);

  const availableStudents = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of rows) if (r.ogrenci && r.ogrenci_ad) map.set(r.ogrenci, r.ogrenci_ad);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [rows]);

  const availableDersler = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of rows) if (r.ders) map.set(r.ders, resolveDersLabel(r, useKisaAd) || r.ders_ad);
    return [...map.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, 'tr'));
  }, [rows, useKisaAd]);

  const baseFiltered = useMemo(() => {
    const q = search.trim();
    return rows.filter((r) => {
      if (teacherFilter && String(r.ogretmen) !== teacherFilter) return false;
      if (studentFilter && String(r.ogrenci) !== studentFilter) return false;
      if (dersFilter && String(r.ders) !== dersFilter) return false;
      if (typeFilter && (r.oturum_turu || '') !== typeFilter) return false;
      if (railFilter && r.durum !== railFilter) return false;
      if (q) {
        const hit = [r.ogretmen_ad, r.ogrenci_ad, r.ders_ad, r.ders_kisa_ad, r.aciklama, r.durum_display]
          .filter(Boolean)
          .some((v) => trIncludes(v, q));
        if (!hit) return false;
      }
      return true;
    });
  }, [rows, teacherFilter, studentFilter, dersFilter, typeFilter, railFilter, search]);

  const visibleRows = useMemo(
    () => baseFiltered.filter((r) => (railFilter ? true : matchesHakedisTab(r, tab))),
    [baseFiltered, railFilter, tab],
  );

  const teacherAggregates = useMemo(
    () => aggregateTeachers(tab === 'ogretmenler' ? baseFiltered : rows, (r) => resolveDersLabel(r, useKisaAd)),
    [tab, baseFiltered, rows, useKisaAd],
  );

  const allTeachersFull = useMemo(
    () => aggregateTeachers(rows, (r) => resolveDersLabel(r, useKisaAd)),
    [rows, useKisaAd],
  );

  const tabCounts = useMemo<Record<HakedisTab, number>>(
    () => ({
      kuyruk: distribution.inceleme + distribution.taslak + distribution.onayli,
      ogretmenler: allTeachersFull.length,
      bordro: distribution.bordro,
      ucretsiz: distribution.ucretsiz + distribution.iptal,
      tumu: distribution.total,
    }),
    [distribution, allTeachersFull.length],
  );

  const sections = useMemo<SectionGroup[]>(() => {
    if (groupBy === 'ogretmen') {
      const map = new Map<string, BirebirHakedis[]>();
      for (const r of visibleRows) {
        const k = r.ogretmen_ad || 'Öğretmen';
        const list = map.get(k);
        if (list) list.push(r);
        else map.set(k, [r]);
      }
      return [...map.entries()]
        .sort((a, b) => sumHakedisMoney(b[1]) - sumHakedisMoney(a[1]) || a[0].localeCompare(b[0], 'tr'))
        .map(([k, list]) => ({ key: `t-${k}`, title: k, tone: 'normal', rows: list }));
    }
    if (groupBy === 'tarih') {
      const map = new Map<string, BirebirHakedis[]>();
      for (const r of visibleRows) {
        const k = r.tarih.slice(0, 10);
        const list = map.get(k);
        if (list) list.push(r);
        else map.set(k, [r]);
      }
      return [...map.entries()]
        .sort((a, b) => b[0].localeCompare(a[0]))
        .map(([k, list]) => ({
          key: `d-${k}`,
          title: dayjs(k).format('D MMMM dddd'),
          tone: 'normal',
          rows: list,
        }));
    }
    if (groupBy === 'ders') {
      const map = new Map<string, BirebirHakedis[]>();
      for (const r of visibleRows) {
        const k = resolveDersLabel(r, useKisaAd) || r.ders_ad;
        const list = map.get(k);
        if (list) list.push(r);
        else map.set(k, [r]);
      }
      return [...map.entries()]
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'tr'))
        .map(([k, list]) => ({ key: `l-${k}`, title: k, tone: 'normal', rows: list }));
    }

    // Default: group by status workflow order
    const buckets = new Map<string, BirebirHakedis[]>();
    for (const r of visibleRows) {
      const list = buckets.get(r.durum);
      if (list) list.push(r);
      else buckets.set(r.durum, [r]);
    }
    return [...buckets.entries()]
      .sort((a, b) => (STATUS_ORDER[a[0]] ?? 99) - (STATUS_ORDER[b[0]] ?? 99))
      .map(([durum, list]) => {
        const m = STATUS_GROUP_META[durum] || { title: durum, tone: 'normal' as const };
        return { key: `s-${durum}`, title: m.title, tone: m.tone, rows: list };
      });
  }, [visibleRows, groupBy, useKisaAd]);

  const selectedDetail = useMemo(
    () => (selectedId != null ? rows.find((r) => r.id === selectedId) || null : null),
    [rows, selectedId],
  );
  const selectedTeacher = useMemo(
    () =>
      selectedTeacherId != null
        ? teacherAggregates.find((t) => t.ogretmen === selectedTeacherId) || null
        : null,
    [teacherAggregates, selectedTeacherId],
  );
  const selectedDrafts = useMemo(
    () => rows.filter((r) => r.durum === 'TASLAK' && checkedIds.has(r.id)),
    [rows, checkedIds],
  );

  const openModal = (next: Dialog) => {
    setReason('');
    setDialogError('');
    setDialog(next);
  };

  const openRow = useCallback((id: number) => {
    setSelectedId(id);
    setFocusedId(id);
    setSelectedTeacherId(null);
    const colHidden =
      !inspectorColRef.current || getComputedStyle(inspectorColRef.current).display === 'none';
    if (colHidden) {
      setIsNarrow(true);
      setDrawerOpen(true);
    }
  }, []);

  const openTeacher = useCallback((teacherId: number) => {
    setSelectedTeacherId(teacherId);
    setSelectedId(null);
    const colHidden =
      !inspectorColRef.current || getComputedStyle(inspectorColRef.current).display === 'none';
    if (colHidden) {
      setIsNarrow(true);
      setDrawerOpen(true);
    }
  }, []);

  const changePeriod = (next: dayjs.Dayjs) => {
    if (next.year() < 2000 || next.year() > 2100) return;
    setPeriod(next);
    setTeacherFilter('');
    setStudentFilter('');
    setDersFilter('');
  };

  const handleBulkRecalculate = useCallback(
    async (overrideTeacherId?: number) => {
      if (bulkRecalcBusy || busy) return;
      setBulkRecalcBusy(true);
      try {
        const res = await bulkRecalculateHakedis({
          yil,
          ay,
          ogretmen_id: overrideTeacherId ?? (teacherFilter ? Number(teacherFilter) : undefined),
          include_all_open: Boolean(overrideTeacherId),
        });
        setBulkRecalcResult(res);
        await load();
        if (res.still_review_count > 0) {
          showToast(
            `${res.resolved_count} ücretli, ${res.free_count} ücretsiz; ${res.still_review_count} kayıtta sözleşme veya tarife eksiği sürüyor.`,
          );
        } else if (res.resolved_count > 0 || res.free_count > 0) {
          showToast(`${res.resolved_count} ücretli ve ${res.free_count} ücretsiz kayıt yeniden hesaplandı.`);
        } else {
          showToast('Yeniden hesaplanacak açık kayıt bulunamadı.');
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Toplu hesaplama başarısız.', 'error');
      } finally {
        setBulkRecalcBusy(false);
      }
    },
    [bulkRecalcBusy, busy, yil, ay, teacherFilter, load, showToast],
  );

  const handlePrepareTransfer = useCallback(
    async (teacherId?: number) => {
      setBusy(true);
      try {
        const preview = await previewHakedisTransfer(yil, ay, teacherId);
        openModal({ type: 'transfer', preview, teacher: teacherId });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Aktarım önizlemesi yüklenemedi.', 'error');
      } finally {
        setBusy(false);
      }
    },
    [yil, ay, showToast],
  );

  const handleOpenRules = useCallback(async () => {
    setBusy(true);
    try {
      const [rules, ayar] = await Promise.all([
        fetchEffectiveUcretRules(),
        fetchHakedisAyar().catch(() => null),
      ]);
      setAyarInfo(ayar);
      setAyarDraftDate(ayar?.baslangic_tarihi || '');
      setAyarDraftScope(ayar?.scope === 'sube' ? 'sube' : 'kurum');
      openModal({ type: 'rules', rows: rules });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ücret kuralları yüklenemedi.', 'error');
    } finally {
      setBusy(false);
    }
  }, [showToast]);

  const handleSaveCutoff = useCallback(
    async (nextDate: string | null) => {
      setAyarSaving(true);
      setDialogError('');
      try {
        const saved = await saveHakedisAyar({
          baslangic_tarihi: nextDate,
          scope: ayarDraftScope,
        });
        setAyarInfo(saved);
        setAyarDraftDate(saved.baslangic_tarihi || '');
        setCutoffDate(saved.baslangic_tarihi);
        showToast(
          saved.baslangic_tarihi
            ? `Hakediş başlangıç tarihi ${dayjs(saved.baslangic_tarihi).format('DD.MM.YYYY')} olarak kaydedildi.`
            : 'Hakediş başlangıç tarihi sınırı kaldırıldı.',
        );
        await load();
      } catch (err) {
        setDialogError(err instanceof Error ? err.message : 'Başlangıç tarihi kaydedilemedi.');
      } finally {
        setAyarSaving(false);
      }
    },
    [ayarDraftScope, load, showToast],
  );

  const handleExport = useCallback(
    async (format: 'xlsx' | 'pdf') => {
      setBusy(true);
      try {
        await downloadHakedisReport(
          {
            yil,
            ay,
            durum: railFilter || undefined,
            q: search.trim() || undefined,
            ogretmen_id: teacherFilter || undefined,
            ogrenci_id: studentFilter || undefined,
            ders_id: dersFilter || undefined,
          },
          format,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Rapor indirilemedi.', 'error');
      } finally {
        setBusy(false);
      }
    },
    [yil, ay, railFilter, search, teacherFilter, studentFilter, dersFilter, showToast],
  );

  const executeDialog = async () => {
    if (!dialog || busy) return;
    setBusy(true);
    setDialogError('');
    try {
      switch (dialog.type) {
        case 'approve': {
          const result = await bulkApproveHakedis(dialog.rows.map((r) => r.id));
          const failures = dialog.rows.flatMap((row) => {
            const outcome = result.find((x) => x.id === row.id);
            return outcome?.ok ? [] : [{ row, error: outcome?.error || 'Sonuç alınamadı.' }];
          });
          setCheckedIds(new Set());
          if (failures.length) setDialog({ type: 'result', failures });
          else setDialog(null);
          const okCount = result.filter((x) => x.ok).length;
          if (okCount === 0 && failures.length > 0) showToast('Hiçbir hakediş onaylanamadı.', 'error');
          else if (failures.length > 0) showToast(`${okCount} onaylandı, ${failures.length} hata oluştu.`);
          else showToast(`${okCount} hakediş onaylandı.`);
          break;
        }
        case 'cancel':
        case 'undo':
        case 'restore':
          await changeHakedisDecision(dialog.row.id, reason.trim(), dialog.type);
          showToast(
            {
              cancel: 'Hakediş iptal edildi.',
              undo: 'Onay geri alındı.',
              restore: 'İptal geri alındı.',
            }[dialog.type],
          );
          setDialog(null);
          break;
        case 'recalculate': {
          const row = await recalculateHakedis(dialog.row.oturum);
          showToast(`${row.durum_display} · ${row.aciklama}`);
          setDialog(null);
          break;
        }
        case 'seed': {
          const result = await seedUcretKurallari('kurum');
          showToast(`${result.created} kurum varsayılanı oluşturuldu.`);
          const rules = await fetchEffectiveUcretRules();
          openModal({ type: 'rules', rows: rules });
          break;
        }
        case 'transfer': {
          const result = await bordroAktar(yil, ay, dialog.teacher);
          showToast(`${result.hakedis_linked} hakediş, ${result.bordro_updated} bordroya aktarıldı.`);
          setDialog(null);
          break;
        }
        case 'unapply': {
          const result = await unapplyBordroHakedis(dialog.aylikHakedisId);
          showToast(`${result.geri_alinan} hakediş bordrodan geri alındı (Onaylandı durumuna döndü).`);
          setDialog(null);
          break;
        }
        case 'multiRecalc': {
          const targets = dialog.months.filter((m) => multiSelectedKeys.has(`${m.yil}-${m.ay}`));
          if (!targets.length) return;
          let resolved = 0;
          let review = 0;
          let free = 0;
          for (const m of targets) {
            const res = await bulkRecalculateHakedis({ yil: m.yil, ay: m.ay });
            resolved += res.resolved_count;
            review += res.still_review_count;
            free += res.free_count;
          }
          setDialog(null);
          showToast(
            `${targets.length} ay tarandı: ${resolved} taslağa geçti, ${free} ücretsiz, ${review} inceleme kaldı.`,
          );
          break;
        }
        default:
          return;
      }
      await load();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'İşlem tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  };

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
      if (inEditable || dialog) return;
      if (e.key === 'Escape') {
        if (drawerOpen) setDrawerOpen(false);
        else if (checkedIds.size > 0) setCheckedIds(new Set());
        else {
          setSelectedId(null);
          setSelectedTeacherId(null);
        }
        return;
      }
      if (tab === 'ogretmenler' || visibleRows.length === 0) return;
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
          document.querySelector(`[data-hkw-row-id="${row.id}"]`)?.scrollIntoView({ block: 'nearest' });
        }
      } else if ((e.key === 'o' || e.key === 'O') && caps.can_approve) {
        const hit = visibleRows.find((r) => r.id === (focusedId ?? selectedId));
        if (hit && hit.durum === 'TASLAK') {
          e.preventDefault();
          openModal({ type: 'approve', rows: [hit] });
        }
      } else if ((e.key === 'h' || e.key === 'H') && caps.can_manage) {
        const hit = visibleRows.find((r) => r.id === (focusedId ?? selectedId));
        if (hit && ['INCELEME', 'UCRETSIZ', 'TASLAK'].includes(hit.durum)) {
          e.preventDefault();
          openModal({ type: 'recalculate', row: hit });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dialog, drawerOpen, checkedIds.size, tab, visibleRows, focusedId, selectedId, caps]);

  const hasActiveFilters = Boolean(
    search || teacherFilter || studentFilter || dersFilter || typeFilter || railFilter,
  );
  const clearFilters = () => {
    setSearch('');
    setTeacherFilter('');
    setStudentFilter('');
    setDersFilter('');
    setTypeFilter('');
    setRailFilter('');
  };

  const reasonRequired = dialog?.type === 'cancel' || dialog?.type === 'undo' || dialog?.type === 'restore';
  const viewOnly = dialog?.type === 'result' || dialog?.type === 'rules';
  const dialogTitle =
    dialog &&
    {
      cancel: 'Hakedişi iptal et',
      undo: 'Hakediş onayını geri al',
      recalculate: 'Hakedişi yeniden hesapla',
      approve: 'Hakedişleri onayla',
      transfer: 'Bordro aktarım önizlemesi',
      unapply: 'Bordrodan geri al',
      multiRecalc: 'Açık ayları toplu hesapla',
      result: 'Onaylanamayan hakedişler',
      restore: 'Hakediş iptalini geri al',
      rules: 'Etkin ücret kuralları',
      seed: 'Kurum varsayılanlarını oluştur',
    }[dialog.type];

  const inspectorNode = (
    <HakedisInspector
      tab={tab}
      inDrawer={isNarrow && drawerOpen}
      yil={yil}
      ay={ay}
      isMuhasebe={isMuhasebe}
      oturumHrefBase={oturumHrefBase}
      detail={selectedDetail}
      selectedTeacher={selectedTeacher}
      selectedDrafts={selectedDrafts}
      allRows={rows}
      teacherAggregates={allTeachersFull}
      distribution={distribution}
      useKisaAd={useKisaAd}
      canManage={caps.can_manage}
      canApprove={caps.can_approve}
      busy={busy}
      bulkRecalcBusy={bulkRecalcBusy}
      onCloseFocus={() => {
        setSelectedId(null);
        setSelectedTeacherId(null);
        setDrawerOpen(false);
      }}
      onUncheckOne={(id) =>
        setCheckedIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        })
      }
      onClearChecked={() => setCheckedIds(new Set())}
      onApproveRows={(list) => openModal({ type: 'approve', rows: list })}
      onRecalculateOne={(row) => openModal({ type: 'recalculate', row })}
      onBulkRecalculate={(tid) => void handleBulkRecalculate(tid)}
      onDecision={(action, row) => openModal({ type: action, row })}
      onPrepareTransfer={(tid) => void handlePrepareTransfer(tid)}
      onUnapplyBordro={(bid) => openModal({ type: 'unapply', aylikHakedisId: bid })}
      onPickTeacherFilter={(tid, st) => {
        setTeacherFilter(String(tid));
        if (st) {
          setRailFilter(st as HakedisRailFilter);
          setTab('kuyruk');
        }
        setSelectedId(null);
        setSelectedTeacherId(null);
        setDrawerOpen(false);
      }}
      onOpenTeacherLedger={(tid) => {
        setTeacherFilter(String(tid));
        setTab('tumu');
        setSelectedTeacherId(null);
        setDrawerOpen(false);
      }}
    />
  );

  return (
    <div ref={rootRef} className="od-scope owb-root">
      <div className="owb-shell">
        <HakedisToolbar
          period={period}
          onChangePeriod={changePeriod}
          onJumpToPeriod={(y, m) => changePeriod(dayjs().year(y).month(m - 1).startOf('month'))}
          openPeriods={openPeriods}
          currentMonthMissingCount={currentMonthMissingCount}
          tab={tab}
          onTabChange={(next) => {
            setTab(next);
            setRailFilter('');
            setCheckedIds(new Set());
            setSelectedId(null);
            setSelectedTeacherId(null);
            setDrawerOpen(false);
          }}
          tabCounts={tabCounts}
          distribution={distribution}
          railFilter={railFilter}
          onRailFilterChange={(f) => {
            setRailFilter(f);
            if (f && tab === 'ogretmenler') setTab('tumu');
          }}
          search={search}
          onSearchChange={setSearch}
          searchInputRef={searchInputRef}
          teacherFilter={teacherFilter}
          onTeacherFilterChange={setTeacherFilter}
          studentFilter={studentFilter}
          onStudentFilterChange={setStudentFilter}
          dersFilter={dersFilter}
          onDersFilterChange={setDersFilter}
          typeFilter={typeFilter}
          onTypeFilterChange={setTypeFilter}
          availableTeachers={availableTeachers}
          availableStudents={availableStudents}
          availableDersler={availableDersler}
          groupBy={groupBy}
          onGroupByChange={(g) => {
            setGroupBy(g);
            saveHakedisGroup(g);
          }}
          useKisaAd={useKisaAd}
          onToggleKisaAd={() => setUseKisaAd(!useKisaAd)}
          canManage={caps.can_manage}
          loading={loading}
          busy={busy}
          bulkRecalcBusy={bulkRecalcBusy}
          hasRows={rows.length > 0}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={clearFilters}
          onBulkRecalculate={() => void handleBulkRecalculate()}
          onOpenMultiRecalc={() => {
            const months = openPeriods.filter((p) => p.missing_count > 0 || p.inceleme_count > 0);
            setMultiSelectedKeys(new Set(months.map((m) => `${m.yil}-${m.ay}`)));
            openModal({ type: 'multiRecalc', months });
          }}
          onOpenRules={() => void handleOpenRules()}
          onExport={(fmt) => void handleExport(fmt)}
          onRefresh={() => void load()}
          onOpenMobileSummary={() => {
            setSelectedId(null);
            setSelectedTeacherId(null);
            setDrawerOpen(true);
          }}
        />

        {bulkRecalcResult && bulkRecalcResult.gap_summary.length > 0 && (
          <div className="hkw-gap-box" role="status">
            <div className="hkw-gap-head">
              <strong>
                Sözleşme / tarife eksiği sürüyor ({bulkRecalcResult.still_review_count} inceleme)
              </strong>
              <div style={{ display: 'inline-flex', gap: 6 }}>
                {!isMuhasebe && (
                  <Link href={`/admin/personel/sozlesmeler/puantaj?yil=${yil}&ay=${ay}`} className="owb-btn owb-btn-sm">
                    Sözleşmeler &amp; Puantaj →
                  </Link>
                )}
                <button
                  type="button"
                  className="owb-btn owb-btn-sm owb-btn-ghost"
                  aria-label="Eksik özetini kapat"
                  onClick={() => setBulkRecalcResult(null)}
                >
                  <X size={13} />
                </button>
              </div>
            </div>
            <div className="hkw-open-chips">
              {bulkRecalcResult.gap_summary.map((gap) => (
                <button
                  key={`${gap.ogretmen_id}:${gap.reason}`}
                  type="button"
                  className="hkw-period-chip"
                  onClick={() => {
                    setTeacherFilter(String(gap.ogretmen_id));
                    setRailFilter('INCELEME');
                    setTab('kuyruk');
                  }}
                >
                  <strong>{gap.ogretmen_ad}</strong>
                  <span>{gap.count} ders · {gap.reason}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="owb-workspace">
          <section id="hkw-workspace-panel" role="tabpanel" className="owb-main" aria-label="Hakediş listesi">
            {isNarrow && tab !== 'ogretmenler' && selectedDrafts.length > 0 && (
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
                <span>
                  {selectedDrafts.length} taslak · {moneyFmt.format(sumHakedisMoney(selectedDrafts))}
                </span>
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={() => setCheckedIds(new Set())}>
                    Temizle
                  </button>
                  <button type="button" className="owb-btn owb-btn-sm owb-btn-done" onClick={() => openModal({ type: 'approve', rows: selectedDrafts })}>
                    Onayla
                  </button>
                </div>
              </div>
            )}

            {loadError ? (
              <div className="owb-empty" role="alert">
                <AlertTriangle size={24} strokeWidth={1.8} />
                <h2>Hakedişler yüklenemedi</h2>
                <p>{loadError}</p>
                <button type="button" className="owb-btn owb-btn-sm" onClick={() => void load()}>
                  Tekrar dene
                </button>
              </div>
            ) : loading ? (
              <div>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="owb-skel-row">
                    <div className="owb-skel" style={{ width: 52 }} />
                    <div className="owb-skel" style={{ width: `${55 + (i % 3) * 12}%` }} />
                    <div className="owb-skel" />
                  </div>
                ))}
              </div>
            ) : tab === 'ogretmenler' ? (
              teacherAggregates.length === 0 ? (
                <div className="owb-empty">
                  <Wallet size={24} strokeWidth={1.7} />
                  <h2>Öğretmen kaydı bulunamadı</h2>
                  <p>Seçili dönemde veya filtrede hakedişi bulunan öğretmen yok.</p>
                  {hasActiveFilters && (
                    <button type="button" className="owb-btn owb-btn-sm" onClick={clearFilters}>
                      Filtreleri temizle
                    </button>
                  )}
                </div>
              ) : (
                <div>
                  {teacherAggregates.map((t) => {
                    const totalC = Math.max(t.count, 1);
                    const isSel = selectedTeacherId === t.ogretmen;
                    return (
                      <div
                        key={t.ogretmen}
                        tabIndex={0}
                        className={`hkw-teacher-row${isSel ? ' is-selected' : ''}`}
                        onClick={() => openTeacher(t.ogretmen)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && e.target === e.currentTarget) {
                            e.preventDefault();
                            openTeacher(t.ogretmen);
                          }
                        }}
                      >
                        <span
                          className="hkw-avatar"
                          style={{ background: avatarGradient(t.ogretmen) }}
                          aria-hidden="true"
                        >
                          {initials(t.ogretmen_ad)}
                        </span>
                        <div className="owb-row-main">
                          <span className="owb-row-student">{t.ogretmen_ad}</span>
                          <span className="owb-row-meta">
                            <span className="owb-row-meta-item hkw-meta-ellipsis">
                              {t.count} ders · {formatHours(t.sureDk)} · {t.dersler.slice(0, 3).join(', ')}
                            </span>
                          </span>
                        </div>
                        <div className="hkw-teacher-bar-col" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <div className="hkw-bar" aria-hidden="true">
                            {t.inceleme > 0 && <span className="is-miss" style={{ width: `${(t.inceleme / totalC) * 100}%` }} />}
                            {t.taslak > 0 && <span className="is-overdue" style={{ width: `${(t.taslak / totalC) * 100}%` }} />}
                            {t.onayli > 0 && <span className="is-done" style={{ width: `${(t.onayli / totalC) * 100}%` }} />}
                            {t.bordro > 0 && <span className="is-live" style={{ width: `${(t.bordro / totalC) * 100}%` }} />}
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, fontSize: '0.68rem', color: 'var(--owb-muted)' }}>
                            {t.inceleme > 0 && <span>{t.inceleme} inc</span>}
                            {t.taslak > 0 && <span>{t.taslak} taslak</span>}
                            {t.onayli > 0 && <span>{t.onayli} onaylı</span>}
                            {t.bordro > 0 && <span>{t.bordro} bordro</span>}
                          </div>
                        </div>
                        <div className={`hkw-amount${t.tutar <= 0 ? ' is-zero' : ''}`}>
                          {moneyFmt.format(t.tutar)}
                        </div>
                        <div className="owb-row-actions" onClick={(e) => e.stopPropagation()}>
                          {caps.can_approve && t.draftRows.length > 0 && (
                            <button
                              type="button"
                              className="owb-act is-approve"
                              aria-label={`${t.ogretmen_ad} taslaklarını onayla`}
                              onClick={() => openModal({ type: 'approve', rows: t.draftRows })}
                            >
                              <Check size={13} strokeWidth={2.3} /> Onayla ({t.draftRows.length})
                            </button>
                          )}
                          {caps.can_manage && t.onayli > 0 && (
                            <button
                              type="button"
                              className="owb-act"
                              aria-label={`${t.ogretmen_ad} bordroya aktar`}
                              onClick={() => void handlePrepareTransfer(t.ogretmen)}
                            >
                              <Send size={12} strokeWidth={2} /> Aktar
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : visibleRows.length === 0 ? (
              <div className="owb-empty">
                <Wallet size={24} strokeWidth={1.7} />
                <h2>
                  {hasActiveFilters
                    ? 'Filtreye uygun hakediş kaydı yok'
                    : tab === 'kuyruk'
                      ? 'Bu ayda işlem bekleyen hakediş yok'
                      : tab === 'bordro'
                        ? 'Bordroya işlenmiş kayıt yok'
                        : 'Kayıt bulunamadı'}
                </h2>
                <p>
                  {hasActiveFilters
                    ? 'Filtreleri temizleyerek tüm kayıtları görebilirsiniz.'
                    : cutoffDate && period.endOf('month').format('YYYY-MM-DD') < cutoffDate
                      ? `Hakediş başlangıç tarihi ${dayjs(cutoffDate).format('DD.MM.YYYY')} olarak ayarlı. Bu tarihten önceki ders kayıtları sistemde korunur ancak hakediş ekranında gösterilmez.`
                      : tab === 'kuyruk' && distribution.ucretsiz > 0
                        ? `Bu dönemde ${distribution.ucretsiz} ücretsiz (mesai içi) kayıt Ücretsiz sekmesinde listeleniyor.`
                        : 'Seçili dönemde hakediş kaydı bulunmuyor.'}
                </p>
                {!hasActiveFilters && cutoffDate && period.endOf('month').format('YYYY-MM-DD') < cutoffDate && (
                  <button
                    type="button"
                    className="owb-btn owb-btn-sm owb-btn-primary"
                    onClick={() => setPeriod(dayjs(cutoffDate).startOf('month'))}
                  >
                    {dayjs(cutoffDate).format('MMMM YYYY')} dönemine git
                  </button>
                )}
                {hasActiveFilters && (
                  <button type="button" className="owb-btn owb-btn-sm" onClick={clearFilters}>
                    Filtreleri temizle
                  </button>
                )}
              </div>
            ) : (
              <div>
                {sections.map((section) => {
                  const draftIds = section.rows.filter((r) => r.durum === 'TASLAK').map((r) => r.id);
                  const allDraftsChecked =
                    caps.can_approve && draftIds.length > 0 && draftIds.every((id) => checkedIds.has(id));
                  const isCollapsed = collapsed.has(section.key);
                  const limit =
                    limits[section.key] ?? (section.rows.length > 35 ? SECTION_STEP : section.rows.length);
                  const visibleSectionRows = isCollapsed ? [] : section.rows.slice(0, limit);
                  const remaining = section.rows.length - visibleSectionRows.length;

                  return (
                    <section className="owb-group" key={section.key}>
                      <div
                        className={`owb-group-head${section.tone === 'overdue' ? ' is-overdue' : section.tone === 'today' ? ' is-today' : ''}`}
                      >
                        <div className="owb-group-title-wrap">
                          {caps.can_approve && draftIds.length > 0 && (
                            <input
                              type="checkbox"
                              className="owb-check"
                              checked={allDraftsChecked}
                              aria-label={`${section.title} grubundaki tüm taslakları seç`}
                              onChange={(e) =>
                                setCheckedIds((prev) => {
                                  const next = new Set(prev);
                                  draftIds.forEach((id) =>
                                    e.target.checked ? next.add(id) : next.delete(id),
                                  );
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
                          <span className="owb-group-count">
                            {section.rows.length} kayıt · {moneyFmt.format(sumHakedisMoney(section.rows.filter((r) => r.durum !== 'IPTAL')))}
                          </span>
                        </div>
                      </div>

                      {visibleSectionRows.map((r) => {
                        const isSelected = selectedId === r.id;
                        const isFocused = focusedId === r.id;
                        const isChecked = checkedIds.has(r.id);

                        return (
                          <div
                            key={r.id}
                            data-hkw-row-id={r.id}
                            tabIndex={0}
                            className={`owb-row hkw-row${isSelected ? ' is-selected' : ''}${isFocused ? ' is-focused' : ''}`}
                            onClick={() => openRow(r.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && e.target === e.currentTarget) {
                                e.preventDefault();
                                openRow(r.id);
                              }
                            }}
                          >
                            {caps.can_approve && r.durum === 'TASLAK' ? (
                              <input
                                type="checkbox"
                                className="owb-check"
                                checked={isChecked}
                                aria-label={`${r.ogretmen_ad} ${r.tarih} taslağını seç`}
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
                              <span className="owb-row-date-sub">{dayjs(r.tarih).format('D MMM')}</span>
                              <strong>{(r.start_time || '').slice(0, 5)}</strong>
                              <span>{r.sure_dk} dk</span>
                            </div>

                            <span className={`owb-dot ${statusDotTone(r.durum)}`} aria-hidden="true" />

                            <div className="owb-row-main">
                              <span className="owb-row-student">{r.ogretmen_ad}</span>
                              <span className="owb-row-meta">
                                <span className="owb-row-meta-item">{resolveDersLabel(r, useKisaAd)}</span>
                                {r.ogrenci_ad && (
                                  <span className="owb-row-meta-item">· {r.ogrenci_ad}</span>
                                )}
                                {r.aciklama && r.durum !== 'TASLAK' && r.durum !== 'INCELEME' && (
                                  <span
                                    className="owb-row-meta-item hkw-meta-ellipsis"
                                    title={r.aciklama}
                                  >
                                    · {r.aciklama}
                                  </span>
                                )}
                              </span>
                            </div>

                            <div className="owb-row-tags">
                              <span
                                className={`owb-tag ${statusTagTone(r.durum)}`}
                                title={r.aciklama || r.durum_display}
                              >
                                {r.durum === 'INCELEME' ? shortReviewLabel(r) : r.durum_display}
                              </span>
                              {(() => {
                                const partial = partialMesaiLabel(r);
                                return partial ? (
                                  <span className="owb-tag is-cancel">{partial}</span>
                                ) : null;
                              })()}
                            </div>

                            <div className={`hkw-amount${r.tutar <= 0 ? ' is-zero' : ''}`}>
                              {moneyFmt.format(r.tutar)}
                            </div>

                            <div className="owb-row-actions" onClick={(e) => e.stopPropagation()}>
                              {caps.can_approve && r.durum === 'TASLAK' && (
                                <button
                                  type="button"
                                  className="owb-act is-approve"
                                  aria-label={`Onayla — ${r.ogretmen_ad}`}
                                  onClick={() => openModal({ type: 'approve', rows: [r] })}
                                >
                                  <Check size={13} strokeWidth={2.3} /> Onayla
                                </button>
                              )}
                              {caps.can_manage && r.durum === 'INCELEME' && (
                                <button
                                  type="button"
                                  className="owb-act"
                                  aria-label={`Hesapla — ${r.ogretmen_ad}`}
                                  onClick={() => openModal({ type: 'recalculate', row: r })}
                                >
                                  <RefreshCw size={12} strokeWidth={2.2} /> Hesapla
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
                                  setLimits((prev) => ({ ...prev, [section.key]: section.rows.length }))
                                }
                              >
                                Tümünü aç ({section.rows.length})
                              </button>
                            )}
                            {visibleSectionRows.length > SECTION_STEP && (
                              <button
                                type="button"
                                className="owb-btn owb-btn-sm owb-btn-ghost"
                                onClick={() => setLimits((prev) => ({ ...prev, [section.key]: SECTION_STEP }))}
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
          <span className="owb-shortcut-item"><kbd className="owb-kbd">O</kbd> Onayla</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">H</kbd> Hesapla</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">/</kbd> Ara</span>
          <span className="owb-shortcut-item"><kbd className="owb-kbd">Esc</kbd> Kapat</span>
        </footer>
      </div>

      {/* Responsive Drawer */}
      <Drawer
        open={isNarrow && drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={
          tab !== 'ogretmenler' && selectedDrafts.length >= 2
            ? `${selectedDrafts.length} taslak seçili`
            : tab === 'ogretmenler' && selectedTeacher
              ? selectedTeacher.ogretmen_ad
              : selectedDetail
                ? selectedDetail.ogretmen_ad
                : 'Hakediş Özeti'
        }
      >
        <div className="owb-root is-in-drawer">{inspectorNode}</div>
      </Drawer>

      {/* Modals for financial confirmations & rules */}
      <AppModal
        open={Boolean(dialog)}
        onClose={() => {
          if (!busy) setDialog(null);
        }}
        size={dialog?.type === 'rules' || dialog?.type === 'transfer' ? 'lg' : 'md'}
        title={dialogTitle}
        footer={
          viewOnly ? (
            <button type="button" className="od-btn od-btn-primary" onClick={() => setDialog(null)}>
              Kapat
            </button>
          ) : (
            <>
              <button
                type="button"
                className="od-btn od-btn-secondary"
                disabled={busy}
                onClick={() => setDialog(null)}
              >
                Vazgeç
              </button>
              <button
                type="button"
                className={`od-btn ${dialog?.type === 'cancel' ? 'od-btn-danger-solid' : 'od-btn-primary'}`}
                disabled={
                  busy ||
                  (reasonRequired && !reason.trim()) ||
                  (dialog?.type === 'multiRecalc' && multiSelectedKeys.size === 0) ||
                  (dialog?.type === 'transfer' &&
                    (Boolean(dialog.preview.engeller.length) || !dialog.preview.satirlar.length))
                }
                onClick={() => void executeDialog()}
              >
                {busy
                  ? 'İşleniyor…'
                  : dialog?.type === 'transfer'
                    ? 'Bordroya Aktar'
                    : dialog?.type === 'approve'
                      ? 'Onayla'
                      : dialog?.type === 'unapply'
                        ? 'Geri Al'
                        : dialog?.type === 'cancel'
                          ? 'Hakedişi İptal Et'
                          : dialog?.type === 'undo'
                            ? 'Onayı Geri Al'
                            : dialog?.type === 'restore'
                              ? 'İptali Geri Al'
                              : dialog?.type === 'multiRecalc'
                                ? `Seçilen Ayları Hesapla (${multiSelectedKeys.size})`
                                : 'Uygula'}
              </button>
            </>
          )
        }
      >
        {dialogError && (
          <div className="od-banner-error" role="alert" style={{ marginBottom: 12 }}>
            <AlertTriangle size={15} /> {dialogError}
          </div>
        )}
        {dialog && 'row' in dialog && !reasonRequired && (
          <p style={{ marginTop: 0 }}>
            <strong>
              {dialog.row.ogretmen_ad} · {resolveDersLabel(dialog.row, useKisaAd)} · {dayjs(dialog.row.tarih).format('DD.MM.YYYY')}
            </strong>
          </p>
        )}
        {dialog?.type === 'rules' && (() => {
          const contractOrder: string[] = [];
          const oturumOrder: string[] = [];
          const matrix = new Map<string, (typeof dialog.rows)[number]>();
          for (const rule of dialog.rows) {
            if (!contractOrder.includes(rule.sozlesme)) contractOrder.push(rule.sozlesme);
            if (!oturumOrder.includes(rule.oturum)) oturumOrder.push(rule.oturum);
            matrix.set(`${rule.oturum}::${rule.sozlesme}`, rule);
          }
          const activeCutoff = ayarInfo?.baslangic_tarihi || cutoffDate;
          const shortContractLabel = (label: string) =>
            label.replace(/\s*\([^)]*\)\s*/g, '').trim();
          const shortMesaiLabel = (mesai: string) =>
            mesai.toLocaleLowerCase('tr').includes('mesai') ? 'Mesai dışı' : 'Her zaman';
          return (
            <div className="od-rules">
              <section className="od-rules-cutoff" aria-label="Hakediş başlangıç tarihi">
                <div className="od-rules-cutoff-head">
                  <div className="od-rules-cutoff-title">
                    <span className="od-rules-cutoff-icon" aria-hidden="true">
                      <Calendar size={16} strokeWidth={2.2} />
                    </span>
                    <div>
                      <strong>Hakediş Başlangıç Tarihi</strong>
                      <p>
                        Bu tarihten önceki ders kayıtları silinmez; yalnız hakediş listesinde, açık dönem uyarısında ve hesaplamalarda gizlenir.
                      </p>
                    </div>
                  </div>
                  <span
                    className={`od-rules-scope-badge${
                      activeCutoff
                        ? ayarInfo?.scope === 'sube'
                          ? ' is-sube'
                          : ' is-kurum'
                        : ''
                    }`}
                  >
                    {activeCutoff
                      ? ayarInfo?.scope === 'sube'
                        ? 'Bu şube aktif'
                        : 'Tüm kurum aktif'
                      : 'Sınır yok'}
                  </span>
                </div>

                <div className="od-rules-cutoff-controls">
                  <div className="od-rules-date-field">
                    <label htmlFor={`${uid}-cutoff`}>Başlangıç tarihi</label>
                    <AppDatePicker
                      id={`${uid}-cutoff`}
                      ariaLabel="Hakediş başlangıç tarihi"
                      value={ayarDraftDate}
                      disabled={!caps.can_manage || ayarSaving}
                      onChange={setAyarDraftDate}
                    />
                  </div>
                  {caps.can_manage && (
                    <div className="od-rules-cutoff-actions">
                      <div className="od-rules-seg" role="group" aria-label="Ayar kapsamı">
                        <button
                          type="button"
                          className={`od-rules-seg-btn${ayarDraftScope === 'kurum' ? ' is-active' : ''}`}
                          aria-pressed={ayarDraftScope === 'kurum'}
                          disabled={ayarSaving}
                          onClick={() => setAyarDraftScope('kurum')}
                        >
                          <Globe size={13} strokeWidth={2} aria-hidden="true" />
                          <span>Tüm kurum</span>
                        </button>
                        <button
                          type="button"
                          className={`od-rules-seg-btn${ayarDraftScope === 'sube' ? ' is-active' : ''}`}
                          aria-pressed={ayarDraftScope === 'sube'}
                          disabled={ayarSaving}
                          onClick={() => setAyarDraftScope('sube')}
                        >
                          <Building2 size={13} strokeWidth={2} aria-hidden="true" />
                          <span>Bu şube</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        className="od-btn od-btn-primary od-btn-sm"
                        disabled={ayarSaving || !ayarDraftDate}
                        onClick={() => void handleSaveCutoff(ayarDraftDate || null)}
                      >
                        {ayarSaving ? 'Kaydediliyor…' : 'Kaydet'}
                      </button>
                      {activeCutoff && (
                        <button
                          type="button"
                          className="od-btn od-btn-secondary od-btn-sm od-rules-clear-btn"
                          disabled={ayarSaving}
                          onClick={() => void handleSaveCutoff(null)}
                        >
                          Sınırı kaldır
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </section>

              <section className="od-rules-matrix-section" aria-label="Oturum ve sözleşme bazlı kurallar">
                <div className="od-rules-matrix-head">
                  <strong>Ücretlendirme Matrisi</strong>
                  <span>{dialog.rows.length} etkin kural · Oturum türü × Sözleşme türü</span>
                </div>

                <div className="od-rules-matrix-wrap">
                  <table className="od-rules-matrix">
                    <thead>
                      <tr>
                        <th scope="col">Oturum Türü</th>
                        {contractOrder.map((soz) => (
                          <th key={soz} scope="col">{shortContractLabel(soz)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {oturumOrder.map((oturum) => (
                        <tr key={oturum}>
                          <th scope="row">{oturum}</th>
                          {contractOrder.map((soz) => {
                            const rule = matrix.get(`${oturum}::${soz}`);
                            if (!rule) {
                              return (
                                <td key={soz} data-contract={shortContractLabel(soz)}>
                                  <span className="od-rules-empty">—</span>
                                </td>
                              );
                            }
                            const isAlways = !rule.mesai.toLocaleLowerCase('tr').includes('mesai');
                            return (
                              <td key={soz} data-contract={shortContractLabel(soz)}>
                                <div className="od-rule-cell">
                                  <span className={`od-rule-chip${isAlways ? ' is-always' : ' is-outside'}`}>
                                    {shortMesaiLabel(rule.mesai)}
                                  </span>
                                  <div className="od-rule-meta">
                                    <span>{rule.online ? 'Online ücretli' : 'Online ücretsiz'}</span>
                                    <span className="od-rule-src">{rule.kaynak}</span>
                                  </div>
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <div className="od-rules-foot">
                <div className="od-rules-note">
                  <Info size={14} strokeWidth={2.1} aria-hidden="true" />
                  <span>
                    Sistemde yalnız ders başı tarife uygulanır; mesai dışı kuralında dersin en az yarısı mesai dışındaysa bir ders ücreti hesaplanır.
                  </span>
                </div>
                <button
                  type="button"
                  className="od-btn od-btn-secondary od-btn-sm"
                  onClick={() => openModal({ type: 'seed' })}
                >
                  Eksik kurum varsayılanlarını oluştur
                </button>
              </div>
            </div>
          );
        })()}
        {dialog?.type === 'seed' && (
          <p>Yalnızca etkin kurum veya genel kural bulunmayan türler için varsayılan oluşturulur.</p>
        )}
        {reasonRequired && dialog && 'row' in dialog && (() => {
          const isCancel = dialog.type === 'cancel';
          const isUndo = dialog.type === 'undo';
          const toneCls = isCancel ? 'is-danger' : isUndo ? 'is-warn' : 'is-info';
          const presets = isCancel
            ? ['Tam zamanlıya geçti', 'Ücretsiz / ikram ders', 'Mükerrer kayıt', 'Hatalı yoklama']
            : isUndo
              ? ['Tarife kontrolü yapılacak', 'Sözleşme güncellendi', 'Tarih / süre düzeltilecek']
              : ['İptal yanlışlıkla yapıldı', 'Sözleşme / ücret doğrulandı'];
          const impactText = isCancel
            ? 'Bu hakediş manuel iptal edilir ve bordro toplamlarından çıkarılır. Ders yoklama kaydı silinmez; gerekirse sonradan geri alabilirsiniz.'
            : isUndo
              ? 'Kayıt yeniden Taslak durumuna döner. Bordroya aktarılmadan önce tekrar onaylanması gerekir.'
              : 'İptal kaldırılır; geçerli tarife varsa Taslak, yoksa İnceleme durumuna alınır.';
          return (
            <div className="od-decision">
              <div className={`od-decision-card ${toneCls}`}>
                <span className={`od-decision-icon ${toneCls}`} aria-hidden="true">
                  {isCancel ? <Ban size={18} strokeWidth={2.2} /> : isUndo ? <Undo2 size={18} strokeWidth={2.2} /> : <RotateCcw size={18} strokeWidth={2.2} />}
                </span>
                <div className="od-decision-info">
                  <div className="od-decision-name">{dialog.row.ogretmen_ad}</div>
                  <div className="od-decision-meta">
                    <span>{resolveDersLabel(dialog.row, useKisaAd)}</span>
                    <span>·</span>
                    <span className="od-decision-meta-item">
                      <Calendar size={12} strokeWidth={2} />
                      {dayjs(dialog.row.tarih).format('DD.MM.YYYY')}
                    </span>
                    {dialog.row.start_time && (
                      <span className="od-decision-meta-item">
                        <Clock size={12} strokeWidth={2} />
                        {dialog.row.start_time.slice(0, 5)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="od-decision-amount">
                  <span>Tutar</span>
                  <strong>{moneyFmt.format(Number(dialog.row.tutar || 0))}</strong>
                </div>
              </div>

              <div className={`od-decision-impact ${toneCls}`}>
                <AlertTriangle size={14} strokeWidth={2.1} aria-hidden="true" />
                <span>{impactText}</span>
              </div>

              <div className="od-decision-field">
                <div className="od-decision-label-row">
                  <label htmlFor={reasonId}>
                    İşlem gerekçesi <span className="req">*</span>
                  </label>
                  <span className="od-decision-counter">{reason.length} / 500</span>
                </div>
                <div className="od-decision-chips" role="group" aria-label="Hazır gerekçeler">
                  {presets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`od-decision-chip${reason.trim() === preset ? ' is-selected' : ''}`}
                      onClick={() => setReason(preset)}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  id={reasonId}
                  name="hakedis-gerekce"
                  className="od-decision-textarea"
                  rows={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="İşlem nedenini kısaca açıklayın…"
                />
              </div>
            </div>
          );
        })()}
        {dialog?.type === 'recalculate' && (
          <p>
            Ders, bu tarihe uygun mevcut sözleşme ve ücret kurallarıyla yeniden hesaplanır.
          </p>
        )}
        {dialog?.type === 'unapply' && (() => {
          const linked = rows.filter(
            (r) => r.aylik_hakedis === dialog.aylikHakedisId && r.durum === 'BORDOYA_ISLENDI',
          );
          return (
            <p>
              <strong>Bordro #{dialog.aylikHakedisId}</strong> içindeki{' '}
              {linked.length > 0 ? (
                <>
                  <strong>{linked.length} özel ders hakedişi ({moneyFmt.format(sumHakedisMoney(linked))})</strong>
                </>
              ) : (
                'özel ders hakedişleri'
              )}{' '}
              geri alınarak <strong>Onaylandı</strong> durumuna döndürülür ve bordro toplamı yeniden hesaplanır.
              Yalnızca henüz onaylanmamış/ödenmemiş bordrolarda çalışır.
            </p>
          );
        })()}
        {dialog?.type === 'multiRecalc' && (
          <div className="od-form">
            <p style={{ margin: 0 }}>
              Seçili aylardaki kayıtsız <strong>İşlendi/Online</strong> oturumlar ve <strong>İnceleme</strong> kayıtları
              mevcut sözleşme/ücret kurallarıyla hesaplanır. Onay adımı size aittir; otomatik onay yapılmaz.
            </p>
            <div className="hkw-multi-list">
              {dialog.months.map((m) => {
                const k = `${m.yil}-${m.ay}`;
                const checked = multiSelectedKeys.has(k);
                return (
                  <label key={k} className="hkw-multi-item">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setMultiSelectedKeys((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(k);
                            else next.delete(k);
                            return next;
                          })
                        }
                      />
                      <strong>{monthShortLabel(m.yil, m.ay)}</strong>
                    </span>
                    <span style={{ fontSize: '0.78rem', color: 'var(--owb-muted)', fontVariantNumeric: 'tabular-nums' }}>
                      {[
                        m.missing_count > 0 ? `${m.missing_count} kayıtsız` : '',
                        m.inceleme_count > 0 ? `${m.inceleme_count} inceleme` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}
        {dialog?.type === 'approve' && (
          <>
            <p>
              <strong>
                {dialog.rows.length} kayıt · {moneyFmt.format(sumHakedisMoney(dialog.rows))}
              </strong>
            </p>
            <ul className="od-hk-dialog-list">
              {dialog.rows.map((r) => (
                <li key={r.id}>
                  {r.ogretmen_ad} · {resolveDersLabel(r, useKisaAd)} · {dayjs(r.tarih).format('DD.MM.YYYY')} ·{' '}
                  {moneyFmt.format(r.tutar)}
                </li>
              ))}
            </ul>
          </>
        )}
        {dialog?.type === 'result' && (
          <ul className="od-hk-dialog-list">
            {dialog.failures.map(({ row, error }) => (
              <li key={row.id}>
                <b>{row.ogretmen_ad} · {dayjs(row.tarih).format('DD.MM.YYYY')}</b>
                <br />
                {error}
              </li>
            ))}
          </ul>
        )}
        {dialog?.type === 'transfer' && (
          <div className="od-form">
            <p style={{ margin: 0 }}>
              {period.locale('tr').format('MMMM YYYY')} · {dialog.teacher ? 'Seçili öğretmen' : 'Tüm öğretmenler'} ·{' '}
              <strong>
                {moneyFmt.format(dialog.preview.satirlar.reduce((s, r) => s + Number(r.tutar), 0))}
              </strong>
            </p>
            {dialog.preview.satirlar.length > 0 && (
              <ul className="od-hk-dialog-list">
                {dialog.preview.satirlar.map((r) => (
                  <li key={r.sozlesme_id}>
                    <strong>{r.ogretmen}</strong> · {r.adet} kayıt · {moneyFmt.format(Number(r.tutar))} ·{' '}
                    {r.bordro_id ? `Bordro #${r.bordro_id}` : 'Yeni bordro'}
                  </li>
                ))}
              </ul>
            )}
            {dialog.preview.engeller.map((e, i) => (
              <div key={i} className="od-banner-error" role="alert">
                <AlertTriangle size={15} /> {e.ogretmen} · {e.neden}
              </div>
            ))}
            {!dialog.preview.satirlar.length && !dialog.preview.engeller.length && (
              <p className="od-cell-muted">Aktarılabilir onaylı kayıt bulunamadı.</p>
            )}
          </div>
        )}
      </AppModal>

      {/* Toast */}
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
