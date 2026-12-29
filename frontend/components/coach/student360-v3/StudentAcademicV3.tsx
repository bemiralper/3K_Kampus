'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
} from 'lucide-react';
import { assignAssignment, fetchStudentAssignments } from '@/lib/resources-api';
import { isDueToday, isOverdue } from '@/components/odev/statusTokens';
import { isoToLocalDate } from '@/lib/date-utils';
import { APP_TIMEZONE } from '@/lib/format-date';
import StudentProgramPanelV3 from './StudentProgramPanelV3';
import s from './StudentProfileV3.module.css';

interface AssignmentRow {
  id: number;
  title: string;
  status: string;
  due_date?: string | null;
  completion_percent?: number;
  task_count?: number;
  pending_task_count?: number;
  is_overdue?: boolean;
  is_due_today?: boolean;
}

type HwFilter = 'all' | 'active' | 'overdue' | 'completed';

interface Props {
  studentId: number;
  coachId?: number;
  defaultProgramOpen?: boolean;
  initialProgramId?: number;
  initialWeekStart?: string;
  initialWeekEnd?: string;
  initialHomeworkId?: number;
  refreshKey?: number;
  onOpenProgram?: (programId?: number) => void;
}

function fmtDate(d?: string | null) {
  if (!d) return '—';
  const local = isoToLocalDate(d);
  if (local) {
    return local.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
  }
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
    timeZone: APP_TIMEZONE,
  });
}

