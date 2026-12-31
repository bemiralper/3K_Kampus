'use client';

import { useMemo, useState } from 'react';
import { Check, Download, FileCode2, FileSpreadsheet, FileText, PencilLine, Search, X } from 'lucide-react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import type {
  ClassPeriodCode,
  CoachDayRoster,
  CoachDayRosterRow,
  CoachDayRosterSource,
  CoachDayRosterStatus,
} from '@/lib/academic-api';
import {
  exportYoklamaStatusList,
  type YoklamaExportFormat,
  type YoklamaExportSource,
} from '@/lib/yoklama-status-export';
import { trapFocus, useEscape, useRestoreFocus } from './AttendanceNotifySheet';
import DropdownSelect from './DropdownSelect';
import { initials } from './attendance-utils';
import styles from './Yoklama.module.css';

type Period = 'all' | ClassPeriodCode;
type SourceFilter = YoklamaExportSource;

const BASE_STATUS_ORDER: CoachDayRosterStatus[] = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'];
const ALL_STATUS_ORDER: CoachDayRosterStatus[] = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED', 'NOT_AT_DESK'];

const STATUS_TEXT: Record<CoachDayRosterStatus, string> = {
  PRESENT: 'Var',
  LATE: 'Geç',
  ABSENT: 'Yok',
  EXCUSED: 'İzinli',
  NOT_AT_DESK: 'Masada Değil',
};

const COUNT_KEY: Record<CoachDayRosterStatus, 'present' | 'late' | 'absent' | 'excused' | 'not_at_desk'> = {
  PRESENT: 'present',
  LATE: 'late',
  ABSENT: 'absent',
  EXCUSED: 'excused',
  NOT_AT_DESK: 'not_at_desk',
};

const PERIOD_RANK: Record<string, number> = { MORNING: 0, AFTERNOON: 1, EVENING: 2 };
const PERIODS: { value: Period; label: string }[] = [
  { value: 'all', label: 'Tüm periyotlar' },
  { value: 'MORNING', label: 'Sabah' },
  { value: 'AFTERNOON', label: 'Öğle' },
  { value: 'EVENING', label: 'Akşam' },
];
const SOURCES: { value: SourceFilter; label: string }[] = [
  { value: 'all', label: 'Tümü' },
  { value: 'CLASS', label: 'Sınıf' },
  { value: 'LIBRARY', label: 'Kütüphane' },
];
const FORMATS: { value: YoklamaExportFormat; label: string; desc: string; tone: string }[] = [
  { value: 'pdf', label: 'PDF', desc: 'Yazdırılabilir rapor', tone: 'pdf' },
  { value: 'xlsx', label: 'Excel', desc: '.xlsx düzenli tablo', tone: 'xlsx' },
  { value: 'csv', label: 'CSV', desc: 'Ham veri çıktısı', tone: 'csv' },
];

function FormatIcon({ format }: { format: YoklamaExportFormat }) {
  if (format === 'xlsx') return <FileSpreadsheet size={18} aria-hidden />;
  if (format === 'csv') return <FileCode2 size={18} aria-hidden />;
  return <FileText size={18} aria-hidden />;
}

type StudentDayGroup = {
  studentId: number;
  studentName: string;
  source: CoachDayRosterSource;
  classroomId: number;
  libraryId: string | null;
  classroomAd: string;
  records: CoachDayRosterRow[];
};

function rowSource(row: CoachDayRosterRow): CoachDayRosterSource {
  return row.source === 'LIBRARY' ? 'LIBRARY' : 'CLASS';
}

function rowGroupKey(row: CoachDayRosterRow): string {
  if (row.group_key) return row.group_key;
  return rowSource(row) === 'LIBRARY'
    ? `library:${row.library_id || row.classroom_ad}`
    : `class:${row.classroom_id}`;
}

