'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { clearContextGate } from '@/lib/post-login-routing';
import {
  clearPortalCache,
  FOCUS_STORAGE_KEY,
  invalidatePortalCache,
  setPortalCacheData,
  setPortalCacheScope,
} from '@/lib/student-portal-cache';
import {
  studentPortalApi,
  type BadgeItem,
  type CourseNoteItem,
  type LivingHomeResponse,
  type StudentHomeworkTask,
  type StudentIdentityPayload,
  type StudyBlockItem,
} from '@/lib/student-portal-api';

export interface ActiveFocusSession {
  mode: 'pomodoro' | 'stopwatch';
  block: StudyBlockItem | null;
  homeworkTask: StudentHomeworkTask | null;
  customTitle?: string;
  targetSeconds: number;
  elapsedSeconds: number;
  running: boolean;
  minimized: boolean;
  startedAtMs: number;
  accumulatedSeconds: number;
  completedAlertPending?: boolean;
}

const FOCUS_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function computeElapsedSeconds(session: ActiveFocusSession, nowMs: number): number {
  if (!session.running) return Math.max(0, session.accumulatedSeconds);
  const deltaSec = Math.max(0, Math.floor((nowMs - session.startedAtMs) / 1000));
  const raw = Math.max(0, session.accumulatedSeconds + deltaSec);
  if (session.mode === 'pomodoro') {
    return Math.min(session.targetSeconds, raw);
  }
  return raw;
}

function readPersistedFocus(studentId: number): ActiveFocusSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(FOCUS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      studentId?: number;
      savedAtMs?: number;
      session?: ActiveFocusSession;
    };
    if (
      !parsed ||
      parsed.studentId !== studentId ||
      !parsed.session ||
      typeof parsed.savedAtMs !== 'number' ||
      Date.now() - parsed.savedAtMs > FOCUS_MAX_AGE_MS
    ) {
      window.localStorage.removeItem(FOCUS_STORAGE_KEY);
      return null;
    }
    const s = parsed.session;
    const nowMs = Date.now();
    const elapsed = computeElapsedSeconds(s, nowMs);
    const finishedPomodoro = s.mode === 'pomodoro' && elapsed >= s.targetSeconds;
    return {
      ...s,
      elapsedSeconds: elapsed,
      accumulatedSeconds: finishedPomodoro ? s.targetSeconds : s.accumulatedSeconds,
      running: finishedPomodoro ? false : s.running,
      minimized: finishedPomodoro ? false : s.minimized,
      completedAlertPending: finishedPomodoro ? true : false,
    };
  } catch {
    return null;
  }
}

function writePersistedFocus(studentId: number | null, session: ActiveFocusSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!studentId || !session) {
      window.localStorage.removeItem(FOCUS_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(
      FOCUS_STORAGE_KEY,
      JSON.stringify({
        studentId,
        savedAtMs: Date.now(),
        session,
      }),
    );
  } catch {
    /* ignore quota/private mode */
  }
}

export interface PwaInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface StudentPortalContextValue {
  identity: StudentIdentityPayload | null;
  loading: boolean;
  error: string | null;
  resolvedTheme: 'light' | 'dark';
  themePref: 'light' | 'dark' | 'system';
  setThemePref: (next: 'light' | 'dark' | 'system') => Promise<void>;
  showExamCountdown: boolean;
  setShowExamCountdown: (visible: boolean) => Promise<void>;
  setDefaultFocusMinutes: (mins: number) => Promise<void>;
  setFocusPresets: (presets: number[], defaultMinutes?: number) => Promise<void>;
  extendActiveFocus: (extraMinutes: number) => void;
  acknowledgeFocusAlert: () => void;
  refreshIdentity: () => Promise<void>;
  applyUpdatedIdentity: (next: StudentIdentityPayload) => void;

  // Global Focus Session (Pomodoro / Stopwatch)
  focusSession: ActiveFocusSession | null;
  startFocus: (opts?: {
    block?: StudyBlockItem | null;
    homeworkTask?: StudentHomeworkTask | null;
    mode?: 'pomodoro' | 'stopwatch';
    minutes?: number;
    customTitle?: string;
  }) => void;
  toggleFocusRunning: () => void;
  setFocusMinimized: (minimized: boolean) => void;
  cancelFocus: () => void;
  finishFocusAndSave: (markBlockComplete?: boolean) => Promise<{
    savedMinutes: number;
    newBadges: BadgeItem[];
  }>;

