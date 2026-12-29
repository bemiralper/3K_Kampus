'use client';

import { useRouter } from 'next/navigation';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import UnsavedChangesModal from '@/components/UnsavedChangesModal';
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Loader2, Plus, Trash2, X } from 'lucide-react';
import { curriculumApi, examApi, puanAyarlariApi } from '../../../../components/olcme/api';
import { useOlcmePath } from '../../../../components/olcme/useOlcmePath';
import {
  EXAM_TYPES,
  BOOKLET_TYPES,
  SCHEDULE_PREFERENCES,
  EXAM_CREATE_FORM_DEFAULT,
  defaultWrongAnswerCount,
  examSupportsOptionalPhilosophy,
  optionalPhilosophyHint,
} from '../../../../components/olcme/types';
import type {
  ExamCreateForm,
  ExamRoomItem,
  LookupItem,
  PreviewStudent,
  SchedulePreference,
  SeatingMode,
  SessionCreateForm,
  DenemeSalon,
  SubjectItem,
} from '../../../../components/olcme/types';
import {
  BAND_LGS,
  BAND_YKS,
  bandIsLocked,
  bandLabel,
  resolveBand,
} from '../../../../components/olcme/curriculum-band';
import { matchSubjectId } from '../../../../components/olcme/SubjectPicker';
import tree from '../../../../components/olcme/section-tree.module.css';
import { buildSeatingPlan, sameSalonReuseError, seatNumbers, sessionsShareClock } from '../../../../components/olcme/roster/seating';
import type { SeatingPlan, SeatedStudent } from '../../../../components/olcme/roster/seating';
import AudiencePicker from '../../../../components/olcme/roster/AudiencePicker';
import StepParticipantList from '../../../../components/olcme/roster/StepParticipantList';
import StepRoomsPanel from '../../../../components/olcme/roster/StepRoomsPanel';
import StepSeatingPanel from '../../../../components/olcme/roster/StepSeatingPanel';
import StepSummaryPanel from '../../../../components/olcme/roster/StepSummaryPanel';
import type { SwapPick } from '../../../../components/olcme/roster/StepSeatingPanel';
import ManualSectionsEditor, { TemplatePreview } from '../../../../components/olcme/ManualSectionsEditor';
import {
  isManualSectionExamType,
  rangesFromCounts,
  templateOpticalTotal,
  templateToDrafts,
  totalQuestionsFromDrafts,
  type ManualSectionDraft,
} from '../../../../components/olcme/manual-sections';
import r from '../../../../components/olcme/roster/roster.module.css';
import Icon from '../../../../components/olcme/ui/Icon';
import y from './yeni.module.css';

const WIZARD = [
  { n: 1, label: 'Bilgi', full: 'Sınav bilgisi' },
  { n: 2, label: 'Kitle', full: 'Kimler girecek' },
  { n: 3, label: 'Liste', full: 'Katılımcı listesi' },
  { n: 4, label: 'Salon', full: 'Salonlar' },
  { n: 5, label: 'Oturma', full: 'Oturma düzeni' },
  { n: 6, label: 'Özet', full: 'Kayıt özeti' },
] as const;

const TYPE_META: Record<string, { short: string; hint: string }> = {
  YKS_TYT: { short: 'TYT', hint: 'Temel yeterlilik' },
  TYT_11: { short: '11 TYT', hint: 'Maarif · 125 soru' },
  YKS_AYT: { short: 'AYT', hint: 'Alan yeterlilik' },
  AYT_11: { short: '11 AYT', hint: '11. sınıf · 120 soru' },
  LGS: { short: 'LGS 8', hint: '8. sınıf liselere geçiş' },
  LGS_7: { short: 'LGS 7', hint: '7. sınıf LGS denemesi' },
  DENEME: { short: 'Deneme', hint: 'Kurum denemesi' },
  KURUM_ICI: { short: 'Kurum', hint: 'İç sınav' },
  KONU_TARAMA: { short: 'Tarama', hint: 'Dersi sen seç' },
  KAZANIM: { short: 'Kazanım', hint: 'Kazanım ölç' },
  OZEL: { short: 'Özel', hint: 'Serbest şablon' },
};

/* ── Oturum boş form ──────────────────────────────────────────────────────── */
const EMPTY_SESSION: SessionCreateForm = {
  name: '', order: 0, session_date: '', start_time: '', end_time: '',
  duration_minutes: '', schedule_preference: 'FARKETMEZ', description: '', section_ids: [],
};

type TemplateSec = {
  name: string; question_start: number; question_end: number;
  question_count: number; order: number;
};
type TemplateMap = Record<string, {
  label: string;
  duration: number;
  sections: TemplateSec[];
  sub_sections?: Record<string, TemplateSec[]>;
}>;

/** "10:00" + 135dk → "12:15" */
function addMinutes(time: string, minutes: number): string {
  if (!/^\d{2}:\d{2}$/.test(time) || !minutes) return '';
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + minutes;
  const hh = String(Math.floor(total / 60) % 24).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

const fmtSessionDate = (d: string) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' }) : '';

/* ═══════════════════════════════════════════════════════════════════════════ */

type SeatMove =
  | { kind: 'swap'; aId: number; bId: number; sessionIndex?: number }
  | { kind: 'move'; studentId: number; roomIndex: number; seatNo: number; sessionIndex?: number };

function applySeatMoves(plan: SeatingPlan, moves: SeatMove[]): SeatingPlan {
  if (!moves.length) return plan;
  const rooms = plan.rooms.map(rm => ({
    ...rm,
    students: rm.students.map(st => ({ ...st })),
  }));
  const locate = (studentId: number, sessionIndex?: number) => {
    for (let ri = 0; ri < rooms.length; ri += 1) {
      if (rooms[ri].session_index !== sessionIndex) continue;
      const si = rooms[ri].students.findIndex(st => st.student_id === studentId);
      if (si >= 0) return { ri, si };
    }
    return null;
  };

  for (const mv of moves) {
    if (mv.kind === 'swap') {
      const locA = locate(mv.aId, mv.sessionIndex);
      const locB = locate(mv.bId, mv.sessionIndex);
      if (!locA || !locB) continue;
      const stA = rooms[locA.ri].students[locA.si];
      const stB = rooms[locB.ri].students[locB.si];
      const seatA = { room_name: stA.room_name, room_index: stA.room_index, seat_no: stA.seat_no };
      const seatB = { room_name: stB.room_name, room_index: stB.room_index, seat_no: stB.seat_no };
      rooms[locA.ri].students[locA.si] = { ...stB, ...seatA };
      rooms[locB.ri].students[locB.si] = { ...stA, ...seatB };
    } else {
      const loc = locate(mv.studentId, mv.sessionIndex);
      const targetIdx = rooms.findIndex(rm => rm.room_index === mv.roomIndex && rm.session_index === mv.sessionIndex);
      if (!loc || targetIdx < 0) continue;
      const target = rooms[targetIdx];
      if (!target.usable_seats.includes(mv.seatNo)) continue;
      if (target.students.some(st => st.seat_no === mv.seatNo)) continue;
      const [moved] = rooms[loc.ri].students.splice(loc.si, 1);
      target.students.push({
        ...moved,
        room_name: target.room_name,
        room_index: target.room_index,
        seat_no: mv.seatNo,
      });
    }
  }

  const seated: SeatedStudent[] = [];
  for (const rm of rooms) {
    rm.students.sort((a, b) => a.seat_no - b.seat_no);
    seated.push(...rm.students);
  }
  return { seated, rooms, unplaced: plan.unplaced };
}

const BOOKLET_SEGMENT_LABELS: Record<string, string> = {
  NONE: 'Yok',
  AB: 'A–B',
  ABCD: 'A–D',
};

const PENALTY_OPTIONS = [
  { value: '0', label: 'Yok' },
  { value: '3', label: '3Y → 1D' },
  { value: '4', label: '4Y → 1D' },
] as const;

const TR_MONTHS = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
];
const TR_DAYS = ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'];

