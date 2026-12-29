'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Check, ChevronDown, Search, Trash2, UserRound, X } from 'lucide-react';
import { trIncludes } from '@/lib/text-format';

export type AuraTeacherOption = {
  id: number;
  name: string;
  branch: string;
  load: number;
  matched: boolean;
  contractNote?: string | null;
};

export type AuraCourseOption = {
  id: number;
  name: string;
  code: string;
};

export function getInitialsTr(name: string | null | undefined): string {
  const parts = (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr-TR');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr-TR');
}

type PortalPos = {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  flipUp: boolean;
};

function computePortalPos(triggerEl: HTMLElement, minWidth: number): PortalPos {
  const rect = triggerEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pad = 8;
  const gap = 6;
  const width = Math.min(Math.max(rect.width, minWidth), vw - pad * 2);
  let left = rect.left;
  if (left + width > vw - pad) {
    left = vw - pad - width;
  }
  if (left < pad) left = pad;

  const spaceBelow = vh - rect.bottom - gap - pad;
  const spaceAbove = rect.top - gap - pad;
  const preferred = 340;
  const flipUp = spaceBelow < 260 && spaceAbove > spaceBelow;

  if (flipUp) {
    return {
      bottom: Math.max(pad, vh - rect.top + gap),
      left,
      width,
      maxHeight: Math.min(preferred, Math.max(180, spaceAbove)),
      flipUp: true,
    };
  }
  return {
    top: Math.max(pad, rect.bottom + gap),
    left,
    width,
    maxHeight: Math.min(preferred, Math.max(180, spaceBelow)),
    flipUp: false,
  };
}

function usePortalDropdown(
  open: boolean,
  onClose: () => void,
  triggerRef: RefObject<HTMLButtonElement | null>,
  menuRef: RefObject<HTMLDivElement | null>,
  searchRef: RefObject<HTMLInputElement | null>,
  minWidth: number,
) {
  const [pos, setPos] = useState<PortalPos | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    if (!triggerRef.current) return;
    setPos(computePortalPos(triggerRef.current, minWidth));
  }, [open, minWidth, triggerRef]);

  const menuReady = pos !== null;

  useEffect(() => {
    if (!open || !menuReady) return;
    const raf = window.requestAnimationFrame(() => {
      if (window.innerWidth >= 768) {
        searchRef.current?.focus({ preventScroll: true });
      }
    });

    const handlePointerDown = (e: MouseEvent) => {
      if (!(e.target instanceof Node)) return;
      if (triggerRef.current?.contains(e.target)) return;
      if (menuRef.current?.contains(e.target)) return;
      onClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        triggerRef.current?.focus({ preventScroll: true });
      }
    };

    const reposition = (e?: Event) => {
      if (e && e.target instanceof Node && menuRef.current?.contains(e.target)) {
        return;
      }
      if (!triggerRef.current) return;
      const rect = triggerRef.current.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        onClose();
        return;
      }
      setPos(computePortalPos(triggerRef.current, minWidth));
    };

    const handleWheel = (e: WheelEvent) => {
      const menu = menuRef.current;
      if (!menu) return;
      const list = menu.querySelector<HTMLElement>('.pk-picker-list');
      const target = e.target;
      if (!list || !(target instanceof Node) || !list.contains(target)) {
        e.preventDefault();
        return;
      }
      const maxScroll = list.scrollHeight - list.clientHeight;
      if (maxScroll <= 0) {
        e.preventDefault();
        return;
      }
      if ((e.deltaY < 0 && list.scrollTop <= 0) || (e.deltaY > 0 && list.scrollTop >= maxScroll - 1)) {
        e.preventDefault();
      }
    };

    const menuEl = menuRef.current;
    menuEl?.addEventListener('wheel', handleWheel, { passive: false });
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.cancelAnimationFrame(raf);
      menuEl?.removeEventListener('wheel', handleWheel);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open, menuReady, minWidth, onClose, triggerRef, menuRef, searchRef]);

  return { mounted, pos };
}

