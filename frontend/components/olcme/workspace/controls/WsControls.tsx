'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import w from '../theme.module.css';

/* ── Select ────────────────────────────────────────────────────────────── */

export interface WsOption<T extends string = string> {
  value: T;
  label: string;
  sub?: string;
  disabled?: boolean;
}

export function WsSelect<T extends string = string>({
  value,
  options,
  onChange,
  placeholder = 'Seçiniz…',
  disabled = false,
  ariaLabel,
}: {
  value: T;
  options: readonly WsOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = options.find(o => o.value === value);

  return (
    <div ref={ref} className={w.ctrlWrap}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        className={w.ctrlBtn}
        onClick={() => setOpen(v => !v)}
      >
        <span className={`${w.ctrlText} ${!current ? w.ctrlPlaceholder : ''}`}>
          {current ? current.label : placeholder}
        </span>
        <ChevronDown
          size={15}
          style={{
            flexShrink: 0,
            color: 'var(--ws-muted)',
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.15s ease',
          }}
        />
      </button>

      {open && (
        <div className={w.ctrlMenu} role="listbox">
          {options.map(opt => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                disabled={opt.disabled}
                className={`${w.menuItem} ${active ? w.menuItemActive : ''}`}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <span>{opt.label}</span>
                  {opt.sub && <span style={{ fontSize: 11, opacity: 0.72 }}>{opt.sub}</span>}
                </span>
                {active && <Check size={14} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ── Segmented ─────────────────────────────────────────────────────────── */

export function WsSegmented<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  return (
    <div className={w.segmented} role="radiogroup" aria-label={ariaLabel}>
      {options.map(opt => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={opt.value === value}
          disabled={disabled}
          className={`${w.segBtn} ${opt.value === value ? w.segBtnActive : ''}`}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/* ── Switch ────────────────────────────────────────────────────────────── */

export function WsSwitch({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <div className={w.switchRow} onClick={() => { if (!disabled) onChange(!checked); }}>
      <div className={w.switchText}>
        <span className={w.switchLabel}>{label}</span>
        {hint && <span className={w.switchHint}>{hint}</span>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        className={`${w.switchTrack} ${checked ? w.switchTrackOn : ''}`}
        onClick={e => {
          e.stopPropagation();
          onChange(!checked);
        }}
      >
        <span className={w.switchThumb} />
      </button>
    </div>
  );
}

/* ── DatePicker (Türkçe, Pazartesi başlangıçlı) ────────────────────────── */

const TR_MONTHS = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
];
const TR_DAYS = ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'];

const pad2 = (n: number) => String(n).padStart(2, '0');
const toIso = (y: number, m: number, d: number) => `${y}-${pad2(m + 1)}-${pad2(d)}`;

function parseDate(val: string) {
  if (!val) return { date: '', time: '10:00' };
  const [d, t] = val.split('T');
  return { date: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '', time: t ? t.slice(0, 5) : '10:00' };
}

function fmtDateDisplay(val: string, withTime: boolean) {
  const { date, time } = parseDate(val);
  if (!date) return '';
  const dt = new Date(`${date}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return val;
  const s = dt.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' });
  return withTime ? `${s} · ${time}` : s;
}

export function WsDatePicker({
  value,
  onChange,
  withTime = false,
  placeholder = 'Tarih seçin',
  disabled = false,
  ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  withTime?: boolean;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const parsed = parseDate(value);
  const today = useMemo(() => new Date(), []);
  const todayIso = toIso(today.getFullYear(), today.getMonth(), today.getDate());
  const base = parsed.date ? new Date(`${parsed.date}T00:00:00`) : today;
  const [vy, setVy] = useState(base.getFullYear());
  const [vm, setVm] = useState(base.getMonth());
  const [time, setTime] = useState(parsed.time);

  useEffect(() => {
    const p = parseDate(value);
    setTime(p.time);
    if (open && p.date) {
      const dt = new Date(`${p.date}T00:00:00`);
      if (!Number.isNaN(dt.getTime())) {
        setVy(dt.getFullYear());
        setVm(dt.getMonth());
      }
    }
  }, [value, open]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const cells = useMemo(() => {
    const first = new Date(vy, vm, 1);
    const offset = (first.getDay() + 6) % 7;
    const days = new Date(vy, vm + 1, 0).getDate();
    const prev = new Date(vy, vm, 0).getDate();
    const out: { iso: string; day: number; outside: boolean }[] = [];
    for (let i = offset - 1; i >= 0; i -= 1) {
      const pm = vm === 0 ? 11 : vm - 1;
      const py = vm === 0 ? vy - 1 : vy;
      out.push({ iso: toIso(py, pm, prev - i), day: prev - i, outside: true });
    }
    for (let d = 1; d <= days; d += 1) {
      out.push({ iso: toIso(vy, vm, d), day: d, outside: false });
    }
    const rem = (7 - (out.length % 7)) % 7;
    for (let d = 1; d <= rem; d += 1) {
      const nm = vm === 11 ? 0 : vm + 1;
      const ny = vm === 11 ? vy + 1 : vy;
      out.push({ iso: toIso(ny, nm, d), day: d, outside: true });
    }
    return out;
  }, [vy, vm]);

  const shift = (delta: number) => {
    const n = new Date(vy, vm + delta, 1);
    setVy(n.getFullYear());
    setVm(n.getMonth());
  };

  const display = fmtDateDisplay(value, withTime);

  return (
    <div ref={ref} className={w.ctrlWrap}>
      <button
        type="button"
        aria-label={ariaLabel}
        disabled={disabled}
        className={w.ctrlBtn}
        onClick={() => setOpen(v => !v)}
      >
        <Calendar size={14} style={{ color: 'var(--ws-primary)', flexShrink: 0 }} />
        <span className={`${w.ctrlText} ${!display ? w.ctrlPlaceholder : ''}`} style={{ marginLeft: 4 }}>
          {display || placeholder}
        </span>
        {value && !disabled && (
          <span
            role="button"
            tabIndex={0}
            aria-label="Tarihi temizle"
            onClick={e => { e.stopPropagation(); onChange(''); }}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); onChange(''); } }}
            style={{ color: 'var(--ws-muted)', display: 'inline-flex', padding: 2 }}
          >
            <X size={13} />
          </span>
        )}
      </button>

      {open && (
        <div className={w.datePop} role="dialog" aria-label="Tarih seçici">
          <div className={w.dateHead}>
            <button type="button" className={w.dateNav} onClick={() => shift(-1)} aria-label="Önceki ay">
              <ChevronLeft size={14} />
            </button>
            <span>{TR_MONTHS[vm]} {vy}</span>
            <button type="button" className={w.dateNav} onClick={() => shift(1)} aria-label="Sonraki ay">
              <ChevronRight size={14} />
            </button>
          </div>
          <div className={w.dateGrid}>
            {TR_DAYS.map(d => <span key={d} className={w.dateWeekday}>{d}</span>)}
            {cells.map(c => (
              <button
                key={c.iso}
                type="button"
                className={`${w.dateDay} ${c.outside ? w.dateDayOut : ''} ${c.iso === todayIso ? w.dateDayToday : ''} ${c.iso === parsed.date ? w.dateDayOn : ''}`}
                onClick={() => {
                  if (withTime) onChange(`${c.iso}T${time || '10:00'}`);
                  else {
                    onChange(c.iso);
                    setOpen(false);
                  }
                }}
              >
                {c.day}
              </button>
            ))}
          </div>
          {withTime && (
            <div className={w.dateFoot}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--ws-muted)', fontWeight: 600 }}>
                <Clock size={13} />
                Saat
              </span>
              <input
                type="time"
                className={w.input}
                style={{ width: 108, minHeight: 32, padding: '0 8px' }}
                value={time}
                onChange={e => {
                  const t = e.target.value;
                  setTime(t);
                  if (parsed.date && t) onChange(`${parsed.date}T${t}`);
                }}
              />
            </div>
          )}
          <div className={w.dateFoot}>
            <button
              type="button"
              className={`${w.btn} ${w.btnSm}`}
              onClick={() => {
                onChange(withTime ? `${todayIso}T${time || '10:00'}` : todayIso);
                if (!withTime) setOpen(false);
              }}
            >
              Bugün
            </button>
            <div style={{ display: 'flex', gap: 6 }}>
              {value && (
                <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={() => { onChange(''); setOpen(false); }}>
                  Temizle
                </button>
              )}
              {withTime && (
                <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} onClick={() => setOpen(false)}>
                  Tamam
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Ortak Öğrenci Avatarı (onError → baş harf fallback) ───────────────── */

export function WsAvatar({
  src,
  name,
  size = 34,
}: {
  src?: string | null;
  name: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    setFailed(false);
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth === 0) setFailed(true);
  }, [src]);

  const initials = (name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(p => p[0])
    .join('')
    .toLocaleUpperCase('tr') || '?';

  if (!src || failed) {
    return (
      <span
        className={w.avatar}
        style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.36)) }}
        aria-hidden
      >
        {initials}
      </span>
    );
  }

  return (
    <img
      ref={imgRef}
      src={src}
      alt=""
      width={size}
      height={size}
      className={w.avatar}
      style={{ width: size, height: size }}
      onError={() => setFailed(true)}
    />
  );
}
