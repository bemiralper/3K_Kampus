'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Checkbox,
  Empty,
  Input,
  Modal,
  Radio,
  Space,
  Tooltip,
} from 'antd';
import {
  ArrowLeftOutlined,
  ArrowRightOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  MinusOutlined,
  PlusOutlined,
  SearchOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  copyClassLessonPlans,
  createClassLessonPlan,
  deleteClassLessonPlan,
  emitClassLessonPlanChanged,
  fetchClassLessonPlanDersOptions,
  seedClassLessonPlansFromAlan,
  updateClassLessonPlan,
  type ClassLessonPlan,
  type ClassLessonPlanClassroom,
  type ClassLessonPlanDersOption,
  type TeacherListItem,
  type WorkCalendar,
} from '@/lib/academic-api';
import { trIncludes } from '@/lib/text-format';
import { useProgramToast } from './ProgramToast';
import TeacherOffHoursDrawer from './TeacherOffHoursDrawer';
import {
  resolvePlanLessonDisplay,
  stripTrailingLessonNumber,
  useHideLessonNumbers,
} from './lessonDisplay';
import {
  AuraCoursePicker,
  AuraTeacherPicker,
  getInitialsTr,
  type AuraCourseOption,
  type AuraTeacherOption,
} from './AuraPicker';

const QUICK_HOURS = [2, 3, 4, 5];

function teacherWarningLabel(uyari: ClassLessonPlan['ogretmen_uyari']): string | null {
  if (uyari === 'PASIF_FESHEDILDI') return 'Pasif · Feshedildi';
  if (uyari === 'FESHEDILDI') return 'Feshedildi';
  if (uyari === 'PASIF') return 'Pasif';
  return null;
}

function contractNoteLabel(status?: string | null): string | null {
  if (!status || status === 'AKTIF' || status === 'FESHEDILDI') return null;
  if (status === 'TASLAK') return 'Taslak sözl.';
  if (status === 'PASIF') return 'Pasif sözl.';
  if (status === 'SURESI_DOLMU') return 'Süresi doldu';
  return 'Sözleşmesiz';
}

function normTr(value: string | null | undefined): string {
  return (value || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/[^a-zçğıöşü0-9]+/g, ' ')
    .trim();
}

function isBranchMatch(lessonName: string, teacherBrans: string): boolean {
  const l = normTr(lessonName);
  const b = normTr(teacherBrans);
  if (!l || !b) return false;
  if (l.includes(b) || b.includes(l)) return true;
  const lTokens = l.split(' ').filter((t) => t.length >= 3);
  const bTokens = b.split(' ').filter((t) => t.length >= 3);
  return lTokens.some((lt) => bTokens.some((bt) => lt.startsWith(bt) || bt.startsWith(lt)));
}

type Props = {
  termId: number | null;
  termLocked: boolean;
  classrooms: ClassLessonPlanClassroom[];
  calendars: WorkCalendar[];
  allPlans: ClassLessonPlan[];
  teachers: TeacherListItem[];
  activeCalendar: WorkCalendar | null;
  selectedClassroomId: number | null;
  canWrite: boolean;
  onSelectClassroom: (id: number) => void;
  onRefreshPlans: () => Promise<void>;
  onPrev: () => void;
  onNext: () => void;
};

type TeacherLoadRow = {
  teacher: TeacherListItem;
  totalHours: number;
  classCount: number;
  plans: ClassLessonPlan[];
};

