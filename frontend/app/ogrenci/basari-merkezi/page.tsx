'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Award, Flame, Trophy } from 'lucide-react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import StudentAreaLeague from '@/components/student/StudentAreaLeague';
import StudentAchievementsArena from '@/components/student/StudentAchievementsArena';

const sections = [
  { id: 'goals', label: 'İlerleme & Rozetler', icon: Award },
  { id: 'league', label: 'Alan Ligim', icon: Trophy },
  { id: 'focus-league', label: 'Odak Ligi', icon: Flame },
] as const;

type CenterSection = (typeof sections)[number]['id'];

function resolveSectionFromQuery(raw: string | null): CenterSection {
  if (raw === 'alan-ligi' || raw === 'league') return 'league';
  if (raw === 'odak-ligi' || raw === 'lig' || raw === 'focus-league') return 'focus-league';
  return 'goals';
}

function StudentAchievementCenterInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get('tab');
  const [section, setSection] = useState<CenterSection>(() => resolveSectionFromQuery(rawTab));

  useEffect(() => {
    setSection(resolveSectionFromQuery(rawTab));
  }, [rawTab]);

  const handleSelectSection = (next: CenterSection) => {
    setSection(next);
    const qs = new URLSearchParams(searchParams.toString());
    if (next === 'league') qs.set('tab', 'alan-ligi');
    else if (next === 'focus-league') qs.set('tab', 'odak-ligi');
    else qs.delete('tab');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    router.replace(`/ogrenci/basari-merkezi${suffix}`, { scroll: false });
  };

  return (
    <div className="sp-stack" style={{ gap: 16 }}>
      <header className="sp-card sp-trophy-shell-header">
        <div className="sp-trophy-shell-top">
          <div>
            <span className="sp-eyebrow">Rozetler, Seviye &amp; Kurum Ligleri</span>
            <h1 style={{ margin: '3px 0 0', fontSize: 22 }}>Başarı Merkezi</h1>
          </div>

          <nav
            className="sp-trophy-nav-tabs"
            role="tablist"
            aria-label="Başarı Merkezi bölümleri"
          >
            {sections.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                className="sp-trophy-nav-tab"
                data-active={section === id ? '1' : '0'}
                aria-selected={section === id}
                onClick={() => handleSelectSection(id)}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>
      </header>

      {section === 'league' ? (
        <StudentAreaLeague />
      ) : section === 'focus-league' ? (
        <StudentAchievementsArena mode="league" />
      ) : (
        <StudentAchievementsArena mode="goals" />
      )}
    </div>
  );
}

export default function StudentAchievementCenterPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Başarı merkezi yükleniyor…" />}>
      <StudentAchievementCenterInner />
    </Suspense>
  );
}
