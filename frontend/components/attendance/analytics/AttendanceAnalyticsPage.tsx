'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Send,
  TrendingDown,
  X,
} from 'lucide-react';
import AppDatePicker from '@/components/ui/AppDatePicker';
import { trapFocus, useEscape, useRestoreFocus } from '@/components/attendance/AttendanceNotifySheet';
import {
  downloadAttendanceCalendarPdf,
  fetchAttendanceAnalytics,
  sendAttendanceParentReport,
  type AttendanceAnalyticsPayload,
  type AttendanceAnalyticsPreset,
  type AttendanceAnalyticsSource,
  type AttendanceAnalyticsStudent,
  type ParentReportResult,
} from '@/lib/coaching-api';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { useKurum } from '@/lib/contexts/KurumContext';
import {
  BreakdownCard,
  DailyTrendCard,
  StatusSourceCard,
  WeekdayHeatmapCard,
} from './AnalyticsCharts';
import StudentTrackingTable, { type TrackingTab } from './StudentTrackingTable';
import StudentAnalyticsDrawer from './StudentAnalyticsDrawer';
import { exportStudentsExcel, fmtPct, formatDateTR, istanbulTodayISO, shiftISO } from './utils';
import styles from './analytics.module.css';

const PRESETS: Array<{ value: AttendanceAnalyticsPreset; label: string }> = [
  { value: 'today', label: 'Bugün' },
  { value: '7d', label: '7 Gün' },
  { value: '30d', label: '30 Gün' },
  { value: 'term', label: 'Dönem' },
  { value: 'custom', label: 'Özel' },
];

const SOURCES: Array<{ value: AttendanceAnalyticsSource; label: string }> = [
  { value: 'all', label: 'Tümü' },
  { value: 'class', label: 'Sınıf' },
  { value: 'library', label: 'Kütüphane' },
];

