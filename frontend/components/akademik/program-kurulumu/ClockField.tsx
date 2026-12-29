'use client';

import { useEffect, useState } from 'react';
import { Popover } from 'antd';
import { ClockCircleOutlined } from '@ant-design/icons';

const QUICK_TIMES = ['08:00', '08:30', '09:00', '09:30', '10:00', '13:00', '13:30', '17:00'];
const HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

export function parseHmToMinutes(raw: string): number | null {
  const s = raw.trim();
  let m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (m) {
    const h = Number(m[1]);
    const mn = Number(m[2]);
    return h >= 0 && h <= 23 && mn >= 0 && mn <= 59 ? h * 60 + mn : null;
  }
  const digits = s.replace(/\D/g, '');
  if (/^\d{1,2}$/.test(digits)) {
    const h = Number(digits);
    return h >= 0 && h <= 23 ? h * 60 : null;
  }
  if (/^\d{3}$/.test(digits)) {
    const h = Number(digits.slice(0, 1));
    const mn = Number(digits.slice(1));
    return h >= 0 && h <= 23 && mn >= 0 && mn <= 59 ? h * 60 + mn : null;
  }
  if (/^\d{4}$/.test(digits)) {
    const h = Number(digits.slice(0, 2));
    const mn = Number(digits.slice(2));
    return h >= 0 && h <= 23 && mn >= 0 && mn <= 59 ? h * 60 + mn : null;
  }
  return null;
}

export function formatMinutesToHm(total: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function maskDraft(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  if (digits.length <= 2) return raw.includes(':') ? `${digits}:` : digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

type InlineTimeInputProps = {
  id?: string;
  value: string;
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
  onChange: (nextHm: string) => void;
};

/**
 * Tarayıcıdan bağımsız (Safari/Chrome aynı) akıllı saat girişi:
 * - "0900" yazınca otomatik "09:00" olur
 * - "930" + Enter/blur → "09:30"
 * - Yukarı/Aşağı ok ±5 dk (Shift ile ±15 dk)
 */
export function InlineTimeInput({
  id,
  value,
  className,
  ariaLabel,
  placeholder = '09:00',
  onChange,
}: InlineTimeInputProps) {
  const [draft, setDraft] = useState(value || '');

  useEffect(() => {
    setDraft(value || '');
  }, [value]);

  const commit = (raw: string) => {
    const parsed = parseHmToMinutes(raw);
    if (parsed !== null) {
      const formatted = formatMinutesToHm(parsed);
      setDraft(formatted);
      if (formatted !== value) onChange(formatted);
    } else {
      setDraft(value || '');
    }
  };

  const step = (delta: number) => {
    const base = parseHmToMinutes(draft) ?? parseHmToMinutes(value) ?? 9 * 60;
    const formatted = formatMinutesToHm(base + delta);
    setDraft(formatted);
    onChange(formatted);
  };

  return (
    <input
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      className={className}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={draft}
      maxLength={5}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const masked = maskDraft(e.target.value);
        setDraft(masked);
        if (/^\d{2}:\d{2}$/.test(masked)) {
          const parsed = parseHmToMinutes(masked);
          if (parsed !== null) onChange(formatMinutesToHm(parsed));
        }
      }}
      onBlur={() => commit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit(draft);
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          step(e.shiftKey ? 15 : 5);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          step(e.shiftKey ? -15 : -5);
        }
      }}
    />
  );
}

type ClockFieldProps = {
  id?: string;
  value: string;
  ariaLabel?: string;
  onChange: (nextHm: string) => void;
};

/**
 * AntD TimePicker yerine modern, kaydırmasız saat seçici:
 * - Hızlı hazır saat çipleri (08:00–17:00)
 * - 4x4 saat ve 5 dk adımlı dakika ızgarası ("Şimdi" ve 60 satır yok)
 * - Doğrudan yazma ("0912" gibi özel dakikalar desteklenir)
 */
export default function ClockField({ id, value, ariaLabel = 'Başlangıç saati', onChange }: ClockFieldProps) {
  const [open, setOpen] = useState(false);

  const curMins = parseHmToMinutes(value) ?? 9 * 60;
  const curHour = Math.floor(curMins / 60);
  const curMinute = curMins % 60;

  const pick = (hhmm: string, close = false) => {
    onChange(hhmm);
    if (close) setOpen(false);
  };

  const panel = (
    <div className="pk-clock-pop" role="dialog" aria-label="Saat seçici">
      <div className="pk-clock-section">
        <span className="pk-clock-heading">Hızlı seçim</span>
        <div className="pk-clock-quick">
          {QUICK_TIMES.map((hm) => (
            <button
              key={hm}
              type="button"
              className={`pk-clock-chip${value === hm ? ' is-on' : ''}`}
              aria-pressed={value === hm}
              onClick={() => pick(hm, true)}
            >
              {hm}
            </button>
          ))}
        </div>
      </div>

      <div className="pk-clock-grids">
        <div className="pk-clock-section">
          <span className="pk-clock-heading">Saat</span>
          <div className="pk-clock-grid is-hours">
            {HOURS.map((h) => (
              <button
                key={h}
                type="button"
                className={`pk-clock-cell${curHour === h ? ' is-on' : ''}`}
                aria-pressed={curHour === h}
                onClick={() => pick(formatMinutesToHm(h * 60 + curMinute))}
              >
                {String(h).padStart(2, '0')}
              </button>
            ))}
          </div>
        </div>

        <div className="pk-clock-section">
          <span className="pk-clock-heading">Dakika</span>
          <div className="pk-clock-grid is-mins">
            {MINUTES.map((mn) => (
              <button
                key={mn}
                type="button"
                className={`pk-clock-cell${curMinute === mn ? ' is-on' : ''}`}
                aria-pressed={curMinute === mn}
                onClick={() => pick(formatMinutesToHm(curHour * 60 + mn), true)}
              >
                {String(mn).padStart(2, '0')}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="pk-clock-field">
      <InlineTimeInput
        id={id}
        value={value}
        className="pk-clock-input"
        ariaLabel={ariaLabel}
        onChange={onChange}
      />
      <Popover
        trigger="click"
        placement="bottomLeft"
        autoAdjustOverflow
        open={open}
        onOpenChange={setOpen}
        rootClassName="pk-portal pk-clock-popover"
        content={panel}
      >
        <button
          type="button"
          className={`pk-clock-trigger${open ? ' is-on' : ''}`}
          aria-label="Saat listesini aç"
          aria-expanded={open}
        >
          <ClockCircleOutlined />
        </button>
      </Popover>
    </div>
  );
}