type AuraTeacherPickerProps = {
  value: number | null;
  fallbackName?: string | null;
  warningLabel?: string | null;
  options: AuraTeacherOption[];
  placeholder?: string;
  disabled?: boolean;
  variant?: 'row' | 'field';
  ariaLabel?: string;
  onChange: (teacherId: number | null) => void;
};

export function AuraTeacherPicker({
  value,
  fallbackName,
  warningLabel,
  options,
  placeholder = 'Öğretmen seçin',
  disabled = false,
  variant = 'row',
  ariaLabel = 'Öğretmen seç',
  onChange,
}: AuraTeacherPickerProps) {
  const autoId = useId();
  const listboxId = `${autoId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  const selected = useMemo(
    () => (value != null ? options.find((o) => o.id === value) || null : null),
    [options, value],
  );

  const closeMenu = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  const { mounted, pos } = usePortalDropdown(open, closeMenu, triggerRef, menuRef, searchRef, 320);

  const { matched, others, flat } = useMemo(() => {
    const q = query.trim();
    const filtered = q
      ? options.filter((o) => trIncludes(`${o.name} ${o.branch}`, q))
      : options;
    const m = filtered.filter((o) => o.matched);
    const oth = filtered.filter((o) => !o.matched);
    return { matched: m, others: oth, flat: [...m, ...oth] };
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    if (query.trim()) {
      setActiveIdx(0);
      return;
    }
    const idx = value != null ? flat.findIndex((o) => o.id === value) : -1;
    setActiveIdx(idx >= 0 ? idx : 0);
  }, [open, query, value, flat.length]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIdx]);

  const handleToggle = () => {
    if (disabled) return;
    if (open) closeMenu();
    else {
      setQuery('');
      setOpen(true);
    }
  };

  const handlePick = (nextId: number | null) => {
    onChange(nextId);
    closeMenu();
    triggerRef.current?.focus({ preventScroll: true });
  };

  const handleKeyDown = (e: ReactKeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setQuery('');
        setOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flat.length > 0) setActiveIdx((prev) => Math.min(flat.length - 1, prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flat.length > 0) setActiveIdx((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (flat[activeIdx]) handlePick(flat[activeIdx].id);
    } else if (e.key === 'Tab') {
      closeMenu();
    }
  };

  const displayName = selected?.name || fallbackName || null;
  const loadClass = (load: number) =>
    load >= 30 ? ' is-high' : load === 0 ? ' is-zero' : '';

  const renderItem = (item: AuraTeacherOption, flatIndex: number) => {
    const isSelected = item.id === value;
    const isActive = flatIndex === activeIdx;
    return (
      <button
        key={item.id}
        ref={(el) => {
          optionRefs.current[flatIndex] = el;
        }}
        type="button"
        role="option"
        aria-selected={isSelected}
        className={`pk-picker-item${isSelected ? ' is-selected' : ''}${isActive ? ' is-active' : ''}`}
        onMouseEnter={() => setActiveIdx(flatIndex)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => handlePick(item.id)}
      >
        <span
          className={`pk-picker-avatar${item.matched || isSelected ? ' is-accent' : ''}`}
          aria-hidden
        >
          {getInitialsTr(item.name)}
        </span>
        <span className="pk-picker-meta">
          <span className="pk-picker-name">{item.name}</span>
          <span className="pk-picker-sub-row">
            <span className="pk-picker-sub">{item.branch || 'Branş belirtilmemiş'}</span>
            {item.contractNote && (
              <span className="pk-picker-note-pill">{item.contractNote}</span>
            )}
          </span>
        </span>
        <span className="pk-picker-tail">
          <span className={`pk-picker-load${loadClass(item.load)}`} title="Toplam haftalık ders yükü">
            {item.load}s
          </span>
          {isSelected && <Check size={15} strokeWidth={2.5} className="pk-picker-check" aria-hidden />}
        </span>
      </button>
    );
  };

  return (
    <div className={`pk-picker pk-picker--${variant}${open ? ' is-open' : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        className={`pk-picker-trigger${displayName ? '' : ' is-empty'}${warningLabel ? ' is-warn' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
      >
        {displayName ? (
          <>
            <span
              className={`pk-picker-avatar pk-picker-avatar--sm ${warningLabel ? 'is-danger' : 'is-accent'}`}
              aria-hidden
            >
              {getInitialsTr(displayName)}
            </span>
            <span className="pk-picker-trigger-meta">
              <span className="pk-picker-trigger-name">{displayName}</span>
              {warningLabel ? (
                <span className="pk-picker-trigger-sub is-danger">{warningLabel}</span>
              ) : (
                (selected?.branch || selected?.contractNote) && (
                  <span className="pk-picker-trigger-sub">
                    {[selected.branch, selected.contractNote].filter(Boolean).join(' · ')}
                  </span>
                )
              )}
            </span>
            {warningLabel ? (
              <span className="pk-picker-warn-pill" title="Bu öğretmenin kaydı pasif veya feshedilmiş; yeni bir öğretmen seçin">
                {warningLabel}
              </span>
            ) : (
              selected && (
                <span
                  className={`pk-picker-load pk-picker-load--trig${loadClass(selected.load)}`}
                  title="Toplam haftalık ders yükü"
                >
                  {selected.load}s
                </span>
              )
            )}
          </>
        ) : (
          <>
            <span className="pk-picker-avatar pk-picker-avatar--sm is-empty" aria-hidden>
              <UserRound size={13} strokeWidth={2.2} />
            </span>
            <span className="pk-picker-placeholder">{placeholder}</span>
          </>
        )}
        <ChevronDown size={15} strokeWidth={2.2} className="pk-picker-chevron" aria-hidden />
      </button>

      {mounted &&
        open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            className={`pk-portal pk-picker-menu${pos.flipUp ? ' is-up' : ''}`}
            style={{
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
            }}
            onKeyDown={handleKeyDown}
          >
            <div className="pk-picker-search-wrap">
              <div className="pk-picker-search">
                <Search size={14} strokeWidth={2.2} className="pk-picker-search-ico" aria-hidden />
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  placeholder="Öğretmen veya branş ara…"
                  aria-label="Öğretmen veya branş ara"
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    className="pk-picker-search-clear"
                    aria-label="Aramayı temizle"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setQuery('');
                      searchRef.current?.focus();
                    }}
                  >
                    <X size={13} strokeWidth={2.4} />
                  </button>
                )}
              </div>
            </div>

            <div id={listboxId} role="listbox" className="pk-picker-list">
              {flat.length === 0 ? (
                <div className="pk-picker-empty">Eşleşen öğretmen bulunamadı.</div>
              ) : (
                <>
                  {matched.length > 0 && (
                    <div className="pk-picker-group">
                      {others.length > 0 && (
                        <div className="pk-picker-group-head">
                          <span>Branş eşleşen</span>
                          <em>{matched.length}</em>
                        </div>
                      )}
                      {matched.map((item, i) => renderItem(item, i))}
                    </div>
                  )}
                  {others.length > 0 && (
                    <div className="pk-picker-group">
                      {matched.length > 0 && (
                        <div className="pk-picker-group-head">
                          <span>Diğer öğretmenler</span>
                          <em>{others.length}</em>
                        </div>
                      )}
                      {others.map((item, i) => renderItem(item, matched.length + i))}
                    </div>
                  )}
                </>
              )}
            </div>

            {value != null && (
              <div className="pk-picker-footer">
                <button
                  type="button"
                  className="pk-picker-clear-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handlePick(null)}
                >
                  <Trash2 size={13} strokeWidth={2.1} aria-hidden />
                  <span>Atamayı kaldır</span>
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

type AuraCoursePickerProps = {
  value: number | null;
  options: AuraCourseOption[];
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  onChange: (courseId: number | null) => void;
};

export function AuraCoursePicker({
  value,
  options,
  placeholder = 'Ders seçin',
  disabled = false,
  ariaLabel = 'Ders seç',
  onChange,
}: AuraCoursePickerProps) {
  const autoId = useId();
  const listboxId = `${autoId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  const selected = useMemo(
    () => (value != null ? options.find((o) => o.id === value) || null : null),
    [options, value],
  );

  const closeMenu = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  const { mounted, pos } = usePortalDropdown(open, closeMenu, triggerRef, menuRef, searchRef, 290);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return options;
    return options.filter((o) => trIncludes(o.name, q));
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    if (query.trim()) {
      setActiveIdx(0);
      return;
    }
    const idx = value != null ? filtered.findIndex((o) => o.id === value) : -1;
    setActiveIdx(idx >= 0 ? idx : 0);
  }, [open, query, value, filtered.length]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIdx]);

  const handleToggle = () => {
    if (disabled) return;
    if (open) closeMenu();
    else {
      setQuery('');
      setOpen(true);
    }
  };

  const handlePick = (nextId: number | null) => {
    onChange(nextId);
    closeMenu();
    triggerRef.current?.focus({ preventScroll: true });
  };

  const handleKeyDown = (e: ReactKeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setQuery('');
        setOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) setActiveIdx((prev) => Math.min(filtered.length - 1, prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) setActiveIdx((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[activeIdx]) handlePick(filtered[activeIdx].id);
    } else if (e.key === 'Tab') {
      closeMenu();
    }
  };

  return (
    <div className={`pk-picker pk-picker--field${open ? ' is-open' : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        className={`pk-picker-trigger${selected ? '' : ' is-empty'}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
      >
        {selected ? (
          <>
            <span className="pk-picker-avatar pk-picker-avatar--sm is-accent" aria-hidden>
              <BookOpen size={13} strokeWidth={2.2} />
            </span>
            <span className="pk-picker-trigger-meta">
              <span className="pk-picker-trigger-name">{selected.name}</span>
            </span>
          </>
        ) : (
          <>
            <span className="pk-picker-avatar pk-picker-avatar--sm is-empty" aria-hidden>
              <BookOpen size={13} strokeWidth={2.2} />
            </span>
            <span className="pk-picker-placeholder">{placeholder}</span>
          </>
        )}
        <ChevronDown size={15} strokeWidth={2.2} className="pk-picker-chevron" aria-hidden />
      </button>

      {mounted &&
        open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            className={`pk-portal pk-picker-menu${pos.flipUp ? ' is-up' : ''}`}
            style={{
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
            }}
            onKeyDown={handleKeyDown}
          >
            <div className="pk-picker-search-wrap">
              <div className="pk-picker-search">
                <Search size={14} strokeWidth={2.2} className="pk-picker-search-ico" aria-hidden />
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  placeholder="Ders ara…"
                  aria-label="Ders ara"
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    className="pk-picker-search-clear"
                    aria-label="Aramayı temizle"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setQuery('');
                      searchRef.current?.focus();
                    }}
                  >
                    <X size={13} strokeWidth={2.4} />
                  </button>
                )}
              </div>
            </div>

            <div id={listboxId} role="listbox" className="pk-picker-list">
              {filtered.length === 0 ? (
                <div className="pk-picker-empty">Eşleşen ders bulunamadı.</div>
              ) : (
                filtered.map((item, idx) => {
                  const isSelected = item.id === value;
                  const isActive = idx === activeIdx;
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`pk-picker-item pk-picker-item--course${isSelected ? ' is-selected' : ''}${isActive ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handlePick(item.id)}
                    >
                      <span className="pk-picker-name">{item.name}</span>
                      {isSelected && (
                        <Check size={15} strokeWidth={2.5} className="pk-picker-check" aria-hidden />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
