'use client';

/* ═══════════════════════════════════════════════════════════════
   Maaş Bordrosu — Bordro Defteri
   Tek ekranda: dönem bilançosu, ödeme akışı, ön kontroller ve
   tüm kalemleriyle personel defteri. Finansal hesaplar backend'de;
   bu ekran yalnız görüntüler, filtreler ve işlemleri tetikler.
   ═══════════════════════════════════════════════════════════════ */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownUp, BarChart3, Banknote, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Columns3,
  Download, FileDown, FileSpreadsheet, FileText, History, Landmark, Pencil, Plus,
  RefreshCw, RotateCcw, Rows3, Search, Trash2, Undo2, Wallet, X,
} from 'lucide-react';
import '@/app/personel/personel-aura.css';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  fetchHakedisler, topluHakedisOlustur, updateHakedis,
  onaylaHakedis, onayGeriAlHakedis, odemeIptalHakedis, deleteHakedis, fetchHakedisStats,
  fetchAvanslar, createAvans, updateAvans, deleteAvans, iptalAvans,
  topluOnayla, topluOnayGeriAl, fetchFinansOdemeSecenekleri,
  downloadBordroPdfTekil, downloadBordroPdfToplu, downloadBordroEftExcel,
  downloadBordroListeExcel, fetchBordroKontrolleri, geriAlOzelDersHakedis,
} from '../services/api';
import BordroOdemeModal from '../components/BordroOdemeModal';
import type {
  AvansKaydi, BordroKontrol, BordroKontrolSonucu, BordroSatirBulgusu, FinansOdemeSatiri, Hakedis,
  HakedisDurumu, HakedisStats, SozlesmeTuru,
} from '../types';
import { AY_ADLARI } from '../types';
import type { BordroDonemi } from '../lib/bordro-navigation';
import PersonelConfirmModal, { type PersonelConfirmVariant } from '@/components/personel/PersonelConfirmModal';
import { bordroAktar, fetchHakedisForBordro, type BirebirHakedis } from '@/lib/ozel-ders-api';
import { useKurum } from '@/lib/contexts/KurumContext';
import { downloadPersonelIbanExportXlsx } from '@/lib/personel-api';
import { downloadBlob } from '@/lib/download-file';
import AvansDrawer from './components/AvansDrawer';
import BordroDetailDrawer from './components/BordroDetailDrawer';
import EditSheet from './components/EditHakedisModal';
import KontrolMasasi, { type KontrolAksiyon } from './components/KontrolMasasi';
import BordroSatirDetay from './components/BordroSatirDetay';
import RowActionMenu, { type RowMenuItem } from './components/RowActionMenu';
import { AY_KISA, addMonths, avansPlani, errMsg, fmtKurus, fmtPara } from './bordro-utils';
import {
  COLUMNS, COLUMN_GROUP_LABEL, MODEL_KISA, ODEME_LABEL, STAGE_LABEL,
  type ColumnDef, type ColumnGroup, type ColumnKey, type SortState, type Totals,
  columnHasData, ekKazanc, fmtNum, fmtTarihKisa, initials, isCheckMuteable, kalan, normalizeSearch, odemeDurumu, odenen, pctDelta,
  sortRows, totalFor, totalsOf, useMutedChecks, useViewPrefs, worstSeverity,
} from './lib/bordro-view';
import s from './maas-bordrosu.module.css';

const BASE_PATH = '/admin/personel/sozlesmeler';
type StageFilter = '' | HakedisDurumu;
type PayFilter = '' | 'BEKLIYOR' | 'ODENDI';
type ModelFilter = '' | SozlesmeTuru;

function useIsNarrow(query = '(max-width: 899px)') {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const apply = () => setNarrow(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [query]);
  return narrow;
}

function Money({ value, tone, dash = true, strong = false }: {
  value: number; tone?: 'neg' | 'pos' | 'warn' | 'muted'; dash?: boolean; strong?: boolean;
}) {
  if (dash && (!value || Math.abs(value) < 0.005)) return <span className={s.dash} aria-label="yok">—</span>;
  const negative = tone === 'neg' || value < 0;
  const text = negative ? `−${fmtNum(Math.abs(value))}` : fmtNum(value);
  return (
    <span className={s.money} data-tone={tone} data-strong={strong || undefined} title={negative ? `−${fmtKurus(Math.abs(value))}` : fmtKurus(value)}>
      {text}
    </span>
  );
}

