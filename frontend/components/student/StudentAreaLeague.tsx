'use client';

import { useCallback, useEffect, useState } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  BarChart3,
  BookOpen,
  CalendarClock,
  ChevronDown,
  ClipboardList,
  Crown,
  Eye,
  EyeOff,
  HelpCircle,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import {
  studentPortalApi,
  type AreaLeagueEntry,
  type AreaLeagueResponse,
} from '@/lib/student-portal-api';
import {
  fetchPortalCached,
  getCachedPortalData,
  setPortalCacheData,
} from '@/lib/student-portal-cache';

const pointItems = [
  {
    key: 'exam' as const,
    label: 'Sınav Performansı',
    color: '#4f46e5',
    icon: BarChart3,
  },
  {
    key: 'growth' as const,
    label: 'Net & Deneme Gelişimi',
    color: '#10b981',
    icon: TrendingUp,
  },
  {
    key: 'homework' as const,
    label: 'Ödev Disiplini',
    color: '#f59e0b',
    icon: BookOpen,
  },
  {
    key: 'plan' as const,
    label: 'Çalışma Planı',
    color: '#8b5cf6',
    icon: ClipboardList,
  },
];

const PAGE_SIZE = 25;

function RankingList({
  entries,
  maxPointsInList,
  promotionCutoffRank,
  demotionStartRank,
}: {
  entries: AreaLeagueEntry[];
  maxPointsInList: number;
  promotionCutoffRank?: number;
  demotionStartRank?: number | null;
}) {
  return (
    <div className="sp-stack" style={{ gap: 8 }}>
      {entries.map((entry) => {
        const pct = Math.min(
          100,
          Math.round((entry.points / Math.max(1, maxPointsInList)) * 100),
        );
        const medal =
          entry.rank === 1
            ? '🥇'
            : entry.rank === 2
              ? '🥈'
              : entry.rank === 3
                ? '🥉'
                : `#${entry.rank}`;
        const isPromo = Boolean(promotionCutoffRank && entry.rank <= promotionCutoffRank);
        const isDemote = Boolean(demotionStartRank && entry.rank >= demotionStartRank);
        return (
          <div
            key={`${entry.rank}-${entry.label}`}
            className="sp-rank-row"
            data-me={entry.is_me ? '1' : '0'}
          >
            <span className="sp-rank-num" style={{ fontSize: entry.rank <= 3 ? 18 : 13 }}>
              {medal}
            </span>
            <div className="sp-rank-info">
              <div className="sp-rank-top">
                <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span>{entry.label}</span>
                  {entry.is_me ? <span className="sp-me-pill">Sen</span> : null}
                  {isPromo ? (
                    <span className="sp-zone-tag" data-zone="promotion">
                      ↑ Terfi
                    </span>
                  ) : isDemote ? (
                    <span className="sp-zone-tag" data-zone="demotion">
                      ↓ Dikkat
                    </span>
                  ) : null}
                </strong>
                <span className="sp-rank-val">
                  {entry.points.toLocaleString('tr-TR')} puan
                </span>
              </div>
              <div className="sp-clean-bar" style={{ height: 5 }}>
                <div
                  className="sp-clean-bar-fill"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: entry.is_me ? 'var(--sp-accent)' : '#6366f1',
                  }}
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function StudentAreaLeague() {
  const [league, setLeague] = useState<AreaLeagueResponse | null>(() =>
    getCachedPortalData<AreaLeagueResponse>('area-league'),
  );
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const loadLeague = useCallback(async (opts?: { force?: boolean }) => {
    setLoadError('');
    const cached = getCachedPortalData<AreaLeagueResponse>('area-league');
    if (cached && !opts?.force) {
      setLeague(cached);
    }
    try {
      setLeague(
        await fetchPortalCached('area-league', () => studentPortalApi.areaLeague(), {
          force: opts?.force,
        }),
      );
    } catch (error) {
      if (!cached) {
        setLoadError(error instanceof Error ? error.message : 'Alan ligi yüklenemedi.');
      }
    }
  }, []);

  useEffect(() => {
    void loadLeague();
  }, [loadLeague]);

  async function changeVisibility(visible: boolean) {
    setSaving(true);
    setSaveError('');
    try {
      const updated = await studentPortalApi.updateAreaLeagueVisibility(visible);
      setLeague(updated);
      setPortalCacheData('area-league', updated);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Lig görünürlüğü kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  }

  if (loadError) {
    return (
      <section className="sp-card sp-empty-box" style={{ padding: 28 }}>
        <p role="alert" style={{ margin: '0 0 12px' }}>
          {loadError}
        </p>
        <button
          type="button"
          className="sp-btn sp-btn-primary sp-btn-sm"
          onClick={() => void loadLeague({ force: true })}
        >
          Tekrar Dene
        </button>
      </section>
    );
  }

  if (!league) {
    return <PageLoadingCard label="Alan ligi yükleniyor…" />;
  }

  if (!league.track_label) {
    return (
      <section className="sp-card sp-empty-box" style={{ padding: 32 }}>
        <Trophy size={32} color="var(--sp-warm)" />
        <h2 style={{ margin: '6px 0 0' }}>Alan Ligim</h2>
        <p style={{ maxWidth: 420 }}>
          Sıralama, öğrenci kaydına SAY, EA, SÖZ veya DİL alanı tanımlandığında otomatik açılır.
        </p>
      </section>
    );
  }

  const points = Object.values(league.my_points).reduce((sum, value) => sum + value, 0);
  const maxPoints = Object.values(league.point_limits).reduce((sum, value) => sum + value, 0);
  const top3 = league.entries.slice(0, 3);
  const podiumOrdered =
    top3.length === 3 ? [top3[1], top3[0], top3[2]] : top3;
  const nearby = league.nearby.filter(
    (entry) => !top3.some((leader) => leader.label === entry.label && leader.rank === entry.rank),
  );
  const maxPointsInList = Math.max(1, ...league.entries.map((e) => e.points || 0));
  const division = league.division;
  const weeklyStars = league.weekly_stars ?? [];
  const showZoneBadges = league.entries.length >= 5 && Boolean(division);

  return (
    <div className="sp-stack" style={{ gap: 16 }}>
      {/* 1. Lig Hero Kartı */}
      <section className="sp-card sp-league-hero">
        <div className="sp-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <span className="sp-eyebrow">{league.month_label} · Kurum İçi Sıralama</span>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '3px 0 0', flexWrap: 'wrap' }}>
              <Trophy size={20} color="var(--sp-warm)" />
              <span>{league.track_label} Ligi</span>
              {division ? (
                <span className="sp-division-chip" data-division={division.code}>
                  <span>{division.icon}</span>
                  <span>{division.label}</span>
                </span>
              ) : null}
            </h2>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="sp-chip sp-chip-accent" style={{ fontWeight: 700 }}>
              <CalendarClock size={13} /> {league.days_left} gün kaldı
            </span>
            <button
              type="button"
              className="sp-pill"
              data-active={league.opt_in ? '1' : '0'}
              disabled={saving}
              onClick={() => void changeVisibility(!league.opt_in)}
              title="Ortak sıralamada rumuzunun görünüp görünmemesini belirle"
            >
              {league.opt_in ? <Eye size={13} /> : <EyeOff size={13} />}
              <span>{league.opt_in ? 'Ligde Görünür' : 'Gizli Mod'}</span>
            </button>
          </div>
        </div>

        <div className="sp-league-kpi-strip">
          <div className="sp-league-kpi-tile">
            <span>Bu Ayki Lig Puanın</span>
            <strong>
              {points.toLocaleString('tr-TR')}{' '}
              <small style={{ fontSize: 12, fontWeight: 600, color: 'var(--sp-muted)' }}>
                / {maxPoints.toLocaleString('tr-TR')}
              </small>
            </strong>
            <small>
              Genel doluluk %{Math.round((points / Math.max(1, maxPoints)) * 100)}
            </small>
          </div>

          <div className="sp-league-kpi-tile">
            <span>Alan Sıralaman</span>
            <strong style={{ color: 'var(--sp-accent)' }}>
              {league.my_rank ? `#${league.my_rank}` : '—'}
            </strong>
            <small>{league.entries.length} öğrenci içinde</small>
          </div>

          <div className="sp-league-kpi-tile">
            <span>Üst Sıraya Kalan</span>
            <strong style={{ color: 'var(--sp-emerald)' }}>
              {league.points_to_next_rank == null
                ? league.my_rank === 1
                  ? 'Zirvede!'
                  : '—'
                : `${league.points_to_next_rank} puan`}
            </strong>
            <small>
              {league.my_rank === 1
                ? 'Alan liginin liderisin'
                : league.points_to_next_rank != null
                  ? `#${(league.my_rank || 2) - 1}. sırayı geçmek için`
                  : 'Puan topladıkça güncellenir'}
            </small>
          </div>
        </div>

        {division ? (
          <div className="sp-division-bar" data-zone={division.zone}>
            <div className="sp-division-bar-left">
              <span className="sp-zone-tag" data-zone={division.zone}>
                {division.zone === 'promotion'
                  ? '↑ Terfi Bölgesi (Üst %25)'
                  : division.zone === 'demotion'
                    ? '↓ Dikkat Bölgesi (Alt %20)'
                    : '● Güvende (Koruma Bölgesi)'}
              </span>
              <span className="sp-division-bar-text">
                {division.next_label
                  ? `${division.next_label} için ${division.points_to_next_division} puan kaldı`
                  : 'En üst klasman olan Şampiyonlar Klasmanındasın!'}
              </span>
            </div>
            {league.entries.length >= 4 ? (
              <span className="sp-division-bar-cutoff">
                Terfi sınırı: İlk #{division.promotion_cutoff_rank}
              </span>
            ) : null}
          </div>
        ) : null}

        {!league.opt_in ? (
          <div className="sp-league-callout" data-tone="neutral">
            <span>
              Gizli moddasın — diğer öğrencilerin listesinde görünmüyorsun ama kendi puan
              dökümünü buradan takip edebilirsin.
            </span>
          </div>
        ) : league.my_rank === 1 ? (
          <div className="sp-league-callout" data-tone="emerald">
            <div className="sp-row-left">
              <Crown size={18} color="var(--sp-emerald)" />
              <div className="sp-row-copy">
                <strong>{league.track_label} Ligi Liderisin!</strong>
                <span>Bu ay hem deneme hem ödev performansında zirvedesin.</span>
              </div>
            </div>
          </div>
        ) : null}

        {saveError ? (
          <p role="alert" className="sp-inline-error" style={{ marginTop: 8 }}>
            {saveError}
          </p>
        ) : null}
      </section>

      {/* 1.5. Ayın 4 Yıldızı (Çok Boyutlu KVKK Uyumlu Rekabet) */}
      {weeklyStars.length > 0 ? (
        <section className="sp-card sp-stars-section">
          <div className="sp-card-header" style={{ marginBottom: 10 }}>
            <div>
              <span className="sp-eyebrow">Çok Boyutlu Rekabet · {league.month_label}</span>
              <h2 style={{ margin: '2px 0 0', fontSize: 16 }}>Ayın Yıldızları</h2>
            </div>
            <span style={{ fontSize: 11.5, color: 'var(--sp-muted)' }}>
              İsimler gizlilik için rumuzla gösterilir
            </span>
          </div>
          <div className="sp-stars-grid">
            {weeklyStars.map((star) => (
              <div
                key={star.code}
                className="sp-star-card"
                data-me={star.is_me ? '1' : '0'}
              >
                <div className="sp-star-ic">{star.icon}</div>
                <div className="sp-star-copy">
                  <span className="sp-star-title">{star.title}</span>
                  <strong className="sp-star-name">
                    {star.label}
                    {star.is_me ? <span className="sp-me-pill">Sen</span> : null}
                  </strong>
                  <span className="sp-star-metric">{star.metric}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* 2. Ana Bento: Sol Podyum & Sıralama + Sağ 4 Bileşenli Puan Dökümü */}
      <div className="sp-bento-grid">
        <section className="sp-card sp-col-7">
          <div className="sp-card-header" style={{ marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <div>
              <span className="sp-eyebrow">Aylık Performans Kürsüsü</span>
              <h2>Kürsü &amp; Sıralama</h2>
            </div>
            {league.entries.length > 3 ? (
              <div className="sp-exam-seg-toggle" role="group" aria-label="Sıralama görünümü">
                <button
                  type="button"
                  className="sp-exam-seg-btn"
                  data-active={!showAll ? '1' : '0'}
                  onClick={() => setShowAll(false)}
                >
                  Özet
                </button>
                <button
                  type="button"
                  className="sp-exam-seg-btn"
                  data-active={showAll ? '1' : '0'}
                  onClick={() => setShowAll(true)}
                >
                  Tümü ({league.entries.length})
                </button>
              </div>
            ) : null}
          </div>

          {!league.entries.length ? (
            <div className="sp-empty-box" style={{ padding: '28px 14px' }}>
              <Trophy size={30} color="var(--sp-warm)" />
              <p>Bu ay puan kazanan ve sıralamada görünen öğrenci henüz yok.</p>
            </div>
          ) : (
            <>
              {/* İlk 3 Podyum */}
              {podiumOrdered.length > 0 ? (
                <div className="sp-podium-grid">
                  {podiumOrdered.map((entry) => {
                    const medal =
                      entry.rank === 1 ? '🥇' : entry.rank === 2 ? '🥈' : '🥉';
                    return (
                      <div
                        key={`area-podium-${entry.rank}-${entry.label}`}
                        className="sp-podium-card"
                        data-rank={entry.rank}
                        data-me={entry.is_me ? '1' : '0'}
                      >
                        <div className="sp-podium-medal">{medal}</div>
                        <div className="sp-podium-rank">#{entry.rank}</div>
                        <strong className="sp-podium-name">
                          {entry.label}
                          {entry.is_me ? <span className="sp-me-pill">Sen</span> : null}
                        </strong>
                        <div className="sp-podium-score">
                          {entry.points.toLocaleString('tr-TR')} <small>puan</small>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {showAll ? (
                <div style={{ marginTop: 14 }}>
                  <RankingList
                    entries={league.entries.slice(3, visibleCount)}
                    maxPointsInList={maxPointsInList}
                    promotionCutoffRank={showZoneBadges ? division?.promotion_cutoff_rank : undefined}
                    demotionStartRank={showZoneBadges ? division?.demotion_start_rank : undefined}
                  />
                  {visibleCount < league.entries.length ? (
                    <div style={{ display: 'flex', justifyContent: 'center', marginTop: 12 }}>
                      <button
                        type="button"
                        className="sp-btn sp-btn-secondary sp-btn-sm"
                        onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                      >
                        <ChevronDown size={14} />
                        <span>
                          Daha Fazla Göster ({league.entries.length - visibleCount} kaldı)
                        </span>
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : nearby.length > 0 ? (
                <div style={{ marginTop: 16 }}>
                  <span className="sp-eyebrow" style={{ display: 'block', marginBottom: 8 }}>
                    Sırana Yakın Öğrenciler
                  </span>
                  <RankingList
                    entries={nearby}
                    maxPointsInList={maxPointsInList}
                    promotionCutoffRank={showZoneBadges ? division?.promotion_cutoff_rank : undefined}
                    demotionStartRank={showZoneBadges ? division?.demotion_start_rank : undefined}
                  />
                </div>
              ) : null}
            </>
          )}
        </section>

        {/* Sağ Sütun: Görsel Puan Dökümü */}
        <section className="sp-card sp-col-5" style={{ alignSelf: 'start' }}>
          <div className="sp-card-header" style={{ marginBottom: 12 }}>
            <div>
              <span className="sp-eyebrow">4 Temel Performans Bileşeni</span>
              <h2>Puan Dökümüm</h2>
            </div>
            <span className="sp-chip sp-chip-accent" style={{ fontWeight: 700 }}>
              {points} / {maxPoints}
            </span>
          </div>

          <div className="sp-stack" style={{ gap: 10 }}>
            {pointItems.map(({ key, label, color, icon: Icon }) => {
              const val = league.my_points[key] || 0;
              const limit = league.point_limits[key] || 1;
              const pct = Math.min(100, Math.round((val / limit) * 100));
              return (
                <div key={key} className="sp-league-score-card">
                  <div className="sp-league-score-top">
                    <span className="sp-league-score-label">
                      <span
                        className="sp-league-score-ic"
                        style={{ backgroundColor: `${color}18`, color }}
                      >
                        <Icon size={14} />
                      </span>
                      <strong>{label}</strong>
                    </span>
                    <span className="sp-league-score-val">
                      <strong>{val}</strong> / {limit}
                    </span>
                  </div>
                  <div className="sp-clean-bar" style={{ height: 7 }}>
                    <div
                      className="sp-clean-bar-fill"
                      style={{ width: `${pct}%`, backgroundColor: color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <details className="sp-league-rules">
            <summary>
              <HelpCircle size={14} />
              <span>Puanlar nasıl hesaplanır?</span>
            </summary>
            <ul>
              <li>
                <strong>Sınav Performansı:</strong> Bu ay ulaştığın en yüksek TYT ve alan neti
                kademelerine göre hesaplanır.
              </li>
              <li>
                <strong>Gelişim:</strong> İlk üç denemeye göre bu ayki deneme ortalaman
                yükseldikçe ek puan kazanırsın.
              </li>
              <li>
                <strong>Ödev Disiplini:</strong> Bu aya düşen ödevlerin tamamlanma ve zamanında
                hazırlık oranına göre hesaplanır.
              </li>
              <li>
                <strong>Çalışma Planı:</strong> Haftalık program blokları ve kişisel soru
                hedeflerinin tamamlanma oranından gelir.
              </li>
            </ul>
          </details>
        </section>
      </div>
    </div>
  );
}