function parseIsoDate(raw: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw || '');
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function toIsoDate(d: Date): string {
  const yy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function ModernDatePicker({
  value,
  placeholder = 'Tarih seç',
  ariaLabel,
  withTime = false,
  invalid = false,
  onChange,
}: {
  value: string;
  placeholder?: string;
  ariaLabel: string;
  withTime?: boolean;
  invalid?: boolean;
  onChange: (val: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const datePart = value ? value.slice(0, 10) : '';
  const timePart = withTime && value.includes('T') ? value.slice(11, 16) : '';
  const selected = parseIsoDate(datePart);
  const today = useMemo(() => {
    const t = new Date();
    return new Date(t.getFullYear(), t.getMonth(), t.getDate());
  }, []);
  const [view, setView] = useState(() => {
    const base = selected || today;
    return { y: base.getFullYear(), m: base.getMonth() };
  });

  useEffect(() => {
    if (!open) return;
    const base = parseIsoDate(datePart) || today;
    setView({ y: base.getFullYear(), m: base.getMonth() });
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, datePart, today]);

  const emitDate = (iso: string) => {
    if (!iso) { onChange(''); return; }
    if (withTime) {
      onChange(`${iso}T${timePart || '18:00'}`);
    } else {
      onChange(iso);
    }
  };

  const emitTime = (hhmm: string) => {
    const baseDate = datePart || toIsoDate(today);
    onChange(`${baseDate}T${hhmm || '18:00'}`);
  };

  const first = new Date(view.y, view.m, 1);
  const startOffset = (first.getDay() + 6) % 7; // Pazartesi = 0
  const gridStart = new Date(view.y, view.m, 1 - startOffset);
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const iso = toIsoDate(d);
    return {
      date: d,
      iso,
      inMonth: d.getMonth() === view.m,
      isToday: iso === toIsoDate(today),
      isSelected: Boolean(datePart) && iso === datePart,
    };
  });

  const shiftMonth = (delta: number) => {
    setView(prev => {
      const next = new Date(prev.y, prev.m + delta, 1);
      return { y: next.getFullYear(), m: next.getMonth() };
    });
  };

  const displayLabel = selected
    ? `${selected.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' })}${withTime && timePart ? ` · ${timePart}` : ''}`
    : '';

  return (
    <div className={y.dateWrap} ref={wrapRef}>
      <button
        type="button"
        className={`${y.dateBtn} ${invalid ? y.selectInvalid : ''}`}
        onClick={() => setOpen(v => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        <span className={`${y.dateBtnLeft} ${!displayLabel ? y.datePlaceholder : ''}`}>
          <Calendar size={14} />
          <span>{displayLabel || placeholder}</span>
        </span>
        {value && (
          <span
            role="button"
            tabIndex={0}
            className={y.dateClear}
            aria-label="Tarihi temizle"
            onClick={e => {
              e.stopPropagation();
              onChange('');
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onChange('');
              }
            }}
          >
            <X size={12} />
          </span>
        )}
      </button>

      {open && (
        <div className={y.datePop} role="dialog" aria-label={ariaLabel}>
          <div className={y.dateHead}>
            <button type="button" className={y.dateNavBtn} onClick={() => shiftMonth(-1)} aria-label="Önceki ay">
              <ChevronLeft size={14} />
            </button>
            <span className={y.dateMonth}>{TR_MONTHS[view.m]} {view.y}</span>
            <button type="button" className={y.dateNavBtn} onClick={() => shiftMonth(1)} aria-label="Sonraki ay">
              <ChevronRight size={14} />
            </button>
          </div>
          <div className={y.dateWeekdays}>
            {TR_DAYS.map(day => <span key={day}>{day}</span>)}
          </div>
          <div className={y.dateGrid}>
            {cells.map(cell => (
              <button
                key={cell.iso}
                type="button"
                className={
                  cell.isSelected ? y.dateCellSel
                    : !cell.inMonth ? y.dateCellMuted
                    : cell.isToday ? y.dateCellToday
                    : y.dateCell
                }
                onClick={() => {
                  emitDate(cell.iso);
                  if (!withTime) setOpen(false);
                }}
              >
                {cell.date.getDate()}
              </button>
            ))}
          </div>
          {withTime && (
            <div className={y.dateTimeRow}>
              <span className={y.dateTimeLabel}>Saat</span>
              <input
                type="time"
                className={y.dateTimeInput}
                value={timePart || '18:00'}
                aria-label={`${ariaLabel} saati`}
                onChange={e => emitTime(e.target.value)}
              />
            </div>
          )}
          <div className={y.dateFoot}>
            <button
              type="button"
              className={y.dateFootBtn}
              onClick={() => {
                emitDate(toIsoDate(today));
                if (!withTime) setOpen(false);
              }}
            >
              Bugün
            </button>
            {withTime ? (
              <button
                type="button"
                className={y.dateFootBtn}
                onClick={() => setOpen(false)}
              >
                Tamam
              </button>
            ) : value ? (
              <button
                type="button"
                className={`${y.dateFootBtn} ${y.dateFootMuted}`}
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
              >
                Temizle
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function CustomSelect({
  value,
  options,
  placeholder,
  ariaLabel,
  invalid,
  onChange,
}: {
  value: string;
  options: ReadonlyArray<{ value: string; label: string; hint?: string }>;
  placeholder: string;
  ariaLabel: string;
  invalid?: boolean;
  onChange: (val: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = options.find(o => o.value === value);

  return (
    <div className={y.selectWrap} ref={wrapRef}>
      <button
        type="button"
        className={`${y.selectBtn} ${!current ? y.selectPlaceholder : ''} ${invalid ? y.selectInvalid : ''}`}
        onClick={() => setOpen(v => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        <span className={y.selectLabel}>{current ? current.label : placeholder}</span>
        <ChevronDown size={15} className={`${y.selectChevron} ${open ? y.selectChevronOpen : ''}`} />
      </button>
      {open && (
        <div className={y.selectMenu} role="listbox" aria-label={ariaLabel}>
          {options.map(opt => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value || '__empty'}
                type="button"
                role="option"
                aria-selected={active}
                className={`${y.selectOption} ${active ? y.selectOptionActive : ''}`}
                onClick={() => { onChange(opt.value); setOpen(false); }}
              >
                <span className={y.selectOptText}>
                  <span>{opt.label}</span>
                  {opt.hint && <small>{opt.hint}</small>}
                </span>
                {active && <Check size={14} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ToggleSwitch({
  checked,
  label,
  hint,
  onChange,
}: {
  checked: boolean;
  label: string;
  hint?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={y.switchRow}
      onClick={() => onChange(!checked)}
    >
      <span className={y.switchText}>
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </span>
      <span className={`${y.switchTrack} ${checked ? y.switchTrackOn : ''}`} aria-hidden="true">
        <span className={y.switchThumb} />
      </span>
    </button>
  );
}

export default function YeniSinavPage() {
  const router = useRouter();
  const { href } = useOlcmePath();

  const [form, setForm]             = useState<ExamCreateForm>({ ...EXAM_CREATE_FORM_DEFAULT });
  const [sessions, setSessions]     = useState<SessionCreateForm[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [error, setError]           = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [touched, setTouched]       = useState(false);

  /* Lookup verileri */
  const [siniflar, setSiniflar]                 = useState<LookupItem[]>([]);
  const [sinifSeviyeleri, setSinifSeviyeleri]   = useState<LookupItem[]>([]);
  const [denemePaketleri, setDenemePaketleri]   = useState<LookupItem[]>([]);
  const [kurumDefaultYear, setKurumDefaultYear] = useState(2026);
  const [managedYears, setManagedYears]         = useState<number[]>([2024, 2025, 2026]);
  const [duplicateName, setDuplicateName]       = useState(false);
  const [lookupError, setLookupError]           = useState('');

  const [templates, setTemplates] = useState<TemplateMap>({});
  const [manualSections, setManualSections] = useState<ManualSectionDraft[]>([]);
  const [curriculumSubjects, setCurriculumSubjects] = useState<SubjectItem[]>([]);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [maxVisitedStep, setMaxVisitedStep] = useState(1);
  const [preview, setPreview] = useState<PreviewStudent[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [removedAutoIds, setRemovedAutoIds] = useState<number[]>([]);
  const [manualStudents, setManualStudents] = useState<PreviewStudent[]>([]);
  const [rooms, setRooms] = useState<ExamRoomItem[]>([]);
  const [salonlar, setSalonlar] = useState<DenemeSalon[]>([]);
  const [globalSeatSeed, setGlobalSeatSeed] = useState(0);
  const [roomSeatSeeds, setRoomSeatSeeds] = useState<Record<number, number>>({});
  const [seatMoves, setSeatMoves] = useState<SeatMove[]>([]);
  const keySeqRef = useRef(1);
  const [sessionKeys, setSessionKeys] = useState<number[]>([]);
  const [roomKeys, setRoomKeys] = useState<number[]>([]);

  /* ── Veri yükleme ────────────────────────────────────────────────────────── */
  useEffect(() => {
    let active = true;
    const failed: string[] = [];
    const safe = <T,>(p: Promise<T>, label: string, apply: (v: T) => void) =>
      p.then(v => { if (active) apply(v); }).catch(() => { failed.push(label); });

    Promise.all([
      safe(examApi.siniflar(), 'sınıflar', setSiniflar),
      safe(examApi.sinifSeviyeleri(), 'sınıf seviyeleri', setSinifSeviyeleri),
      safe(examApi.denemePaketleri(), 'deneme paketleri', setDenemePaketleri),
      safe(examApi.denemeSalonlari(), 'salonlar', setSalonlar),
      safe(puanAyarlariApi.get(), 'puan ayarları', d => {
        setKurumDefaultYear(d.default_puan_yili);
        setManagedYears(d.managed_years);
      }),
    ]).then(() => {
      if (active && failed.length > 0) {
        setLookupError(`Bazı tanımlar yüklenemedi: ${failed.join(', ')}. Sayfayı yenileyin.`);
      }
    });
    return () => { active = false; };
  }, []);

  /* ── Hafif isim çakışma kontrolü (tüm sınavları çekmez) ────────────────── */
  useEffect(() => {
    const trimmed = form.name.trim();
    if (trimmed.length < 2) {
      setDuplicateName(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      examApi.list({ search: trimmed })
        .then(list => {
          if (cancelled) return;
          const lower = trimmed.toLocaleLowerCase('tr');
          setDuplicateName(list.some(e => e.name.trim().toLocaleLowerCase('tr') === lower));
        })
        .catch(() => {
          if (!cancelled) setDuplicateName(false);
        });
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [form.name]);

  /* ── Kaydedilmemiş değişiklik koruması ─────────────────────────────────── */
  const isDirty = Boolean(
    form.name.trim()
    || form.exam_type
    || form.description.trim()
    || sessions.length > 0
    || form.sinif_ids.length > 0
    || form.sinif_seviyesi_ids.length > 0
    || form.deneme_paketi_ids.length > 0
    || manualStudents.length > 0,
  );

  useEffect(() => {
    if (!isDirty || submitting) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty, submitting]);

  const handleBackToList = () => {
    if (isDirty && !submitting) {
      setLeaveModalOpen(true);
      return;
    }
    router.push(href());
  };

  const toggleCatalogSalon = (salon: DenemeSalon) => {
    const targetKey = salon.name.trim().toLocaleLowerCase('tr');
    const sameIdx = rooms
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => item.name.trim().toLocaleLowerCase('tr') === targetKey);

    if (sessions.length <= 1) {
      if (sameIdx.length > 0) {
        const drop = new Set(sameIdx.map(x => x.idx));
        setRooms(prev => prev.filter((_, j) => !drop.has(j)));
        setRoomKeys(prev => prev.filter((_, j) => !drop.has(j)));
        setError('');
        return;
      }
      setError('');
      setRoomKeys(prev => [...prev, keySeqRef.current++]);
      setRooms(prev => [...prev, {
        name: salon.name,
        capacity: salon.capacity,
        inactive_seats: salon.inactive_seats || [],
        seat_start: 1,
        seat_gap: 0,
        order: prev.length,
      }]);
      return;
    }

    if (sameIdx.some(({ item }) => item.session_index == null)) {
      const drop = new Set(sameIdx.map(x => x.idx));
      setRooms(prev => prev.filter((_, j) => !drop.has(j)));
      setRoomKeys(prev => prev.filter((_, j) => !drop.has(j)));
      setError('');
      return;
    }
    const taken = new Set(
      sameIdx.map(({ item }) => item.session_index).filter((n): n is number => n != null),
    );
    const missing = sessions.findIndex((_, i) => !taken.has(i));
    if (missing < 0) {
      const drop = new Set(sameIdx.map(x => x.idx));
      setRooms(prev => prev.filter((_, j) => !drop.has(j)));
      setRoomKeys(prev => prev.filter((_, j) => !drop.has(j)));
      setError('');
      return;
    }
    const clash = [...taken].some(i => sessionsShareClock(sessions[i], sessions[missing]));
    if (clash) {
      setError(`${salon.name} aynı gün ve saatte başka bir oturumda. Farklı gün veya saat seçin.`);
      return;
    }
    setError('');
    setRoomKeys(prev => [...prev, keySeqRef.current++]);
    setRooms(prev => [...prev, {
      name: salon.name,
      capacity: salon.capacity,
      inactive_seats: salon.inactive_seats || [],
      seat_start: 1,
      seat_gap: 0,
      order: prev.length,
      session_index: missing,
    }]);
  };

  const handleAddRoom = (room: ExamRoomItem) => {
    setRoomKeys(prev => [...prev, keySeqRef.current++]);
    setRooms(prev => [...prev, room]);
  };

  const handleRemoveRoom = (index: number) => {
    setRooms(prev => prev.filter((_, j) => j !== index));
    setRoomKeys(prev => prev.filter((_, j) => j !== index));
  };

  useEffect(() => {
    examApi.templates(form.include_optional_philosophy).then(setTemplates).catch(() => {});
  }, [form.include_optional_philosophy]);

  const currentTemplate = form.exam_type ? templates[form.exam_type] : null;
  const manualTemplate = isManualSectionExamType(form.exam_type);

  /* Sınav türü seçilince toplam süre şablondan gelir. Elle değiştirilmiş oturum süresi korunur. */
  const appliedDuration = useRef('');
  const appliedPenaltyType = useRef('');
  useEffect(() => {
    if (!form.exam_type) return;
    const tpl = templates[form.exam_type];
    const nextDuration = tpl ? String(tpl.duration) : '';
    const previous = appliedDuration.current;
    const typeChanged = appliedPenaltyType.current !== form.exam_type;
    appliedPenaltyType.current = form.exam_type;
    setForm(p => ({
      ...p,
      duration_minutes: nextDuration || p.duration_minutes,
      apply_template: !isManualSectionExamType(form.exam_type),
      curriculum_band: resolveBand(form.exam_type, p.curriculum_band),
      ...(typeChanged ? { wrong_answer_count: defaultWrongAnswerCount(form.exam_type) } : {}),
    }));
    if (nextDuration) {
      setSessions(prev => prev.map(ss => {
        if (ss.duration_minutes && previous && ss.duration_minutes !== previous) return ss;
        const next = { ...ss, duration_minutes: nextDuration };
        const computed = addMinutes(ss.start_time, Number(nextDuration));
        if (computed) next.end_time = computed;
        return next;
      }));
      appliedDuration.current = nextDuration;
    }
    if (typeChanged) {
      setManualSections([]);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.exam_type, templates]);

  const activeBand = resolveBand(form.exam_type, form.curriculum_band);

  useEffect(() => {
    if (!form.exam_type) {
      setCurriculumSubjects([]);
      return;
    }
    curriculumApi.listSubjects(undefined, activeBand)
      .then(setCurriculumSubjects)
      .catch(() => setCurriculumSubjects([]));
  }, [form.exam_type, activeBand]);

  useEffect(() => {
    if (!curriculumSubjects.length) return;
    const allowed = new Set(curriculumSubjects.map(item => item.id));
    setManualSections(prev => {
      let changed = false;
      const nextId = (current: number | null, name: string) => {
        if (current && allowed.has(current)) return current;
        const matched = matchSubjectId(curriculumSubjects, name);
        if (matched !== current) changed = true;
        return matched;
      };
      const next = prev.map(row => {
        const subject_id = nextId(row.subject_id, row.name);
        const sub_sections = row.sub_sections.map(sub => {
          const subId = nextId(sub.subject_id, sub.name);
          return subId === sub.subject_id ? sub : { ...sub, subject_id: subId };
        });
        if (subject_id === row.subject_id && sub_sections.every((sub, i) => sub === row.sub_sections[i])) {
          return row;
        }
        return { ...row, subject_id, sub_sections };
      });
      return changed ? next : prev;
    });
  }, [curriculumSubjects]);

  /* ── Helpers ─────────────────────────────────────────────────────────────── */
  const setField = useCallback(
    <K extends keyof ExamCreateForm>(key: K, value: ExamCreateForm[K]) =>
      setForm(p => ({ ...p, [key]: value })), [],
  );

  const templatesReady = Object.keys(templates).length > 0;
  const hasBuiltInTemplate = !!(currentTemplate && currentTemplate.sections.length > 0);
  const editingTemplate = manualTemplate
    || !form.apply_template
    || (templatesReady && !!form.exam_type && !hasBuiltInTemplate);

  const seedDrafts = (sections: TemplateSec[], subSections?: Record<string, TemplateSec[]>) =>
    templateToDrafts(sections, subSections).map(row => ({
      ...row,
      subject_id: matchSubjectId(curriculumSubjects, row.name),
      sub_sections: row.sub_sections.map(sub => ({
        ...sub,
        subject_id: matchSubjectId(curriculumSubjects, sub.name),
      })),
    }));

  const startEditingTemplate = () => {
    if (currentTemplate) setManualSections(seedDrafts(currentTemplate.sections, currentTemplate.sub_sections));
    setField('apply_template', false);
    setTemplateOpen(true);
  };
  const resetBuiltInTemplate = () => {
    setManualSections([]);
    setField('apply_template', true);
  };

  const toggleSinif = (id: number) =>
    setForm(p => ({
      ...p,
      sinif_ids: p.sinif_ids.includes(id)
        ? p.sinif_ids.filter(x => x !== id)
        : [...p.sinif_ids, id],
    }));

  const toggleSeviye = (id: number) =>
    setForm(p => ({
      ...p,
      sinif_seviyesi_ids: p.sinif_seviyesi_ids.includes(id)
        ? p.sinif_seviyesi_ids.filter(x => x !== id)
        : [...p.sinif_seviyesi_ids, id],
    }));

  const togglePaket = (id: number) =>
    setForm(p => ({
      ...p,
      deneme_paketi_ids: p.deneme_paketi_ids.includes(id)
        ? p.deneme_paketi_ids.filter(x => x !== id)
        : [...p.deneme_paketi_ids, id],
    }));

  const isLgsType = form.exam_type === 'LGS' || form.exam_type === 'LGS_7';

  const addSession = () => {
    const newKey = keySeqRef.current++;
    setSessionKeys(k => [...k, newKey]);
    setSessions(p => {
      const idx = p.length;
      const prev = idx > 0 ? p[idx - 1] : null;
      // MEB LGS resmi oturum süreleri: 1. Sözel 75 dk, 45 dk ara, 2. Sayısal 80 dk
      const defaultDur = isLgsType
        ? (idx === 0 ? '75' : idx === 1 ? '80' : '')
        : (idx === 0 ? (form.duration_minutes || (currentTemplate ? String(currentTemplate.duration) : '')) : '');
      const defaultName = isLgsType
        ? (idx === 0 ? '1. Oturum (Sözel)' : idx === 1 ? '2. Oturum (Sayısal)' : `${idx + 1}. Oturum`)
        : `${idx + 1}. Oturum`;
      const startTime = isLgsType && idx === 1 && prev?.end_time
        ? addMinutes(prev.end_time, 45)
        : '';
      const endTime = startTime && defaultDur ? addMinutes(startTime, Number(defaultDur)) : '';
      return [...p, {
        ...EMPTY_SESSION,
        name: defaultName,
        order: idx,
        session_date: prev ? prev.session_date : '',
        duration_minutes: defaultDur,
        start_time: startTime,
        end_time: endTime,
      }];
    });
  };

  const updateSession = (i: number, field: keyof SessionCreateForm, value: unknown) =>
    setSessions(p => p.map((ss, j) => {
      if (j !== i) return ss;
      const next = { ...ss, [field]: value } as SessionCreateForm;
      // Başlangıç saati veya süre değişince bitiş saatini otomatik hesapla;
      // oturum süresi boşsa toplam sınav süresini (veya şablon süresini) baz al.
      if (field === 'start_time' || field === 'duration_minutes') {
        const effDuration = Number(
          next.duration_minutes || form.duration_minutes || currentTemplate?.duration || 0,
        );
        if (field === 'start_time' && !next.duration_minutes && effDuration > 0 && p.length === 1) {
          next.duration_minutes = String(effDuration);
        }
        const computed = addMinutes(next.start_time, effDuration);
        if (computed) next.end_time = computed;
      }
      return next;
    }));

  const removeSession = (i: number) => {
    setSessionKeys(k => k.filter((_, j) => j !== i));
    setSessions(p => p
      .filter((_, j) => j !== i)
      .map((ss, j) => ({ ...ss, order: j })));
    // Silinen oturuma bağlı salonların session_index değerini temizle / kaydır.
    setRooms(prev => prev.map(rm => {
      if (rm.session_index == null) return rm;
      if (rm.session_index === i) return { ...rm, session_index: null };
      if (rm.session_index > i) return { ...rm, session_index: rm.session_index - 1 };
      return rm;
    }));
  };

  /* ── Doğrulama ───────────────────────────────────────────────────────────── */
  const validate = useCallback((): Record<string, string> => {
    const errs: Record<string, string> = {};

    if (!form.name.trim()) errs.name = 'Sınav adı zorunludur.';
    if (!form.exam_type)   errs.exam_type = 'Sınav türü seçiniz.';
    if (editingTemplate && rangesFromCounts(manualSections).length === 0) {
      errs.sections = 'En az bir üst ders giriniz veya hazır şablona dönün.';
    }

    if (form.duration_minutes && Number(form.duration_minutes) <= 0) {
      errs.duration_minutes = 'Süre 0’dan büyük olmalıdır.';
    }

    if (form.result_publish_date && form.answer_key_publish_date
      && form.answer_key_publish_date < form.result_publish_date) {
      errs.answer_key_publish_date =
        'Cevap anahtarı yayın tarihi, sınav yayın tarihinden önce olamaz.';
    }

    const names = new Set<string>();
    sessions.forEach((ss, i) => {
      const label = ss.name.trim();
      if (!label) {
        errs[`session_${i}`] = 'Oturum adı zorunludur.';
      } else if (names.has(label.toLowerCase())) {
        errs[`session_${i}`] = 'Aynı sınavda iki oturum aynı adı taşıyamaz.';
      } else {
        names.add(label.toLowerCase());
      }
      if (ss.start_time && ss.end_time && ss.end_time <= ss.start_time) {
        errs[`session_${i}`] = 'Bitiş saati başlangıç saatinden sonra olmalıdır.';
      }
      if (ss.duration_minutes && Number(ss.duration_minutes) <= 0) {
        errs[`session_${i}`] = 'Oturum süresi 0’dan büyük olmalıdır.';
      }
    });

    return errs;
  }, [form, sessions, manualSections, editingTemplate]);

  useEffect(() => {
    if (touched) setFieldErrors(validate());
  }, [touched, validate]);

  /* Oturumlardan türetilen sınav tarihi — backend de aynı kuralı uygular */
  const derivedExamDate = useMemo(() => {
    const dates = sessions.map(ss => ss.session_date).filter(Boolean).sort();
    return dates[0] ?? '';
  }, [sessions]);

  const previewReq = useRef(0);
  const loadPreview = useCallback(async () => {
    const req = ++previewReq.current;
    if (!form.sinif_ids.length && !form.sinif_seviyesi_ids.length && !form.deneme_paketi_ids.length) {
      setPreview([]);
      setPreviewLoading(false);
      return;
    }
    setPreviewLoading(true);
    try {
      const data = await examApi.previewParticipants({
        sinif_ids: form.sinif_ids,
        sinif_seviyesi_ids: form.sinif_seviyesi_ids,
        deneme_paketi_ids: form.deneme_paketi_ids,
      });
      if (req !== previewReq.current) return;
      setPreview(data.students);
    } catch {
      if (req !== previewReq.current) return;
      setPreview([]);
    } finally {
      if (req === previewReq.current) setPreviewLoading(false);
    }
  }, [form.sinif_ids, form.sinif_seviyesi_ids, form.deneme_paketi_ids]);

  useEffect(() => {
    if (step < 2) return;
    const hasFilter = form.sinif_ids.length > 0
      || form.sinif_seviyesi_ids.length > 0
      || form.deneme_paketi_ids.length > 0;
    if (!hasFilter) {
      previewReq.current += 1;
      setPreview([]);
      setPreviewLoading(false);
      return;
    }
    setPreviewLoading(true);
    const timer = window.setTimeout(() => { loadPreview(); }, 200);
    return () => window.clearTimeout(timer);
  }, [step, form.sinif_ids, form.sinif_seviyesi_ids, form.deneme_paketi_ids, loadPreview]);

  const allCandidates = useMemo(() => {
    const previewIds = new Set(preview.map(p => p.student_id));
    const extras = manualStudents
      .filter(m => !previewIds.has(m.student_id))
      .map(m => ({ ...m, source: 'manual' as const }));
    return [...preview, ...extras];
  }, [preview, manualStudents]);

  const roster = useMemo(() => {
    const removed = new Set(removedAutoIds);
    return allCandidates.filter(p => !removed.has(p.student_id));
  }, [allCandidates, removedAutoIds]);

  const removedStudents = useMemo(() => {
    const removed = new Set(removedAutoIds);
    return allCandidates.filter(p => removed.has(p.student_id));
  }, [allCandidates, removedAutoIds]);

  const handleRemoveIds = useCallback((ids: number[]) => {
    if (!ids.length) return;
    setRemovedAutoIds(prev => [...new Set([...prev, ...ids])]);
  }, []);

  const handleRestoreIds = useCallback((ids: number[]) => {
    if (!ids.length) return;
    const restoreSet = new Set(ids);
    setRemovedAutoIds(prev => prev.filter(id => !restoreSet.has(id)));
  }, []);

  const handleAddManual = useCallback((student: PreviewStudent) => {
    setRemovedAutoIds(prev => prev.filter(id => id !== student.student_id));
    setManualStudents(prev => (
      prev.some(m => m.student_id === student.student_id)
        ? prev
        : [...prev, { ...student, source: 'manual' }]
    ));
  }, []);

  const totalCap = rooms.reduce((a, r) => a + seatNumbers(r).length, 0);
  const capError = (() => {
    const reuse = sameSalonReuseError(rooms, sessions);
    if (reuse) return reuse;
    if (!rooms.some(r => r.name.trim())) return '';
    if (sessions.length < 2) {
      return roster.length > totalCap
        ? `${roster.length} öğrenci için toplam salon kapasitesi ${totalCap}.`
        : '';
    }
    for (let i = 0; i < sessions.length; i += 1) {
      const pref = sessions[i].schedule_preference || 'FARKETMEZ';
      const count = roster.filter(st => pref === 'FARKETMEZ' || (st.schedule_group || 'HAFTA_ICI') === pref).length;
      const cap = rooms
        .filter(r => r.name.trim() && (r.session_index == null || r.session_index === i))
        .reduce((a, r) => a + seatNumbers(r).length, 0);
      if (count > cap) {
        const name = sessions[i].name || `${i + 1}. oturum`;
        return `${name}: ${count} öğrenci, bu oturumun salon kapasitesi ${cap}.`;
      }
    }
    return '';
  })();

  const baseSeatingPlan = useMemo(
    () => buildSeatingPlan(roster, rooms, sessions, globalSeatSeed, roomSeatSeeds),
    [roster, rooms, sessions, globalSeatSeed, roomSeatSeeds],
  );
  const seatingPlan = useMemo(
    () => applySeatMoves(baseSeatingPlan, seatMoves),
    [baseSeatingPlan, seatMoves],
  );
  const seated = seatingPlan.seated;

  const handleGlobalShuffle = useCallback(() => {
    setGlobalSeatSeed(n => n + 1);
    setRoomSeatSeeds({});
    setSeatMoves([]);
  }, []);

  const handleRoomShuffle = useCallback((originalIndex: number) => {
    setRoomSeatSeeds(prev => ({ ...prev, [originalIndex]: (prev[originalIndex] ?? 0) + 1 }));
    setSeatMoves([]);
  }, []);

  const handleRoomModeChange = useCallback((originalIndex: number, mode: SeatingMode) => {
    setRooms(prev => prev.map((item, j) => (j === originalIndex ? { ...item, seating_mode: mode } : item)));
    setSeatMoves([]);
  }, []);

  const handleSwapStudents = useCallback((a: SwapPick, b: SwapPick) => {
    setSeatMoves(prev => [
      ...prev,
      { kind: 'swap', aId: a.student_id, bId: b.student_id, sessionIndex: a.session_index },
    ]);
  }, []);

  const handleMoveToEmptySeat = useCallback((pick: SwapPick, targetRoomIndex: number, targetSeatNo: number) => {
    setSeatMoves(prev => [
      ...prev,
      {
        kind: 'move',
        studentId: pick.student_id,
        roomIndex: targetRoomIndex,
        seatNo: targetSeatNo,
        sessionIndex: pick.session_index,
      },
    ]);
  }, []);

  const goNext = () => {
    if (step === 1) {
      setTouched(true);
      const errs = validate();
      setFieldErrors(errs);
      if (Object.keys(errs).length > 0) {
        setError('Lütfen işaretli alanları düzeltin.');
        return;
      }
      setError('');
    }
    if ((step === 4 || step === 5) && capError) {
      setError(capError);
      return;
    }
    setError('');
    setStep(n => {
      const next = Math.min(6, n + 1);
      setMaxVisitedStep(m => Math.max(m, next));
      return next;
    });
  };

  /* ── Submit ──────────────────────────────────────────────────────────────── */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step !== 6 || submitting) return;
    setTouched(true);

    const errs = validate();
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      setError('Lütfen işaretli alanları düzeltin.');
      setStep(1);
      return;
    }
    if (capError) {
      setError(capError);
      setStep(4);
      return;
    }

    setSubmitting(true);
    setError('');

    let examId: number | null = null;
    try {
      const previewIds = new Set(preview.map(p => p.student_id));
      const removedSet = new Set(removedAutoIds);
      const scopedRemovedIds = preview
        .filter(p => removedSet.has(p.student_id))
        .map(p => p.student_id);
      const scopedManualIds = manualStudents
        .filter(m => !previewIds.has(m.student_id) && !removedSet.has(m.student_id))
        .map(m => m.student_id);
      const exam = await examApi.create({
        ...form,
        include_optional_philosophy: examSupportsOptionalPhilosophy(form.exam_type)
          ? form.include_optional_philosophy
          : false,
        apply_template: editingTemplate ? false : form.apply_template,
        sections: editingTemplate ? rangesFromCounts(manualSections) : undefined,
        deneme_paketi: form.deneme_paketi_ids[0] ?? form.deneme_paketi,
        rooms: rooms.filter(r => r.name.trim()),
        removed_auto_ids: scopedRemovedIds,
        manual_student_ids: scopedManualIds,
        seating_mode: rooms.find(r => r.name.trim())?.seating_mode || (rooms.some(r => r.name.trim()) ? 'shuffle' : undefined),
        seat_assignments: seated.map(x => ({
          student_id: x.student_id,
          room_name: x.room_name,
          room_index: x.room_index,
          seat_no: x.seat_no,
          ...(x.session_index != null ? { session_index: x.session_index } : {}),
        })),
        sessions,
      });
      examId = exam.id;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Sınav oluşturulamadı.');
      setSubmitting(false);
      return;
    }

    router.push(href(String(examId)));
  };

  const templateTotal = currentTemplate
    ? templateOpticalTotal(currentTemplate.sections, currentTemplate.sub_sections)
    : 0;
  const questionTotal = editingTemplate
    ? totalQuestionsFromDrafts(manualSections)
    : (form.apply_template && currentTemplate ? templateTotal : 0);
  const sectionTotal = editingTemplate
    ? rangesFromCounts(manualSections).length
    : (form.apply_template && currentTemplate ? currentTemplate.sections.length : 0);
  const sectionCountLabel = questionTotal
    ? `${sectionTotal} üst · ${questionTotal} soru`
    : '—';

  const err = (key: string) => (touched ? fieldErrors[key] : undefined);
  const typeMeta = form.exam_type ? TYPE_META[form.exam_type] : null;

  /* ═══════════ RENDER ═══════════ */

  return (
    <div className={`section ${y.page}`}>

      <header className={y.header}>
        <div className={y.headerTop}>
          <div style={{ minWidth: 0 }}>
            <nav className={y.breadcrumb} aria-label="Konum">
              <button type="button" className={y.crumbLink} onClick={handleBackToList}>
                Sınav Listesi
              </button>
              <Icon name="chevronRight" size={12} />
              <span className={y.crumbCurrent}>Yeni Sınav</span>
            </nav>
            <div className={y.titleBlock}>
              <h1 className={y.title}>Yeni Sınav Oluştur</h1>
            </div>
          </div>
          <button type="button" className={y.action} onClick={handleBackToList}>
            <Icon name="back" size={14} />
            <span className={y.actionLabel}>Listeye dön</span>
          </button>
        </div>
        <div className={y.metrics}>
          <div className={y.metric} title={typeMeta?.hint}>
            <span className={y.metricValue}>{typeMeta?.short || '—'}</span>
            <span className={y.metricLabel}><Icon name="exam" size={12} />Tür</span>
          </div>
          <div className={y.metric}>
            <span className={y.metricValue}>{questionTotal || '—'}</span>
            <span className={y.metricLabel}><Icon name="layers" size={12} />Soru</span>
          </div>
          <div className={y.metric}>
            <span className={y.metricValue}>{form.duration_minutes || '—'}</span>
            <span className={y.metricLabel}><Icon name="clock" size={12} />Süre (dk)</span>
          </div>
          <div className={y.metric}>
            <span className={y.metricValue}>{derivedExamDate ? fmtSessionDate(derivedExamDate) : 'Tarihsiz'}</span>
            <span className={y.metricLabel}><Icon name="calendar" size={12} />Tarih</span>
          </div>
          <div className={y.metric}>
            <span className={y.metricValue}>{sessions.length || '—'}</span>
            <span className={y.metricLabel}><Icon name="document" size={12} />Oturum</span>
          </div>
        </div>
      </header>

      {lookupError && (
        <div className={`${y.notice} ${y.noticeWarn}`} role="status">
          <Icon name="error" size={16} />
          <span>{lookupError}</span>
        </div>
      )}

      {error && (
        <div className={`${r.toast} mobile-above-nav`} role="alert">
          <Icon name="error" size={18} />
          <span>{error}</span>
          <button type="button" className={r.toastClose} onClick={() => setError('')} aria-label="Kapat">×</button>
        </div>
      )}

      <nav className={y.stepper} aria-label="Oluşturma adımları">
        <div className={y.stepperTrack}>
          {WIZARD.map(w => (
            <button
              key={w.n}
              type="button"
              className={`${y.stepBtn} ${step === w.n ? y.stepOn : ''} ${maxVisitedStep >= w.n && step !== w.n ? y.stepDone : ''}`}
              onClick={() => { if (w.n <= maxVisitedStep) setStep(w.n); }}
              disabled={w.n > maxVisitedStep}
            >
              <span className={y.stepDot}>
                {step > w.n ? <Icon name="check" size={13} strokeWidth={3} /> : w.n}
              </span>
              <span className={y.stepLabel}>{w.label}</span>
            </button>
          ))}
        </div>
        <p className={y.stepperNow}>{WIZARD[step - 1]?.full}</p>
      </nav>

      <form
        onSubmit={handleSubmit}
        onKeyDown={e => {
          if (e.key === 'Enter' && step < 6 && (e.target as HTMLElement).tagName === 'INPUT') {
            e.preventDefault();
          }
        }}
        noValidate
      >
        {step === 1 && (
        <div className={y.stack}>
          <section className={y.card}>
            <div className={y.cardHead}>
              <div>
                <h2>Temel bilgiler</h2>
              </div>
            </div>
            <div className={y.cardBody}>
              <div className={y.fields}>
                <label className={y.field}>
                  <span>Sınav adı *</span>
                  <input
                    placeholder="Örn: TYT Deneme 1"
                    value={form.name}
                    data-invalid={err('name') ? 'true' : undefined}
                    onChange={e => setField('name', e.target.value)}
                    onBlur={() => setTouched(true)}
                  />
                  {err('name') && <em className={y.fieldErr}>{err('name')}</em>}
                  {duplicateName && !err('name') && (
                    <em className={`${y.fieldErr} ${y.fieldWarn}`}>Bu adla bir sınav zaten var.</em>
                  )}
                </label>
                <div className={y.fields3}>
                  <div className={y.field}>
                    <span>Sınav türü *</span>
                    <CustomSelect
                      value={form.exam_type}
                      options={EXAM_TYPES.map(t => ({
                        value: t.value,
                        label: t.label,
                        hint: TYPE_META[t.value]?.hint,
                      }))}
                      placeholder="Seçiniz…"
                      ariaLabel="Sınav türü"
                      invalid={Boolean(err('exam_type'))}
                      onChange={v => {
                        setTouched(true);
                        setField('exam_type', v as ExamCreateForm['exam_type']);
                      }}
                    />
                    {err('exam_type') && <em className={y.fieldErr}>{err('exam_type')}</em>}
                  </div>
                  <label className={y.field}>
                    <span>Toplam süre (dk)</span>
                    <input
                      type="number"
                      min={1}
                      inputMode="numeric"
                      placeholder="165"
                      value={form.duration_minutes}
                      data-invalid={err('duration_minutes') ? 'true' : undefined}
                      onChange={e => setField('duration_minutes', e.target.value)}
                    />
                    {err('duration_minutes') && <em className={y.fieldErr}>{err('duration_minutes')}</em>}
                  </label>
                  <div className={y.field}>
                    <span>Kitapçık türü</span>
                    <div className={y.segControl} role="radiogroup" aria-label="Kitapçık türü">
                      {BOOKLET_TYPES.map(b => (
                        <button
                          key={b.value}
                          type="button"
                          role="radio"
                          aria-checked={form.booklet_type === b.value}
                          className={form.booklet_type === b.value ? y.segBtnOn : y.segBtn}
                          onClick={() => setField('booklet_type', b.value)}
                        >
                          {BOOKLET_SEGMENT_LABELS[b.value] || b.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className={y.fields2}>
                  <div className={y.field}>
                    <span>Yanlış cevap düzeltme</span>
                    <div className={y.segControl} role="radiogroup" aria-label="Yanlış cevap düzeltme">
                      {PENALTY_OPTIONS.map(opt => (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={String(form.wrong_answer_count) === opt.value}
                          className={String(form.wrong_answer_count) === opt.value ? y.segBtnOn : y.segBtn}
                          onClick={() => setField('wrong_answer_count', opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className={y.field}>
                    <span>Açıklama</span>
                    <textarea
                      placeholder="Opsiyonel not…"
                      value={form.description}
                      onChange={e => setField('description', e.target.value)}
                    />
                  </label>
                </div>
              </div>
            </div>
          </section>

          <section className={y.card}>
            <div className={y.cardHead}>
              <div>
                <h2>Oturumlar &amp; zamanlama</h2>
                <p>
                  Sınav tarihi oturumlardan alınır: en erken oturum günü takvime işlenir.
                  {derivedExamDate && <> Şu anki tarih: <strong>{fmtSessionDate(derivedExamDate)}</strong></>}
                </p>
              </div>
              {sessions.length > 0 && (
                <button type="button" className={y.ghost} onClick={addSession}>
                  <Plus size={14} />
                  Oturum ekle
                </button>
              )}
            </div>
            <div className={y.cardBody}>
              {sessions.length === 0 ? (
                <div className={y.empty}>
                  <span>Henüz oturum eklenmedi. Oturum yoksa sınav tarihsiz kaydedilir.</span>
                  <button type="button" className={y.softActionBtn} onClick={addSession}>
                    <Plus size={14} />
                    Oturum ekle
                  </button>
                </div>
              ) : sessions.map((sess, idx) => (
                <div key={sessionKeys[idx] ?? `sess-${idx}`} className={y.session}>
                  <div className={y.sessionTop}>
                    <div className={y.sessionWho}>
                      <span className={y.sessionNum}>{idx + 1}</span>
                      <div>
                        <div className={y.sessionTitle}>{sess.name || `${idx + 1}. Oturum`}</div>
                        <div className={y.sessionMeta}>
                          {sess.session_date ? fmtSessionDate(sess.session_date) : 'Tarih seçilmedi'}
                          {sess.start_time ? ` · ${sess.start_time}` : ''}
                          {sess.end_time ? `–${sess.end_time}` : ''}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className={y.iconDangerBtn}
                      onClick={() => removeSession(idx)}
                      aria-label={`${sess.name || `${idx + 1}. Oturum`} kaldır`}
                      title="Oturumu kaldır"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <div className={y.fields3}>
                    <label className={y.field}>
                      <span>Oturum adı *</span>
                      <input value={sess.name} placeholder="1. Oturum"
                        onChange={e => updateSession(idx, 'name', e.target.value)}
                        onBlur={() => setTouched(true)} />
                    </label>
                    <div className={y.field}>
                      <span>Tarih</span>
                      <ModernDatePicker
                        value={sess.session_date}
                        ariaLabel={`${sess.name || `${idx + 1}. Oturum`} tarihi`}
                        onChange={iso => updateSession(idx, 'session_date', iso)}
                      />
                    </div>
                    <label className={y.field}>
                      <span>Süre (dk)</span>
                      <input type="number" min={1} inputMode="numeric" value={sess.duration_minutes} placeholder="75"
                        onChange={e => updateSession(idx, 'duration_minutes', e.target.value)} />
                    </label>
                  </div>
                  <div className={y.sessionBottomRow}>
                    <label className={y.field}>
                      <span>Başlangıç</span>
                      <input type="time" value={sess.start_time}
                        onChange={e => updateSession(idx, 'start_time', e.target.value)} />
                    </label>
                    <label className={y.field}>
                      <span>Bitiş (oto)</span>
                      <input type="time" value={sess.end_time}
                        onChange={e => updateSession(idx, 'end_time', e.target.value)} />
                    </label>
                    <div className={y.field}>
                      <span>Gün tercihi</span>
                      <div className={y.segControl} role="radiogroup" aria-label="Gün tercihi">
                        {SCHEDULE_PREFERENCES.map(pref => (
                          <button
                            key={pref.value}
                            type="button"
                            role="radio"
                            aria-checked={sess.schedule_preference === pref.value}
                            className={sess.schedule_preference === pref.value ? y.segBtnOn : y.segBtn}
                            onClick={() => updateSession(idx, 'schedule_preference', pref.value as SchedulePreference)}
                          >
                            {pref.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  {err(`session_${idx}`) && <em className={y.fieldErr}>{err(`session_${idx}`)}</em>}
                </div>
              ))}
            </div>
          </section>

          <section className={y.card}>
            <div className={y.cardHead}>
              <div>
                <h2>Yayın tarihleri &amp; puanlama</h2>
                <p>
                  Yayın saatleri zorunlu değildir. Otomatik WhatsApp için sınav detayında
                  Zamanlı anahtarını ayrıca açın. Bu tarihler öğrenci ekranını kısıtlamaz.
                </p>
              </div>
            </div>
            <div className={y.cardBody}>
              <div className={y.fields3}>
                <div className={y.field}>
                  <span>Sonuç yayın tarihi</span>
                  <ModernDatePicker
                    value={form.result_publish_date}
                    placeholder="Tarih & saat seç"
                    ariaLabel="Sonuç yayın tarihi"
                    withTime
                    onChange={v => setField('result_publish_date', v)}
                  />
                </div>
                <div className={y.field}>
                  <span>Cevap anahtarı yayın tarihi</span>
                  <ModernDatePicker
                    value={form.answer_key_publish_date}
                    placeholder="Tarih & saat seç"
                    ariaLabel="Cevap anahtarı yayın tarihi"
                    withTime
                    invalid={Boolean(err('answer_key_publish_date'))}
                    onChange={v => setField('answer_key_publish_date', v)}
                  />
                  {err('answer_key_publish_date') && <em className={y.fieldErr}>{err('answer_key_publish_date')}</em>}
                </div>
                <div className={y.field}>
                  <span>Puan yılı</span>
                  <CustomSelect
                    value={form.puan_yili != null ? String(form.puan_yili) : ''}
                    options={[
                      { value: '', label: `Kurum varsayılanı (${kurumDefaultYear})` },
                      ...managedYears.map(yr => ({ value: String(yr), label: `${yr} YKS` })),
                    ]}
                    placeholder={`Kurum varsayılanı (${kurumDefaultYear})`}
                    ariaLabel="Puan yılı"
                    onChange={v => setField('puan_yili', v ? Number(v) : null)}
                  />
                </div>
              </div>
              <div className={y.switchGrid}>
                <ToggleSwitch
                  checked={form.per_section_penalty}
                  label="Bölüm bazlı ceza"
                  hint="Net hesabı ders bazında yapılır"
                  onChange={next => setField('per_section_penalty', next)}
                />
                <ToggleSwitch
                  checked={form.booklet_auto_detect}
                  label="Kitapçık otomatik tespit"
                  hint="Optik veride eksikse otomatik bulunur"
                  onChange={next => setField('booklet_auto_detect', next)}
                />
                {examSupportsOptionalPhilosophy(form.exam_type) && (
                  <ToggleSwitch
                    checked={form.include_optional_philosophy}
                    label="Felsefe (Seçmeli) dahil"
                    hint={optionalPhilosophyHint(form.exam_type)}
                    onChange={next => setField('include_optional_philosophy', next)}
                  />
                )}
              </div>
            </div>
          </section>

          {(() => {
            const canCollapse = hasBuiltInTemplate && !manualTemplate && !editingTemplate;
            const showBody = !canCollapse || templateOpen;
            return (
              <section className={y.card}>
                <div className={`${y.cardHead} ${!showBody ? y.cardHeadCollapsed : ''}`}>
                  <div>
                    <h2>Bölüm şablonu</h2>
                    {questionTotal > 0 && (
                      <p>
                        {`${questionTotal} soru · ${sectionTotal} ana bölüm`}
                        {form.exam_type ? ` · ${bandLabel(activeBand)}` : ''}
                        {currentTemplate?.duration ? ` · ${currentTemplate.duration} dk` : ''}
                      </p>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {canCollapse && (
                      <button
                        type="button"
                        className={y.collapseHeadBtn}
                        aria-expanded={templateOpen}
                        onClick={() => setTemplateOpen(v => !v)}
                      >
                        {templateOpen ? 'Gizle' : 'Şablonu göster'}
                        <ChevronDown size={14} className={`${y.collapseChevron} ${templateOpen ? y.collapseChevronOpen : ''}`} />
                      </button>
                    )}
                    {hasBuiltInTemplate && !manualTemplate && !editingTemplate && (
                      <button type="button" className={y.ghost} onClick={startEditingTemplate}>Düzenle</button>
                    )}
                    {hasBuiltInTemplate && !manualTemplate && editingTemplate && (
                      <button type="button" className={y.ghost} onClick={resetBuiltInTemplate}>Hazır şablona dön</button>
                    )}
                  </div>
                </div>
                {showBody && (
                  <div className={y.cardBody}>
                    {form.exam_type && (
                      <div className={tree.bandRow}>
                        <span style={{ fontSize: 12, color: '#64748b', fontWeight: 650 }}>Müfredat</span>
                        {bandIsLocked(form.exam_type) ? (
                          <span className={tree.bandBtnOn}>{bandLabel(activeBand)}</span>
                        ) : (
                          <>
                            <button type="button" className={activeBand === BAND_YKS ? tree.bandBtnOn : tree.bandBtn}
                              onClick={() => setField('curriculum_band', BAND_YKS)}>
                              {bandLabel(BAND_YKS)}
                            </button>
                            <button type="button" className={activeBand === BAND_LGS ? tree.bandBtnOn : tree.bandBtn}
                              onClick={() => setField('curriculum_band', BAND_LGS)}>
                              {bandLabel(BAND_LGS)}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                    {!form.exam_type ? (
                      <p className={y.hint}>Sınav türü seçildiğinde bölümler burada görünecek.</p>
                    ) : editingTemplate ? (
                      <>
                        {hasBuiltInTemplate && !manualTemplate && (
                          <p className={y.hint}>
                            Hazır şablonu düzenliyorsunuz. Ders ekleyip çıkarabilir, müfredattan bağlayabilirsiniz.
                          </p>
                        )}
                        <ManualSectionsEditor
                          drafts={manualSections}
                          onChange={setManualSections}
                          subjects={curriculumSubjects}
                          error={err('sections')}
                        />
                      </>
                    ) : currentTemplate && currentTemplate.sections.length > 0 ? (
                      <TemplatePreview
                        sections={currentTemplate.sections}
                        subSections={currentTemplate.sub_sections}
                      />
                    ) : (
                      <p className={y.hint}>Bu sınav türünde hazır bölüm yok; üst ders ekleyerek başlayın.</p>
                    )}
                  </div>
                )}
              </section>
            );
          })()}

          <div className={y.stepFooterEnd}>
            <button type="button" className={y.primary} onClick={goNext}>
              Katılımcılara geç
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
        )}

        {step === 2 && (
          <AudiencePicker
            sinifSeviyeleri={sinifSeviyeleri}
            siniflar={siniflar}
            denemePaketleri={denemePaketleri}
            sinifSeviyesiIds={form.sinif_seviyesi_ids}
            sinifIds={form.sinif_ids}
            denemePaketiIds={form.deneme_paketi_ids}
            onToggleSeviye={toggleSeviye}
            onToggleSinif={toggleSinif}
            onTogglePaket={togglePaket}
            examType={form.exam_type}
            totalCount={roster.length}
            previewLoading={previewLoading}
            onClearAll={() => setForm(p => ({
              ...p,
              sinif_seviyesi_ids: [],
              sinif_ids: [],
              deneme_paketi_ids: [],
            }))}
            onApplyPreset={(seviyeIds, paketIds = [], sinifIds = []) => setForm(p => ({
              ...p,
              sinif_seviyesi_ids: seviyeIds,
              deneme_paketi_ids: paketIds,
              sinif_ids: sinifIds,
            }))}
          />
        )}

        {step === 3 && (
          <StepParticipantList
            activeStudents={roster}
            removedStudents={removedStudents}
            loading={previewLoading}
            hasAudienceRule={
              form.sinif_ids.length > 0
              || form.sinif_seviyesi_ids.length > 0
              || form.deneme_paketi_ids.length > 0
            }
            onRemoveIds={handleRemoveIds}
            onRestoreIds={handleRestoreIds}
            onAddManual={handleAddManual}
            onGoAudience={() => setStep(2)}
          />
        )}

        {step === 4 && (
          <StepRoomsPanel
            rooms={rooms}
            roomKeys={roomKeys}
            salonlar={salonlar}
            sessions={sessions}
            roster={roster}
            onRoomsChange={setRooms}
            onAddRoom={handleAddRoom}
            onRemoveRoom={handleRemoveRoom}
            onToggleCatalogSalon={toggleCatalogSalon}
            onSalonlarChange={setSalonlar}
            onError={setError}
          />
        )}

        {step === 5 && (
          <StepSeatingPanel
            plannedRooms={seatingPlan.rooms}
            unplaced={seatingPlan.unplaced}
            sessions={sessions}
            totalRequired={roster.length}
            onGlobalShuffle={handleGlobalShuffle}
            onRoomShuffle={handleRoomShuffle}
            onRoomModeChange={handleRoomModeChange}
            onSwapStudents={handleSwapStudents}
            onMoveToEmptySeat={handleMoveToEmptySeat}
            onGoRooms={() => setStep(4)}
          />
        )}

        {step === 6 && (
          <StepSummaryPanel
            form={form}
            sessions={sessions}
            sectionCountLabel={sectionCountLabel}
            kurumDefaultYear={kurumDefaultYear}
            sinifSeviyeleri={sinifSeviyeleri}
            siniflar={siniflar}
            denemePaketleri={denemePaketleri}
            roster={roster}
            removedCount={removedStudents.length}
            manualCount={roster.filter(st => st.source === 'manual').length}
            rooms={rooms}
            unplacedCount={seatingPlan.unplaced.length}
            capError={capError}
            duplicateName={duplicateName}
            onJumpStep={target => {
              setMaxVisitedStep(m => Math.max(m, target));
              setStep(target);
            }}
          />
        )}

        {step > 1 && (
          <div className={y.nav}>
            <button type="button" className={y.ghost} onClick={() => setStep(n => n - 1)}>
              Geri
            </button>
            {step < 6 ? (
              <button key="wizard-next" type="button" className={y.primary} onClick={goNext}>
                İleri
              </button>
            ) : (
              <button key="wizard-submit" type="submit" disabled={submitting || !!capError} className={y.primary}>
                {submitting && <Loader2 size={15} className="animate-spin" />}
                {submitting ? 'Oluşturuluyor…' : 'Sınavı oluştur'}
              </button>
            )}
          </div>
        )}
      </form>
      <UnsavedChangesModal
        open={leaveModalOpen}
        title="Kaydedilmemiş Değişiklikler"
        message="Kaydedilmemiş değişiklikler silinecek. Sınav listesine dönmek istiyor musunuz?"
        confirmLabel="Kaydetmeden Ayrıl"
        cancelLabel="Burada Kal"
        onCancel={() => setLeaveModalOpen(false)}
        onConfirm={() => {
          setLeaveModalOpen(false);
          router.push(href());
        }}
      />
    </div>
  );
}
