'use client';

import { useEffect, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { nowHm } from './attendance-utils';
import styles from './TimeStepper.module.css';

function parseMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function formatMinutes(total: number): string {
  const wrapped = ((total % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export default function TimeStepper({
  label,
  value,
  presets,
  showNow = true,
  onChange,
  onClear,
}: {
  label: string;
  value: string;
  presets?: string[];
  showNow?: boolean;
  onChange: (next: string) => void;
  onClear?: () => void;
}) {
  const [draft, setDraft] = useState(value || '');

  useEffect(() => {
    setDraft(value || '');
  }, [value]);

  const commit = (raw: string) => {
    const cleaned = raw.replace(/[^\d:]/g, '').slice(0, 5);
    let candidate = cleaned;
    if (/^\d{4}$/.test(cleaned)) {
      candidate = `${cleaned.slice(0, 2)}:${cleaned.slice(2)}`;
    }
    const mins = parseMinutes(candidate);
    if (mins !== null) {
      const formatted = formatMinutes(mins);
      setDraft(formatted);
      onChange(formatted);
    } else {
      setDraft(value || '');
    }
  };

  const shift = (delta: number) => {
    const base = parseMinutes(value) ?? parseMinutes(nowHm()) ?? 540;
    const next = formatMinutes(base + delta);
    setDraft(next);
    onChange(next);
  };

  const setNow = () => {
    const next = nowHm();
    setDraft(next);
    onChange(next);
  };

  return (
    <div className={styles.wrap}>
      <span className={styles.label}>{label}</span>
      <div className={styles.row}>
        <div className={styles.stepper}>
          <button type="button" className={styles.stepBtn} onClick={() => shift(-5)} aria-label="5 dakika geri">
            <Minus size={13} aria-hidden />
            <span>5</span>
          </button>
          <input
            type="text"
            inputMode="numeric"
            className={styles.input}
            aria-label={label}
            placeholder="09:00"
            value={draft}
            onChange={(e) => {
              const v = e.target.value.replace(/[^\d:]/g, '').slice(0, 5);
              setDraft(v);
              if (/^\d{2}:\d{2}$/.test(v) && parseMinutes(v) !== null) onChange(v);
            }}
            onBlur={() => commit(draft)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commit(draft);
                (e.currentTarget as HTMLInputElement).blur();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                shift(1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                shift(-1);
              }
            }}
          />
          <button type="button" className={styles.stepBtn} onClick={() => shift(5)} aria-label="5 dakika ileri">
            <Plus size={13} aria-hidden />
            <span>5</span>
          </button>
        </div>
        {showNow && (
          <button type="button" className={styles.nowBtn} onClick={setNow}>
            Şimdi
          </button>
        )}
        {onClear && (
          <button type="button" className={styles.clearBtn} onClick={onClear} aria-label={`${label} kaldır`}>
            <X size={14} aria-hidden />
          </button>
        )}
      </div>
      {presets && presets.length > 0 && (
        <div className={styles.presets} role="group" aria-label="Hızlı saatler">
          {presets.map((time) => (
            <button
              key={time}
              type="button"
              className={styles.preset}
              aria-pressed={value === time}
              onClick={() => { setDraft(time); onChange(time); }}
            >
              {time}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