export default function StudentAcademicV3({
  studentId,
  coachId,
  defaultProgramOpen = false,
  initialProgramId,
  initialWeekStart,
  initialWeekEnd,
  initialHomeworkId,
  refreshKey = 0,
  onOpenProgram,
}: Props) {
  const router = useRouter();
  const [programOpen, setProgramOpen] = useState(defaultProgramOpen);
  const [rows, setRows] = useState<AssignmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<HwFilter>('all');
  const [expanded, setExpanded] = useState(false);
  const [assigningId, setAssigningId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (defaultProgramOpen) setProgramOpen(true);
  }, [defaultProgramOpen]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStudentAssignments(studentId);
      if (res.success && Array.isArray(res.data)) {
        setRows(res.data as AssignmentRow[]);
      } else {
        setRows([]);
        setError(res.error || 'Ödevler yüklenemedi.');
      }
    } catch {
      setRows([]);
      setError('Ödevler yüklenirken hata oluştu.');
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const counts = useMemo(() => {
    const overdue = rows.filter(
      (a) => (a.is_overdue || isOverdue(a.due_date ?? null, a.status)) && a.status !== 'COMPLETED',
    ).length;
    const completed = rows.filter((a) => a.status === 'COMPLETED').length;
    const active = rows.filter(
      (a) => a.status === 'ASSIGNED' || a.status === 'IN_PROGRESS' || a.status === 'OVERDUE',
    ).length;
    return { all: rows.length, active, overdue, completed };
  }, [rows]);

  const filtered = useMemo(() => {
    return rows.filter((a) => {
      const ov = (a.is_overdue || isOverdue(a.due_date ?? null, a.status)) && a.status !== 'COMPLETED';
      if (filter === 'overdue') return ov;
      if (filter === 'completed') return a.status === 'COMPLETED';
      if (filter === 'active') {
        return a.status === 'ASSIGNED' || a.status === 'IN_PROGRESS' || a.status === 'OVERDUE';
      }
      return true;
    });
  }, [rows, filter]);

  const LIMIT = 7;
  const visible = expanded ? filtered : filtered.slice(0, LIMIT);
  const hiddenCount = Math.max(0, filtered.length - visible.length);

  const showToastMsg = (msg: string, ms = 2600) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(msg);
    toastTimerRef.current = setTimeout(() => setToast(null), ms);
  };

  const handleAssignDraft = async (id: number) => {
    if (assigningId) return;
    setAssigningId(id);
    try {
      const res = await assignAssignment(id);
      if (res.success) {
        showToastMsg('Ödev öğrenciye atandı.');
        void load();
      } else {
        showToastMsg(res.error || 'Atama başarısız.', 3000);
      }
    } catch {
      showToastMsg('Ödev atanırken bağlantı hatası oluştu.', 3000);
    } finally {
      setAssigningId(null);
    }
  };

  return (
    <div className={s.stack}>
      {toast && (
        <div className={s.toast} role="status" aria-live="polite">
          {toast}
        </div>
      )}

      <section className={s.programStrip}>
        <button
          type="button"
          className={s.programToggle}
          aria-expanded={programOpen}
          onClick={() => setProgramOpen((v) => !v)}
        >
          <span className={s.programToggleLeft}>
            <span className={s.programIconBox}>
              <CalendarDays size={16} />
            </span>
            <span className={s.programToggleCopy}>
              <strong>Haftalık Çalışma Programı</strong>
              <span>{programOpen ? 'Paneli daralt' : 'Haftalık plan oluştur veya kayıtlı programları aç'}</span>
            </span>
          </span>
          <ChevronDown size={16} className={`${s.chevron}${programOpen ? ` ${s.chevronOpen}` : ''}`} />
        </button>

        {programOpen && (
          <div className={s.programBody}>
            <StudentProgramPanelV3
              studentId={studentId}
              coachId={coachId}
              initialProgramId={initialProgramId}
              initialWeekStart={initialWeekStart}
              initialWeekEnd={initialWeekEnd}
              initialHomeworkId={initialHomeworkId}
              onOpenProgram={onOpenProgram}
            />
          </div>
        )}
      </section>

      <section className={s.section}>
        <div className={s.sectionHead}>
          <h2 className={s.sectionTitle}>Ödevler</h2>
          <div className={s.filterGroup} role="tablist" aria-label="Ödev filtresi">
            {(
              [
                ['all', 'Tümü', counts.all],
                ['active', 'Aktif', counts.active],
                ['overdue', 'Geciken', counts.overdue],
                ['completed', 'Tamam', counts.completed],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={filter === id}
                className={`${s.filterBtn}${filter === id ? ` ${s.filterBtnActive}` : ''}`}
                onClick={() => {
                  setFilter(id);
                  setExpanded(false);
                }}
              >
                <span>{label}</span>
                <span className={s.filterCount}>{count}</span>
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className={s.stack} style={{ gap: 8 }}>
            {[1, 2, 3].map((i) => (
              <div key={i} className={s.skeleton} style={{ height: 64 }} />
            ))}
          </div>
        ) : error ? (
          <div className={s.empty}>
            <AlertTriangle size={20} />
            <h4>{error}</h4>
            <button type="button" className={s.btn} style={{ marginTop: 10 }} onClick={() => void load()}>
              Tekrar dene
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className={s.empty}>
            <BookOpen size={20} />
            <h4>Bu filtrede ödev yok</h4>
            <p>Üstteki Ödev Ver butonundan yeni ödev tanımlayabilirsiniz.</p>
          </div>
        ) : (
          <>
            <div className={s.hwListModern}>
              {visible.map((a) => {
                const ov =
                  (a.is_overdue || isOverdue(a.due_date ?? null, a.status)) &&
                  a.status !== 'COMPLETED';
                const today = a.is_due_today || isDueToday(a.due_date ?? null, a.status);
                const pct = Math.max(0, Math.min(100, Math.round(Number(a.completion_percent ?? 0))));
                const isDone = a.status === 'COMPLETED';
                const pillCls = isDone
                  ? s.hwGood
                  : ov
                    ? s.hwBad
                    : a.status === 'DRAFT'
                      ? s.hwMuted
                      : s.hwBlue;
                const fillCls = isDone
                  ? s.hwBarGood
                  : ov
                    ? s.hwBarBad
                    : '';
                const pillText = isDone
                  ? 'Tamam'
                  : ov
                    ? 'Gecikti'
                    : a.status === 'DRAFT'
                      ? 'Taslak'
                      : today
                        ? 'Bugün'
                        : 'Aktif';

                return (
                  <div
                    key={a.id}
                    className={`${s.hwCardRow}${ov ? ` ${s.hwCardOverdue}` : ''}`}
                  >
                    <button
                      type="button"
                      className={s.hwRowBtn}
                      onClick={() => router.push(`/coach/odev/kontrol/${a.id}`)}
                    >
                      <span
                        className={`${s.hwStatusIcon} ${
                          isDone ? s.hwIconGood : ov ? s.hwIconBad : s.hwIconBlue
                        }`}
                      >
                        {isDone ? (
                          <CheckCircle2 size={15} />
                        ) : ov ? (
                          <AlertCircle size={15} />
                        ) : (
                          <Clock size={15} />
                        )}
                      </span>

                      <div className={s.hwTitleWrap}>
                        <span className={s.hwTitle}>{a.title}</span>
                        <span className={s.hwMeta}>
                          Kontrol: {fmtDate(a.due_date)}
                          {a.task_count ? ` · ${a.task_count} görev` : ''}
                        </span>
                      </div>

                      <span className={`${s.hwPill} ${pillCls}`}>{pillText}</span>

                      <div className={s.hwProgress}>
                        <div className={s.hwBar}>
                          <div
                            className={`${s.hwBarFill}${fillCls ? ` ${fillCls}` : ''}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className={s.hwPctText}>%{pct}</span>
                      </div>

                      {a.status !== 'DRAFT' && <ChevronRight size={15} className={s.tlChev} />}
                    </button>

                    {a.status === 'DRAFT' && (
                      <button
                        type="button"
                        className={`${s.rowBtn} ${s.rowBtnPrimary}`}
                        disabled={assigningId === a.id}
                        onClick={() => void handleAssignDraft(a.id)}
                      >
                        {assigningId === a.id ? '…' : 'Ata'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {hiddenCount > 0 ? (
              <button type="button" className={s.tlMoreBtn} onClick={() => setExpanded(true)}>
                +{hiddenCount} ödev daha göster
              </button>
            ) : expanded && filtered.length > LIMIT ? (
              <button type="button" className={s.tlMoreBtn} onClick={() => setExpanded(false)}>
                Daha az göster
              </button>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
