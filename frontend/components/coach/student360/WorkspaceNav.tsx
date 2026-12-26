'use client';

import {
  BarChart3,
  BookOpenCheck,
  LayoutDashboard,
  MessageSquare,
  type LucideIcon,
} from 'lucide-react';

export type PrimarySectionId = 'ozet' | 'akademik' | 'sinavlar' | 'iletisim';

interface NavDef {
  id: PrimarySectionId;
  label: string;
  Icon: LucideIcon;
}

const PRIMARY_TABS: NavDef[] = [
  { id: 'ozet', label: 'Özet', Icon: LayoutDashboard },
  { id: 'akademik', label: 'Ödev & Plan', Icon: BookOpenCheck },
  { id: 'sinavlar', label: 'Sınavlar', Icon: BarChart3 },
  { id: 'iletisim', label: 'İletişim', Icon: MessageSquare },
];

interface WorkspaceNavProps {
  activeSection: PrimarySectionId;
  onSectionChange: (section: PrimarySectionId) => void;
  overdueCount?: number;
  disabled?: boolean;
}

export default function WorkspaceNav({
  activeSection,
  onSectionChange,
  overdueCount = 0,
  disabled = false,
}: WorkspaceNavProps) {
  return (
    <nav className="s360r-nav" aria-label="Öğrenci bölümleri" role="tablist">
      {PRIMARY_TABS.map(({ id, label, Icon }) => {
        const active = activeSection === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            className={`s360r-nav-tab${active ? ' is-active' : ''}`}
            disabled={disabled}
            onClick={() => onSectionChange(id)}
          >
            <Icon size={15} />
            <span>{label}</span>
            {id === 'akademik' && overdueCount > 0 && (
              <span className="s360r-nav-badge" aria-label={`${overdueCount} geciken ödev`}>
                {overdueCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
