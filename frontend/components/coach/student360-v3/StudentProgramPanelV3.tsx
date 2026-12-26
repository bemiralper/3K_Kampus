'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
} from 'lucide-react';
import StudyProgramEditor from '@/components/coaching/study-program/StudyProgramEditor';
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
import s from './StudentProfileV3.module.css';

interface Props {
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
  if (sameMonth) return `${a.getDate()} – ${b.getDate()} ${rightMonth} ${b.getFullYear()}`;
  if (sameYear) return `${a.getDate()} ${leftMonth} – ${b.getDate()} ${rightMonth} ${b.getFullYear()}`;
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

export default function StudentProgramPanelV3({
  studentId,
  coachId,
  initialProgramId,
  initialWeekStart,
  initialWeekEnd,
  initialHomeworkId,
  onOpenProgram,
}: Props) {
  const [editingId, setEditingId] = useState<number | null>(
    initialProgramId && Number.isFinite(initialProgramId) ? initialProgramId : null,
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
      : PROGRAM_DAY_COUNT,
  );
  const [sourceHomeworkId, setSourceHomeworkId] = useState<number | null>(
    initialHomeworkId ?? null,
  );
  const [showDone, setShowDone] = useState(false);

  const loadPrograms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPrograms({ student_id: studentId, is_template: false });
      setPrograms(res.success && res.data ? res.data : []);
    } catch {
      setError('Programlar yüklenemedi.');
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
    } else if (weekStart) {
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
        setError(res.error || 'Program oluşturulamadı.');
      }
    } catch {
      setError('Program oluşturulamadı.');
    } finally {
      setSaving(false);
    }
  };

  const active = useMemo(
    () =>
      programs
        .filter((p) => p.completion_percent < 100)
        .sort((a, b) => b.week_start.localeCompare(a.week_start)),
    [programs],
  );
  const done = useMemo(
    () =>
      programs
        .filter((p) => p.completion_percent >= 100)
        .sort((a, b) => b.week_start.localeCompare(a.week_start)),
    [programs],
  );

  const canCreate = Boolean(weekStart && weekEnd && isAllowedProgramRange(weekStart, weekEnd) && !saving);
  const spanDays = weekStart && weekEnd ? inclusiveDayCount(weekStart, weekEnd) : 0;

  if (editingId) {
    return (
      <StudyProgramEditor
        lockedStudentId={studentId}
        lockedCoachId={coachId}
        initialProgramId={editingId}
        embedded
        coachLayout
        onExit={closeProgram}
      />
    );
  }

  return (
    <div className={s.progGrid}>
      {/* SOL: Yeni Program Oluşturucu */}
      <div className={s.progCard}>
        <div className={s.progCardHead}>
          <div>
            <span className={s.progKicker}>Yeni Hafta</span>
            <h4 className={s.progTitle}>Tarih seç, programı aç</h4>
          </div>
          <div className={s.filterGroup} role="group" aria-label="Program süresi">
            {([7, 8] as const).map((len) => (
              <button
                key={len}
                type="button"
                className={`${s.filterBtn}${weekLength === len ? ` ${s.filterBtnActive}` : ''}`}
                onClick={() => applyLength(len)}
              >
                {len} gün
              </button>
            ))}
          </div>
        </div>

        <div className={s.progDates}>
          <label className={s.progField}>
            <span>İlk gün</span>
            <input
              type="date"
              className={s.progInput}
              value={weekStart}
              onChange={(e) => {
                const next = rangeFromStart(e.target.value, weekLength);
                setWeekStart(next.start);
                setWeekEnd(next.end);
                setSourceHomeworkId(null);
              }}
            />
          </label>
          <label className={s.progField}>
            <span>Kontrol günü</span>
            <input
              type="date"
              className={s.progInput}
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
          <div className={s.progRangeHint}>
            {weekdayLabel(weekStart)} · {fmtRange(weekStart, weekEnd)}
            {spanDays > 0 ? ` (${spanDays} gün)` : ''}
          </div>
        )}

        <button
          type="button"
          className={`${s.btn} ${s.btnPrimary}`}
          style={{ width: '100%', height: 38 }}
          disabled={!canCreate}
          onClick={() => void handleCreate()}
        >
          <CalendarPlus size={15} />
          <span>{saving ? 'Program açılıyor…' : 'Programı aç'}</span>
        </button>

        <div className={s.progPool}>
          <div className={s.progPoolHead}>
            <span className={s.progKicker}>Ödevden tarih al</span>
            {poolLoading && <span className={s.mutedText}>Yükleniyor…</span>}
          </div>
          {!poolLoading && homework.length === 0 ? (
            <p className={s.mutedText}>Aktif ödev bulunmuyor.</p>
          ) : (
            <div className={s.progPoolList}>
              {homework.slice(0, 6).map((hw) => {
                const selected = sourceHomeworkId === hw.id;
                const { start, end } = datesFromHomework(hw, weekLength);
                return (
                  <button
                    key={hw.id}
                    type="button"
                    className={`${s.progPoolItem}${selected ? ` ${s.progPoolItemActive}` : ''}`}
                    onClick={() => applyHomework(hw)}
                  >
                    <div className={s.progPoolCopy}>
                      <strong>{stripCompletionTitleSuffix(hw.title) || 'Ödev'}</strong>
                      <span>
                        {hw.lesson_name || hw.status_display || hw.status}
                        {start && end ? ` · ${fmtRange(start, end)}` : ''}
                      </span>
                    </div>
                    {selected && <Check size={15} className={s.progPoolCheck} />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* SAĞ: Mevcut Haftalık Programlar */}
      <div className={s.progCard}>
        <div className={s.progCardHead}>
          <div>
            <span className={s.progKicker}>Haftalar</span>
            <h4 className={s.progTitle}>
              {programs.length > 0 ? `${programs.length} kayıtlı program` : 'Kayıtlı programlar'}
            </h4>
          </div>
        </div>

        {error && (
          <div className={`${s.alertPill} ${s.alertDanger}`}>
            <span>{error}</span>
            <button type="button" className={s.railLink} onClick={() => void loadPrograms()}>
              Yenile
            </button>
          </div>
        )}

        {loading ? (
          <div className={s.stack} style={{ gap: 8 }}>
            {[1, 2, 3].map((i) => (
              <div key={i} className={s.skeleton} style={{ height: 54 }} />
            ))}
          </div>
        ) : programs.length === 0 ? (
          <div className={s.progEmpty}>
            <span className={s.progEmptyIcon}>
              <CalendarRange size={20} />
            </span>
            <strong>Henüz haftalık program yok</strong>
            <p>Soldan tarih seçip &ldquo;Programı aç&rdquo; diyerek ilk haftalık planı başlatabilirsiniz.</p>
          </div>
        ) : (
          <div className={s.stack} style={{ gap: 8 }}>
            {active.map((p) => {
              const expired = isExpired(p.week_end);
              const toneCls =
                p.completion_percent >= 80
                  ? s.hwGood
                  : p.completion_percent >= 40
                    ? s.hwBlue
                    : s.hwBad;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={s.progRow}
                  onClick={() => openProgram(p.id)}
                >
                  <div className={s.progPoolCopy}>
                    <strong>{fmtRange(p.week_start, p.week_end)}</strong>
                    <span>
                      {p.total_block_count} blok · {p.total_question_count} soru
                      {expired ? ' · Süresi doldu' : ''}
                    </span>
                  </div>
                  <span className={`${s.hwPill} ${toneCls}`}>%{p.completion_percent}</span>
                  <ChevronRight size={15} color="var(--p-faint)" />
                </button>
              );
            })}

            {done.length > 0 && (
              <>
                <button
                  type="button"
                  className={s.tlMoreBtn}
                  onClick={() => setShowDone((v) => !v)}
                >
                  {showDone ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  <span style={{ marginLeft: 5 }}>Tamamlanan ({done.length})</span>
                </button>
                {showDone &&
                  done.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={s.progRow}
                      onClick={() => openProgram(p.id)}
                    >
                      <div className={s.progPoolCopy}>
                        <strong>{fmtRange(p.week_start, p.week_end)}</strong>
                        <span>
                          {p.total_block_count} blok · {p.total_question_count} soru
                        </span>
                      </div>
                      <span className={`${s.hwPill} ${s.hwGood}`}>%{p.completion_percent}</span>
                      <ChevronRight size={15} color="var(--p-faint)" />
                    </button>
                  ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
