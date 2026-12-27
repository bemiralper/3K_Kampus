'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  Box,
  CalendarClock,
  LayoutGrid,
  Users,
} from 'lucide-react';
import {
  ETUT_NAV_ITEMS,
  etutHref,
  getEtutBasePath,
  type EtutTabKey,
} from '@/lib/etut-merkezi-routes';
import './etut-merkezi.css';

const ICONS: Record<EtutTabKey, ReactNode> = {
  salonlar: <LayoutGrid size={14} strokeWidth={2} aria-hidden />,
  kaynak: <Users size={14} strokeWidth={2} aria-hidden />,
  dolaplar: <Box size={14} strokeWidth={2} aria-hidden />,
  program: <CalendarClock size={14} strokeWidth={2} aria-hidden />,
  raporlar: <BarChart3 size={14} strokeWidth={2} aria-hidden />,
};

export function EtutShell({
  activeTab,
  title = 'Etüt Merkezi',
  subtitle = 'Salon, masa, dolap, yoklama ve raporlar tek merkezde',
  actions,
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
  const effectiveTab = activeTab === 'dolaplar' || activeTab === 'kaynak' ? 'salonlar' : activeTab;

  return (
    <div className="etut-root">
      <header className="etut-topbar">
        <div className="etut-topbar-brand">
          <div className="etut-topbar-meta">
            <h1 className="etut-topbar-title">{title}</h1>
            {subtitle && <p className="etut-topbar-sub">{subtitle}</p>}
          </div>
        </div>

        <nav className="etut-mode-seg" aria-label="Görünümler">
          {ETUT_NAV_ITEMS.map((item) => {
            const isActive = effectiveTab === item.key;
            return isActive ? (
              <span key={item.key} className="etut-mode-btn is-active" aria-current="page">
                {ICONS[item.key]}
                <span>{item.label}</span>
              </span>
            ) : (
              <Link
                key={item.key}
                href={etutHref(basePath, item.segment)}
                className="etut-mode-btn"
              >
                {ICONS[item.key]}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {actions && <div className="etut-topbar-actions">{actions}</div>}
      </header>

      {children}
    </div>
  );
}
