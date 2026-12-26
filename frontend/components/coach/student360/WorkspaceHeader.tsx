'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CalendarPlus,
  MoreHorizontal,
  PanelRight,
  PanelRightClose,
  Pin,
  PinOff,
  RefreshCw,
} from 'lucide-react';
import type { CoachStudentProfileData, Student360ActionId } from '@/lib/coach-api';
import { COACH_RISK_LABELS, normalizeCoachRiskLevel } from '@/lib/coach-constants';

interface WorkspaceHeaderProps {
  profile: CoachStudentProfileData;
  backHref?: string;
  pinned?: boolean;
  onTogglePin?: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  railOpen?: boolean;
  onToggleRail?: () => void;
  onAction?: (action: Student360ActionId) => void;
}

export default function WorkspaceHeader({
  profile,
  backHref = '/coach/ogrenciler',
  pinned = false,
  onTogglePin,
  onRefresh,
  refreshing = false,
  railOpen = true,
  onToggleRail,
  onAction,
}: WorkspaceHeaderProps) {
  const { student, risk } = profile;
  const riskLevel = normalizeCoachRiskLevel(risk?.level ?? risk?.label);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <header className="s360r-header">
      <div className="s360r-header-left">
        <Link href={backHref} className="s360r-back" aria-label="Öğrenci listesine dön">
          <ArrowLeft size={15} />
          <span>Öğrencilerim</span>
        </Link>
        <span className="s360r-header-sep" aria-hidden>
          /
        </span>
        <div className="s360r-header-title-group">
          <h1 className="s360r-header-name" title={student.full_name}>
            {student.full_name}
          </h1>
          {riskLevel && (
            <span className={`s360r-header-risk is-${riskLevel}`}>
              {riskLevel === 'high' && <AlertTriangle size={12} />}
              Risk: {COACH_RISK_LABELS[riskLevel]}
            </span>
          )}
        </div>
      </div>

      <div className="s360r-header-actions">
        {onAction && (
          <>
            <button
              type="button"
              className="s360r-btn is-primary"
              onClick={() => onAction('gorusme-ekle')}
            >
              <CalendarPlus size={15} />
              <span>Görüşme</span>
            </button>
            <button
              type="button"
              className="s360r-btn"
              onClick={() => onAction('odev-ver')}
            >
              <BookOpen size={15} />
              <span>Ödev Ver</span>
            </button>
          </>
        )}

        {onToggleRail && (
          <button
            type="button"
            className={`s360r-btn is-icon${railOpen ? ' is-panel-on' : ''}`}
            aria-label={railOpen ? 'Bağlam panelini gizle' : 'Bağlam panelini göster'}
            aria-pressed={railOpen}
            title={railOpen ? 'Öğrenci panelini gizle' : 'Öğrenci panelini göster'}
            onClick={onToggleRail}
          >
            {railOpen ? <PanelRightClose size={16} /> : <PanelRight size={16} />}
          </button>
        )}

        <div className="s360r-more-wrap" ref={menuRef}>
          <button
            type="button"
            className="s360r-btn is-icon"
            aria-label="Diğer işlemler"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <MoreHorizontal size={17} />
          </button>

          {menuOpen && (
            <div className="s360r-more-menu" role="menu">
              {onTogglePin && (
                <button
                  type="button"
                  role="menuitem"
                  className="s360r-more-item"
                  onClick={() => {
                    onTogglePin();
                    setMenuOpen(false);
                  }}
                >
                  {pinned ? <PinOff size={15} /> : <Pin size={15} />}
                  <span>{pinned ? 'Sabitlemeyi kaldır' : 'Öğrenciyi sabitle'}</span>
                </button>
              )}
              {onRefresh && (
                <button
                  type="button"
                  role="menuitem"
                  className="s360r-more-item"
                  disabled={refreshing}
                  onClick={() => {
                    onRefresh();
                    setMenuOpen(false);
                  }}
                >
                  <RefreshCw size={15} />
                  <span>Verileri yenile</span>
                </button>
              )}
              {onAction && (
                <>
                  <div className="s360r-more-divider" />
                  <button
                    type="button"
                    role="menuitem"
                    className="s360r-more-item is-danger"
                    onClick={() => {
                      setMenuOpen(false);
                      onAction('risk');
                    }}
                  >
                    <AlertTriangle size={15} />
                    <span>Risk bildir</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export function WorkspaceHeaderSkeleton() {
  return (
    <header className="s360r-header">
      <div className="s360r-header-left">
        <div className="coach-skeleton" style={{ width: 112, height: 32, borderRadius: 10 }} />
        <div className="coach-skeleton" style={{ width: 180, height: 22, borderRadius: 8 }} />
      </div>
      <div className="s360r-header-actions">
        <div className="coach-skeleton" style={{ width: 100, height: 36, borderRadius: 10 }} />
        <div className="coach-skeleton" style={{ width: 100, height: 36, borderRadius: 10 }} />
        <div className="coach-skeleton" style={{ width: 36, height: 36, borderRadius: 10 }} />
      </div>
    </header>
  );
}
