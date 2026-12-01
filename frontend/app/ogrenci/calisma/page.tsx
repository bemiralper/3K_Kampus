'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Circle,
  ClipboardList,
  Flame,
  Gauge,
  MessageSquareQuote,
  Play,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Timer,
  Trophy,
} from 'lucide-react';
import {
  studentPortalApi,
  type StudyBlockItem,
  type StudyDayItem,
  type StudentAchievementsResponse,
  type StudyWorkspaceResponse,
} from '@/lib/student-portal-api';
import { useStudentPortal } from '@/lib/student-portal-context';
import StudentHomeworkWorkspace from '@/components/student/StudentHomeworkWorkspace';
import StudentAchievementsArena from '@/components/student/StudentAchievementsArena';

const GAMIFICATION_V2_ENABLED =
  process.env.NEXT_PUBLIC_STUDENT_GAMIFICATION_V2 !== 'false';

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

  type DevelopmentTab = 'today' | 'plan' | 'progress' | 'league';
  const rawTab = searchParams.get('tab');
  const urlTab: DevelopmentTab =
    rawTab === 'odevler' || rawTab === 'plan'
      ? 'plan'
      : rawTab === 'rozetler' || rawTab === 'ilerleme'
        ? 'progress'
        : rawTab === 'lig'
          ? 'league'
          : GAMIFICATION_V2_ENABLED
            ? 'today'
            : 'plan';
  const urlAssignmentId = searchParams.get('assignment')
    ? Number(searchParams.get('assignment'))
    : null;

  const [mainTab, setMainTab] = useState<DevelopmentTab>(urlTab);
  const [planView, setPlanView] = useState<'program' | 'homework'>(
    rawTab === 'odevler' ? 'homework' : 'program',
  );
  const [workspace, setWorkspace] = useState<StudyWorkspaceResponse | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [achievements, setAchievements] = useState<StudentAchievementsResponse | null>(null);
  const [achievementsLoading, setAchievementsLoading] = useState(false);
  const [achievementsError, setAchievementsError] = useState<string | null>(null);
  const [addingPreset, setAddingPreset] = useState(false);
  const [newPresetVal, setNewPresetVal] = useState('');
  const [selectedProgramId, setSelectedProgramId] = useState<number | undefined>(undefined);
  const [selectedDayId, setSelectedDayId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyBlockId, setBusyBlockId] = useState<number | null>(null);

  // DailyFeedback state
  const [fbDifficulty, setFbDifficulty] = useState<string>('ORTA');
  const [fbTimeSufficient, setFbTimeSufficient] = useState<boolean>(true);
  const [fbUnclearTopic, setFbUnclearTopic] = useState<string>('');
  const [fbNote, setFbNote] = useState<string>('');
  const [fbSaving, setFbSaving] = useState(false);
  const [fbSavedBanner, setFbSavedBanner] = useState(false);

  useEffect(() => {
    setMainTab(urlTab);
    if (rawTab === 'odevler') {
      setPlanView('homework');
    } else if (rawTab === 'plan' || rawTab === null) {
      setPlanView('program');
    }
  }, [rawTab, urlTab]);

  const switchMainTab = (
    nextTab: DevelopmentTab,
    assignmentId?: number,
    nextPlanView?: 'program' | 'homework',
  ) => {
    setMainTab(nextTab);
    if (nextTab === 'plan' && nextPlanView) setPlanView(nextPlanView);
    const qs = new URLSearchParams(searchParams.toString());
    if (nextTab === 'plan') {
      qs.set('tab', nextPlanView === 'homework' ? 'odevler' : 'plan');
      if (assignmentId) qs.set('assignment', String(assignmentId));
      else if (nextPlanView !== 'homework') qs.delete('assignment');
    } else if (nextTab === 'progress') {
      qs.set('tab', 'ilerleme');
      qs.delete('assignment');
    } else if (nextTab === 'league') {
      qs.set('tab', 'lig');
      qs.delete('assignment');
    } else {
      qs.delete('tab');
      qs.delete('assignment');
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    router.replace(`/ogrenci/calisma${suffix}`, { scroll: false });
  };

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setWorkspaceError(null);
    try {
      const res = await studentPortalApi.studyWorkspace(selectedProgramId);
      setWorkspace(res);
      if (res.active_program && res.active_program.days.length > 0) {
        const keep = res.active_program.days.find((d) => d.id === selectedDayId);
        const todayDay = res.active_program.days.find((d) => d.is_today);
        const chosen = keep || todayDay || res.active_program.days[0];
        setSelectedDayId(chosen.id);
      }
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : 'Çalışma alanı şu anda yüklenemedi.',
      );
    } finally {
      setLoading(false);
    }
  }, [selectedDayId, selectedProgramId]);

  const loadAchievements = useCallback(async () => {
    setAchievementsLoading(true);
    setAchievementsError(null);
    try {
      setAchievements(await studentPortalApi.achievements());
    } catch (err) {
      setAchievementsError(
        err instanceof Error ? err.message : 'Gelişim verileri şu anda yüklenemedi.',
      );
    } finally {
      setAchievementsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace, studyRefreshNonce]);

  useEffect(() => {
    if (mainTab === 'today') loadAchievements();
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
    setBusyBlockId(block.id);
    try {
      const res = await studentPortalApi.completeStudyBlock(block.id, {
        is_completed: !block.is_completed,
      });
      if (res.new_badges?.length) {
        pushCelebrationBadges(res.new_badges);
      }
      await loadWorkspace();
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
      await loadWorkspace();
    } finally {
      setFbSaving(false);
    }
  };

  const activeHwCount =
    workspace?.assignments_summary?.active_count ??
    (workspace?.assignments || []).filter((a) => !a.is_completed).length;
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
    Math.min(workspace?.active_program?.total_planned_minutes || 75, 300),
  );
  const weeklyHomeworkPercent = workspace?.assignments_summary?.active_ready_percent || 0;

  return (
    <>
      <div className="sp-card sp-development-header">
        <div className="sp-card-header" style={{ flexWrap: 'wrap' }}>
          <div>
            <span className="sp-eyebrow">Kişisel çalışma ve gelişim alanın</span>
            <h1 style={{ margin: '4px 0 0', fontSize: 22 }}>
              Gelişim Merkezi
            </h1>
            <p className="sp-development-intro">
              Bugünkü adımını seç, planını uygula ve ilerlemeni anlaşılır biçimde takip et.
            </p>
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
                  <span>{mins} dk Odak</span>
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
                    width: 96,
                    padding: '6px 9px',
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
                <Plus size={14} /> Süre Oluştur
              </button>
            )}
          </div>
        </div>

        <div
          className="sp-development-tabs"
          role="tablist"
          aria-label="Gelişim Merkezi bölümleri"
          data-legacy={GAMIFICATION_V2_ENABLED ? '0' : '1'}
          style={{
            paddingTop: 4,
            borderTop: '1px solid var(--sp-border)',
            marginTop: 4,
          }}
        >
          {GAMIFICATION_V2_ENABLED ? (
            <>
              <button
                type="button"
                className="sp-development-tab"
                role="tab"
                aria-selected={mainTab === 'today'}
                data-active={mainTab === 'today' ? '1' : '0'}
                onClick={() => switchMainTab('today')}
              >
                <Sparkles size={16} />
                Bugün
              </button>
              <button
                type="button"
                className="sp-development-tab"
                role="tab"
                aria-selected={mainTab === 'plan'}
                data-active={mainTab === 'plan' ? '1' : '0'}
                onClick={() => switchMainTab('plan', undefined, planView)}
              >
                <ClipboardList size={16} />
                Plan &amp; Ödevler
                {activeHwCount > 0 ? ` (${activeHwCount} Aktif)` : ''}
              </button>
              <button
                type="button"
                className="sp-development-tab"
                role="tab"
                aria-selected={mainTab === 'progress'}
                data-active={mainTab === 'progress' ? '1' : '0'}
                onClick={() => switchMainTab('progress')}
              >
                <Gauge size={16} />
                İlerlemem
                {identity?.gamification
                  ? ` (${identity.gamification.unlocked_count}/${identity.gamification.total_count})`
                  : ''}
              </button>
              <button
                type="button"
                className="sp-development-tab"
                role="tab"
                aria-selected={mainTab === 'league'}
                data-active={mainTab === 'league' ? '1' : '0'}
                onClick={() => switchMainTab('league')}
              >
                <Trophy size={16} />
                Odak Ligi
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="sp-development-tab"
                role="tab"
                aria-selected={mainTab === 'plan' && planView === 'program'}
                data-active={mainTab === 'plan' && planView === 'program' ? '1' : '0'}
                onClick={() => switchMainTab('plan', undefined, 'program')}
              >
                <ClipboardList size={16} /> Haftalık Plan
              </button>
              <button
                type="button"
                className="sp-development-tab"
                role="tab"
                aria-selected={mainTab === 'plan' && planView === 'homework'}
                data-active={mainTab === 'plan' && planView === 'homework' ? '1' : '0'}
                onClick={() => switchMainTab('plan', undefined, 'homework')}
              >
                <BookOpen size={16} /> Koç Ödevlerim
              </button>
              <button
                type="button"
                className="sp-development-tab"
                role="tab"
                aria-selected={mainTab === 'progress'}
                data-active={mainTab === 'progress' ? '1' : '0'}
                onClick={() => switchMainTab('progress')}
              >
                <Award size={16} /> Rozetler, Seviye &amp; Lig
              </button>
            </>
          )}
        </div>

        {mainTab === 'plan' && workspace ? (
          <div className="sp-kpi-grid" style={{ marginTop: 14 }}>
            <div className="sp-kpi-box">
              <span>Aktif Seri</span>
              <strong>🔥 {workspace.streak_days} Gün</strong>
              <small>Aralıksız çalışma serisi</small>
            </div>
            <div className="sp-kpi-box">
              <span>Haftalık Tamamlama</span>
              <strong>
                %{workspace.active_program ? workspace.active_program.completion_percent : 0}
              </strong>
              <small>
                {workspace.active_program
                  ? `${workspace.active_program.total_questions} hedef soru`
                  : 'Aktif program bekleniyor'}
              </small>
            </div>
            <div className="sp-kpi-box">
              <span>Toplam Odak Süresi</span>
              <strong>{workspace.total_focused_minutes} dk</strong>
              <small>Plan + ödev kayıtlı çalışma</small>
            </div>
            <div className="sp-kpi-box">
              <span>Haftalık Başarı</span>
              <strong>🏅 {workspace.badges.length}</strong>
              <small>Bu çalışma planından gelen eski başarı kayıtları</small>
            </div>
          </div>
        ) : null}
      </div>

      {GAMIFICATION_V2_ENABLED && mainTab === 'plan' ? (
        <div className="sp-plan-switcher" aria-label="Plan ve ödev görünümü">
          <button
            type="button"
            className="sp-pill"
            data-active={planView === 'program' ? '1' : '0'}
            onClick={() => switchMainTab('plan', undefined, 'program')}
          >
            <ClipboardList size={14} /> Haftalık Plan
          </button>
          <button
            type="button"
            className="sp-pill"
            data-active={planView === 'homework' ? '1' : '0'}
            onClick={() => switchMainTab('plan', undefined, 'homework')}
          >
            <BookOpen size={14} /> Koç Ödevlerim
            {activeHwCount > 0 ? ` (${activeHwCount})` : ''}
          </button>
        </div>
      ) : null}

      {mainTab === 'progress' ? (
        <StudentAchievementsArena mode={GAMIFICATION_V2_ENABLED ? 'progress' : 'all'} />
      ) : mainTab === 'league' ? (
        <StudentAchievementsArena mode="league" />
      ) : mainTab === 'today' ? (
        <div className="sp-today-layout" role="tabpanel">
          <section className="sp-card">
            <div className="sp-card-header">
              <div>
                <span className="sp-eyebrow">En fazla üç anlamlı adım</span>
                <h2>Bugünün görevleri</h2>
              </div>
              <span className="sp-chip">Verilerinden türetildi</span>
            </div>

            {loading ? (
              <div className="sp-skeleton" style={{ height: 260 }} />
            ) : workspaceError ? (
              <div className="sp-empty-box">
                <p className="sp-inline-error">{workspaceError}</p>
                <button type="button" className="sp-btn sp-btn-primary" onClick={loadWorkspace}>
                  <RotateCcw size={15} /> Tekrar Dene
                </button>
              </div>
            ) : (
              <div className="sp-mission-grid">
                {nextRequiredBlock || nextAssignment ? (
                  <article className="sp-mission-card">
                    <span className="sp-chip sp-chip-accent">Öncelikli</span>
                    <h3>
                      {nextRequiredBlock
                        ? `${nextRequiredBlock.subject}${nextRequiredBlock.topic ? ` — ${nextRequiredBlock.topic}` : ''}`
                        : nextAssignment?.title}
                    </h3>
                    <p>
                      {nextRequiredBlock
                        ? 'Bugünkü çalışma planında tamamlanmayı bekleyen ilk görev.'
                        : 'Koçunun atadığı aktif ödevler içinde sıradaki çalışma.'}
                    </p>
                    <div className="sp-mission-meta">
                      {nextRequiredBlock ? (
                        <span>
                          {todayDay?.completed_block_count || 0}/{todayDay?.total_block_count || 0}{' '}
                          plan görevi
                        </span>
                      ) : (
                        <span>
                          {nextAssignment?.ready_task_count}/{nextAssignment?.task_count} test hazır
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="sp-btn sp-btn-primary"
                      onClick={() =>
                        nextRequiredBlock
                          ? startFocus({ block: nextRequiredBlock, mode: 'pomodoro' })
                          : switchMainTab('plan', nextAssignment?.id, 'homework')
                      }
                    >
                      <Play size={14} />
                      {nextRequiredBlock ? 'Odak Başlat' : 'Ödevi Aç'}
                    </button>
                  </article>
                ) : null}

                <article className="sp-mission-card">
                  <span className="sp-chip sp-chip-emerald">Günlük alışkanlık</span>
                  <h3>25 dakika kesintisiz odak</h3>
                  <p>Kısa ve düzenli bir odak turuyla çalışma ritmini koru.</p>
                  <div className="sp-mission-meta">
                    <span>Bu görev için kalıcı tamamlanma verisi tutulmuyor.</span>
                  </div>
                  <button
                    type="button"
                    className="sp-btn sp-btn-secondary"
                    onClick={() =>
                      startFocus({
                        mode: 'pomodoro',
                        minutes: 25,
                        customTitle: '25 dk Günlük Odak',
                      })
                    }
                  >
                    <Timer size={14} /> 25 dk Başlat
                  </button>
                </article>

                {achievementsLoading ? (
                  <div className="sp-skeleton" style={{ minHeight: 220 }} />
                ) : achievementsError ? (
                  <article className="sp-mission-card">
                    <span className="sp-chip sp-chip-warm">Gelişim hedefi</span>
                    <h3>Hedef yüklenemedi</h3>
                    <p>{achievementsError}</p>
                    <button
                      type="button"
                      className="sp-btn sp-btn-secondary"
                      onClick={loadAchievements}
                    >
                      <RotateCcw size={14} /> Tekrar Dene
                    </button>
                  </article>
                ) : achievements?.closest_target ? (
                  <article className="sp-mission-card">
                    <span className="sp-chip sp-chip-warm">En yakın gelişim hedefi</span>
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
                      <progress
                        max={100}
                        value={achievements.closest_target.progress_percent}
                        aria-label={`${achievements.closest_target.title} ilerlemesi`}
                      />
                    </div>
                    <span className="sp-mission-reward">
                      Gerçek ödül: +{achievements.closest_target.xp_reward} XP
                    </span>
                    <button
                      type="button"
                      className="sp-btn sp-btn-secondary"
                      onClick={() => switchMainTab('progress')}
                    >
                      Hedefi İncele
                    </button>
                  </article>
                ) : null}
              </div>
            )}

            {!loading && !workspaceError && workspace ? (
              <div className="sp-weekly-route">
                <div className="sp-weekly-route-heading">
                  <div>
                    <span className="sp-eyebrow">Yüküne göre haftalık rota</span>
                    <h3>Bu haftayı nasıl tamamlayacaksın?</h3>
                  </div>
                  <span className="sp-chip">Takip hedefi · Ek XP vaadi yok</span>
                </div>
                <div className="sp-weekly-route-grid">
                  <div className="sp-weekly-route-item">
                    <div>
                      <strong>Plan disiplini</strong>
                      <span>
                        %{weeklyPlanPercent} / %{weeklyPlanTarget}
                      </span>
                    </div>
                    <progress
                      max={weeklyPlanTarget}
                      value={Math.min(weeklyPlanPercent, weeklyPlanTarget)}
                      aria-label="Haftalık plan disiplini"
                    />
                    <small>
                      {workspace.active_program
                        ? 'Koçunun bu haftaya verdiği gerçek plan üzerinden hesaplanır.'
                        : 'Aktif plan yayınlandığında hedef otomatik oluşur.'}
                    </small>
                  </div>
                  <div className="sp-weekly-route-item">
                    <div>
                      <strong>Kayıtlı odak</strong>
                      <span>
                        {weeklyFocusMinutes} / {weeklyFocusTarget} dk
                      </span>
                    </div>
                    <progress
                      max={weeklyFocusTarget}
                      value={Math.min(weeklyFocusMinutes, weeklyFocusTarget)}
                      aria-label="Haftalık kayıtlı odak hedefi"
                    />
                    <small>
                      Hedef, haftalık plan sürene göre 75–300 dakika arasında ölçeklenir.
                    </small>
                  </div>
                  <div className="sp-weekly-route-item">
                    <div>
                      <strong>Ödev hazırlığı</strong>
                      <span>%{weeklyHomeworkPercent}</span>
                    </div>
                    <progress
                      max={100}
                      value={Math.min(weeklyHomeworkPercent, 100)}
                      aria-label="Aktif ödev hazırlık oranı"
                    />
                    <small>
                      Yalnızca koçunun verdiği aktif ödevlerdeki hazır testler sayılır.
                    </small>
                  </div>
                </div>
              </div>
            ) : null}
          </section>
        </div>
      ) : loading ? (
        <div className="sp-skeleton" style={{ height: 320 }} />
      ) : workspaceError ? (
        <div className="sp-card sp-empty-box">
          <p className="sp-inline-error">{workspaceError}</p>
          <button type="button" className="sp-btn sp-btn-primary" onClick={loadWorkspace}>
            <RotateCcw size={15} /> Tekrar Dene
          </button>
        </div>
      ) : !workspace ? null : planView === 'homework' ? (
        <StudentHomeworkWorkspace
          assignments={workspace.assignments || workspace.manual_assignments || []}
          summary={workspace.assignments_summary}
          initialAssignmentId={urlAssignmentId}
          onSelectAssignmentId={(id) => switchMainTab('plan', id, 'homework')}
          onAssignmentMutated={loadWorkspace}
        />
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

            {!workspace.active_program ? (
              <div className="sp-empty-box">
                <ClipboardList size={32} />
                <p>
                  Koçun henüz aktif bir haftalık çalışma programı yayınlamamış. Üstteki
                  Pomodoro butonlarıyla serbest çalışma başlatabilir veya{' '}
                  <button
                    type="button"
                    className="sp-btn sp-btn-ghost sp-btn-sm"
                    onClick={() => switchMainTab('plan', undefined, 'homework')}
                    style={{ display: 'inline-flex', verticalAlign: 'middle' }}
                  >
                    Koç Ödevlerim
                  </button>{' '}
                  sekmesinden ödev içeriklerine geçebilirsin.
                </p>
              </div>
            ) : (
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
            )}
          </section>

          {/* Sağ Sütun: Gün Sonu 30 Saniye Check-in & Rozetler */}
          <div className="sp-col-4 sp-stack" style={{ gap: 18 }}>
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

            {/* Aktif Ödevler Hızlı Köprüsü */}
            {activeHwCount > 0 ? (
              <section className="sp-card">
                <div className="sp-card-header">
                  <div>
                    <span className="sp-eyebrow">Kaynak & Test Takibi</span>
                    <h2>Koç Ödevlerim ({activeHwCount})</h2>
                  </div>
                  <button
                    type="button"
                    className="sp-btn sp-btn-secondary sp-btn-sm"
                    onClick={() => switchMainTab('plan', undefined, 'homework')}
                  >
                    İçerikleri Aç
                  </button>
                </div>
                <div className="sp-stack">
                  {(workspace.assignments || []).slice(0, 3).map((hw) => (
                    <button
                      key={hw.id}
                      type="button"
                      className="sp-row-card"
                      onClick={() => switchMainTab('plan', hw.id, 'homework')}
                      style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
                    >
                      <div className="sp-row-copy">
                        <strong>
                          <span
                            className="sp-dot"
                            style={{
                              backgroundColor: hw.color,
                              marginRight: 7,
                              verticalAlign: -1,
                            }}
                          />
                          {hw.title}
                        </strong>
                        <span>
                          {hw.ready_task_count}/{hw.task_count} test hazır
                          {hw.due_date ? ` · Kontrol: ${hw.due_date}` : ''}
                        </span>
                      </div>
                      <span className="sp-chip">{hw.status_label}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Eski haftalık program başarıları, kalıcı katalog rozetlerinden ayrıdır. */}
            <section className="sp-card">
              <div className="sp-card-header">
                <div>
                  <span className="sp-eyebrow">Haftalık plan kayıtları</span>
                  <h2>Haftalık Başarılarım</h2>
                </div>
                <button
                  type="button"
                  className="sp-btn sp-btn-secondary sp-btn-sm"
                  onClick={() => switchMainTab('progress')}
                >
                  Kalıcı Rozetleri Gör
                </button>
              </div>

              {workspace.badges.length === 0 ? (
                <div className="sp-empty-box" style={{ padding: '18px 10px' }}>
                  <Award size={26} />
                  <p>
                    Bu çalışma planına ait haftalık başarı kaydı henüz oluşmadı. Kalıcı
                    katalog rozetlerini İlerlemem sekmesinden takip edebilirsin.
                  </p>
                </div>
              ) : (
                <div className="sp-stack">
                  {workspace.badges.slice(0, 8).map((b) => (
                    <div key={b.id} className="sp-row-card">
                      <div className="sp-row-left">
                        <span style={{ fontSize: 22 }}>{b.icon}</span>
                        <div className="sp-row-copy">
                          <strong>{b.title}</strong>
                          <span>{b.description}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}

export default function StudentStudyAndFocusPage() {
  return (
    <Suspense fallback={<div className="sp-skeleton" style={{ height: 340 }} />}>
      <StudentStudyAndFocusInner />
    </Suspense>
  );
}
