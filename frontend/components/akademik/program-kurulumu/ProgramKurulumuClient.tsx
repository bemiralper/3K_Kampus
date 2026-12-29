'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Alert, Popover } from 'antd';
import {
  AppstoreOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { useKurum } from '@/lib/contexts/KurumContext';
import { AKADEMIK_MODULE_LABEL, akademikPortalHomeHref, resolveAkademikBase } from '@/lib/akademik-routes';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  CLASS_LESSON_PLAN_CHANGED_EVENT,
  fetchAcademicScheduleVersions,
  fetchClassLessonPlanContext,
  fetchClassLessonPlans,
  fetchTeachersForAvailability,
  fetchWorkCalendars,
  type AcademicScheduleVersion,
  type ClassLessonPlan,
  type ClassLessonPlanContext,
  type TeacherListItem,
  type WorkCalendar,
} from '@/lib/academic-api';
import { ContextRequired, ErrorState, PageShell } from '../ui';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { useAkademikWrite } from '../AkademikAccessContext';
import StepZamanYapisi from './StepZamanYapisi';
import StepSinifOgretmen from './StepSinifOgretmen';
import StepProgramIzgara from './StepProgramIzgara';
import './program-kurulumu.css';

type StepNum = 1 | 2 | 3;

function parseStep(raw: string | null): StepNum {
  if (raw === '2') return 2;
  if (raw === '3') return 3;
  return 1;
}