export default function AttendanceAnalyticsPage({
  portal = 'coach',
}: {
  portal?: 'admin' | 'coach';
}) {
  const { activeKurum, activeSube, activeEgitimYili } = useKurum();
  const contextKey = `${activeKurum?.id}:${activeSube?.id}:${activeEgitimYili?.id}`;
  const today = istanbulTodayISO();

  const [preset, setPreset] = useState<AttendanceAnalyticsPreset>('30d');
  const [customStart, setCustomStart] = useState(() => shiftISO(today, -29));
  const [customEnd, setCustomEnd] = useState(today);
  const [source, setSource] = useState<AttendanceAnalyticsSource>('all');
  const [classId, setClassId] = useState('');
  const [libraryId, setLibraryId] = useState('');
  const [coachId, setCoachId] = useState('');
  const [tableTab, setTableTab] = useState<TrackingTab>('all');
  const [urlHydrated, setUrlHydrated] = useState(false);
  const pendingStudentIdRef = useRef<number | null>(null);

  useEffect(() => {
    const syncFromUrl = () => {
      const sp = new URLSearchParams(window.location.search);
      const r = sp.get('range');
      const m = sp.get('mode');
      const dt = sp.get('date');
      const sd = sp.get('start_date');
      const ed = sp.get('end_date');
      const src = sp.get('source');
      const cid = sp.get('class_id');
      const lid = sp.get('library_id');
      const coid = sp.get('coach_id');
      const t = sp.get('tab');
      const stRaw = sp.get('student');
      const stId = stRaw && /^\d+$/.test(stRaw) ? Number(stRaw) : null;
      pendingStudentIdRef.current = stId && stId > 0 ? stId : null;

      const validDt = dt && /^\d{4}-\d{2}-\d{2}$/.test(dt) ? dt : null;
      if (r === 'today' || r === '7d' || r === '30d' || r === 'term' || r === 'custom') setPreset(r);
      else if (r === 'all') setPreset('term');
      else if (m === 'today' && validDt) {
        setPreset('custom');
        setCustomStart(validDt);
        setCustomEnd(validDt);
      } else if (m === 'today') {
        setPreset('today');
      } else if (validDt) {
        setPreset('custom');
        setCustomStart(stId ? shiftISO(validDt, -29) : validDt);
        setCustomEnd(validDt);
      } else {
        setPreset('30d');
      }
      if (sd && /^\d{4}-\d{2}-\d{2}$/.test(sd)) setCustomStart(sd);
      if (ed && /^\d{4}-\d{2}-\d{2}$/.test(ed)) setCustomEnd(ed);
      if (src === 'all' || src === 'class' || src === 'library') setSource(src);
      else setSource('all');
      setClassId(cid || '');
      setLibraryId(lid || '');
      setCoachId(coid || '');
      if (t === 'all' || t === 'alarm' || t === 'consecutive' || t === 'rising' || t === 'lib_gap' || t === 'pending') setTableTab(t);
      else setTableTab('all');
    };
    syncFromUrl();
    setUrlHydrated(true);
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, []);

  useEffect(() => {
    if (!urlHydrated) return;
    const sp = new URLSearchParams(window.location.search);
    if (preset === '30d') sp.delete('range');
    else sp.set('range', preset);
    if (preset === 'custom') {
      sp.set('start_date', customStart);
      sp.set('end_date', customEnd);
    } else {
      sp.delete('start_date');
      sp.delete('end_date');
    }
    if (source === 'all') sp.delete('source');
    else sp.set('source', source);
    if (classId) sp.set('class_id', classId);
    else sp.delete('class_id');
    if (libraryId) sp.set('library_id', libraryId);
    else sp.delete('library_id');
    if (coachId) sp.set('coach_id', coachId);
    else sp.delete('coach_id');
    if (tableTab === 'all') sp.delete('tab');
    else sp.set('tab', tableTab);
    const qs = sp.toString();
    window.history.replaceState(null, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, [classId, coachId, customEnd, customStart, libraryId, preset, source, tableTab, urlHydrated]);

  const [data, setData] = useState<AttendanceAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [drawerStudent, setDrawerStudent] = useState<AttendanceAnalyticsStudent | null>(null);
  const [toast, setToast] = useState('');

  // Bulk notify modal state
  const [bulkTargets, setBulkTargets] = useState<AttendanceAnalyticsStudent[] | null>(null);
  const [bulkSelectedTotal, setBulkSelectedTotal] = useState(0);
  const [bulkPreview, setBulkPreview] = useState<ParentReportResult | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');

  const reqSeq = useRef(0);
  const bulkSeq = useRef(0);
  const prevContextKeyRef = useRef<string | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prev = prevContextKeyRef.current;
    prevContextKeyRef.current = contextKey;
    if (!prev || prev === contextKey || prev.includes('undefined')) return;
    setDrawerStudent(null);
    setBulkTargets(null);
    setBulkPreview(null);
    setBulkError('');
    setClassId('');
    setLibraryId('');
    setCoachId('');
  }, [contextKey]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(''), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const loadAnalytics = useCallback(async () => {
    const seq = ++reqSeq.current;
    setLoading(true);
    setError('');
    try {
      const res = await fetchAttendanceAnalytics({
        range: preset === 'custom' ? 'custom' : preset,
        date: today,
        start_date: preset === 'custom' ? customStart : undefined,
        end_date: preset === 'custom' ? customEnd : undefined,
        source,
        class_id: classId || undefined,
        library_id: libraryId || undefined,
        coach_id: coachId || undefined,
      });
      if (seq !== reqSeq.current) return;
      if (!res.success || !res.data) {
        setError(res.error || 'Analiz verileri yüklenemedi.');
        return;
      }
      setData(res.data);
      const pendingId = pendingStudentIdRef.current;
      if (pendingId) {
        const target = res.data.students.find((s) => s.student_id === pendingId);
        pendingStudentIdRef.current = null;
        if (target) setDrawerStudent(target);
      }
    } catch {
      if (seq === reqSeq.current) setError('Analiz verileri yüklenemedi.');
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, [classId, coachId, customEnd, customStart, libraryId, preset, source, today]);

  useEffect(() => {
    if (!urlHydrated) return;
    void loadAnalytics();
  }, [loadAnalytics, contextKey, urlHydrated]);

  const hasExtraFilters = Boolean(classId || libraryId || coachId || source !== 'all');
  const clearFilters = () => {
    setSource('all');
    setClassId('');
    setLibraryId('');
    setCoachId('');
  };

  const jumpToTab = (tab: TrackingTab) => {
    setTableTab(tab);
    tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleBreakdownPick = (kind: 'by_class' | 'by_library' | 'by_coach', id: number | string | null) => {
    if (!id) return;
    if (kind === 'by_class') setClassId((prev) => (prev === String(id) ? '' : String(id)));
    if (kind === 'by_library') setLibraryId((prev) => (prev === String(id) ? '' : String(id)));
    if (kind === 'by_coach') setCoachId((prev) => (prev === String(id) ? '' : String(id)));
  };

  const handleSelectDate = (iso: string) => {
    setPreset('custom');
    setCustomStart(iso);
    setCustomEnd(iso);
  };

  const handleExport = (rows?: AttendanceAnalyticsStudent[]) => {
    if (!data) return;
    exportStudentsExcel(rows ?? data.students, {
      startDate: data.start_date,
      endDate: data.end_date,
      sourceLabel: source === 'class' ? 'sinif' : source === 'library' ? 'kutuphane' : 'tumu',
    });
    showToast('Excel raporu indirildi.');
  };

  const handleStudentPdf = async (student: AttendanceAnalyticsStudent) => {
    if (!data) return;
    try {
      await downloadAttendanceCalendarPdf(
        student.student_id,
        { start_date: data.start_date, end_date: data.end_date, date: data.end_date },
        `devamsizlik_${student.student_id}.pdf`,
      );
      showToast(`${student.student_name} PDF indirildi.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF indirilemedi.');
    }
  };

  const openBulkNotify = async (rows: AttendanceAnalyticsStudent[]) => {
    if (!data || !rows.length) return;
    const seq = ++bulkSeq.current;
    const capped = rows.slice(0, 10);
    setBulkSelectedTotal(rows.length);
    setBulkTargets(capped);
    setBulkPreview(null);
    setBulkError('');
    setBulkBusy(true);
    try {
      const res = await sendAttendanceParentReport({
        start_date: data.start_date,
        end_date: data.end_date,
        student_ids: capped.map((r) => r.student_id),
        include_student: false,
        dry_run: true,
      });
      if (seq !== bulkSeq.current) return;
      if (!res.success || !res.data) {
        setBulkError(res.error || 'Önizleme alınamadı.');
        return;
      }
      setBulkPreview(res.data);
    } catch {
      if (seq === bulkSeq.current) setBulkError('Önizleme alınamadı.');
    } finally {
      if (seq === bulkSeq.current) setBulkBusy(false);
    }
  };

  const confirmBulkSend = async () => {
    if (!data || !bulkTargets?.length) return;
    setBulkBusy(true);
    setBulkError('');
    try {
      const res = await sendAttendanceParentReport({
        start_date: data.start_date,
        end_date: data.end_date,
        student_ids: bulkTargets.map((r) => r.student_id),
        include_student: false,
        dry_run: false,
      });
      if (!res.success || !res.data) {
        setBulkError(res.error || 'Gönderim başarısız.');
        return;
      }
      const queued = res.data.queued ?? 0;
      if (queued === 0) {
        const reason = res.data.failed
          ? `${res.data.failed} gönderim başarısız oldu.`
          : res.data.already_sent
            ? 'Seçilen öğrencilerin raporu daha önce gönderilmiş.'
            : 'Hiçbir veli raporu sıraya alınamadı.';
        setBulkError(reason);
        return;
      }
      showToast(`${queued} veli raporu sıraya alındı.`);
      setBulkTargets(null);
      setBulkPreview(null);
      void loadAnalytics();
    } catch {
      setBulkError('Gönderim başarısız.');
    } finally {
      setBulkBusy(false);
    }
  };

  const yoklamaHref = portal === 'admin' ? '/admin/yoklama' : '/coach/yoklama';
  const kpis = data?.kpis;
  const filterOpts = data?.filter_options;

  const periodSubtitle = useMemo(() => {
    const yearLabel = activeEgitimYili ? `${activeEgitimYili.baslangic_yil}-${activeEgitimYili.bitis_yil}` : '';
    if (!data) return [activeSube?.ad, yearLabel].filter(Boolean).join(' · ') || 'Sınıf ve kütüphane analizi';
    const termTag = preset === 'term' && data.active_term ? data.active_term.name : null;
    return [
      activeSube?.ad,
      termTag,
      `${formatDateTR(data.start_date)} – ${formatDateTR(data.end_date)}`,
      `${data.kpis.tracked_students} takip edilen öğrenci`,
    ].filter(Boolean).join(' · ');
  }, [activeEgitimYili, activeSube?.ad, data, preset]);

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <div className={styles.heroLeft}>
            <span className={styles.heroIcon} aria-hidden><BarChart3 size={20} /></span>
            <div className={styles.heroText}>
              <h1 className={styles.heroTitle}>Devam Analizi</h1>
              <p className={styles.heroSub}>{periodSubtitle}</p>
            </div>
          </div>
          <div className={styles.heroActions}>
            <button type="button" className={styles.btn} disabled={!data?.students.length} onClick={() => handleExport()}>
              <Download size={15} aria-hidden /> Excel indir
            </button>
            <Link href={yoklamaHref} className={styles.btnPrimary}>
              <ClipboardCheck size={15} aria-hidden /> Günlük Yoklama
            </Link>
          </div>
        </div>
      </header>

      <div className={styles.controlBar} role="region" aria-label="Analiz filtreleri">
        <div className={styles.seg} role="group" aria-label="Tarih aralığı">
          {PRESETS.map((p) => {
            const title = p.value === 'term' && data?.active_term
              ? `${data.active_term.name} (${formatDateTR(data.active_term.start_date)} – ${formatDateTR(data.active_term.end_date)})`
              : undefined;
            return (
              <button
                key={p.value}
                type="button"
                className={styles.segBtn}
                aria-pressed={preset === p.value}
                title={title}
                onClick={() => setPreset(p.value)}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        {preset === 'custom' && (
          <>
            <div className={styles.customDates}>
              <div className={styles.datePickWrap}>
                <AppDatePicker
                  size="small"
                  ariaLabel="Başlangıç tarihi"
                  allowClear={false}
                  maxDate={customEnd}
                  value={customStart}
                  onChange={(iso) => { if (iso) setCustomStart(iso); }}
                />
              </div>
              <span>–</span>
              <div className={styles.datePickWrap}>
                <AppDatePicker
                  size="small"
                  ariaLabel="Bitiş tarihi"
                  allowClear={false}
                  minDate={customStart}
                  maxDate={today}
                  value={customEnd}
                  onChange={(iso) => { if (iso) setCustomEnd(iso); }}
                />
              </div>
            </div>
            <button type="button" className={styles.btnGhost} onClick={() => setPreset('30d')}>
              <ArrowLeft size={13} aria-hidden /> 30 güne dön
            </button>
          </>
        )}

        <div className={styles.seg} role="group" aria-label="Yoklama kaynağı">
          {SOURCES.map((s) => (
            <button
              key={s.value}
              type="button"
              className={styles.segBtn}
              aria-pressed={source === s.value}
              onClick={() => setSource(s.value)}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className={styles.filterDrops}>
          {(filterOpts?.classes?.length ?? 0) > 0 && (
            <div className={styles.filterDropWrap}>
              <AuraSelect
                size="sm"
                ariaLabel="Sınıf filtresi"
                value={classId}
                options={[
                  { value: '', label: 'Tüm sınıflar' },
                  ...(filterOpts?.classes ?? []).map((c) => ({ value: String(c.id), label: c.name })),
                ]}
                onChange={setClassId}
              />
            </div>
          )}
          {(filterOpts?.libraries?.length ?? 0) > 0 && (
            <div className={styles.filterDropWrap}>
              <AuraSelect
                size="sm"
                ariaLabel="Salon filtresi"
                value={libraryId}
                options={[
                  { value: '', label: 'Tüm salonlar' },
                  ...(filterOpts?.libraries ?? []).map((l) => ({ value: l.id, label: l.name })),
                ]}
                onChange={setLibraryId}
              />
            </div>
          )}
          {(filterOpts?.coaches?.length ?? 0) > 1 && (
            <div className={styles.filterDropWrap}>
              <AuraSelect
                size="sm"
                ariaLabel="Koç filtresi"
                value={coachId}
                options={[
                  { value: '', label: 'Tüm koçlar' },
                  ...(filterOpts?.coaches ?? []).map((c) => ({ value: String(c.id), label: c.name })),
                ]}
                onChange={setCoachId}
              />
            </div>
          )}
          {hasExtraFilters && (
            <button type="button" className={styles.btnGhost} onClick={clearFilters}>
              <X size={14} aria-hidden /> Temizle
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className={styles.alert}>
          <span>{error}</span>
          <button type="button" className={styles.btn} onClick={() => void loadAnalytics()}>Tekrar dene</button>
        </div>
      )}

      {!data && loading ? (
        <div className={styles.kpiGrid}>
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className={styles.skeleton} />)}
        </div>
      ) : data && kpis ? (
        <>
          <section className={styles.kpiGrid} aria-label="Temel metrikler">
            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <span className={styles.kpiLabel}>Genel katılım</span>
                <span className={styles.kpiIcon} data-tone="good"><CheckCircle2 size={17} aria-hidden /></span>
              </div>
              <strong className={styles.kpiVal}>{fmtPct(kpis.attendance_rate)}</strong>
              <div className={styles.kpiFoot}>
                {kpis.attendance_rate_delta !== null ? (
                  <span
                    className={styles.deltaBadge}
                    data-tone={kpis.attendance_rate_delta > 0 ? 'good' : kpis.attendance_rate_delta < 0 ? 'bad' : 'neutral'}
                  >
                    {kpis.attendance_rate_delta > 0 ? <ArrowUpRight size={11} aria-hidden /> : kpis.attendance_rate_delta < 0 ? <ArrowDownRight size={11} aria-hidden /> : null}
                    {`${kpis.attendance_rate_delta > 0 ? '+' : kpis.attendance_rate_delta < 0 ? '-' : ''}%${Math.abs(kpis.attendance_rate_delta).toFixed(1).replace('.', ',')}`}
                  </span>
                ) : null}
                <span>önceki döneme göre</span>
              </div>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <span className={styles.kpiLabel}>Devamsız gün</span>
                <span className={styles.kpiIcon} data-tone="bad"><TrendingDown size={17} aria-hidden /></span>
              </div>
              <strong className={styles.kpiVal}>{kpis.total_absent_days}</strong>
              <div className={styles.kpiFoot}>
                <span
                  className={styles.deltaBadge}
                  data-tone={kpis.absent_days_delta < 0 ? 'good' : kpis.absent_days_delta > 0 ? 'bad' : 'neutral'}
                >
                  {kpis.absent_days_delta > 0 ? `+${kpis.absent_days_delta}` : kpis.absent_days_delta} gün
                </span>
                <span>önceki: {kpis.prev_absent_days}</span>
              </div>
            </div>

            <button
              type="button"
              className={styles.kpiCard}
              data-active={tableTab === 'alarm'}
              onClick={() => jumpToTab('alarm')}
            >
              <div className={styles.kpiTop}>
                <span className={styles.kpiLabel}>Kritik risk</span>
                <span className={styles.kpiIcon} data-tone="bad"><AlertTriangle size={17} aria-hidden /></span>
              </div>
              <strong className={styles.kpiVal}>{kpis.alarm_count}</strong>
              <div className={styles.kpiFoot}>
                <span>{kpis.attention_count} dikkat · {kpis.consecutive_alarm_count} ardışık</span>
              </div>
            </button>

            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <span className={styles.kpiLabel}>Geç / çıkış</span>
                <span className={styles.kpiIcon} data-tone="warn"><Clock size={17} aria-hidden /></span>
              </div>
              <strong className={styles.kpiVal}>{kpis.late_days}</strong>
              <div className={styles.kpiFoot}>
                <span>
                  {kpis.exit_days} çıkış · {kpis.excused_days} izinli
                  {kpis.not_at_desk_count > 0 ? ` · ${kpis.not_at_desk_count} masada değil` : ''}
                </span>
              </div>
            </div>

            <button
              type="button"
              className={styles.kpiCard}
              data-active={tableTab === 'pending'}
              onClick={() => jumpToTab('pending')}
            >
              <div className={styles.kpiTop}>
                <span className={styles.kpiLabel}>Takip bekleyen</span>
                <span className={styles.kpiIcon} data-tone="primary"><Bell size={17} aria-hidden /></span>
              </div>
              <strong className={styles.kpiVal}>{kpis.followup_pending_count}</strong>
              <div className={styles.kpiFoot}>
                <span>Bildirim bekleyen riskli</span>
              </div>
            </button>
          </section>

          <div className={styles.chartsRowTop}>
            <DailyTrendCard series={data.daily_series} todayISO={today} onSelectDate={handleSelectDate} />
            <StatusSourceCard totals={data.status_totals} sourceCompare={data.source_compare} />
          </div>

          <div className={styles.chartsRowMid}>
            <BreakdownCard breakdown={data.breakdown} onPick={handleBreakdownPick} />
            <WeekdayHeatmapCard heatmap={data.heatmap} />
          </div>

          <div ref={tableRef}>
            <StudentTrackingTable
              students={data.students}
              activeTab={tableTab}
              onTabChange={setTableTab}
              consecutiveThreshold={data.thresholds?.consecutive_absent_alarm ?? 2}
              onOpenStudent={setDrawerStudent}
              onDownloadPdf={(s) => void handleStudentPdf(s)}
              onExportSelected={(rows) => handleExport(rows)}
              onBulkNotify={(rows) => void openBulkNotify(rows)}
            />
          </div>
        </>
      ) : null}

      {drawerStudent && data && (
        <StudentAnalyticsDrawer
          student={drawerStudent}
          startDate={data.start_date}
          endDate={data.end_date}
          portal={portal}
          onClose={() => setDrawerStudent(null)}
          onNotified={() => void loadAnalytics()}
          onToast={showToast}
        />
      )}

      {bulkTargets && (
        <BulkNotifyModal
          targetsCount={bulkTargets.length}
          selectedTotal={bulkSelectedTotal}
          preview={bulkPreview}
          busy={bulkBusy}
          error={bulkError}
          onClose={() => { bulkSeq.current += 1; setBulkTargets(null); setBulkPreview(null); setBulkBusy(false); }}
          onConfirm={() => void confirmBulkSend()}
        />
      )}

      {toast && <div className={styles.toast} role="status">{toast}</div>}
    </div>
  );
}

function BulkNotifyModal({
  targetsCount,
  selectedTotal,
  preview,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  targetsCount: number;
  selectedTotal: number;
  preview: ParentReportResult | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  useEscape(onClose, !busy);
  useRestoreFocus();
  return (
    <>
      <button type="button" tabIndex={-1} className={styles.drawerBackdrop} aria-label="Kapat" onClick={() => { if (!busy) onClose(); }} />
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-label="Toplu veli raporu gönder"
        onKeyDown={trapFocus}
      >
        <header className={styles.drawerHead}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>Toplu veli raporu gönder</h3>
            <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--a-mute)' }}>
              Tek seferde en fazla 10 öğrenci · {targetsCount} alıcı grubu hazırlanıyor
            </p>
          </div>
          <button type="button" className={styles.closeBtn} disabled={busy} onClick={onClose} aria-label="Kapat" autoFocus>
            <X size={16} aria-hidden />
          </button>
        </header>
        <div className={styles.modalBody}>
          {selectedTotal > 10 && (
            <div role="status" className={styles.warnBanner}>
              Seçilen <strong>{selectedTotal}</strong> öğrenciden bu turda yalnızca ilk <strong>10</strong> öğrenciye gönderim yapılacak.
            </div>
          )}
          {busy && !preview ? (
            <div className={styles.skeleton} style={{ height: 90 }} />
          ) : preview?.students ? (
            preview.students.map((row) => (
              <div key={row.student_id} className={styles.modalRow}>
                <div>
                  <strong>{row.student}</strong>
                  <div style={{ fontSize: 11.5, color: 'var(--a-mute)' }}>
                    {row.absent} devamsız · {row.late} geç · {row.recipients} alıcı
                  </div>
                </div>
                {row.blocked ? (
                  <span style={{ fontSize: 11.5, color: 'var(--a-bad)', fontWeight: 600 }}>{row.blocked}</span>
                ) : (
                  <span className={styles.sevBadge} data-sev="none">Hazır</span>
                )}
              </div>
            ))
          ) : null}
          {error && <p style={{ margin: 0, color: 'var(--a-bad)', fontSize: 12.5 }}>{error}</p>}
        </div>
        <footer className={styles.drawerFoot} style={{ justifyContent: 'flex-end' }}>
          <button type="button" className={styles.btn} onClick={onClose}>Vazgeç</button>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={busy || !preview}
            onClick={onConfirm}
          >
            <Send size={14} aria-hidden />
            {busy ? 'Gönderiliyor…' : 'Veli raporlarını gönder'}
          </button>
        </footer>
      </div>
    </>
  );
}
