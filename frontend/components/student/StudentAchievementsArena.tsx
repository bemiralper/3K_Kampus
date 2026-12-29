'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  Award,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  Eye,
  EyeOff,
  Flame,
  Layers,
  LayoutGrid,
  Lock,
  Medal,
  Pin,
  Plus,
  Search,
  Sparkles,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import {
  studentPortalApi,
  type AchievementCatalogItem,
  type StudentAchievementsResponse,
} from '@/lib/student-portal-api';
import {
  fetchPortalCached,
  getCachedPortalData,
  invalidatePortalCache,
  setPortalCacheData,
} from '@/lib/student-portal-cache';
import { useStudentPortal } from '@/lib/student-portal-context';

type StatusFilter = 'all' | 'unlocked' | 'locked';
type ViewMode = 'chains' | 'flat';
type SortMode = 'closest' | 'unlocked_first' | 'xp_desc' | 'alpha';
type RarityFilter = 'all' | AchievementCatalogItem['rarity'];

const RARITY_FILTER_OPTIONS: Array<{ code: RarityFilter; label: string }> = [
  { code: 'all', label: 'Tüm Nadirlikler' },
  { code: 'common', label: 'Temel' },
  { code: 'rare', label: 'Nadir' },
  { code: 'epic', label: 'Destansı' },
  { code: 'legendary', label: 'Altın' },
  { code: 'mythic', label: 'Efsane' },
];

interface BadgeChainGroup {
  id: string;
  isChain: boolean;
  tiers: AchievementCatalogItem[];
  unlockedCount: number;
  totalCount: number;
  allUnlocked: boolean;
  highestUnlocked: AchievementCatalogItem | null;
  nextLocked: AchievementCatalogItem | null;
  displayBadge: AchievementCatalogItem;
  category: string;
  categoryLabel: string;
  maxXp: number;
  sortProgress: number;
}

const PAGE_SIZE = 24;

function rarityVisuals(rarity: AchievementCatalogItem['rarity']) {
  switch (rarity) {
    case 'mythic':
      return {
        label: 'Efsane',
        border: 'rgba(225, 29, 72, 0.45)',
        glow: 'radial-gradient(circle at top right, rgba(225, 29, 72, 0.16), rgba(245, 158, 11, 0.06) 50%, transparent 75%)',
        chipClass: 'sp-chip sp-chip-warm',
      };
    case 'legendary':
      return {
        label: 'Altın',
        border: 'rgba(245, 158, 11, 0.48)',
        glow: 'radial-gradient(circle at top right, rgba(245, 158, 11, 0.16), transparent 68%)',
        chipClass: 'sp-chip sp-chip-warm',
      };
    case 'epic':
      return {
        label: 'Destansı',
        border: 'rgba(124, 58, 237, 0.42)',
        glow: 'radial-gradient(circle at top right, rgba(124, 58, 237, 0.14), transparent 68%)',
        chipClass: 'sp-chip sp-chip-accent',
      };
    case 'rare':
      return {
        label: 'Nadir',
        border: 'rgba(37, 99, 235, 0.38)',
        glow: 'radial-gradient(circle at top right, rgba(37, 99, 235, 0.12), transparent 68%)',
        chipClass: 'sp-chip sp-chip-accent',
      };
    default:
      return {
        label: 'Temel',
        border: 'rgba(16, 185, 129, 0.38)',
        glow: 'radial-gradient(circle at top right, rgba(16, 185, 129, 0.12), transparent 68%)',
        chipClass: 'sp-chip sp-chip-emerald',
      };
  }
}

function formatEarnedDateTR(raw: string | null | undefined): string {
  if (!raw) return '';
  const iso = raw.length === 10 ? `${raw}T00:00:00` : raw;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
}

interface StudentAchievementsArenaProps {
  mode?: 'all' | 'progress' | 'league' | 'goals';
}