export default function MaasBordrosuClient({
  initialBordroPeriod,
  initialOzelDetayId,
}: {
  initialBordroPeriod?: BordroDonemi;
  initialOzelDetayId?: number;
}) {
  const { activeKurum, activeSube, activeEgitimYili, initialized } = useKurum();
  const now = new Date();
  const narrow = useIsNarrow();
  const [prefs, setPrefs] = useViewPrefs();
  const { mutedCodes, toggleMuted, unmuteAll } = useMutedChecks(activeKurum?.id, activeSube?.id);
  const mutedSet = useMemo(() => new Set(mutedCodes), [mutedCodes]);

  // ── Dönem & filtreler ──
  const [yil, setYil] = useState(initialBordroPeriod?.year ?? now.getFullYear());
  const [ay, setAy] = useState(initialBordroPeriod?.month ?? now.getMonth() + 1);
  const [stage, setStage] = useState<StageFilter>('');
  const [payFilter, setPayFilter] = useState<PayFilter>('');
  const [modelFilter, setModelFilter] = useState<ModelFilter>('');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [checkFilter, setCheckFilter] = useState<BordroKontrol | null>(null);
  const [arama, setArama] = useState('');
  const [sort, setSort] = useState<SortState>({ key: 'personel', dir: 'asc' });
  const [urlReady, setUrlReady] = useState(false);

  // ── Popover'lar ──
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(yil);
  const [exportOpen, setExportOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const pickerTriggerRef = useRef<HTMLButtonElement>(null);

  // Yatay taşmada sabit sütunların altında kalan içeriği gölgeyle belli et.
  const [scrollEdge, setScrollEdge] = useState({ left: false, right: false });
  const scrollObsRef = useRef<ResizeObserver | null>(null);
  const updateScrollEdge = useCallback((el: HTMLElement) => {
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setScrollEdge((p) => (p.left === left && p.right === right ? p : { left, right }));
  }, []);
  const tableScrollRef = useCallback((el: HTMLDivElement | null) => {
    scrollObsRef.current?.disconnect();
    scrollObsRef.current = null;
    if (!el) return;
    updateScrollEdge(el);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => updateScrollEdge(el));
    ro.observe(el);
    const tbl = el.querySelector('table');
    if (tbl) ro.observe(tbl);
    scrollObsRef.current = ro;
  }, [updateScrollEdge]);
  const pickerPopRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);

  // ── Veri ──
  const [hakedisler, setHakedisler] = useState<Hakedis[]>([]);
  const [stats, setStats] = useState<HakedisStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [kontrol, setKontrol] = useState<BordroKontrolSonucu | null>(null);
  const [kontrolLoading, setKontrolLoading] = useState(false);
  const [kontrolError, setKontrolError] = useState('');
  const [finansWrite, setFinansWrite] = useState(false);

  // ── Etkileşim ──
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [recalcBusy, setRecalcBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [pdfRowBusyId, setPdfRowBusyId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [detailId, setDetailId] = useState<number | null>(null);
  const [editItem, setEditItem] = useState<Hakedis | null>(null);
  const [odemeIds, setOdemeIds] = useState<number[] | null>(null);

  const [avansOpen, setAvansOpen] = useState(false);
  const [avansHakedisId, setAvansHakedisId] = useState<number | null>(null);
  const [avansTab, setAvansTab] = useState<'yeni' | 'kayitli'>('yeni');
  const [avansFromHeader, setAvansFromHeader] = useState(false);
  const [avanslar, setAvanslar] = useState<AvansKaydi[]>([]);
  const [avansLoading, setAvansLoading] = useState(false);
  const [avansError, setAvansError] = useState<string | null>(null);

  const [ozelDetayRows, setOzelDetayRows] = useState<BirebirHakedis[]>([]);
  const [ozelDetayLoading, setOzelDetayLoading] = useState(false);
  const [ozelError, setOzelError] = useState('');
  const [ozelUndoBusy, setOzelUndoBusy] = useState(false);
  const openedInitialOzel = useRef<number>();

  const [confirmState, setConfirmState] = useState<{
    title: string; description: string; confirmLabel: string; variant: PersonelConfirmVariant; action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const yearLabel = activeEgitimYili ? `${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}` : null;

  const showToast = useCallback((type: 'ok' | 'err', msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ type, msg });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, type === 'err' ? 6500 : 4000);
  }, []);
  useEffect(() => () => { if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current); }, []);

  // ── URL ?yil=&ay=&durum= senkronu ──
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const y = Number(sp.get('yil'));
    const m = Number(sp.get('ay'));
    const d = sp.get('durum');
    if (Number.isInteger(y) && y >= 2000 && y <= 2100 && Number.isInteger(m) && m >= 1 && m <= 12) {
      setYil(y);
      setAy(m);
      setPickerYear(y);
    }
    if (d === 'HESAPLANDI' || d === 'ONAYLANDI' || d === 'ODENDI' || d === 'IPTAL') setStage(d);
    setUrlReady(true);
  }, []);

  useEffect(() => {
    if (!urlReady) return;
    const sp = new URLSearchParams(window.location.search);
    sp.set('yil', String(yil));
    sp.set('ay', String(ay));
    if (stage) sp.set('durum', stage);
    else sp.delete('durum');
    sp.delete('bordro');
    window.history.replaceState(null, '', `${window.location.pathname}?${sp.toString()}`);
  }, [yil, ay, stage, urlReady]);

  // ── Popover dış tık / Escape ──
  useEffect(() => {
    if (!pickerOpen && !exportOpen && !columnsOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (pickerOpen && pickerRef.current && !pickerRef.current.contains(t)) setPickerOpen(false);
      if (exportOpen && exportRef.current && !exportRef.current.contains(t)) setExportOpen(false);
      if (columnsOpen && columnsRef.current && !columnsRef.current.contains(t)) setColumnsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pickerOpen) pickerTriggerRef.current?.focus();
        setPickerOpen(false);
        setExportOpen(false);
        setColumnsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pickerOpen, exportOpen, columnsOpen]);

  // Dönem seçici açılınca odak seçili aya taşınır (klavye kullanıcıları için).
  useEffect(() => {
    if (!pickerOpen) return;
    const pop = pickerPopRef.current;
    const target = pop?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      ?? pop?.querySelector<HTMLButtonElement>('button[aria-pressed]');
    target?.focus();
  }, [pickerOpen]);

  const choosePeriod = (y: number, m: number) => {
    setYil(y);
    setAy(m);
    setPickerOpen(false);
    pickerTriggerRef.current?.focus();
  };

  // ── Yükleme ──
  const loadSeq = useRef(0);
  const kontrolSeq = useRef(0);
  const avansLoadSeq = useRef(0);
  const ozelLoadSeq = useRef(0);

  const loadKontroller = useCallback(async () => {
    const seq = ++kontrolSeq.current;
    if (!initialized || !activeKurum?.id || !activeSube?.id) return;
    setKontrolLoading(true);
    setKontrolError('');
    try {
      const res = await fetchBordroKontrolleri(yil, ay);
      if (seq !== kontrolSeq.current) return;
      if (!res.success || !res.data) throw new Error(res.error || 'Kontroller yüklenemedi.');
      setKontrol(res.data);
    } catch (err) {
      if (seq === kontrolSeq.current) {
        setKontrol(null);
        setKontrolError(errMsg(err, 'Kontroller yüklenemedi.'));
      }
    } finally {
      if (seq === kontrolSeq.current) setKontrolLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yil, ay, initialized, activeKurum?.id, activeSube?.id, activeEgitimYili?.id]);

  const load = useCallback(async (opts?: { keepSelection?: boolean }) => {
    const seq = ++loadSeq.current;
    setLoadError('');
    if (!opts?.keepSelection) setSelectedIds(new Set());
    if (!initialized || !activeKurum?.id || !activeSube?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [hRes, sRes, fRes] = await Promise.all([
        fetchHakedisler(yil, ay),
        fetchHakedisStats(yil, ay),
        fetchFinansOdemeSecenekleri(),
      ]);
      if (seq !== loadSeq.current) return;
      if (!hRes.success || !hRes.data) throw new Error(hRes.error || 'Bordrolar yüklenemedi.');
      if (!sRes.success || !sRes.data) throw new Error(sRes.error || 'Bordro özeti yüklenemedi.');
      setHakedisler(hRes.data);
      setStats(sRes.data);
      setFinansWrite(Boolean(fRes.success && (fRes.data?.finans_write || fRes.data?.finans_manage)));
      if (opts?.keepSelection) {
        const alive = new Set(hRes.data.map((h) => h.id));
        setSelectedIds((prev) => new Set(Array.from(prev).filter((id) => alive.has(id))));
      }
    } catch (err) {
      if (seq === loadSeq.current) {
        setHakedisler([]);
        setStats(null);
        setLoadError(errMsg(err, 'Bordro yüklenemedi.'));
      }
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yil, ay, initialized, activeKurum?.id, activeSube?.id, activeEgitimYili?.id]);

  const refreshAll = useCallback(async (opts?: { keepSelection?: boolean }) => {
    await Promise.all([load(opts), loadKontroller()]);
  }, [load, loadKontroller]);

  useEffect(() => {
    if (!urlReady) return;
    setExpanded(new Set());
    setCheckFilter(null);
    void load();
    void loadKontroller();
  }, [load, loadKontroller, urlReady]);

  // ── Özel ders satırları (çekmece) ──
  const loadOzelForRow = useCallback(async (id: number) => {
    const seq = ++ozelLoadSeq.current;
    setOzelDetayRows([]);
    setOzelError('');
    setOzelDetayLoading(true);
    try {
      const rows = await fetchHakedisForBordro(id);
      if (seq === ozelLoadSeq.current) setOzelDetayRows(rows);
    } catch (err) {
      if (seq === ozelLoadSeq.current) setOzelError(errMsg(err, 'Özel ders satırları yüklenemedi.'));
    } finally {
      if (seq === ozelLoadSeq.current) setOzelDetayLoading(false);
    }
  }, []);

  const openDetail = useCallback((h: Hakedis) => {
    setDetailId(h.id);
    if ((h.ozel_ders_hakedis_toplam || 0) > 0) {
      void loadOzelForRow(h.id);
    } else {
      setOzelDetayRows([]);
      setOzelError('');
      setOzelDetayLoading(false);
    }
  }, [loadOzelForRow]);

  useEffect(() => {
    if (!initialOzelDetayId || initialOzelDetayId === openedInitialOzel.current) return;
    const match = hakedisler.find((row) => row.id === initialOzelDetayId);
    if (!match) return;
    openedInitialOzel.current = initialOzelDetayId;
    openDetail(match);
  }, [hakedisler, initialOzelDetayId, openDetail]);

  const byId = useMemo(() => new Map(hakedisler.map((h) => [h.id, h])), [hakedisler]);
  const detailItem = detailId !== null ? byId.get(detailId) ?? null : null;
  const avansHakedis = avansHakedisId !== null ? byId.get(avansHakedisId) ?? null : null;
  const activeRows = useMemo(() => hakedisler.filter((h) => h.durum !== 'IPTAL'), [hakedisler]);
  const avansCandidates = useMemo(
    () => [...activeRows].sort((a, b) => (a.durum === 'HESAPLANDI' ? 0 : 1) - (b.durum === 'HESAPLANDI' ? 0 : 1)),
    [activeRows],
  );
  const bulgular = useMemo(() => kontrol?.satir_bulgulari ?? {}, [kontrol]);
  const bulguOf = useCallback((id: number): BordroSatirBulgusu[] => bulgular[String(id)] ?? [], [bulgular]);
  const visibleBulguOf = useCallback(
    (id: number): BordroSatirBulgusu[] => bulguOf(id).filter((b) => !isCheckMuteable(b) || !mutedSet.has(b.kod)),
    [bulguOf, mutedSet],
  );
  const issueRowCount = useMemo(
    () => hakedisler.filter((h) => h.durum !== 'IPTAL' && ['hata', 'uyari'].includes(worstSeverity(visibleBulguOf(h.id)) || '')).length,
    [hakedisler, visibleBulguOf],
  );
  const handleToggleMuteCheck = useCallback((kod: string) => {
    if (checkFilter?.kod === kod) setCheckFilter(null);
    toggleMuted(kod);
  }, [checkFilter, toggleMuted]);

  // ── Türetilmiş görünüm ──
  const periodTotals = useMemo(() => totalsOf(hakedisler), [hakedisler]);
  const stageStats = useMemo(() => {
    const out: Record<HakedisDurumu, { adet: number; net: number }> = {
      HESAPLANDI: { adet: 0, net: 0 }, ONAYLANDI: { adet: 0, net: 0 }, ODENDI: { adet: 0, net: 0 }, IPTAL: { adet: 0, net: 0 },
    };
    hakedisler.forEach((h) => {
      out[h.durum].adet += 1;
      out[h.durum].net += h.net_hakedis;
    });
    return out;
  }, [hakedisler]);

  const checkIds = useMemo(
    () => (checkFilter ? new Set(checkFilter.kayitlar.map((k) => k.hakedis_id).filter((x): x is number => Boolean(x))) : null),
    [checkFilter],
  );

  const gorunen = useMemo(() => {
    const q = normalizeSearch(arama);
    const filtered = hakedisler.filter((h) => {
      if (stage && h.durum !== stage) return false;
      if (!stage && h.durum === 'IPTAL') return false;
      if (payFilter && odemeDurumu(h) !== payFilter) return false;
      if (modelFilter && h.sozlesme_turu !== modelFilter) return false;
      if (checkIds && !checkIds.has(h.id)) return false;
      if (onlyIssues) {
        const w = worstSeverity(visibleBulguOf(h.id));
        if (w !== 'hata' && w !== 'uyari') return false;
      }
      if (q) {
        const hay = normalizeSearch(`${h.personel_ad} ${h.brans || ''} ${h.gorev || ''} ${MODEL_KISA[h.sozlesme_turu] || ''}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortRows(filtered, sort);
  }, [hakedisler, arama, stage, payFilter, modelFilter, checkIds, onlyIssues, visibleBulguOf, sort]);

  // Filtre değişince seçim sıfırlanır: görünmeyen satırlara yanlışlıkla toplu işlem yapılmasın.
  useEffect(() => {
    setSelectedIds(new Set());
  }, [arama, stage, payFilter, modelFilter, onlyIssues, checkFilter]);

  const viewTotals = useMemo(() => totalsOf(gorunen), [gorunen]);
  const filtersActive = Boolean(stage || payFilter || modelFilter || onlyIssues || checkFilter || arama.trim());
  const emptyColumns = useMemo(
    () => new Set(COLUMNS.filter((c) => !columnHasData(hakedisler, c.key)).map((c) => c.key)),
    [hakedisler],
  );
  const visibleColumns = useMemo(
    () => COLUMNS.filter((c) => !prefs.hidden.includes(c.key) && !(prefs.hideEmpty && emptyColumns.has(c.key))),
    [prefs.hidden, prefs.hideEmpty, emptyColumns],
  );
  const groupSpans = useMemo(() => {
    const spans: { group: ColumnGroup; span: number }[] = [];
    visibleColumns.forEach((c) => {
      const last = spans[spans.length - 1];
      if (last && last.group === c.group) last.span += 1;
      else spans.push({ group: c.group, span: 1 });
    });
    return spans;
  }, [visibleColumns]);

  const secili = useMemo(() => hakedisler.filter((h) => selectedIds.has(h.id)), [hakedisler, selectedIds]);
  const seciliHesap = secili.filter((h) => h.durum === 'HESAPLANDI');
  const seciliOnay = secili.filter((h) => h.durum === 'ONAYLANDI');
  const seciliTotals = useMemo(() => totalsOf(secili), [secili]);
  const selectable = gorunen.filter((h) => h.durum !== 'IPTAL');
  const allSelected = selectable.length > 0 && selectable.every((h) => selectedIds.has(h.id));
  const someSelected = !allSelected && selectable.some((h) => selectedIds.has(h.id));
  const readyToApprove = useMemo(
    () => {
      // Ön kontroller yüklenmeden veya kontrol hatasında toplu "hazırı onayla" tetiklenmesin.
      if (!kontrol || kontrolLoading || kontrolError) return [];
      return hakedisler.filter((h) => h.durum === 'HESAPLANDI' && h.net_hakedis >= 0
        && !bulguOf(h.id).some((b) => b.onay_engeli || b.seviye === 'hata' || b.kod === 'AY_ICI_CIKIS'));
    },
    [hakedisler, bulguOf, kontrol, kontrolLoading, kontrolError],
  );
  const blockedCount = stageStats.HESAPLANDI.adet - readyToApprove.length;
  const approvedRows = useMemo(() => hakedisler.filter((h) => h.durum === 'ONAYLANDI'), [hakedisler]);
  const odemeHakedisler = useMemo(
    () => (odemeIds ? hakedisler.filter((h) => odemeIds.includes(h.id)) : []),
    [odemeIds, hakedisler],
  );

  const netDelta = pctDelta(stats?.toplam_net ?? periodTotals.net, stats?.onceki_ay?.toplam_net);
  const brutDelta = pctDelta(stats?.toplam_brut ?? periodTotals.brut, stats?.onceki_ay?.toplam_brut);
  const paidPct = periodTotals.net > 0 ? Math.min(100, (periodTotals.odenen / periodTotals.net) * 100) : 0;
  const approvedPct = periodTotals.net > 0 ? Math.min(100 - paidPct, (stageStats.ONAYLANDI.net / periodTotals.net) * 100) : 0;

  // ── Yardımcı eylemler ──
  const openConfirm = (opts: NonNullable<typeof confirmState>) => setConfirmState(opts);

  function shift(delta: number) {
    const next = addMonths(yil, ay, delta);
    setYil(next.yil);
    setAy(next.ay);
    setPickerYear(next.yil);
  }

  function clearFilters() {
    setStage('');
    setPayFilter('');
    setModelFilter('');
    setOnlyIssues(false);
    setCheckFilter(null);
    setArama('');
  }

  function toggleSort(key: SortState['key']) {
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'personel' ? 'asc' : 'desc' }));
  }

  function toggleSelect(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(selectable.map((h) => h.id)));
  }

  function toggleExpand(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleColumn(key: ColumnKey) {
    const hidden = prefs.hidden.includes(key) ? prefs.hidden.filter((k) => k !== key) : [...prefs.hidden, key];
    setPrefs({ ...prefs, hidden });
  }

  // ── İşlemler ──
  const handleRecalc = useCallback(async () => {
    if (recalcBusy) return;
    setRecalcBusy(true);
    try {
      const res = await topluHakedisOlustur(yil, ay);
      if (res.success && res.data) {
        showToast('ok', res.data.olusturulan > 0
          ? `${res.data.olusturulan} bordro oluşturuldu veya güncellendi. Onaylı ve ödenmiş bordrolar değişmedi.`
          : 'Tüm açık bordrolar güncel. Onaylı ve ödenmiş bordrolar değişmedi.');
      } else {
        showToast('err', res.error || 'Bordrolar hesaplanamadı.');
      }
    } catch (err) {
      showToast('err', errMsg(err, 'Bordrolar hesaplanamadı.'));
    } finally {
      setRecalcBusy(false);
      void refreshAll({ keepSelection: true });
    }
  }, [yil, ay, recalcBusy, refreshAll, showToast]);

  const handleTransferOzel = async (ogretmenId?: number) => {
    if (transferBusy) return;
    setTransferBusy(true);
    try {
      const data = await bordroAktar(yil, ay, ogretmenId);
      showToast('ok', `${data.hakedis_linked} özel ders satırı ${data.bordro_updated} bordroya aktarıldı.`);
      await refreshAll({ keepSelection: true });
      if (detailId) void loadOzelForRow(detailId);
    } catch (err) {
      showToast('err', errMsg(err, 'Özel ders aktarımı başarısız.'));
    } finally {
      setTransferBusy(false);
    }
  };

  function handleOnayla(ids: number[], note?: string) {
    if (!ids.length) {
      showToast('err', 'Onaylanacak hazırlıkta bordro yok.');
      return;
    }
    const net = ids.reduce((sum, id) => sum + (byId.get(id)?.net_hakedis || 0), 0);
    openConfirm({
      title: ids.length === 1 ? 'Bordroyu onayla' : `${ids.length} bordroyu onayla`,
      description: `${ids.length === 1 ? byId.get(ids[0])?.personel_ad + ' bordrosu' : `${ids.length} bordro`} (net ${fmtPara(net)}) kesinleşecek. Onaylı bordro yeniden hesaplamada değişmez; düzeltme için onayın geri alınması gerekir.${note ? ` ${note}` : ''}`,
      confirmLabel: 'Onayla',
      variant: 'primary',
      action: async () => {
        setBusy(true);
        try {
          const res = ids.length === 1 ? await onaylaHakedis(ids[0]) : await topluOnayla(ids);
          if (!res.success) throw new Error(res.error || 'Bordro onaylanamadı.');
          showToast('ok', ids.length === 1 ? 'Bordro onaylandı.' : `${ids.length} bordro onaylandı.`);
          setSelectedIds(new Set());
          void refreshAll();
        } catch (err) {
          showToast('err', errMsg(err, 'Onaylanamadı.'));
        } finally {
          setBusy(false);
        }
      },
    });
  }

  function handleOnayGeriAl(ids: number[]) {
    if (!ids.length) return;
    openConfirm({
      title: 'Onayı geri al',
      description: `${ids.length} bordro tekrar hazırlık aşamasına dönecek ve yeniden hesaplanabilir hâle gelecek.`,
      confirmLabel: 'Geri al',
      variant: 'warning',
      action: async () => {
        setBusy(true);
        try {
          const res = ids.length === 1 ? await onayGeriAlHakedis(ids[0]) : await topluOnayGeriAl(ids);
          if (!res.success) throw new Error(res.error || 'Onay geri alınamadı.');
          showToast('ok', ids.length === 1 ? 'Onay geri alındı.' : `${ids.length} bordronun onayı geri alındı.`);
          setSelectedIds(new Set());
          void refreshAll();
        } catch (err) {
          showToast('err', errMsg(err, 'Onay geri alınamadı.'));
        } finally {
          setBusy(false);
        }
      },
    });
  }

  function handleOdemeIptal(h: Hakedis) {
    openConfirm({
      title: 'Ödemeyi iptal et',
      description: h.finans_gider_id
        ? `${h.personel_ad} bordro ödemesi iptal edilecek; bağlı gider kaydı ve kasa/banka hareketleri terslenecek. Bordro "Onaylandı" aşamasına döner.`
        : `${h.personel_ad} bordro ödemesi iptal edilip "Onaylandı" aşamasına alınacak.`,
      confirmLabel: 'Ödemeyi iptal et',
      variant: 'danger',
      action: async () => {
        setBusy(true);
        try {
          const res = await odemeIptalHakedis(h.id);
          if (!res.success) throw new Error(res.error || 'Ödeme iptal edilemedi.');
          showToast('ok', 'Bordro ödemesi iptal edildi.');
          void refreshAll();
        } catch (err) {
          showToast('err', errMsg(err, 'Ödeme iptal edilemedi.'));
        } finally {
          setBusy(false);
        }
      },
    });
  }

  function handleDelete(h: Hakedis) {
    openConfirm({
      title: 'Bordroyu sil',
      description: `${h.personel_ad} — ${AY_ADLARI[h.ay]} ${h.yil} bordrosu silinecek. Silme işlem geçmişine yazılır; dönem yeniden hesaplanırsa bordro sözleşmeden tekrar oluşur.`,
      confirmLabel: 'Sil',
      variant: 'danger',
      action: async () => {
        setBusy(true);
        try {
          const res = await deleteHakedis(h.id);
          if (!res.success) throw new Error(res.error || 'Bordro silinemedi.');
          showToast('ok', 'Bordro silindi.');
          setEditItem(null);
          if (detailId === h.id) setDetailId(null);
          void refreshAll();
        } catch (err) {
          showToast('err', errMsg(err, 'Silinemedi.'));
        } finally {
          setBusy(false);
        }
      },
    });
  }

  async function handleSave(id: number, data: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      const res = await updateHakedis(id, data);
      if (!res.success) throw new Error(res.error || 'Bordro kaydedilemedi.');
      showToast('ok', 'Düzeltme kaydedildi ve işlem geçmişine yazıldı.');
      setEditItem(null);
      void refreshAll({ keepSelection: true });
    } catch (err) {
      showToast('err', errMsg(err, 'Kaydedilemedi.'));
    } finally {
      setBusy(false);
    }
  }

  async function reloadAvanslar(sozlesmeId: number) {
    const aRes = await fetchAvanslar({ sozlesme_id: sozlesmeId });
    if (aRes.success && aRes.data) setAvanslar(aRes.data);
  }

  async function openAvans(h: Hakedis, initialTab: 'yeni' | 'kayitli' = 'yeni', fromHeader = false) {
    const seq = ++avansLoadSeq.current;
    setAvansHakedisId(h.id);
    setAvansTab(initialTab);
    setAvansFromHeader(fromHeader);
    setAvansError(null);
    setAvansOpen(true);
    setAvansLoading(true);
    setAvanslar([]);
    try {
      const res = await fetchAvanslar({ sozlesme_id: h.sozlesme_id });
      if (seq !== avansLoadSeq.current) return;
      if (!res.success || !res.data) throw new Error(res.error || 'Avanslar yüklenemedi.');
      setAvanslar(res.data);
    } catch (err) {
      if (seq === avansLoadSeq.current) showToast('err', errMsg(err, 'Avanslar yüklenemedi.'));
    } finally {
      if (seq === avansLoadSeq.current) setAvansLoading(false);
    }
  }

  async function handleAvansTasi(avans: AvansKaydi, targetYil: number, targetAy: number) {
    try {
      const res = await updateAvans(avans.id, { mahsup_yil: targetYil, mahsup_ay: targetAy });
      if (!res.success) {
        const message = res.error || 'Avans taşınamadı.';
        setAvansError(message);
        showToast('err', message);
        return false;
      }
      setAvansError(null);
      showToast('ok', `Avans ${AY_ADLARI[targetAy]} ${targetYil} bordrosuna taşındı.`);
      if (avansHakedis) await reloadAvanslar(avansHakedis.sozlesme_id);
      await refreshAll({ keepSelection: true });
      return true;
    } catch (err) {
      const message = errMsg(err, 'Avans taşınamadı.');
      setAvansError(message);
      showToast('err', message);
      return false;
    }
  }

  async function handleAvansEkle(form: {
    tarih: string; tutar: number; aciklama: string; mahsup_yil: number; mahsup_ay: number;
    taksit_sayisi: number; avans_grup_id: string; gider_kategorisi_id?: number;
    odemeler?: FinansOdemeSatiri[]; skip_finans?: boolean; skip_finans_nedeni?: string;
  }) {
    if (!avansHakedis) return false;
    const taksit = Math.min(24, Math.max(1, form.taksit_sayisi || 1));
    try {
      const payload: Record<string, unknown> = {
        sozlesme_id: avansHakedis.sozlesme_id, tarih: form.tarih, tutar: form.tutar,
        aciklama: form.aciklama, mahsup_yil: form.mahsup_yil, mahsup_ay: form.mahsup_ay,
        taksit_sayisi: taksit, avans_grup_id: form.avans_grup_id,
      };
      if (form.gider_kategorisi_id) payload.gider_kategorisi_id = form.gider_kategorisi_id;
      if (form.odemeler) payload.odemeler = form.odemeler;
      if (form.skip_finans) {
        payload.skip_finans = true;
        payload.skip_finans_nedeni = form.skip_finans_nedeni || '';
      }
      const res = await createAvans(payload);
      if (!res.success) {
        const message = res.error || 'Avans eklenemedi.';
        setAvansError(message);
        showToast('err', message);
        return false;
      }
      setAvansError(null);
      const plan = avansPlani(form.tutar, form.mahsup_yil, form.mahsup_ay, taksit);
      const ozet = plan.map((p) => `${AY_ADLARI[p.ay]} ${p.yil} ${fmtPara(p.tutar)}`).join(', ');
      showToast('ok', taksit === 1 ? `${ozet} bordrosundan düşülecek.` : `${taksit} aya bölündü: ${ozet}`);
      await reloadAvanslar(avansHakedis.sozlesme_id);
      await refreshAll({ keepSelection: true });
      return true;
    } catch (err) {
      const message = errMsg(err, 'Avans eklenemedi.');
      setAvansError(message);
      showToast('err', message);
      return false;
    }
  }

  function handleAvansSil(avans: AvansKaydi) {
    openConfirm({
      title: avans.finans_gider_id ? 'Avans ve finans kaydını iptal et' : 'Avans kaydını sil',
      description: avans.finans_gider_id
        ? 'Bu avans finans kaydına bağlı. Tüm taksitler silinecek ve kasa/banka çıkışı terslenecek.'
        : 'Bu avans kaydı silinecek ve ilgili açık bordro yeniden hesaplanacak.',
      confirmLabel: avans.finans_gider_id ? 'İptal et' : 'Sil',
      variant: 'danger',
      action: async () => {
        try {
          const res = avans.finans_gider_id ? await iptalAvans(avans.id) : await deleteAvans(avans.id);
          if (!res.success) {
            const message = res.error || 'Avans işlemi başarısız.';
            setAvansError(message);
            showToast('err', message);
            return;
          }
          setAvansError(null);
          showToast('ok', avans.finans_gider_id ? 'Avans ve finans ödemesi iptal edildi.' : 'Avans silindi.');
          if (avansHakedis) await reloadAvanslar(avansHakedis.sozlesme_id);
          void refreshAll({ keepSelection: true });
        } catch (err) {
          const message = errMsg(err, 'İşlem başarısız.');
          setAvansError(message);
          showToast('err', message);
        }
      },
    });
  }

  function handleUndoOzel(h: Hakedis) {
    const totalLabel = fmtPara(ozelDetayRows.reduce((sum, row) => sum + row.tutar, 0));
    openConfirm({
      title: 'Özel ders aktarımını geri al',
      description: `${ozelDetayRows.length} özel ders satırı (${totalLabel}) açık bordrodan geri alınsın mı?`,
      confirmLabel: 'Geri al',
      variant: 'warning',
      action: async () => {
        setOzelUndoBusy(true);
        try {
          const res = await geriAlOzelDersHakedis(h.id);
          if (!res.success) throw new Error(res.error || 'Geri alınamadı.');
          showToast('ok', `${res.data?.geri_alinan ?? 0} özel ders satırı geri alındı.`);
          setOzelDetayRows([]);
          void refreshAll({ keepSelection: true });
        } catch (err) {
          showToast('err', errMsg(err, 'Geri alınamadı.'));
        } finally {
          setOzelUndoBusy(false);
        }
      },
    });
  }

  async function handlePdfTekil(id: number) {
    if (pdfRowBusyId) return;
    setPdfRowBusyId(id);
    try {
      const res = await downloadBordroPdfTekil(id);
      if (!res.success) showToast('err', res.error || 'Bordro fişi indirilemedi.');
    } catch (err) {
      showToast('err', errMsg(err, 'Bordro fişi indirilemedi.'));
    } finally {
      setPdfRowBusyId(null);
    }
  }

  async function runExport(kind: 'liste' | 'pdf' | 'eft' | 'iban', ids?: number[]) {
    if (exportBusy) return;
    setExportOpen(false);
    setExportBusy(kind);
    try {
      if (kind === 'liste') {
        const res = await downloadBordroListeExcel(yil, ay, ids);
        if (!res.success) showToast('err', res.error || 'Bordro listesi indirilemedi.');
        else showToast('ok', 'Bordro listesi Excel olarak indirildi.');
      } else if (kind === 'pdf') {
        const res = await downloadBordroPdfToplu(yil, ay);
        if (!res.success) showToast('err', res.error || 'PDF indirilemedi.');
      } else if (kind === 'eft') {
        const res = await downloadBordroEftExcel(yil, ay, ids);
        if (!res.success) showToast('err', res.error || 'EFT Excel indirilemedi.');
        else showToast('ok', 'Banka EFT listesi indirildi.');
      } else {
        const blob = await downloadPersonelIbanExportXlsx({ show_inactive: false });
        downloadBlob(blob, 'personel_iban_rehberi.xlsx');
      }
    } catch (err) {
      showToast('err', errMsg(err, 'Dışa aktarma başarısız.'));
    } finally {
      setExportBusy('');
    }
  }

  function onKontrolAction(a: KontrolAksiyon) {
    if (a.tip === 'hesapla') void handleRecalc();
    else if (a.tip === 'aktar') void handleTransferOzel();
    else if (a.tip === 'donem') {
      setYil(a.yil);
      setAy(a.ay);
      setPickerYear(a.yil);
    } else if (a.tip === 'filtre') {
      setCheckFilter((prev) => (prev?.kod === a.kontrol.kod ? null : a.kontrol));
      setStage('');
    }
  }

  function rowMenu(h: Hakedis): RowMenuItem[] {
    const items: RowMenuItem[] = [
      { key: 'detay', label: 'Tüm ayrıntılar', icon: <FileText size={14} aria-hidden />, onSelect: () => openDetail(h) },
    ];
    if (h.durum === 'HESAPLANDI') {
      items.push({ key: 'duzenle', label: 'Kalemleri düzelt', icon: <Pencil size={14} aria-hidden />, disabled: busy, onSelect: () => setEditItem(h) });
    }
    if (h.durum !== 'IPTAL') {
      const openTab = h.durum !== 'HESAPLANDI' && (h.avans > 0 || (h.gelecek_avans_toplam || 0) > 0) ? 'kayitli' : 'yeni';
      items.push({ key: 'avans', label: 'Avans yönetimi', icon: <Wallet size={14} aria-hidden />, disabled: busy, onSelect: () => void openAvans(h, openTab) });
    }
    items.push({ key: 'pdf', label: 'Bordro fişi (PDF)', icon: <FileDown size={14} aria-hidden />, disabled: pdfRowBusyId === h.id, onSelect: () => void handlePdfTekil(h.id) });
    items.push({ key: 'gecmis', label: 'İşlem geçmişi', icon: <History size={14} aria-hidden />, onSelect: () => setExpanded((p) => new Set(p).add(h.id)) });
    if (h.durum === 'ONAYLANDI') {
      items.push({ key: 'geri', label: 'Onayı geri al', icon: <Undo2 size={14} aria-hidden />, disabled: busy || Boolean(h.finans_gider_id), onSelect: () => handleOnayGeriAl([h.id]) });
    }
    if (h.durum === 'ODENDI' && (!h.finans_gider_id || finansWrite)) {
      items.push({ key: 'iptal', label: 'Ödemeyi iptal et', icon: <RotateCcw size={14} aria-hidden />, danger: true, disabled: busy, onSelect: () => handleOdemeIptal(h) });
    }
    if (h.durum === 'HESAPLANDI') {
      items.push({ key: 'sil', label: 'Bordroyu sil', icon: <Trash2 size={14} aria-hidden />, danger: true, disabled: busy, onSelect: () => handleDelete(h) });
    }
    return items;
  }

  function primaryAction(h: Hakedis) {
    if (h.durum === 'HESAPLANDI') {
      const blocked = bulguOf(h.id).some((b) => b.onay_engeli) || h.net_hakedis < 0;
      return (
        <button
          type="button"
          className={s.rowBtn}
          data-kind="approve"
          disabled={busy}
          title={blocked ? 'Bu bordroda onayı engelleyebilecek hata var; ayrıntıya bakın.' : undefined}
          onClick={() => handleOnayla([h.id])}
        >
          <CheckCircle2 size={14} aria-hidden /> Onayla
        </button>
      );
    }
    if (h.durum === 'ONAYLANDI') {
      return (
        <button type="button" className={s.rowBtn} data-kind="pay" disabled={busy} onClick={() => setOdemeIds([h.id])}>
          <Banknote size={14} aria-hidden /> Öde
        </button>
      );
    }
    return (
      <button
        type="button"
        className={s.rowBtn}
        data-kind="ghost"
        disabled={pdfRowBusyId === h.id}
        onClick={() => void handlePdfTekil(h.id)}
        aria-label={`${h.personel_ad} bordro fişi PDF`}
      >
        <FileDown size={14} aria-hidden /> {pdfRowBusyId === h.id ? '…' : 'Fiş'}
      </button>
    );
  }

  // ── Hücre çizimi ──
  function personCell(h: Hakedis, rowBulgu: BordroSatirBulgusu[]) {
    const sev = worstSeverity(rowBulgu);
    const meta = [h.brans, h.gorev].filter(Boolean).join(' · ');
    return (
      <div className={s.person}>
        <button
          type="button"
          className={s.expandBtn}
          aria-expanded={expanded.has(h.id)}
          aria-controls={`bordro-detay-${h.id}`}
          aria-label={`${h.personel_ad} hesap dökümü`}
          onClick={() => toggleExpand(h.id)}
        >
          <ChevronRight size={14} aria-hidden />
        </button>
        <span className={s.avatar} aria-hidden data-sev={sev || undefined}>{initials(h.personel_ad)}</span>
        <div className={s.personText}>
          <button type="button" className={s.personName} onClick={() => openDetail(h)} title={h.personel_ad}>
            {h.personel_ad}
          </button>
          <span className={s.personMeta}>
            <span className={s.modelTag} data-model={h.sozlesme_turu}>{MODEL_KISA[h.sozlesme_turu] || h.sozlesme_turu_display}</span>
            {meta && <span className={s.personRole} title={meta}>{meta}</span>}
          </span>
          {(sev || h.eksik_iban || h.ay_ici_hareket || h.personel_aktif === false) && (
            <span className={s.flags}>
              {sev && (
                <span className={s.flag} data-sev={sev} title={rowBulgu.map((b) => b.baslik).join(' · ')}>
                  {rowBulgu.length} bulgu
                </span>
              )}
              {h.eksik_iban && h.durum !== 'ODENDI' && h.net_hakedis > 0 && !mutedSet.has('IBAN_EKSIK') && <span className={s.flag} data-sev="uyari">IBAN yok</span>}
              {h.ay_ici_hareket && (!mutedSet.has('AY_ICI_GIRIS') || !mutedSet.has('AY_ICI_CIKIS')) && <span className={s.flag} data-sev="bilgi">Ay içi giriş/çıkış</span>}
              {h.personel_aktif === false && <span className={s.flag} data-sev="bilgi">Pasif</span>}
            </span>
          )}
        </div>
      </div>
    );
  }

  function cell(h: Hakedis, key: ColumnKey) {
    switch (key) {
      case 'maas':
        return <Money value={h.sabit_maas} />;
      case 'ders':
        return h.ders_basi_ucret > 0 || h.ders_ucreti_toplam > 0 ? (
          <div className={s.stack}>
            <Money value={h.ders_ucreti_toplam} dash={false} />
            <small>{h.toplam_ders_saati.toLocaleString('tr-TR')} × {fmtPara(h.ders_basi_ucret)}</small>
          </div>
        ) : h.sozlesme_turu !== 'TAM_ZAMANLI' ? (
          <span className={s.cellWarn}>Ücret yok</span>
        ) : <span className={s.dash} aria-label="yok">—</span>;
      case 'ozel': {
        const p = h.bekleyen_ozel_ders;
        const pending = (p?.onayli_adet || 0) + (p?.taslak_adet || 0) + (p?.inceleme_adet || 0);
        return (
          <div className={s.stack}>
            <Money value={h.ozel_ders_hakedis_toplam || 0} />
            {(h.ozel_ders_adet || 0) > 0 && <small>{h.ozel_ders_adet} ders</small>}
            {pending > 0 && <small className={s.cellWarn}>+{pending} bekliyor</small>}
          </div>
        );
      }
      case 'ek': {
        const parts = [h.prim > 0 ? 'Prim' : '', h.fazla_mesai > 0 ? 'Mesai' : '', h.ek_odeme > 0 ? 'Ek' : ''].filter(Boolean);
        return (
          <div className={s.stack}>
            <Money value={ekKazanc(h)} />
            {parts.length > 0 && <small>{parts.join(' + ')}</small>}
          </div>
        );
      }
      case 'brut':
        return <Money value={h.brut_toplam} dash={false} strong />;
      case 'avans': {
        const gelecek = h.gelecek_avans_toplam || 0;
        return (
          <div className={s.stack}>
            <Money value={h.avans} tone="neg" />
            {gelecek > 0 && (
              <button type="button" className={s.microLink} onClick={() => void openAvans(h, 'kayitli')}>
                Gelecek {fmtPara(gelecek)}
              </button>
            )}
          </div>
        );
      }
      case 'kesinti':
        return <Money value={h.kesintiler} tone="neg" />;
      case 'net':
        return <Money value={h.net_hakedis} dash={false} strong tone={h.net_hakedis < 0 ? 'neg' : undefined} />;
      case 'odeme': {
        const od = odemeDurumu(h);
        if (od === 'ODENDI') {
          return (
            <div className={s.stack}>
              <Money value={odenen(h)} tone="pos" dash={false} />
              <small className={s.payOk}>Ödendi · {fmtTarihKisa(h.odeme_tarihi)}</small>
            </div>
          );
        }
        if (od === 'BEKLIYOR') {
          return (
            <div className={s.stack}>
              <Money value={kalan(h)} tone="warn" dash={false} />
              <small>kalan</small>
            </div>
          );
        }
        return (
          <div className={s.stack}>
            <span className={s.dash} aria-label="yok">—</span>
            <small>{ODEME_LABEL[od]}</small>
          </div>
        );
      }
      case 'devreden':
        return (h.devreden_tutar || 0) > 0 ? (
          <div className={s.stack}>
            <Money value={h.devreden_tutar || 0} tone="warn" />
            <small>{h.devreden_adet} dönem</small>
          </div>
        ) : <span className={s.dash} aria-label="yok">—</span>;
      case 'durum':
        return (
          <div className={s.statusCell}>
            <span className={s.stagePill} data-stage={h.durum}>{STAGE_LABEL[h.durum]}</span>
            {h.durum === 'ODENDI' && !h.finans_gider_id && h.net_hakedis > 0 && (
              <span className={s.payState} data-pay="BEKLIYOR">Finans kaydı yok</span>
            )}
          </div>
        );
      default:
        return null;
    }
  }

  function totalCell(t: Totals, c: ColumnDef) {
    if (c.key === 'odeme') {
      return (
        <div className={s.stack}>
          <span className={s.footPair}><small>ödenen</small><Money value={t.odenen} tone="pos" dash={false} /></span>
          <span className={s.footPair}><small>kalan</small><Money value={t.kalan} tone="warn" dash={false} /></span>
        </div>
      );
    }
    const v = totalFor(t, c.key);
    if (v === null) return null;
    const tone = c.key === 'avans' || c.key === 'kesinti' ? 'neg' : c.key === 'devreden' ? 'warn' : undefined;
    return <Money value={v} tone={tone} strong={c.key === 'net' || c.key === 'brut'} />;
  }

  // ── Görünüm parçaları ──
  const periodLabel = `${AY_ADLARI[ay]} ${yil}`;
  const noSube = initialized && (!activeKurum?.id || !activeSube?.id);
  const firstLoad = loading && hakedisler.length === 0;

  const header = (
    <header className={s.head}>
      <div className={s.headMain}>
        <div className={s.titleBlock}>
          <span className={s.titleIcon} aria-hidden><Wallet size={20} /></span>
          <div>
            <h1 className={s.title}>Maaş Bordrosu</h1>
            <p className={s.subtitle}>
              {[activeSube?.ad, yearLabel ? `${yearLabel} eğitim yılı` : null].filter(Boolean).join(' · ') || 'Aylık hakediş ve ödeme defteri'}
            </p>
          </div>
        </div>

        <div
          className={s.period}
          ref={pickerRef}
          onBlur={(e) => {
            // Tab ile dönem seçiciden çıkılınca açılır pencere kapanır.
            if (pickerOpen && !e.currentTarget.contains(e.relatedTarget as Node | null)) setPickerOpen(false);
          }}
        >
          <button type="button" className={s.periodStep} aria-label="Önceki ay" onClick={() => shift(-1)}>
            <ChevronLeft size={16} aria-hidden />
          </button>
          <button
            type="button"
            ref={pickerTriggerRef}
            className={s.periodTrigger}
            aria-expanded={pickerOpen}
            aria-haspopup="dialog"
            onClick={() => { setPickerYear(yil); setPickerOpen((v) => !v); }}
          >
            <small>Dönem</small>
            <span>{periodLabel}</span>
            <ChevronDown size={14} aria-hidden />
          </button>
          <button type="button" className={s.periodStep} aria-label="Sonraki ay" onClick={() => shift(1)}>
            <ChevronRight size={16} aria-hidden />
          </button>
          {pickerOpen && (
            <div className={s.popover} role="dialog" aria-label="Dönem seç" ref={pickerPopRef}>
              <div className={s.popYear}>
                <button type="button" aria-label="Önceki yıl" onClick={() => setPickerYear((y) => y - 1)}><ChevronLeft size={15} /></button>
                <strong>{pickerYear}</strong>
                <button type="button" aria-label="Sonraki yıl" onClick={() => setPickerYear((y) => y + 1)}><ChevronRight size={15} /></button>
              </div>
              <div className={s.popMonths}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={pickerYear === yil && m === ay}
                    onClick={() => choosePeriod(pickerYear, m)}
                  >
                    {AY_KISA[m]}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={s.popToday}
                onClick={() => choosePeriod(now.getFullYear(), now.getMonth() + 1)}
              >
                Bu aya dön
              </button>
            </div>
          )}
        </div>

        <div className={s.headActions}>
          <button
            type="button"
            className={s.btnGhost}
            disabled={busy || avansCandidates.length === 0}
            title={avansCandidates.length === 0 ? 'Avans verilecek aktif bordro bulunamadı' : undefined}
            onClick={() => { if (avansCandidates[0]) void openAvans(avansCandidates[0], 'yeni', true); }}
          >
            <Plus size={15} aria-hidden /> <span>Avans ver</span>
          </button>
          <button type="button" className={s.btnSoft} disabled={recalcBusy || noSube} onClick={() => void handleRecalc()}>
            <RefreshCw size={15} aria-hidden className={recalcBusy ? s.spin : undefined} />
            <span>{recalcBusy ? 'Hesaplanıyor…' : 'Yeniden hesapla'}</span>
          </button>
          <div className={s.menuWrap} ref={exportRef}>
            <button
              type="button"
              className={s.btnPrimary}
              disabled={Boolean(exportBusy) || noSube}
              aria-expanded={exportOpen}
              aria-haspopup="menu"
              onClick={() => setExportOpen((v) => !v)}
            >
              <Download size={15} aria-hidden />
              <span>{exportBusy ? 'Hazırlanıyor…' : 'Dışa aktar'}</span>
              <ChevronDown size={13} aria-hidden />
            </button>
            {exportOpen && (
              <div className={s.menu} role="menu">
                <button type="button" role="menuitem" onClick={() => void runExport('liste')}>
                  <FileSpreadsheet size={15} aria-hidden />
                  <span><b>Bordro listesi (Excel)</b><small>Tüm kalemler, ödenen/kalan ve durumlar</small></span>
                </button>
                <button type="button" role="menuitem" onClick={() => void runExport('pdf')}>
                  <FileDown size={15} aria-hidden />
                  <span><b>Toplu bordro fişleri (PDF)</b><small>Dönemin tüm bordro fişleri</small></span>
                </button>
                <button type="button" role="menuitem" onClick={() => void runExport('eft')}>
                  <Landmark size={15} aria-hidden />
                  <span><b>Banka EFT listesi (Excel)</b><small>Pozitif netli bordrolar ve IBAN’lar</small></span>
                </button>
                <button type="button" role="menuitem" onClick={() => void runExport('iban')}>
                  <FileSpreadsheet size={15} aria-hidden />
                  <span><b>IBAN rehberi (Excel)</b><small>Aktif personelin IBAN listesi</small></span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <nav className={s.tabs} aria-label="Personel sözleşme ve bordro sayfaları">
        <Link href={BASE_PATH} className={s.tab}><FileText size={14} aria-hidden /> Sözleşmeler</Link>
        <span className={s.tab} data-active="true" aria-current="page"><Wallet size={14} aria-hidden /> Maaş Bordrosu</span>
        <Link href={`${BASE_PATH}/odeme-onay?yil=${yil}&ay=${ay}`} className={s.tab}><CheckCircle2 size={14} aria-hidden /> Ödeme Onay</Link>
        <Link href={`${BASE_PATH}/rapor`} className={s.tab}><BarChart3 size={14} aria-hidden /> Maliyet Raporu</Link>
      </nav>
    </header>
  );

  const balance = (
    <section className={s.balance} aria-label={`${periodLabel} bordro bilançosu`} aria-busy={firstLoad}>
      <div className={s.equation}>
        <div className={s.term}>
          <span className={s.termLabel}>Toplam hakediş</span>
          <strong className={s.termValue}>{firstLoad ? <span className={s.skel} /> : fmtPara(periodTotals.brut)}</strong>
          <span className={s.termSub}>
            {periodTotals.adet} bordro
            {brutDelta && <em data-dir={brutDelta.dir} title="Önceki aya göre">{brutDelta.text}</em>}
          </span>
        </div>
        <span className={s.op} aria-hidden>−</span>
        <div className={s.term}>
          <span className={s.termLabel}>Avans</span>
          <strong className={s.termValue} data-tone="neg">{firstLoad ? <span className={s.skel} /> : fmtPara(periodTotals.avans)}</strong>
          <span className={s.termSub}>bu aya mahsup</span>
        </div>
        <span className={s.op} aria-hidden>−</span>
        <div className={s.term}>
          <span className={s.termLabel}>Kesinti</span>
          <strong className={s.termValue} data-tone="neg">{firstLoad ? <span className={s.skel} /> : fmtPara(periodTotals.kesinti)}</strong>
          <span className={s.termSub}>elle girilen</span>
        </div>
        <span className={s.op} aria-hidden>=</span>
        <div className={`${s.term} ${s.termNet}`}>
          <span className={s.termLabel}>Net ödenecek</span>
          <strong className={s.termValue}>{firstLoad ? <span className={s.skel} /> : fmtPara(periodTotals.net)}</strong>
          <span className={s.termSub}>
            {netDelta ? <><em data-dir={netDelta.dir}>{netDelta.text}</em> geçen aya göre</> : 'dönem toplamı'}
          </span>
        </div>
      </div>

      <div className={s.settle}>
        <div className={s.settleNums}>
          <div>
            <span>Ödenen</span>
            <strong data-tone="pos">{fmtPara(periodTotals.odenen)}</strong>
          </div>
          <div>
            <span>Kalan</span>
            <strong data-tone="warn">{fmtPara(periodTotals.kalan)}</strong>
          </div>
          {periodTotals.devreden > 0 || (kontrol?.kontroller.find((k) => k.kod === 'ONCEKI_DONEM_ACIK')?.tutar ?? 0) > 0 ? (
            <div>
              <span>Önceki dönem açık</span>
              <strong data-tone="warn">
                {fmtPara(kontrol?.kontroller.find((k) => k.kod === 'ONCEKI_DONEM_ACIK')?.tutar ?? periodTotals.devreden)}
              </strong>
            </div>
          ) : null}
        </div>
        <div
          className={s.settleBar}
          role="img"
          aria-label={`Netin yüzde ${Math.round(paidPct)} ödendi, yüzde ${Math.round(approvedPct)} onaylı bekliyor`}
        >
          <span data-part="paid" style={{ width: `${paidPct}%` }} />
          <span data-part="approved" style={{ width: `${approvedPct}%` }} />
        </div>
      </div>

      <div className={s.flow} role="group" aria-label="Bordro aşamaları">
        {(['HESAPLANDI', 'ONAYLANDI', 'ODENDI'] as HakedisDurumu[]).map((st, idx) => (
          <div key={st} className={s.flowStep} data-stage={st} data-active={stage === st}>
            <button
              type="button"
              className={s.flowMain}
              aria-pressed={stage === st}
              onClick={() => setStage((p) => (p === st ? '' : st))}
            >
              <span className={s.flowIdx} aria-hidden>{idx + 1}</span>
              <span className={s.flowText}>
                <b>{STAGE_LABEL[st]}</b>
                <small>{stageStats[st].adet} bordro · {fmtPara(stageStats[st].net)}</small>
              </span>
            </button>
            {st === 'HESAPLANDI' && readyToApprove.length > 0 && (
              <button
                type="button"
                className={s.flowCta}
                disabled={busy}
                onClick={() => handleOnayla(
                  readyToApprove.map((h) => h.id),
                  blockedCount > 0 ? `Engelli veya tek tek incelenmesi gereken ${blockedCount} bordro bu işleme dahil edilmedi.` : undefined,
                )}
              >
                {readyToApprove.length} hazırı onayla
              </button>
            )}
            {st === 'ONAYLANDI' && approvedRows.length > 0 && (
              <button type="button" className={s.flowCta} disabled={busy} onClick={() => setOdemeIds(approvedRows.map((h) => h.id))}>
                {approvedRows.length} ödemeyi kaydet
              </button>
            )}
            {st === 'ODENDI' && stageStats.ODENDI.adet > 0 && stageStats.ODENDI.adet === activeRows.length && (
              <span className={s.flowDone}><CheckCircle2 size={13} aria-hidden /> Dönem kapandı</span>
            )}
          </div>
        ))}
      </div>
    </section>
  );

  const toolbar = (
    <div className={s.toolbar}>
      <label className={s.search}>
        <Search size={15} aria-hidden />
        <input
          value={arama}
          onChange={(e) => setArama(e.target.value)}
          placeholder="Personel, branş veya görev ara"
          aria-label="Personel, branş veya görev ara"
        />
        {arama && (
          <button type="button" aria-label="Aramayı temizle" onClick={() => setArama('')}><X size={14} aria-hidden /></button>
        )}
      </label>

      <div className={s.filterRow} role="group" aria-label="Filtreler">
        <div className={s.segment} role="group" aria-label="Ödeme durumu">
          {([['', 'Tümü'], ['BEKLIYOR', 'Ödenmedi'], ['ODENDI', 'Ödendi']] as [PayFilter, string][]).map(([v, l]) => (
            <button key={v || 'all'} type="button" aria-pressed={payFilter === v} onClick={() => setPayFilter(v)}>{l}</button>
          ))}
        </div>
        <div className={s.auraWrap}>
          <AuraSelect
            size="sm"
            value={modelFilter}
            ariaLabel="Çalışma modeli"
            onChange={(v) => setModelFilter(v as ModelFilter)}
            options={[
              { value: '', label: 'Tüm modeller' },
              { value: 'TAM_ZAMANLI', label: 'Sabit maaşlı' },
              { value: 'DERS_UCRETLI', label: 'Ders ücretli' },
              { value: 'KARMA', label: 'Karma' },
            ]}
          />
        </div>
        <button type="button" className={s.chip} aria-pressed={onlyIssues} onClick={() => setOnlyIssues((v) => !v)}>
          Yalnız sorunlu
          {kontrol && issueRowCount > 0 && <b>{issueRowCount}</b>}
        </button>
        {stageStats.IPTAL.adet > 0 && (
          <button type="button" className={s.chip} aria-pressed={stage === 'IPTAL'} onClick={() => setStage((p) => (p === 'IPTAL' ? '' : 'IPTAL'))}>
            İptal <b>{stageStats.IPTAL.adet}</b>
          </button>
        )}
        {checkFilter && (
          <span className={s.activeFilter}>
            {checkFilter.baslik}
            <button type="button" aria-label="Kontrol filtresini kaldır" onClick={() => setCheckFilter(null)}><X size={12} aria-hidden /></button>
          </span>
        )}
        {filtersActive && (
          <button type="button" className={s.linkBtn} onClick={clearFilters}>Filtreleri temizle</button>
        )}
      </div>

      {!narrow && (
        <div className={s.viewTools}>
          <button
            type="button"
            className={s.iconBtn}
            aria-label={prefs.density === 'compact' ? 'Rahat görünüm' : 'Sıkı görünüm'}
            title={prefs.density === 'compact' ? 'Rahat görünüm' : 'Sıkı görünüm'}
            onClick={() => setPrefs({ ...prefs, density: prefs.density === 'compact' ? 'comfortable' : 'compact' })}
          >
            <Rows3 size={16} aria-hidden />
          </button>
          <div className={s.menuWrap} ref={columnsRef}>
            <button
              type="button"
              className={s.iconBtn}
              aria-label="Sütunları seç"
              title="Sütunları seç"
              aria-expanded={columnsOpen}
              onClick={() => setColumnsOpen((v) => !v)}
            >
              <Columns3 size={16} aria-hidden />
            </button>
            {columnsOpen && (
              <div className={`${s.menu} ${s.columnsMenu}`} role="dialog" aria-label="Görünen sütunlar">
                <p className={s.menuTitle}>Görünen sütunlar</p>
                {(Object.keys(COLUMN_GROUP_LABEL) as ColumnGroup[]).map((g) => (
                  <fieldset key={g}>
                    <legend>{COLUMN_GROUP_LABEL[g]}</legend>
                    {COLUMNS.filter((c) => c.group === g).map((c) => (
                      <label key={c.key} title={c.hint}>
                        <input
                          type="checkbox"
                          checked={!prefs.hidden.includes(c.key)}
                          disabled={c.key === 'net'}
                          onChange={() => toggleColumn(c.key)}
                        />
                        <span>{c.label}</span>
                        {prefs.hideEmpty && emptyColumns.has(c.key) && <small>bu dönem boş</small>}
                      </label>
                    ))}
                  </fieldset>
                ))}
                <label className={s.columnsToggle}>
                  <input
                    type="checkbox"
                    checked={prefs.hideEmpty}
                    onChange={() => setPrefs({ ...prefs, hideEmpty: !prefs.hideEmpty })}
                  />
                  <span>Bu dönem boş olan sütunları gizle</span>
                </label>
                <button type="button" className={s.linkBtn} onClick={() => setPrefs({ ...prefs, hidden: [], hideEmpty: false })}>Tümünü göster</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );

  function emptyState() {
    if (noSube) {
      return (
        <div className={s.empty}>
          <Wallet size={28} aria-hidden />
          <h2>Şube seçin</h2>
          <p>Bordrolar şube bazında tutulur. Üst menüden kurum ve şube seçtiğinizde dönem bordrosu açılır.</p>
        </div>
      );
    }
    if (loadError) {
      return (
        <div className={s.empty} data-tone="error" role="alert">
          <h2>Bordro yüklenemedi</h2>
          <p>{loadError}</p>
          <button type="button" className={s.btnSoft} onClick={() => void refreshAll()}>
            <RefreshCw size={14} aria-hidden /> Tekrar dene
          </button>
        </div>
      );
    }
    if (hakedisler.length === 0) {
      const eksik = kontrol?.kontroller.find((k) => k.kod === 'BORDRO_EKSIK')?.adet ?? 0;
      return (
        <div className={s.empty}>
          <FileSpreadsheet size={28} aria-hidden />
          <h2>{periodLabel} için bordro yok</h2>
          <p>
            {eksik > 0
              ? `${eksik} personelin bu dönemde aktif sözleşmesi var. Bordrolar sözleşme, yoklama ve avans kayıtlarından hesaplanır.`
              : 'Bu dönemde aktif sözleşme bulunamadı. Sözleşmeler ekranından personel sözleşmelerini kontrol edin.'}
          </p>
          <div className={s.emptyActions}>
            <button type="button" className={s.btnPrimary} disabled={recalcBusy} onClick={() => void handleRecalc()}>
              <RefreshCw size={15} aria-hidden className={recalcBusy ? s.spin : undefined} />
              {recalcBusy ? 'Hesaplanıyor…' : 'Bordroları hesapla'}
            </button>
            <Link href={BASE_PATH} className={s.btnGhost}>Sözleşmelere git</Link>
          </div>
        </div>
      );
    }
    return (
      <div className={s.empty}>
        <Search size={24} aria-hidden />
        <h2>Filtreye uyan bordro yok</h2>
        <p>{hakedisler.length} bordronun hiçbiri seçili filtrelerle eşleşmiyor.</p>
        <button type="button" className={s.btnSoft} onClick={clearFilters}>Filtreleri temizle</button>
      </div>
    );
  }

  const skeletonRows = (
    <div className={s.skeletonTable} aria-busy="true" aria-label="Bordrolar yükleniyor">
      {Array.from({ length: 6 }, (_, i) => <span key={i} />)}
    </div>
  );

  const sortIcon = (key: SortState['key']) => (
    <ArrowDownUp size={12} aria-hidden className={s.sortIcon} data-active={sort.key === key} data-dir={sort.key === key ? sort.dir : undefined} />
  );

  const table = (
    <div
      className={s.tableShell}
      data-density={prefs.density}
      data-more-left={scrollEdge.left || undefined}
      data-more-right={scrollEdge.right || undefined}
    >
      <div
        ref={tableScrollRef}
        className={s.tableScroll}
        tabIndex={0}
        aria-label={`${periodLabel} bordro defteri, yatay kaydırılabilir`}
        onScroll={(e) => updateScrollEdge(e.currentTarget)}
      >
        <table className={s.table}>
          <caption className="sr-only">{periodLabel} maaş bordrosu — {gorunen.length} personel</caption>
          <thead>
            <tr className={s.groupRow}>
              <th className={s.stickyLeft} colSpan={1} scope="colgroup"><span className="sr-only">Personel</span></th>
              {groupSpans.map((g, i) => (
                <th key={`${g.group}-${i}`} colSpan={g.span} scope="colgroup" data-group={g.group}>
                  {COLUMN_GROUP_LABEL[g.group]}{g.group !== 'durum' ? ' · ₺' : ''}
                </th>
              ))}
              <th className={s.stickyRight} scope="colgroup"><span className="sr-only">İşlem</span></th>
            </tr>
            <tr>
              <th className={`${s.stickyLeft} ${s.thPerson}`} scope="col" aria-sort={sort.key === 'personel' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                <div className={s.thPersonInner}>
                  <input
                    type="checkbox"
                    className={s.check}
                    checked={allSelected}
                    ref={(el) => { if (el) el.indeterminate = someSelected; }}
                    onChange={toggleAll}
                    aria-label="Görünen tüm bordroları seç"
                  />
                  <button type="button" className={s.sortBtn} onClick={() => toggleSort('personel')}>
                    Personel <small>({gorunen.length})</small> {sortIcon('personel')}
                  </button>
                </div>
              </th>
              {visibleColumns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={c.numeric ? s.num : undefined}
                  data-group={c.group}
                  data-key={c.key}
                  aria-sort={sort.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                >
                  <button type="button" className={s.sortBtn} title={c.hint} onClick={() => toggleSort(c.key)}>
                    {c.short || c.label} {sortIcon(c.key)}
                  </button>
                </th>
              ))}
              <th className={`${s.stickyRight} ${s.thAction}`} scope="col">İşlem</th>
            </tr>
          </thead>
          <tbody>
            {gorunen.map((h) => {
              const rowBulgu = visibleBulguOf(h.id);
              const isOpen = expanded.has(h.id);
              const selected = selectedIds.has(h.id);
              return (
                <React.Fragment key={h.id}>
                  <tr className={s.row} data-selected={selected || undefined} data-open={isOpen || undefined} data-stage={h.durum}>
                    <th scope="row" className={`${s.stickyLeft} ${s.tdPerson}`}>
                      <div className={s.tdPersonInner}>
                        <input
                          type="checkbox"
                          className={s.check}
                          checked={selected}
                          disabled={h.durum === 'IPTAL'}
                          onChange={() => toggleSelect(h.id)}
                          aria-label={`${h.personel_ad} seç`}
                        />
                        {personCell(h, rowBulgu)}
                      </div>
                    </th>
                    {visibleColumns.map((c) => (
                      <td key={c.key} className={c.numeric ? s.num : undefined} data-key={c.key}>{cell(h, c.key)}</td>
                    ))}
                    <td className={`${s.stickyRight} ${s.tdAction}`}>
                      <div className={s.actions}>
                        {primaryAction(h)}
                        <RowActionMenu label={`${h.personel_ad} işlemleri`} items={rowMenu(h)} />
                      </div>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className={s.detailRow} id={`bordro-detay-${h.id}`}>
                      <td colSpan={visibleColumns.length + 2}>
                        <div className={s.detailSticky}>
                          <BordroSatirDetay h={h} bulgular={rowBulgu} returnYil={yil} returnAy={ay} onOpenDrawer={() => openDetail(h)} />
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className={s.stickyLeft}>
                {filtersActive ? `Görünen ${viewTotals.adet} bordro` : `Dönem toplamı · ${viewTotals.adet} bordro`}
              </th>
              {visibleColumns.map((c) => (
                <td key={c.key} className={c.numeric ? s.num : undefined}>{totalCell(viewTotals, c)}</td>
              ))}
              <td className={s.stickyRight} />
            </tr>
            {filtersActive && (
              <tr className={s.footMuted}>
                <th scope="row" className={s.stickyLeft}>Dönem toplamı · {periodTotals.adet} bordro</th>
                {visibleColumns.map((c) => (
                  <td key={c.key} className={c.numeric ? s.num : undefined}>{totalCell(periodTotals, c)}</td>
                ))}
                <td className={s.stickyRight} />
              </tr>
            )}
          </tfoot>
        </table>
      </div>
    </div>
  );

  const cards = (
    <div className={s.cards}>
      <div className={s.cardsHead}>
        <label>
          <input type="checkbox" className={s.check} checked={allSelected} onChange={toggleAll} aria-label="Görünen tüm bordroları seç" />
          <span>{gorunen.length} personel</span>
        </label>
        <div className={s.auraWrap}>
          <AuraSelect
            size="sm"
            value={`${sort.key}:${sort.dir}`}
            ariaLabel="Sırala"
            onChange={(v) => {
              const [key, dir] = v.split(':') as [SortState['key'], SortState['dir']];
              setSort({ key, dir });
            }}
            options={[
              { value: 'personel:asc', label: 'Ada göre (A→Z)' },
              { value: 'net:desc', label: 'Net (yüksek→düşük)' },
              { value: 'odeme:desc', label: 'Kalan (yüksek→düşük)' },
              { value: 'brut:desc', label: 'Hakediş (yüksek→düşük)' },
              { value: 'durum:asc', label: 'Aşamaya göre' },
            ]}
          />
        </div>
      </div>
      {gorunen.map((h) => {
        const rowBulgu = visibleBulguOf(h.id);
        const sev = worstSeverity(rowBulgu);
        const isOpen = expanded.has(h.id);
        const od = odemeDurumu(h);
        const dus = h.avans + h.kesintiler;
        return (
          <article key={h.id} className={s.card} data-selected={selectedIds.has(h.id) || undefined} data-stage={h.durum}>
            <div className={s.cardTop}>
              <input
                type="checkbox"
                className={s.check}
                checked={selectedIds.has(h.id)}
                disabled={h.durum === 'IPTAL'}
                onChange={() => toggleSelect(h.id)}
                aria-label={`${h.personel_ad} seç`}
              />
              <span className={s.avatar} aria-hidden data-sev={sev || undefined}>{initials(h.personel_ad)}</span>
              <div className={s.personText}>
                <button type="button" className={s.personName} onClick={() => openDetail(h)}>{h.personel_ad}</button>
                <span className={s.personMeta}>
                  <span className={s.modelTag} data-model={h.sozlesme_turu}>{MODEL_KISA[h.sozlesme_turu]}</span>
                  {(h.brans || h.gorev) && <span className={s.personRole}>{[h.brans, h.gorev].filter(Boolean).join(' · ')}</span>}
                </span>
              </div>
              <span className={s.stagePill} data-stage={h.durum}>{STAGE_LABEL[h.durum]}</span>
            </div>

            <div className={s.cardMoney}>
              <div className={s.cardNet}>
                <span>Net ödenecek</span>
                <strong data-negative={h.net_hakedis < 0 || undefined}>{fmtKurus(h.net_hakedis)}</strong>
                <span className={s.payState} data-pay={od}>
                  {od === 'BEKLIYOR' ? `Kalan ${fmtKurus(kalan(h))}` : od === 'ODENDI' ? `Ödendi · ${fmtTarihKisa(h.odeme_tarihi)}` : ODEME_LABEL[od]}
                </span>
              </div>
              <dl className={s.cardGrid}>
                <div><dt>Hakediş</dt><dd>{fmtKurus(h.brut_toplam)}</dd></div>
                <div><dt>Düşülen</dt><dd data-tone={dus > 0 ? 'neg' : undefined}>{dus > 0 ? `−${fmtKurus(dus)}` : '—'}</dd></div>
                {(h.devreden_tutar || 0) > 0 && (
                  <div><dt>Önceki açık</dt><dd data-tone="warn">{fmtKurus(h.devreden_tutar || 0)}</dd></div>
                )}
              </dl>
            </div>

            {(sev || h.eksik_iban) && (
              <div className={s.cardFlags}>
                {rowBulgu.slice(0, 2).map((b) => (
                  <span key={`${b.kod}-${b.detay}`} className={s.flag} data-sev={b.seviye}>{b.baslik}</span>
                ))}
                {rowBulgu.length > 2 && <span className={s.flag} data-sev="bilgi">+{rowBulgu.length - 2}</span>}
                {h.eksik_iban && h.durum !== 'ODENDI' && h.net_hakedis > 0 && !mutedSet.has('IBAN_EKSIK') && !rowBulgu.some((b) => b.kod === 'IBAN_EKSIK') && (
                  <span className={s.flag} data-sev="uyari">IBAN yok</span>
                )}
              </div>
            )}

            <div className={s.cardActions}>
              {primaryAction(h)}
              <button
                type="button"
                className={s.rowBtn}
                data-kind="ghost"
                aria-expanded={isOpen}
                aria-controls={`bordro-kart-${h.id}`}
                onClick={() => toggleExpand(h.id)}
              >
                {isOpen ? 'Dökümü gizle' : 'Döküm'}
              </button>
              <RowActionMenu label={`${h.personel_ad} işlemleri`} items={rowMenu(h)} />
            </div>

            {isOpen && (
              <div id={`bordro-kart-${h.id}`} className={s.cardDetail}>
                <BordroSatirDetay h={h} bulgular={rowBulgu} returnYil={yil} returnAy={ay} onOpenDrawer={() => openDetail(h)} />
              </div>
            )}
          </article>
        );
      })}
    </div>
  );

  const showList = !noSube && !loadError && !firstLoad && gorunen.length > 0;

  return (
    <div className={`${s.page} prs-page`} data-has-dock={selectedIds.size > 0 || undefined}>
      {toast && (
        <div className={s.toast} data-type={toast.type} role={toast.type === 'err' ? 'alert' : 'status'}>
          <span>{toast.msg}</span>
          <button type="button" aria-label="Bildirimi kapat" onClick={() => setToast(null)}><X size={14} aria-hidden /></button>
        </div>
      )}

      {header}
      {!noSube && balance}
      {!noSube && (
        <KontrolMasasi
          sonuc={kontrol}
          loading={kontrolLoading}
          error={kontrolError}
          busy={recalcBusy || transferBusy || busy}
          activeKod={checkFilter?.kod ?? null}
          mutedCodes={mutedCodes}
          onToggleMute={handleToggleMuteCheck}
          onUnmuteAll={unmuteAll}
          onAction={onKontrolAction}
          onRetry={() => void loadKontroller()}
        />
      )}
      {!noSube && hakedisler.length > 0 && toolbar}

      {firstLoad && !noSube ? skeletonRows : showList ? (narrow ? cards : table) : emptyState()}
      {loading && !firstLoad && <div className={s.refreshing} role="status">Güncelleniyor…</div>}

      {selectedIds.size > 0 && (
        <div className={s.dock} role="region" aria-label="Toplu bordro işlemleri">
          <div className={s.dockInfo}>
            <strong>{selectedIds.size} bordro seçili</strong>
            <span>Net {fmtPara(seciliTotals.net)} · Kalan {fmtPara(seciliTotals.kalan)}</span>
          </div>
          <div className={s.dockActions}>
            {seciliHesap.length > 0 && (
              <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => handleOnayla(seciliHesap.map((h) => h.id))}>
                <CheckCircle2 size={14} aria-hidden /> Onayla ({seciliHesap.length})
              </button>
            )}
            {seciliOnay.length > 0 && (
              <>
                <button type="button" className={s.btnPay} disabled={busy} onClick={() => setOdemeIds(seciliOnay.map((h) => h.id))}>
                  <Banknote size={14} aria-hidden /> Ödeme kaydet ({seciliOnay.length})
                </button>
                <button
                  type="button"
                  className={s.btnGhost}
                  disabled={busy || seciliOnay.every((h) => Boolean(h.finans_gider_id))}
                  onClick={() => handleOnayGeriAl(seciliOnay.filter((h) => !h.finans_gider_id).map((h) => h.id))}
                >
                  <Undo2 size={14} aria-hidden /> Onayı geri al
                </button>
              </>
            )}
            <button type="button" className={s.btnGhost} disabled={Boolean(exportBusy)} onClick={() => void runExport('liste', Array.from(selectedIds))}>
              <FileSpreadsheet size={14} aria-hidden /> Excel
            </button>
            <button type="button" className={s.btnGhost} disabled={Boolean(exportBusy)} onClick={() => void runExport('eft', Array.from(selectedIds))}>
              <Landmark size={14} aria-hidden /> EFT
            </button>
            <button type="button" className={s.iconBtn} aria-label="Seçimi temizle" onClick={() => setSelectedIds(new Set())}>
              <X size={16} aria-hidden />
            </button>
          </div>
        </div>
      )}

      {detailItem && (
        <BordroDetailDrawer
          h={detailItem}
          returnYil={yil}
          returnAy={ay}
          busy={busy}
          finansWrite={finansWrite}
          bulgular={bulguOf(detailItem.id)}
          ozelRows={ozelDetayRows}
          ozelLoading={ozelDetayLoading}
          ozelError={ozelError}
          ozelUndoBusy={ozelUndoBusy}
          pdfBusy={pdfRowBusyId === detailItem.id}
          transferBusy={transferBusy}
          onClose={() => setDetailId(null)}
          onEdit={() => setEditItem(detailItem)}
          onOpenAvans={() => void openAvans(detailItem)}
          onOnayla={() => handleOnayla([detailItem.id])}
          onOnayGeriAl={() => handleOnayGeriAl([detailItem.id])}
          onOdeme={() => setOdemeIds([detailItem.id])}
          onOdemeIptal={() => handleOdemeIptal(detailItem)}
          onDownloadPdf={() => void handlePdfTekil(detailItem.id)}
          onTransferOzel={() => void handleTransferOzel(detailItem.personel_id)}
          onUndoOzel={() => handleUndoOzel(detailItem)}
          onRetryOzel={() => void loadOzelForRow(detailItem.id)}
        />
      )}

      {editItem && (
        <EditSheet
          key={editItem.id}
          h={editItem}
          busy={busy}
          onClose={() => setEditItem(null)}
          onSave={(data) => handleSave(editItem.id, data)}
          onDelete={() => handleDelete(editItem)}
        />
      )}

      <BordroOdemeModal
        open={Boolean(odemeIds && odemeIds.length > 0)}
        hakedisler={odemeHakedisler}
        subeId={activeSube?.id}
        onClose={() => setOdemeIds(null)}
        onSuccess={(msg) => {
          showToast('ok', msg);
          setOdemeIds(null);
          setSelectedIds(new Set());
          void refreshAll();
        }}
      />

      {avansOpen && avansHakedis && (
        <AvansDrawer
          key={avansHakedis.id}
          h={avansHakedis}
          candidates={avansFromHeader ? avansCandidates : undefined}
          onSelectHakedis={avansFromHeader ? (next) => void openAvans(next, avansTab, true) : undefined}
          initialTab={avansTab}
          rows={avanslar}
          loading={avansLoading}
          actionError={avansError}
          onClearError={() => setAvansError(null)}
          canFinansCancel={finansWrite}
          subeId={activeSube?.id}
          onClose={() => { setAvansError(null); setAvansOpen(false); setAvansFromHeader(false); }}
          onSave={handleAvansEkle}
          onMoveAvans={handleAvansTasi}
          onDelete={handleAvansSil}
        />
      )}

      <PersonelConfirmModal
        open={confirmState !== null}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel || 'Onayla'}
        variant={confirmState?.variant || 'primary'}
        loading={confirmBusy}
        onConfirm={async () => {
          if (!confirmState || confirmBusy) return;
          setConfirmBusy(true);
          try {
            await confirmState.action();
          } finally {
            setConfirmBusy(false);
            setConfirmState(null);
          }
        }}
        onCancel={() => {
          if (!confirmBusy) setConfirmState(null);
        }}
      />
    </div>
  );
}
