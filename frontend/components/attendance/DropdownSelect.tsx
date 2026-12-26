'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import styles from './DropdownSelect.module.css';

export type DropdownOption = {
  value: string;
  label: string;
};

export default function DropdownSelect({
  value,
  options,
  ariaLabel,
  onChange,
  className,
  disabled = false,
}: {
  value: string;
  options: DropdownOption[];
  ariaLabel: string;
  onChange: (next: string) => void;
  className?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selected = options.find((opt) => opt.value === value) || options[0];

  return (
    <div ref={rootRef} className={`${styles.root} ${className || ''}`}>
      <button
        type="button"
        className={styles.trigger}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => { if (!disabled) setOpen((prev) => !prev); }}
      >
        <span className={styles.label}>{selected?.label ?? ''}</span>
        <ChevronDown size={14} className={styles.chevron} data-open={open || undefined} aria-hidden />
      </button>
      {open ? (
        <ul id={listId} role="listbox" aria-label={ariaLabel} className={styles.menu}>
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={active}>
                <button
                  type="button"
                  className={styles.option}
                  data-selected={active || undefined}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span>{opt.label}</span>
                  {active ? <Check size={14} aria-hidden /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
