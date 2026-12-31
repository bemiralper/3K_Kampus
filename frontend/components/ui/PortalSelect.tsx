'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import s from './PortalSelect.module.css';

export interface PortalSelectOption {
  value: string | number;
  label: string;
  disabled?: boolean;
}

interface PortalSelectProps {
  value: string | number;
  options: PortalSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  id?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  style?: CSSProperties;
  align?: 'left' | 'right';
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  searchable?: boolean;
}

export default function PortalSelect({
  value,
  options,
  onChange,
  placeholder = 'Seçiniz',
  id,
  ariaLabel,
  disabled = false,
  className,
  triggerClassName,
  style,
  align = 'left',
  size = 'md',
  fullWidth = false,
  searchable,
}: PortalSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(-1);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const strValue = String(value ?? '');
  const selected = useMemo(
    () => options.find((opt) => String(opt.value) === strValue) ?? null,
    [options, strValue],
  );

  const showSearch = searchable ?? options.length >= 12;

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    if (!q) return options;
    return options.filter((opt) => opt.label.toLocaleLowerCase('tr-TR').includes(q));
  }, [options, query]);

  const positionMenu = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const maxW = Math.min(360, window.innerWidth - 16);
    const minW = Math.min(Math.max(rect.width, 168), maxW);
    const renderedW = menuRef.current ? menuRef.current.getBoundingClientRect().width : minW;
    const effectiveW = Math.min(Math.max(renderedW, minW), maxW);

    let left = align === 'right' ? rect.right - effectiveW : rect.left;
    if (left + effectiveW > window.innerWidth - 8) left = window.innerWidth - effectiveW - 8;
    if (left < 8) left = 8;

    const estH = Math.min(320, filtered.length * 34 + (showSearch ? 46 : 12));
    const spaceBelow = window.innerHeight - rect.bottom - 10;
    const openUp = spaceBelow < estH && rect.top > spaceBelow;

    setMenuStyle({
      left,
      minWidth: minW,
      maxWidth: maxW,
      width: 'max-content',
      ...(openUp
        ? { bottom: Math.max(8, window.innerHeight - rect.top + 6) }
        : { top: rect.bottom + 6 }),
    });
  }, [align, filtered.length, showSearch]);

  useLayoutEffect(() => {
    if (!open) return;
    positionMenu();
  }, [open, positionMenu]);

  useEffect(() => {
    if (!open) return;
    if (showSearch) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onReposition = () => positionMenu();

    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc, true);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc, true);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, positionMenu, showSearch]);

  const openMenu = () => {
    if (disabled) return;
    setQuery('');
    const idx = options.findIndex((o) => String(o.value) === strValue);
    setActiveIdx(idx >= 0 ? idx : 0);
    setOpen(true);
  };

  const commit = (opt: PortalSelectOption | undefined) => {
    if (!opt || opt.disabled) return;
    onChange(String(opt.value));
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      setActiveIdx((i) => {
        if (!filtered.length) return -1;
        return (i + delta + filtered.length) % filtered.length;
      });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) openMenu();
      else if (activeIdx >= 0) commit(filtered[activeIdx]);
    }
  };

  return (
    <div
      className={`${s.root}${fullWidth ? ` ${s.fullWidth}` : ''}${className ? ` ${className}` : ''}`}
      style={style}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        className={`${s.trigger}${size === 'sm' ? ` ${s.sm}` : ''}${open ? ` ${s.open}` : ''}${
          triggerClassName ? ` ${triggerClassName}` : ''
        }`}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className={`${s.label}${!selected ? ` ${s.placeholder}` : ''}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown size={14} className={s.chevron} aria-hidden="true" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div ref={menuRef} className={s.menu} style={menuStyle}>
            {showSearch && (
              <div className={s.searchWrap}>
                <Search size={13} className={s.searchIcon} aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="text"
                  className={s.searchInput}
                  placeholder="Ara..."
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : -1));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setActiveIdx((i) =>
                        filtered.length ? (i - 1 + filtered.length) % filtered.length : -1,
                      );
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      commit(filtered[activeIdx]);
                    }
                  }}
                />
              </div>
            )}

            <ul className={s.list} role="listbox" aria-label={ariaLabel}>
              {filtered.length === 0 ? (
                <li className={s.empty}>Sonuç bulunamadı</li>
              ) : (
                filtered.map((opt, idx) => {
                  const isSel = String(opt.value) === strValue;
                  const isAct = idx === activeIdx;
                  return (
                    <li key={String(opt.value)} role="option" aria-selected={isSel}>
                      <button
                        type="button"
                        disabled={opt.disabled}
                        className={`${s.opt}${isSel ? ` ${s.optSelected}` : ''}${
                          isAct ? ` ${s.optActive}` : ''
                        }`}
                        onMouseEnter={() => setActiveIdx(idx)}
                        onClick={() => commit(opt)}
                      >
                        <span>{opt.label}</span>
                        {isSel && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </div>,
          triggerRef.current?.closest('dialog') ?? document.body,
        )}
    </div>
  );
}
