'use client';

import { useState } from 'react';
import { Target, Trophy } from 'lucide-react';
import StudentAreaLeague from '@/components/student/StudentAreaLeague';
import StudentAchievementsArena from '@/components/student/StudentAchievementsArena';

const sections = [
  { id: 'goals', label: 'İlerleme', icon: Target },
  { id: 'league', label: 'Alan Ligim', icon: Trophy },
] as const;

export default function StudentAchievementCenterPage() {
  const [section, setSection] = useState<(typeof sections)[number]['id']>('goals');

  return (
    <div className="sp-stack">
      <header className="sp-card sp-yks-header">
        <h1>YKS Başarı Merkezi</h1>
        <nav className="sp-pill-bar" aria-label="YKS Başarı Merkezi bölümleri">
          {sections.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className="sp-pill"
              data-active={section === id ? '1' : '0'}
              aria-pressed={section === id}
              onClick={() => setSection(id)}
            >
              <Icon size={16} aria-hidden="true" /> {label}
            </button>
          ))}
        </nav>
      </header>
      {section === 'league' ? <StudentAreaLeague /> : <StudentAchievementsArena mode="goals" />}
    </div>
  );
}
