'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Download, MessageCircle, Plus, Search, X } from 'lucide-react';
import {
  fetchAttendanceFollowup,
  fetchAttendanceFollowupAnalysis,
  type AttendanceAnalysisGroup,
  type AttendanceAnalysisPayload,
  type AttendanceFollowupPayload,
  type AttendanceFollowupStudent,
  type AttendancePeriodRow,
} from '@/lib/coaching-api';
import YoklamaStudentDrawer from '@/components/gorev/YoklamaStudentDrawer';
import DevamIzinModal from './DevamIzinModal';
import DevamVeliRapor from './DevamVeliRapor';
import {
  ANY_LIBRARY,
  EMPTY_OPTION,
  STATE_LABEL,
  compareTr,
  csvEscape,
  formatShort,
  hasAnyEvent,
  initials,
  libraryText,
  matchesStatus,
  mondayOf,
  periodPlace,
  periodText,
  rangeFor,
  rangeTitle,
  shiftISO,
  shiftMonthISO,
  sortRows,
  studentMeta,
  todayISO,
  type Mode,
  type Sort,
  type SortKey,
  type StatusFilter,
} from './devamUtils';
import styles from './devam.module.css';

const MODES: Array<[Mode, string]> = [
  ['today', 'Gün'],
  ['week', 'Hafta'],
  ['month', 'Ay'],
  ['term', 'Dönem'],
  ['custom', 'Aralık'],
];

const STATUS_OPTIONS: Array<[StatusFilter, string]> = [
  ['', 'Tüm durumlar'],
  ['absent', 'Gelmedi'],
  ['partial', 'Kısmi devamsız'],
  ['late', 'Geç kaldı'],
  ['exit', 'Çıkış yaptı'],
  ['excused', 'İzinli'],
  ['consecutive', 'Art arda gelmedi'],
  ['threshold', 'Eşiği aşan'],
];

const DEFAULT_SORT: Sort = { key: 'absent', dir: 'desc' };

type TodayGroup = {
  key: 'absent' | 'partial' | 'late' | 'exit' | 'excused';
  label: string;
  pick: (row: AttendanceFollowupStudent) => boolean;
  focus: (p: AttendancePeriodRow) => boolean;
};

const TODAY_GROUPS: TodayGroup[] = [
  { key: 'absent', label: 'Gelmedi', pick: (r) => r.today_absent, focus: (p) => p.status === 'absent' },
  { key: 'partial', label: 'Kısmi devamsız', pick: (r) => Boolean(r.today_partial), focus: (p) => p.status === 'absent' },
  { key: 'late', label: 'Geç geldi', pick: (r) => r.today_late, focus: (p) => p.status === 'late' },
  { key: 'exit', label: 'Çıkış yaptı', pick: (r) => r.today_exit, focus: (p) => Boolean(p.exit_time) },
  { key: 'excused', label: 'İzinli', pick: (r) => Boolean(r.today_excused), focus: (p) => p.status === 'excused' },
];

function readMode(value: string | null): Mode {
  return MODES.some(([m]) => m === value) ? (value as Mode) : 'today';
}

