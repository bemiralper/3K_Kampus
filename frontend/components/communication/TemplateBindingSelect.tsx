"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, Star } from "lucide-react";
import { trIncludes } from "@/lib/text-format";

export interface TemplateBindingOption {
  id: string;
  name: string;
  meta?: string;
  groupKey?: string;
  groupLabel?: string;
  status?: string;
  recommended?: boolean;
}

interface TemplateBindingSelectProps {
  id: string;
  label: string;
  value: string;
  emptyLabel: string;
  options: TemplateBindingOption[];
  eventGroup: string;
  disabled?: boolean;
  hint?: string;
  onChange: (id: string) => void;
}

export default function TemplateBindingSelect({
  id,
  label,
  value,
  emptyLabel,
  options,
  eventGroup,
  disabled,
  hint,
  onChange,
}: TemplateBindingSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => searchRef.current?.focus());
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
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const selectedOpt = useMemo(
    () => options.find((o) => o.id === value) || null,
    [options, value],
  );

  const filtered = useMemo(() => {
    const term = query.trim();
    return options.filter((opt) => {
      const inGroup =
        showAll
        || !eventGroup
        || opt.recommended
        || opt.id === value
        || (opt.groupKey || "") === eventGroup;
      if (!inGroup) return false;
      if (!term) return true;
      const hay = [opt.name, opt.meta, opt.groupLabel, opt.status]
        .filter(Boolean)
        .join(" ");
      return trIncludes(hay, term);
    });
  }, [options, query, showAll, eventGroup, value]);

  const hiddenCount = Math.max(0, options.length - filtered.length);

  const handlePick = (nextId: string) => {
    onChange(nextId);
    setOpen(false);
    setQuery("");
  };

  return (
    <div ref={wrapRef} className="tbs-wrap">
      <label className="ao-field-label" htmlFor={id}>
        {label}
      </label>
      <button
        id={id}
        type="button"
        className="tbs-trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`tbs-trigger-text${!selectedOpt ? " is-empty" : ""}`}>
          {selectedOpt
            ? `${selectedOpt.recommended ? "★ " : ""}${selectedOpt.name}${selectedOpt.meta ? ` ${selectedOpt.meta}` : ""}`
            : emptyLabel}
        </span>
        <ChevronDown size={15} strokeWidth={2} aria-hidden="true" />
      </button>

      {open && (
        <div className="tbs-popover" role="listbox" aria-label={label}>
          <div className="tbs-pop-search">
            <Search size={14} strokeWidth={2} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder="Şablon ara…"
              aria-label={`${label} ara`}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="tbs-pop-list">
            <button
              type="button"
              role="option"
              aria-selected={!value}
              className={`tbs-opt${!value ? " is-selected" : ""}`}
              onClick={() => handlePick("")}
            >
              <span className="tbs-opt-main">
                <span className="tbs-opt-name">{emptyLabel}</span>
              </span>
              {!value && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
            </button>

            {filtered.length === 0 ? (
              <p className="ao-hint" style={{ padding: "10px 12px" }}>
                Aramaya uygun şablon bulunamadı.
              </p>
            ) : (
              filtered.map((opt) => {
                const isSel = opt.id === value;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isSel}
                    className={`tbs-opt${isSel ? " is-selected" : ""}`}
                    onClick={() => handlePick(opt.id)}
                  >
                    <span className="tbs-opt-main">
                      <span className="tbs-opt-name">
                        {opt.recommended ? (
                          <Star
                            size={12}
                            fill="currentColor"
                            style={{ display: "inline", verticalAlign: "-1px", marginRight: 5, color: "#f59e0b" }}
                            aria-hidden="true"
                          />
                        ) : null}
                        {opt.name}
                      </span>
                      {(opt.meta || opt.groupLabel) && (
                        <span className="tbs-opt-meta">
                          {[opt.meta, opt.groupLabel].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </span>
                    {isSel && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </div>
          <div className="tbs-pop-foot">
            <button
              type="button"
              className="ao-inline-link"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? "Yalnızca bu grup" : "Tüm şablonları göster"}
            </button>
            {!showAll && hiddenCount > 0 && (
              <span className="ao-hint">{hiddenCount} gizli</span>
            )}
          </div>
        </div>
      )}

      {hint && <p className="ao-hint">{hint}</p>}
    </div>
  );
}
