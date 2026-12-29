'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  bordroAktar,
  bulkApproveHakedis,
  bulkRecalculateHakedis,
  changeHakedisDecision,
  downloadHakedisReport,
  fetchEffectiveUcretRules,
  fetchHakedisPage,
  previewHakedisTransfer,
  recalculateHakedis,
  resolveDersLabel,
  seedUcretKurallari,
  type BirebirHakedis,
  type BulkRecalculateResult,
  type HakedisTransferPreview,
} from '@/lib/ozel-ders-api';
import { useKurum } from '@/lib/contexts/KurumContext';
import { useDersDisplayPref } from './useDersDisplayPref';
import { useOzelDersToast } from './OzelDersToast';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  AppModal,
  Badge,
  Drawer,
  EmptyState,
  Segmented,
  avatarGradient,
  hakedisDurumTone,
  initials,
} from './ozelDersUi';
import {
  IconAlertTriangle,
  IconCheckCircle,
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconDownload,
  IconRefresh,
  IconSearch,
  IconWallet,
} from './icons';
import './ozel-ders.css';

const statusOptions = [
  ['', 'Tüm durumlar'],
  ['INCELEME', 'İnceleme gerekli'],
  ['TASLAK', 'Taslak'],
  ['ONAYLANDI', 'Onaylandı'],
  ['BORDOYA_ISLENDI', 'Bordroya işlendi'],
  ['UCRETSIZ', 'Ücretsiz'],
  ['IPTAL', 'İptal'],
] as const;

const pageSize = 25;
const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const unitNames: Record<string, string> = { SAAT_BASI: 'saat', DERS_BASI: 'ders' };
const ruleNames: Record<string, string> = {
  MESAI_DISI_SADECE: 'Sadece mesai dışında',
  HER_ZAMAN: 'Her zaman',
  HICBIR_ZAMAN: 'Ücretsiz',
};

type Dialog =
  | { type: 'cancel' | 'undo' | 'restore' | 'recalculate'; row: BirebirHakedis }
  | { type: 'rules'; rows: Awaited<ReturnType<typeof fetchEffectiveUcretRules>> }
  | { type: 'seed' }
  | { type: 'approve'; rows: BirebirHakedis[] }
  | { type: 'transfer'; preview: HakedisTransferPreview; teacher?: number }
  | { type: 'result'; failures: { row: BirebirHakedis; error: string }[] };