export default function StudentAchievementsArena({
  mode = 'all',
}: StudentAchievementsArenaProps) {
  const { identity, refreshIdentity, studyRefreshNonce, startFocus } = useStudentPortal();
  const [data, setData] = useState<StudentAchievementsResponse | null>(() =>
    getCachedPortalData<StudentAchievementsResponse>('achievements'),
  );
  const dataRef = useRef<StudentAchievementsResponse | null>(null);
  dataRef.current = data;
  const catalogRef = useRef<HTMLElement | null>(null);

  const [loading, setLoading] = useState(
    () => !getCachedPortalData<StudentAchievementsResponse>('achievements'),
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Catalog filter & scale states (built for 1,000+ achievements)
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedSubject, setSelectedSubject] = useState<string>('all');
  const [rarityFilter, setRarityFilter] = useState<RarityFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('chains');
  const [sortMode, setSortMode] = useState<SortMode>('closest');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [expandedChains, setExpandedChains] = useState<Set<string>>(new Set());

  // Mutation states
  const [savingGoal, setSavingGoal] = useState(false);
  const [pinningCode, setPinningCode] = useState<string | null>(null);
  const [togglingOptIn, setTogglingOptIn] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadArena = useCallback(async (opts?: { force?: boolean }) => {
    const cached = getCachedPortalData<StudentAchievementsResponse>('achievements');
    const hasData = dataRef.current !== null;
    if (cached && !opts?.force) {
      setData(cached);
      setLoading(false);
    } else if (!cached && !hasData) {
      setLoading(true);
    }
    setErrorMsg(null);
    try {
      const res = await fetchPortalCached(
        'achievements',
        () => studentPortalApi.achievements(),
        { force: opts?.force },
      );
      setData(res);
    } catch (err) {
      if (!cached && !hasData) {
        setErrorMsg(err instanceof Error ? err.message : 'Başarı verileri yüklenemedi.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadArena({ force: studyRefreshNonce > 0 });
  }, [loadArena, studyRefreshNonce]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [selectedCategory, selectedSubject, rarityFilter, statusFilter, viewMode, sortMode, searchQuery]);

  useEffect(() => {
    if (selectedCategory !== 'all' && selectedCategory !== 'track_exam' && selectedSubject !== 'all') {
      setSelectedSubject('all');
    }
  }, [selectedCategory, selectedSubject]);

  const allBadges = useMemo(() => data?.badges ?? [], [data?.badges]);

  // Per-category won/total counters (always accurate across the whole catalog)
  const categoryStats = useMemo(() => {
    const map = new Map<string, { total: number; unlocked: number; label: string }>();
    let totalAll = 0;
    let unlockedAll = 0;
    for (const b of allBadges) {
      totalAll += 1;
      if (b.is_unlocked) unlockedAll += 1;
      const cur = map.get(b.category) || {
        total: 0,
        unlocked: 0,
        label: b.category_label || b.category,
      };
      cur.total += 1;
      if (b.is_unlocked) cur.unlocked += 1;
      map.set(b.category, cur);
    }
    const ordered: Array<{ code: string; label: string; total: number; unlocked: number }> = [
      { code: 'all', label: 'Tümü', total: totalAll, unlocked: unlockedAll },
    ];
    for (const cat of data?.categories ?? []) {
      if (cat.code === 'all') continue;
      const stat = map.get(cat.code);
      if (stat && stat.total > 0) {
        ordered.push({
          code: cat.code,
          label: cat.label,
          total: stat.total,
          unlocked: stat.unlocked,
        });
      }
    }
    return ordered;
  }, [allBadges, data?.categories]);

  // Base filtered badges (category + subject + rarity + search) — used to compute accurate status tab counts
  const baseScopedBadges = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr-TR');
    return allBadges.filter((b) => {
      if (selectedCategory !== 'all' && b.category !== selectedCategory) return false;
      if (selectedSubject !== 'all' && (b.subject_tag || '') !== selectedSubject) return false;
      if (rarityFilter !== 'all' && b.rarity !== rarityFilter) return false;
      if (!q) return true;
      return (
        b.title.toLocaleLowerCase('tr-TR').includes(q) ||
        b.description.toLocaleLowerCase('tr-TR').includes(q) ||
        (b.category_label || '').toLocaleLowerCase('tr-TR').includes(q) ||
        (b.track_badge_label || '').toLocaleLowerCase('tr-TR').includes(q) ||
        (b.subject_tag || '').toLocaleLowerCase('tr-TR').includes(q)
      );
    });
  }, [allBadges, selectedCategory, selectedSubject, rarityFilter, searchQuery]);

  const scopedCounts = useMemo(() => {
    let unlocked = 0;
    for (const b of baseScopedBadges) {
      if (b.is_unlocked) unlocked += 1;
    }
    return {
      total: baseScopedBadges.length,
      unlocked,
      locked: baseScopedBadges.length - unlocked,
    };
  }, [baseScopedBadges]);

  // Build scalable Mastery Chains (tier_group) — keeps 1,000+ badges ultra-clean
  const chainGroups = useMemo<BadgeChainGroup[]>(() => {
    const map = new Map<string, AchievementCatalogItem[]>();
    for (const b of baseScopedBadges) {
      const groupKey = b.tier_group ? `chain:${b.tier_group}` : `single:${b.code}`;
      const list = map.get(groupKey) || [];
      list.push(b);
      map.set(groupKey, list);
    }

    const groups: BadgeChainGroup[] = [];
    for (const [id, tiersRaw] of map.entries()) {
      const tiers = [...tiersRaw].sort(
        (a, b) => (a.tier_level ?? 0) - (b.tier_level ?? 0) || a.target_value - b.target_value,
      );
      const unlockedTiers = tiers.filter((t) => t.is_unlocked);
      const lockedTiers = tiers.filter((t) => !t.is_unlocked);
      const unlockedCount = unlockedTiers.length;
      const totalCount = tiers.length;
      const allUnlocked = unlockedCount === totalCount && totalCount > 0;
      const highestUnlocked = unlockedTiers[unlockedTiers.length - 1] || null;
      const nextLocked = lockedTiers[0] || null;

      if (statusFilter === 'unlocked' && unlockedCount === 0) continue;
      if (statusFilter === 'locked' && lockedTiers.length === 0) continue;

      const displayBadge =
        statusFilter === 'unlocked'
          ? highestUnlocked || tiers[0]
          : statusFilter === 'locked'
            ? nextLocked || tiers[0]
            : nextLocked || highestUnlocked || tiers[0];

      groups.push({
        id,
        isChain: totalCount > 1,
        tiers,
        unlockedCount,
        totalCount,
        allUnlocked,
        highestUnlocked,
        nextLocked,
        displayBadge,
        category: displayBadge.category,
        categoryLabel: displayBadge.track_badge_label || displayBadge.category_label,
        maxXp: Math.max(...tiers.map((t) => t.xp_reward || 0)),
        sortProgress: nextLocked ? nextLocked.progress_percent : 101,
      });
    }

    return groups.sort((a, b) => {
      if (sortMode === 'unlocked_first') {
        if (a.unlockedCount !== b.unlockedCount) return b.unlockedCount - a.unlockedCount;
        return b.sortProgress - a.sortProgress;
      }
      if (sortMode === 'xp_desc') {
        return b.displayBadge.xp_reward - a.displayBadge.xp_reward;
      }
      if (sortMode === 'alpha') {
        return a.displayBadge.title.localeCompare(b.displayBadge.title, 'tr');
      }
      // Default: 'closest' — active in-progress chains closest to unlocking first, then mastered
      if (a.allUnlocked !== b.allUnlocked) return a.allUnlocked ? 1 : -1;
      if (a.sortProgress !== b.sortProgress) return b.sortProgress - a.sortProgress;
      return b.unlockedCount - a.unlockedCount;
    });
  }, [baseScopedBadges, statusFilter, sortMode]);

  // Flat badge list (when student switches to 'Tüm Kartlar')
  const flatBadges = useMemo(() => {
    return baseScopedBadges
      .filter((b) => {
        if (statusFilter === 'unlocked') return b.is_unlocked;
        if (statusFilter === 'locked') return !b.is_unlocked;
        return true;
      })
      .sort((a, b) => {
        if (sortMode === 'unlocked_first') {
          if (a.is_unlocked !== b.is_unlocked) return a.is_unlocked ? -1 : 1;
          return b.progress_percent - a.progress_percent;
        }
        if (sortMode === 'xp_desc') return b.xp_reward - a.xp_reward;
        if (sortMode === 'alpha') return a.title.localeCompare(b.title, 'tr');
        if (a.is_unlocked !== b.is_unlocked) return a.is_unlocked ? 1 : -1;
        return b.progress_percent - a.progress_percent;
      });
  }, [baseScopedBadges, statusFilter, sortMode]);

  const toggleChainExpand = (id: string) => {
    setExpandedChains((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const jumpToStatusFilter = (nextStatus: StatusFilter) => {
    setStatusFilter(nextStatus);
    setSelectedCategory('all');
    setSelectedSubject('all');
    setRarityFilter('all');
    setSearchQuery('');
    catalogRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const changeGoal = async (action: 'add' | 'remove', code: string) => {
    setSavingGoal(true);
    setActionError(null);
    try {
      const updated = await studentPortalApi.updateAchievementPreferences({
        goal_change: { action, code },
      });
      setData(updated);
      setPortalCacheData('achievements', updated);
      invalidatePortalCache(['home']);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Hedef güncellenemedi.');
    } finally {
      setSavingGoal(false);
    }
  };

  const handlePinBadge = async (code: string) => {
    setPinningCode(code);
    setActionError(null);
    try {
      const updated = await studentPortalApi.updateAchievementPreferences({
        pinned_badge_code: code,
      });
      setData(updated);
      setPortalCacheData('achievements', updated);
      invalidatePortalCache(['home']);
      await refreshIdentity();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Vitrin rozeti güncellenemedi.');
    } finally {
      setPinningCode(null);
    }
  };

  const handleToggleLeaderboardOptIn = async () => {
    if (!data?.leaderboard) return;
    setTogglingOptIn(true);
    setActionError(null);
    try {
      const updated = await studentPortalApi.updateAchievementPreferences({
        leaderboard_opt_in: !data.leaderboard.opt_in,
      });
      setData(updated);
      setPortalCacheData('achievements', updated);
      invalidatePortalCache(['home']);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Lig görünürlüğü güncellenemedi.');
    } finally {
      setTogglingOptIn(false);
    }
  };

  if (loading) {
    return <PageLoadingCard label="Başarı arenası yükleniyor…" />;
  }
  if (errorMsg || !data) {
    return (
      <div className="sp-card sp-empty-box" style={{ padding: 28 }}>
        <Trophy size={30} color="var(--sp-warm)" />
        <p style={{ margin: '8px 0 12px' }}>
          {errorMsg || 'Başarı verileri şu anda görüntülenemedi.'}
        </p>
        <button
          type="button"
          className="sp-btn sp-btn-primary sp-btn-sm"
          onClick={() => loadArena({ force: true })}
        >
          Tekrar Dene
        </button>
      </div>
    );
  }

  const {
    level,
    summary,
    closest_target,
    pinned_badge,
    leaderboard,
    student_track,
    monthly_season,
    season_passport,
    exam_marathon,
    campus_rhythm,
    subject_tags,
  } = data;
  const maxLevel = level.max_level || 100;
  const dailyCapHours = Math.round(((leaderboard?.daily_cap_minutes ?? campus_rhythm?.daily_focus_cap_minutes ?? 540) / 60) * 10) / 10;
  const selectedGoals = data.selected_goals ?? [];
  const atGoalLimit = selectedGoals.length >= 3;
  const preferredFocusMinutes = identity?.preferences?.focus_minutes || 25;

  // ─── TAB 3: ODAK LİGİ (Modern Podyum & Haftalık Odak Yarışı) ───
  if (mode === 'league') {
    const entries = leaderboard?.entries ?? [];
    const podiumEntries = entries.slice(0, 3);
    const restEntries = entries.slice(3);
    const podiumOrdered =
      podiumEntries.length === 3
        ? [podiumEntries[1], podiumEntries[0], podiumEntries[2]]
        : podiumEntries;
    const maxWeeklyMins = Math.max(1, ...entries.map((e) => e.weekly_focus_minutes || 0));

    return (
      <div className="sp-stack" style={{ gap: 16 }}>
        {actionError ? (
          <div className="sp-inline-error" role="alert">
            {actionError}
          </div>
        ) : null}

        {leaderboard ? (
          <>
            {/* Odak Ligi Hero Kartı */}
            <section className="sp-card sp-league-hero">
              <div className="sp-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <span className="sp-eyebrow">{leaderboard.scope_label}</span>
                  <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '3px 0 0' }}>
                    <Flame size={20} color="var(--sp-warm)" />
                    <span>Haftalık Odak Ligi</span>
                  </h2>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`sp-pill ${leaderboard.opt_in ? '' : ''}`}
                    data-active={leaderboard.opt_in ? '1' : '0'}
                    disabled={togglingOptIn}
                    onClick={handleToggleLeaderboardOptIn}
                    title="Diğer öğrencilerin listesinde baş harflerinle görünürlüğü aç veya kapat"
                  >
                    {leaderboard.opt_in ? <Eye size={13} /> : <EyeOff size={13} />}
                    <span>{leaderboard.opt_in ? 'Ligde Görünür' : 'Gizli Mod'}</span>
                  </button>
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary sp-btn-sm"
                    onClick={() =>
                      startFocus({
                        mode: 'pomodoro',
                        minutes: preferredFocusMinutes,
                        customTitle: `${preferredFocusMinutes} dk Odak Ligi Turu`,
                      })
                    }
                  >
                    <Flame size={14} />
                    <span>{preferredFocusMinutes} dk Odak Başlat</span>
                  </button>
                </div>
              </div>

              <div className="sp-league-kpi-strip">
                <div className="sp-league-kpi-tile">
                  <span>Bu Haftaki Odağın</span>
                  <strong>{leaderboard.my_weekly_focus_minutes} dk</strong>
                  <small>
                    ~{Math.round((leaderboard.my_weekly_focus_minutes / 60) * 10) / 10} saat kayıtlı
                  </small>
                </div>
                <div className="sp-league-kpi-tile">
                  <span>Şube Sıralaman</span>
                  <strong style={{ color: 'var(--sp-accent)' }}>#{leaderboard.my_rank}</strong>
                  <small>{leaderboard.active_competitors} aktif katılımcı içinde</small>
                </div>
                <div className="sp-league-kpi-tile">
                  <span>Yüzdelik Dilimin</span>
                  <strong style={{ color: 'var(--sp-emerald)' }}>
                    {leaderboard.active_competitors > 1
                      ? `İlk %${Math.max(
                          1,
                          Math.ceil((leaderboard.my_rank / leaderboard.active_competitors) * 100),
                        )}`
                      : 'Lider'}
                  </strong>
                  <small>
                    {leaderboard.minutes_to_overtake_next != null
                      ? `Üst sıraya ${leaderboard.minutes_to_overtake_next} dk kaldı`
                      : 'Zirve yarışında'}
                  </small>
                </div>
              </div>

              {leaderboard.minutes_to_overtake_next != null ? (
                <div className="sp-league-callout" data-tone="warm">
                  <div className="sp-row-left">
                    <Flame size={18} color="var(--sp-warm)" />
                    <div className="sp-row-copy">
                      <strong>Bir üst sıraya çok yakınsın!</strong>
                      <span>
                        <strong>{leaderboard.minutes_to_overtake_next} dk</strong> daha odaklanırsan{' '}
                        <strong>#{leaderboard.my_rank - 1}. sıraya</strong> yükseliyorsun.
                      </span>
                    </div>
                  </div>
                </div>
              ) : leaderboard.my_rank === 1 && leaderboard.my_weekly_focus_minutes > 0 ? (
                <div className="sp-league-callout" data-tone="emerald">
                  <div className="sp-row-left">
                    <Crown size={18} color="var(--sp-emerald)" />
                    <div className="sp-row-copy">
                      <strong>Şube Zirvesindesin!</strong>
                      <span>Bu hafta şubede en çok odaklanan öğrenci sensin. Liderliği koru!</span>
                    </div>
                  </div>
                </div>
              ) : null}
            </section>

            {/* Ana İçerik: Sol Podyum + Sıralama, Sağ XP Rehberi */}
            <div className="sp-bento-grid">
              <section className="sp-card sp-col-8">
                <div className="sp-card-header" style={{ marginBottom: 14 }}>
                  <div>
                    <span className="sp-eyebrow">Bu Haftanın En Çok Odaklananları</span>
                    <h2>Kürsü &amp; Sıralama</h2>
                  </div>
                  <span style={{ fontSize: 12, color: 'var(--sp-muted)' }}>
                    İsimler gizlilik için baş harflerle (A*** B.) gösterilir
                  </span>
                </div>

                {entries.length === 0 ? (
                  <div className="sp-empty-box" style={{ padding: '28px 14px' }}>
                    <Flame size={30} color="var(--sp-warm)" />
                    <p>Bu hafta henüz kayıtlı odak süresi olan katılımcı yok. İlk turu sen başlat!</p>
                  </div>
                ) : (
                  <>
                    {/* İlk 3 Podyum */}
                    {podiumOrdered.length > 0 ? (
                      <div className="sp-podium-grid">
                        {podiumOrdered.map((row) => {
                          const medal =
                            row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : '🥉';
                          return (
                            <div
                              key={`podium-${row.rank}-${row.display_name}`}
                              className="sp-podium-card"
                              data-rank={row.rank}
                              data-me={row.is_me ? '1' : '0'}
                            >
                              <div className="sp-podium-medal">{medal}</div>
                              <div className="sp-podium-rank">#{row.rank}</div>
                              <strong className="sp-podium-name">
                                {row.display_name}
                                {row.is_me ? <span className="sp-me-pill">Sen</span> : null}
                              </strong>
                              <span className="sp-podium-sub">
                                {row.classroom || 'Kampüs Öğrencisi'}
                              </span>
                              <div className="sp-podium-score">
                                {row.weekly_focus_minutes} <small>dk</small>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}

                    {/* 4+ Sıralama Satırları */}
                    {restEntries.length > 0 ? (
                      <div className="sp-stack" style={{ gap: 8, marginTop: 14 }}>
                        {restEntries.map((row) => {
                          const pct = Math.min(
                            100,
                            Math.round((row.weekly_focus_minutes / maxWeeklyMins) * 100),
                          );
                          return (
                            <div
                              key={`row-${row.rank}-${row.display_name}`}
                              className="sp-rank-row"
                              data-me={row.is_me ? '1' : '0'}
                            >
                              <span className="sp-rank-num">#{row.rank}</span>
                              <div className="sp-rank-info">
                                <div className="sp-rank-top">
                                  <strong>
                                    {row.display_name}
                                    {row.is_me ? <span className="sp-me-pill">Sen</span> : null}
                                  </strong>
                                  <span className="sp-rank-val">{row.weekly_focus_minutes} dk</span>
                                </div>
                                <div className="sp-clean-bar" style={{ height: 5 }}>
                                  <div
                                    className="sp-clean-bar-fill"
                                    style={{
                                      width: `${pct}%`,
                                      backgroundColor: row.is_me
                                        ? 'var(--sp-accent)'
                                        : 'var(--sp-warm)',
                                    }}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </>
                )}
              </section>

              <aside className="sp-col-4 sp-stack" style={{ gap: 16 }}>
                <section className="sp-card">
                  <div className="sp-card-header">
                    <div>
                      <span className="sp-eyebrow">{maxLevel} Seviye Tam Sezon</span>
                      <h3 style={{ margin: '2px 0 0', fontSize: 16 }}>Nasıl XP Kazanılır?</h3>
                    </div>
                    <Award size={18} color="var(--sp-accent)" />
                  </div>
                  <div className="sp-stack" style={{ gap: 8, fontSize: 12.5 }}>
                    <div className="sp-row-card" style={{ padding: '9px 12px' }}>
                      <span>⏱ Her 1 dk kayıtlı odak (günlük max {dailyCapHours} sa)</span>
                      <strong>+1 XP</strong>
                    </div>
                    <div className="sp-row-card" style={{ padding: '9px 12px' }}>
                      <span>✅ Tamamlanan plan bloğu</span>
                      <strong>+15 XP</strong>
                    </div>
                    <div className="sp-row-card" style={{ padding: '9px 12px' }}>
                      <span>📝 Kurumsal deneme sınavı</span>
                      <strong>+40 XP</strong>
                    </div>
                    <div className="sp-row-card" style={{ padding: '9px 12px' }}>
                      <span>📕 Kontrolü biten koç ödevi</span>
                      <strong>+45 XP</strong>
                    </div>
                    <div className="sp-row-card" style={{ padding: '9px 12px' }}>
                      <span>🏅 Aylık Sezon Madalyası</span>
                      <strong>+350 XP</strong>
                    </div>
                    <div className="sp-row-card" style={{ padding: '9px 12px' }}>
                      <span>👑 Tam Net &amp; Maraton Rozetleri</span>
                      <strong>+60 – +2.800 XP</strong>
                    </div>
                  </div>
                  <p style={{ margin: '10px 0 0', fontSize: 11.5, color: 'var(--sp-muted)', lineHeight: 1.45 }}>
                    Adil rekabet için günlük en fazla <strong>{dailyCapHours} saat (540 dk)</strong> odak
                    süresi haftalık odak ligi ve XP hesabına eklenir.
                  </p>
                </section>
              </aside>
            </div>
          </>
        ) : (
          <section className="sp-card sp-empty-box" style={{ padding: '32px 16px' }}>
            <Trophy size={32} color="var(--sp-warm)" />
            <h2 style={{ margin: '6px 0 0' }}>Odak Ligi Henüz Hazır Değil</h2>
            <p>Bu hafta şubende kayıtlı odak süresi oluştuğunda sıralama burada görünecek.</p>
          </section>
        )}
      </div>
    );
  }

  // ─── TAB 1: İLERLEME & ROZETLER (1.000+ Başarıya Ölçeklenebilir Modern Tasarım) ───
  const ringRadius = 40;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc * (1 - Math.min(100, Math.max(0, summary.completion_percent)) / 100);
  const totalLocked = Math.max(0, summary.total_count - summary.unlocked_count);

  const visibleItemsCount = viewMode === 'chains' ? chainGroups.length : flatBadges.length;
  const remainingToShow = Math.max(0, visibleItemsCount - visibleCount);

  return (
    <div className="sp-stack" style={{ gap: 16 }}>
      {actionError ? (
        <div className="sp-inline-error" role="alert">
          {actionError}
        </div>
      ) : null}

      {/* 1. Birleşik Modern Seviye + Kazanılan / Kazanılmayan Özet Kartı */}
      <section className="sp-card sp-trophy-hero">
        <div className="sp-trophy-hero-grid">
          {/* Sol: Seviye, XP ve Vitrin Rozeti */}
          <div className="sp-trophy-level-col">
            <div className="sp-trophy-level-top">
              <div className="sp-trophy-rank-emblem">{level.rank_icon}</div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className="sp-chip sp-chip-accent" style={{ fontWeight: 700 }}>
                    Seviye {level.level} / {maxLevel}
                  </span>
                  <span className="sp-chip sp-chip-warm" style={{ fontWeight: 700 }}>
                    {level.total_xp.toLocaleString('tr-TR')} XP
                  </span>
                  {student_track ? (
                    <span className="sp-chip sp-chip-emerald">🎯 {student_track.label}</span>
                  ) : null}
                </div>
                <h2 style={{ margin: '6px 0 2px', fontSize: 21 }}>{level.rank_title}</h2>
                <span style={{ fontSize: 12.5, color: 'var(--sp-muted)' }}>
                  {level.next_rank_title
                    ? `Sonraki ünvan: Seviye ${level.next_rank_level} · ${level.next_rank_title}`
                    : 'En üst seviye kampüs efsanesi rütbesine ulaştın!'}
                </span>
              </div>
            </div>

            {/* XP İlerleme Çubuğu */}
            <div style={{ marginTop: 14 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 12,
                  marginBottom: 6,
                }}
              >
                <strong>
                  {level.level >= maxLevel
                    ? `Maksimum Seviye (${maxLevel})`
                    : `Seviye ${level.level} → Seviye ${level.level + 1}`}
                </strong>
                <span style={{ color: 'var(--sp-muted)' }}>
                  {level.level >= maxLevel
                    ? 'Zirve tamamlandı!'
                    : `${level.xp_to_next_level} XP kaldı`}
                </span>
              </div>
              <div className="sp-clean-bar" style={{ height: 9 }}>
                <div
                  className="sp-clean-bar-fill"
                  style={{
                    width: `${level.level_progress_percent}%`,
                    background: 'linear-gradient(90deg, var(--sp-accent), #f59e0b)',
                  }}
                />
              </div>
            </div>

            {/* Alt Özet Metrik Şeridi + Vitrin Rozeti */}
            <div className="sp-trophy-mini-metrics">
              <span>
                🔥 Seri: <strong>{summary.streak_days} gün</strong> (En iyi: {summary.best_streak})
              </span>
              <span>
                ⏱ Toplam Odak: <strong>{summary.total_focus_minutes} dk</strong>
              </span>
              <span>
                📝 Sezon Sorusu:{' '}
                <strong>{(summary.total_season_questions ?? 0).toLocaleString('tr-TR')}</strong>
              </span>
              {pinned_badge ? (
                <span className="sp-trophy-pinned-pill">
                  {pinned_badge.icon} Vitrin: <strong>{pinned_badge.title}</strong>
                </span>
              ) : null}
            </div>
          </div>

          {/* Sağ: Kazanılan / Kazanılmayan Net Halka & Tek-Tık Filtre Sayaçları */}
          <div className="sp-trophy-ring-panel">
            <div className="sp-trophy-ring-box" aria-label={`Toplam başarı ilerlemesi %${summary.completion_percent}`}>
              <svg width="96" height="96" viewBox="0 0 96 96">
                <circle
                  cx="48"
                  cy="48"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--sp-border)"
                  strokeWidth="8"
                />
                <circle
                  cx="48"
                  cy="48"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--sp-emerald)"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={ringCirc}
                  strokeDashoffset={ringOffset}
                  transform="rotate(-90 48 48)"
                />
              </svg>
              <div className="sp-trophy-ring-center">
                <strong>%{summary.completion_percent}</strong>
                <span>Tamamlandı</span>
              </div>
            </div>

            <div className="sp-trophy-counters">
              <button
                type="button"
                className="sp-trophy-counter-btn"
                data-tone="emerald"
                onClick={() => jumpToStatusFilter('unlocked')}
              >
                <span className="sp-trophy-counter-label">
                  <CheckCircle2 size={13} /> Kazanılan
                </span>
                <strong>{summary.unlocked_count}</strong>
              </button>
              <button
                type="button"
                className="sp-trophy-counter-btn"
                data-tone="warm"
                onClick={() => jumpToStatusFilter('locked')}
              >
                <span className="sp-trophy-counter-label">
                  <Lock size={13} /> Kazanılmayan
                </span>
                <strong>{totalLocked}</strong>
              </button>
              <button
                type="button"
                className="sp-trophy-counter-btn"
                data-tone="neutral"
                onClick={() => jumpToStatusFilter('all')}
              >
                <span className="sp-trophy-counter-label">
                  <Award size={13} /> Toplam
                </span>
                <strong>{summary.total_count}</strong>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 1.5. 4 Mevsimlik Sezon Pasaportu & 100 Deneme Yol Haritası */}
      {(season_passport && season_passport.length > 0) || exam_marathon ? (
        <section className="sp-card sp-passport-card">
          <div className="sp-passport-head">
            <div>
              <span className="sp-eyebrow">Tam Sezon Yol Haritası</span>
              <h2 style={{ margin: '2px 0 0', fontSize: 17 }}>
                4 Mevsimlik Sezon Pasaportu &amp; {exam_marathon?.target ?? 100} Deneme Maratonu
              </h2>
            </div>
            <div className="sp-passport-badges">
              {campus_rhythm ? (
                <span
                  className="sp-chip sp-chip-emerald"
                  title={`Şubenin haftalık tatil günü (${campus_rhythm.rest_weekday_label}) serini bozmaz; ayrıca ayda ${campus_rhythm.monthly_freeze_allowance} Seri Kalkanı hakkın var.`}
                >
                  🛡️ 6/6 Seri · Tatil: {campus_rhythm.rest_weekday_label}
                </span>
              ) : null}
              {exam_marathon ? (
                <span className="sp-chip sp-chip-accent" style={{ fontWeight: 700 }}>
                  🧭 {exam_marathon.current} / {exam_marathon.target} Deneme (%{exam_marathon.percent})
                </span>
              ) : null}
            </div>
          </div>

          {exam_marathon ? (
            <div className="sp-marathon-bar-wrap">
              <div className="sp-clean-bar" style={{ height: 7 }}>
                <div
                  className="sp-clean-bar-fill"
                  style={{
                    width: `${Math.max(exam_marathon.current > 0 ? 3 : 0, exam_marathon.percent)}%`,
                    background: 'linear-gradient(90deg, var(--sp-accent), var(--sp-emerald))',
                  }}
                />
              </div>
            </div>
          ) : null}

          {season_passport && season_passport.length > 0 ? (
            <div className="sp-passport-grid">
              {season_passport.map((phase) => (
                <div
                  key={phase.code}
                  className="sp-passport-step"
                  data-status={phase.status}
                >
                  <div className="sp-passport-step-top">
                    <span className="sp-passport-ic">{phase.icon}</span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <strong>{phase.label}</strong>
                      <span>{phase.months}</span>
                    </div>
                    <span className="sp-passport-pill" data-status={phase.status}>
                      {phase.status === 'active'
                        ? 'Aktif'
                        : phase.status === 'completed'
                          ? 'Geçildi'
                          : 'Yakında'}
                    </span>
                  </div>
                  <div className="sp-passport-meta">
                    <span>
                      {phase.exam_current}/{phase.exam_target} deneme
                    </span>
                    <span>Hedef {phase.focus_hours_target.toLocaleString('tr-TR')} sa</span>
                  </div>
                  <div className="sp-clean-bar" style={{ height: 5 }}>
                    <div
                      className="sp-clean-bar-fill"
                      style={{
                        width: `${phase.progress_percent}%`,
                        backgroundColor:
                          phase.status === 'completed'
                            ? 'var(--sp-emerald)'
                            : phase.status === 'active'
                              ? 'var(--sp-accent)'
                              : 'var(--sp-muted)',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* 2. Aktif Hedeflerim (Max 3) veya Sıradaki En Yakın Hedef + Aylık Sezon */}
      <div className="sp-bento-grid">
        <section className={monthly_season ? 'sp-card sp-col-7' : 'sp-card sp-col-12'}>
          <div className="sp-card-header" style={{ marginBottom: 12 }}>
            <div>
              <span className="sp-eyebrow">
                {selectedGoals.length > 0 ? 'Kişisel Takip Listen' : 'Açılmaya En Yakın Başarın'}
              </span>
              <h2 style={{ marginTop: 2 }}>
                {selectedGoals.length > 0 ? 'Takip Ettiğim Hedefler' : 'Sıradaki Hedef Önerisi'}
              </h2>
            </div>
            <span className="sp-chip sp-chip-accent">{selectedGoals.length} / 3 hedef</span>
          </div>

          {selectedGoals.length > 0 ? (
            <div className="sp-trophy-goals-grid">
              {selectedGoals.map((goal) => (
                <article key={goal.code} className="sp-trophy-goal-card">
                  <div className="sp-trophy-goal-top">
                    <span className="sp-trophy-goal-ic">{goal.icon}</span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <strong>{goal.title}</strong>
                      <span>
                        {goal.is_unlocked
                          ? 'Kazanıldı!'
                          : `${goal.current_value} / ${goal.target_value} ${goal.unit}`}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="sp-icon-btn"
                      disabled={savingGoal}
                      onClick={() => changeGoal('remove', goal.code)}
                      aria-label={`${goal.title} hedefini kaldır`}
                      title="Takipten çıkar"
                      style={{ width: 28, height: 28 }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="sp-clean-bar" style={{ height: 6 }}>
                    <div
                      className="sp-clean-bar-fill"
                      style={{
                        width: `${goal.is_unlocked ? 100 : goal.progress_percent}%`,
                        backgroundColor: goal.is_unlocked ? 'var(--sp-emerald)' : 'var(--sp-warm)',
                      }}
                    />
                  </div>
                </article>
              ))}
            </div>
          ) : closest_target ? (
            <div className="sp-trophy-closest-card">
              <div className="sp-trophy-closest-ic">{closest_target.icon}</div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 15 }}>{closest_target.title}</strong>
                  <span className="sp-chip sp-chip-warm" style={{ fontSize: 11 }}>
                    +{closest_target.xp_reward} XP
                  </span>
                </div>
                <p style={{ margin: '3px 0 8px', fontSize: 12.5, color: 'var(--sp-muted)' }}>
                  {closest_target.motivation_text}
                </p>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 4 }}>
                  <span>
                    {closest_target.current_value} / {closest_target.target_value}{' '}
                    {closest_target.unit}
                  </span>
                  <strong style={{ color: 'var(--sp-warm)' }}>
                    %{closest_target.progress_percent}
                  </strong>
                </div>
                <div className="sp-clean-bar" style={{ height: 7 }}>
                  <div
                    className="sp-clean-bar-fill"
                    style={{
                      width: `${Math.max(5, closest_target.progress_percent)}%`,
                      backgroundColor: 'var(--sp-warm)',
                    }}
                  />
                </div>
              </div>
              <button
                type="button"
                className="sp-btn sp-btn-primary sp-btn-sm"
                disabled={savingGoal}
                onClick={() => changeGoal('add', closest_target.code)}
                style={{ flexShrink: 0 }}
              >
                <Plus size={14} />
                <span>Hedefe Ekle</span>
              </button>
            </div>
          ) : (
            <div className="sp-empty-box" style={{ padding: '16px 10px' }}>
              <Crown size={26} color="var(--sp-warm)" />
              <p>Tüm hedeflerin kilidini açtın!</p>
            </div>
          )}
        </section>

        {/* Aylık Sezon Hedefleri */}
        {monthly_season ? (
          <section className="sp-card sp-col-5">
            <details className="sp-trophy-season-details">
              <summary className="sp-trophy-season-summary">
                <div style={{ minWidth: 0 }}>
                  <span className="sp-eyebrow">Aylık Sezon Madalyası</span>
                  <h2 style={{ display: 'flex', alignItems: 'center', gap: 7, margin: '2px 0 4px', fontSize: 17 }}>
                    <Medal size={18} color="var(--sp-warm)" />
                    <span>{monthly_season.month_label}</span>
                  </h2>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <span className="sp-chip" style={{ fontSize: 11 }}>
                      <CalendarClock size={12} /> {monthly_season.days_remaining} gün kaldı
                    </span>
                    <span
                      className={`sp-chip ${
                        monthly_season.season_medal_unlocked ? 'sp-chip-emerald' : 'sp-chip-warm'
                      }`}
                      style={{ fontSize: 11 }}
                    >
                      {monthly_season.completed_quests_count}/{monthly_season.total_quests_count}{' '}
                      Görev
                    </span>
                  </div>
                </div>
                <ChevronDown size={18} className="sp-trophy-season-chev" />
              </summary>

              <div className="sp-stack" style={{ gap: 8, marginTop: 12 }}>
                {monthly_season.quests.map((q) => (
                  <div
                    key={q.code}
                    className="sp-row-card"
                    style={{
                      flexDirection: 'column',
                      alignItems: 'stretch',
                      gap: 7,
                      padding: '10px 12px',
                      borderColor: q.is_completed ? 'rgba(16, 185, 129, 0.45)' : 'var(--sp-border)',
                      background: q.is_completed ? 'var(--sp-emerald-soft)' : 'var(--sp-surface-2)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <strong style={{ fontSize: 12.5 }}>
                        {q.icon} {q.title}
                      </strong>
                      <span style={{ fontSize: 11.5, fontWeight: 700 }}>%{q.progress_percent}</span>
                    </div>
                    <div className="sp-clean-bar" style={{ height: 5 }}>
                      <div
                        className="sp-clean-bar-fill"
                        style={{
                          width: `${q.progress_percent}%`,
                          backgroundColor: q.is_completed ? 'var(--sp-emerald)' : 'var(--sp-accent)',
                        }}
                      />
                    </div>
                  </div>
                ))}
                {monthly_season.earned_medals.length > 0 ? (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 4 }}>
                    {monthly_season.earned_medals.map((med) => (
                      <span key={med.month_key} className="sp-chip sp-chip-warm" style={{ fontSize: 11 }}>
                        {med.icon} {med.title}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </details>
          </section>
        ) : null}
      </div>

      {/* 3. Ölçeklenebilir Başarı Koleksiyonu (1.000+ Başarıya Hazır: Zincirler + Arama + Durum Sekmeleri) */}
      <section ref={catalogRef} className="sp-card sp-trophy-catalog">
        {/* Üst Satır: Durum Sekmeleri (Tümü / Kazanılan / Kazanılmayan) + Görünüm Anahtarı */}
        <div className="sp-trophy-toolbar-top">
          <div className="sp-trophy-status-tabs" role="tablist" aria-label="Başarı durumu filtresi">
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'all'}
              className="sp-trophy-status-tab"
              data-active={statusFilter === 'all' ? '1' : '0'}
              onClick={() => setStatusFilter('all')}
            >
              <span>Tümü</span>
              <span className="sp-trophy-tab-badge">{scopedCounts.total}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'unlocked'}
              className="sp-trophy-status-tab"
              data-tone="emerald"
              data-active={statusFilter === 'unlocked' ? '1' : '0'}
              onClick={() => setStatusFilter('unlocked')}
            >
              <CheckCircle2 size={14} />
              <span>Kazanılan</span>
              <span className="sp-trophy-tab-badge">{scopedCounts.unlocked}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'locked'}
              className="sp-trophy-status-tab"
              data-tone="warm"
              data-active={statusFilter === 'locked' ? '1' : '0'}
              onClick={() => setStatusFilter('locked')}
            >
              <Lock size={14} />
              <span>Kazanılmayan</span>
              <span className="sp-trophy-tab-badge">{scopedCounts.locked}</span>
            </button>
          </div>

          <div className="sp-exam-seg-toggle" role="group" aria-label="Listeleme görünümü">
            <button
              type="button"
              className="sp-exam-seg-btn"
              data-active={viewMode === 'chains' ? '1' : '0'}
              onClick={() => setViewMode('chains')}
              title="Aynı başarı serisinin tüm kademelerini tek kartta gruplar"
            >
              <Layers size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
              Zincirler ({chainGroups.length})
            </button>
            <button
              type="button"
              className="sp-exam-seg-btn"
              data-active={viewMode === 'flat' ? '1' : '0'}
              onClick={() => setViewMode('flat')}
              title="Her rozet kademesini ayrı kart olarak listeler"
            >
              <LayoutGrid size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
              Tüm Kartlar ({flatBadges.length})
            </button>
          </div>
        </div>

        {/* İkinci Satır: Anlık Arama + Sıralama */}
        <div className="sp-trophy-search-row">
          <div className="sp-trophy-search-box">
            <Search size={15} className="sp-trophy-search-ic" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Başarı ara (örn: Fizik, TYT Net, Ödev, Seri, 1000 Soru…)"
              aria-label="Başarı ara"
            />
            {searchQuery ? (
              <button
                type="button"
                className="sp-trophy-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Aramayı temizle"
              >
                <X size={14} />
              </button>
            ) : null}
          </div>

          <select
            aria-label="Başarı sıralaması"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            className="sp-trophy-sort-select"
          >
            <option value="closest">En Yakın Hedefler</option>
            <option value="unlocked_first">Önce Kazanılanlar</option>
            <option value="xp_desc">En Yüksek XP</option>
            <option value="alpha">Alfabetik (A → Z)</option>
          </select>
        </div>

        {/* Üçüncü Satır: Her Kategoride Canlı Kazanılan/Toplam Sayaçlı Haplar */}
        <div className="sp-scroll-row" style={{ marginBottom: 10 }}>
          {categoryStats.map((cat) => (
            <button
              key={cat.code}
              type="button"
              className="sp-pill"
              style={{ flexShrink: 0 }}
              data-active={selectedCategory === cat.code ? '1' : '0'}
              onClick={() => setSelectedCategory(cat.code)}
            >
              <span>{cat.label}</span>
              <span className="sp-trophy-cat-ratio">
                {cat.unlocked}/{cat.total}
              </span>
            </button>
          ))}
        </div>

        {/* Dördüncü Satır: Nadirlik Filtresi + Ders/Branş Alt Filtresi */}
        <div className="sp-trophy-subfilters">
          <div className="sp-rarity-pills" role="group" aria-label="Nadirlik filtresi">
            {RARITY_FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                className="sp-rarity-pill"
                data-rarity={opt.code}
                data-active={rarityFilter === opt.code ? '1' : '0'}
                onClick={() => setRarityFilter(opt.code)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {subject_tags &&
          subject_tags.length > 0 &&
          (selectedCategory === 'all' || selectedCategory === 'track_exam') ? (
            <div className="sp-scroll-row sp-subject-filter-row" role="group" aria-label="Ders filtresi">
              <button
                type="button"
                className="sp-rarity-pill"
                data-active={selectedSubject === 'all' ? '1' : '0'}
                onClick={() => setSelectedSubject('all')}
              >
                Tüm Dersler
              </button>
              {subject_tags.map((subj) => (
                <button
                  key={subj}
                  type="button"
                  className="sp-rarity-pill"
                  data-active={selectedSubject === subj ? '1' : '0'}
                  onClick={() => setSelectedSubject(subj)}
                >
                  {subj}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Boş Sonuç */}
        {visibleItemsCount === 0 ? (
          <div className="sp-empty-box" style={{ padding: '32px 16px' }}>
            <Target size={30} />
            <p>Seçtiğin filtre veya aramaya uygun başarı bulunamadı.</p>
            <button
              type="button"
              className="sp-btn sp-btn-secondary sp-btn-sm"
              onClick={() => {
                setSelectedCategory('all');
                setSelectedSubject('all');
                setRarityFilter('all');
                setStatusFilter('all');
                setSearchQuery('');
              }}
            >
              Filtreleri Temizle
            </button>
          </div>
        ) : viewMode === 'chains' ? (
          /* ZİNCİR GÖRÜNÜMÜ — 1.000+ başarıyı seriler halinde tertemiz özetler */
          <div className="sp-trophy-grid">
            {chainGroups.slice(0, visibleCount).map((group) => {
              const b = group.displayBadge;
              const rv = rarityVisuals(b.rarity);
              const isExpanded = expandedChains.has(group.id);
              const pinTarget = group.highestUnlocked;
              const isPinned = Boolean(pinTarget && pinned_badge?.code === pinTarget.code);
              const goalTarget = group.nextLocked;
              const isTracked = Boolean(
                goalTarget && selectedGoals.some((g) => g.code === goalTarget.code),
              );

              return (
                <article
                  key={group.id}
                  className="sp-trophy-card"
                  data-state={
                    group.allUnlocked
                      ? 'mastered'
                      : group.unlockedCount > 0
                        ? 'progress'
                        : 'locked'
                  }
                  style={{
                    borderColor: group.allUnlocked
                      ? 'rgba(16, 185, 129, 0.45)'
                      : group.unlockedCount > 0
                        ? rv.border
                        : undefined,
                    background: group.allUnlocked
                      ? 'radial-gradient(circle at top right, rgba(16, 185, 129, 0.12), transparent 68%), var(--sp-surface)'
                      : group.unlockedCount > 0
                        ? `${rv.glow}, var(--sp-surface)`
                        : undefined,
                  }}
                >
                  <div>
                    {/* Kart Üst Satır: Durum Rozeti + XP */}
                    <div className="sp-trophy-card-top">
                      {group.allUnlocked ? (
                        <span className="sp-chip sp-chip-emerald" style={{ fontWeight: 700, fontSize: 11 }}>
                          <CheckCircle2 size={12} />
                          {group.isChain
                            ? `Tamamlandı (${group.unlockedCount}/${group.totalCount})`
                            : 'Kazanıldı'}
                        </span>
                      ) : group.unlockedCount > 0 ? (
                        <span className="sp-chip sp-chip-accent" style={{ fontWeight: 700, fontSize: 11 }}>
                          <Sparkles size={12} />
                          {group.unlockedCount}/{group.totalCount} Kazanıldı
                        </span>
                      ) : (
                        <span className="sp-chip" style={{ fontSize: 11 }}>
                          <Lock size={11} />
                          {group.isChain ? `0/${group.totalCount} Kilitli` : 'Kazanılmadı'}
                        </span>
                      )}

                      <span className={b.is_unlocked ? rv.chipClass : 'sp-chip'} style={{ fontSize: 11 }}>
                        +{b.xp_reward} XP
                      </span>
                    </div>

                    {/* İkon + Başlık + Kategori */}
                    <div className="sp-trophy-card-head">
                      <div
                        className="sp-trophy-icon-box"
                        data-locked={group.unlockedCount === 0 ? '1' : '0'}
                      >
                        {b.icon}
                        {group.unlockedCount === 0 ? (
                          <span className="sp-trophy-lock-dot">
                            <Lock size={9} />
                          </span>
                        ) : null}
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <strong className="sp-trophy-title">{b.title}</strong>
                        <span className="sp-trophy-cat-label">{group.categoryLabel}</span>
                      </div>
                    </div>

                    {/* Kademe Noktaları (● ● ● ○ ○) */}
                    {group.isChain ? (
                      <div className="sp-trophy-pips" aria-label={`${group.unlockedCount} / ${group.totalCount} kademe tamamlandı`}>
                        {group.tiers.map((t) => (
                          <span
                            key={t.code}
                            className="sp-trophy-pip"
                            data-done={t.is_unlocked ? '1' : '0'}
                            title={`${t.tier_label || `Kademe ${t.tier_level}`}: ${t.title} (${t.is_unlocked ? 'Kazanıldı' : `%${t.progress_percent}`})`}
                          />
                        ))}
                      </div>
                    ) : null}

                    <p className="sp-trophy-desc">{b.description}</p>
                  </div>

                  {/* Alt İlerleme + Aksiyonlar */}
                  <div className="sp-trophy-card-footer">
                    {goalTarget && statusFilter !== 'unlocked' ? (
                      <div style={{ width: '100%' }}>
                        <div className="sp-trophy-prog-meta">
                          <span>
                            {goalTarget.current_value} / {goalTarget.target_value} {goalTarget.unit}
                          </span>
                          <strong>%{goalTarget.progress_percent}</strong>
                        </div>
                        <div className="sp-clean-bar" style={{ height: 6 }}>
                          <div
                            className="sp-clean-bar-fill"
                            style={{
                              width: `${goalTarget.progress_percent}%`,
                              backgroundColor:
                                goalTarget.progress_percent >= 75
                                  ? 'var(--sp-warm)'
                                  : 'var(--sp-accent)',
                            }}
                          />
                        </div>
                      </div>
                    ) : pinTarget?.earned_at ? (
                      <span className="sp-trophy-earned-date">
                        ✓ {formatEarnedDateTR(pinTarget.earned_at)} tarihinde kazanıldı
                      </span>
                    ) : null}

                    <div className="sp-trophy-action-row">
                      {goalTarget && statusFilter !== 'unlocked' ? (
                        <button
                          type="button"
                          className="sp-btn sp-btn-secondary sp-btn-sm"
                          disabled={savingGoal || isTracked || atGoalLimit}
                          onClick={() => changeGoal('add', goalTarget.code)}
                        >
                          {isTracked ? 'Takipte ✓' : atGoalLimit ? '3/3 Dolu' : 'Hedefe Ekle'}
                        </button>
                      ) : pinTarget ? (
                        <button
                          type="button"
                          className={`sp-btn ${isPinned ? 'sp-btn-primary' : 'sp-btn-secondary'} sp-btn-sm`}
                          disabled={pinningCode === pinTarget.code || isPinned}
                          onClick={() => handlePinBadge(pinTarget.code)}
                        >
                          <Pin size={12} />
                          <span>{isPinned ? 'Vitrinde' : 'Profile İğnele'}</span>
                        </button>
                      ) : null}

                      {group.isChain ? (
                        <button
                          type="button"
                          className="sp-btn sp-btn-ghost sp-btn-sm"
                          onClick={() => toggleChainExpand(group.id)}
                        >
                          <span>Kademeler ({group.totalCount})</span>
                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        </button>
                      ) : null}
                    </div>

                    {/* Genişletilmiş Kademe Listesi */}
                    {group.isChain && isExpanded ? (
                      <div className="sp-trophy-tier-drawer">
                        {group.tiers.map((t) => {
                          const tierPinned = pinned_badge?.code === t.code;
                          const tierTracked = selectedGoals.some((g) => g.code === t.code);
                          return (
                            <div
                              key={t.code}
                              className="sp-trophy-tier-row"
                              data-done={t.is_unlocked ? '1' : '0'}
                            >
                              <div className="sp-trophy-tier-left">
                                {t.is_unlocked ? (
                                  <CheckCircle2 size={14} color="var(--sp-emerald)" />
                                ) : (
                                  <Lock size={13} color="var(--sp-muted)" />
                                )}
                                <div style={{ minWidth: 0 }}>
                                  <strong>
                                    {t.tier_label ? `${t.tier_label} · ` : ''}
                                    {t.title}
                                  </strong>
                                  <span>
                                    {t.is_unlocked
                                      ? `Kazanıldı${t.earned_at ? ` · ${formatEarnedDateTR(t.earned_at)}` : ''} · +${t.xp_reward} XP`
                                      : `${t.current_value}/${t.target_value} ${t.unit} (%${t.progress_percent}) · +${t.xp_reward} XP`}
                                  </span>
                                </div>
                              </div>
                              {t.is_unlocked ? (
                                <button
                                  type="button"
                                  className="sp-trophy-mini-btn"
                                  disabled={pinningCode === t.code || tierPinned}
                                  onClick={() => handlePinBadge(t.code)}
                                  title="Vitrine iğnele"
                                >
                                  <Pin size={12} />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="sp-trophy-mini-btn"
                                  disabled={savingGoal || tierTracked || atGoalLimit}
                                  onClick={() => changeGoal('add', t.code)}
                                  title="Hedefe ekle"
                                >
                                  <Plus size={12} />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          /* TÜM KARTLAR GÖRÜNÜMÜ — Her rozet tekil kart */
          <div className="sp-trophy-grid">
            {flatBadges.slice(0, visibleCount).map((b) => {
              const rv = rarityVisuals(b.rarity);
              const isPinned = pinned_badge?.code === b.code;
              const isTracked = selectedGoals.some((goal) => goal.code === b.code);

              return (
                <article
                  key={b.code}
                  className="sp-trophy-card"
                  data-state={b.is_unlocked ? 'mastered' : 'locked'}
                  style={{
                    borderColor: b.is_unlocked ? rv.border : undefined,
                    background: b.is_unlocked ? `${rv.glow}, var(--sp-surface)` : undefined,
                  }}
                >
                  <div>
                    <div className="sp-trophy-card-top">
                      {b.is_unlocked ? (
                        <span className="sp-chip sp-chip-emerald" style={{ fontWeight: 700, fontSize: 11 }}>
                          <CheckCircle2 size={12} /> Kazanıldı
                        </span>
                      ) : (
                        <span className="sp-chip" style={{ fontSize: 11 }}>
                          <Lock size={11} /> Kazanılmadı
                        </span>
                      )}
                      <span className={b.is_unlocked ? rv.chipClass : 'sp-chip'} style={{ fontSize: 11 }}>
                        +{b.xp_reward} XP
                      </span>
                    </div>

                    <div className="sp-trophy-card-head">
                      <div className="sp-trophy-icon-box" data-locked={b.is_unlocked ? '0' : '1'}>
                        {b.icon}
                        {!b.is_unlocked ? (
                          <span className="sp-trophy-lock-dot">
                            <Lock size={9} />
                          </span>
                        ) : null}
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <strong className="sp-trophy-title">{b.title}</strong>
                        <span className="sp-trophy-cat-label">
                          {b.track_badge_label || b.category_label}
                          {b.tier_label ? ` · ${b.tier_label}` : ''}
                        </span>
                      </div>
                    </div>

                    <p className="sp-trophy-desc">{b.description}</p>
                  </div>

                  <div className="sp-trophy-card-footer">
                    {!b.is_unlocked ? (
                      <>
                        <div style={{ width: '100%' }}>
                          <div className="sp-trophy-prog-meta">
                            <span>
                              {b.current_value} / {b.target_value} {b.unit}
                            </span>
                            <strong>%{b.progress_percent}</strong>
                          </div>
                          <div className="sp-clean-bar" style={{ height: 6 }}>
                            <div
                              className="sp-clean-bar-fill"
                              style={{
                                width: `${b.progress_percent}%`,
                                backgroundColor: 'var(--sp-accent)',
                              }}
                            />
                          </div>
                        </div>
                        <div className="sp-trophy-action-row">
                          <button
                            type="button"
                            className="sp-btn sp-btn-secondary sp-btn-sm"
                            disabled={savingGoal || isTracked || atGoalLimit}
                            onClick={() => changeGoal('add', b.code)}
                          >
                            {isTracked ? 'Takipte ✓' : atGoalLimit ? '3/3 Dolu' : 'Hedefe Ekle'}
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="sp-trophy-action-row" style={{ justifyContent: 'space-between' }}>
                        <span className="sp-trophy-earned-date">
                          {b.earned_at ? formatEarnedDateTR(b.earned_at) : 'Kazanıldı'}
                        </span>
                        <button
                          type="button"
                          className={`sp-btn ${isPinned ? 'sp-btn-primary' : 'sp-btn-ghost'} sp-btn-sm`}
                          disabled={pinningCode === b.code || isPinned}
                          onClick={() => handlePinBadge(b.code)}
                        >
                          <Pin size={12} />
                          <span>{isPinned ? 'Vitrinde' : 'Profile İğnele'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Sayfalama — 1.000+ başarıda bile yüksek performans */}
        {remainingToShow > 0 ? (
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 16 }}>
            <button
              type="button"
              className="sp-btn sp-btn-secondary"
              onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
            >
              <ChevronDown size={15} />
              <span>
                Daha Fazla Göster ({remainingToShow}{' '}
                {viewMode === 'chains' ? 'seri' : 'başarı'} kaldı)
              </span>
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