function toggle<T>(list: T[], value: T) {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function cleanName(name: string) {
  return name.replace(/\s+/g, ' ').trim();
}

function filterRows(
  rows: CoachDayRosterRow[],
  source: SourceFilter,
  statuses: CoachDayRosterStatus[],
  groupKey: string,
  period: Period,
  query = '',
  onlyIssues = false,
) {
  const q = query.trim().toLocaleLowerCase('tr');
  return rows.filter((row) => (
    (source === 'all' || rowSource(row) === source)
    && (!statuses.length || statuses.includes(row.status))
    && (!onlyIssues || row.status !== 'PRESENT' || Boolean(row.exit_time))
    && (!groupKey || rowGroupKey(row) === groupKey)
    && (period === 'all' || row.period === period)
    && (!q || `${row.student_name} ${row.classroom_ad} ${row.source_label || ''}`.toLocaleLowerCase('tr').includes(q))
  ));
}

function filterExportRows(
  rows: CoachDayRosterRow[],
  source: SourceFilter,
  statuses: CoachDayRosterStatus[],
  classIds: number[],
  libraryIds: string[],
  period: Period,
) {
  return rows.filter((row) => {
    const src = rowSource(row);
    if (source !== 'all' && src !== source) return false;
    if (statuses.length && !statuses.includes(row.status)) return false;
    if (classIds.length && (src !== 'CLASS' || !classIds.includes(row.classroom_id))) return false;
    if (libraryIds.length && (src !== 'LIBRARY' || !row.library_id || !libraryIds.includes(row.library_id))) return false;
    if (period !== 'all' && row.period !== period) return false;
    return true;
  });
}

export default function DayStatusList({
  data,
  loading,
  error,
  dateLabel,
  onRetry,
  onOpenClass,
  onOpenLibrary,
  onOpenStudent,
}: {
  data: CoachDayRoster | null;
  loading: boolean;
  error: boolean;
  dateLabel: string;
  onRetry: () => void;
  onOpenClass: (classroomId: number) => void;
  onOpenLibrary?: (libraryId: string) => void;
  onOpenStudent?: (studentId: number) => void;
}) {
  const [source, setSource] = useState<SourceFilter>('all');
  const [statuses, setStatuses] = useState<CoachDayRosterStatus[]>([]);
  const [period, setPeriod] = useState<Period>('all');
  const [groupKey, setGroupKey] = useState('');
  const [query, setQuery] = useState('');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const allRows = useMemo(() => data?.rows ?? [], [data]);
  const sortedClassrooms = useMemo(
    () => (data?.classrooms ?? []).slice().sort((a, b) => a.ad.localeCompare(b.ad, 'tr', { numeric: true })),
    [data?.classrooms],
  );
  const sortedLibraries = useMemo(
    () => (data?.libraries ?? []).slice().sort((a, b) => a.ad.localeCompare(b.ad, 'tr', { numeric: true })),
    [data?.libraries],
  );
  const hasLibraries = sortedLibraries.length > 0;
  const hasClasses = sortedClassrooms.length > 0;

  const sourceCounts = useMemo(() => {
    let cls = 0;
    let lib = 0;
    allRows.forEach((row) => {
      if (rowSource(row) === 'LIBRARY') lib += 1;
      else cls += 1;
    });
    return { all: allRows.length, CLASS: cls, LIBRARY: lib };
  }, [allRows]);

  const scopedRows = useMemo(
    () => filterRows(allRows, source, [], groupKey, period, query, onlyIssues),
    [allRows, groupKey, onlyIssues, period, query, source],
  );
  const counts = useMemo(() => {
    const out = { present: 0, late: 0, absent: 0, excused: 0, not_at_desk: 0, total: scopedRows.length };
    scopedRows.forEach((row) => {
      const key = COUNT_KEY[row.status];
      if (key) out[key] += 1;
    });
    return out;
  }, [scopedRows]);

  const showNotAtDesk = useMemo(
    () => counts.not_at_desk > 0 || statuses.includes('NOT_AT_DESK') || source === 'LIBRARY' || (data?.counts.not_at_desk ?? 0) > 0,
    [counts.not_at_desk, data?.counts.not_at_desk, source, statuses],
  );
  const visibleStatuses = showNotAtDesk ? ALL_STATUS_ORDER : BASE_STATUS_ORDER;

  const rows = useMemo(
    () => (statuses.length ? scopedRows.filter((row) => statuses.includes(row.status)) : scopedRows),
    [scopedRows, statuses],
  );

  const groups = useMemo(() => {
    const byGroup = new Map<string, {
      key: string;
      source: CoachDayRosterSource;
      sourceLabel: string;
      classroomId: number;
      libraryId: string | null;
      classroomAd: string;
      students: Map<number, StudentDayGroup>;
      recordCount: number;
    }>();
    rows.forEach((row) => {
      const src = rowSource(row);
      const key = rowGroupKey(row);
      const cname = row.classroom_ad || (src === 'LIBRARY' ? 'Kütüphane' : 'Sınıf');
      let bucket = byGroup.get(key);
      if (!bucket) {
        bucket = {
          key,
          source: src,
          sourceLabel: row.source_label || (src === 'LIBRARY' ? 'Kütüphane' : 'Sınıf'),
          classroomId: row.classroom_id,
          libraryId: row.library_id ?? null,
          classroomAd: cname,
          students: new Map(),
          recordCount: 0,
        };
        byGroup.set(key, bucket);
      }
      bucket.recordCount += 1;
      let student = bucket.students.get(row.student_id);
      if (!student) {
        student = {
          studentId: row.student_id,
          studentName: cleanName(row.student_name),
          source: src,
          classroomId: row.classroom_id,
          libraryId: row.library_id ?? null,
          classroomAd: cname,
          records: [],
        };
        bucket.students.set(row.student_id, student);
      }
      student.records.push(row);
    });
    return [...byGroup.values()]
      .sort((a, b) => {
        if (a.source !== b.source) return a.source === 'CLASS' ? -1 : 1;
        return a.classroomAd.localeCompare(b.classroomAd, 'tr', { numeric: true });
      })
      .map((bucket) => ({
        ...bucket,
        studentList: [...bucket.students.values()]
          .sort((a, b) => a.studentName.localeCompare(b.studentName, 'tr'))
          .map((s) => ({
            ...s,
            records: s.records.slice().sort((a, b) => (PERIOD_RANK[a.period] ?? 9) - (PERIOD_RANK[b.period] ?? 9)),
          })),
      }));
  }, [rows]);

  const groupOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    if (source !== 'LIBRARY') {
      sortedClassrooms.forEach((item) => {
        out.push({ value: `class:${item.id}`, label: source === 'all' && hasLibraries ? `${item.ad} · Sınıf` : item.ad });
      });
    }
    if (source !== 'CLASS') {
      sortedLibraries.forEach((item) => {
        out.push({ value: `library:${item.id}`, label: source === 'all' && hasClasses ? `${item.ad} · Kütüphane` : item.ad });
      });
    }
    const allLabel = source === 'CLASS' ? 'Tüm sınıflar' : source === 'LIBRARY' ? 'Tüm salonlar' : hasLibraries ? 'Tüm sınıf / salonlar' : 'Tüm sınıflar';
    return [{ value: '', label: allLabel }, ...out];
  }, [hasClasses, hasLibraries, sortedClassrooms, sortedLibraries, source]);

  const handleSourceChange = (next: SourceFilter) => {
    setSource(next);
    if (next === 'CLASS' && groupKey.startsWith('library:')) setGroupKey('');
    if (next === 'LIBRARY' && groupKey.startsWith('class:')) setGroupKey('');
  };

  const hasFilters = Boolean(source !== 'all' || statuses.length || period !== 'all' || groupKey || query.trim() || onlyIssues);
  const totalStudents = useMemo(() => new Set(rows.map((r) => r.student_id)).size, [rows]);

  const clearFilters = () => {
    setSource('all');
    setStatuses([]);
    setPeriod('all');
    setGroupKey('');
    setQuery('');
    setOnlyIssues(false);
  };

  const openGroup = (src: CoachDayRosterSource, classroomId: number, libraryId: string | null) => {
    if (src === 'LIBRARY') {
      if (libraryId && onOpenLibrary) onOpenLibrary(libraryId);
      return;
    }
    onOpenClass(classroomId);
  };

  const initialExportClassIds = groupKey.startsWith('class:') ? [Number(groupKey.slice(6))] : [];
  const initialExportLibraryIds = groupKey.startsWith('library:') ? [groupKey.slice(8)] : [];

  if (error) {
    return (
      <div role="alert" className={styles.alert}>
        <span>Günlük liste yüklenemedi.</span>
        <button type="button" className={styles.btn} onClick={onRetry}>Tekrar dene</button>
      </div>
    );
  }
  if (loading && !data) return <PageLoadingCard label="Günlük liste yükleniyor…" />;

  return (
    <section className={`${styles.panel} ${styles.stack}`} aria-label="Günlük liste">
      <div className={styles.toolbar}>
        <div>
          <h2>Gelme durumu</h2>
          <p className={styles.sub}>
            {allRows.length
              ? `${totalStudents} öğrenci · ${rows.length} kayıt · ${dateLabel}`
              : `${dateLabel} · henüz kayıt yok`}
          </p>
        </div>
        <div className={styles.filters}>
          {(hasLibraries || source !== 'all') && (
            <div className={styles.sourceSeg} role="group" aria-label="Yoklama kaynağı">
              {SOURCES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={styles.sourceSegBtn}
                  aria-pressed={source === item.value}
                  onClick={() => handleSourceChange(item.value)}
                >
                  {item.label}
                  {allRows.length > 0 && <small style={{ opacity: 0.72, fontVariantNumeric: 'tabular-nums' }}>{sourceCounts[item.value]}</small>}
                </button>
              ))}
            </div>
          )}
          <button type="button" className={styles.btn} disabled={!allRows.length} onClick={() => setExportOpen(true)}>
            <Download size={15} aria-hidden /> İndir
          </button>
        </div>
      </div>

      <div className={styles.statGrid} data-cols={visibleStatuses.length + 1} role="group" aria-label="Duruma göre süz">
        <button type="button" className={styles.stat} aria-pressed={!statuses.length} onClick={() => setStatuses([])}>
          <b>{counts.total}</b><span>Tümü</span>
        </button>
        {visibleStatuses.map((status) => (
          <button key={status} type="button" className={styles.stat} data-tone={status}
            aria-pressed={statuses.includes(status)} onClick={() => setStatuses((prev) => toggle(prev, status))}>
            <b>{counts[COUNT_KEY[status]]}</b><span>{STATUS_TEXT[status]}</span>
          </button>
        ))}
      </div>

      <div className={styles.filters}>
        <label className={styles.search}>
          <Search size={15} aria-hidden />
          <input
            type="search"
            placeholder={hasLibraries ? 'Öğrenci, sınıf, salon' : 'Öğrenci veya sınıf ara'}
            aria-label="Öğrenci ara"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {groupOptions.length > 2 && (
          <DropdownSelect
            ariaLabel={hasLibraries ? 'Sınıf veya salon' : 'Sınıf'}
            value={groupKey}
            options={groupOptions}
            onChange={(next) => setGroupKey(next)}
          />
        )}
        <DropdownSelect
          ariaLabel="Periyot"
          value={period}
          options={PERIODS.map((item) => ({ value: item.value, label: item.label }))}
          onChange={(next) => setPeriod(next as Period)}
        />
        <label className={styles.toggleChip} data-active={onlyIssues}>
          <input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} />
          Yalnız sorunlu / istisnalı
        </label>
        {hasFilters && (
          <button type="button" className={styles.btnGhost} onClick={clearFilters}>
            <X size={14} aria-hidden /> Temizle
          </button>
        )}
      </div>

      {!allRows.length ? (
        <div className={styles.state}>
          <h3>Seçili günde kayıt yok</h3>
          <p>Yoklaması alınan öğrencilerin durumları burada listelenir.</p>
        </div>
      ) : !groups.length ? (
        <div className={styles.state}>
          <h3>Bu filtrede kayıt yok</h3>
          <p>Kaynak, durum, periyot veya sınıf filtresini değiştirin.</p>
          {hasFilters && <button type="button" className={styles.btn} onClick={clearFilters}>Filtreleri temizle</button>}
        </div>
      ) : (
        <div className={styles.dayGroups}>
          {groups.map((bucket) => {
            const canEdit = bucket.source === 'LIBRARY' ? Boolean(bucket.libraryId && onOpenLibrary) : true;
            return (
              <section key={bucket.key} className={styles.dayCard} aria-label={bucket.classroomAd}>
                <header className={styles.dayCardHead}>
                  <div className={styles.dayCardTitle}>
                    <h3>{bucket.classroomAd}</h3>
                    {hasLibraries && (
                      <span className={styles.sourceBadge} data-source={bucket.source}>{bucket.sourceLabel}</span>
                    )}
                    <span className={styles.countPill}>{bucket.studentList.length} öğrenci</span>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      className={styles.miniBtn}
                      onClick={() => openGroup(bucket.source, bucket.classroomId, bucket.libraryId)}
                    >
                      <PencilLine size={13} aria-hidden /> Yoklamayı düzenle
                    </button>
                  )}
                </header>
                <ul className={styles.dayList}>
                  {bucket.studentList.map((student) => (
                    <li key={`${bucket.key}:${student.studentId}`}>
                      <button
                        type="button"
                        className={styles.dayRow}
                        onClick={() => (
                          onOpenStudent
                            ? onOpenStudent(student.studentId)
                            : openGroup(student.source, student.classroomId, student.libraryId)
                        )}
                      >
                        <span className={styles.avatar} aria-hidden>{initials(student.studentName)}</span>
                        <span className={styles.dayWho}>
                          <strong>{student.studentName}</strong>
                        </span>
                        <span className={styles.dayPills}>
                          {student.records.map((rec) => {
                            const detail = [rec.late_time, rec.exit_time && `çıkış ${rec.exit_time}`].filter(Boolean).join(' · ');
                            return (
                              <span
                                key={rec.record_id}
                                className={styles.dayPill}
                                data-status={rec.status}
                                title={rec.note || undefined}
                              >
                                <em>{rec.period_label}</em>
                                <span>{rec.status_display}{detail ? ` · ${detail}` : ''}</span>
                              </span>
                            );
                          })}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {exportOpen && data && (
        <ExportSheet
          data={data}
          dateLabel={dateLabel}
          initial={{
            source,
            statuses,
            classIds: initialExportClassIds,
            libraryIds: initialExportLibraryIds,
            period,
          }}
          onClose={() => setExportOpen(false)}
        />
      )}
    </section>
  );
}

function ExportSheet({
  data,
  dateLabel,
  initial,
  onClose,
}: {
  data: CoachDayRoster;
  dateLabel: string;
  initial: {
    source: SourceFilter;
    statuses: CoachDayRosterStatus[];
    classIds: number[];
    libraryIds: string[];
    period: Period;
  };
  onClose: () => void;
}) {
  const [format, setFormat] = useState<YoklamaExportFormat>('pdf');
  const [source, setSource] = useState<SourceFilter>(initial.source);
  const [statuses, setStatuses] = useState(initial.statuses);
  const [classIds, setClassIds] = useState(initial.classIds);
  const [libraryIds, setLibraryIds] = useState(initial.libraryIds);
  const [period, setPeriod] = useState(initial.period);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEscape(onClose, !busy);
  useRestoreFocus();

  const libraries = data.libraries ?? [];
  const hasLibraries = libraries.length > 0;
  const hasNotAtDesk = data.rows.some((r) => r.status === 'NOT_AT_DESK') || source === 'LIBRARY';
  const statusList = hasNotAtDesk ? ALL_STATUS_ORDER : BASE_STATUS_ORDER;

  const sourceTotals = useMemo(() => {
    let cls = 0;
    let lib = 0;
    data.rows.forEach((r) => {
      if (rowSource(r) === 'LIBRARY') lib += 1;
      else cls += 1;
    });
    return { all: data.rows.length, CLASS: cls, LIBRARY: lib };
  }, [data.rows]);

  const scopeRows = useMemo(
    () => filterExportRows(data.rows, source, [], classIds, libraryIds, period),
    [classIds, data.rows, libraryIds, period, source],
  );
  const statusCounts = useMemo(() => {
    const map: Record<CoachDayRosterStatus, number> = {
      PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0, NOT_AT_DESK: 0,
    };
    scopeRows.forEach((r) => { map[r.status] = (map[r.status] ?? 0) + 1; });
    return map;
  }, [scopeRows]);

  const rows = useMemo(
    () => (statuses.length ? scopeRows.filter((r) => statuses.includes(r.status)) : scopeRows),
    [scopeRows, statuses],
  );
  const studentCount = useMemo(() => new Set(rows.map((r) => r.student_id)).size, [rows]);
  const formatLabel = FORMATS.find((f) => f.value === format)?.label ?? format.toUpperCase();

  const handleSource = (next: SourceFilter) => {
    setSource(next);
    if (next === 'CLASS') setLibraryIds([]);
    if (next === 'LIBRARY') setClassIds([]);
  };

  async function run() {
    if (!rows.length) return;
    setBusy(true);
    setError('');
    try {
      await exportYoklamaStatusList({
        rows,
        date: data.date,
        dateLabel,
        filterSummary: [
          source === 'CLASS' ? 'Sınıf' : source === 'LIBRARY' ? 'Kütüphane' : 'Sınıf + Kütüphane',
          statuses.length ? statuses.map((s) => STATUS_TEXT[s]).join(', ') : 'Tüm durumlar',
          period === 'all' ? null : PERIODS.find((p) => p.value === period)?.label,
          classIds.length ? classIds.map((id) => data.classrooms.find((c) => c.id === id)?.ad).filter(Boolean).join(', ') : null,
          libraryIds.length ? libraryIds.map((id) => libraries.find((l) => l.id === id)?.ad).filter(Boolean).join(', ') : null,
        ].filter(Boolean).join(' · '),
        format,
        statuses,
        classroomIds: classIds,
        libraryIds,
        period,
        source,
      });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Dışa aktarma başarısız');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={styles.sheetBackdrop} aria-label="Kapat" tabIndex={-1} onClick={() => { if (!busy) onClose(); }} />
      <div className={`${styles.sheet} ${styles.expSheet}`} role="dialog" aria-modal="true" aria-label="Durum listesini indir"
        onKeyDown={trapFocus}>
        <header className={styles.sheetHead}>
          <div className={styles.sheetHeadMain}>
            <span className={styles.sheetHeadIcon} aria-hidden><Download size={18} /></span>
            <div>
              <h3>Durum listesini indir</h3>
              <p>{dateLabel} · {rows.length} kayıt · {studentCount} öğrenci</p>
            </div>
          </div>
          <button type="button" className={styles.sheetCloseBtn} disabled={busy} onClick={onClose} aria-label="Kapat" autoFocus>
            <X size={16} aria-hidden />
          </button>
        </header>

        <div className={styles.sheetBody}>
          <section className={styles.expSection}>
            <div className={styles.expSectionHead}>
              <span>Biçim</span>
            </div>
            <div className={styles.expFormatGrid} role="radiogroup" aria-label="Dosya biçimi">
              {FORMATS.map((item) => {
                const active = format === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={styles.expFormatCard}
                    data-tone={item.tone}
                    onClick={() => setFormat(item.value)}
                  >
                    <span className={styles.expFormatIcon} data-tone={item.tone}>
                      <FormatIcon format={item.value} />
                    </span>
                    <span className={styles.expFormatMeta}>
                      <strong>{item.label}</strong>
                      <small>{item.desc}</small>
                    </span>
                    {active && <span className={styles.expFormatCheck} aria-hidden><Check size={12} strokeWidth={3} /></span>}
                  </button>
                );
              })}
            </div>
          </section>

          <div className={styles.expSegGrid} data-single={!hasLibraries}>
            {hasLibraries && (
              <section className={styles.expSection}>
                <div className={styles.expSectionHead}>
                  <span>Kaynak</span>
                </div>
                <div className={styles.expSeg} role="group" aria-label="Kaynak">
                  {SOURCES.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={styles.expSegBtn}
                      aria-pressed={source === item.value}
                      onClick={() => handleSource(item.value)}
                    >
                      <span>{item.label}</span>
                      <b>{sourceTotals[item.value]}</b>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className={styles.expSection}>
              <div className={styles.expSectionHead}>
                <span>Periyot</span>
              </div>
              <div className={styles.expSeg} role="group" aria-label="Periyot">
                {PERIODS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className={styles.expSegBtn}
                    aria-pressed={period === item.value}
                    onClick={() => setPeriod(item.value)}
                  >
                    <span>{item.value === 'all' ? 'Tümü' : item.label}</span>
                  </button>
                ))}
              </div>
            </section>
          </div>

          <section className={styles.expSection}>
            <div className={styles.expSectionHead}>
              <span>Gelme durumu</span>
              {statuses.length > 0 && (
                <button type="button" className={styles.expLinkBtn} onClick={() => setStatuses([])}>
                  Tümünü göster
                </button>
              )}
            </div>
            <div className={styles.expStatusRow}>
              <button
                type="button"
                className={styles.expStatusPill}
                aria-pressed={!statuses.length}
                onClick={() => setStatuses([])}
              >
                <span>Tümü</span>
                <b>{scopeRows.length}</b>
              </button>
              {statusList.map((status) => (
                <button
                  key={status}
                  type="button"
                  className={styles.expStatusPill}
                  data-tone={status}
                  aria-pressed={statuses.includes(status)}
                  onClick={() => setStatuses((prev) => toggle(prev, status))}
                >
                  <i className={styles.expStatusDot} data-tone={status} aria-hidden />
                  <span>{STATUS_TEXT[status]}</span>
                  <b>{statusCounts[status]}</b>
                </button>
              ))}
            </div>
          </section>

          {source !== 'LIBRARY' && data.classrooms.length > 1 && (
            <section className={styles.expGroupBox}>
              <div className={styles.expSectionHead}>
                <span>Sınıflar</span>
                <span className={styles.expHint}>
                  {classIds.length ? `${classIds.length} seçili` : `Tümü (${data.classrooms.length})`}
                  {classIds.length > 0 && (
                    <> · <button type="button" className={styles.expLinkBtn} onClick={() => setClassIds([])}>Temizle</button></>
                  )}
                </span>
              </div>
              <div className={styles.expTagGrid}>
                <button
                  type="button"
                  className={styles.expTag}
                  aria-pressed={!classIds.length}
                  onClick={() => setClassIds([])}
                >
                  {!classIds.length && <Check size={12} strokeWidth={2.8} aria-hidden />}
                  Tüm sınıflar
                </button>
                {data.classrooms.map((item) => {
                  const selected = classIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={styles.expTag}
                      aria-pressed={selected}
                      onClick={() => setClassIds((prev) => toggle(prev, item.id))}
                    >
                      {selected && <Check size={12} strokeWidth={2.8} aria-hidden />}
                      {item.ad}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {source !== 'CLASS' && libraries.length > 0 && (
            <section className={styles.expGroupBox}>
              <div className={styles.expSectionHead}>
                <span>Kütüphane salonları</span>
                <span className={styles.expHint}>
                  {libraryIds.length ? `${libraryIds.length} seçili` : `Tümü (${libraries.length})`}
                  {libraryIds.length > 0 && (
                    <> · <button type="button" className={styles.expLinkBtn} onClick={() => setLibraryIds([])}>Temizle</button></>
                  )}
                </span>
              </div>
              <div className={styles.expTagGrid}>
                <button
                  type="button"
                  className={styles.expTag}
                  aria-pressed={!libraryIds.length}
                  onClick={() => setLibraryIds([])}
                >
                  {!libraryIds.length && <Check size={12} strokeWidth={2.8} aria-hidden />}
                  Tüm salonlar
                </button>
                {libraries.map((item) => {
                  const selected = libraryIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={styles.expTag}
                      aria-pressed={selected}
                      onClick={() => setLibraryIds((prev) => toggle(prev, item.id))}
                    >
                      {selected && <Check size={12} strokeWidth={2.8} aria-hidden />}
                      {item.ad}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {error && <p role="alert" className={styles.errorText}>{error}</p>}
        </div>

        <footer className={`${styles.sheetFoot} ${styles.expFoot}`}>
          <span className={styles.expFootMeta} data-empty={!rows.length}>
            {rows.length ? `${formatLabel} · ${rows.length} kayıt` : 'Bu filtrede kayıt yok'}
          </span>
          <div className={styles.expFootActions}>
            <button type="button" className={styles.btn} onClick={onClose}>Vazgeç</button>
            <button type="button" className={styles.btnPrimary} disabled={!rows.length || busy} onClick={() => void run()}>
              <Download size={15} aria-hidden />
              {busy ? 'Hazırlanıyor…' : `${formatLabel} indir (${rows.length})`}
            </button>
          </div>
        </footer>
      </div>
    </>
  );
}
