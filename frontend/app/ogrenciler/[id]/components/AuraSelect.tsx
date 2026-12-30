"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import "@/components/ui/aura-select.css";

export interface AuraSelectOption {
  value: string;
  label: string;
}

interface AuraSelectProps {
  id?: string;
  value: string;
  options: AuraSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  size?: "md" | "sm";
  className?: string;
  style?: React.CSSProperties;
  onChange: (value: string) => void;
  ariaLabel?: string;
}

export default function AuraSelect({
  id,
  value,
  options,
  placeholder = "Seçiniz...",
  disabled = false,
  size = "md",
  className = "",
  style,
  onChange,
  ariaLabel,
}: AuraSelectProps) {
  const autoId = useId();
  const listboxId = `${id || autoId}-listbox`;
  const [open, setOpen] = useState(false);
  const [flipUp, setFlipUp] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const selectedOption = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const openMenu = () => {
    if (disabled) return;
    if (wrapRef.current) {
      const rect = wrapRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setFlipUp(spaceBelow < 240 && rect.top > 240);
    }
    const idx = options.findIndex((o) => o.value === value);
    setActiveIdx(idx >= 0 ? idx : 0);
    setOpen(true);
  };

  const handleToggle = () => {
    if (open) setOpen(false);
    else openMenu();
  };

  const handlePick = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openMenu();
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((prev) => Math.min(options.length - 1, prev + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((prev) => Math.max(0, prev - 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (activeIdx >= 0 && options[activeIdx]) {
        handlePick(options[activeIdx].value);
      }
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  const visibleText = selectedOption ? selectedOption.label : placeholder;
  const computedAriaLabel = ariaLabel
    ? visibleText &&
      !ariaLabel.toLocaleLowerCase("tr").includes(visibleText.toLocaleLowerCase("tr"))
      ? `${visibleText} — ${ariaLabel}`
      : ariaLabel
    : undefined;

  return (
    <div
      className={`ogd-aselect${size === "sm" ? " is-sm" : ""}${open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
      style={style}
      ref={wrapRef}
    >
      <button
        id={id}
        type="button"
        className={`ogd-aselect-trigger${selectedOption ? "" : " is-placeholder"}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={computedAriaLabel}
        disabled={disabled}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
      >
        <span className="ogd-aselect-value">
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          size={16}
          strokeWidth={2.2}
          className={`ogd-aselect-chevron${open ? " is-open" : ""}`}
        />
      </button>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className={`ogd-aselect-menu${flipUp ? " is-up" : ""}`}
          tabIndex={-1}
        >
          {options.length === 0 ? (
            <li className="ogd-aselect-empty">Seçenek bulunamadı</li>
          ) : (
            options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isActive = idx === activeIdx;
              return (
                <li
                  key={`${opt.value}-${idx}`}
                  role="option"
                  aria-selected={isSelected}
                  className={`ogd-aselect-option${isSelected ? " is-selected" : ""}${isActive ? " is-active" : ""}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handlePick(opt.value);
                  }}
                >
                  <span className="ogd-aselect-option-label">{opt.label}</span>
                  {isSelected && <Check size={15} strokeWidth={2.5} className="ogd-aselect-check" />}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
