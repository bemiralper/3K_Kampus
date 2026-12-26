'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  BookMarked,
  Box,
  CalendarClock,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  ETUT_NAV_ITEMS,
  etutHref,
  getEtutBasePath,
  isCoachEtutPath,
  type EtutTabKey,
} from '@/lib/etut-merkezi-routes';
import './etut-merkezi.css';

const ICONS: Record<EtutTabKey, ReactNode> = {
  salonlar: <BookMarked size={16} strokeWidth={2} aria-hidden />,
  kaynak: <Users size={16} strokeWidth={2} aria-hidden />,
  dolaplar: <Box size={16} strokeWidth={2} aria-hidden />,
  program: <CalendarClock size={16} strokeWidth={2} aria-hidden />,
  raporlar: <BarChart3 size={16} strokeWidth={2} aria-hidden />,
};

export function EtutShell({
  activeTab,
  title = 'Etüt Merkezi',
  subtitle = 'Salon, masa, dolap, yoklama ve raporlar tek merkezde',
  actions,
  isAdmin = false,
  children,
}: {
  activeTab: EtutTabKey;
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  isAdmin?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const basePath = getEtutBasePath(pathname);
  const isCoachMode = isCoachEtutPath(pathname);
  const showAdminBadge = isAdmin;

  return (
    <div className="etut-root">
      <header className="etut-header">
        <div className="etut-header-left">
          <div className="etut-header-icon">
            <BookMarked size={22} strokeWidth={2} aria-hidden />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 className="etut-title">{title}</h1>
              <span className={`etut-role-pill ${showAdminBadge ? '' : 'is-readonly'}`}>
                <ShieldCheck size={13} aria-hidden />
                {showAdminBadge ? 'Yönetici' : 'Koç Görünümü'}
              </span>
            </div>
            <p className="etut-subtitle">{subtitle}</p>
          </div>
        </div>
        {actions && <div className="etut-toolbar">{actions}</div>}
      </header>

      <nav className="etut-tabs" aria-label="Etüt Merkezi sekmeleri">
        {ETUT_NAV_ITEMS.map((item) => {
          const effectiveTab = activeTab === 'dolaplar' || activeTab === 'kaynak' ? 'salonlar' : activeTab;
          return (
            <Link
              key={item.key}
              href={etutHref(basePath, item.segment)}
              className={`etut-tab ${effectiveTab === item.key ? 'is-active' : ''}`}
            >
              {ICONS[item.key]}
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {children}
    </div>
  );
}