  // Earned badge celebration toast
  celebrationBadges: BadgeItem[];
  dismissCelebration: () => void;
  pushCelebrationBadges: (badges: BadgeItem[]) => void;

  // Split-View PDF / Image Note Viewer (Tablet & PC dock + Mobile sheet)
  splitNote: CourseNoteItem | null;
  openSplitNote: (note: CourseNoteItem) => void;
  closeSplitNote: () => void;

  // Cmd+K / Ctrl+K Command Palette
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;

  // Counters refreshed from pages
  unreadCoachCount: number;
  unreadAnnouncementCount: number;
  setPortalCounters: (c: { unreadCoach?: number; unreadAnnouncements?: number }) => void;
  studyRefreshNonce: number;
  bumpStudyRefresh: () => void;
  consumePrefetchedHome: () => Promise<LivingHomeResponse | null> | null;
  isOnline: boolean;
  pwaInstallPrompt: PwaInstallPromptEvent | null;
  triggerPwaInstall: () => Promise<boolean>;
}

const StudentPortalContext = createContext<StudentPortalContextValue | null>(null);

const THEME_STORAGE_KEY = '3k_sp_theme';
const COUNTDOWN_STORAGE_KEY = '3k_sp_show_countdown';

export function StudentPortalProvider({ children }: { children: ReactNode }) {
  const [identity, setIdentity] = useState<StudentIdentityPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [themePref, setThemePrefState] = useState<'light' | 'dark' | 'system'>('light');
  const [showExamCountdown, setShowExamCountdownState] = useState<boolean>(true);
  const [systemDark, setSystemDark] = useState(false);

  const [focusSession, setFocusSession] = useState<ActiveFocusSession | null>(null);
  const [celebrationBadges, setCelebrationBadges] = useState<BadgeItem[]>([]);
  const [splitNote, setSplitNote] = useState<CourseNoteItem | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [unreadCoachCount, setUnreadCoachCount] = useState(0);
  const [unreadAnnouncementCount, setUnreadAnnouncementCount] = useState(0);
  const [studyRefreshNonce, setStudyRefreshNonce] = useState(0);
  const [isOnline, setIsOnline] = useState(true);
  const [pwaInstallPrompt, setPwaInstallPrompt] = useState<PwaInstallPromptEvent | null>(null);
  const bootstrapInFlightRef = useRef<Promise<StudentIdentityPayload> | null>(null);
  const prefetchedHomeRef = useRef<Promise<LivingHomeResponse | null> | null>(null);
  const restoredFocusForStudentRef = useRef<number | null>(null);

  useEffect(() => {
    clearContextGate();
    if (typeof window === 'undefined') return;
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') {
      setThemePrefState(saved);
    }
    const savedCountdown = window.localStorage.getItem(COUNTDOWN_STORAGE_KEY);
    if (savedCountdown === '0' || savedCountdown === '1') {
      setShowExamCountdownState(savedCountdown === '1');
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(mq.matches);
    const handler = (ev: MediaQueryListEvent) => setSystemDark(ev.matches);
    mq.addEventListener('change', handler);

    setIsOnline(window.navigator.onLine !== false);
    const onOnline = () => {
      setIsOnline(true);
      invalidatePortalCache();
      setStudyRefreshNonce((n) => n + 1);
    };
    const onOffline = () => setIsOnline(false);
    const onBeforeInstall = (ev: Event) => {
      ev.preventDefault();
      setPwaInstallPrompt(ev as PwaInstallPromptEvent);
    };
    const onAppInstalled = () => setPwaInstallPrompt(null);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      mq.removeEventListener('change', handler);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const refreshIdentity = useCallback(async () => {
    setError(null);
    let promise = bootstrapInFlightRef.current;
    if (!promise) {
      promise = studentPortalApi.bootstrap();
      bootstrapInFlightRef.current = promise;
    }
    try {
      const data = await promise;
      setPortalCacheScope(data.student.id);
      setIdentity(data);
      const serverTheme = data.preferences?.theme;
      if (serverTheme === 'light' || serverTheme === 'dark' || serverTheme === 'system') {
        setThemePrefState(serverTheme);
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(THEME_STORAGE_KEY, serverTheme);
        }
      }
      if (typeof data.preferences?.show_exam_countdown === 'boolean') {
        setShowExamCountdownState(data.preferences.show_exam_countdown);
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(
            COUNTDOWN_STORAGE_KEY,
            data.preferences.show_exam_countdown ? '1' : '0',
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Öğrenci portalı yüklenemedi.');
    } finally {
      if (bootstrapInFlightRef.current === promise) {
        bootstrapInFlightRef.current = null;
      }
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      (window.location.pathname === '/ogrenci' || window.location.pathname === '/ogrenci/') &&
      !prefetchedHomeRef.current
    ) {
      prefetchedHomeRef.current = studentPortalApi
        .home()
        .then((homeData) => {
          setPortalCacheData('home', homeData);
          return homeData;
        })
        .catch(() => null);
    }
    refreshIdentity();
  }, [refreshIdentity]);

  // Global Cmd+K / Ctrl+K listener
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        if (!identity?.must_change_password) {
          setPaletteOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [identity?.must_change_password]);

  // Restore persisted focus session once student identity is resolved
  useEffect(() => {
    const sid = identity?.student?.id ?? null;
    if (!sid || restoredFocusForStudentRef.current === sid) return;
    restoredFocusForStudentRef.current = sid;
    const restored = readPersistedFocus(sid);
    if (restored) {
      setFocusSession((prev) => prev ?? restored);
    }
  }, [identity?.student?.id]);

  // Persist focus session state changes (running/paused/extended/minimized/cleared)
  useEffect(() => {
    const sid = identity?.student?.id ?? null;
    if (!sid) return;
    writePersistedFocus(sid, focusSession);
  }, [
    identity?.student?.id,
    focusSession?.running,
    focusSession?.minimized,
    focusSession?.targetSeconds,
    focusSession?.accumulatedSeconds,
    focusSession?.startedAtMs,
    focusSession?.block?.id,
    focusSession?.homeworkTask?.id,
    focusSession === null,
  ]);

  // Focus Session wall-clock ticker (immune to background tab throttling & screen lock)
  useEffect(() => {
    if (!focusSession || !focusSession.running) return;
    const syncClock = () => {
      const nowMs = Date.now();
      setFocusSession((prev) => {
        if (!prev || !prev.running) return prev;
        const nextElapsed = computeElapsedSeconds(prev, nowMs);
        if (prev.mode === 'pomodoro' && nextElapsed >= prev.targetSeconds) {
          return {
            ...prev,
            elapsedSeconds: prev.targetSeconds,
            accumulatedSeconds: prev.targetSeconds,
            running: false,
            minimized: false,
            completedAlertPending: true,
          };
        }
        if (nextElapsed === prev.elapsedSeconds) return prev;
        return { ...prev, elapsedSeconds: nextElapsed };
      });
    };
    const timer = window.setInterval(syncClock, 500);
    const onVis = () => {
      if (document.visibilityState === 'visible') syncClock();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [focusSession?.running, focusSession?.mode]);

  const resolvedTheme: 'light' | 'dark' = useMemo(() => {
    if (themePref === 'system') return systemDark ? 'dark' : 'light';
    return themePref;
  }, [themePref, systemDark]);

  const setThemePref = useCallback(async (next: 'light' | 'dark' | 'system') => {
    setThemePrefState(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    }
    try {
      await studentPortalApi.updatePreferences({ theme: next });
    } catch {
      // ignore transient network failure; local preference already applied
    }
  }, []);

  const setShowExamCountdown = useCallback(async (visible: boolean) => {
    setShowExamCountdownState(visible);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(COUNTDOWN_STORAGE_KEY, visible ? '1' : '0');
    }
    setIdentity((prev) =>
      prev
        ? {
            ...prev,
            preferences: { ...prev.preferences, show_exam_countdown: visible },
          }
        : prev,
    );
    try {
      const updated = await studentPortalApi.updatePreferences({
        show_exam_countdown: visible,
      });
      setIdentity((prev) => (prev ? { ...prev, preferences: updated } : prev));
    } catch {
      // ignore transient network failure; local preference already applied
    }
  }, []);

  const setDefaultFocusMinutes = useCallback(async (mins: number) => {
    const updated = await studentPortalApi.updatePreferences({ focus_minutes: mins });
    setIdentity((prev) => (prev ? { ...prev, preferences: updated } : prev));
  }, []);

  const setFocusPresets = useCallback(
    async (presets: number[], defaultMinutes?: number) => {
      const patch: Partial<StudentIdentityPayload['preferences']> = {
        focus_presets: presets,
      };
      if (typeof defaultMinutes === 'number') {
        patch.focus_minutes = defaultMinutes;
      }
      const updated = await studentPortalApi.updatePreferences(patch);
      setIdentity((prev) => (prev ? { ...prev, preferences: updated } : prev));
    },
    [],
  );

  const extendActiveFocus = useCallback((extraMinutes: number) => {
    setFocusSession((prev) => {
      if (!prev) return null;
      const nowMs = Date.now();
      const elapsed = computeElapsedSeconds(prev, nowMs);
      return {
        ...prev,
        targetSeconds: prev.targetSeconds + Math.max(1, extraMinutes) * 60,
        elapsedSeconds: elapsed,
        accumulatedSeconds: elapsed,
        startedAtMs: nowMs,
        running: true,
        completedAlertPending: false,
      };
    });
  }, []);

  const acknowledgeFocusAlert = useCallback(() => {
    setFocusSession((prev) =>
      prev && prev.completedAlertPending ? { ...prev, completedAlertPending: false } : prev,
    );
  }, []);

  const applyUpdatedIdentity = useCallback((next: StudentIdentityPayload) => {
    setPortalCacheScope(next.student.id);
    setIdentity(next);
  }, []);

  const startFocus = useCallback(
    (opts?: {
      block?: StudyBlockItem | null;
      homeworkTask?: StudentHomeworkTask | null;
      mode?: 'pomodoro' | 'stopwatch';
      minutes?: number;
      customTitle?: string;
    }) => {
      const fallbackMins =
        opts?.minutes ||
        opts?.block?.estimated_duration_minutes ||
        opts?.homeworkTask?.target_minutes ||
        identity?.preferences?.focus_minutes ||
        25;
      const nowMs = Date.now();
      setFocusSession({
        mode: opts?.mode || 'pomodoro',
        block: opts?.block || null,
        homeworkTask: opts?.homeworkTask || null,
        customTitle: opts?.customTitle,
        targetSeconds: Math.max(60, fallbackMins * 60),
        elapsedSeconds: 0,
        accumulatedSeconds: 0,
        startedAtMs: nowMs,
        running: true,
        minimized: false,
        completedAlertPending: false,
      });
    },
    [identity?.preferences?.focus_minutes],
  );

  const toggleFocusRunning = useCallback(() => {
    setFocusSession((prev) => {
      if (!prev) return null;
      const nowMs = Date.now();
      if (prev.running) {
        const elapsed = computeElapsedSeconds(prev, nowMs);
        return {
          ...prev,
          running: false,
          elapsedSeconds: elapsed,
          accumulatedSeconds: elapsed,
          startedAtMs: nowMs,
        };
      }
      if (prev.mode === 'pomodoro' && prev.elapsedSeconds >= prev.targetSeconds) {
        return prev;
      }
      return {
        ...prev,
        running: true,
        startedAtMs: nowMs,
        accumulatedSeconds: prev.elapsedSeconds,
        completedAlertPending: false,
      };
    });
  }, []);

  const setFocusMinimized = useCallback((minimized: boolean) => {
    setFocusSession((prev) => (prev ? { ...prev, minimized } : null));
  }, []);

  const cancelFocus = useCallback(() => {
    setFocusSession(null);
  }, []);

  const bumpStudyRefresh = useCallback(() => {
    invalidatePortalCache(['home', 'study', 'achievements', 'assignment']);
    setStudyRefreshNonce((n) => n + 1);
  }, []);

  const pushCelebrationBadges = useCallback(
    (badges: BadgeItem[]) => {
      if (badges.length > 0) {
        setCelebrationBadges(badges);
        refreshIdentity();
      }
    },
    [refreshIdentity],
  );

  const dismissCelebration = useCallback(() => {
    setCelebrationBadges([]);
  }, []);

  const finishFocusAndSave = useCallback(
    async (markBlockComplete = true) => {
      if (!focusSession) return { savedMinutes: 0, newBadges: [] };
      const mins = Math.max(1, Math.round(focusSession.elapsedSeconds / 60));
      let newBadges: BadgeItem[] = [];

      if (focusSession.block) {
        const res = await studentPortalApi.completeStudyBlock(focusSession.block.id, {
          is_completed: markBlockComplete ? true : focusSession.block.is_completed,
          focus_minutes_added: mins,
        });
        newBadges = res.new_badges || [];
        if (newBadges.length > 0) {
          setCelebrationBadges(newBadges);
        }
        bumpStudyRefresh();
        refreshIdentity();
      } else if (focusSession.homeworkTask) {
        const res = await studentPortalApi.updateAssignmentTask(focusSession.homeworkTask.id, {
          prepared: markBlockComplete ? true : focusSession.homeworkTask.student_prepared,
          focus_minutes_added: mins,
        });
        newBadges = res.new_badges || [];
        if (newBadges.length > 0) {
          setCelebrationBadges(newBadges);
        }
        bumpStudyRefresh();
        refreshIdentity();
      }

      setFocusSession(null);
      return { savedMinutes: mins, newBadges };
    },
    [focusSession, bumpStudyRefresh, refreshIdentity],
  );

  const openSplitNote = useCallback((note: CourseNoteItem) => {
    setSplitNote(note);
  }, []);

  const closeSplitNote = useCallback(() => {
    setSplitNote(null);
  }, []);

  const setPortalCounters = useCallback(
    (c: { unreadCoach?: number; unreadAnnouncements?: number }) => {
      if (typeof c.unreadCoach === 'number') setUnreadCoachCount(c.unreadCoach);
      if (typeof c.unreadAnnouncements === 'number') {
        setUnreadAnnouncementCount(c.unreadAnnouncements);
      }
    },
    [],
  );

  const consumePrefetchedHome = useCallback(() => {
    const pending = prefetchedHomeRef.current;
    if (pending) {
      window.setTimeout(() => {
        if (prefetchedHomeRef.current === pending) {
          prefetchedHomeRef.current = null;
        }
      }, 0);
    }
    return pending;
  }, []);

  const triggerPwaInstall = useCallback(async () => {
    if (!pwaInstallPrompt) return false;
    try {
      await pwaInstallPrompt.prompt();
      const choice = pwaInstallPrompt.userChoice ? await pwaInstallPrompt.userChoice : null;
      if (!choice || choice.outcome === 'accepted') {
        setPwaInstallPrompt(null);
        return true;
      }
    } catch {
      /* ignore prompt dismissal */
    }
    return false;
  }, [pwaInstallPrompt]);

  const value = useMemo<StudentPortalContextValue>(
    () => ({
      identity,
      loading,
      error,
      resolvedTheme,
      themePref,
      setThemePref,
      showExamCountdown,
      setShowExamCountdown,
      setDefaultFocusMinutes,
      setFocusPresets,
      extendActiveFocus,
      acknowledgeFocusAlert,
      refreshIdentity,
      applyUpdatedIdentity,
      focusSession,
      startFocus,
      toggleFocusRunning,
      setFocusMinimized,
      cancelFocus,
      finishFocusAndSave,
      celebrationBadges,
      dismissCelebration,
      pushCelebrationBadges,
      splitNote,
      openSplitNote,
      closeSplitNote,
      paletteOpen,
      setPaletteOpen,
      unreadCoachCount,
      unreadAnnouncementCount,
      setPortalCounters,
      studyRefreshNonce,
      bumpStudyRefresh,
      consumePrefetchedHome,
      isOnline,
      pwaInstallPrompt,
      triggerPwaInstall,
    }),
    [
      identity,
      loading,
      error,
      resolvedTheme,
      themePref,
      setThemePref,
      showExamCountdown,
      setShowExamCountdown,
      setDefaultFocusMinutes,
      setFocusPresets,
      extendActiveFocus,
      acknowledgeFocusAlert,
      refreshIdentity,
      applyUpdatedIdentity,
      focusSession,
      startFocus,
      toggleFocusRunning,
      setFocusMinimized,
      cancelFocus,
      finishFocusAndSave,
      celebrationBadges,
      dismissCelebration,
      pushCelebrationBadges,
      splitNote,
      openSplitNote,
      closeSplitNote,
      paletteOpen,
      unreadCoachCount,
      unreadAnnouncementCount,
      setPortalCounters,
      studyRefreshNonce,
      bumpStudyRefresh,
      consumePrefetchedHome,
      isOnline,
      pwaInstallPrompt,
      triggerPwaInstall,
    ],
  );

  return (
    <StudentPortalContext.Provider value={value}>{children}</StudentPortalContext.Provider>
  );
}

export function useStudentPortal(): StudentPortalContextValue {
  const ctx = useContext(StudentPortalContext);
  if (!ctx) {
    throw new Error('useStudentPortal must be used inside StudentPortalProvider');
  }
  return ctx;
}
