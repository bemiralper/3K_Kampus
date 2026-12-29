'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  ClipboardList,
  Clock,
  Flame,
  MessageSquareQuote,
  Play,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Timer,
} from 'lucide-react';
import {
  studentPortalApi,
  type StudyBlockItem,
  type StudyDayItem,
  type StudentAchievementsResponse,
  type StudyWorkspaceResponse,
} from '@/lib/student-portal-api';
import {
  fetchPortalCached,
  getCachedPortalData,
  invalidatePortalCache,
  setPortalCacheData,
} from '@/lib/student-portal-cache';
import { useStudentPortal } from '@/lib/student-portal-context';
import StudentHomeworkWorkspace from '@/components/student/StudentHomeworkWorkspace';

function StudentStudyAndFocusInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    identity,
    startFocus,
    setFocusPresets,
    studyRefreshNonce,
    pushCelebrationBadges,
  } = useStudentPortal();

  type StudyTab = 'today' | 'homework' | 'plan';
  const rawTab = searchParams.get('tab');
  const urlTab: StudyTab =
    rawTab === 'odevler'
      ? 'homework'
      : rawTab === 'plan'
        ? 'plan'
        : 'today';
  const urlAssignmentId = searchParams.get('assignment')
    ? Number(searchParams.get('assignment'))
    : null;

  const [mainTab, setMainTab] = useState<StudyTab>(urlTab);
  const [workspace, setWorkspace] = useState<StudyWorkspaceResponse | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [achievements, setAchievements] = useState<StudentAchievementsResponse | null>(null);
  const [achievementsLoading, setAchievementsLoading] = useState(false);
  const [achievementsError, setAchievementsError] = useState<string | null>(null);
  const [addingPreset, setAddingPreset] = useState(false);
  const [newPresetVal, setNewPresetVal] = useState('');
  const [selectedProgramId, setSelectedProgramId] = useState<number | undefined>(undefined);
  const [selectedDayId, setSelectedDayId] = useState<number | null>(null);
  const selectedDayIdRef = useRef<number | null>(null);
  selectedDayIdRef.current = selectedDayId;
  const workspaceRef = useRef<StudyWorkspaceResponse | null>(null);
  workspaceRef.current = workspace;
  const [loading, setLoading] = useState(
    () => !getCachedPortalData<StudyWorkspaceResponse>('study:default'),
  );
  const [busyBlockId, setBusyBlockId] = useState<number | null>(null);

  // DailyFeedback state
  const [fbDifficulty, setFbDifficulty] = useState<string>('ORTA');
  const [fbTimeSufficient, setFbTimeSufficient] = useState<boolean>(true);
  const [fbUnclearTopic, setFbUnclearTopic] = useState<string>('');
  const [fbNote, setFbNote] = useState<string>('');
  const [fbSaving, setFbSaving] = useState(false);
  const [fbSavedBanner, setFbSavedBanner] = useState(false);

  // Eski yer imleri (/ogrenci/calisma?tab=ilerleme | rozetler | lig) Başarı Merkezi'ne temiz yönlenir
  useEffect(() => {
    if (rawTab === 'rozetler' || rawTab === 'ilerleme') {
      router.replace('/ogrenci/basari-merkezi');
      return;
    }
    if (rawTab === 'lig') {
      router.replace('/ogrenci/basari-merkezi?tab=odak-ligi');
      return;
    }
    setMainTab(urlTab);
  }, [rawTab, router, urlTab]);

  const switchMainTab = (nextTab: StudyTab, assignmentId?: number) => {
    setMainTab(nextTab);
    const qs = new URLSearchParams(searchParams.toString());
    if (nextTab === 'homework') {
      qs.set('tab', 'odevler');
      if (assignmentId) qs.set('assignment', String(assignmentId));
    } else if (nextTab === 'plan') {
      qs.set('tab', 'plan');
      qs.delete('assignment');
    } else {
      qs.delete('tab');
      qs.delete('assignment');
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    router.replace(`/ogrenci/calisma${suffix}`, { scroll: false });
  };

  const loadWorkspace = useCallback(
    async (opts?: { force?: boolean; silent?: boolean }) => {
      const cacheKey = `study:${selectedProgramId ?? 'default'}`;
      const cached = getCachedPortalData<StudyWorkspaceResponse>(cacheKey);
      const hasRenderedData = workspaceRef.current !== null;

      if (cached && !opts?.force) {
        setWorkspace(cached);
        setLoading(false);
        if (cached.active_program && cached.active_program.days.length > 0) {
          const keep = cached.active_program.days.find((d) => d.id === selectedDayIdRef.current);
          const todayDay = cached.active_program.days.find((d) => d.is_today);
          const chosen = keep || todayDay || cached.active_program.days[0];
          setSelectedDayId(chosen.id);
        }
      } else if (!cached && !opts?.silent && !hasRenderedData) {
        setLoading(true);
      }
      setWorkspaceError(null);
      try {
        const res = await fetchPortalCached(
          cacheKey,
          () => studentPortalApi.studyWorkspace(selectedProgramId),
          { force: opts?.force },
        );
        setWorkspace(res);
        if (res.active_program && res.active_program.days.length > 0) {
          const keep = res.active_program.days.find((d) => d.id === selectedDayIdRef.current);
          const todayDay = res.active_program.days.find((d) => d.is_today);
          const chosen = keep || todayDay || res.active_program.days[0];
          setSelectedDayId(chosen.id);
        }
      } catch (err) {
        if (!cached && !hasRenderedData) {
          setWorkspaceError(
            err instanceof Error ? err.message : 'Çalışma alanı şu anda yüklenemedi.',
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [selectedProgramId],
  );

  const loadAchievements = useCallback(async (opts?: { force?: boolean }) => {
    const cached = getCachedPortalData<StudentAchievementsResponse>('achievements');
    if (cached && !opts?.force) {
      setAchievements(cached);
      setAchievementsLoading(false);
    } else if (!cached) {
      setAchievementsLoading(true);
    }
    setAchievementsError(null);
    try {
      const res = await fetchPortalCached(
        'achievements',
        () => studentPortalApi.achievements(),
        { force: opts?.force },
      );
      setAchievements(res);
    } catch (err) {
      if (!cached) {
        setAchievementsError(
          err instanceof Error ? err.message : 'Gelişim verileri şu anda yüklenemedi.',
        );
      }
    } finally {
      setAchievementsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspace({
      force: studyRefreshNonce > 0,
      silent: workspaceRef.current !== null,
    });
  }, [loadWorkspace, studyRefreshNonce]);

  useEffect(() => {
    if (mainTab === 'today') loadAchievements({ force: studyRefreshNonce > 0 });
  }, [loadAchievements, mainTab, studyRefreshNonce]);

  const activeDay: StudyDayItem | null = useMemo(() => {
    if (!workspace?.active_program) return null;
    return (
      workspace.active_program.days.find((d) => d.id === selectedDayId) ||
      workspace.active_program.days[0] ||
      null
    );
  }, [selectedDayId, workspace?.active_program]);

  useEffect(() => {
    if (!activeDay) return;
    setFbSavedBanner(false);
    if (activeDay.feedback) {
      setFbDifficulty(activeDay.feedback.difficulty || 'ORTA');
      setFbTimeSufficient(activeDay.feedback.time_sufficient !== false);
      setFbUnclearTopic(activeDay.feedback.unclear_topic || '');
      setFbNote(activeDay.feedback.note || '');
    } else {
      setFbDifficulty('ORTA');
      setFbTimeSufficient(true);
      setFbUnclearTopic('');
      setFbNote('');
    }
  }, [activeDay]);

  const handleToggleBlock = async (block: StudyBlockItem) => {
    const nextCompleted = !block.is_completed;
    const prevWorkspace = workspace;
    const cacheKey = `study:${selectedProgramId ?? 'default'}`;
    setBusyBlockId(block.id);

    if (prevWorkspace?.active_program) {
      const nextDays = prevWorkspace.active_program.days.map((d) => {
        if (!d.blocks.some((b) => b.id === block.id)) return d;
        const nextBlocks = d.blocks.map((b) =>
          b.id === block.id ? { ...b, is_completed: nextCompleted } : b,
        );
        const done = nextBlocks.filter((b) => b.is_completed).length;
        return {
          ...d,
          blocks: nextBlocks,
          completed_block_count: done,
          completion_percent:
            nextBlocks.length > 0 ? Math.round((done / nextBlocks.length) * 100) : 0,
        };
      });
      const optimistic: StudyWorkspaceResponse = {
        ...prevWorkspace,
        active_program: {
          ...prevWorkspace.active_program,
          days: nextDays,
        },
      };
      setWorkspace(optimistic);
      setPortalCacheData(cacheKey, optimistic);
    }

    try {
      const res = await studentPortalApi.completeStudyBlock(block.id, {
        is_completed: nextCompleted,
      });
      if (res.new_badges?.length) {
        pushCelebrationBadges(res.new_badges);
      }
      invalidatePortalCache(['home', 'study', 'achievements']);
      await loadWorkspace({ force: true, silent: true });
    } catch (err) {
      if (prevWorkspace) {
        setWorkspace(prevWorkspace);
        setPortalCacheData(cacheKey, prevWorkspace);
      }
      setWorkspaceError(
        err instanceof Error ? err.message : 'Çalışma bloğu güncellenemedi.',
      );
    } finally {
      setBusyBlockId(null);
    }
  };

  const handleFeedbackSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDay) return;
    setFbSaving(true);
    setFbSavedBanner(false);
    try {
      await studentPortalApi.submitDailyFeedback(activeDay.id, {
        difficulty: fbDifficulty,
        time_sufficient: fbTimeSufficient,
        unclear_topic: fbUnclearTopic,
        note: fbNote,
      });
      setFbSavedBanner(true);
      invalidatePortalCache(['study']);
      await loadWorkspace({ force: true, silent: true });
    } finally {
      setFbSaving(false);
    }
  };

  const activeHwCount =
    workspace?.assignments_summary?.active_count ??
    (workspace?.assignments || []).filter((a) => !a.is_completed).length;

  const preferredFocusMinutes = identity?.preferences?.focus_minutes || 25;
  const todayDay =
    workspace?.active_program?.days.find((day) => day.is_today) || activeDay;
  const nextRequiredBlock = todayDay?.blocks.find((block) => !block.is_completed) || null;
  const nextAssignment =
    (workspace?.assignments || workspace?.manual_assignments || []).find(
      (assignment) => !assignment.is_completed,
    ) || null;
  const weeklyPlanPercent = workspace?.active_program?.completion_percent || 0;
  const weeklyPlanTarget = weeklyPlanPercent >= 80 ? 100 : 80;
  const weeklyFocusMinutes = achievements?.leaderboard?.my_weekly_focus_minutes || 0;
  const weeklyFocusTarget = Math.max(
    75,
    Math.min(workspace?.active_program?.total_planned_minutes || 180, 300),
  );
  const weeklyFocusPercent = Math.min(
    100,
    Math.round((weeklyFocusMinutes / Math.max(1, weeklyFocusTarget)) * 100),
  );
  const weeklyHomeworkPercent = workspace?.assignments_summary?.active_ready_percent || 0;
  const nextAssignmentPercent = nextAssignment
    ? nextAssignment.student_ready_percent ??
      (nextAssignment.task_count > 0
        ? Math.round((nextAssignment.ready_task_count / nextAssignment.task_count) * 100)
        : 0)
    : 0;
  const nextAssignmentDueBadge = nextAssignment
    ? nextAssignment.is_overdue
      ? { label: 'Süresi geçti', tone: 'sp-chip-danger' }
      : nextAssignment.is_due_today
        ? { label: 'Bugün son gün', tone: 'sp-chip-warm' }
        : nextAssignment.days_left != null && nextAssignment.days_left >= 0
          ? {
              label:
                nextAssignment.days_left === 1
                  ? 'Yarın son gün'
                  : `${nextAssignment.days_left} gün kaldı`,
              tone: nextAssignment.days_left <= 2 ? 'sp-chip-warm' : '',
            }
          : null
    : null;

  return (
    <>
      <div className="sp-card sp-development-header">
        <div className="sp-dev-top-row">
          <div style={{ minWidth: 0 }}>
            <span className="sp-eyebrow">Çalışma Kokpiti &amp; Haftalık Ritim</span>
            <h1 style={{ margin: '2px 0 0', fontSize: 21 }}>
              Plan &amp; Odak
            </h1>
          </div>

          <div className="sp-pill-bar">
            {(identity?.preferences?.focus_presets?.length
              ? identity.preferences.focus_presets
              : [25, 40, 50]
            ).map((mins) => {
              const isDef = identity?.preferences?.focus_minutes === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  className={`sp-btn ${isDef ? 'sp-btn-primary' : 'sp-btn-secondary'} sp-btn-sm`}
                  onClick={() =>
                    startFocus({
                      mode: 'pomodoro',
                      minutes: mins,
                      customTitle: `${mins} dk Pomodoro`,
                    })
                  }
                >
                  {isDef ? <Flame size={14} /> : <Timer size={14} />}
                  <span>{mins} dk</span>
                </button>
              );
            })}

            <button
              type="button"
              className="sp-btn sp-btn-secondary sp-btn-sm"
              onClick={() =>
                startFocus({
                  mode: 'stopwatch',
                  customTitle: 'Serbest Kronometre',
                })
              }
            >
              <Play size={14} /> Kronometre
            </button>

            {addingPreset ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const v = Number(newPresetVal.trim());
                  if (Number.isInteger(v) && v >= 5 && v <= 180) {
                    const existing = identity?.preferences?.focus_presets || [25, 40, 50];
                    const merged = existing.includes(v) ? existing : [...existing, v];
                    await setFocusPresets(merged.slice(0, 8), v);
                    setNewPresetVal('');
                    setAddingPreset(false);
                  }
                }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <input
                  type="number"
                  min={5}
                  max={180}
                  value={newPresetVal}
                  onChange={(e) => setNewPresetVal(e.target.value)}
                  placeholder="dk (5-180)"
                  style={{
                    width: 92,
                    padding: '5px 9px',
                    borderRadius: 10,
                    border: '1px solid var(--sp-border-strong)',
                    background: 'var(--sp-surface-2)',
                    color: 'var(--sp-ink)',
                    fontSize: 12.5,
                  }}
                />
                <button type="submit" className="sp-btn sp-btn-primary sp-btn-sm">
                  Kaydet
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="sp-btn sp-btn-ghost sp-btn-sm"
                onClick={() => setAddingPreset(true)}
                title="Kendi odak süreni ekle"
              >
                <Plus size={14} /> Süre
              </button>
            )}
          </div>
        </div>

        <div
          className="sp-development-tabs"
          role="tablist"
          aria-label="Plan ve Odak bölümleri"
        >
          <button
            type="button"
            className="sp-development-tab"
            role="tab"
            aria-selected={mainTab === 'today'}
            data-active={mainTab === 'today' ? '1' : '0'}
            onClick={() => switchMainTab('today')}
          >
            <Sparkles size={15} />
            Özet
          </button>
          <button
            type="button"
            className="sp-development-tab"
            role="tab"
            aria-selected={mainTab === 'homework'}
            data-active={mainTab === 'homework' ? '1' : '0'}
            onClick={() => switchMainTab('homework')}
          >
            <BookOpen size={15} />
            Koç Ödevlerim
            {activeHwCount > 0 ? ` (${activeHwCount})` : ''}
          </button>
          <button
            type="button"
            className="sp-development-tab"
            role="tab"
            aria-selected={mainTab === 'plan'}
            data-active={mainTab === 'plan' ? '1' : '0'}
            onClick={() => switchMainTab('plan')}
          >
            <ClipboardList size={15} />
            Haftalık Plan
          </button>
        </div>

        {mainTab === 'plan' && workspace?.active_program ? (
          <div className="sp-kpi-grid" style={{ marginTop: 12 }}>
            <div className="sp-kpi-box">
              <span>Aktif Seri</span>
              <strong>🔥 {workspace.streak_days} Gün</strong>
              <small>Aralıksız çalışma serisi</small>
            </div>
            <div className="sp-kpi-box">
              <span>Haftalık Tamamlama</span>
              <strong>%{workspace.active_program.completion_percent}</strong>
              <small>{workspace.active_program.total_questions} hedef soru</small>
            </div>
            <div className="sp-kpi-box">
              <span>Toplam Odak Süresi</span>
              <strong>{workspace.total_focused_minutes} dk</strong>
              <small>Plan + ödev kayıtlı çalışma</small>
            </div>
            <div className="sp-kpi-box">
              <span>Planlanan Süre</span>
              <strong>{workspace.active_program.total_planned_minutes} dk</strong>
              <small>Bu haftalık çalışma hedefi</small>
            </div>
          </div>
        ) : null}
      </div>

      {mainTab === 'today' ? (
        <div className="sp-today-layout" role="tabpanel">
          <section className="sp-card">
            <div className="sp-card-header" style={{ marginBottom: 14 }}>
              <div>
                <span className="sp-eyebrow">Sıradaki Odak Adımların</span>
                <h2 style={{ marginTop: 2 }}>Bugünün Görevleri</h2>
              </div>
              {workspace ? (
                <div className="sp-pill-bar">
                  <span className="sp-chip sp-chip-warm" style={{ fontWeight: 700 }}>
                    🔥 {workspace.streak_days} Gün Seri
                  </span>
                  {weeklyFocusMinutes > 0 ? (
                    <span className="sp-chip sp-chip-accent" style={{ fontWeight: 700 }}>
                      <Clock size={12} /> Bu hafta {weeklyFocusMinutes} dk
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            {loading ? (
              <div className="sp-skeleton" style={{ height: 240 }} />
            ) : workspaceError ? (
              <div className="sp-empty-box">
                <p className="sp-inline-error">{workspaceError}</p>
                <button type="button" className="sp-btn sp-btn-primary" onClick={() => loadWorkspace({ force: true })}>
                  <RotateCcw size={15} /> Tekrar Dene
                </button>
              </div>
            ) : (
              <div className="sp-mission-grid">
                {nextRequiredBlock || nextAssignment ? (
                  <article className="sp-mission-card">
                    <div className="sp-mission-badges">
                      <span className="sp-chip sp-chip-accent">Öncelikli</span>
                      {nextRequiredBlock ? (
                        <span className="sp-chip">
                          {nextRequiredBlock.duration_minutes} dk
                        </span>
                      ) : nextAssignmentDueBadge ? (
                        <span className={`sp-chip ${nextAssignmentDueBadge.tone}`}>
                          {nextAssignmentDueBadge.label}
                        </span>
                      ) : null}
                    </div>
                    <h3>
                      {nextRequiredBlock
                        ? `${nextRequiredBlock.subject}${nextRequiredBlock.topic ? ` — ${nextRequiredBlock.topic}` : ''}`
                        : nextAssignment?.title}
                    </h3>
                    <p>
                      {nextRequiredBlock
                        ? 'Bugünkü çalışma planında sıradaki tamamlanacak blok.'
                        : 'Koçunun atadığı aktif ödevde kaldığın yerden devam et.'}
                    </p>
                    <div className="sp-mission-progress">
                      <div>
                        <span>
                          {nextRequiredBlock
                            ? `${todayDay?.completed_block_count || 0}/${todayDay?.total_block_count || 0} plan görevi`
                            : `${nextAssignment?.ready_task_count ?? 0}/${nextAssignment?.task_count ?? 0} test hazır`}
                        </span>
                        <strong>
                          %{nextRequiredBlock ? todayDay?.completion_percent || 0 : nextAssignmentPercent}
                        </strong>
                      </div>
                      <div className="sp-clean-bar">
                        <div
                          className="sp-clean-bar-fill"
                          style={{
                            width: `${nextRequiredBlock ? todayDay?.completion_percent || 0 : nextAssignmentPercent}%`,
                            backgroundColor: 'var(--sp-accent)',
                          }}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      className="sp-btn sp-btn-primary"
                      onClick={() =>
                        nextRequiredBlock
                          ? startFocus({ block: nextRequiredBlock, mode: 'pomodoro' })
                          : switchMainTab('homework', nextAssignment?.id)
                      }
                    >
                      <Play size={14} />
                      {nextRequiredBlock ? 'Odak Başlat' : 'Ödevi Aç'}
                    </button>
                  </article>
                ) : null}

                <article className="sp-mission-card">
                  <div className="sp-mission-badges">
                    <span className="sp-chip sp-chip-emerald">Günlük Odak Turu</span>
                    {weeklyFocusMinutes > 0 ? (
                      <span className="sp-chip">Bu hafta {weeklyFocusMinutes} dk</span>
                    ) : null}
                  </div>
                  <h3>{preferredFocusMinutes} dakika kesintisiz odak</h3>
                  <p>
                    Tercih ettiğin {preferredFocusMinutes} dakikalık Pomodoro turuyla günlük
                    çalışma ritmini canlı tut.
                  </p>
                  <div className="sp-mission-progress">
                    <div>
                      <span>
                        Haftalık hedef: {weeklyFocusMinutes}/{weeklyFocusTarget} dk
                      </span>
                      <strong>%{weeklyFocusPercent}</strong>
                    </div>
                    <div className="sp-clean-bar">
                      <div
                        className="sp-clean-bar-fill"
                        style={{
                          width: `${weeklyFocusPercent}%`,
                          backgroundColor: 'var(--sp-emerald)',
                        }}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    className="sp-btn sp-btn-secondary"
                    onClick={() =>
                      startFocus({
                        mode: 'pomodoro',
                        minutes: preferredFocusMinutes,
                        customTitle: `${preferredFocusMinutes} dk Günlük Odak`,
                      })
                    }
                  >
                    <Flame size={14} /> {preferredFocusMinutes} dk Başlat
                  </button>
                </article>

                {achievementsLoading ? (
                  <div className="sp-skeleton" style={{ minHeight: 200 }} />
                ) : achievementsError ? (
                  <article className="sp-mission-card">
                    <span className="sp-chip sp-chip-warm">Gelişim Hedefi</span>
                    <h3>Hedef yüklenemedi</h3>
                    <p>{achievementsError}</p>
                    <button
                      type="button"
                      className="sp-btn sp-btn-secondary"
                      onClick={() => loadAchievements({ force: true })}
                    >
                      <RotateCcw size={14} /> Tekrar Dene
                    </button>
                  </article>
                ) : achievements?.closest_target ? (
                  <article className="sp-mission-card">
                    <div className="sp-mission-badges">
                      <span className="sp-chip sp-chip-warm">En Yakın Hedef</span>
                      <span className="sp-chip">+{achievements.closest_target.xp_reward} XP</span>
                    </div>
                    <h3>
                      {achievements.closest_target.icon} {achievements.closest_target.title}
                    </h3>
                    <p>{achievements.closest_target.motivation_text}</p>
                    <div className="sp-mission-progress">
                      <div>
                        <span>
                          {achievements.closest_target.current_value}/
                          {achievements.closest_target.target_value}{' '}
                          {achievements.closest_target.unit}
                        </span>
                        <strong>%{achievements.closest_target.progress_percent}</strong>
                      </div>
                      <div className="sp-clean-bar">
                        <div
                          className="sp-clean-bar-fill"
                          style={{
                            width: `${Math.min(100, achievements.closest_target.progress_percent)}%`,
                            backgroundColor: 'var(--sp-warm)',
                          }}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      className="sp-btn sp-btn-secondary"
                      onClick={() => router.push('/ogrenci/basari-merkezi')}
                    >
                      Başarı Merkezinde Gör
                    </button>
                  </article>
                ) : null}
              </div>
            )}

            {!loading && !workspaceError && workspace ? (
              <div className="sp-weekly-route">
                <div className="sp-weekly-route-heading">
                  <div>
                    <span className="sp-eyebrow">Haftalık Çalışma Özeti</span>
                    <h3>Bu Haftaki İlerlemen</h3>
                  </div>
                </div>
                <div className="sp-weekly-route-grid">
                  {workspace.active_program ? (
                    <button
                      type="button"
                      className="sp-weekly-route-item sp-weekly-route-action"
                      onClick={() => switchMainTab('plan')}
                    >
                      <div>
                        <strong>Haftalık Plan</strong>
                        <span>
                          %{weeklyPlanPercent} / %{weeklyPlanTarget}
                        </span>
                      </div>
                      <div className="sp-clean-bar" style={{ margin: '10px 0 8px' }}>
                        <div
                          className="sp-clean-bar-fill"
                          style={{
                            width: `${Math.min(100, Math.round((weeklyPlanPercent / weeklyPlanTarget) * 100))}%`,
                            backgroundColor: 'var(--sp-accent)',
                          }}
                        />
                      </div>
                      <small className="sp-weekly-cta">
                        <span>Programa git</span>
                        <ArrowRight size={12} />
                      </small>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="sp-weekly-route-item sp-weekly-route-action"
                      onClick={() => router.push('/ogrenci/basari-merkezi')}
                    >
                      <div>
                        <strong>Çalışma Serisi</strong>
                        <span>🔥 {workspace.streak_days} Gün</span>
                      </div>
                      <div className="sp-clean-bar" style={{ margin: '10px 0 8px' }}>
                        <div
                          className="sp-clean-bar-fill"
                          style={{
                            width: `${Math.min(100, Math.round(((workspace.streak_days || 0) / 7) * 100))}%`,
                            backgroundColor: 'var(--sp-warm)',
                          }}
                        />
                      </div>
                      <small className="sp-weekly-cta">
                        <span>Toplam {workspace.total_focused_minutes} dk kayıtlı odak</span>
                        <ArrowRight size={12} />
                      </small>
                    </button>
                  )}

                  <button
                    type="button"
                    className="sp-weekly-route-item sp-weekly-route-action"
                    onClick={() =>
                      startFocus({
                        mode: 'pomodoro',
                        minutes: preferredFocusMinutes,
                        customTitle: `${preferredFocusMinutes} dk Pomodoro`,
                      })
                    }
                  >
                    <div>
                      <strong>Haftalık Odak</strong>
                      <span>
                        {weeklyFocusMinutes} / {weeklyFocusTarget} dk
                      </span>
                    </div>
                    <div className="sp-clean-bar" style={{ margin: '10px 0 8px' }}>
                      <div
                        className="sp-clean-bar-fill"
                        style={{
                          width: `${weeklyFocusPercent}%`,
                          backgroundColor: 'var(--sp-emerald)',
                        }}
                      />
                    </div>
                    <small className="sp-weekly-cta">
                      <span>{preferredFocusMinutes} dk odak başlat</span>
                      <ArrowRight size={12} />
                    </small>
                  </button>

                  <button
                    type="button"
                    className="sp-weekly-route-item sp-weekly-route-action"
                    onClick={() => switchMainTab('homework', nextAssignment?.id)}
                  >
                    <div>
                      <strong>Ödev Hazırlığı</strong>
                      <span>%{weeklyHomeworkPercent}</span>
                    </div>
                    <div className="sp-clean-bar" style={{ margin: '10px 0 8px' }}>
                      <div
                        className="sp-clean-bar-fill"
                        style={{
                          width: `${Math.min(100, weeklyHomeworkPercent)}%`,
                          backgroundColor: 'var(--sp-accent)',
                        }}
                      />
                    </div>
                    <small className="sp-weekly-cta">
                      <span>
                        {activeHwCount > 0
                          ? `${activeHwCount} aktif ödeve devam et`
                          : 'Tüm ödevlerin tamamlandı'}
                      </span>
                      <ArrowRight size={12} />
                    </small>
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        </div>
      ) : loading ? (
        <PageLoadingCard label="Çalışma ve odak alanı yükleniyor…" />
      ) : workspaceError ? (
        <div className="sp-card sp-empty-box">
          <p className="sp-inline-error">{workspaceError}</p>
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => loadWorkspace({ force: true })}>
            <RotateCcw size={15} /> Tekrar Dene
          </button>
        </div>
      ) : !workspace ? null : mainTab === 'homework' ? (
        <StudentHomeworkWorkspace
          assignments={workspace.assignments || workspace.manual_assignments || []}
          summary={workspace.assignments_summary}
          initialAssignmentId={urlAssignmentId}
          onSelectAssignmentId={(id) => switchMainTab('homework', id)}
          onAssignmentMutated={() => loadWorkspace({ force: true, silent: true })}
        />
      ) : !workspace.active_program ? (
        <section className="sp-card">
          <div className="sp-empty-box" style={{ padding: '36px 20px' }}>
            <ClipboardList size={34} />
            <h2 style={{ margin: '6px 0 0', fontSize: 18 }}>
              Bu Hafta İçin Yayınlanmış Program Yok
            </h2>
            <p style={{ maxWidth: 480, margin: '4px 0 10px' }}>
              Koçun haftalık gün bazlı çalışma programı oluşturduğunda ders blokların burada
              görünür. Şu an aktif ödevlerinden devam edebilir veya doğrudan odak başlatabilirsin.
            </p>
            <div className="sp-pill-bar" style={{ justifyContent: 'center' }}>
              {activeHwCount > 0 ? (
                <button
                  type="button"
                  className="sp-btn sp-btn-primary"
                  onClick={() => switchMainTab('homework', nextAssignment?.id)}
                >
                  <BookOpen size={15} />
                  <span>Koç Ödevlerime Git ({activeHwCount})</span>
                </button>
              ) : null}
              <button
                type="button"
                className="sp-btn sp-btn-secondary"
                onClick={() =>
                  startFocus({
                    mode: 'pomodoro',
                    minutes: preferredFocusMinutes,
                    customTitle: `${preferredFocusMinutes} dk Pomodoro`,
                  })
                }
              >
                <Flame size={15} />
                <span>{preferredFocusMinutes} dk Odak Başlat</span>
              </button>
            </div>
          </div>
        </section>
      ) : (
        <div className="sp-bento-grid">
          {/* Sol Ana Alan: Haftalık Program Blokları */}
          <section className="sp-card sp-col-8">
            {workspace.recent_programs.length > 1 ? (
              <div className="sp-pill-bar" style={{ marginBottom: 14 }}>
                {workspace.recent_programs.map((prog) => (
                  <button
                    key={prog.id}
                    type="button"
                    className="sp-pill"
                    data-active={
                      workspace.active_program?.id === prog.id ? '1' : '0'
                    }
                    onClick={() => setSelectedProgramId(prog.id)}
                  >
                    {prog.title || `${prog.week_start}`} (%{prog.completion_percent})
                  </button>
                ))}
              </div>
            ) : null}

            <>
              {workspace.active_program.coach_note ? (
                  <div
                    className="sp-row-card"
                    style={{
                      marginBottom: 14,
                      background: 'var(--sp-accent-soft)',
                      borderColor: 'transparent',
                    }}
                  >
                    <div className="sp-row-left">
                      <MessageSquareQuote size={20} color="var(--sp-accent)" />
                      <div className="sp-row-copy">
                        <strong>
                          Koçunun Haftalık Notu
                          {workspace.active_program.coach_name
                            ? ` (${workspace.active_program.coach_name})`
                            : ''}
                        </strong>
                        <span style={{ color: 'var(--sp-ink-2)' }}>
                          {workspace.active_program.coach_note}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : null}

                {/* Gün Seçici */}
                <div className="sp-pill-bar" style={{ marginBottom: 16 }}>
                  {workspace.active_program.days.map((day) => (
                    <button
                      key={day.id}
                      type="button"
                      className="sp-pill"
                      data-active={activeDay?.id === day.id ? '1' : '0'}
                      onClick={() => setSelectedDayId(day.id)}
                    >
                      {day.day_label}
                      {day.is_today ? ' (Bugün)' : ''} · %{day.completion_percent}
                    </button>
                  ))}
                </div>

                {activeDay ? (
                  <>
                    {activeDay.coach_note ? (
                      <p
                        style={{
                          margin: '0 0 12px',
                          fontSize: 13,
                          color: 'var(--sp-muted)',
                        }}
                      >
                        📌 Günün koç notu: {activeDay.coach_note}
                      </p>
                    ) : null}

                    {activeDay.is_off_day ? (
                      <div className="sp-empty-box">
                        <p>Koçun bu günü dinlenme / izin günü olarak işaretlemiş. 🌿</p>
                      </div>
                    ) : activeDay.blocks.length === 0 ? (
                      <div className="sp-empty-box">
                        <p>Bu gün için görev bloğu bulunmuyor.</p>
                      </div>
                    ) : (
                      <div className="sp-stack">
                        {activeDay.blocks.map((block) => (
                          <div key={block.id} className="sp-row-card">
                            <div className="sp-row-left">
                              <button
                                type="button"
                                className="sp-icon-btn"
                                disabled={busyBlockId === block.id}
                                onClick={() => handleToggleBlock(block)}
                              >
                                {block.is_completed ? (
                                  <CheckCircle2 size={18} color="var(--sp-emerald)" />
                                ) : (
                                  <Circle size={18} />
                                )}
                              </button>
                              <div className="sp-row-copy">
                                <strong
                                  style={{
                                    textDecoration: block.is_completed
                                      ? 'line-through'
                                      : 'none',
                                    opacity: block.is_completed ? 0.65 : 1,
                                  }}
                                >
                                  <span
                                    className="sp-dot"
                                    style={{
                                      backgroundColor: block.color,
                                      marginRight: 7,
                                      verticalAlign: -1,
                                    }}
                                  />
                                  {block.subject}
                                  {block.topic ? ` — ${block.topic}` : ''}
                                </strong>
                                <span>
                                  {block.task_type_label} · Hedef {block.duration_minutes} dk
                                  {block.question_count
                                    ? ` · ${block.question_count} soru`
                                    : ''}
                                  {block.resource_name
                                    ? ` · ${block.resource_name}`
                                    : ''}
                                  {block.page_range ? ` (s. ${block.page_range})` : ''}
                                </span>
                                {block.description ? (
                                  <span style={{ marginTop: 2 }}>{block.description}</span>
                                ) : null}
                              </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              {block.actual_duration ? (
                                <span className="sp-chip sp-chip-emerald">
                                  {block.actual_duration} dk çalışıldı
                                </span>
                              ) : null}
                              {!block.is_completed ? (
                                <button
                                  type="button"
                                  className="sp-btn sp-btn-primary sp-btn-sm"
                                  onClick={() => startFocus({ block, mode: 'pomodoro' })}
                                >
                                  <Play size={13} />
                                  <span>Odak Başlat</span>
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : null}
              </>
          </section>

          {/* Sağ Sütun: Gün Sonu 30 Saniye Check-in */}
          <div className="sp-col-4 sp-stack" style={{ gap: 16 }}>
            {activeDay ? (
              <section className="sp-card">
                <div className="sp-card-header">
                  <div>
                    <span className="sp-eyebrow">Koçuna Anında Düşer</span>
                    <h2>30 Saniye Gün Sonu Check-in</h2>
                  </div>
                </div>

                <form onSubmit={handleFeedbackSubmit} className="sp-stack">
                  <div className="sp-field">
                    <span>Bugünkü görevlerde zorlandın mı?</span>
                    <div className="sp-pill-bar">
                      {[
                        { code: 'KOLAY', label: '😌 Rahattı' },
                        { code: 'ORTA', label: '👍 Dengeliydi' },
                        { code: 'ZOR', label: '🔥 Zorlandım' },
                      ].map((opt) => (
                        <button
                          key={opt.code}
                          type="button"
                          className="sp-pill"
                          data-active={fbDifficulty === opt.code ? '1' : '0'}
                          onClick={() => setFbDifficulty(opt.code)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="sp-field">
                    <span>Planlanan süre yeterli geldi mi?</span>
                    <div className="sp-pill-bar">
                      <button
                        type="button"
                        className="sp-pill"
                        data-active={fbTimeSufficient ? '1' : '0'}
                        onClick={() => setFbTimeSufficient(true)}
                      >
                        Evet, yetti
                      </button>
                      <button
                        type="button"
                        className="sp-pill"
                        data-active={!fbTimeSufficient ? '1' : '0'}
                        onClick={() => setFbTimeSufficient(false)}
                      >
                        Hayır, yetişmedi
                      </button>
                    </div>
                  </div>

                  <label className="sp-field">
                    <span>Takıldığın / anlamadığın konu (opsiyonel)</span>
                    <input
                      type="text"
                      value={fbUnclearTopic}
                      onChange={(e) => setFbUnclearTopic(e.target.value)}
                      placeholder="Örn: Türev artan-azalan aralıklar"
                    />
                  </label>

                  <label className="sp-field">
                    <span>Koçuna kısa not</span>
                    <textarea
                      rows={2}
                      value={fbNote}
                      onChange={(e) => setFbNote(e.target.value)}
                      placeholder="Günün nasıl geçti?"
                    />
                  </label>

                  {fbSavedBanner ? (
                    <span className="sp-chip sp-chip-emerald">
                      ✓ Geri bildirimin koçunun ekranına iletildi.
                    </span>
                  ) : null}

                  <button
                    type="submit"
                    className="sp-btn sp-btn-primary"
                    disabled={fbSaving}
                  >
                    <Send size={15} />
                    <span>{fbSaving ? 'Gönderiliyor…' : 'Check-in Kaydet'}</span>
                  </button>
                </form>
              </section>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}

export default function StudentStudyAndFocusPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Çalışma ve odak alanı yükleniyor…" />}>
      <StudentStudyAndFocusInner />
    </Suspense>
  );
}
