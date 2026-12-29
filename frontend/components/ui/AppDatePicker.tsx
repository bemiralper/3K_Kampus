"use client";

/**
 * Modern Aura Soft Glass Tarih Seçici.
 * - Yazarken otomatik nokta ekler (23122026 → 23.12.2026)
 * - GG.AA.YYYY / YYYY-MM-DD / GG/AA/YYYY yapıştırmayı destekler
 * - Ay ve Yıl hızlı seçim ızgarası (özellikle doğum tarihi için ideal)
 * - Açık & Koyu tema + 320px–2560px responsive portal popup
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import "./app-date-picker.css";

export type AppDatePickerProps = {
  value?: string | null;
  onChange?: (isoDate: string) => void;
  placeholder?: string;
  format?: string;
  className?: string;
  style?: React.CSSProperties;
  status?: "error" | "warning";
  disabled?: boolean;
  allowClear?: boolean;
  /** Doğum tarihi gibi alanlarda gelecek günleri kapatır */
  disableFuture?: boolean;
  /** İsteğe bağlı alt/üst sınır (ISO YYYY-MM-DD) */
  minDate?: string;
  maxDate?: string;
  size?: "small" | "middle" | "large";
  id?: string;
  ariaLabel?: string;
  getPopupContainer?: (trigger: HTMLElement) => HTMLElement;
};

type ViewMode = "day" | "month" | "year";

const MONTHS_TR = [
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
];

const MONTHS_SHORT_TR = [
  "Oca",
  "Şub",
  "Mar",
  "Nis",
  "May",
  "Haz",
  "Tem",
  "Ağu",
  "Eyl",
  "Eki",
  "Kas",
  "Ara",
];