export default function ProgramKurulumuClient() {
  const canWrite = useAkademikWrite();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const basePath = resolveAkademikBase(pathname);
  const { activeKurum, activeSube, initialized } = useKurum();

  const [step, setStep] = useState<StepNum>(() => parseStep(searchParams.get('adim')));
  const [context, setContext] = useState<ClassLessonPlanContext | null>(null);
  const [calendars, setCalendars] = useState<WorkCalendar[]>([]);
  const [teachers, setTeachers] = useState<TeacherListItem[]>([]);
  const [allPlans, setAllPlans] = useState<ClassLessonPlan[]>([]);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [versions, setVersions] = useState<AcademicScheduleVersion[]>([]);

  const [termId, setTermId] = useState<number | null>(null);
  const [calendarId, setCalendarId] = useState<number | null>(null);
  const [classroomId, setClassroomId] = useState<number | null>(null);

  const [booting, setBooting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const bootSeq = useRef(0);
  const plansSeq = useRef(0);

  // URL -> state senkronu (geri/ileri butonları)
  useEffect(() => {
    const fromUrl = parseStep(searchParams.get('adim'));
    setStep((prev) => (prev === fromUrl ? prev : fromUrl));
  }, [searchParams]);

  const goToStep = useCallback(
    (next: StepNum) => {
      setStep(next);
      const params = new URLSearchParams(searchParams.toString());
      params.set('adim', String(next));
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const loadContextOnly = useCallback(async () => {
    try {
      const ctx = await fetchClassLessonPlanContext();
      setContext(ctx);
      return ctx;
    } catch {
      return null;
    }
  }, []);

  const loadCalendarsAndTemplates = useCallback(async (selectId?: number) => {
    const cals = await fetchWorkCalendars();
    setCalendars(cals);
    setCalendarId((prev) => {
      if (selectId && cals.some((c) => c.id === selectId && c.is_active)) return selectId;
      if (prev && cals.some((c) => c.id === prev && c.is_active)) return prev;
      const active = cals.filter((c) => c.is_active);
      return active.find((c) => c.is_default)?.id ?? active[0]?.id ?? null;
    });
  }, []);

  const loadPlans = useCallback(async (tid: number | null) => {
    if (!tid) {
      setAllPlans([]);
      setPlansLoaded(true);
      return;
    }
    const seq = ++plansSeq.current;
    try {
      const rows = await fetchClassLessonPlans({ term_id: tid, all: true });
      if (seq === plansSeq.current) {
        setAllPlans(rows);
        setPlansLoaded(true);
      }
    } catch {
      if (seq === plansSeq.current) {
        setAllPlans([]);
        setPlansLoaded(true);
      }
    }
  }, []);

  const loadVersions = useCallback(async (tid: number | null) => {
    if (!tid) {
      setVersions([]);
      return;
    }
    try {
      const rows = await fetchAcademicScheduleVersions({ term_id: tid });
      setVersions(rows);
    } catch {
      setVersions([]);
    }
  }, []);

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
      const [ctx, cals, teacherList] = await Promise.all([
        fetchClassLessonPlanContext(),
        fetchWorkCalendars(),
        fetchTeachersForAvailability({ aktif_only: true }),
      ]);
      if (seq !== bootSeq.current) return;
      setContext(ctx);
      setCalendars(cals);
      setTeachers(teacherList);

      const resolvedTerm =
        ctx.active_term_id ?? ctx.terms.find((t) => t.is_active)?.id ?? ctx.terms[0]?.id ?? null;
      setTermId((prev) =>
        prev && ctx.terms.some((t) => t.id === prev) ? prev : resolvedTerm,
      );

      const activeCals = cals.filter((c) => c.is_active);
      setCalendarId((prev) => {
        if (prev && activeCals.some((c) => c.id === prev)) return prev;
        return activeCals.find((c) => c.is_default)?.id ?? activeCals[0]?.id ?? null;
      });
    } catch (e) {
      if (seq !== bootSeq.current) return;
      setError(e instanceof Error ? e.message : 'Veriler yüklenemedi');
    } finally {
      if (seq === bootSeq.current) setBooting(false);
    }
  }, [activeKurum, activeSube, initialized]);

  // Şube değişince durumu temizle ve yeniden yükle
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
    setCalendarId(null);
    setClassroomId(null);
    setAllPlans([]);
    setPlansLoaded(false);
  }, [subeId]);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    void loadPlans(termId);
    void loadVersions(termId);
  }, [termId, loadPlans, loadVersions]);

  // Diğer bileşenlerden SDP değiştiğinde taze tut
  useEffect(() => {
    const onChanged = () => {
      void loadPlans(termId);
    };
    window.addEventListener(CLASS_LESSON_PLAN_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(CLASS_LESSON_PLAN_CHANGED_EVENT, onChanged);
  }, [termId, loadPlans]);

  const classrooms = useMemo(() => {
    const all = context?.classrooms || [];
    if (!termId) return all;
    const matched = all.filter((c) => c.term_id === termId);
    if (matched.length > 0) return matched;
    if (context?.active_term_id && termId === context.active_term_id) {
      return all.filter((c) => c.term_id == null || c.term_id === termId);
    }
    return matched;
  }, [context?.active_term_id, context?.classrooms, termId]);

  useEffect(() => {
    setClassroomId((prev) => {
      if (prev && classrooms.some((c) => c.id === prev)) return prev;
      return classrooms[0]?.id ?? null;
    });
  }, [classrooms]);

  const selectedTerm = useMemo(
    () => (context?.terms || []).find((t) => t.id === termId) || null,
    [context?.terms, termId],
  );

  const activeCalendar = useMemo(
    () => calendars.find((c) => c.id === calendarId) || null,
    [calendars, calendarId],
  );

  // Hazırlık göstergeleri (canlı DB verisinden)
  const readyCalendars = useMemo(
    () => calendars.filter((c) => c.is_active && (c.total_lesson_count ?? 0) > 0),
    [calendars],
  );
  const assignedPlans = useMemo(
    () => allPlans.filter((p) => Boolean(p.ogretmen)),
    [allPlans],
  );
  const linkedClassCount = useMemo(
    () =>
      classrooms.filter(
        (c) => activeCalendar && (c.weekly_cycle_ids || []).includes(activeCalendar.id),
      ).length,
    [classrooms, activeCalendar],
  );
  const unassignedClasses = useMemo(() => {
    const activeIds = new Set(calendars.filter((c) => c.is_active).map((c) => c.id));
    return classrooms
      .filter((c) => !(c.weekly_cycle_ids || []).some((id) => activeIds.has(id)))
      .sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
  }, [calendars, classrooms]);

  const totalBoundClassCount = useMemo(
    () => Math.max(0, classrooms.length - unassignedClasses.length),
    [classrooms.length, unassignedClasses.length],
  );

  const step1Done = readyCalendars.length > 0;
  const step2Done = allPlans.length > 0 && assignedPlans.length > 0;
  const step3Done = linkedClassCount > 0;
  const activeCalendarCount = calendars.filter((c) => c.is_active).length;
  const publishedCalendarCount = useMemo(() => {
    const activeIds = new Set(calendars.filter((c) => c.is_active).map((c) => c.id));
    const lockedIds = new Set<number>();
    for (const v of versions) {
      const cid = v.weekly_cycle?.id;
      if (v.is_locked && cid != null && activeIds.has(cid)) lockedIds.add(cid);
    }
    return lockedIds.size;
  }, [calendars, versions]);
  const hasMultipleTerms = (context?.terms || []).length > 1;
  const homeHref = akademikPortalHomeHref(basePath);

  if (!initialized || booting) {
    return (
      <PageShell>
        <div className="pk-shell">
          <PageLoadingCard label="Program kurulumu hazırlanıyor…" />
        </div>
      </PageShell>
    );
  }
  if (!activeKurum || !activeSube) {
    return (
      <PageShell>
        <div className="pk-shell">
          <div className="pk-boot-panel is-state">
            <ContextRequired />
          </div>
        </div>
      </PageShell>
    );
  }
  if (error) {
    return (
      <PageShell>
        <div className="pk-shell">
          <div className="pk-boot-panel is-state">
            <ErrorState description={error} onRetry={() => void boot()} />
          </div>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="pk-shell">
        <header className="pk-aura-hero">
          <div className="pk-aura-hero-top">
            <div className="pk-aura-hero-left">
              <div className="pk-aura-hero-icon" aria-hidden="true">
                <CalendarOutlined />
              </div>
              <div className="pk-aura-hero-text">
                <nav className="pk-aura-crumbs" aria-label="Breadcrumb">
                  <Link href={homeHref}>Ana Sayfa</Link>
                  <span>/</span>
                  <Link href={basePath}>{AKADEMIK_MODULE_LABEL}</Link>
                  <span>/</span>
                  <span>Planlama</span>
                </nav>
                <h1 className="pk-aura-title">Planlama</h1>
              </div>
            </div>

            {hasMultipleTerms && (
              <div className="pk-aura-hero-actions">
                <div className="pk-term-picker">
                  <span className="pk-term-label">Dönem</span>
                  <div className="pk-term-select">
                    <AuraSelect
                      ariaLabel="Dönem"
                      value={termId != null ? String(termId) : ''}
                      placeholder="Dönem seçin"
                      onChange={(val: string) => setTermId(val ? Number(val) : null)}
                      options={(context?.terms || []).map((t) => ({
                        value: String(t.id),
                        label: `${t.name}${t.schedule_locked ? ' (Kilitli)' : ''}`,
                      }))}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="pk-hero-pills" aria-label="Kurulum özeti">
            <span className="pk-hero-pill">
              <CalendarOutlined aria-hidden />
              <strong>
                {readyCalendars.length}/{activeCalendarCount}
              </strong>
              <span>hazır program</span>
            </span>

            {versions.length > 0 && (
              <span className={`pk-hero-pill${publishedCalendarCount === activeCalendarCount && activeCalendarCount > 0 ? ' is-green' : ''}`}>
                <CheckCircleOutlined aria-hidden />
                <strong>
                  {publishedCalendarCount}/{activeCalendarCount}
                </strong>
                <span>yayında</span>
              </span>
            )}

            <span className="pk-hero-pill is-green">
              <TeamOutlined aria-hidden />
              <strong>
                {plansLoaded ? `${assignedPlans.length}/${allPlans.length}` : '–'}
              </strong>
              <span>öğretmenli ders</span>
            </span>

            <Popover
              trigger="click"
              placement="bottomLeft"
              rootClassName="pk-portal pk-classes-popover"
              content={
                <div className="pk-pop-card">
                  <div className="pk-pop-head">
                    <strong>
                      {unassignedClasses.length > 0 ? 'Boşta Kalan Sınıflar' : 'Tüm Sınıflar Bağlı'}
                    </strong>
                    <span className="pk-pop-count">{unassignedClasses.length}</span>
                  </div>
                  {unassignedClasses.length === 0 ? (
                    <p className="pk-pop-empty">Her sınıf en az bir aktif saat programına bağlı.</p>
                  ) : (
                    <div className="pk-pop-grid">
                      {unassignedClasses.map((c) => (
                        <div key={c.id} className="pk-pop-item">
                          <span className="pk-pop-dot is-warn" aria-hidden />
                          <span className="pk-pop-item-name">{c.ad}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              }
            >
              <button
                type="button"
                className="pk-hero-pill pk-hero-pill--btn is-amber"
                aria-label={`Bağlı sınıf ${totalBoundClassCount}/${classrooms.length}. Boşta kalan sınıfları gör.`}
              >
                <AppstoreOutlined aria-hidden />
                <strong>
                  {totalBoundClassCount}/{classrooms.length}
                </strong>
                <span>
                  {unassignedClasses.length > 0
                    ? `sınıf (${unassignedClasses.length} boşta)`
                    : 'bağlı sınıf · tamam'}
                </span>
              </button>
            </Popover>

            {activeCalendar && (
              <span className="pk-hero-pill is-cyan">
                <CheckCircleOutlined aria-hidden />
                <span>Seçili:</span>
                <strong>{activeCalendar.name}</strong>
              </span>
            )}
          </div>
        </header>

        <nav className="pk-stepper-card" aria-label="Program kurulum adımları">
          <button
            type="button"
            className={`pk-step${step === 1 ? ' is-active' : ''}${step1Done ? ' is-done' : ''}`}
            aria-current={step === 1 ? 'step' : undefined}
            onClick={() => goToStep(1)}
          >
            <span className="pk-step-num">{step1Done && step !== 1 ? <CheckOutlined /> : '1'}</span>
            <span className="pk-step-text">
              <span className="pk-step-title">Saat Programları</span>
              <span className="pk-step-meta">Gün ve ders saatleri</span>
            </span>
          </button>

          <button
            type="button"
            className={`pk-step${step === 2 ? ' is-active' : ''}${step2Done ? ' is-done' : ''}`}
            aria-current={step === 2 ? 'step' : undefined}
            onClick={() => goToStep(2)}
          >
            <span className="pk-step-num">{step2Done && step !== 2 ? <CheckOutlined /> : '2'}</span>
            <span className="pk-step-text">
              <span className="pk-step-title">Sınıf &amp; Öğretmen</span>
              <span className="pk-step-meta">Dersler ve haftalık yük</span>
            </span>
          </button>

          <button
            type="button"
            className={`pk-step${step === 3 ? ' is-active' : ''}${step3Done ? ' is-done' : ''}`}
            aria-current={step === 3 ? 'step' : undefined}
            onClick={() => goToStep(3)}
          >
            <span className="pk-step-num">{step3Done && step !== 3 ? <CheckOutlined /> : '3'}</span>
            <span className="pk-step-text">
              <span className="pk-step-title">Program &amp; Yayınla</span>
              <span className="pk-step-meta">Yerleştir ve paylaş</span>
            </span>
          </button>
        </nav>

        {context?.context_year_mismatch && (
          <Alert
            type="warning"
            showIcon
            message="Üst menüdeki eğitim yılı aktif yıldan farklı. Kurulum aktif yılın dönemlerini gösterir."
          />
        )}

        {step === 1 && (
          <StepZamanYapisi
            calendars={calendars}
            termId={termId}
            classrooms={classrooms}
            selectedCalendarId={calendarId}
            canWrite={canWrite}
            onSelectCalendar={setCalendarId}
            onRefresh={loadCalendarsAndTemplates}
            onRefreshContext={async () => {
              await loadContextOnly();
            }}
            onNext={() => goToStep(2)}
          />
        )}

        {step === 2 && (
          <StepSinifOgretmen
            termId={termId}
            termLocked={Boolean(selectedTerm?.schedule_locked)}
            classrooms={classrooms}
            calendars={calendars}
            allPlans={allPlans}
            teachers={teachers}
            activeCalendar={activeCalendar}
            selectedClassroomId={classroomId}
            canWrite={canWrite}
            onSelectClassroom={setClassroomId}
            onRefreshPlans={() => loadPlans(termId)}
            onPrev={() => goToStep(1)}
            onNext={() => goToStep(3)}
          />
        )}

        {step === 3 && (
          <StepProgramIzgara
            basePath={basePath}
            termId={termId}
            selectedTerm={selectedTerm}
            calendars={calendars}
            activeCalendarId={calendarId}
            onSelectCalendar={setCalendarId}
            classrooms={classrooms}
            allPlans={allPlans}
            teachers={teachers}
            selectedClassroomId={classroomId}
            onSelectClassroom={setClassroomId}
            canWrite={canWrite}
            onRefreshContext={async () => {
              await loadContextOnly();
            }}
            onRefreshPlans={() => loadPlans(termId)}
            versions={versions}
            onRefreshVersions={() => loadVersions(termId)}
            onPrev={() => goToStep(2)}
            onGoToStep1={() => goToStep(1)}
          />
        )}
      </div>
    </PageShell>
  );
}
