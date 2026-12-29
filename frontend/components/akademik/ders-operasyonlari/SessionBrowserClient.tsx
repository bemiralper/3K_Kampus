'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  DatePicker,
  Drawer,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CheckOutlined,
  CloseOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
  UserSwitchOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import 'dayjs/locale/tr';
import { useKurum } from '@/lib/contexts/KurumContext';
import { searchKutuphaneStudents, type KutuphaneStudentOption } from '@/lib/kutuphane-student-search';
import {
  createLessonSession,
  fetchClassLessonPlanContext,
  fetchClassLessonPlanDersOptions,
  fetchLessonOpsMeta,
  fetchLessonSessions,
  fetchScheduleTemplate,
  fetchScheduleTemplates,
  lessonSessionAction,
  materializeLessonSessions,
  setLessonTeacherAttendance,
  type ClassLessonPlanContext,
  type ClassLessonPlanDersOption,
  type LessonOpsMeta,
  type LessonSession,
  type SessionKind,
  type TimeSlot,
} from '@/lib/academic-api';
import {
  ContextRequired,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  PageHead,
  PageShell,
  Panel,
  Segmented,
  StatCard,
  StatGrid,
  Toolbar,
  ToolbarActions,
} from '../ui';
import { IconCalendar, IconCheckCircle, IconClock, IconXCircle } from '../ui/icons';
import { useAkademikWrite } from '../AkademikAccessContext';
import './ops-common.css';

dayjs.locale('tr');

const { Text } = Typography;
const { RangePicker } = DatePicker;

const STATUS_COLOR: Record<string, string> = {
  SCHEDULED: 'blue',
  IN_PROGRESS: 'processing',
  COMPLETED: 'green',
  CANCELLED: 'default',
  POSTPONED: 'orange',
  NO_SHOW: 'red',
};

export function classroomChoices(
  classrooms: ClassLessonPlanContext['classrooms'] | undefined,
  terms: ClassLessonPlanContext['terms'] | undefined,
  termId: number | null,
) {
  const rows = (classrooms || []).filter(
    (c) => !termId || c.term_id == null || c.term_id === termId,
  );
  const nameCount = new Map<string, number>();
  rows.forEach((c) => nameCount.set(c.ad, (nameCount.get(c.ad) || 0) + 1));
  const termName = new Map((terms || []).map((t) => [t.id, t.name]));
  return rows.map((c) => {
    const suffix = (nameCount.get(c.ad) || 0) > 1
      ? (c.term_id ? termName.get(c.term_id) : '') || c.kod
      : '';
    return { value: c.id, label: suffix ? `${c.ad} · ${suffix}` : c.ad };
  });
}

type Props = {
  description: string;
  /** Sabit oturum türü — yoksa tümü */
  fixedKind?: SessionKind;
  /** Günlük görünüm (tek tarih) */
  dailyMode?: boolean;
  /** Programdan oturum üret butonu */
  showMaterialize?: boolean;
  /** Günlük modda ilk yüklemede otomatik üret */
  autoMaterialize?: boolean;
  allowCreate?: boolean;
  /** Öğretmen yoklaması odaklı ekran: varsayılan "bekleyen" filtresi + aksiyon gruplarını ayır */
  attendanceFocus?: boolean;
};

