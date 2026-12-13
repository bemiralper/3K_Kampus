'use client';

import { useMemo, useState } from 'react';
import { Download, Search, X } from 'lucide-react';
import type { ClassPeriodCode, CoachDayRoster, CoachDayRosterRow, CoachDayRosterStatus } from '@/lib/academic-api';
import { exportYoklamaStatusList, type YoklamaExportFormat } from '@/lib/yoklama-status-export';
import { trapFocus, useEscape } from './AttendanceNotifySheet';
import { STATUS_ORDER, initials } from './attendance-utils';
import styles from './Yoklama.module.css';

type Period = 'all' | ClassPeriodCode;

const STATUS_TEXT: Record<CoachDayRosterStatus, string> = { PRESENT: 'Var', LATE: 'Geç', ABSENT: 'Yok', EXCUSED: 'İzinli' };
const COUNT_KEY: Record<CoachDayRosterStatus, keyof CoachDayRoster['counts']> = {
  PRESENT: 'present', LATE: 'late', ABSENT: 'absent', EXCUSED: 'excused',
};
const PERIODS: { value: Period; label: string }[] = [
  { value: 'all', label: 'Tüm periyotlar' },
  { value: 'MORNING', label: 'Sabah' },
  { value: 'AFTERNOON', label: 'Öğle' },
  { value: 'EVENING', label: 'Akşam' },
];
const FORMATS: { value: YoklamaExportFormat; label: string }[] = [
  { value: 'pdf', label: 'PDF' },
  { value: 'xlsx', label: 'Excel' },
  { value: 'csv', label: 'CSV' },
];

