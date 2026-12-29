'use client';

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Popover } from 'antd';
import {
  CalendarOutlined,
  ClearOutlined,
  CopyOutlined,
  DisconnectOutlined,
  LockOutlined,
  MoreOutlined,
  UndoOutlined,
  UnlockOutlined,
} from '@ant-design/icons';
import type {
  AcademicScheduleVersion,
  ClassLessonPlanClassroom,
  WorkCalendar,
} from '@/lib/academic-api';

type Props = {
  readOnly: boolean;
  canWrite: boolean;
  termLocked: boolean;
  saving: boolean;
  versionId: number | null;
  isLinked: boolean;
  selectedClassroom: ClassLessonPlanClassroom | null;
  activeCalendar: WorkCalendar | null;
  linkedCount: number;
  filledCount: number;
  totalCount: number;
  totalFilledInCycle: number;
  undoDepth: number;
  versions: AcademicScheduleVersion[];
  onCopyFromClass: () => void;
  onEditHours: () => void;
  onUndo: () => void;
  onBulkPublish: (lock: boolean) => void;
  onOpenClearModal: () => void;
  onUnbindClass: () => void;
};

export default function IzgaraActionsMenu({
  readOnly,
  canWrite,
  termLocked,
  saving,
  versionId,
  isLinked,
  selectedClassroom,
  activeCalendar,
  linkedCount,
  filledCount,
  totalCount,
  totalFilledInCycle,
  undoDepth,
  versions,
  onCopyFromClass,
  onEditHours,
  onUndo,
  onBulkPublish,
  onOpenClearModal,
  onUnbindClass,
}: Props) {
  const [open, setOpen] = useState(false);
  const [isMac, setIsMac] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      setIsMac(/Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent));
    }
  }, []);

  const unlockedVersions = versions.filter((v) => !v.is_locked).length;
  const lockedVersions = versions.filter((v) => v.is_locked).length;
  const showPublishAll = versions.length > 1 && unlockedVersions > 0 && !termLocked;
  const showDraftAll = versions.length > 1 && lockedVersions > 0 && !termLocked;
  const canCopy = !readOnly && Boolean(versionId) && isLinked && linkedCount >= 2;
  const canClear = !readOnly && Boolean(versionId) && isLinked && totalFilledInCycle > 0;
  const canUnbind = !readOnly && isLinked && Boolean(selectedClassroom);

  const runAction = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const container = menuRef.current;
    if (!container) return;
    const items = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'),
    );
    if (!items.length) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIdx = 0;
    if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = items.length - 1;
    } else if (e.key === 'ArrowDown') {
      nextIdx = idx < 0 ? 0 : (idx + 1) % items.length;
    } else {
      nextIdx = idx <= 0 ? items.length - 1 : idx - 1;
    }
    items[nextIdx]?.focus();
  };

  const clearSubtitle = (() => {
    if (totalFilledInCycle === 0) return 'Temizlenecek yerleşim bulunmuyor';
    if (selectedClassroom && filledCount > 0) {
      return `${selectedClassroom.ad} (${filledCount} ders), seçili sınıflar veya tümü`;
    }
    return `Programdaki ${totalFilledInCycle} yerleşimi boşalt`;
  })();

  const content = (
    <div
      ref={menuRef}
      className="pk-act-menu"
      role="menu"
      aria-label="Program işlemleri"
      onKeyDown={onMenuKeyDown}
    >
      <div className="pk-act-head">
        <div className="pk-act-head-main">
          <strong>{selectedClassroom?.ad || activeCalendar?.name || 'Program'}</strong>
          {selectedClassroom && activeCalendar && <span>{activeCalendar.name}</span>}
        </div>
        {isLinked && totalCount > 0 && (
          <span className={`pk-act-head-pill${filledCount > 0 ? ' is-filled' : ''}`}>
            {filledCount}/{totalCount} saat
          </span>
        )}
      </div>

      <div className="pk-act-group">
        <button
          type="button"
          role="menuitem"
          className="pk-act-item"
          disabled={!canCopy}
          onClick={() => runAction(onCopyFromClass)}
        >
          <span className="pk-act-ico is-blue" aria-hidden="true">
            <CopyOutlined />
          </span>
          <span className="pk-act-text">
            <strong>Düzen kopyala</strong>
            <span>
              {linkedCount < 2
                ? 'Kopyalamak için en az 2 bağlı sınıf gerekir'
                : `Başka sınıfın düzenini ${selectedClassroom?.ad || 'bu sınıfa'} uygula`}
            </span>
          </span>
        </button>

        <button
          type="button"
          role="menuitem"
          className="pk-act-item"
          disabled={!canWrite}
          onClick={() => runAction(onEditHours)}
        >
          <span className="pk-act-ico is-slate" aria-hidden="true">
            <CalendarOutlined />
          </span>
          <span className="pk-act-text">
            <strong>Saatleri düzenle</strong>
            <span>Gün ve ders saatlerini 1. adımdan güncelle</span>
          </span>
        </button>

        {undoDepth > 0 && !readOnly && (
          <button
            type="button"
            role="menuitem"
            className="pk-act-item"
            disabled={saving}
            onClick={() => runAction(onUndo)}
          >
            <span className="pk-act-ico is-blue" aria-hidden="true">
              <UndoOutlined />
            </span>
            <span className="pk-act-text">
              <strong>Son işlemi geri al</strong>
              <span>Son yerleştirme veya temizlemeyi geri çevir</span>
            </span>
            <kbd className="pk-act-kbd" aria-hidden="true">
              {isMac ? '⌘Z' : 'Ctrl+Z'}
            </kbd>
          </button>
        )}
      </div>

      {(showPublishAll || showDraftAll) && (
        <>
          <div className="pk-act-sep" role="separator" aria-hidden="true" />
          <div className="pk-act-group">
            {showPublishAll && (
              <button
                type="button"
                role="menuitem"
                className="pk-act-item"
                disabled={saving}
                onClick={() => runAction(() => onBulkPublish(true))}
              >
                <span className="pk-act-ico is-green" aria-hidden="true">
                  <LockOutlined />
                </span>
                <span className="pk-act-text">
                  <strong>Tüm programları yayınla</strong>
                  <span>{unlockedVersions} taslak programı kilitleyip yayına al</span>
                </span>
              </button>
            )}
            {showDraftAll && (
              <button
                type="button"
                role="menuitem"
                className="pk-act-item"
                disabled={saving}
                onClick={() => runAction(() => onBulkPublish(false))}
              >
                <span className="pk-act-ico is-amber" aria-hidden="true">
                  <UnlockOutlined />
                </span>
                <span className="pk-act-text">
                  <strong>Tümünü taslağa al</strong>
                  <span>{lockedVersions} yayındaki programı düzenlemeye aç</span>
                </span>
              </button>
            )}
          </div>
        </>
      )}

      {(isLinked || selectedClassroom) && (
        <>
          <div className="pk-act-sep" role="separator" aria-hidden="true" />
          <div className="pk-act-group">
            <button
              type="button"
              role="menuitem"
              className="pk-act-item is-caution"
              disabled={!canClear}
              onClick={() => runAction(onOpenClearModal)}
            >
              <span className="pk-act-ico is-danger" aria-hidden="true">
                <ClearOutlined />
              </span>
              <span className="pk-act-text">
                <strong>Yerleşimleri temizle</strong>
                <span>{clearSubtitle}</span>
              </span>
            </button>

            {selectedClassroom && isLinked && (
              <button
                type="button"
                role="menuitem"
                className="pk-act-item is-caution"
                disabled={!canUnbind}
                onClick={() => runAction(onUnbindClass)}
              >
                <span className="pk-act-ico is-danger" aria-hidden="true">
                  <DisconnectOutlined />
                </span>
                <span className="pk-act-text">
                  <strong>Sınıfı programdan ayır</strong>
                  <span>{selectedClassroom.ad} sınıfını bu saat programından çıkar</span>
                </span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => setOpen(next)}
      trigger="click"
      placement="bottomRight"
      arrow={false}
      rootClassName="pk-portal pk-actions-popover"
      content={content}
      destroyOnHidden
    >
      <button
        ref={triggerRef}
        type="button"
        className={`pk-s2-icon-btn${open ? ' is-open' : ''}`}
        aria-label="Program işlemleri"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MoreOutlined />
      </button>
    </Popover>
  );
}