function distinctOptions(entries: [number | undefined, string][], allLabel: string) {
  const labels = new Map<number, string>();
  entries.forEach(([id, label]) => {
    if (id && label) labels.set(id, label);
  });
  const repeated = new Map<string, number>();
  labels.forEach((label) => repeated.set(label, (repeated.get(label) || 0) + 1));
  return [
    { value: '', label: allLabel },
    ...[...labels]
      .sort((a, b) => a[1].localeCompare(b[1], 'tr'))
      .map(([id, label]) => ({
        value: String(id),
        label: `${label}${(repeated.get(label) || 0) > 1 ? ` (#${id})` : ''}`,
      })),
  ];
}

function rowTitle(row: BirebirHakedis) {
  return `${row.ogretmen_ad} · ${row.ders_ad} · ${dayjs(row.tarih).format('DD.MM.YYYY')}`;
}

function sumMoney(rows: BirebirHakedis[]) {
  return rows.reduce((total, row) => total + Math.round(row.tutar * 100), 0) / 100;
}

export default function HakedisTakibiClient() {
  const { activeKurum, activeSube, activeEgitimYili, initialized } = useKurum();
  const contextKey = `${activeKurum?.id ?? ''}:${activeSube?.id ?? ''}:${activeEgitimYili?.id ?? ''}`;
  const ready = Boolean(initialized && activeKurum && activeSube);
  const { show, node: toastNode } = useOzelDersToast();
  const pathname = usePathname();
  const { useKisaAd, setUseKisaAd } = useDersDisplayPref();

  const uid = useId();
  const searchId = `${uid}-search`;
  const reasonId = `${uid}-reason`;

  const [period, setPeriod] = useState(() => dayjs().startOf('month'));
  const yil = period.year();
  const ay = period.month() + 1;
  const scope = `${contextKey}:${yil}:${ay}`;

  const [viewMode, setViewMode] = useState<'defter' | 'ogretmen'>('defter');
  const [forceUnpaginated, setForceUnpaginated] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchHakedisPage>> & { scope: string; requestKey: string }>();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [teacher, setTeacher] = useState('');
  const [student, setStudent] = useState('');
  const [lesson, setLesson] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [bulkRecalcBusy, setBulkRecalcBusy] = useState(false);
  const [bulkRecalcResult, setBulkRecalcResult] = useState<BulkRecalculateResult | null>(null);
  const [detailRow, setDetailRow] = useState<BirebirHakedis | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dialogError, setDialogError] = useState('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    setBulkRecalcResult(null);
  }, [scope]);

  const requestSequence = useRef(0);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const useUnpaginated = viewMode === 'ogretmen' && forceUnpaginated;
  const requestKey = JSON.stringify([scope, useUnpaginated ? 0 : page, status, query.trim(), teacher, student, lesson]);
  const latestRequest = useRef(requestKey);
  latestRequest.current = requestKey;
  const loaded = data?.scope === scope;
  const currentData = loaded && data.requestKey === requestKey;
  const pagination = loaded ? data.pagination : undefined;
  const rows = useMemo(() => (loaded ? data.rows : []), [loaded, data]);
  const caps = loaded ? data.capabilities : undefined;

  const load = useCallback(async () => {
    if (!ready || latestRequest.current !== requestKey) return;
    const sequence = ++requestSequence.current;
    setLoading(true);
    setLoadError('');
    setSelected([]);
    try {
      const payload = await fetchHakedisPage({
        yil,
        ay,
        page: useUnpaginated ? undefined : page,
        durum: status || undefined,
        q: query.trim() || undefined,
        ogretmen_id: teacher || undefined,
        ogrenci_id: student || undefined,
        ders_id: lesson || undefined,
      });
      if (
        !useUnpaginated &&
        viewMode === 'ogretmen' &&
        payload.pagination &&
        !payload.pagination.teacher_summary &&
        payload.pagination.filtered_count > payload.rows.length
      ) {
        if (sequence === requestSequence.current && latestRequest.current === requestKey) {
          setForceUnpaginated(true);
        }
        return;
      }
      if (payload.pagination && page > 1 && payload.pagination.filtered_count <= (page - 1) * pageSize) {
        if (sequence === requestSequence.current && latestRequest.current === requestKey) {
          setPage(Math.max(1, Math.ceil(payload.pagination.filtered_count / pageSize)));
        }
        return;
      }
      if (sequence === requestSequence.current && latestRequest.current === requestKey) {
        setData({ ...payload, scope, requestKey });
        setDetailRow((cur) => (cur ? payload.rows.find((r) => r.id === cur.id) || cur : null));
      }
    } catch (error) {
      if (sequence !== requestSequence.current || latestRequest.current !== requestKey) return;
      setData(undefined);
      setLoadError(error instanceof Error ? error.message : 'Hakedişler yüklenemedi.');
    } finally {
      if (sequence === requestSequence.current && latestRequest.current === requestKey) setLoading(false);
    }
  }, [ready, scope, useUnpaginated, viewMode, yil, ay, page, status, query, teacher, student, lesson, requestKey]);

  const currentLoad = useRef(load);
  currentLoad.current = load;
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    setDialog(null);
    setDetailRow(null);
    setBusy(false);
  }, [scope]);

  const keyword = query.trim().toLocaleLowerCase('tr');
  const filtered = pagination
    ? rows
    : rows.filter(
        (row) =>
          (!status || row.durum === status) &&
          (!teacher || String(row.ogretmen) === teacher) &&
          (!student || String(row.ogrenci) === student) &&
          (!lesson || String(row.ders) === lesson) &&
          (!keyword ||
            [row.ogretmen_ad, row.ogrenci_ad, row.ders_ad, row.ders_kisa_ad, row.aciklama, row.durum_display]
              .join(' ')
              .toLocaleLowerCase('tr')
              .includes(keyword)),
      );
  const filteredCount = pagination?.filtered_count ?? filtered.length;
  const periodCount = pagination?.period_count ?? rows.length;
  const pageCount = Math.max(1, Math.ceil(filteredCount / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = pagination ? rows : filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const selectedRows = filtered.filter((row) => row.durum === 'TASLAK' && selected.includes(row.id));
  const selectable = visibleRows.filter((row) => row.durum === 'TASLAK');
  const checked = selectable.length > 0 && selectable.every((row) => selected.includes(row.id));
  const partlyChecked = selectable.some((row) => selected.includes(row.id)) && !checked;
  const transferTeacher = teacher ? Number(teacher) : undefined;
  const approvedCount =
    pagination?.approved_for_transfer ??
    rows.filter((row) => row.durum === 'ONAYLANDI' && (!transferTeacher || row.ogretmen === transferTeacher)).length;
  const controlsLocked = !currentData || loading || busy;
  const filteredByUser = Boolean(status || query || teacher || student || lesson);

  const teacherSummary = useMemo(() => {
    if (pagination?.teacher_summary) {
      return pagination.teacher_summary.map((item) => ({
        ogretmen: item.ogretmen,
        ogretmen_ad: item.ogretmen_ad,
        dersler: new Set(
          item.dersler.map((d) =>
            resolveDersLabel({ ders_ad: d.ad, ders_kisa_ad: d.kisa_ad }, useKisaAd),
          ),
        ),
        count: item.count,
        sureDk: item.sure_dk,
        taslak: item.taslak,
        inceleme: item.inceleme,
        onayli: item.onayli,
        bordro: item.bordro,
        tutar: Math.round(item.tutar * 100),
      }));
    }
    const map = new Map<
      number,
      {
        ogretmen: number;
        ogretmen_ad: string;
        dersler: Set<string>;
        count: number;
        sureDk: number;
        taslak: number;
        inceleme: number;
        onayli: number;
        bordro: number;
        tutar: number;
      }
    >();
    for (const r of filtered) {
      let entry = map.get(r.ogretmen);
      if (!entry) {
        entry = {
          ogretmen: r.ogretmen,
          ogretmen_ad: r.ogretmen_ad,
          dersler: new Set<string>(),
          count: 0,
          sureDk: 0,
          taslak: 0,
          inceleme: 0,
          onayli: 0,
          bordro: 0,
          tutar: 0,
        };
        map.set(r.ogretmen, entry);
      }
      entry.dersler.add(resolveDersLabel(r, useKisaAd));
      entry.count += 1;
      entry.sureDk += r.sure_dk || 0;
      if (r.durum === 'TASLAK') entry.taslak += 1;
      if (r.durum === 'INCELEME') entry.inceleme += 1;
      if (r.durum === 'ONAYLANDI') entry.onayli += 1;
      if (r.durum === 'BORDOYA_ISLENDI') entry.bordro += 1;
      if (r.durum !== 'IPTAL') entry.tutar += Math.round(r.tutar * 100);
    }
    return [...map.values()].sort((a, b) => b.tutar - a.tutar || a.ogretmen_ad.localeCompare(b.ogretmen_ad, 'tr'));
  }, [pagination, filtered, useKisaAd]);

  function resetSelection() {
    setSelected([]);
    setPage(1);
  }
  function changePeriod(next: dayjs.Dayjs) {
    if (next.year() < 2000 || next.year() > 2100) return;
    setPeriod(next);
    setTeacher('');
    setStudent('');
    setLesson('');
    resetSelection();
  }
  function openModal(next: Dialog) {
    setReason('');
    setDialogError('');
    setDialog(next);
  }

  async function onBulkRecalculate() {
    if (bulkRecalcBusy || controlsLocked) return;
    setBulkRecalcBusy(true);
    try {
      const res = await bulkRecalculateHakedis({
        yil,
        ay,
        ogretmen_id: teacher ? Number(teacher) : undefined,
      });
      setBulkRecalcResult(res);
      await currentLoad.current();
      if (res.still_review_count > 0) {
        show(
          `${res.resolved_count} kayıt taslağa geçti; ${res.still_review_count} kayıt için sözleşme veya tarife eksiği devam ediyor.`,
          'info',
        );
      } else if (res.resolved_count > 0 || res.free_count > 0) {
        show(`${res.resolved_count + res.free_count} inceleme kaydı yeniden hesaplandı.`);
      } else {
        show('Bu dönemde yeniden hesaplanacak inceleme kaydı bulunamadı.', 'info');
      }
    } catch (error) {
      show(error instanceof Error ? error.message : 'Toplu yeniden hesaplama başarısız.', 'error');
    } finally {
      setBulkRecalcBusy(false);
    }
  }

  async function prepareTransfer() {
    setBusy(true);
    try {
      const preview = await previewHakedisTransfer(yil, ay, transferTeacher);
      if (activeScope.current === scope) openModal({ type: 'transfer', preview, teacher: transferTeacher });
    } catch (error) {
      show(error instanceof Error ? error.message : 'Aktarım önizlemesi yüklenemedi.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function openRules() {
    setBusy(true);
    try {
      const rules = await fetchEffectiveUcretRules();
      if (activeScope.current === scope) openModal({ type: 'rules', rows: rules });
    } catch (error) {
      show(error instanceof Error ? error.message : 'Ücret kuralları yüklenemedi.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function exportReport(format: 'pdf' | 'xlsx') {
    setBusy(true);
    try {
      await downloadHakedisReport(
        {
          yil,
          ay,
          durum: status || undefined,
          q: query || undefined,
          ogretmen_id: teacher || undefined,
          ogrenci_id: student || undefined,
          ders_id: lesson || undefined,
        },
        format,
      );
    } catch (error) {
      show(error instanceof Error ? error.message : 'Rapor indirilemedi.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function execute() {
    if (!dialog || busy || !currentData || activeScope.current !== scope) return;
    setBusy(true);
    setDialogError('');
    try {
      switch (dialog.type) {
        case 'approve': {
          const result = await bulkApproveHakedis(dialog.rows.map((row) => row.id));
          const failures = dialog.rows.flatMap((row) => {
            const outcome = result.find((item) => item.id === row.id);
            return outcome?.ok ? [] : [{ row, error: outcome?.error || 'İşlem sonucu alınamadı.' }];
          });
          if (failures.length) setDialog({ type: 'result', failures });
          else setDialog(null);
          const okCount = result.filter((item) => item.ok).length;
          if (okCount === 0 && failures.length > 0) {
            show('Hiçbir hakediş onaylanamadı.', 'error');
          } else if (failures.length > 0) {
            show(`${okCount} hakediş onaylandı, ${failures.length} işlem başarısız.`, 'info');
          } else {
            show(`${okCount} hakediş onaylandı.`);
          }
          break;
        }
        case 'cancel':
        case 'undo':
        case 'restore':
          await changeHakedisDecision(dialog.row.id, reason.trim(), dialog.type);
          show(
            { cancel: 'Hakediş iptal edildi.', undo: 'Onay geri alındı.', restore: 'İptal geri alındı.' }[
              dialog.type
            ],
          );
          setDialog(null);
          break;
        case 'recalculate': {
          const row = await recalculateHakedis(dialog.row.oturum);
          show(`${row.durum_display} · ${row.aciklama}`);
          setDialog(null);
          break;
        }
        case 'seed': {
          const result = await seedUcretKurallari('kurum');
          show(`${result.created} kurum varsayılanı oluşturuldu.`);
          openModal({ type: 'rules', rows: await fetchEffectiveUcretRules() });
          break;
        }
        case 'transfer': {
          const result = await bordroAktar(yil, ay, dialog.teacher);
          show(`${result.hakedis_linked} hakediş, ${result.bordro_updated} bordroya aktarıldı.`);
          setDialog(null);
          break;
        }
        default:
          return;
      }
      await currentLoad.current();
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : 'İşlem tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  const modalTargetRow = dialog && 'row' in dialog ? dialog.row : null;
  const countInceleme = pagination?.counts?.INCELEME ?? rows.filter((r) => r.durum === 'INCELEME').length;
  const countTaslak = pagination?.counts?.TASLAK ?? rows.filter((r) => r.durum === 'TASLAK').length;
  const countOnayli = pagination?.counts?.ONAYLANDI ?? rows.filter((r) => r.durum === 'ONAYLANDI').length;
  const countBordro =
    pagination?.counts?.BORDOYA_ISLENDI ?? rows.filter((r) => r.durum === 'BORDOYA_ISLENDI').length;

  const kpiCards = [
    {
      label: 'Dönem Toplamı',
      value: money.format(pagination?.period_total ?? sumMoney(rows.filter((row) => row.durum !== 'IPTAL'))),
      sub: `${periodCount} kayıt`,
      filter: '',
      active: status === '',
    },
    {
      label: 'İnceleme Gerekli',
      value: countInceleme,
      sub: 'Sözleşme / tarife kontrolü',
      filter: 'INCELEME',
      active: status === 'INCELEME',
    },
    {
      label: 'Onay Bekleyen (Taslak)',
      value: countTaslak,
      sub: 'Onaya hazır',
      filter: 'TASLAK',
      active: status === 'TASLAK',
    },
    {
      label: 'Onaylı / Bordroda',
      value: countOnayli + countBordro,
      sub: `${countOnayli} onaylı · ${countBordro} bordroda`,
      filter: status === 'BORDOYA_ISLENDI' ? 'BORDOYA_ISLENDI' : 'ONAYLANDI',
      active: status === 'ONAYLANDI' || status === 'BORDOYA_ISLENDI',
    },
  ];

  const reasonRequired = dialog?.type === 'cancel' || dialog?.type === 'undo' || dialog?.type === 'restore';
  const viewOnly = dialog?.type === 'result' || dialog?.type === 'rules';
  const dialogTitle =
    dialog &&
    {
      cancel: 'Hakedişi iptal et',
      undo: 'Hakediş onayını geri al',
      recalculate: 'Hakedişi hesapla',
      approve: 'Hakedişleri onayla',
      transfer: 'Bordro aktarım önizlemesi',
      result: 'Onaylanamayan hakedişler',
      restore: 'Hakediş iptalini geri al',
      rules: 'Etkin ücret kuralları',
      seed: 'Kurum varsayılanlarını oluştur',
    }[dialog.type];

  return (
    <div className="od-scope od-hakedis">
      {toastNode}

      {/* 1. Yüksek Netlikli 4 KPI Özet Kartı */}
      <div className="od-hk-cards">
        {kpiCards.map((card) => (
          <button
            type="button"
            key={card.label}
            aria-pressed={card.active}
            className={`od-hk-card${card.active ? ' is-active' : ''}`}
            onClick={() => {
              setStatus(card.active && card.filter !== '' ? '' : card.filter);
              resetSelection();
            }}
          >
            <span className="od-hk-kpi-label">{card.label}</span>
            <strong className="od-hk-kpi-value">{card.value}</strong>
            <span className="od-hk-kpi-sub">{card.sub}</span>
          </button>
        ))}
      </div>

      {/* 2. Tek Komut & Filtre Paneli */}
      <section className="od-hk-panel" aria-label="Dönem ve filtreler">
        <div className="od-hk-period">
          <div className="od-hk-period-nav">
            <button
              type="button"
              className="od-btn od-btn-secondary od-btn-icon"
              aria-label="Önceki ay"
              disabled={busy || (yil === 2000 && ay === 1)}
              onClick={() => changePeriod(period.subtract(1, 'month'))}
            >
              <IconChevronLeft size={16} />
            </button>
            <strong className="od-hk-period-label">
              {period.locale('tr').format('MMMM YYYY')}
              {activeEgitimYili && (
                <span className="od-hk-period-year">
                  {activeEgitimYili.baslangic_yil}–{activeEgitimYili.bitis_yil}
                </span>
              )}
            </strong>
            <button
              type="button"
              className="od-btn od-btn-secondary od-btn-icon"
              aria-label="Sonraki ay"
              disabled={busy || (yil === 2100 && ay === 12)}
              onClick={() => changePeriod(period.add(1, 'month'))}
            >
              <IconChevronRight size={16} />
            </button>
            <button
              type="button"
              className="od-btn od-btn-secondary od-btn-icon"
              onClick={() => void load()}
              disabled={!ready || busy || loading}
              aria-label="Yenile"
            >
              <IconRefresh size={16} />
            </button>
          </div>

          <Segmented
            value={viewMode}
            onChange={(next) => {
              setViewMode(next);
              if (
                next === 'ogretmen' &&
                pagination &&
                !pagination.teacher_summary &&
                pagination.filtered_count > rows.length
              ) {
                setForceUnpaginated(true);
              } else if (next === 'defter' && forceUnpaginated) {
                setForceUnpaginated(false);
              }
            }}
            options={[
              { value: 'defter', label: 'Oturum Defteri' },
              {
                value: 'ogretmen',
                label:
                  pagination?.teacher_summary ||
                  !pagination ||
                  pagination.filtered_count <= rows.length
                    ? `Öğretmen Özeti (${teacherSummary.length})`
                    : !filteredByUser && pagination.teachers
                      ? `Öğretmen Özeti (${pagination.teachers.length})`
                      : 'Öğretmen Özeti',
              },
            ]}
          />

          <div className="od-toolbar-spacer" />

          <div className="od-hk-period-actions">
            {caps?.can_manage && (
              <button
                type="button"
                className="od-btn od-btn-secondary od-btn-sm"
                disabled={controlsLocked || bulkRecalcBusy || !countInceleme}
                onClick={() => void onBulkRecalculate()}
                title="İnceleme gerekli bekleyen kayıtları güncel sözleşme ve ücret kurallarıyla yeniden hesaplar"
              >
                <IconRefresh size={14} /> {bulkRecalcBusy ? 'Hesaplanıyor…' : 'İncelemeleri Hesapla'}
              </button>
            )}
            {caps?.can_manage && (
              <button
                type="button"
                className="od-btn od-btn-secondary od-btn-sm"
                onClick={() => void openRules()}
                disabled={controlsLocked}
              >
                Ücret kuralları
              </button>
            )}
            <button
              type="button"
              className="od-btn od-btn-secondary od-btn-sm"
              onClick={() => void exportReport('xlsx')}
              disabled={controlsLocked || !filtered.length}
            >
              <IconDownload size={14} /> Excel
            </button>
            <button
              type="button"
              className="od-btn od-btn-secondary od-btn-sm"
              onClick={() => void exportReport('pdf')}
              disabled={controlsLocked || !filtered.length}
            >
              <IconDownload size={14} /> PDF
            </button>
            {caps?.can_manage && (
              <button
                type="button"
                className="od-btn od-btn-primary od-btn-sm"
                onClick={() => void prepareTransfer()}
                disabled={controlsLocked || !approvedCount}
              >
                {teacher ? 'Öğretmeni Bordroya Aktar' : 'Bordroya Aktar'} ({approvedCount})
              </button>
            )}
          </div>
        </div>

        <div className="od-hk-filters">
          <div className="od-search od-hk-search">
            <IconSearch size={16} aria-hidden="true" />
            <input
              id={searchId}
              aria-label="Hakediş ara"
              placeholder="Öğretmen, öğrenci, ders veya açıklama ara…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                resetSelection();
              }}
            />
            {query && (
              <button
                type="button"
                className="od-hk-clear-x"
                aria-label="Aramayı temizle"
                onClick={() => {
                  setQuery('');
                  resetSelection();
                }}
              >
                <IconClose size={14} />
              </button>
            )}
          </div>
          <AuraSelect
            size="sm"
            ariaLabel="Öğretmen"
            value={teacher}
            onChange={(val) => {
              setTeacher(val);
              resetSelection();
            }}
            options={distinctOptions(
              pagination?.teachers ?? rows.map((row) => [row.ogretmen, row.ogretmen_ad]),
              'Tüm öğretmenler',
            )}
          />
          <AuraSelect
            size="sm"
            ariaLabel="Öğrenci"
            value={student}
            onChange={(val) => {
              setStudent(val);
              resetSelection();
            }}
            options={distinctOptions(
              pagination?.students ?? rows.map((row) => [row.ogrenci, row.ogrenci_ad || '']),
              'Tüm öğrenciler',
            )}
          />
          <AuraSelect
            size="sm"
            ariaLabel="Ders"
            value={lesson}
            onChange={(val) => {
              setLesson(val);
              resetSelection();
            }}
            options={distinctOptions(
              pagination?.lessons.map(([id, name]) => [
                id,
                useKisaAd && name.kisa_ad ? name.kisa_ad : name.ad,
              ]) ?? rows.map((row) => [row.ders, resolveDersLabel(row, useKisaAd)]),
              'Tüm dersler',
            )}
          />
          <AuraSelect
            size="sm"
            ariaLabel="Durum"
            value={status}
            onChange={(val) => {
              setStatus(val);
              resetSelection();
            }}
            options={statusOptions.map(([value, label]) => ({ value, label }))}
          />
          <div className="od-hk-filter-tail">
            <button
              type="button"
              className={`od-btn od-btn-secondary od-btn-sm${useKisaAd ? ' is-active-pref' : ''}`}
              aria-pressed={useKisaAd}
              onClick={() => setUseKisaAd(!useKisaAd)}
            >
              {useKisaAd ? 'Kısa ad' : 'Uzun ad'}
            </button>
            {filteredByUser && (
              <button
                type="button"
                className="od-btn od-btn-ghost od-btn-sm"
                onClick={() => {
                  setStatus('');
                  setTeacher('');
                  setStudent('');
                  setLesson('');
                  setQuery('');
                  resetSelection();
                }}
              >
                Temizle
              </button>
            )}
          </div>
        </div>
      </section>

      {bulkRecalcResult && bulkRecalcResult.gap_summary.length > 0 && (
        <div className="od-hk-gap-banner" role="status">
          <div className="od-hk-gap-head">
            <strong>
              Sözleşme / Tarife Eksiği Özeti ({bulkRecalcResult.still_review_count} inceleme kaydı)
            </strong>
            {!pathname?.startsWith('/muhasebe') && (
              <Link
                href={`/admin/personel/sozlesmeler/puantaj?yil=${yil}&ay=${ay}`}
                className="od-btn od-btn-secondary od-btn-sm"
              >
                Personel Sözleşmeleri &amp; Puantaj →
              </Link>
            )}
          </div>
          <div className="od-hk-gap-list">
            {bulkRecalcResult.gap_summary.map((gap) => (
              <button
                key={`${gap.ogretmen_id}:${gap.reason}`}
                type="button"
                className="od-hk-gap-pill"
                title={gap.reason}
                onClick={() => {
                  setTeacher(String(gap.ogretmen_id));
                  setStatus('INCELEME');
                  resetSelection();
                }}
              >
                <strong>{gap.ogretmen_ad}</strong> · {gap.count} ders ({gap.reason})
              </button>
            ))}
          </div>
        </div>
      )}

      {caps?.can_approve && selectedRows.length > 0 && viewMode === 'defter' && (
        <div className="od-bulk-bar">
          <strong>
            {selectedRows.length} seçili · {money.format(sumMoney(selectedRows))}
          </strong>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="od-btn od-btn-secondary od-btn-sm" onClick={() => setSelected([])}>
              Seçimi kaldır
            </button>
            <button
              type="button"
              className="od-btn od-btn-success od-btn-sm"
              disabled={controlsLocked}
              onClick={() => openModal({ type: 'approve', rows: selectedRows })}
            >
              Seçilenleri onayla
            </button>
          </div>
        </div>
      )}

      {loadError ? (
        <div className="od-banner-error" role="alert">
          <IconAlertTriangle size={16} />
          <span style={{ flex: 1 }}>{loadError}</span>
          <button type="button" className="od-btn od-btn-secondary od-btn-sm" onClick={() => void load()}>
            Tekrar dene
          </button>
        </div>
      ) : (
        <section className="od-card od-hk-table-card" aria-busy={loading} aria-label="Hakediş kayıtları">
          <div className="od-card-header">
            <h3>
              {viewMode === 'ogretmen'
                ? `${period.locale('tr').format('MMMM')} öğretmen özeti`
                : `${period.locale('tr').format('MMMM')} oturum defteri`}
            </h3>
            {currentData && (
              <span className="od-hk-count-meta" aria-live="polite">
                {filteredCount} / {periodCount} kayıt ·{' '}
                {money.format(
                  pagination?.filtered_total ?? sumMoney(filtered.filter((row) => row.durum !== 'IPTAL')),
                )}
              </span>
            )}
          </div>

          {loading || (!currentData && ready) ? (
            <PageLoadingCard variant="inline" label="Hakediş kayıtları yükleniyor…" />
          ) : !ready || !filtered.length ? (
            <EmptyState
              icon={<IconWallet size={24} />}
              title={ready ? 'Kayıt bulunamadı' : 'Kurum ve şube seçin'}
              description={
                ready && periodCount
                  ? 'Bu filtrelere uyan hakediş kaydı yok.'
                  : 'Hakedişler seçili kurum, şube ve dönem için gösterilir.'
              }
            />
          ) : viewMode === 'ogretmen' ? (
            <div className="od-hk-table">
              <table className="od-table">
                <thead>
                  <tr>
                    <th scope="col">Öğretmen</th>
                    <th scope="col" className="od-hk-desktop">Branş / Dersler</th>
                    <th scope="col">Oturum &amp; Süre</th>
                    <th scope="col" className="od-hk-desktop">Dağılım</th>
                    <th scope="col">Toplam Hakediş</th>
                    <th scope="col">İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {teacherSummary.map((t) => (
                    <tr key={t.ogretmen}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span
                            className="od-avatar"
                            style={{ width: 32, height: 32, fontSize: '0.72rem', background: avatarGradient(t.ogretmen) }}
                            aria-hidden="true"
                          >
                            {initials(t.ogretmen_ad)}
                          </span>
                          <button
                            type="button"
                            className="od-hk-detail-link"
                            onClick={() => {
                              setTeacher(String(t.ogretmen));
                              setViewMode('defter');
                              resetSelection();
                            }}
                          >
                            {t.ogretmen_ad}
                          </button>
                        </div>
                      </td>
                      <td className="od-hk-desktop">
                        <span className="od-cell-muted">{Array.from(t.dersler).slice(0, 3).join(', ')}</span>
                      </td>
                      <td className="od-hk-num">
                        <strong>{t.count}</strong> ders · {Math.round((t.sureDk / 60) * 10) / 10} sa
                      </td>
                      <td className="od-hk-desktop">
                        <div className="od-hk-row-tools">
                          {t.inceleme > 0 && <Badge tone="warning">{t.inceleme} inceleme</Badge>}
                          {t.taslak > 0 && <Badge tone="info">{t.taslak} taslak</Badge>}
                          {t.onayli > 0 && <Badge tone="success">{t.onayli} onaylı</Badge>}
                          {t.bordro > 0 && <Badge tone="primary">{t.bordro} bordro</Badge>}
                        </div>
                      </td>
                      <td className="od-price">{money.format(t.tutar / 100)}</td>
                      <td>
                        <button
                          type="button"
                          className="od-btn od-btn-secondary od-btn-sm"
                          onClick={() => {
                            setTeacher(String(t.ogretmen));
                            setViewMode('defter');
                            resetSelection();
                          }}
                        >
                          Deftere Git
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <div className="od-hk-table">
                <table className="od-table">
                  <thead>
                    <tr>
                      {caps?.can_approve && (
                        <th scope="col">
                          <input
                            type="checkbox"
                            aria-label="Bu sayfadaki taslakları seç"
                            checked={checked}
                            ref={(element) => {
                              if (element) element.indeterminate = partlyChecked;
                            }}
                            disabled={!selectable.length || controlsLocked}
                            onChange={() => {
                              const ids = selectable.map((row) => row.id);
                              setSelected((previous) =>
                                checked ? previous.filter((id) => !ids.includes(id)) : [...new Set([...previous, ...ids])],
                              );
                            }}
                          />
                        </th>
                      )}
                      <th scope="col">Ders ve öğretmen</th>
                      <th scope="col" className="od-hk-desktop">Öğrenci</th>
                      <th scope="col" className="od-hk-desktop">Birim ücret</th>
                      <th scope="col">Tutar</th>
                      <th scope="col">Durum ve işlemler</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      const unit = unitNames[row.hesap_detayi?.ucret_tipi || ''];
                      return (
                        <tr key={row.id}>
                          {caps?.can_approve && (
                            <td className="od-hk-check">
                              {row.durum === 'TASLAK' && (
                                <input
                                  type="checkbox"
                                  aria-label={`${rowTitle(row)} hakedişini seç`}
                                  disabled={controlsLocked}
                                  checked={selected.includes(row.id)}
                                  onChange={() =>
                                    setSelected((previous) =>
                                      previous.includes(row.id)
                                        ? previous.filter((id) => id !== row.id)
                                        : [...previous, row.id],
                                    )
                                  }
                                />
                              )}
                            </td>
                          )}
                          <td>
                            <button
                              type="button"
                              className="od-hk-detail-link"
                              onClick={() => setDetailRow(row)}
                            >
                              {row.ogretmen_ad}
                            </button>
                            <span className="od-hk-row-meta">
                              {resolveDersLabel(row, useKisaAd)} · {dayjs(row.tarih).format('DD.MM')} {row.start_time} ·{' '}
                              {row.sure_dk} dk
                            </span>
                          </td>
                          <td className="od-hk-desktop">{row.ogrenci_ad || '—'}</td>
                          <td className="od-hk-desktop od-hk-num">
                            {money.format(row.birim_ucret)}
                            {unit ? ` / ${unit}` : ''}
                          </td>
                          <td className="od-price">{money.format(row.tutar)}</td>
                          <td>
                            <div className="od-hk-row-tools">
                              <Badge tone={hakedisDurumTone(row.durum)}>{row.durum_display}</Badge>
                              {caps?.can_approve && row.durum === 'TASLAK' && (
                                <button
                                  type="button"
                                  className="od-btn od-btn-success od-btn-sm"
                                  disabled={controlsLocked}
                                  onClick={() => openModal({ type: 'approve', rows: [row] })}
                                >
                                  Onayla
                                </button>
                              )}
                              <button
                                type="button"
                                className="od-btn od-btn-secondary od-btn-sm"
                                onClick={() => setDetailRow(row)}
                              >
                                Ayrıntı
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="od-hk-pagination">
                <button
                  type="button"
                  className="od-btn od-btn-secondary od-btn-sm"
                  disabled={currentPage <= 1}
                  onClick={() => setPage(currentPage - 1)}
                >
                  Önceki
                </button>
                <span className="od-hk-num">
                  {currentPage} / {pageCount}
                </span>
                <button
                  type="button"
                  className="od-btn od-btn-secondary od-btn-sm"
                  disabled={currentPage >= pageCount}
                  onClick={() => setPage(currentPage + 1)}
                >
                  Sonraki
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {/* Slide-Over Hakediş Detay Çekmecesi */}
      <Drawer
        open={Boolean(detailRow)}
        onClose={() => setDetailRow(null)}
        wide
        title={detailRow ? detailRow.ogretmen_ad : 'Hakediş Ayrıntısı'}
        description={detailRow ? `${resolveDersLabel(detailRow, useKisaAd)} · ${dayjs(detailRow.tarih).format('DD.MM.YYYY')} ${detailRow.start_time}` : ''}
        footer={
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, width: '100%', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {detailRow && caps?.can_manage && ['INCELEME', 'UCRETSIZ'].includes(detailRow.durum) && (
                <button
                  type="button"
                  className="od-btn od-btn-secondary"
                  onClick={() => openModal({ type: 'recalculate', row: detailRow })}
                >
                  Yeniden Hesapla
                </button>
              )}
              {detailRow && caps?.can_approve && detailRow.manuel_iptal && (
                <button
                  type="button"
                  className="od-btn od-btn-secondary"
                  onClick={() => openModal({ type: 'restore', row: detailRow })}
                >
                  İptali Geri Al
                </button>
              )}
              {detailRow && caps?.can_approve && detailRow.durum === 'ONAYLANDI' && (
                <button
                  type="button"
                  className="od-btn od-btn-secondary"
                  onClick={() => openModal({ type: 'undo', row: detailRow })}
                >
                  Onayı Geri Al
                </button>
              )}
              {detailRow && caps?.can_approve && ['TASLAK', 'ONAYLANDI'].includes(detailRow.durum) && (
                <button
                  type="button"
                  className="od-btn od-btn-danger"
                  onClick={() => openModal({ type: 'cancel', row: detailRow })}
                >
                  Hakedişi İptal Et
                </button>
              )}
            </div>
            <button type="button" className="od-btn od-btn-primary" onClick={() => setDetailRow(null)}>
              Kapat
            </button>
          </div>
        }
      >
        {detailRow && (
          <div className="od-form">
            <div className="od-hk-drawer-kpis">
              <div className="od-hk-drawer-kpi">
                <span>Tutar</span>
                <strong>{money.format(detailRow.tutar)}</strong>
              </div>
              <div className="od-hk-drawer-kpi">
                <span>Ücretli Süre</span>
                <strong>{detailRow.hesap_detayi?.ucretli_dakika ?? detailRow.sure_dk} dk</strong>
              </div>
              <div className="od-hk-drawer-kpi">
                <span>Durum</span>
                <div>
                  <Badge tone={hakedisDurumTone(detailRow.durum)}>{detailRow.durum_display}</Badge>
                </div>
              </div>
            </div>

            <dl className="od-hk-details">
              <dt>Öğrenci</dt>
              <dd>{detailRow.ogrenci_ad || '—'}</dd>
              <dt>Hesaplama</dt>
              <dd>
                {money.format(detailRow.birim_ucret)}
                {unitNames[detailRow.hesap_detayi?.ucret_tipi || ''] &&
                  ` / ${unitNames[detailRow.hesap_detayi?.ucret_tipi || '']}`}{' '}
                · {detailRow.hesap_detayi?.ucretli_dakika ?? detailRow.sure_dk} ücretli dakika
              </dd>
              <dt>Ücret kuralı</dt>
              <dd>{ruleNames[detailRow.hesap_detayi?.mesai_modu || ''] || 'Kural bilgisi yok'}</dd>
              <dt>Açıklama</dt>
              <dd>{detailRow.aciklama || '—'}</dd>
              {detailRow.hesap_detayi?.sozlesme_id && (
                <>
                  <dt>Sözleşme</dt>
                  <dd>#{detailRow.hesap_detayi.sozlesme_id}</dd>
                </>
              )}
              {detailRow.aylik_hakedis && (
                <>
                  <dt>Bordro</dt>
                  <dd>
                    {pathname?.startsWith('/muhasebe') ? (
                      `Bordro #${detailRow.aylik_hakedis}`
                    ) : (
                      <Link
                        href={`/admin/personel/sozlesmeler/puantaj?yil=${yil}&ay=${ay}&bordro=${detailRow.aylik_hakedis}`}
                      >
                        Bordro #{detailRow.aylik_hakedis}
                      </Link>
                    )}
                  </dd>
                </>
              )}
            </dl>

            {Boolean(detailRow.islem_gecmisi?.length) && (
              <div className="od-panel-section">
                <div className="od-panel-section-title">İşlem Geçmişi</div>
                <ul className="od-hk-dialog-list">
                  {detailRow.islem_gecmisi?.map((event, index) => (
                    <li key={index}>
                      <strong>{event.islem}</strong> · {dayjs(event.zaman).format('DD.MM.YYYY HH:mm')}
                      {event.kullanici_id && ` · Kullanıcı #${event.kullanici_id}`}
                      {event.gerekce && ` · ${event.gerekce}`}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* Aura Pearl Glass Aksiyon / Onay Modalı (AntD Modal yerine) */}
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
                  !currentData ||
                  (reasonRequired && !reason.trim()) ||
                  (dialog?.type === 'transfer' &&
                    (Boolean(dialog.preview.engeller.length) || !dialog.preview.satirlar.length))
                }
                onClick={() => void execute()}
              >
                {busy
                  ? 'İşleniyor…'
                  : dialog?.type === 'transfer'
                    ? 'Bordroya Aktar'
                    : dialog?.type === 'approve'
                      ? 'Onayla'
                      : 'Uygula'}
              </button>
            </>
          )
        }
      >
        {dialogError && (
          <div className="od-banner-error" role="alert" style={{ marginBottom: 12 }}>
            <IconAlertTriangle size={15} /> {dialogError}
          </div>
        )}
        {modalTargetRow && (
          <p style={{ marginTop: 0 }}>
            <strong>{rowTitle(modalTargetRow)}</strong>
          </p>
        )}
        {dialog?.type === 'rules' && (
          <div className="od-form">
            <ul className="od-hk-dialog-list">
              {dialog.rows.map((rule) => (
                <li key={`${rule.oturum}:${rule.sozlesme}`}>
                  <b>
                    {rule.oturum} · {rule.sozlesme}
                  </b>
                  <br />
                  {rule.mesai} · {rule.kaynak} · Çevrimiçi {rule.online ? 'ücretli' : 'ücretsiz'}
                </li>
              ))}
            </ul>
            <p className="od-form-hint">
              Saat başı tarifede yalnızca mesai dışında kalan dakika ücretlenir. Ders başı tarifede dersin en az yarısı mesai dışındaysa bir ders ücreti uygulanır.
            </p>
            <div>
              <button
                type="button"
                className="od-btn od-btn-secondary od-btn-sm"
                onClick={() => openModal({ type: 'seed' })}
              >
                Eksik kurum varsayılanlarını oluştur
              </button>
            </div>
          </div>
        )}
        {dialog?.type === 'seed' && (
          <p>Yalnızca etkin kurum veya genel kural bulunmayan türler için varsayılan oluşturulur.</p>
        )}
        {reasonRequired && (
          <div className="od-form-group">
            <label htmlFor={reasonId}>
              İşlem gerekçesi <span className="req">*</span>
            </label>
            <textarea
              id={reasonId}
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Gerekçe yazın…"
            />
          </div>
        )}
        {dialog?.type === 'recalculate' && (
          <p>
            Ders, bu tarihe uygun mevcut sözleşme ve ücret kurallarıyla hesaplanır. Geçmiş bir ders için tarifeyi doğrulayın.
          </p>
        )}
        {dialog?.type === 'approve' && (
          <>
            <p>
              <strong>
                {dialog.rows.length} kayıt · {money.format(sumMoney(dialog.rows))}
              </strong>
            </p>
            <ul className="od-hk-dialog-list">
              {dialog.rows.map((row) => (
                <li key={row.id}>
                  {rowTitle(row)} · {money.format(row.tutar)}
                </li>
              ))}
            </ul>
          </>
        )}
        {dialog?.type === 'result' && (
          <ul className="od-hk-dialog-list">
            {dialog.failures.map(({ row, error }) => (
              <li key={row.id}>
                <b>{rowTitle(row)}</b>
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
                {money.format(dialog.preview.satirlar.reduce((total, row) => total + Number(row.tutar), 0))}
              </strong>
            </p>
            {dialog.preview.satirlar.length > 0 && (
              <ul className="od-hk-dialog-list">
                {dialog.preview.satirlar.map((row) => (
                  <li key={row.sozlesme_id}>
                    <strong>{row.ogretmen}</strong> · {row.adet} kayıt · {money.format(Number(row.tutar))} ·{' '}
                    {row.bordro_id ? `Bordro #${row.bordro_id}` : 'Yeni bordro'}
                  </li>
                ))}
              </ul>
            )}
            {dialog.preview.engeller.map((row, index) => (
              <div key={index} className="od-banner-error" role="alert">
                <IconAlertTriangle size={15} /> {row.ogretmen} · {row.neden}
              </div>
            ))}
            {!dialog.preview.satirlar.length && !dialog.preview.engeller.length && (
              <p className="od-cell-muted">Aktarılabilir kayıt bulunamadı.</p>
            )}
          </div>
        )}
      </AppModal>
    </div>
  );
}