function toggle<T>(list: T[], value: T) {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function filterRows(rows: CoachDayRosterRow[], statuses: CoachDayRosterStatus[], classIds: number[], period: Period, query = '') {
  const q = query.trim().toLocaleLowerCase('tr');
  return rows.filter((row) => (
    (!statuses.length || statuses.includes(row.status))
    && (!classIds.length || classIds.includes(row.classroom_id))
    && (period === 'all' || row.period === period)
    && (!q || `${row.student_name} ${row.classroom_ad}`.toLocaleLowerCase('tr').includes(q))
  ));
}

export default function DayStatusList({
  data,
  loading,
  error,
  dateLabel,
  onRetry,
  onOpenClass,
}: {
  data: CoachDayRoster | null;
  loading: boolean;
  error: boolean;
  dateLabel: string;
  onRetry: () => void;
  onOpenClass: (classroomId: number) => void;
}) {
  const [statuses, setStatuses] = useState<CoachDayRosterStatus[]>([]);
  const [period, setPeriod] = useState<Period>('all');
  const [classIds, setClassIds] = useState<number[]>([]);
  const [query, setQuery] = useState('');
  const [exportOpen, setExportOpen] = useState(false);

  const allRows = useMemo(() => data?.rows ?? [], [data]);
  const rows = useMemo(() => filterRows(allRows, statuses, classIds, period, query), [allRows, classIds, period, query, statuses]);
  const groups = useMemo(() => {
    const map = new Map<string, CoachDayRosterRow[]>();
    rows.forEach((row) => map.set(row.classroom_ad || 'Sınıf', [...(map.get(row.classroom_ad || 'Sınıf') || []), row]));
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, 'tr', { numeric: true }));
  }, [rows]);
  const counts = data?.counts ?? { present: 0, late: 0, absent: 0, excused: 0, total: 0 };

  if (error) {
    return (
      <div role="alert" className={styles.alert}>
        <span>Günlük liste yüklenemedi.</span>
        <button type="button" className={styles.btn} onClick={onRetry}>Tekrar dene</button>
      </div>
    );
  }
  if (loading && !data) return <div className={styles.panel}><div className={styles.state} role="status">Günlük liste yükleniyor…</div></div>;

  return (
    <section className={`${styles.panel} ${styles.stack}`} aria-label="Günlük liste">
      <div className={styles.toolbar}>
        <div>
          <h2>Gelme durumu</h2>
          <p className={styles.sub}>{counts.total ? `${rows.length} / ${counts.total} kayıt · ${dateLabel}` : `${dateLabel} · henüz kayıt yok`}</p>
        </div>
        <button type="button" className={styles.btn} disabled={!counts.total} onClick={() => setExportOpen(true)}>
          <Download size={16} aria-hidden /> İndir
        </button>
      </div>

      <div className={styles.statGrid} role="group" aria-label="Duruma göre süz">
        <button type="button" className={styles.stat} aria-pressed={!statuses.length} onClick={() => setStatuses([])}>
          <b>{counts.total}</b><span>Tümü</span>
        </button>
        {STATUS_ORDER.map((status) => (
          <button key={status} type="button" className={styles.stat} data-tone={status}
            aria-pressed={statuses.includes(status)} onClick={() => setStatuses((prev) => toggle(prev, status))}>
            <b>{counts[COUNT_KEY[status]]}</b><span>{STATUS_TEXT[status]}</span>
          </button>
        ))}
      </div>

      <div className={styles.filters}>
        <label className={styles.search}>
          <Search size={16} aria-hidden />
          <input type="search" placeholder="Öğrenci veya sınıf ara" aria-label="Öğrenci ara" value={query}
            onChange={(event) => setQuery(event.target.value)} />
        </label>
        <select className={styles.select} aria-label="Periyot" value={period} onChange={(event) => setPeriod(event.target.value as Period)}>
          {PERIODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </div>
      {(data?.classrooms.length ?? 0) > 1 && (
        <div className={`${styles.chips} ${styles.chipsScroll}`} role="group" aria-label="Sınıf">
          <button type="button" className={styles.chip} aria-pressed={!classIds.length} onClick={() => setClassIds([])}>Tüm sınıflar</button>
          {data?.classrooms.map((item) => (
            <button key={item.id} type="button" className={styles.chip} aria-pressed={classIds.includes(item.id)}
              onClick={() => setClassIds((prev) => toggle(prev, item.id))}>{item.ad}</button>
          ))}
        </div>
      )}

      {!counts.total ? (
        <div className={styles.state}>
          <h3>Bu gün kayıt yok</h3>
          <p>Yoklaması alınan öğrencilerin durumları burada listelenir.</p>
        </div>
      ) : !rows.length ? (
        <div className={styles.state}><h3>Bu filtrede kayıt yok</h3><p>Durum, periyot veya sınıf filtresini değiştirin.</p></div>
      ) : groups.map(([title, items]) => (
        <section key={title} className={styles.group} aria-label={title}>
          <h3 className={styles.groupTitle}>{title} · {items.length}</h3>
          <ul className={styles.list}>
            {items.map((row) => (
              <li key={row.record_id}>
                <button type="button" className={styles.listRow} onClick={() => onOpenClass(row.classroom_id)}>
                  <span className={styles.avatar} aria-hidden>{initials(row.student_name)}</span>
                  <span className={styles.listMain}>
                    <strong>{row.student_name}</strong>
                    <small>{[row.period_label, row.late_time, row.exit_time && `Çıkış ${row.exit_time}`, row.note].filter(Boolean).join(' · ')}</small>
                  </span>
                  <span className={styles.pill} data-status={row.status}>{row.status_display}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {exportOpen && data && (
        <ExportSheet data={data} dateLabel={dateLabel} initial={{ statuses, classIds, period }} onClose={() => setExportOpen(false)} />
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
  initial: { statuses: CoachDayRosterStatus[]; classIds: number[]; period: Period };
  onClose: () => void;
}) {
  const [format, setFormat] = useState<YoklamaExportFormat>('pdf');
  const [statuses, setStatuses] = useState(initial.statuses);
  const [classIds, setClassIds] = useState(initial.classIds);
  const [period, setPeriod] = useState(initial.period);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEscape(onClose);
  const rows = useMemo(() => filterRows(data.rows, statuses, classIds, period), [classIds, data.rows, period, statuses]);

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
          statuses.length ? statuses.map((s) => STATUS_TEXT[s]).join(', ') : 'Tüm durumlar',
          period === 'all' ? null : PERIODS.find((p) => p.value === period)?.label,
          classIds.length ? classIds.map((id) => data.classrooms.find((c) => c.id === id)?.ad).filter(Boolean).join(', ') : 'Tüm sınıflar',
        ].filter(Boolean).join(' · '),
        format,
        statuses,
        classroomIds: classIds,
        period,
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
      <button type="button" className={styles.sheetBackdrop} aria-label="Kapat" tabIndex={-1} onClick={onClose} />
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label="Durum listesini indir"
        onKeyDown={trapFocus}>
        <header className={styles.sheetHead}>
          <div><h3>Durum listesini indir</h3><p>{dateLabel} · {rows.length} kayıt</p></div>
          <button type="button" className={styles.iconBtn} onClick={onClose} aria-label="Kapat" autoFocus><X size={18} aria-hidden /></button>
        </header>
        <div className={styles.sheetBody}>
          <div className={styles.pickBlock}>
            <strong>Biçim</strong>
            <div className={styles.chips}>
              {FORMATS.map((item) => (
                <button key={item.value} type="button" className={styles.chip} aria-pressed={format === item.value}
                  onClick={() => setFormat(item.value)}>{item.label}</button>
              ))}
            </div>
          </div>
          <div className={styles.pickBlock}>
            <strong>Gelme durumu</strong>
            <div className={styles.chips}>
              <button type="button" className={styles.chip} aria-pressed={!statuses.length} onClick={() => setStatuses([])}>Tümü</button>
              {STATUS_ORDER.map((status) => (
                <button key={status} type="button" className={styles.chip} data-tone={status} aria-pressed={statuses.includes(status)}
                  onClick={() => setStatuses((prev) => toggle(prev, status))}>{STATUS_TEXT[status]}</button>
              ))}
            </div>
          </div>
          <div className={styles.pickBlock}>
            <strong>Periyot</strong>
            <div className={styles.chips}>
              {PERIODS.map((item) => (
                <button key={item.value} type="button" className={styles.chip} aria-pressed={period === item.value}
                  onClick={() => setPeriod(item.value)}>{item.value === 'all' ? 'Tümü' : item.label}</button>
              ))}
            </div>
          </div>
          {data.classrooms.length > 1 && (
            <div className={styles.pickBlock}>
              <strong>Sınıflar</strong>
              <div className={styles.chips}>
                <button type="button" className={styles.chip} aria-pressed={!classIds.length} onClick={() => setClassIds([])}>Tüm sınıflar</button>
                {data.classrooms.map((item) => (
                  <button key={item.id} type="button" className={styles.chip} aria-pressed={classIds.includes(item.id)}
                    onClick={() => setClassIds((prev) => toggle(prev, item.id))}>{item.ad}</button>
                ))}
              </div>
            </div>
          )}
          {error && <p role="alert" className={styles.errorText}>{error}</p>}
        </div>
        <footer className={styles.sheetFoot}>
          <button type="button" className={styles.btn} onClick={onClose}>Vazgeç</button>
          <button type="button" className={styles.btnPrimary} disabled={!rows.length || busy} onClick={() => void run()}>
            {busy ? 'Hazırlanıyor…' : `İndir (${rows.length})`}
          </button>
        </footer>
      </div>
    </>
  );
}