export default function SessionBrowserClient({
  description,
  fixedKind,
  dailyMode = false,
  showMaterialize = false,
  autoMaterialize = false,
  allowCreate = false,
  attendanceFocus = false,
}: Props) {
  const { modal } = App.useApp();
  const canWrite = useAkademikWrite();
  const { activeKurum, activeSube, initialized } = useKurum();
  const [context, setContext] = useState<ClassLessonPlanContext | null>(null);
  const [meta, setMeta] = useState<LessonOpsMeta | null>(null);
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [dersOptions, setDersOptions] = useState<ClassLessonPlanDersOption[]>([]);
  const [termId, setTermId] = useState<number | null>(null);
  const [classroomId, setClassroomId] = useState<number | null>(null);
  const [teacherId, setTeacherId] = useState<number | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [date, setDate] = useState<Dayjs>(() => dayjs());
  const [range, setRange] = useState<[Dayjs, Dayjs]>(() => [
    dayjs().startOf('week'),
    dayjs().endOf('week'),
  ]);
  const [sessions, setSessions] = useState<LessonSession[]>([]);
  const [makeupCandidates, setMakeupCandidates] = useState<LessonSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [booting, setBooting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [materializing, setMaterializing] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [studentOptions, setStudentOptions] = useState<KutuphaneStudentOption[]>([]);
  const [studentSearching, setStudentSearching] = useState(false);
  const [substituteFor, setSubstituteFor] = useState<LessonSession | null>(null);
  const [substituteId, setSubstituteId] = useState<number | null>(null);
  const [savingSubstitute, setSavingSubstitute] = useState(false);
  const [busySessionId, setBusySessionId] = useState<number | null>(null);
  const [form] = Form.useForm();
  const [lastMaterializedKey, setLastMaterializedKey] = useState('');
  const [attendanceQuickFilter, setAttendanceQuickFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const bootSeq = useRef(0);
  const loadSeq = useRef(0);

  const boot = useCallback(async () => {
    if (!initialized) return;
    if (!activeKurum || !activeSube) {
      setBooting(false);
      return;
    }
    const seq = ++bootSeq.current;
    setBooting(true);
    setError(null);
    try {
      const [ctx, opsMeta] = await Promise.all([
        fetchClassLessonPlanContext(),
        fetchLessonOpsMeta(),
      ]);
      if (seq !== bootSeq.current) return;
      setContext(ctx);
      setMeta(opsMeta);
      const termIds = new Set(ctx.terms.map((t) => t.id));
      setTermId((prev) => (
        prev && termIds.has(prev) ? prev : ctx.active_term_id ?? ctx.terms[0]?.id ?? null
      ));
      setClassroomId((prev) => (
        prev && ctx.classrooms.some((c) => c.id === prev) ? prev : null
      ));
      setTeacherId((prev) => (
        prev && (opsMeta.teachers || []).some((t) => t.id === prev) ? prev : null
      ));
      setDersOptions(opsMeta.dersler || []);

      const templates = await fetchScheduleTemplates();
      if (seq !== bootSeq.current) return;
      const activeTpl = templates.find((t) => t.is_active) || templates[0];
      if (activeTpl) {
        const detail = await fetchScheduleTemplate(activeTpl.id);
        if (seq !== bootSeq.current) return;
        setSlots((detail.time_slots || []).filter((s) => s.slot_type === 'LESSON' && s.is_active));
      }
    } catch (e) {
      if (seq !== bootSeq.current) return;
      setError(e instanceof Error ? e.message : 'Bağlam yüklenemedi');
    } finally {
      if (seq === bootSeq.current) setBooting(false);
    }
  }, [activeKurum, activeSube, initialized]);

  const subeId = activeSube?.id ?? null;
  const seenSube = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (seenSube.current === undefined) {
      seenSube.current = subeId;
      return;
    }
    if (seenSube.current === subeId) return;
    seenSube.current = subeId;
    setTermId(null);
    setClassroomId(null);
    setTeacherId(null);
    setSessions([]);
  }, [subeId]);

  useEffect(() => {
    boot();
  }, [boot]);

  useEffect(() => {
    if (!context || classroomId == null) return;
    const row = context.classrooms.find((c) => c.id === classroomId);
    if (!row || (termId && row.term_id && row.term_id !== termId)) {
      setClassroomId(null);
    }
  }, [classroomId, context, termId]);

  const loadClassroomDers = useCallback(async (sinifId: number | null) => {
    if (!sinifId) {
      setDersOptions(meta?.dersler || []);
      return;
    }
    try {
      const dersler = await fetchClassLessonPlanDersOptions(sinifId);
      setDersOptions(dersler.length ? dersler : meta?.dersler || []);
    } catch {
      setDersOptions(meta?.dersler || []);
    }
  }, [meta?.dersler]);

  const load = useCallback(async () => {
    if (!termId) {
      setSessions([]);
      return;
    }
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const rows = await fetchLessonSessions({
        term_id: termId,
        date: dailyMode ? date.format('YYYY-MM-DD') : undefined,
        date_from: !dailyMode ? range[0].format('YYYY-MM-DD') : undefined,
        date_to: !dailyMode ? range[1].format('YYYY-MM-DD') : undefined,
        classroom_id: classroomId ?? undefined,
        teacher_id: teacherId ?? undefined,
        session_kind: fixedKind,
        status: status ?? undefined,
      });
      if (seq !== loadSeq.current) return;
      setSessions(rows);
      setError(null);
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setError(e instanceof Error ? e.message : 'Oturumlar yüklenemedi');
      setSessions([]);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [classroomId, dailyMode, date, fixedKind, range, status, teacherId, termId]);

  useEffect(() => {
    load();
  }, [load]);

  const materializeKey = termId
    ? `${termId}|${date.format('YYYY-MM-DD')}|${classroomId ?? ''}`
    : '';

  useEffect(() => {
    if (!autoMaterialize || !dailyMode || !showMaterialize || !materializeKey) return;
    if (lastMaterializedKey === materializeKey) return;
    setLastMaterializedKey(materializeKey);
    const [tid, d, cid] = materializeKey.split('|');
    materializeLessonSessions({
      term_id: Number(tid),
      date: d,
      classroom_id: cid ? Number(cid) : undefined,
    })
      .then(() => load())
      .catch((e) => {
        message.error(e instanceof Error ? e.message : 'Programdan oturum üretilemedi. Tekrar deneyin.');
      });
  }, [
    autoMaterialize,
    dailyMode,
    lastMaterializedKey,
    load,
    materializeKey,
    showMaterialize,
  ]);

  const loadMakeupCandidates = useCallback(async () => {
    if (!termId || fixedKind !== 'MAKEUP') {
      setMakeupCandidates([]);
      return;
    }
    try {
      const [cancelled, postponed, noShow] = await Promise.all([
        fetchLessonSessions({ term_id: termId, status: 'CANCELLED' }),
        fetchLessonSessions({ term_id: termId, status: 'POSTPONED' }),
        fetchLessonSessions({ term_id: termId, status: 'NO_SHOW' }),
      ]);
      const map = new Map<number, LessonSession>();
      [...cancelled, ...postponed, ...noShow].forEach((s) => map.set(s.id, s));
      setMakeupCandidates(
        Array.from(map.values()).sort((a, b) => b.session_date.localeCompare(a.session_date)),
      );
    } catch {
      setMakeupCandidates([]);
    }
  }, [fixedKind, termId]);

  useEffect(() => {
    if (createOpen && fixedKind === 'MAKEUP') loadMakeupCandidates();
  }, [createOpen, fixedKind, loadMakeupCandidates]);

  const runMaterialize = async () => {
    if (!termId) return;
    setMaterializing(true);
    try {
      const result = await materializeLessonSessions({
        term_id: termId,
        date: date.format('YYYY-MM-DD'),
        classroom_id: classroomId ?? undefined,
      });
      const calendars = (result.versions || [])
        .map((v) => v.calendar_name)
        .filter(Boolean)
        .join(', ');
      message.success(
        result.info ||
          `${result.created_count} yeni, ${result.existing_count} mevcut oturum` +
            (calendars ? ` · ${calendars}` : ''),
      );
      await load();
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Üretim başarısız');
    } finally {
      setMaterializing(false);
    }
  };

  const runAction = async (
    row: LessonSession,
    action: 'start' | 'complete' | 'cancel' | 'no_show',
  ) => {
    if (busySessionId === row.id) return;
    if (action === 'cancel') {
      modal.confirm({
        title: 'Oturum iptal edilsin mi?',
        content: `${row.ders?.name || 'Ders'} · ${row.sinif?.name || 'Özel'}`,
        okText: 'İptal et',
        okButtonProps: { danger: true },
        onOk: async () => {
          setBusySessionId(row.id);
          try {
            await lessonSessionAction(row.id, 'cancel');
            message.success('Oturum iptal edildi');
            load();
          } catch (e) {
            message.error(e instanceof Error ? e.message : 'İptal başarısız');
          } finally {
            setBusySessionId((prev) => (prev === row.id ? null : prev));
          }
        },
      });
      return;
    }
    setBusySessionId(row.id);
    try {
      await lessonSessionAction(row.id, action);
      message.success('Güncellendi');
      load();
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'İşlem başarısız');
    } finally {
      setBusySessionId((prev) => (prev === row.id ? null : prev));
    }
  };

  const markTeacher = async (row: LessonSession, teacherStatus: 'PRESENT' | 'ABSENT') => {
    if (busySessionId === row.id) return;
    setBusySessionId(row.id);
    try {
      await setLessonTeacherAttendance(row.id, { status: teacherStatus });
      message.success('Öğretmen yoklaması kaydedildi');
      load();
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Kayıt başarısız');
    } finally {
      setBusySessionId((prev) => (prev === row.id ? null : prev));
    }
  };

  const saveSubstitute = async () => {
    if (!substituteFor || !substituteId || savingSubstitute) {
      if (!substituteId) message.warning('Yedek öğretmen seçin');
      return;
    }
    setSavingSubstitute(true);
    try {
      await setLessonTeacherAttendance(substituteFor.id, {
        status: 'SUBSTITUTE',
        substitute_ogretmen_id: substituteId,
      });
      message.success('Yedek öğretmen atandı');
      setSubstituteFor(null);
      setSubstituteId(null);
      load();
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Atama başarısız');
    } finally {
      setSavingSubstitute(false);
    }
  };

  const studentSearchSeq = useRef(0);
  const searchStudents = async (q: string) => {
    const seq = ++studentSearchSeq.current;
    if (q.trim().length < 2) {
      setStudentOptions([]);
      return;
    }
    setStudentSearching(true);
    try {
      const results = await searchKutuphaneStudents(q);
      if (seq === studentSearchSeq.current) setStudentOptions(results);
    } catch {
      if (seq === studentSearchSeq.current) setStudentOptions([]);
    } finally {
      if (seq === studentSearchSeq.current) setStudentSearching(false);
    }
  };

  const handleCreate = async () => {
    if (!termId) return;
    try {
      const values = await form.validateFields();
      setSaving(true);
      await createLessonSession({
        term_id: termId,
        session_date: (values.session_date as Dayjs).format('YYYY-MM-DD'),
        timeslot_id: values.timeslot_id,
        ders_id: values.ders_id,
        ogretmen_id: values.ogretmen_id,
        sinif_id: values.sinif_id ? Number(values.sinif_id) : undefined,
        private_student_id: values.private_student_id
          ? Number(values.private_student_id)
          : undefined,
        replaces_session_id: values.replaces_session_id
          ? Number(values.replaces_session_id)
          : undefined,
        session_kind: fixedKind || values.session_kind || 'EXTRA',
        notes: values.notes || '',
        payable: true,
      });
      message.success('Oturum oluşturuldu');
      setCreateOpen(false);
      form.resetFields();
      load();
    } catch (e) {
      if (e && typeof e === 'object' && 'errorFields' in e) return;
      message.error(e instanceof Error ? e.message : 'Oluşturma başarısız');
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<LessonSession> = useMemo(() => {
    const cols: ColumnsType<LessonSession> = [
      {
        title: 'Tarih',
        dataIndex: 'session_date',
        width: 110,
        render: (v: string) => dayjs(v).format('DD.MM.YYYY'),
      },
      {
        title: 'Saat',
        key: 'time',
        width: 120,
        render: (_, r) => (
          <span className="ops-time">
            {[r.start_time, r.end_time].filter(Boolean).join(' – ')}
          </span>
        ),
      },
      {
        title: 'Ders',
        key: 'ders',
        render: (_, r) => r.ders?.name || '—',
      },
      {
        title: 'Sınıf',
        key: 'sinif',
        render: (_, r) =>
          r.sinif?.name || (r.private_student ? `Özel · ${r.private_student.name}` : '—'),
      },
      {
        title: 'Öğretmen',
        key: 'teacher',
        render: (_, r) => r.effective_teacher?.name || r.ogretmen?.name || '—',
      },
    ];

    if (!fixedKind) {
      cols.push({
        title: 'Tür',
        dataIndex: 'session_kind_display',
        width: 110,
      });
    }

    cols.push(
      {
        title: 'Durum',
        key: 'status',
        width: 120,
        render: (_, r) => (
          <Tag color={STATUS_COLOR[r.status] || 'default'}>{r.status_display}</Tag>
        ),
      },
      {
        title: 'Öğrt. Yoklama',
        dataIndex: 'teacher_attendance_display',
        width: 120,
      },
      {
        title: 'İşlem',
        key: 'actions',
        width: 280,
        render: (_, r) => {
          const showLifecycle = canWrite && !attendanceFocus && (r.status === 'SCHEDULED' || r.status === 'IN_PROGRESS');
          const showAttendance = canWrite && r.teacher_attendance === 'PENDING' && r.status !== 'CANCELLED';
          const rowBusy = busySessionId === r.id;
          return (
            <div className="ops-actions">
              {showLifecycle ? (
                <span className="ops-action-group">
                  {r.status === 'SCHEDULED' ? (
                    <Button size="small" icon={<PlayCircleOutlined />} disabled={rowBusy} loading={rowBusy} onClick={() => runAction(r, 'start')}>
                      Başlat
                    </Button>
                  ) : null}
                  <Button
                    size="small"
                    type="primary"
                    icon={<CheckOutlined />}
                    disabled={rowBusy}
                    onClick={() => runAction(r, 'complete')}
                  >
                    Bitir
                  </Button>
                  <Button size="small" danger icon={<CloseOutlined />} disabled={rowBusy} onClick={() => runAction(r, 'cancel')}>
                    İptal
                  </Button>
                </span>
              ) : null}
              {showLifecycle && showAttendance ? <span className="ops-action-divider" /> : null}
              {showAttendance ? (
                <span className="ops-action-group">
                  <Button size="small" disabled={rowBusy} onClick={() => markTeacher(r, 'PRESENT')}>
                    Geldi
                  </Button>
                  <Button size="small" danger disabled={rowBusy} onClick={() => markTeacher(r, 'ABSENT')}>
                    Gelmedi
                  </Button>
                  <Button
                    size="small"
                    disabled={rowBusy}
                    icon={<UserSwitchOutlined />}
                    onClick={() => {
                      setSubstituteFor(r);
                      setSubstituteId(null);
                    }}
                  >
                    Yedek
                  </Button>
                </span>
              ) : null}
            </div>
          );
        },
      },
    );

    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actions use latest load/runAction closures
  }, [fixedKind, attendanceFocus, busySessionId, canWrite]);

  const visibleSessions = useMemo(() => {
    if (!attendanceFocus || attendanceQuickFilter !== 'PENDING') return sessions;
    return sessions.filter((s) => s.teacher_attendance === 'PENDING' && s.status !== 'CANCELLED');
  }, [attendanceFocus, attendanceQuickFilter, sessions]);

  const stats = useMemo(() => {
    let completed = 0;
    let cancelled = 0;
    let pendingAttendance = 0;
    sessions.forEach((s) => {
      if (s.status === 'COMPLETED') completed += 1;
      if (s.status === 'CANCELLED' || s.status === 'NO_SHOW') cancelled += 1;
      if (s.teacher_attendance === 'PENDING' && s.status !== 'CANCELLED') pendingAttendance += 1;
    });
    return { total: sessions.length, completed, cancelled, pendingAttendance };
  }, [sessions]);

  const toggleStatus = (next: string) => setStatus((prev) => (prev === next ? null : next));

  if (!initialized || booting) return <LoadingState label="Bağlam yükleniyor…" />;
  if (!activeKurum || !activeSube) return <ContextRequired />;

  const emptyText =
    attendanceFocus && attendanceQuickFilter === 'PENDING' ? (
      <EmptyState
        icon={<IconCheckCircle />}
        title="Bekleyen yoklama yok"
        description="Bu aralıktaki tüm oturumlar için öğretmen yoklaması alınmış."
      />
    ) : showMaterialize ? (
      <EmptyState
        icon={<IconCalendar />}
        title="Bu güne ait oturum yok"
        description="Ders programındaki dersleri günün oturumlarına çevirmek için “Programdan Üret”i kullanın."
        action={
          <Button type="primary" loading={materializing} onClick={runMaterialize}>
            Programdan Üret
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={<IconCalendar />}
        title="Kayıt bulunamadı"
        description={
          allowCreate
            ? 'Seçili filtrelerde oturum yok. “Yeni Oturum” ile elle ekleyebilirsiniz.'
            : 'Seçili filtrelerde oturum yok. Tarih aralığını genişletmeyi deneyin.'
        }
      />
    );

  return (
    <PageShell>
      <PageHead
        description={description}
        actions={
          <Space wrap>
            {showMaterialize ? (
              <Button
                type="primary"
                icon={<ThunderboltOutlined />}
                loading={materializing}
                disabled={!canWrite}
                onClick={runMaterialize}
              >
                Programdan Üret
              </Button>
            ) : null}
            {allowCreate ? (
              <Button
                icon={<PlusOutlined />}
                disabled={!canWrite}
                onClick={() => {
                  form.setFieldsValue({
                    session_date: dailyMode ? date : dayjs(),
                    session_kind: fixedKind || 'EXTRA',
                    sinif_id: classroomId ?? undefined,
                  });
                  loadClassroomDers(classroomId);
                  setCreateOpen(true);
                }}
              >
                Yeni Oturum
              </Button>
            ) : null}
            <Button
              icon={<ReloadOutlined />}
              onClick={() => {
                boot();
                load();
              }}
            >
              Yenile
            </Button>
          </Space>
        }
      />

      {context?.context_year_mismatch ? (
        <Alert
          type="warning"
          showIcon
          message="Üst menüdeki eğitim yılı, ders operasyonlarının kullandığı aktif yıldan farklı. Liste aktif yılın verisini gösterir."
        />
      ) : null}

      <StatGrid>
        <StatCard
          icon={<IconCalendar />}
          tone="blue"
          value={stats.total}
          label="Oturum"
          active={status === null}
          onClick={() => setStatus(null)}
        />
        <StatCard
          icon={<IconCheckCircle />}
          tone="green"
          value={stats.completed}
          label="Tamamlandı"
          active={status === 'COMPLETED'}
          onClick={() => toggleStatus('COMPLETED')}
        />
        <StatCard
          icon={<IconClock />}
          tone="orange"
          value={stats.pendingAttendance}
          label="Yoklama bekliyor"
          active={attendanceFocus && attendanceQuickFilter === 'PENDING'}
          onClick={attendanceFocus ? () => setAttendanceQuickFilter('PENDING') : undefined}
        />
        <StatCard
          icon={<IconXCircle />}
          tone="red"
          value={stats.cancelled}
          label="İptal / gelinmedi"
          active={status === 'CANCELLED'}
          onClick={() => toggleStatus('CANCELLED')}
        />
      </StatGrid>

      <Toolbar>
        {dailyMode ? (
          <Field label="Tarih">
            <DatePicker
              value={date}
              onChange={(d) => d && setDate(d)}
              format="DD.MM.YYYY"
              allowClear={false}
              style={{ width: '100%' }}
            />
          </Field>
        ) : (
          <Field label="Tarih aralığı" width={260}>
            <RangePicker
              value={range}
              onChange={(v) => v && v[0] && v[1] && setRange([v[0], v[1]])}
              format="DD.MM.YYYY"
              allowClear={false}
              style={{ width: '100%' }}
            />
          </Field>
        )}
        <Field label="Dönem" width={180}>
          <Select
            style={{ width: '100%' }}
            value={termId ?? undefined}
            onChange={setTermId}
            options={(context?.terms || []).map((t) => ({ value: t.id, label: t.name }))}
          />
        </Field>
        <Field label="Sınıf" width={170}>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Tüm sınıflar"
            style={{ width: '100%' }}
            value={classroomId ?? undefined}
            onChange={(v) => setClassroomId(v ?? null)}
            options={classroomChoices(context?.classrooms, context?.terms, termId)}
          />
        </Field>
        <Field label="Öğretmen" width={180}>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Tüm öğretmenler"
            style={{ width: '100%' }}
            value={teacherId ?? undefined}
            onChange={(v) => setTeacherId(v ?? null)}
            options={(meta?.teachers || []).map((t) => ({ value: t.id, label: t.name }))}
          />
        </Field>
        <Field label="Durum" width={160}>
          <Select
            allowClear
            placeholder="Tüm durumlar"
            style={{ width: '100%' }}
            value={status ?? undefined}
            onChange={(v) => setStatus(v ?? null)}
            options={meta?.session_statuses || []}
          />
        </Field>
        {attendanceFocus ? (
          <ToolbarActions>
            <Segmented
              ariaLabel="Yoklama filtresi"
              value={attendanceQuickFilter}
              onChange={setAttendanceQuickFilter}
              options={[
                { value: 'PENDING', label: `Bekleyenler (${stats.pendingAttendance})` },
                { value: 'ALL', label: 'Tümü' },
              ]}
            />
          </ToolbarActions>
        ) : null}
      </Toolbar>

      {error ? <ErrorState description={error} onRetry={load} /> : null}

      <Panel
        title="Oturumlar"
        count={visibleSessions.length}
        actions={fixedKind ? <Tag>{meta?.session_kinds?.find((k) => k.value === fixedKind)?.label || fixedKind}</Tag> : null}
        flush
      >
        <Table<LessonSession>
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={visibleSessions}
          pagination={{ pageSize: 30, showSizeChanger: true, hideOnSinglePage: true }}
          size="middle"
          locale={{ emptyText }}
          scroll={{ x: 'max-content' }}
        />
      </Panel>

      <Drawer
        title="Yeni oturum"
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        width="min(460px, 100vw)"
        styles={{ wrapper: { maxWidth: '100vw' } }}
        destroyOnHidden
        extra={
          <Space>
            <Button onClick={() => setCreateOpen(false)}>Vazgeç</Button>
            <Button type="primary" loading={saving} onClick={handleCreate}>
              Kaydet
            </Button>
          </Space>
        }
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={{ session_date: dayjs(), session_kind: fixedKind || 'EXTRA' }}
        >
          <Form.Item name="session_date" label="Tarih" rules={[{ required: true }]}>
            <DatePicker style={{ width: '100%' }} format="DD.MM.YYYY" />
          </Form.Item>
          <Form.Item
            name="timeslot_id"
            label="Ders saati"
            rules={[{ required: true, message: 'Saat seçin' }]}
          >
            <Select
              options={slots.map((s) => ({
                value: s.id,
                label: `${s.name} (${s.start_time_display || s.start_time} – ${s.end_time_display || s.end_time})`,
              }))}
            />
          </Form.Item>
          {fixedKind !== 'PRIVATE' ? (
            <Form.Item
              name="sinif_id"
              label="Sınıf"
              rules={[{ required: true, message: 'Sınıf seçin' }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                options={classroomChoices(context?.classrooms, context?.terms, termId)}
                onChange={(v) => {
                  form.setFieldValue('ders_id', undefined);
                  loadClassroomDers(v ?? null);
                }}
              />
            </Form.Item>
          ) : (
            <Form.Item
              name="private_student_id"
              label="Öğrenci"
              rules={[{ required: true, message: 'Öğrenci seçin' }]}
            >
              <Select
                showSearch
                filterOption={false}
                onSearch={searchStudents}
                loading={studentSearching}
                placeholder="En az 2 karakter yazın"
                options={studentOptions.map((s) => ({
                  value: s.id,
                  label: s.tam_ad || `${s.ad} ${s.soyad}`.trim(),
                }))}
              />
            </Form.Item>
          )}
          <Form.Item name="ders_id" label="Ders" rules={[{ required: true }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={dersOptions.map((d) => ({
                value: d.id,
                label: d.kod ? `${d.ad} (${d.kod})` : d.ad,
              }))}
            />
          </Form.Item>
          <Form.Item name="ogretmen_id" label="Öğretmen" rules={[{ required: true }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={(meta?.teachers || []).map((t) => ({ value: t.id, label: t.name }))}
            />
          </Form.Item>
          {fixedKind === 'MAKEUP' ? (
            <Form.Item
              name="replaces_session_id"
              label="Telafi edilen oturum"
              rules={[{ required: true, message: 'Kaynak oturum seçin' }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="İptal / ertelenmiş / gelinmedi"
                options={makeupCandidates.map((s) => ({
                  value: s.id,
                  label: `${dayjs(s.session_date).format('DD.MM.YYYY')} ${s.start_time || ''} · ${s.ders?.name || ''} · ${s.sinif?.name || ''} (${s.status_display})`,
                }))}
              />
            </Form.Item>
          ) : null}
          {!fixedKind ? (
            <Form.Item name="session_kind" label="Tür" rules={[{ required: true }]}>
              <Select options={meta?.session_kinds || []} />
            </Form.Item>
          ) : null}
          <Form.Item name="notes" label="Not">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Drawer>

      <Modal
        title="Yedek öğretmen ata"
        open={Boolean(substituteFor)}
        onCancel={() => {
          if (savingSubstitute) return;
          setSubstituteFor(null);
          setSubstituteId(null);
        }}
        onOk={saveSubstitute}
        confirmLoading={savingSubstitute}
        cancelButtonProps={{ disabled: savingSubstitute }}
        maskClosable={!savingSubstitute}
        closable={!savingSubstitute}
        okText="Ata"
        destroyOnHidden
      >
        <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
          {substituteFor
            ? `${substituteFor.ders?.name || 'Ders'} · ${substituteFor.sinif?.name || 'Özel'} · ${substituteFor.ogretmen?.name || ''}`
            : ''}
        </Text>
        <Select
          style={{ width: '100%' }}
          showSearch
          optionFilterProp="label"
          placeholder="Yedek öğretmen"
          disabled={savingSubstitute}
          value={substituteId ?? undefined}
          onChange={setSubstituteId}
          options={(meta?.teachers || [])
            .filter((t) => t.id !== substituteFor?.ogretmen?.id)
            .map((t) => ({ value: t.id, label: t.name }))}
        />
      </Modal>
    </PageShell>
  );
}