export default function StepSinifOgretmen({
  termId,
  termLocked,
  classrooms,
  calendars,
  allPlans,
  teachers,
  activeCalendar,
  selectedClassroomId,
  canWrite,
  onSelectClassroom,
  onRefreshPlans,
  onPrev,
  onNext,
}: Props) {
  const { modal } = App.useApp();
  const toast = useProgramToast();
  const editable = canWrite && !termLocked;
  const [hideLessonNumbers, setHideLessonNumbers] = useHideLessonNumbers();

  const [viewMode, setViewMode] = useState<'classes' | 'teachers'>('classes');
  const [classSearch, setClassSearch] = useState('');
  const [classFilter, setClassFilter] = useState<'all' | 'missing'>('all');

  const [dersOptions, setDersOptions] = useState<ClassLessonPlanDersOption[]>([]);
  const [newDersId, setNewDersId] = useState<number | null>(null);
  const [newHours, setNewHours] = useState<number>(4);
  const [newTeacherId, setNewTeacherId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [patchingId, setPatchingId] = useState<number | null>(null);

  // Öğretmen yükü görünümü
  const [teacherSearch, setTeacherSearch] = useState('');
  const [showZeroTeachers, setShowZeroTeachers] = useState(false);
  const [expandedTeacherId, setExpandedTeacherId] = useState<number | null>(null);

  // Kopyalama modalı
  const [copyOpen, setCopyOpen] = useState(false);
  const [copySearch, setCopySearch] = useState('');
  const [copyTargets, setCopyTargets] = useState<number[]>([]);
  const [copyTeachers, setCopyTeachers] = useState(true);
  const [copyMode, setCopyMode] = useState<'skip_existing' | 'overwrite_hours'>('skip_existing');
  const [copying, setCopying] = useState(false);

  // Escape ile her durumda kapat + açılışta arama alanına odaklan (PLN-B14)
  useEffect(() => {
    if (!copyOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !copying) {
        e.preventDefault();
        setCopyOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [copyOpen, copying]);

  // Öğretmen kapalı saatler çekmecesi
  const [offHoursState, setOffHoursState] = useState<{
    id: number;
    name: string;
    calendar: WorkCalendar | null;
  } | null>(null);

  const activeCalendarById = useMemo(() => {
    const map = new Map<number, WorkCalendar>();
    for (const cal of calendars) {
      if (cal.is_active) map.set(cal.id, cal);
    }
    return map;
  }, [calendars]);

  const calendarForClass = useCallback(
    (c: ClassLessonPlanClassroom | null | undefined): WorkCalendar | null => {
      if (!c) return null;
      const hitId = (c.weekly_cycle_ids || []).find((cid) => activeCalendarById.has(cid));
      return hitId != null ? activeCalendarById.get(hitId)! : null;
    },
    [activeCalendarById],
  );

  const plansByClass = useMemo(() => {
    const map = new Map<number, ClassLessonPlan[]>();
    allPlans.forEach((p) => {
      const list = map.get(p.sinif) || [];
      list.push(p);
      map.set(p.sinif, list);
    });
    return map;
  }, [allPlans]);

  const hoursByTeacher = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of allPlans) {
      if (p.ogretmen) map.set(p.ogretmen, (map.get(p.ogretmen) || 0) + (p.weekly_hours || 0));
    }
    return map;
  }, [allPlans]);

  const selectedClassroom = useMemo(
    () => classrooms.find((c) => c.id === selectedClassroomId) || null,
    [classrooms, selectedClassroomId],
  );

  const selectedClassCalendar = useMemo(
    () => calendarForClass(selectedClassroom),
    [calendarForClass, selectedClassroom],
  );

  const selectedPlans = useMemo(() => {
    if (!selectedClassroomId) return [];
    return [...(plansByClass.get(selectedClassroomId) || [])].sort((a, b) =>
      (a.ders_gorunen_ad || a.ders_ad).localeCompare(b.ders_gorunen_ad || b.ders_ad, 'tr'),
    );
  }, [plansByClass, selectedClassroomId]);

  const usedDersIds = useMemo(() => new Set(selectedPlans.map((p) => p.ders)), [selectedPlans]);

  const missingClassCount = useMemo(() => {
    return classrooms.filter((c) => {
      const list = plansByClass.get(c.id) || [];
      if (list.length === 0) return true;
      if (list.some((p) => !p.ogretmen || Boolean(p.ogretmen_uyari))) return true;
      const cap = calendarForClass(c)?.total_lesson_count || 0;
      const hrs = list.reduce((s, p) => s + (p.weekly_hours || 0), 0);
      return cap > 0 && hrs !== cap;
    }).length;
  }, [classrooms, plansByClass, calendarForClass]);

  const groupedClassrooms = useMemo(() => {
    const q = classSearch.trim();
    const list = [...classrooms]
      .sort((a, b) => a.ad.localeCompare(b.ad, 'tr'))
      .filter((c) => {
        if (q && !trIncludes([c.ad, c.sinif_seviyesi_ad, c.alan_ad, c.oda_ad].filter(Boolean).join(' '), q)) {
          return false;
        }
        if (classFilter === 'missing') {
          const plans = plansByClass.get(c.id) || [];
          const cap = calendarForClass(c)?.total_lesson_count || 0;
          const hrs = plans.reduce((s, p) => s + (p.weekly_hours || 0), 0);
          return plans.length === 0 || plans.some((p) => !p.ogretmen || Boolean(p.ogretmen_uyari)) || (cap > 0 && hrs !== cap);
        }
        return true;
      });

    const groups = new Map<string, { key: string; label: string; cap: number; items: ClassLessonPlanClassroom[] }>();
    for (const c of list) {
      const cal = calendarForClass(c);
      const key = cal ? `cal-${cal.id}` : 'unassigned';
      const label = cal ? cal.name : 'Programı Olmayanlar';
      const cap = cal?.total_lesson_count || 0;
      const prev = groups.get(key);
      if (prev) prev.items.push(c);
      else groups.set(key, { key, label, cap, items: [c] });
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.key === 'unassigned') return 1;
      if (b.key === 'unassigned') return -1;
      return a.label.localeCompare(b.label, 'tr');
    });
  }, [classrooms, classSearch, classFilter, plansByClass, calendarForClass]);

  const sameProgramSiblings = useMemo(() => {
    if (!selectedClassroom || !selectedClassCalendar) return [];
    return classrooms
      .filter(
        (c) =>
          c.id !== selectedClassroom.id &&
          calendarForClass(c)?.id === selectedClassCalendar.id,
      )
      .sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
  }, [classrooms, selectedClassroom, selectedClassCalendar, calendarForClass]);

  const loadDersOptions = useCallback(async (sinifId: number) => {
    try {
      const opts = await fetchClassLessonPlanDersOptions(sinifId);
      setDersOptions(opts);
    } catch {
      setDersOptions([]);
    }
  }, []);

  useEffect(() => {
    if (!selectedClassroomId) {
      setDersOptions([]);
      return;
    }
    setNewDersId(null);
    setNewTeacherId(null);
    void loadDersOptions(selectedClassroomId);
  }, [selectedClassroomId, loadDersOptions]);

  const totalHours = useMemo(
    () => selectedPlans.reduce((sum, p) => sum + (p.weekly_hours || 0), 0),
    [selectedPlans],
  );
  const missingTeachers = useMemo(
    () => selectedPlans.filter((p) => !p.ogretmen).length,
    [selectedPlans],
  );
  const warnedTeachers = useMemo(
    () => selectedPlans.filter((p) => Boolean(p.ogretmen_uyari)).length,
    [selectedPlans],
  );
  const calendarCapacity = selectedClassCalendar?.total_lesson_count || 0;
  const capacityPct = calendarCapacity > 0 ? Math.min(100, Math.round((totalHours / calendarCapacity) * 100)) : 0;
  const isOver = calendarCapacity > 0 && totalHours > calendarCapacity;
  const isExact = calendarCapacity > 0 && totalHours === calendarCapacity;

  const sortedTeachers = useMemo(
    () =>
      [...teachers]
        .filter((t) => t.aktif_mi && !t.feshedildi)
        .sort((a, b) => a.tam_ad.localeCompare(b.tam_ad, 'tr')),
    [teachers],
  );

  const buildTeacherOptions = useCallback(
    (lessonName: string | null | undefined): AuraTeacherOption[] =>
      sortedTeachers.map((t) => ({
        id: t.id,
        name: t.tam_ad,
        branch: t.brans || '',
        load: hoursByTeacher.get(t.id) || 0,
        matched: Boolean(lessonName && isBranchMatch(lessonName, t.brans)),
        contractNote: contractNoteLabel(t.sozlesme_durumu),
      })),
    [sortedTeachers, hoursByTeacher],
  );

  const selectedNewLessonName = useMemo(
    () => dersOptions.find((d) => d.id === newDersId)?.ad || null,
    [dersOptions, newDersId],
  );

  const newTeacherOptions = useMemo(
    () => buildTeacherOptions(selectedNewLessonName),
    [buildTeacherOptions, selectedNewLessonName],
  );

  const availableDersOptions = useMemo<AuraCourseOption[]>(
    () =>
      dersOptions
        .filter((d) => !usedDersIds.has(d.id))
        .map((d) => ({
          id: d.id,
          name: d.ad,
          code: d.kod || '',
        })),
    [dersOptions, usedDersIds],
  );

  const copyCandidates = useMemo(() => {
    const q = copySearch.trim();
    return classrooms
      .filter((c) => c.id !== selectedClassroomId)
      .sort((a, b) => a.ad.localeCompare(b.ad, 'tr'))
      .filter((c) => {
        if (!q) return true;
        const calName = calendarForClass(c)?.name || '';
        return trIncludes(`${c.ad} ${calName}`, q);
      });
  }, [classrooms, selectedClassroomId, copySearch, calendarForClass]);

  const teacherLoadRows = useMemo<TeacherLoadRow[]>(() => {
    const plansByT = new Map<number, ClassLessonPlan[]>();
    for (const p of allPlans) {
      if (!p.ogretmen) continue;
      const list = plansByT.get(p.ogretmen) || [];
      list.push(p);
      plansByT.set(p.ogretmen, list);
    }
    const q = teacherSearch.trim();
    return teachers
      .map((t) => {
        const plans = [...(plansByT.get(t.id) || [])].sort(
          (a, b) =>
            (a.sinif_ad || '').localeCompare(b.sinif_ad || '', 'tr') ||
            (a.ders_gorunen_ad || a.ders_ad).localeCompare(b.ders_gorunen_ad || b.ders_ad, 'tr'),
        );
        const total = plans.reduce((s, p) => s + (p.weekly_hours || 0), 0);
        const classSet = new Set(plans.map((p) => p.sinif));
        return { teacher: t, totalHours: total, classCount: classSet.size, plans };
      })
      .filter((row) => {
        if (!showZeroTeachers && row.totalHours === 0) return false;
        if (!q) return true;
        return trIncludes([row.teacher.tam_ad, row.teacher.brans].filter(Boolean).join(' '), q);
      })
      .sort((a, b) => b.totalHours - a.totalHours || a.teacher.tam_ad.localeCompare(b.teacher.tam_ad, 'tr'));
  }, [teachers, allPlans, teacherSearch, showZeroTeachers]);

  const maxTeacherLoad = useMemo(
    () => Math.max(1, ...teacherLoadRows.map((r) => r.totalHours)),
    [teacherLoadRows],
  );

  const handleQuickAdd = async () => {
    if (!termId || !selectedClassroomId || !newDersId) {
      toast.show('warning', 'Ders seçilmedi', 'Eklemek için önce bir ders seçin.');
      return;
    }
    setAdding(true);
    try {
      await createClassLessonPlan({
        term: termId,
        sinif: selectedClassroomId,
        ders: newDersId,
        ogretmen: newTeacherId ?? null,
        weekly_hours: Math.max(1, Math.min(40, newHours || 1)),
      });
      setNewDersId(null);
      setNewTeacherId(null);
      emitClassLessonPlanChanged({ classroomId: selectedClassroomId, termId });
      await onRefreshPlans();
      toast.show('success', 'Ders eklendi', `${selectedClassroom?.ad || 'Sınıf'} · ${newHours} saat/hafta`);
    } catch (e) {
      toast.show('error', 'Ders eklenemedi', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    } finally {
      setAdding(false);
    }
  };

  const handlePatch = async (
    plan: ClassLessonPlan,
    patch: { ogretmen?: number | null; weekly_hours?: number; gorunen_ad?: string },
  ) => {
    setPatchingId(plan.id);
    try {
      await updateClassLessonPlan(plan.id, patch);
      emitClassLessonPlanChanged({ planId: plan.id, classroomId: plan.sinif, termId });
      await onRefreshPlans();
    } catch (e) {
      toast.show('error', 'Güncellenemedi', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    } finally {
      setPatchingId((prev) => (prev === plan.id ? null : prev));
    }
  };

  const handleDelete = (plan: ClassLessonPlan) => {
    modal.confirm({
      rootClassName: 'pk-portal',
      title: 'Ders plandan kaldırılsın mı?',
      content: `${selectedClassroom?.ad || 'Sınıf'} · ${plan.ders_gorunen_ad || plan.ders_ad}`,
      okText: 'Kaldır',
      okButtonProps: { danger: true },
      cancelText: 'Vazgeç',
      onOk: async () => {
        try {
          await deleteClassLessonPlan(plan.id);
          emitClassLessonPlanChanged({ planId: plan.id, classroomId: plan.sinif, termId });
          await onRefreshPlans();
          toast.show('info', 'Ders kaldırıldı', plan.ders_gorunen_ad || plan.ders_ad);
        } catch (e) {
          toast.show('error', 'Kaldırılamadı', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
        }
      },
    });
  };

  const handleSeedFromAlan = async () => {
    if (!termId || !selectedClassroomId) return;
    setSeeding(true);
    try {
      const res = await seedClassLessonPlansFromAlan({
        classroom_id: selectedClassroomId,
        term_id: termId,
        default_weekly_hours: 2,
      });
      if (res.created_count > 0) {
        toast.show('success', 'Alan dersleri getirildi', `${res.alan_ad || 'Alan'} · ${res.created_count} yeni ders eklendi.`);
      } else {
        toast.show('info', 'Yeni ders yok', 'Bu alanın tüm dersleri zaten ekli.');
      }
      emitClassLessonPlanChanged({ classroomId: selectedClassroomId, termId });
      await onRefreshPlans();
    } catch (e) {
      toast.show('error', 'Alandan getirilemedi', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    } finally {
      setSeeding(false);
    }
  };

  const handleCopy = async () => {
    if (!termId || !selectedClassroomId || copyTargets.length === 0) {
      toast.show('warning', 'Hedef sınıf seçilmedi', 'Kopyalamak için en az bir sınıf işaretleyin.');
      return;
    }
    setCopying(true);
    try {
      const res = await copyClassLessonPlans({
        source_classroom_id: selectedClassroomId,
        term_id: termId,
        target_classroom_ids: copyTargets,
        copy_teachers: copyTeachers,
        mode: copyMode,
      });
      toast.show(
        'success',
        'Plan kopyalandı',
        `${res.created_count} yeni · ${res.updated_count} güncel · ${res.skipped_count} atlandı`,
      );
      setCopyOpen(false);
      setCopyTargets([]);
      emitClassLessonPlanChanged({ termId });
      await onRefreshPlans();
    } catch (e) {
      toast.show('error', 'Kopyalama başarısız', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    } finally {
      setCopying(false);
    }
  };

  const openOffHoursForTeacher = (id: number, name: string, preferredCalendar: WorkCalendar | null) => {
    setOffHoursState({ id, name, calendar: preferredCalendar ?? activeCalendar });
  };

  return (
    <>
      {termLocked && (
        <Alert
          type="warning"
          showIcon
          message="Seçili dönem kilitli — ders ve öğretmen planlarında değişiklik yapılamaz."
        />
      )}

      {/* Görünüm Anahtarı: Sınıflar | Öğretmen Yükü */}
      <div className="pk-s2-mode-bar">
        <div className="pk-pill-tabs" role="tablist" aria-label="Düzenleme görünümü">
          <button
            type="button"
            role="tab"
            className={viewMode === 'classes' ? 'is-on' : ''}
            aria-selected={viewMode === 'classes'}
            onClick={() => setViewMode('classes')}
          >
            Sınıflar <span className="pk-seg-count">{classrooms.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            className={viewMode === 'teachers' ? 'is-on' : ''}
            aria-selected={viewMode === 'teachers'}
            onClick={() => setViewMode('teachers')}
          >
            Öğretmen Yükü <span className="pk-seg-count">{teachers.length}</span>
          </button>
        </div>

        <span className="pk-s2-mode-hint">
          {viewMode === 'classes'
            ? 'Her sınıfın kapasitesi kendi bağlı olduğu saat programından hesaplanır.'
            : 'Toplam haftalık yükü görün, bir satıra tıklayarak sınıf dağılımını inceleyin.'}
        </span>
      </div>

      {viewMode === 'teachers' ? (
        <section className="pk-aura-panel" aria-label="Öğretmen Haftalık Ders Yükü">
          <div className="pk-panel-toolbar">
            <div className="pk-panel-heading">
              <h2 className="pk-section-title">Öğretmen Haftalık Yükü</h2>
              <p className="pk-section-sub">
                En yüksek yükten aşağı sıralanır; bir satıra tıklayınca sınıf kırılımı açılır.
              </p>
            </div>
            <div className="pk-panel-actions">
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined style={{ color: 'var(--pk-muted)' }} />}
                placeholder="Öğretmen veya branş ara…"
                value={teacherSearch}
                onChange={(e) => setTeacherSearch(e.target.value)}
                style={{ width: 220, maxWidth: '100%' }}
              />
              <Checkbox
                checked={showZeroTeachers}
                onChange={(e) => setShowZeroTeachers(e.target.checked)}
              >
                Boştakileri göster
              </Checkbox>
            </div>
          </div>

          {teacherLoadRows.length === 0 ? (
            <div className="pk-sheet--empty">
              <Empty description="Eşleşen öğretmen kaydı bulunamadı." />
            </div>
          ) : (
            <div className="pk-sheet" role="list">
              <div className="pk-s2-t-head" aria-hidden>
                <span>Öğretmen</span>
                <span>Dağılım</span>
                <span style={{ textAlign: 'right' }}>Sınıf</span>
                <span style={{ textAlign: 'right' }}>Haftalık Yük</span>
                <span style={{ textAlign: 'right' }}>İşlem</span>
              </div>
              {teacherLoadRows.map((row) => {
                const expanded = expandedTeacherId === row.teacher.id;
                const pct = Math.round((row.totalHours / maxTeacherLoad) * 100);
                const firstPlanClass = row.plans[0]
                  ? classrooms.find((c) => c.id === row.plans[0].sinif)
                  : null;
                const calForOff = calendarForClass(firstPlanClass) ?? activeCalendar;
                return (
                  <div key={row.teacher.id} className="pk-s2-t-group" role="listitem">
                    <div
                      className={`pk-s2-t-row${expanded ? ' is-open' : ''}`}
                      onClick={() => setExpandedTeacherId(expanded ? null : row.teacher.id)}
                    >
                      <div className="pk-s2-t-id">
                        <span className="pk-s2-t-avatar" aria-hidden>
                          {getInitialsTr(row.teacher.tam_ad)}
                        </span>
                        <div className="pk-row-meta">
                          <span className="pk-row-name">{row.teacher.tam_ad}</span>
                          <span className="pk-picker-sub-row">
                            <span className="pk-row-sub">{row.teacher.brans || 'Branş belirtilmemiş'}</span>
                            {contractNoteLabel(row.teacher.sozlesme_durumu) && (
                              <span className="pk-picker-note-pill">
                                {contractNoteLabel(row.teacher.sozlesme_durumu)}
                              </span>
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="pk-s2-t-bar-wrap" aria-hidden>
                        <div className="pk-s2-t-bar">
                          <span
                            className={row.totalHours >= 30 ? 'is-high' : ''}
                            style={{ width: `${row.totalHours > 0 ? Math.max(8, pct) : 0}%` }}
                          />
                        </div>
                      </div>

                      <span className="pk-s2-t-num">{row.classCount} sınıf</span>
                      <strong className="pk-s2-t-load">{row.totalHours} saat</strong>

                      <div className="pk-row-actions" onClick={(e) => e.stopPropagation()}>
                        <Tooltip title="Kapalı saatleri düzenle">
                          <button
                            type="button"
                            className="pk-s2-icon-btn"
                            aria-label={`${row.teacher.tam_ad} kapalı saatler`}
                            disabled={!calForOff}
                            onClick={() => openOffHoursForTeacher(row.teacher.id, row.teacher.tam_ad, calForOff)}
                          >
                            <ClockCircleOutlined />
                          </button>
                        </Tooltip>
                        <button
                          type="button"
                          className="pk-s2-icon-btn"
                          aria-label={expanded ? 'Detayı gizle' : 'Detayı aç'}
                          onClick={() => setExpandedTeacherId(expanded ? null : row.teacher.id)}
                        >
                          <DownOutlined className={expanded ? 'pk-rot-180' : ''} />
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="pk-s2-t-detail">
                        {row.plans.length === 0 ? (
                          <span className="pk-row-sub">Bu öğretmene henüz ders atanmamış.</span>
                        ) : (
                          <div className="pk-s2-t-chips">
                            {row.plans.map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                className="pk-s2-t-chip"
                                title="Bu sınıfı aç"
                                onClick={() => {
                                  onSelectClassroom(p.sinif);
                                  setViewMode('classes');
                                }}
                              >
                                <strong>{p.sinif_ad}</strong>
                                <span>{p.ders_gorunen_ad || p.ders_ad}</span>
                                <em>{p.weekly_hours}s</em>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <div className="pk-s2-split">
          {/* Sol Aura Cam Sınıf Listesi (Programa göre gruplu) */}
          <aside className="pk-aura-panel pk-s2-aside" aria-label="Sınıf listesi">
            <div className="pk-s2-aside-head">
              <h3>Sınıflar</h3>
              <div className="pk-pill-tabs pk-pill-tabs--sm" role="group" aria-label="Sınıf filtresi">
                <button
                  type="button"
                  className={classFilter === 'all' ? 'is-on' : ''}
                  aria-pressed={classFilter === 'all'}
                  onClick={() => setClassFilter('all')}
                >
                  Tümü
                </button>
                <button
                  type="button"
                  className={classFilter === 'missing' ? 'is-on' : ''}
                  aria-pressed={classFilter === 'missing'}
                  onClick={() => setClassFilter('missing')}
                >
                  Eksik <span className="pk-seg-count">{missingClassCount}</span>
                </button>
              </div>
            </div>

            <div className="pk-s2-aside-body">
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined style={{ color: 'var(--pk-muted)' }} />}
                placeholder="Sınıf ara…"
                value={classSearch}
                onChange={(e) => setClassSearch(e.target.value)}
                aria-label="Sınıf ara"
              />

              <div className="pk-s2-class-list">
                {groupedClassrooms.length === 0 ? (
                  <div className="pk-s2-empty-mini">
                    {classFilter === 'missing' ? 'Eksik sınıf yok.' : 'Sınıf bulunamadı.'}
                  </div>
                ) : (
                  groupedClassrooms.map((group) => (
                    <div key={group.key} className="pk-s2-group">
                      <div className="pk-s2-group-label">
                        <span>{group.label}</span>
                        <em>{group.cap > 0 ? `${group.cap}s` : `${group.items.length}`}</em>
                      </div>
                      {group.items.map((c) => {
                        const list = plansByClass.get(c.id) || [];
                        const hrs = list.reduce((s, p) => s + (p.weekly_hours || 0), 0);
                        const noTeacher = list.filter((p) => !p.ogretmen).length;
                        const warned = list.some((p) => Boolean(p.ogretmen_uyari));
                        const cap = calendarForClass(c)?.total_lesson_count || 0;
                        const over = cap > 0 && hrs > cap;
                        const exact = cap > 0 && hrs === cap && noTeacher === 0 && !warned;
                        const active = c.id === selectedClassroomId;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            className={`pk-s2-class-item${active ? ' is-active' : ''}`}
                            onClick={() => onSelectClassroom(c.id)}
                          >
                            <span className="pk-s2-class-name">{c.ad}</span>
                            <span
                              className={`pk-s2-class-badge${
                                over || warned ? ' is-err' : noTeacher > 0 || (cap > 0 && hrs < cap) ? ' is-warn' : exact ? ' is-ok' : ''
                              }`}
                              title={warned ? 'Pasif veya sözleşmesi feshedilmiş öğretmen atanmış' : undefined}
                            >
                              {cap > 0 ? `${hrs}/${cap}` : `${hrs}s`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            </div>
          </aside>

          {/* Sağ Aura Cam Ders & Öğretmen Paneli */}
          <section className="pk-aura-panel pk-s2-main">
            {!selectedClassroom ? (
              <div className="pk-sheet--empty">
                <Empty description="Düzenlemek için soldan bir sınıf seçin." />
              </div>
            ) : (
              <>
                <div className="pk-panel-toolbar">
                  <div className="pk-panel-heading">
                    <div className="pk-s2-main-title-row">
                      <h2 className="pk-section-title">{selectedClassroom.ad}</h2>
                      <span className={`pk-bd-stat${selectedClassCalendar ? '' : ' is-warn'}`}>
                        {selectedClassCalendar ? selectedClassCalendar.name : 'Program bağlı değil'}
                      </span>
                    </div>
                    <div className="pk-s2-cap-row">
                      <div className="pk-s2-cap-bar" aria-hidden>
                        <span
                          className={isOver ? 'is-err' : isExact ? 'is-ok' : ''}
                          style={{ width: `${capacityPct}%` }}
                        />
                      </div>
                      <span className={`pk-s2-cap-text${isOver ? ' is-err' : isExact ? ' is-ok' : ''}`}>
                        {calendarCapacity > 0
                          ? isOver
                            ? `${totalHours} / ${calendarCapacity} saat (+${totalHours - calendarCapacity} fazla)`
                            : isExact
                              ? `${totalHours} / ${calendarCapacity} saat · tam`
                              : `${totalHours} / ${calendarCapacity} saat (${calendarCapacity - totalHours} boş)`
                          : `${totalHours} saat planlandı`}
                      </span>
                      {missingTeachers > 0 && (
                        <span className="pk-s2-cap-warn">· {missingTeachers} öğretmensiz</span>
                      )}
                      {warnedTeachers > 0 && (
                        <span className="pk-s2-cap-err">· {warnedTeachers} pasif/feshedilmiş öğretmen</span>
                      )}
                    </div>
                  </div>

                  <div className="pk-panel-actions">
                    <button
                      type="button"
                      className={`pk-toggle-chip${hideLessonNumbers ? ' is-on' : ''}`}
                      aria-pressed={hideLessonNumbers}
                      title="Biyoloji-1 / Biyoloji-2 gibi derslerde sondaki 1/2 sayılarını gizle"
                      onClick={() => setHideLessonNumbers(!hideLessonNumbers)}
                    >
                      <span>1/2 gizle</span>
                    </button>
                    <button
                      type="button"
                      className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-ghost"
                      disabled={!editable || !selectedClassroom.alan_id || seeding}
                      onClick={() => void handleSeedFromAlan()}
                    >
                      <ThunderboltOutlined />
                      <span>{seeding ? 'Getiriliyor…' : 'Alandan Getir'}</span>
                    </button>
                    <button
                      type="button"
                      className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-ghost"
                      disabled={!editable || selectedPlans.length === 0}
                      onClick={() => {
                        setCopySearch('');
                        setCopyTargets([]);
                        setCopyOpen(true);
                      }}
                    >
                      <CopyOutlined />
                      <span>Kopyala</span>
                    </button>
                  </div>
                </div>

                {/* Akıllı Hızlı Ekleme Çubuğu */}
                <div className="pk-s2-quick">
                  <div className="pk-field pk-s2-q-ders">
                    <label>Yeni Ders</label>
                    <AuraCoursePicker
                      value={newDersId}
                      options={availableDersOptions}
                      placeholder={availableDersOptions.length ? 'Ders seçin' : 'Tüm dersler eklendi'}
                      disabled={!editable || availableDersOptions.length === 0}
                      ariaLabel="Eklenecek yeni dersi seç"
                      onChange={setNewDersId}
                    />
                  </div>

                  <div className="pk-field pk-s2-q-teacher">
                    <label>Öğretmen (opsiyonel)</label>
                    <AuraTeacherPicker
                      variant="field"
                      value={newTeacherId}
                      options={newTeacherOptions}
                      placeholder="Branş eşleşenler üstte…"
                      disabled={!editable}
                      ariaLabel="Yeni ders için öğretmen seç"
                      onChange={setNewTeacherId}
                    />
                  </div>

                  <div className="pk-field pk-s2-q-hours">
                    <label>Haftalık Saat</label>
                    <div className="pk-s2-hours-combo">
                      <div className="pk-s2-stepper">
                        <button
                          type="button"
                          aria-label="Saati azalt"
                          disabled={!editable || newHours <= 1}
                          onClick={() => setNewHours((h) => Math.max(1, h - 1))}
                        >
                          <MinusOutlined />
                        </button>
                        <span>{newHours}</span>
                        <button
                          type="button"
                          aria-label="Saati artır"
                          disabled={!editable || newHours >= 40}
                          onClick={() => setNewHours((h) => Math.min(40, h + 1))}
                        >
                          <PlusOutlined />
                        </button>
                      </div>
                      <div className="pk-s2-q-chips" role="group" aria-label="Hızlı saat seçimi">
                        {QUICK_HOURS.map((h) => (
                          <button
                            key={h}
                            type="button"
                            className={newHours === h ? 'is-on' : ''}
                            disabled={!editable}
                            aria-pressed={newHours === h}
                            onClick={() => setNewHours(h)}
                          >
                            {h}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="pk-aura-btn pk-aura-btn-primary pk-s2-q-submit"
                    disabled={!editable || !newDersId || adding}
                    onClick={() => void handleQuickAdd()}
                  >
                    <PlusOutlined />
                    <span>{adding ? 'Ekleniyor…' : 'Ekle'}</span>
                  </button>
                </div>

                {/* Modern Aura Ders Satırları */}
                {selectedPlans.length === 0 ? (
                  <div className="pk-sheet--empty">
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="Bu sınıfta henüz ders yok. Yukarıdan ekleyin veya Alandan Getir'e tıklayın."
                    />
                  </div>
                ) : (
                  <div className="pk-sheet" role="list" aria-label={`${selectedClassroom.ad} dersleri`}>
                    <div className="pk-s2-l-head" aria-hidden>
                      <span>Ders</span>
                      <span>Saat</span>
                      <span>Öğretmen</span>
                      <span style={{ textAlign: 'right' }}>İşlem</span>
                    </div>
                    {selectedPlans.map((plan) => {
                      const busy = patchingId === plan.id;
                      const teacherOpts = buildTeacherOptions(plan.ders_ad);
                      const lessonInfo = resolvePlanLessonDisplay(plan, hideLessonNumbers);
                      const stripped = stripTrailingLessonNumber(plan.ders_ad);
                      const hasCustomDisplay = Boolean(plan.gorunen_ad?.trim());
                      return (
                        <div key={plan.id} className="pk-s2-l-row" role="listitem">
                          <div
                            className="pk-row-meta"
                            title={lessonInfo.originalLabel ? `Asıl ders: ${lessonInfo.originalLabel}` : undefined}
                          >
                            <div className="pk-row-name-line">
                              <span className="pk-row-name">{lessonInfo.label}</span>
                              {editable && (stripped.suffix || hasCustomDisplay) && (
                                <Tooltip
                                  title={
                                    hasCustomDisplay
                                      ? `Asıl adı göster (${plan.ders_ad})`
                                      : `"${stripped.suffix}" ekini gizle (→ ${stripped.base})`
                                  }
                                >
                                  <button
                                    type="button"
                                    className={`pk-lesson-num-btn${hasCustomDisplay ? ' is-on' : ''}`}
                                    disabled={busy}
                                    aria-label={
                                      hasCustomDisplay
                                        ? `${plan.ders_ad} asıl adını göster`
                                        : `${plan.ders_ad} numarasını gizle`
                                    }
                                    onClick={() =>
                                      void handlePatch(plan, {
                                        gorunen_ad: hasCustomDisplay ? '' : stripped.base,
                                      })
                                    }
                                  >
                                    {hasCustomDisplay ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                                  </button>
                                </Tooltip>
                              )}
                            </div>
                            {lessonInfo.originalLabel && (
                              <span className="pk-lesson-orig">{lessonInfo.originalLabel}</span>
                            )}
                          </div>

                          <div className="pk-s2-stepper">
                            <button
                              type="button"
                              aria-label={`${plan.ders_gorunen_ad || plan.ders_ad} saati azalt`}
                              disabled={!editable || busy || plan.weekly_hours <= 1}
                              onClick={() => void handlePatch(plan, { weekly_hours: plan.weekly_hours - 1 })}
                            >
                              <MinusOutlined />
                            </button>
                            <span>{plan.weekly_hours}</span>
                            <button
                              type="button"
                              aria-label={`${plan.ders_gorunen_ad || plan.ders_ad} saati artır`}
                              disabled={!editable || busy || plan.weekly_hours >= 40}
                              onClick={() => void handlePatch(plan, { weekly_hours: plan.weekly_hours + 1 })}
                            >
                              <PlusOutlined />
                            </button>
                          </div>

                          <div className="pk-s2-l-teacher">
                            <AuraTeacherPicker
                              variant="row"
                              value={plan.ogretmen ?? null}
                              fallbackName={plan.ogretmen_ad}
                              warningLabel={teacherWarningLabel(plan.ogretmen_uyari)}
                              options={teacherOpts}
                              placeholder="Öğretmen seçin"
                              disabled={!editable || busy}
                              ariaLabel={`${plan.ders_gorunen_ad || plan.ders_ad} öğretmeni`}
                              onChange={(val) => void handlePatch(plan, { ogretmen: val })}
                            />
                          </div>

                          <div className="pk-row-actions">
                            {plan.ogretmen && (
                              <Tooltip
                                title={
                                  selectedClassCalendar
                                    ? `${selectedClassCalendar.name} için kapalı saatler`
                                    : 'Kapalı saatleri düzenle'
                                }
                              >
                                <button
                                  type="button"
                                  className="pk-s2-icon-btn"
                                  aria-label={`${plan.ogretmen_ad || 'Öğretmen'} kapalı saatler`}
                                  disabled={!selectedClassCalendar && !activeCalendar}
                                  onClick={() =>
                                    openOffHoursForTeacher(
                                      plan.ogretmen!,
                                      plan.ogretmen_ad || `Öğretmen #${plan.ogretmen}`,
                                      selectedClassCalendar,
                                    )
                                  }
                                >
                                  <ClockCircleOutlined />
                                </button>
                              </Tooltip>
                            )}
                            <Tooltip title="Dersi kaldır">
                              <button
                                type="button"
                                className="pk-s2-icon-btn is-danger"
                                aria-label={`${plan.ders_gorunen_ad || plan.ders_ad} kaldır`}
                                disabled={!editable || busy}
                                onClick={() => handleDelete(plan)}
                              >
                                <DeleteOutlined />
                              </button>
                            </Tooltip>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      <div className="pk-step-footer">
        <button type="button" className="pk-aura-btn pk-aura-btn-ghost" onClick={onPrev}>
          <ArrowLeftOutlined />
          <span>Saat Programları</span>
        </button>
        <button type="button" className="pk-aura-btn pk-aura-btn-primary" onClick={onNext}>
          <span>Program &amp; Yayınla</span>
          <ArrowRightOutlined />
        </button>
      </div>

      <Modal
        rootClassName="pk-portal"
        title={`Planı Kopyala — ${selectedClassroom?.ad || ''}`}
        open={copyOpen}
        keyboard
        onCancel={() => !copying && setCopyOpen(false)}
        onOk={() => void handleCopy()}
        okText="Kopyala"
        cancelText="Vazgeç"
        confirmLoading={copying}
        destroyOnHidden
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {sameProgramSiblings.length > 0 && (
            <div className="pk-s2-copy-shortcuts">
              <button
                type="button"
                className="pk-autofill-chip is-on"
                onClick={() => setCopyTargets(sameProgramSiblings.map((c) => c.id))}
              >
                Aynı programdaki sınıflar ({sameProgramSiblings.length})
              </button>
              {copyTargets.length > 0 && (
                <button
                  type="button"
                  className="pk-autofill-chip"
                  onClick={() => setCopyTargets([])}
                >
                  Temizle
                </button>
              )}
            </div>
          )}

          <div className="pk-field">
            <div className="pk-s2-copy-head">
              <label>Hedef Sınıflar</label>
              <span>{copyTargets.length} seçili</span>
            </div>
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined style={{ color: 'var(--pk-muted)' }} />}
              placeholder="Sınıf veya program ara…"
              value={copySearch}
              onChange={(e) => setCopySearch(e.target.value)}
            />
            <div className="pk-s2-copy-list" role="group" aria-label="Hedef sınıflar">
              {copyCandidates.length === 0 ? (
                <div className="pk-s2-empty-mini">Eşleşen sınıf bulunamadı.</div>
              ) : (
                copyCandidates.map((c) => {
                  const checked = copyTargets.includes(c.id);
                  const calName = calendarForClass(c)?.name;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`pk-s2-copy-item${checked ? ' is-on' : ''}`}
                      aria-pressed={checked}
                      onClick={() =>
                        setCopyTargets((prev) =>
                          prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                        )
                      }
                    >
                      <span className="pk-s2-copy-check" aria-hidden>
                        {checked && <CheckOutlined />}
                      </span>
                      <span className="pk-s2-copy-name">{c.ad}</span>
                      {calName && <span className="pk-s2-copy-cal">{calName}</span>}
                    </button>
                  );
                })
              )}
            </div>
          </div>
          <Checkbox checked={copyTeachers} onChange={(e) => setCopyTeachers(e.target.checked)}>
            Öğretmen atamalarını da kopyala
          </Checkbox>
          <div className="pk-field">
            <label>Hedef sınıfta aynı ders zaten varsa</label>
            <Radio.Group value={copyMode} onChange={(e) => setCopyMode(e.target.value)}>
              <Space direction="vertical">
                <Radio value="skip_existing">Mevcut dersi koru (atla)</Radio>
                <Radio value="overwrite_hours">Haftalık saati güncelle</Radio>
              </Space>
            </Radio.Group>
          </div>
        </div>
      </Modal>

      <TeacherOffHoursDrawer
        open={Boolean(offHoursState)}
        teacherId={offHoursState?.id ?? null}
        teacherName={offHoursState?.name ?? ''}
        calendar={offHoursState?.calendar ?? null}
        canWrite={editable}
        onClose={() => setOffHoursState(null)}
        onNotify={toast.show}
      />
      {toast.node}
    </>
  );
}
