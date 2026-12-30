'use client';

import { acquireScrollLock, releaseScrollLock } from '@/hooks/useModalScrollLock';
import { useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import '@/components/coach/coach-action-modals.css';

export interface CoachActionSheetProps {
  title: string;
  subtitle?: string;
  studentName?: string;
  icon?: React.ReactNode;
  tone?: 'brand' | 'danger' | 'warn';
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'default' | 'full';
}

export default function CoachActionSheet({
  title,
  subtitle,
  studentName,
  icon,
  tone = 'brand',
  onClose,
  children,
  footer,
  size = 'default',
}: CoachActionSheetProps) {
  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  useEffect(() => {
        acquireScrollLock();
    return () => {
      releaseScrollLock();
    };
  }, []);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [handleClose]);

  if (typeof document === 'undefined') return null;

  const sheetClass = [
    'cam-sheet',
    size === 'full' ? 'is-full' : '',
    tone === 'danger' ? 'is-danger' : tone === 'warn' ? 'is-warn' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return createPortal(
    <div className="cam-overlay" onClick={handleClose} role="presentation">
      <div
        className={sheetClass}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="coach-action-sheet-title"
        aria-modal="true"
      >
        {size !== 'full' && <div className="cam-handle" aria-hidden="true" />}

        <div className="cam-head">
          <div className="cam-head-left">
            {icon ? <div className="cam-icon-tile" aria-hidden="true">{icon}</div> : null}
            <div className="cam-head-text">
              <div className="cam-title-row">
                <h2 id="coach-action-sheet-title" className="cam-title">
                  {title}
                </h2>
                {studentName && (
                  <span className="cam-student-chip" title={studentName}>
                    {studentName}
                  </span>
                )}
              </div>
              {subtitle && <p className="cam-subtitle">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            className="cam-close"
            onClick={handleClose}
            aria-label="Kapat"
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className={`cam-body${size === 'full' ? ' is-full' : ''}`}>
          {children}
        </div>

        {footer && <div className="cam-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
