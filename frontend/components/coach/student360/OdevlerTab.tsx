'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Send,
} from 'lucide-react';
import { fetchStudentAssignments, assignAssignment } from '@/lib/resources-api';
import {
  isDueToday,
  isOverdue,
  NON_SUBMISSION_LABELS,
} from '@/components/odev/statusTokens';

function fmtDateShort(d?: string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

interface StudentAssignmentItem {
  id: number;
  title: string;
  description?: string;
  status: string;
  status_display?: string;
  due_date?: string | null;
  completion_percent?: number;
  task_count?: number;
  pending_task_count?: number;
  evaluated_task_count?: number;
  non_submission_reason?: string;
  non_submission_reason_display?: string;
  is_overdue?: boolean;
  is_due_today?: boolean;
}

type HwFilter = 'all' | 'active' | 'overdue' | 'completed';

interface OdevlerTabProps {
  studentId: number;
}

const INITIAL_VISIBLE = 8;
const LOAD_MORE_STEP = 8;

function toneOf(status: string, overdue: boolean) {
  if (status === 'COMPLETED') return { accent: 'var(--coach-good)', pill: 'is-good', label: 'Tamamlandı' };
  if (overdue) return { accent: 'var(--coach-bad)', pill: 'is-bad', label: 'Gecikti' };
  if (status === 'DRAFT') return { accent: 'var(--coach-muted)', pill: 'is-muted', label: 'Taslak' };
  return { accent: 'var(--coach-primary)', pill: 'is-blue', label: 'Aktif' };
}

export default function OdevlerTab({ studentId }: OdevlerTabProps) {
  const router = useRouter();
  const [assignments, setAssignments] = useState<StudentAssignmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [filter, setFilter] = useState<HwFilter>('all');
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE);
  const [assigningId, setAssigningId] = useState<number | null>(null);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStudentAssignments(studentId);
      if (res.success && Array.isArray(res.data)) {
        setAssignments(res.data as StudentAssignmentItem[]);
        setVisibleCount(INITIAL_VISIBLE);
      } else {
        setError(res.error || 'Ödevler yüklenemedi');
        setAssignments([]);
      }
    } catch {
      setError('Ödevler yüklenirken hata oluştu');
      setAssignments([]);
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => {
    const total = assignments.length;
    const completed = assignments.filter((a) => a.status === 'COMPLETED').length;
    const overdue = assignments.filter(
      (a) => (a.is_overdue || isOverdue(a.due_date ?? null, a.status)) && a.status !== 'COMPLETED'
    ).length;
    const active = assignments.filter(
      (a) => a.status === 'ASSIGNED' || a.status === 'IN_PROGRESS' || a.status === 'OVERDUE'
    ).length;
    return { total, completed, overdue, active };
  }, [assignments]);

  const filtered = useMemo(() => {
    return assignments.filter((a) => {
      const ov = (a.is_overdue || isOverdue(a.due_date ?? null, a.status)) && a.status !== 'COMPLETED';
      if (filter === 'completed') return a.status === 'COMPLETED';
      if (filter === 'overdue') return ov;
      if (filter === 'active') {
        return a.status === 'ASSIGNED' || a.status === 'IN_PROGRESS' || a.status === 'OVERDUE';
      }
      return true;
    });
  }, [assignments, filter]);

  const visibleAssignments = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount]
  );
  const hiddenCount = filtered.length - visibleAssignments.length;

  const handleAssignDraft = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    if (assigningId) return;
    setAssigningId(id);
    try {
      const result = await assignAssignment(id);
      if (result.success) {
        flash('Ödev öğrenciye atandı.');
        load();
      } else {
        flash(result.error || 'Atama başarısız.');
      }
    } catch {
      flash('Atama başarısız.');
    } finally {
      setAssigningId(null);
    }
  };

  if (loading) {
    return (
      <div className="s360i-panel">
        <div className="s360i-stats-row">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="coach-skeleton" style={{ height: 48, borderRadius: 12 }} />
          ))}
        </div>
        {[1, 2, 3].map((i) => (
          <div key={i} className="coach-skeleton" style={{ height: 84, borderRadius: 14 }} />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="s360i-empty">
        <span className="s360i-empty-icon">
          <AlertTriangle size={22} />
        </span>
        <h4>{error}</h4>
        <button type="button" className="s360i-inline-btn" onClick={load}>
          Tekrar dene
        </button>
      </div>
    );
  }

  if (assignments.length === 0) {
    return (
      <div className="s360i-empty">
        <span className="s360i-empty-icon">
          <BookOpen size={22} />
        </span>
        <h4>Atanmış ödev yok</h4>
        <p>Bu öğrenciye henüz ödev verilmemiş. Sağ üstteki Ödev Ver butonundan başlayabilirsiniz.</p>
      </div>
    );
  }

  return (
    <div className="s360i-panel">
      {toast && <div className="s360i-toast">{toast}</div>}

      <div className="s360i-stats-row" role="tablist" aria-label="Ödev filtresi">
        <button
          type="button"
          className={`s360i-stat-btn${filter === 'all' ? ' is-active' : ''}`}
          onClick={() => setFilter('all')}
        >
          <span>Tümü</span>
          <strong>{stats.total}</strong>
        </button>
        <button
          type="button"
          className={`s360i-stat-btn is-info${filter === 'active' ? ' is-active' : ''}`}
          onClick={() => setFilter('active')}
        >
          <span>Aktif</span>
          <strong>{stats.active}</strong>
        </button>
        <button
          type="button"
          className={`s360i-stat-btn is-danger${filter === 'overdue' ? ' is-active' : ''}`}
          onClick={() => setFilter('overdue')}
        >
          <span>Geciken</span>
          <strong>{stats.overdue}</strong>
        </button>
        <button
          type="button"
          className={`s360i-stat-btn is-good${filter === 'completed' ? ' is-active' : ''}`}
          onClick={() => setFilter('completed')}
        >
          <span>Tamam</span>
          <strong>{stats.completed}</strong>
        </button>
      </div>

      {visibleAssignments.length === 0 ? (
        <div className="s360i-empty">
          <span className="s360i-empty-icon">
            <CheckCircle2 size={22} />
          </span>
          <h4>Bu filtrede ödev yok</h4>
        </div>
      ) : (
        <div className="s360i-hw-list">
          {visibleAssignments.map((a) => {
            const overdue = (a.is_overdue ?? isOverdue(a.due_date ?? null, a.status)) && a.status !== 'COMPLETED';
            const dueToday = (a.is_due_today ?? isDueToday(a.due_date ?? null, a.status)) && a.status !== 'COMPLETED';
            const isDraft = a.status === 'DRAFT';
            const tone = toneOf(a.status, overdue);
            const pct = Math.min(100, Math.max(0, a.completion_percent ?? 0));
            const taskCount = a.task_count ?? 0;
            const evaluated = a.evaluated_task_count ?? 0;
            const pendingTasks = a.pending_task_count ?? 0;
            const nonSubmissionLabel =
              a.non_submission_reason_display ||
              (a.non_submission_reason ? NON_SUBMISSION_LABELS[a.non_submission_reason] : null);
            const badgeText = dueToday && !overdue ? 'Bugün' : a.status_display || tone.label;

            return (
              <article
                key={a.id}
                className="s360i-hw-card"
                style={{ '--hw-accent': tone.accent } as React.CSSProperties}
                role="button"
                tabIndex={0}
                onClick={() => router.push(`/coach/odev/kontrol/${a.id}`)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') router.push(`/coach/odev/kontrol/${a.id}`);
                }}
              >
                <div className="s360i-hw-top">
                  <div className="s360i-hw-main">
                    <h3 className="s360i-hw-title">{a.title}</h3>
                    <div className="s360i-hw-meta">
                      <span className={overdue ? 'is-danger' : dueToday ? 'is-warn' : undefined}>
                        <Calendar size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                        {fmtDateShort(a.due_date)}
                        {dueToday && !overdue ? ' · bugün' : ''}
                        {overdue ? ' · gecikti' : ''}
                      </span>
                      {taskCount > 0 && (
                        <span>
                          <Clock size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                          {evaluated}/{taskCount} görev
                        </span>
                      )}
                      {pendingTasks > 0 && <span>{pendingTasks} bekliyor</span>}
                      {nonSubmissionLabel && <span className="is-danger">{nonSubmissionLabel}</span>}
                    </div>
                  </div>

                  <div className="s360i-hw-aside">
                    <span className={`s360i-pill ${dueToday && !overdue ? 'is-warn' : tone.pill}`}>
                      {overdue ? 'Gecikti' : badgeText}
                    </span>
                    <span className="s360i-hw-pct" style={{ color: tone.accent }}>
                      %{pct}
                    </span>
                    {isDraft ? (
                      <button
                        type="button"
                        className="s360i-inline-btn is-primary"
                        disabled={assigningId === a.id}
                        onClick={(e) => handleAssignDraft(e, a.id)}
                      >
                        <Send size={12} />
                        {assigningId === a.id ? '…' : 'Ata'}
                      </button>
                    ) : (
                      <ChevronRight size={16} style={{ color: 'var(--coach-muted)' }} />
                    )}
                  </div>
                </div>

                <div className="s360i-bar-track">
                  <div className="s360i-bar-fill" style={{ width: `${pct}%`, background: tone.accent }} />
                </div>
              </article>
            );
          })}
        </div>
      )}

      {(hiddenCount > 0 || visibleCount > INITIAL_VISIBLE) && (
        <div className="s360i-load-more">
          {hiddenCount > 0 && (
            <button
              type="button"
              className="s360i-inline-btn"
              onClick={() => setVisibleCount((n) => Math.min(n + LOAD_MORE_STEP, filtered.length))}
            >
              Daha fazla göster (+{Math.min(LOAD_MORE_STEP, hiddenCount)})
            </button>
          )}
          {visibleCount > INITIAL_VISIBLE && (
            <button
              type="button"
              className="s360i-inline-btn"
              onClick={() => setVisibleCount(INITIAL_VISIBLE)}
            >
              Daha az göster
            </button>
          )}
        </div>
      )}
    </div>
  );
}