export default function DevamTakip() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const isCoach = pathname.startsWith('/coach');

  const [mode, setMode] = useState<Mode>(readMode(searchParams.get('mode')));
  const [anchor, setAnchor] = useState(searchParams.get('date') || todayISO());
  const [customStart, setCustomStart] = useState(searchParams.get('start_date') || shiftISO(todayISO(), -13));
  const [customEnd, setCustomEnd] = useState(searchParams.get('end_date') || todayISO());
  const [query, setQuery] = useState('');
  const [classId, setClassId] = useState(searchParams.get('class') || '');
  const [coachId, setCoachId] = useState(searchParams.get('coach') || '');
  const [libraryId, setLibraryId] = useState(searchParams.get('library') || '');
  const [status, setStatus] = useState<StatusFilter>('');
  const [onlyEvents, setOnlyEvents] = useState(true);
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT);
  const [studentId, setStudentId] = useState<number | null>(Number(searchParams.get('student') || 0) || null);
  const [izinFor, setIzinFor] = useState<number | null | undefined>(undefined);
  const [toast, setToast] = useState('');
  const [reportOpen, setReportOpen] = useState(false);

  const [data, setData] = useState<AttendanceFollowupPayload | null>(null);
  const [analysis, setAnalysis] = useState<AttendanceAnalysisPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const requestSeq = useRef(0);
  const autoJumped = useRef(Boolean(searchParams.get('date')));

  const params = useMemo(
    () => rangeFor(mode, anchor, customStart, customEnd),
    [anchor, customEnd, customStart, mode],
  );

  const syncUrl = useCallback((next: Record<string, string | null>) => {
    const sp = new URLSearchParams(searchParams.toString());
    for (const key of ['tab', 'range']) sp.delete(key);
    Object.entries(next).forEach(([key, value]) => {
      if (value) sp.set(key, value);
      else sp.delete(key);
    });
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
  }, [pathname, router, searchParams]);

  useEffect(() => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError('');
    const wantsAnalysis = mode !== 'today';
    Promise.all([
      fetchAttendanceFollowup(params),
      wantsAnalysis ? fetchAttendanceFollowupAnalysis(params) : Promise.resolve(null),
    ])
      .then(([listRes, analysisRes]) => {
        if (seq !== requestSeq.current) return;
        if (listRes.success && listRes.data) setData(listRes.data);
        else {
          setData(null);
          setError(listRes.error || 'Devamsızlık verisi yüklenemedi.');
        }
        setAnalysis(analysisRes && analysisRes.success && analysisRes.data ? analysisRes.data : null);
      })
      .catch(() => {
        if (seq !== requestSeq.current) return;
        setData(null);
        setError('Devamsızlık verisi yüklenemedi. Bağlantıyı kontrol edip tekrar deneyin.');
      })
      .finally(() => {
        if (seq === requestSeq.current) setLoading(false);
      });
  }, [mode, params, reloadKey]);

  const rows = useMemo(() => data?.students || [], [data]);
  const takenToday = useMemo(() => rows.filter((r) => (r.today_periods || []).length > 0).length, [rows]);
  const lastSchoolDate = data?.last_school_date || '';
  const dayIsEmpty = mode === 'today' && !loading && Boolean(data) && takenToday === 0;

  useEffect(() => {
    if (autoJumped.current || !dayIsEmpty || !lastSchoolDate || lastSchoolDate >= anchor) return;
    autoJumped.current = true;
    setAnchor(lastSchoolDate);
  }, [anchor, dayIsEmpty, lastSchoolDate]);

  const scoped = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    return rows.filter((row) => {
      if (classId === EMPTY_OPTION ? row.sinif_id || row.library_id : classId && String(row.sinif_id || '') !== classId) return false;
      if (coachId === EMPTY_OPTION ? row.coach_id : coachId && String(row.coach_id || '') !== coachId) return false;
      if (libraryId === ANY_LIBRARY ? !row.library_id : libraryId && String(row.library_id || '') !== libraryId) return false;
      if (q) {
        const hay = `${row.student_name} ${row.sinif_name || ''} ${row.library_name || ''} ${row.coach_name || ''}`.toLocaleLowerCase('tr-TR');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [classId, coachId, libraryId, query, rows]);

  const consecutiveAlarm = data?.thresholds?.consecutive_absent_alarm || 2;

  const tableRows = useMemo(() => {
    const filtered = scoped.filter((row) => {
      if (onlyEvents && !status && !hasAnyEvent(row)) return false;
      return matchesStatus(row, status, consecutiveAlarm);
    });
    return sortRows(filtered, sort);
  }, [consecutiveAlarm, onlyEvents, scoped, sort, status]);

  const totals = useMemo(() => {
    const t = {
      absentStudents: 0, absentDays: 0, partialStudents: 0, partialDays: 0,
      lateStudents: 0, lateDays: 0, exitStudents: 0, exitDays: 0,
      excusedStudents: 0, excusedDays: 0, threshold: 0, consecutive: 0,
    };
    for (const r of scoped) {
      if (r.absent_days) { t.absentStudents += 1; t.absentDays += r.absent_days; }
      if (r.partial_absent_days) { t.partialStudents += 1; t.partialDays += r.partial_absent_days; }
      if (r.late_days) { t.lateStudents += 1; t.lateDays += r.late_days; }
      if (r.exit_days) { t.exitStudents += 1; t.exitDays += r.exit_days; }
      if (r.excused_days) { t.excusedStudents += 1; t.excusedDays += r.excused_days; }
      if (r.severity === 'alarm' || r.severity === 'attention') t.threshold += 1;
      if (r.consecutive_absent >= Math.max(consecutiveAlarm, 2)) t.consecutive += 1;
    }
    return t;
  }, [consecutiveAlarm, scoped]);

  const todayGroups = useMemo(() => TODAY_GROUPS.map((group) => ({
    ...group,
    rows: scoped
      .filter(group.pick)
      .sort((a, b) => compareTr(a.sinif_name || a.library_name || '~', b.sinif_name || b.library_name || '~') || compareTr(a.student_name, b.student_name)),
  })), [scoped]);

  const libraries = data?.filters?.libraries || [];
  const libraryCount = rows.filter((r) => r.library_id).length;
  const noClassCount = rows.filter((r) => !r.sinif_id && !r.library_id).length;
  const noCoachCount = rows.filter((r) => !r.coach_id).length;

  const changeMode = (next: Mode) => {
    setMode(next);
    setStatus('');
    if (next === 'custom') {
      setCustomStart(params.start_date || shiftISO(anchor, -13));
      setCustomEnd(params.end_date || anchor);
    }
    syncUrl({ mode: next === 'today' ? null : next });
  };

  const step = (dir: -1 | 1) => {
    let next = anchor;
    if (mode === 'today') next = shiftISO(anchor, dir);
    else if (mode === 'week') next = shiftISO(mondayOf(anchor), dir * 7);
    else if (mode === 'month') next = shiftMonthISO(anchor, dir);
    setAnchor(next);
    syncUrl({ date: next });
  };

  const pickDate = (value: string) => {
    if (!value) return;
    setAnchor(value);
    syncUrl({ date: value });
  };

  const openStudent = (id: number) => {
    setStudentId(id);
    syncUrl({ student: String(id) });
  };

  const closeStudent = useCallback(() => {
    setStudentId(null);
    syncUrl({ student: null });
  }, [syncUrl]);

  const setClassFilter = (value: string) => {
    setClassId(value);
    syncUrl({ class: value || null });
  };

  const setCoachFilter = (value: string) => {
    setCoachId(value);
    syncUrl({ coach: value || null });
  };

  const setLibraryFilter = (value: string) => {
    setLibraryId(value);
    syncUrl({ library: value || null });
  };

  const openGroup = (kind: 'class' | 'coach' | 'library', name: string) => {
    const list = kind === 'class' ? data?.filters?.classes : kind === 'coach' ? data?.filters?.coaches : libraries;
    const id = String(list?.find((item) => compareTr(item.name, name) === 0)?.id || '');
    if (!id) return;
    if (kind === 'class') setClassFilter(id);
    else if (kind === 'coach') setCoachFilter(id);
    else setLibraryFilter(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const toggleSort = (key: SortKey) => {
    setSort((prev) => {
      if (prev.key === key) return { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' };
      return { key, dir: key === 'name' ? 'asc' : 'desc' };
    });
  };

  const exportCsv = () => {
    const header = ['Öğrenci', 'Sınıf', 'Kütüphane', 'Koç', 'Gelmedi (gün)', 'Kısmi (gün)', 'Geç (gün)', 'Son geç saati',
      'Çıkış (gün)', 'İzinli (gün)', 'Art arda', 'Son devamsızlık'];
    const lines = tableRows.map((r) => [
      r.student_name, r.sinif_name || '', libraryText(r), r.coach_name || '', r.absent_days, r.partial_absent_days || 0,
      r.late_days, r.last_late_time || '', r.exit_days, r.excused_days || 0, r.consecutive_absent,
      r.last_absent_date || '',
    ].map(csvEscape).join(';'));
    const blob = new Blob([`\ufeff${[header.join(';'), ...lines].join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `devamsizlik-${data?.start_date || ''}_${data?.end_date || ''}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const reportIds = useMemo(
    () => scoped
      .filter((r) => r.absent_days || r.partial_absent_days || r.late_days || r.exit_days)
      .map((r) => r.student_id),
    [scoped],
  );
  const reportRange = useMemo(() => {
    const start = data?.start_date;
    const today = todayISO();
    if (!start || start > today) return null;
    const end = data?.end_date && data.end_date < today ? data.end_date : today;
    return { start, end };
  }, [data?.end_date, data?.start_date]);

  const izinStudents = useMemo(
    () => rows.map((r) => ({ id: r.student_id, name: r.student_name, sinif: r.sinif_name || r.library_name || undefined })),
    [rows],
  );

  const activeChips: Array<{ label: string; clear: () => void }> = [];
  if (classId) {
    const name = classId === EMPTY_OPTION ? 'Sınıfı olmayan' : data?.filters?.classes.find((c) => String(c.id) === classId)?.name;
    activeChips.push({ label: `Sınıf: ${name || '—'}`, clear: () => setClassFilter('') });
  }
  if (coachId) {
    const name = coachId === EMPTY_OPTION ? 'Koçu olmayan' : data?.filters?.coaches.find((c) => String(c.id) === coachId)?.name;
    activeChips.push({ label: `Koç: ${name || '—'}`, clear: () => setCoachFilter('') });
  }
  if (libraryId) {
    const name = libraryId === ANY_LIBRARY ? 'Tüm salonlar' : libraries.find((l) => l.id === libraryId)?.name;
    activeChips.push({ label: `Kütüphane: ${name || '—'}`, clear: () => setLibraryFilter('') });
  }
  if (status) {
    activeChips.push({ label: STATUS_OPTIONS.find(([v]) => v === status)?.[1] || status, clear: () => setStatus('') });
  }
  if (query.trim()) activeChips.push({ label: `“${query.trim()}”`, clear: () => setQuery('') });

  const title = rangeTitle(mode, anchor, data?.start_date || params.start_date, data?.end_date || params.end_date);
  const statCard = (key: StatusFilter, label: string, value: number, sub: string, tone: string) => (
    <button
      key={key}
      type="button"
      className={`${styles.stat} ${status === key ? styles.statOn : ''}`}
      data-tone={tone}
      onClick={() => setStatus(status === key ? '' : key)}
      aria-pressed={status === key}
    >
      <span>{label}</span>
      <b>{value}</b>
      <small>{sub}</small>
    </button>
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>Devamsızlık takibi</h1>
          <p>Gelmeyen, geç gelen, çıkış yapan ve izinli öğrenciler. Sınıf ve kütüphane öğrencileri birlikte.</p>
        </div>
        <button type="button" className={styles.primary} onClick={() => setIzinFor(null)}>
          <Plus size={16} aria-hidden /> İzin ver
        </button>
      </header>

      <section className={styles.toolbar} aria-label="Tarih">
        <div className={styles.segment} role="group" aria-label="Görünüm">
          {MODES.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={mode === value ? styles.segmentOn : ''}
              aria-pressed={mode === value}
              onClick={() => changeMode(value)}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'custom' ? (
          <div className={styles.dateRange}>
            <input type="date" aria-label="Başlangıç" value={customStart} onChange={(e) => { setCustomStart(e.target.value); syncUrl({ start_date: e.target.value }); }} />
            <span>–</span>
            <input type="date" aria-label="Bitiş" value={customEnd} onChange={(e) => { setCustomEnd(e.target.value); syncUrl({ end_date: e.target.value }); }} />
          </div>
        ) : mode !== 'term' ? (
          <div className={styles.stepper}>
            <button type="button" className={styles.iconButton} onClick={() => step(-1)} aria-label="Önceki">
              <ChevronLeft size={18} aria-hidden />
            </button>
            <label className={styles.stepperLabel}>
              <strong>{title}</strong>
              <input type="date" aria-label="Tarih seç" value={anchor} onChange={(e) => pickDate(e.target.value)} />
            </label>
            <button type="button" className={styles.iconButton} onClick={() => step(1)} aria-label="Sonraki">
              <ChevronRight size={18} aria-hidden />
            </button>
            {anchor !== todayISO() ? (
              <button type="button" className={styles.link} onClick={() => pickDate(todayISO())}>Bugüne dön</button>
            ) : null}
          </div>
        ) : (
          <strong className={styles.stepperStatic}>{title}</strong>
        )}
      </section>

      <section className={styles.filters} aria-label="Süzgeç">
        <label className={styles.searchBox}>
          <Search size={16} aria-hidden />
          <input type="search" placeholder="Öğrenci, sınıf veya koç ara" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <select aria-label="Sınıf" value={classId} onChange={(e) => setClassFilter(e.target.value)}>
          <option value="">Tüm sınıflar</option>
          {(data?.filters?.classes || []).slice().sort((a, b) => compareTr(a.name, b.name)).map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
          {noClassCount ? <option value={EMPTY_OPTION}>Sınıfı olmayan ({noClassCount})</option> : null}
        </select>
        {libraries.length ? (
          <select aria-label="Kütüphane" value={libraryId} onChange={(e) => setLibraryFilter(e.target.value)}>
            <option value="">Kütüphane: tümü</option>
            <option value={ANY_LIBRARY}>Kütüphane öğrencileri ({libraryCount})</option>
            {libraries.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        ) : null}
        {!isCoach ? (
          <select aria-label="Koç" value={coachId} onChange={(e) => setCoachFilter(e.target.value)}>
            <option value="">Tüm koçlar</option>
            {(data?.filters?.coaches || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            {noCoachCount ? <option value={EMPTY_OPTION}>Koçu olmayan ({noCoachCount})</option> : null}
          </select>
        ) : null}
        {mode !== 'today' ? (
          <select aria-label="Durum" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
            {STATUS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        ) : null}
        {activeChips.length ? (
          <div className={styles.chips}>
            {activeChips.map((chip) => (
              <button key={chip.label} type="button" className={styles.chip} onClick={chip.clear}>
                {chip.label} <X size={13} aria-label="Kaldır" />
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {toast ? (
        <div className={styles.toast} role="status">
          {toast}
          <button type="button" className={styles.iconButton} onClick={() => setToast('')} aria-label="Kapat"><X size={15} aria-hidden /></button>
        </div>
      ) : null}

      {loading && !data ? (
        <div className={styles.empty}>Yükleniyor…</div>
      ) : error ? (
        <div className={styles.empty} role="alert">
          {error}
          <button type="button" className={styles.secondary} onClick={() => setReloadKey((k) => k + 1)}>Tekrar dene</button>
        </div>
      ) : mode === 'today' ? (
        <TodayView
          loading={loading}
          groups={todayGroups}
          taken={takenToday}
          total={scoped.length}
          dayIsEmpty={dayIsEmpty}
          lastSchoolDate={lastSchoolDate}
          anchor={anchor}
          onJump={pickDate}
          onOpen={openStudent}
          onIzin={(id) => setIzinFor(id)}
        />
      ) : (
        <>
          <section className={styles.stats} aria-label="Özet" aria-busy={loading}>
            {statCard('absent', 'Gelmedi', totals.absentStudents, `${totals.absentDays} tam gün`, 'absent')}
            {statCard('partial', 'Kısmi devamsız', totals.partialStudents, `${totals.partialDays} gün`, 'partial')}
            {statCard('late', 'Geç kaldı', totals.lateStudents, `${totals.lateDays} gün`, 'late')}
            {statCard('exit', 'Çıkış yaptı', totals.exitStudents, `${totals.exitDays} gün`, 'exit')}
            {statCard('excused', 'İzinli', totals.excusedStudents, `${totals.excusedDays} gün`, 'excused')}
            {statCard('threshold', 'Eşiği aşan', totals.threshold, `${totals.consecutive} art arda`, 'alarm')}
          </section>

          <section className={styles.tableCard} aria-busy={loading}>
            <div className={styles.tableTop}>
              <strong>{tableRows.length} öğrenci</strong>
              <span className={styles.muted}>/ {scoped.length} kapsamda</span>
              {!status ? (
                <label className={styles.toggle}>
                  <input type="checkbox" checked={onlyEvents} onChange={(e) => setOnlyEvents(e.target.checked)} />
                  Yalnız kaydı olanlar
                </label>
              ) : null}
              <span className={styles.spacer} />
              <button type="button" className={styles.secondary} onClick={() => setReportOpen(true)}
                disabled={loading || !reportIds.length || !reportRange}
                title={reportRange ? undefined : 'Aralık bugünden sonra başlıyor'}>
                <MessageCircle size={15} aria-hidden /> Velilere rapor
              </button>
              <button type="button" className={styles.secondary} onClick={exportCsv} disabled={!tableRows.length}>
                <Download size={15} aria-hidden /> Excel (CSV)
              </button>
            </div>
            <RangeTable rows={tableRows} sort={sort} onSort={toggleSort} onOpen={openStudent} />
          </section>

          {analysis ? (
            <Breakdown
              analysis={analysis}
              isCoach={isCoach}
              noClassCount={noClassCount}
              noCoachCount={noCoachCount}
              onClass={(name) => openGroup('class', name)}
              onCoach={(name) => openGroup('coach', name)}
              onLibrary={(name) => openGroup('library', name)}
              onNoClass={() => setClassFilter(EMPTY_OPTION)}
              onNoCoach={() => setCoachFilter(EMPTY_OPTION)}
            />
          ) : null}
        </>
      )}

      {reportOpen && reportRange ? (
        <DevamVeliRapor
          studentIds={reportIds}
          start={reportRange.start}
          end={reportRange.end}
          onClose={() => setReportOpen(false)}
          onSent={setToast}
        />
      ) : null}

      {studentId ? (
        <YoklamaStudentDrawer studentId={studentId} date={params.date || anchor} rangeParams={params} onClose={closeStudent} onChanged={() => setReloadKey((k) => k + 1)} />
      ) : null}

      {izinFor !== undefined ? (
        <DevamIzinModal
          students={izinStudents}
          initialStudentId={izinFor}
          initialDate={mode === 'today' ? anchor : todayISO()}
          onClose={() => setIzinFor(undefined)}
          onSaved={(message) => {
            setIzinFor(undefined);
            setToast(message);
            setReloadKey((k) => k + 1);
          }}
        />
      ) : null}
    </div>
  );
}

function TodayView({
  loading,
  groups,
  taken,
  total,
  dayIsEmpty,
  lastSchoolDate,
  anchor,
  onJump,
  onOpen,
  onIzin,
}: {
  loading: boolean;
  groups: Array<TodayGroup & { rows: AttendanceFollowupStudent[] }>;
  taken: number;
  total: number;
  dayIsEmpty: boolean;
  lastSchoolDate: string;
  anchor: string;
  onJump: (iso: string) => void;
  onOpen: (id: number) => void;
  onIzin: (id: number) => void;
}) {
  if (dayIsEmpty) {
    return (
      <div className={styles.empty}>
        <strong>Bu gün yoklama alınmamış.</strong>
        {lastSchoolDate && lastSchoolDate < anchor ? (
          <button type="button" className={styles.secondary} onClick={() => onJump(lastSchoolDate)}>
            Son yoklama günü: {formatShort(lastSchoolDate)}
          </button>
        ) : null}
      </div>
    );
  }
  const flagged = groups.reduce((n, g) => n + g.rows.length, 0);
  return (
    <div className={styles.today} aria-busy={loading}>
      <p className={styles.todaySummary}>
        <b>{taken}</b> öğrencinin yoklaması var{total > taken ? `, ${total - taken} öğrencinin bu gün kaydı yok` : ''}.
      </p>
      <nav className={styles.todayNav} aria-label="Gruplar">
        {groups.map((g) => (
          <a key={g.key} href={`#devam-${g.key}`} data-tone={g.key} aria-disabled={!g.rows.length}>
            {g.label} <b>{g.rows.length}</b>
          </a>
        ))}
      </nav>
      {flagged === 0 ? (
        <div className={styles.empty}>Bu gün gelmeyen, geç kalan, çıkış yapan veya izinli öğrenci yok.</div>
      ) : (
        groups.filter((g) => g.rows.length).map((g) => (
          <section key={g.key} id={`devam-${g.key}`} className={styles.group} data-tone={g.key}>
            <h2>{g.label} <span>{g.rows.length}</span></h2>
            <ul>
              {g.rows.map((row) => (
                <li key={row.student_id}>
                  <button type="button" className={styles.person} onClick={() => onOpen(row.student_id)}>
                    <span className={styles.avatar} aria-hidden>{initials(row.student_name)}</span>
                    <span className={styles.who}>
                      <strong>{row.student_name}</strong>
                      <small>{studentMeta(row)}</small>
                    </span>
                  </button>
                  <span className={styles.periods}>
                    {(row.today_periods || []).map((p, i) => (
                      <span
                        key={`${p.source}:${p.period}:${p.place}:${i}`}
                        className={styles.period}
                        data-status={p.exit_time && p.status !== 'absent' ? 'exit' : p.status}
                        data-focus={g.focus(p) || undefined}
                      >
                        <em>{periodPlace(p)}</em> {periodText(p)}
                      </span>
                    ))}
                  </span>
                  {g.key === 'absent' || g.key === 'partial' ? (
                    <button type="button" className={styles.link} onClick={() => onIzin(row.student_id)}>İzinli yap</button>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function SortHeader({ label, k, sort, onSort, align = 'end' }: {
  label: string;
  k: SortKey;
  sort: Sort;
  onSort: (k: SortKey) => void;
  align?: 'start' | 'end';
}) {
  const active = sort.key === k;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} data-align={align}>
      <button type="button" onClick={() => onSort(k)}>
        {label}
        <span aria-hidden className={styles.sortMark}>{active ? (sort.dir === 'asc' ? '↑' : '↓') : ''}</span>
      </button>
    </th>
  );
}

function RangeTable({ rows, sort, onSort, onOpen }: {
  rows: AttendanceFollowupStudent[];
  sort: Sort;
  onSort: (k: SortKey) => void;
  onOpen: (id: number) => void;
}) {
  if (!rows.length) return <div className={styles.empty}>Bu süzgeçlerle öğrenci yok.</div>;
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <SortHeader label="Öğrenci" k="name" sort={sort} onSort={onSort} align="start" />
            <SortHeader label="Gelmedi" k="absent" sort={sort} onSort={onSort} />
            <SortHeader label="Kısmi" k="partial" sort={sort} onSort={onSort} />
            <SortHeader label="Geç" k="late" sort={sort} onSort={onSort} />
            <SortHeader label="Çıkış" k="exit" sort={sort} onSort={onSort} />
            <SortHeader label="İzinli" k="excused" sort={sort} onSort={onSort} />
            <SortHeader label="Art arda" k="consecutive" sort={sort} onSort={onSort} />
            <th scope="col" data-align="start">Son günler</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.student_id} onClick={() => onOpen(r.student_id)} data-severity={r.severity}>
              <td data-align="start">
                <button type="button" className={styles.rowLink} onClick={(e) => { e.stopPropagation(); onOpen(r.student_id); }}>
                  <strong>{r.student_name}</strong>
                  <small>{studentMeta(r)}</small>
                </button>
                {r.severity === 'alarm' || r.severity === 'attention' ? (
                  <span className={styles.badge} data-severity={r.severity} title={r.threshold_label}>
                    {r.severity === 'alarm' ? 'Alarm' : 'Dikkat'}
                  </span>
                ) : null}
              </td>
              <td><Num value={r.absent_days} tone="absent" /></td>
              <td><Num value={r.partial_absent_days || 0} tone="partial" /></td>
              <td>
                <Num value={r.late_days} tone="late" />
                {r.late_days && r.last_late_time ? <small className={styles.cellNote}>son {r.last_late_time}</small> : null}
              </td>
              <td><Num value={r.exit_days} tone="exit" /></td>
              <td><Num value={r.excused_days || 0} tone="excused" /></td>
              <td><Num value={r.consecutive_absent} tone="absent" /></td>
              <td data-align="start">
                <span className={styles.dots}>
                  {(r.recent_days || []).map((d) => (
                    <span key={d.date} className={styles.dot} data-state={d.state} title={`${formatShort(d.date)} · ${STATE_LABEL[d.state] || d.state}`} />
                  ))}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Num({ value, tone }: { value: number; tone: string }) {
  return <span className={styles.num} data-tone={value ? tone : undefined}>{value || '–'}</span>;
}

function rate(g: AttendanceAnalysisGroup) {
  return g.students ? g.absent_days / g.students : 0;
}

function Breakdown({ analysis, isCoach, noClassCount, noCoachCount, onClass, onCoach, onLibrary, onNoClass, onNoCoach }: {
  analysis: AttendanceAnalysisPayload;
  isCoach: boolean;
  noClassCount: number;
  noCoachCount: number;
  onClass: (name: string) => void;
  onCoach: (name: string) => void;
  onLibrary: (name: string) => void;
  onNoClass: () => void;
  onNoCoach: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const classes = analysis.by_class
    .filter((g) => g.name !== 'Sınıf yok' && (g.absent_days || g.late_days))
    .sort((a, b) => rate(b) - rate(a) || b.absent_days - a.absent_days || compareTr(a.name, b.name));
  const coaches = analysis.by_coach
    .filter((g) => g.name !== 'Koç yok')
    .sort((a, b) => (b.alarm + b.attention) - (a.alarm + a.attention) || rate(b) - rate(a) || compareTr(a.name, b.name));
  const salons = (analysis.by_library || [])
    .slice()
    .sort((a, b) => rate(b) - rate(a) || b.absent_days - a.absent_days || compareTr(a.name, b.name));
  const limit = showAll ? Infinity : 8;
  const maxRate = Math.max(...classes.map(rate), 0.0001);
  const maxSalonRate = Math.max(...salons.map(rate), 0.0001);

  return (
    <section className={styles.breakdown} aria-label="Kırılım">
      {noClassCount || (!isCoach && noCoachCount) ? (
        <div className={styles.notice}>
          {noClassCount ? (
            <button type="button" className={styles.link} onClick={onNoClass}>
              {noClassCount} öğrencinin bu dönem sınıfı görünmüyor
            </button>
          ) : null}
          {!isCoach && noCoachCount ? (
            <button type="button" className={styles.link} onClick={onNoCoach}>
              {noCoachCount} öğrencinin koçu yok
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={styles.breakdownGrid}>
        <div className={styles.panel}>
          <h2>Sınıflar <small>öğrenci başına devamsız gün</small></h2>
          {classes.length ? (
            <ul className={styles.bars}>
              {classes.slice(0, limit).map((g) => (
                <li key={g.name}>
                  <button type="button" onClick={() => onClass(g.name)}>
                    <span className={styles.barLabel}>
                      <strong>{g.name}</strong>
                      <small>{g.students} öğrenci · {g.absent_days} gün · {g.late_days} geç</small>
                    </span>
                    <span className={styles.bar}><span style={{ width: `${(rate(g) / maxRate) * 100}%` }} /></span>
                    <b>{rate(g).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}</b>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className={styles.muted}>Bu aralıkta sınıf bazında kayıt yok.</p>}
        </div>
        {salons.length ? (
          <div className={styles.panel}>
            <h2>Kütüphane salonları <small>öğrenci başına devamsız gün</small></h2>
            <ul className={styles.bars}>
              {salons.map((g) => (
                <li key={g.name}>
                  <button type="button" onClick={() => onLibrary(g.name)}>
                    <span className={styles.barLabel}>
                      <strong>{g.name}</strong>
                      <small>{g.students} öğrenci · {g.absent_days} gün · {g.late_days} geç</small>
                    </span>
                    <span className={styles.bar}><span style={{ width: `${(rate(g) / maxSalonRate) * 100}%` }} /></span>
                    <b>{rate(g).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}</b>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {!isCoach ? (
          <div className={styles.panel}>
            <h2>Koçlar <small>eşiği aşan öğrenci</small></h2>
            {coaches.length ? (
              <ul className={styles.coachList}>
                {coaches.slice(0, limit).map((g) => (
                  <li key={g.name}>
                    <button type="button" onClick={() => onCoach(g.name)}>
                      <strong>{g.name}</strong>
                      <small>{g.students} öğrenci · {g.absent_days} gün devamsız · {g.late_days} geç</small>
                      <span className={styles.coachFlags}>
                        {g.alarm ? <span className={styles.badge} data-severity="alarm">{g.alarm} alarm</span> : null}
                        {g.attention ? <span className={styles.badge} data-severity="attention">{g.attention} dikkat</span> : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className={styles.muted}>Koç ataması yok.</p>}
          </div>
        ) : null}
      </div>
      {classes.length > 8 || coaches.length > 8 ? (
        <button type="button" className={styles.link} onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Daha az göster' : 'Tümünü göster'}
        </button>
      ) : null}
    </section>
  );
}
