'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  Eye,
  FileDown,
  MessageSquare,
  Search,
  Send,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { AttendanceAnalyticsStudent } from '@/lib/coaching-api';
import {
  DAY_STATE_LABEL,
  SEVERITY_LABEL,
  fmtPct,
  formatDateTimeTR,
  initials,
} from './utils';
import styles from './analytics.module.css';

export type TrackingTab = 'all' | 'alarm' | 'consecutive' | 'rising' | 'lib_gap' | 'pending';
type SortKey = 'severity' | 'absent_days' | 'late_days' | 'attendance_rate' | 'consecutive_absent' | 'trend_delta';

const SEV_RANK = { alarm: 0, attention: 1, none: 2 };
const PAGE_SIZE = 50;

export default function StudentTrackingTable({
  students,
  activeTab,
  onTabChange,
  consecutiveThreshold,
  onOpenStudent,
  onDownloadPdf,
  onExportSelected,
  onBulkNotify,
}: {
  students: AttendanceAnalyticsStudent[];
  activeTab: TrackingTab;
  onTabChange: (tab: TrackingTab) => void;
  consecutiveThreshold: number;
  onOpenStudent: (student: AttendanceAnalyticsStudent) => void;
  onDownloadPdf: (student: AttendanceAnalyticsStudent) => void;
  onExportSelected: (rows: AttendanceAnalyticsStudent[]) => void;
  onBulkNotify: (rows: AttendanceAnalyticsStudent[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('severity');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [activeTab, query, sortKey, sortDir]);

  useEffect(() => {
    const valid = new Set(students.map((s) => s.student_id));
    setSelectedIds((prev) => {
      if (!prev.size) return prev;
      let changed = false;
      const next = new Set<number>();
      prev.forEach((id) => {
        if (valid.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [students]);

  const tabCounts = useMemo(() => {
    const threshold = Math.max(2, consecutiveThreshold || 2);
    let alarm = 0;
    let consecutive = 0;
    let rising = 0;
    let libGap = 0;
    let pending = 0;
    students.forEach((s) => {
      if (s.severity === 'alarm') alarm += 1;
      if (s.consecutive_absent >= threshold) consecutive += 1;
      if (s.trend_delta > 0 && s.recent_7d_absent >= 1) rising += 1;
      if ((s.class_only_gap_days ?? 0) > 0) libGap += 1;
      if (s.needs_followup) pending += 1;
    });
    return { all: students.length, alarm, consecutive, rising, lib_gap: libGap, pending };
  }, [consecutiveThreshold, students]);

  const filtered = useMemo(() => {
    const threshold = Math.max(2, consecutiveThreshold || 2);
    const q = query.trim().toLocaleLowerCase('tr');
    const base = students.filter((s) => {
      if (activeTab === 'alarm' && s.severity !== 'alarm') return false;
      if (activeTab === 'consecutive' && s.consecutive_absent < threshold) return false;
      if (activeTab === 'rising' && !(s.trend_delta > 0 && s.recent_7d_absent >= 1)) return false;
      if (activeTab === 'lib_gap' && !((s.class_only_gap_days ?? 0) > 0)) return false;
      if (activeTab === 'pending' && !s.needs_followup) return false;
      if (!q) return true;
      const hay = `${s.student_name} ${s.sinif_name} ${s.library_name} ${s.coach_name}`.toLocaleLowerCase('tr');
      return hay.includes(q);
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    return base.slice().sort((a, b) => {
      if (sortKey === 'severity') {
        const d = (SEV_RANK[a.severity] - SEV_RANK[b.severity]) * mult;
        if (d !== 0) return d;
        return (b.consecutive_absent - a.consecutive_absent) || (b.absent_days - a.absent_days) || a.student_name.localeCompare(b.student_name, 'tr');
      }
      const av = sortKey === 'attendance_rate' ? (a.attendance_rate ?? 101) : a[sortKey];
      const bv = sortKey === 'attendance_rate' ? (b.attendance_rate ?? 101) : b[sortKey];
      if (av !== bv) return (av - bv) * mult;
      return a.student_name.localeCompare(b.student_name, 'tr');
    });
  }, [activeTab, consecutiveThreshold, query, sortDir, sortKey, students]);

  const visibleRows = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);
  const remainingCount = Math.max(0, filtered.length - visibleRows.length);
  const visibleIds = useMemo(() => visibleRows.map((s) => s.student_id), [visibleRows]);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const someVisibleSelected = !allVisibleSelected && visibleIds.some((id) => selectedIds.has(id));
  const selectedStudents = useMemo(
    () => students.filter((s) => selectedIds.has(s.student_id)),
    [selectedIds, students],
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'attendance_rate' || key === 'severity' ? 'asc' : 'desc');
    }
  };

  const toggleRow = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown size={12} aria-hidden />;
    return sortDir === 'asc' ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />;
  };

  const getAriaSort = (key: SortKey): 'ascending' | 'descending' | 'none' => {
    if (sortKey !== key) return 'none';
    return sortDir === 'asc' ? 'ascending' : 'descending';
  };

  return (
    <section className={`${styles.panel} ${styles.trackingPanel}`} aria-label="Öğrenci takip tablosu">
      <div className={styles.panelHead}>
        <div>
          <h2>Öğrenci takip listesi</h2>
          <p>Son 14 günlük devam şeridi, trend ve bildirim durumu — detay için satıra tıklayın</p>
        </div>
      </div>

      <div className={styles.tableTop}>
        <div className={styles.tabBar} role="tablist" aria-label="Öğrenci görünümleri">
          <button type="button" role="tab" className={styles.tabBtn} aria-selected={activeTab === 'all'} onClick={() => onTabChange('all')}>
            Tümü <b>{tabCounts.all}</b>
          </button>
          <button type="button" role="tab" className={styles.tabBtn} data-tone="alarm" aria-selected={activeTab === 'alarm'} onClick={() => onTabChange('alarm')}>
            Kritik <b>{tabCounts.alarm}</b>
          </button>
          <button type="button" role="tab" className={styles.tabBtn} aria-selected={activeTab === 'consecutive'} onClick={() => onTabChange('consecutive')}>
            Ardışık <b>{tabCounts.consecutive}</b>
          </button>
          <button type="button" role="tab" className={styles.tabBtn} aria-selected={activeTab === 'rising'} onClick={() => onTabChange('rising')}>
            Yükselişte <b>{tabCounts.rising}</b>
          </button>
          <button
            type="button"
            role="tab"
            className={styles.tabBtn}
            aria-selected={activeTab === 'lib_gap'}
            onClick={() => onTabChange('lib_gap')}
            title="Sınıfta var ama aynı gün kütüphanede yok olan öğrenciler"
          >
            Sınıf var / Küt. yok <b>{tabCounts.lib_gap}</b>
          </button>
          <button type="button" role="tab" className={styles.tabBtn} aria-selected={activeTab === 'pending'} onClick={() => onTabChange('pending')}>
            Takip bekleyen <b>{tabCounts.pending}</b>
          </button>
        </div>

        <label className={styles.searchBox}>
          <Search size={15} aria-hidden />
          <input
            type="search"
            placeholder="Öğrenci, sınıf, salon veya koç ara"
            aria-label="Öğrenci ara"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>

      {!filtered.length ? (
        <div className={styles.chartEmpty} style={{ height: 150 }}>
          {students.length ? 'Bu filtrede öğrenci bulunamadı.' : 'Henüz öğrenci kaydı yok.'}
        </div>
      ) : (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.checkCell}>
                  <input
                    type="checkbox"
                    className={styles.checkInput}
                    checked={allVisibleSelected}
                    ref={(el) => { if (el) el.indeterminate = someVisibleSelected; }}
                    onChange={toggleAllVisible}
                    aria-label="Görünen satırların tümünü seç"
                  />
                </th>
                <th>Öğrenci</th>
                <th>Son 14 gün</th>
                <th aria-sort={getAriaSort('attendance_rate')}>
                  <button type="button" className={styles.sortBtn} data-active={sortKey === 'attendance_rate'} onClick={() => toggleSort('attendance_rate')}>
                    Katılım {renderSortIcon('attendance_rate')}
                  </button>
                </th>
                <th aria-sort={getAriaSort('absent_days')}>
                  <button type="button" className={styles.sortBtn} data-active={sortKey === 'absent_days'} onClick={() => toggleSort('absent_days')}>
                    Yok {renderSortIcon('absent_days')}
                  </button>
                </th>
                <th className={styles.colLate} aria-sort={getAriaSort('late_days')}>
                  <button type="button" className={styles.sortBtn} data-active={sortKey === 'late_days'} onClick={() => toggleSort('late_days')}>
                    Geç {renderSortIcon('late_days')}
                  </button>
                </th>
                <th className={styles.colTrend} aria-sort={getAriaSort('trend_delta')}>
                  <button type="button" className={styles.sortBtn} data-active={sortKey === 'trend_delta'} onClick={() => toggleSort('trend_delta')}>
                    7G Trend {renderSortIcon('trend_delta')}
                  </button>
                </th>
                <th className={styles.colNotif}>Bildirim</th>
                <th className={styles.colAct} style={{ textAlign: 'right' }}>İşlem</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((s) => {
                const selected = selectedIds.has(s.student_id);
                const rateTone = s.attendance_rate === null ? 'good' : s.attendance_rate < 80 ? 'bad' : s.attendance_rate < 90 ? 'warn' : 'good';
                const metaParts = [s.sinif_name, s.library_name ? (s.library_seat ? `${s.library_name} (${s.library_seat})` : s.library_name) : ''].filter(Boolean);
                const trendDir = s.trend_delta > 0 ? 'up' : s.trend_delta < 0 ? 'down' : 'flat';
                return (
                  <tr
                    key={s.student_id}
                    data-selected={selected}
                    tabIndex={0}
                    onClick={() => onOpenStudent(s)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenStudent(s);
                      }
                    }}
                  >
                    <td className={styles.checkCell} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className={styles.checkInput}
                        checked={selected}
                        onChange={() => toggleRow(s.student_id)}
                        aria-label={`${s.student_name} seç`}
                      />
                    </td>
                    <td className={styles.colStudent}>
                      <div className={styles.studentCell}>
                        <span className={styles.avatar}>
                          {s.photo_url ? <img src={s.photo_url} alt="" /> : initials(s.student_name)}
                        </span>
                        <div className={styles.studentMeta}>
                          <strong title={s.student_name}>{s.student_name}</strong>
                          <div className={styles.studentSubLine}>
                            {s.severity !== 'none' && (
                              <span className={styles.sevBadge} data-sev={s.severity} title={s.threshold_label || undefined}>
                                {SEVERITY_LABEL[s.severity]}
                              </span>
                            )}
                            <small title={s.coach_name ? `${metaParts.join(' · ')} · ${s.coach_name}` : metaParts.join(' · ')}>
                              {metaParts.join(' · ') || s.coach_name || 'Bilgi yok'}
                            </small>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className={styles.colStrip}>
                      <div className={styles.strip14} aria-label="Son 14 gün devam durumu">
                        {s.last_14_days.map((d) => (
                          <span
                            key={d.date}
                            className={styles.stripDot}
                            data-state={d.state}
                            title={`${d.label}: ${DAY_STATE_LABEL[d.state] || d.state}`}
                          />
                        ))}
                      </div>
                    </td>
                    <td className={styles.colRate}>
                      <span className={styles.rateChip} data-tone={rateTone}>
                        {fmtPct(s.attendance_rate)}
                      </span>
                    </td>
                    <td className={styles.colAbsent}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                        <span className={styles.numBadge} data-tone={s.absent_days >= 5 ? 'bad' : s.absent_days >= 3 ? 'warn' : undefined}>
                          {s.absent_days}
                        </span>
                        {s.consecutive_absent >= 2 && (
                          <span className={styles.numBadge} data-tone="bad" title={`${s.consecutive_absent} gün ardışık devamsız`}>
                            {s.consecutive_absent}g
                          </span>
                        )}
                        {(s.class_only_gap_days ?? 0) > 0 && (
                          <span className={styles.numBadge} data-tone="warn" title={`${s.class_only_gap_days} gün sınıfa gelip kütüphaneye gelmedi`}>
                            K-{s.class_only_gap_days}
                          </span>
                        )}
                      </div>
                      {s.late_days > 0 && (
                        <div className={styles.compactLateHint}>{s.late_days} geç</div>
                      )}
                    </td>
                    <td className={styles.colLate}>
                      <span className={styles.numBadge} data-tone={s.late_days >= 3 ? 'warn' : undefined}>
                        {s.late_days}
                      </span>
                    </td>
                    <td className={styles.colTrend}>
                      <span
                        className={styles.trendPill}
                        data-dir={trendDir}
                        title={`Son 7 gün: ${s.recent_7d_absent} devamsız · Önceki 7 gün: ${s.prev_7d_absent} devamsız`}
                      >
                        {trendDir === 'up' && <TrendingUp size={11} aria-hidden />}
                        {trendDir === 'down' && <TrendingDown size={11} aria-hidden />}
                        {s.trend_delta > 0 ? `+${s.trend_delta}` : s.trend_delta < 0 ? `${s.trend_delta}` : 'Stabil'}
                      </span>
                    </td>
                    <td className={styles.colNotif}>
                      {s.last_notification ? (
                        <span
                          className={styles.notifBadge}
                          data-status={s.last_notification.status}
                          title={formatDateTimeTR(s.last_notification.sent_at)}
                        >
                          <MessageSquare size={11} aria-hidden />
                          {s.last_notification.status_label}
                        </span>
                      ) : s.needs_followup ? (
                        <span className={styles.notifBadge} data-pending="true">Bekliyor</span>
                      ) : (
                        <span style={{ color: 'var(--a-mute)', fontSize: 12 }}>—</span>
                      )}
                    </td>
                    <td className={styles.colAct} style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className={styles.miniIconBtn}
                          title="Detay"
                          aria-label={`${s.student_name} detay`}
                          onClick={() => onOpenStudent(s)}
                        >
                          <Eye size={14} aria-hidden />
                        </button>
                        <button
                          type="button"
                          className={styles.miniIconBtn}
                          title="Takvim PDF indir"
                          aria-label={`${s.student_name} PDF indir`}
                          onClick={() => onDownloadPdf(s)}
                        >
                          <FileDown size={14} aria-hidden />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {remainingCount > 0 && (
        <div style={{ display: 'flex', justifyContent: 'center', gap: 8, paddingTop: 4 }}>
          <button type="button" className={styles.btn} onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}>
            Daha fazla göster ({Math.min(PAGE_SIZE, remainingCount)} / {remainingCount} kaldı)
          </button>
          {remainingCount > PAGE_SIZE && (
            <button type="button" className={styles.btnGhost} onClick={() => setVisibleLimit(filtered.length)}>
              Tümünü göster ({filtered.length})
            </button>
          )}
        </div>
      )}

      {selectedStudents.length > 0 && (
        <div className={styles.bulkBar} role="region" aria-label="Toplu işlemler">
          <span>
            <strong>{selectedStudents.length} öğrenci seçildi</strong>
            {selectedStudents.length > 10 && (
              <small style={{ marginLeft: 8, opacity: 0.8 }}>
                (Veli raporu tek seferde ilk 10 öğrenciye gider)
              </small>
            )}
          </span>
          <div className={styles.bulkActions}>
            <button type="button" className={styles.bulkGhost} onClick={() => onExportSelected(selectedStudents)}>
              <Download size={14} aria-hidden /> Excel indir
            </button>
            <button type="button" className={styles.btnPrimary} style={{ height: 34 }} onClick={() => onBulkNotify(selectedStudents)}>
              <Send size={14} aria-hidden /> Veli raporu gönder ({selectedStudents.length})
            </button>
            <button type="button" className={styles.bulkGhost} onClick={() => setSelectedIds(new Set())}>
              Temizle
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
