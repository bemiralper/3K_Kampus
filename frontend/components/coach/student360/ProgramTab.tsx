'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  ChevronUp,
} from 'lucide-react';
import StudyProgramEditor from '@/components/coaching/study-program/StudyProgramEditor';
import ProgramLengthSwitch from '@/components/coaching/study-program/ProgramLengthSwitch';
import {
  datesFromHomework,
  inclusiveDayCount,
  isAllowedProgramRange,
  PROGRAM_DAY_COUNT,
  rangeFromEnd,
  rangeFromStart,
  type ProgramLength,
} from '@/components/coaching/study-program/programDateUtils';
import { stripCompletionTitleSuffix } from '@/components/odev/odevCompletionHelpers';
import {
  createProgram,
  fetchHomeworkPool,
  fetchPrograms,
  type HomeworkPoolItem,
  type WeeklyProgramListItem,
} from '@/lib/study-program-api';

interface ProgramTabProps {
  studentId: number;
  coachId?: number;
  initialProgramId?: number;
  initialWeekStart?: string;
  initialWeekEnd?: string;
  initialHomeworkId?: number;
  onOpenProgram?: (programId?: number) => void;
}

function fmtRange(start: string, end: string) {
  const a = new Date(`${start}T12:00:00`);
  const b = new Date(`${end}T12:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return `${start} – ${end}`;
  const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
  const sameYear = a.getFullYear() === b.getFullYear();
  const leftMonth = a.toLocaleDateString('tr-TR', { month: 'short' });
  const rightMonth = b.toLocaleDateString('tr-TR', { month: 'short' });
  if (sameMonth) {
    return `${a.getDate()} – ${b.getDate()} ${rightMonth} ${b.getFullYear()}`;
  }
  if (sameYear) {
    return `${a.getDate()} ${leftMonth} – ${b.getDate()} ${rightMonth} ${b.getFullYear()}`;
  }
  return `${a.getDate()} ${leftMonth} ${a.getFullYear()} – ${b.getDate()} ${rightMonth} ${b.getFullYear()}`;
}

function isExpired(weekEnd: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(`${weekEnd}T23:59:59`) < today;
}

function weekdayLabel(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('tr-TR', { weekday: 'short' });
}

export default function ProgramTab({
  studentId,
  coachId,
  initialProgramId,
  initialWeekStart,
  initialWeekEnd,
  initialHomeworkId,
  onOpenProgram,
}: ProgramTabProps) {
  const [editingId, setEditingId] = useState<number | null>(
    initialProgramId && Number.isFinite(initialProgramId) ? initialProgramId : null
  );
  const [programs, setPrograms] = useState<WeeklyProgramListItem[]>([]);
  const [homework, setHomework] = useState<HomeworkPoolItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [poolLoading, setPoolLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [weekStart, setWeekStart] = useState(initialWeekStart || '');
  const [weekEnd, setWeekEnd] = useState(initialWeekEnd || '');
  const [weekLength, setWeekLength] = useState<ProgramLength>(
    initialWeekStart && initialWeekEnd && inclusiveDayCount(initialWeekStart, initialWeekEnd) === 8
      ? 8
      : PROGRAM_DAY_COUNT
  );
  const [sourceHomeworkId, setSourceHomeworkId] = useState<number | null>(
    initialHomeworkId ?? null
  );
  const [showDone, setShowDone] = useState(false);

  const loadPrograms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPrograms({ student_id: studentId, is_template: false });
      setPrograms(res.success && res.data ? res.data : []);
    } catch {
      setError('Programlar yüklenemedi');
      setPrograms([]);
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  const loadPool = useCallback(async () => {
    setPoolLoading(true);
    try {
      const res = await fetchHomeworkPool({ student_id: studentId });
      const items = res.success && res.data ? (Array.isArray(res.data) ? res.data : []) : [];
      const seen = new Set<number>();
      setHomework(items.filter((hw) => (seen.has(hw.id) ? false : (seen.add(hw.id), true))));
    } catch {
      setHomework([]);
    } finally {
      setPoolLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    void loadPrograms();
    void loadPool();
  }, [loadPrograms, loadPool]);

  useEffect(() => {
    if (initialProgramId && Number.isFinite(initialProgramId)) {
      setEditingId(initialProgramId);
    }
  }, [initialProgramId]);

  const openProgram = (id: number) => {
    setEditingId(id);
    onOpenProgram?.(id);
  };

  const closeProgram = () => {
    setEditingId(null);
    onOpenProgram?.(undefined);
    void loadPrograms();
  };

  const applyLength = (length: ProgramLength) => {
    setWeekLength(length);
    if (weekEnd) {
      const next = rangeFromEnd(weekEnd, length);
      setWeekStart(next.start);
      setWeekEnd(next.end);
      return;
    }
    if (weekStart) {
      const next = rangeFromStart(weekStart, length);
      setWeekStart(next.start);
      setWeekEnd(next.end);
    }
  };

  const applyHomework = (hw: HomeworkPoolItem) => {
    const { start, end } = datesFromHomework(hw, weekLength);
    if (start) setWeekStart(start);
    if (end) setWeekEnd(end);
    setSourceHomeworkId(hw.id);
  };

  const handleCreate = async () => {
    if (!weekStart || !weekEnd) return;
    setSaving(true);
    setError(null);
    try {
      const res = await createProgram({
        student: studentId,
        week_start: weekStart,
        week_end: weekEnd,
      });
      if (res.success && res.data) {
        setWeekStart('');
        setWeekEnd('');
        setSourceHomeworkId(null);
        openProgram(res.data.id);
      } else {
        setError(res.error || 'Program oluşturulamadı');
      }
    } catch {
      setError('Program oluşturulamadı');
    } finally {
      setSaving(false);
    }
  };

  const active = useMemo(
    () =>
      programs
        .filter((p) => p.completion_percent < 100)
        .sort((a, b) => b.week_start.localeCompare(a.week_start)),
    [programs]
  );
  const done = useMemo(
    () =>
      programs
        .filter((p) => p.completion_percent >= 100)
        .sort((a, b) => b.week_start.localeCompare(a.week_start)),
    [programs]
  );

  const canCreate = Boolean(weekStart && weekEnd && isAllowedProgramRange(weekStart, weekEnd) && !saving);
  const spanDays = weekStart && weekEnd ? inclusiveDayCount(weekStart, weekEnd) : 0;

  if (editingId) {
    return (
      <div className="s360p-shell is-editing">
        <StudyProgramEditor
          lockedStudentId={studentId}
          lockedCoachId={coachId}
          initialProgramId={editingId}
          embedded
          coachLayout
          onExit={closeProgram}
        />
      </div>
    );
  }

  return (
    <div className="s360i-prog-grid">
      <section className="s360i-prog-card" aria-label="Yeni program">
        <div>
          <span className="s360i-kicker">Yeni hafta</span>
          <h3 className="s360i-prog-title">Tarih seç, programı aç</h3>
        </div>

        <ProgramLengthSwitch value={weekLength} onChange={applyLength} />

        <div className="s360i-date-grid">
          <label>
            İlk gün
            <input
              type="date"
              value={weekStart}
              onChange={(e) => {
                const next = rangeFromStart(e.target.value, weekLength);
                setWeekStart(next.start);
                setWeekEnd(next.end);
                setSourceHomeworkId(null);
              }}
            />
          </label>
          <label>
            Kontrol
            <input
              type="date"
              value={weekEnd}
              min={weekStart || undefined}
              onChange={(e) => {
                const next = rangeFromEnd(e.target.value, weekLength);
                setWeekStart(next.start);
                setWeekEnd(next.end);
                setSourceHomeworkId(null);
              }}
            />
          </label>
        </div>

        {weekStart && weekEnd && (
          <p className="s360r-rail-muted">
            {weekdayLabel(weekStart)} {fmtRange(weekStart, weekEnd)}
            {spanDays > 0 ? ` · ${spanDays} gün` : ''}
          </p>
        )}

        <button
          type="button"
          className="s360i-prog-create"
          disabled={!canCreate}
          onClick={() => void handleCreate()}
        >
          <CalendarPlus size={15} />
          <span>{saving ? 'Açılıyor…' : 'Programı aç'}</span>
        </button>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="s360i-kicker">Ödevden tarih al</span>
            {poolLoading && <span className="s360r-rail-muted">Yükleniyor…</span>}
          </div>
          {!poolLoading && homework.length === 0 ? (
            <p className="s360r-rail-muted">Aktif ödev yok.</p>
          ) : (
            <ul className="s360i-pool-list">
              {homework.map((hw) => {
                const selected = sourceHomeworkId === hw.id;
                const { start, end } = datesFromHomework(hw, weekLength);
                return (
                  <li key={hw.id}>
                    <button
                      type="button"
                      className={`s360i-pool-btn${selected ? ' is-on' : ''}`}
                      onClick={() => applyHomework(hw)}
                    >
                      <strong>{stripCompletionTitleSuffix(hw.title) || 'Ödev'}</strong>
                      <span>
                        {hw.lesson_name || hw.status_display || hw.status}
                        {start && end ? ` · ${fmtRange(start, end)}` : ''}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <section className="s360i-prog-card" aria-label="Mevcut programlar">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <span className="s360i-kicker">Haftalar</span>
            <h3 className="s360i-prog-title">{programs.length} program</h3>
          </div>
        </div>

        {error && (
          <div className="s360i-toast">
            {error}{' '}
            <button type="button" className="s360i-inline-btn" onClick={() => void loadPrograms()}>
              Yenile
            </button>
          </div>
        )}

        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {[1, 2, 3].map((i) => (
              <div key={i} className="coach-skeleton" style={{ height: 56, borderRadius: 12 }} />
            ))}
          </div>
        ) : programs.length === 0 ? (
          <div className="s360i-empty">
            <span className="s360i-empty-icon">
              <CalendarRange size={22} />
            </span>
            <h4>Henüz program yok</h4>
            <p>Sol taraftan tarih seçerek ilk haftalık çalışma programını oluşturun.</p>
          </div>
        ) : (
          <>
            <ul className="s360i-prog-rows">
              {active.map((p) => {
                const pillClass =
                  p.completion_percent >= 80
                    ? 'is-good'
                    : p.completion_percent >= 40
                      ? 'is-warn'
                      : 'is-bad';
                return (
                  <li key={p.id}>
                    <button type="button" className="s360i-prog-row" onClick={() => openProgram(p.id)}>
                      <div>
                        <strong>{fmtRange(p.week_start, p.week_end)}</strong>
                        {isExpired(p.week_end) && <small style={{ color: 'var(--coach-bad)' }}>Süresi doldu</small>}
                      </div>
                      <span className="s360i-prog-meta">
                        {p.total_block_count} blok · {p.total_question_count} soru
                      </span>
                      <span className={`s360i-pill ${pillClass}`}>%{p.completion_percent}</span>
                      <ChevronRight size={16} style={{ color: 'var(--coach-muted)' }} />
                    </button>
                  </li>
                );
              })}
            </ul>

            {done.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button
                  type="button"
                  className="s360i-inline-btn"
                  style={{ alignSelf: 'flex-start' }}
                  onClick={() => setShowDone((v) => !v)}
                >
                  {showDone ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  Tamamlanan ({done.length})
                </button>
                {showDone && (
                  <ul className="s360i-prog-rows">
                    {done.map((p) => (
                      <li key={p.id}>
                        <button type="button" className="s360i-prog-row" onClick={() => openProgram(p.id)}>
                          <strong>{fmtRange(p.week_start, p.week_end)}</strong>
                          <span className="s360i-prog-meta">
                            {p.total_block_count} blok · {p.total_question_count} soru
                          </span>
                          <span className="s360i-pill is-good">%{p.completion_percent}</span>
                          <ChevronRight size={16} style={{ color: 'var(--coach-muted)' }} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