const WEEKDAYS_TR = ["Pt", "Sa", "Ça", "Pe", "Cu", "Ct", "Pz"];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toIso(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

function getTodayIso(): string {
  const now = new Date();
  return toIso(now.getFullYear(), now.getMonth(), now.getDate());
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function parseIso(iso?: string | null): { y: number; m: number; d: number } | null {
  if (!iso) return null;
  const match = String(iso).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  if (m < 0 || m > 11) return null;
  if (d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

function isoToDisplay(iso?: string | null): string {
  const p = parseIso(iso);
  if (!p) return "";
  return `${pad2(p.d)}.${pad2(p.m + 1)}.${p.y}`;
}

function formatDigitsToTrDate(rawDigits: string): string {
  const digits = rawDigits.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`;
}

function normalizePastedDate(text: string): string {
  const trimmed = (text || "").trim();
  const isoMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    return `${pad2(Number(isoMatch[3]))}.${pad2(Number(isoMatch[2]))}.${isoMatch[1]}`;
  }
  const trMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (trMatch) {
    return `${pad2(Number(trMatch[1]))}.${pad2(Number(trMatch[2]))}.${trMatch[3]}`;
  }
  return formatDigitsToTrDate(trimmed);
}

function parseTrDate(text: string): { y: number; m: number; d: number; iso: string } | null {
  const match = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return null;
  const d = Number(match[1]);
  const m = Number(match[2]) - 1;
  const y = Number(match[3]);
  if (y < 1900 || y > 2100) return null;
  if (m < 0 || m > 11) return null;
  if (d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d, iso: toIso(y, m, d) };
}

function buildCalendarDays(viewYear: number, viewMonth: number) {
  const firstDay = new Date(viewYear, viewMonth, 1);
  // Monday = 0 ... Sunday = 6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const totalCurrent = daysInMonth(viewYear, viewMonth);
  const prevMonthDate = new Date(viewYear, viewMonth - 1, 1);
  const prevYear = prevMonthDate.getFullYear();
  const prevMonth = prevMonthDate.getMonth();
  const totalPrev = daysInMonth(prevYear, prevMonth);

  const cells: { y: number; m: number; d: number; iso: string; outside: boolean }[] = [];

  for (let i = startOffset - 1; i >= 0; i--) {
    const d = totalPrev - i;
    cells.push({ y: prevYear, m: prevMonth, d, iso: toIso(prevYear, prevMonth, d), outside: true });
  }
  for (let d = 1; d <= totalCurrent; d++) {
    cells.push({ y: viewYear, m: viewMonth, d, iso: toIso(viewYear, viewMonth, d), outside: false });
  }
  const nextMonthDate = new Date(viewYear, viewMonth + 1, 1);
  const nextYear = nextMonthDate.getFullYear();
  const nextMonth = nextMonthDate.getMonth();
  let nextDay = 1;
  while (cells.length < 42) {
    cells.push({
      y: nextYear,
      m: nextMonth,
      d: nextDay,
      iso: toIso(nextYear, nextMonth, nextDay),
      outside: true,
    });
    nextDay++;
  }
  return cells;
}

export default function AppDatePicker({
  value,
  onChange,
  placeholder = "GG.AA.YYYY",
  className,
  style,
  status,
  disabled = false,
  allowClear = true,
  disableFuture = false,
  minDate,
  maxDate,
  size = "middle",
  id,
  ariaLabel,
  getPopupContainer,
}: AppDatePickerProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const todayIso = useMemo(() => getTodayIso(), []);
  const effectiveMaxIso = useMemo(() => {
    if (disableFuture && maxDate) return maxDate < todayIso ? maxDate : todayIso;
    if (disableFuture) return todayIso;
    return maxDate || undefined;
  }, [disableFuture, maxDate, todayIso]);

  const parsedValue = useMemo(() => parseIso(value), [value]);
  const [text, setText] = useState<string>(() => isoToDisplay(value));
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("day");
  const [viewYear, setViewYear] = useState<number>(() => parsedValue?.y ?? new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => parsedValue?.m ?? new Date().getMonth());
  const [yearPageStart, setYearPageStart] = useState<number>(
    () => Math.floor(((parsedValue?.y ?? new Date().getFullYear()) - 1) / 12) * 12 + 1,
  );
  const [localError, setLocalError] = useState<string>("");
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number; width?: number } | null>(null);

  const lastSyncedValueRef = useRef<string | null | undefined>(value);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Sync ONLY when external value prop genuinely changes (reset/prefill/renewal)
  useEffect(() => {
    if (lastSyncedValueRef.current === value) return;
    lastSyncedValueRef.current = value;
    const nextDisplay = isoToDisplay(value);
    if (value) {
      setText(nextDisplay);
      setLocalError("");
      const p = parseIso(value);
      if (p) {
        setViewYear(p.y);
        setViewMonth(p.m);
        setYearPageStart(Math.floor((p.y - 1) / 12) * 12 + 1);
      }
    } else if (document.activeElement !== inputRef.current) {
      setText("");
      setLocalError("");
    }
  }, [value]);

  const isIsoDisabled = useCallback(
    (iso: string) => {
      if (minDate && iso < minDate) return true;
      if (effectiveMaxIso && iso > effectiveMaxIso) return true;
      return false;
    },
    [minDate, effectiveMaxIso],
  );

  const updatePosition = useCallback(() => {
    if (!wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const popW = Math.min(296, window.innerWidth - 24);
    const estH = popoverRef.current?.offsetHeight || 384;
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < estH && spaceAbove > spaceBelow;

    let top = openUp ? rect.top - estH - 8 : rect.bottom + 8;
    if (top < 12) top = 12;
    if (top + estH > window.innerHeight - 12) {
      top = Math.max(12, window.innerHeight - estH - 12);
    }

    let left = rect.left;
    if (window.innerWidth <= 420) {
      left = Math.round((window.innerWidth - popW) / 2);
    } else if (left + popW > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - popW - 12);
    }

    setPopoverPos({ top, left, width: popW });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const onReflow = () => updatePosition();
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        wrapRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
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

  const openCalendar = () => {
    if (disabled) return;
    const p = parseIso(value);
    const baseYear = p?.y ?? new Date().getFullYear();
    const baseMonth = p?.m ?? new Date().getMonth();
    setViewYear(baseYear);
    setViewMonth(baseMonth);
    setYearPageStart(Math.floor((baseYear - 1) / 12) * 12 + 1);
    setViewMode("day");
    setOpen(true);
  };

  const commitText = (formatted: string) => {
    setText(formatted);
    if (!formatted) {
      setLocalError("");
      onChange?.("");
      return;
    }
    if (formatted.length < 10) {
      setLocalError("");
      return;
    }
    const parsed = parseTrDate(formatted);
    if (!parsed) {
      setLocalError("Geçersiz tarih");
      return;
    }
    if (isIsoDisabled(parsed.iso)) {
      setLocalError(
        disableFuture && parsed.iso > todayIso
          ? "İleri bir tarih seçilemez"
          : "Bu tarih aralık dışında",
      );
      return;
    }
    setLocalError("");
    setViewYear(parsed.y);
    setViewMonth(parsed.m);
    setYearPageStart(Math.floor((parsed.y - 1) / 12) * 12 + 1);
    onChange?.(parsed.iso);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    // Backspace deleted a dot → remove the preceding digit so user never gets stuck
    if (
      raw.length < text.length &&
      raw.replace(/\D/g, "") === text.replace(/\D/g, "")
    ) {
      const shortenedDigits = text.replace(/\D/g, "").slice(0, -1);
      commitText(formatDigitsToTrDate(shortenedDigits));
      return;
    }
    commitText(formatDigitsToTrDate(raw));
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (!pasted) return;
    e.preventDefault();
    commitText(normalizePastedDate(pasted));
  };

  const handleBlur = () => {
    if (open) return;
    if (!text) {
      setLocalError("");
      return;
    }
    if (text.length < 10) {
      setLocalError("GG.AA.YYYY biçiminde girin");
      return;
    }
    const parsed = parseTrDate(text);
    if (!parsed) {
      setLocalError("Geçersiz tarih");
    } else if (isIsoDisabled(parsed.iso)) {
      setLocalError(
        disableFuture && parsed.iso > todayIso
          ? "İleri bir tarih seçilemez"
          : "Bu tarih aralık dışında",
      );
    }
  };

  const handleSelectIso = (iso: string) => {
    if (isIsoDisabled(iso)) return;
    const p = parseIso(iso);
    if (p) {
      setViewYear(p.y);
      setViewMonth(p.m);
      setText(isoToDisplay(iso));
    }
    setLocalError("");
    onChange?.(iso);
    setOpen(false);
  };

  const handleClear = (e?: React.MouseEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    lastSyncedValueRef.current = "";
    setText("");
    setLocalError("");
    onChange?.("");
    inputRef.current?.focus();
  };

  const goPrev = () => {
    if (viewMode === "year") {
      setYearPageStart((y) => y - 12);
      return;
    }
    if (viewMode === "month") {
      setViewYear((y) => y - 1);
      return;
    }
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNext = () => {
    if (viewMode === "year") {
      setYearPageStart((y) => y + 12);
      return;
    }
    if (viewMode === "month") {
      setViewYear((y) => y + 1);
      return;
    }
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const cells = useMemo(() => buildCalendarDays(viewYear, viewMonth), [viewYear, viewMonth]);
  const years = useMemo(
    () => Array.from({ length: 12 }, (_, i) => yearPageStart + i),
    [yearPageStart],
  );

  const selectedIso = value ? value.slice(0, 10) : "";
  const effectiveStatus = localError ? "error" : status;
  const sizeClass = size === "small" ? " is-sm" : size === "large" ? " is-lg" : "";

  const popupRoot =
    mounted && typeof document !== "undefined"
      ? (getPopupContainer && wrapRef.current ? getPopupContainer(wrapRef.current) : document.body)
      : null;

  const popover =
    open && mounted && popoverPos && popupRoot
      ? ReactDOM.createPortal(
          <div
            ref={popoverRef}
            className="adp-popover"
            role="dialog"
            aria-label="Tarih seçici"
            style={{
              top: popoverPos.top,
              left: popoverPos.left,
              width: popoverPos.width,
              zIndex: 9980,
            }}
          >
            {/* Header */}
            <div className="adp-head">
              <button
                type="button"
                className="adp-nav-btn"
                aria-label="Önceki"
                onClick={goPrev}
              >
                <ChevronLeft size={16} strokeWidth={2.2} />
              </button>

              <div className="adp-title-group">
                {viewMode === "year" ? (
                  <span className="adp-title-pill is-active">
                    {yearPageStart} – {yearPageStart + 11}
                  </span>
                ) : (
                  <>
                    {viewMode === "day" && (
                      <button
                        type="button"
                        className="adp-title-pill"
                        onClick={() => setViewMode("month")}
                      >
                        {MONTHS_TR[viewMonth]}
                      </button>
                    )}
                    <button
                      type="button"
                      className={`adp-title-pill${viewMode === "month" ? " is-active" : ""}`}
                      onClick={() => {
                        setYearPageStart(Math.floor((viewYear - 1) / 12) * 12 + 1);
                        setViewMode("year");
                      }}
                    >
                      {viewYear}
                    </button>
                  </>
                )}
              </div>

              <button
                type="button"
                className="adp-nav-btn"
                aria-label="Sonraki"
                onClick={goNext}
              >
                <ChevronRight size={16} strokeWidth={2.2} />
              </button>
            </div>

            {/* Day View */}
            {viewMode === "day" && (
              <>
                <div className="adp-weekdays">
                  {WEEKDAYS_TR.map((wd) => (
                    <span key={wd} className="adp-weekday">
                      {wd}
                    </span>
                  ))}
                </div>
                <div className="adp-days">
                  {cells.map((cell) => {
                    const isDisabled = isIsoDisabled(cell.iso);
                    const isSelected = cell.iso === selectedIso;
                    const isToday = cell.iso === todayIso;
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => handleSelectIso(cell.iso)}
                        className={`adp-day${cell.outside ? " is-outside" : ""}${isToday ? " is-today" : ""}${isSelected ? " is-selected" : ""}`}
                      >
                        {cell.d}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* Month View */}
            {viewMode === "month" && (
              <div className="adp-grid-12">
                {MONTHS_SHORT_TR.map((label, idx) => {
                  const isCurrent =
                    viewYear === new Date().getFullYear() && idx === new Date().getMonth();
                  const isSelected = parsedValue?.y === viewYear && parsedValue?.m === idx;
                  const maxMonthDisabled = Boolean(
                    effectiveMaxIso && toIso(viewYear, idx, 1) > effectiveMaxIso,
                  );
                  return (
                    <button
                      key={label}
                      type="button"
                      disabled={maxMonthDisabled}
                      className={`adp-cell${isCurrent ? " is-current" : ""}${isSelected ? " is-selected" : ""}`}
                      onClick={() => {
                        setViewMonth(idx);
                        setViewMode("day");
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Year View */}
            {viewMode === "year" && (
              <div className="adp-grid-12">
                {years.map((yr) => {
                  const isCurrent = yr === new Date().getFullYear();
                  const isSelected = parsedValue?.y === yr;
                  const yearDisabled = Boolean(
                    (effectiveMaxIso && yr > Number(effectiveMaxIso.slice(0, 4))) ||
                      (minDate && yr < Number(minDate.slice(0, 4))),
                  );
                  return (
                    <button
                      key={yr}
                      type="button"
                      disabled={yearDisabled}
                      className={`adp-cell${isCurrent ? " is-current" : ""}${isSelected ? " is-selected" : ""}`}
                      onClick={() => {
                        setViewYear(yr);
                        setViewMode("month");
                      }}
                    >
                      {yr}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Footer */}
            <div className="adp-footer">
              <button
                type="button"
                className="adp-foot-btn is-primary"
                disabled={isIsoDisabled(todayIso)}
                onClick={() => handleSelectIso(todayIso)}
              >
                Bugün
              </button>
              {allowClear && (text || selectedIso) ? (
                <button type="button" className="adp-foot-btn" onClick={() => handleClear()}>
                  Temizle
                </button>
              ) : (
                <button type="button" className="adp-foot-btn" onClick={() => setOpen(false)}>
                  Kapat
                </button>
              )}
            </div>
          </div>,
          popupRoot,
        )
      : null;

  return (
    <div
      ref={wrapRef}
      className={`adp-wrap${sizeClass}${open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
      style={style}
    >
      <div
        className={`adp-control${effectiveStatus === "error" ? " is-error" : effectiveStatus === "warning" ? " is-warning" : ""}${disabled ? " is-disabled" : ""}`}
      >
        <input
          ref={inputRef}
          id={id}
          type="text"
          aria-label={ariaLabel}
          inputMode="numeric"
          autoComplete="off"
          maxLength={10}
          disabled={disabled}
          className="adp-input"
          placeholder={placeholder}
          value={text}
          onChange={handleInputChange}
          onPaste={handlePaste}
          onBlur={handleBlur}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && !open) {
              e.preventDefault();
              openCalendar();
            } else if (e.key === "Escape" && open) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
        {allowClear && !disabled && text && (
          <button
            type="button"
            className="adp-icon-btn"
            aria-label="Tarihi temizle"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleClear}
          >
            <X size={14} strokeWidth={2.3} />
          </button>
        )}
        <button
          type="button"
          className={`adp-icon-btn${open ? " is-active" : ""}`}
          aria-label="Takvimi aç"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => (open ? setOpen(false) : openCalendar())}
        >
          <Calendar size={15} strokeWidth={2.1} />
        </button>
      </div>
      {localError && <span className="adp-error-text">{localError}</span>}
      {popover}
    </div>
  );
}
