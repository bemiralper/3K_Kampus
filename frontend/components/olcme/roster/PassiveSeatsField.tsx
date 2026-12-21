'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Eraser } from 'lucide-react';
import type { ExamRoomItem } from '../types';
import {
  candidateSeats,
  formatInactiveSeats,
  parseInactiveSeats,
} from './seating';
import s from './passive-seats.module.css';

const GRID_LIMIT = 240;

export default function PassiveSeatsField({
  room,
  onChange,
  className,
}: {
  room: Pick<ExamRoomItem, 'capacity' | 'seat_start' | 'seat_gap' | 'inactive_seats'>;
  onChange: (seats: number[]) => void;
  className?: string;
}) {
  const incoming = formatInactiveSeats(room.inactive_seats);
  const [text, setText] = useState(incoming);
  useEffect(() => { setText(incoming); }, [incoming]);

  const parsedSeats = useMemo(() => parseInactiveSeats(text), [text]);
  const parsedSet = useMemo(() => new Set(parsedSeats), [parsedSeats]);
  const candidates = useMemo(
    () => candidateSeats(room),
    [room.capacity, room.seat_start, room.seat_gap], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const passive = useMemo(
    () => candidates.reduce((acc, n) => acc + (parsedSet.has(n) ? 1 : 0), 0),
    [candidates, parsedSet],
  );
  const usable = Math.max(0, candidates.length - passive);
  const showGrid = candidates.length > 0 && candidates.length <= GRID_LIMIT;

  const commit = (next: number[]) => {
    const clean = [...new Set(next)].sort((a, b) => a - b);
    onChange(clean);
    setText(formatInactiveSeats(clean));
  };

  const toggle = (n: number) => {
    const next = new Set(parsedSet);
    if (next.has(n)) next.delete(n);
    else next.add(n);
    commit([...next]);
  };

  const applyParity = (targetRemainder: 0 | 1) => {
    const next = new Set(parsedSet);
    for (const n of candidates) {
      if (n % 2 === targetRemainder) next.add(n);
    }
    commit([...next]);
  };

  return (
    <div className={`${s.wrap} ${className || ''}`}>
      <div className={s.topRow}>
        <div className={s.inputGroup}>
          <input
            className={s.input}
            value={text}
            inputMode="text"
            placeholder="Aralık yazın: örn. 1-24, 33-40, 56"
            aria-label="Pasif sıralar"
            onChange={e => setText(e.target.value)}
            onBlur={() => commit(parseInactiveSeats(text))}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commit(parseInactiveSeats(text));
              }
            }}
          />
          <button
            type="button"
            className={s.applyBtn}
            onClick={() => commit(parseInactiveSeats(text))}
          >
            <Check size={12} />
            Uygula
          </button>
        </div>

        <div className={s.quickActions}>
          <button
            type="button"
            className={s.quickBtn}
            disabled={!candidates.length}
            onClick={() => applyParity(1)}
          >
            Tekleri pasifleştir
          </button>
          <button
            type="button"
            className={s.quickBtn}
            disabled={!candidates.length}
            onClick={() => applyParity(0)}
          >
            Çiftleri pasifleştir
          </button>
          <button
            type="button"
            className={`${s.quickBtn} ${s.quickBtnReset}`}
            disabled={!parsedSeats.length}
            onClick={() => commit([])}
          >
            <Eraser size={12} />
            Tümünü aç
          </button>
        </div>
      </div>

      <div className={s.summaryRow}>
        <span className={s.legendItem}>
          <span className={s.dotActive} aria-hidden />
          <strong className={usable === 0 && candidates.length > 0 ? s.warnText : undefined}>
            {usable} kullanılabilir
          </strong>
        </span>
        <span className={s.legendItem}>
          <span className={s.dotPassive} aria-hidden />
          <span>{passive} pasif</span>
        </span>
        <span className={s.summaryHint}>
          {candidates.length > GRID_LIMIT
            ? 'Sıra sayısı yüksek; yukarıdan aralık yazıp Uygula deyin.'
            : 'Numaralara tıklayarak tek tek açıp kapatabilirsiniz.'}
        </span>
      </div>

      {showGrid && (
        <div className={s.grid} role="group" aria-label="Sıra numaraları">
          {candidates.map(n => {
            const off = parsedSet.has(n);
            return (
              <button
                key={n}
                type="button"
                className={off ? s.seatOff : s.seat}
                aria-pressed={off}
                aria-label={off ? `Sıra ${n} pasif` : `Sıra ${n}`}
                onClick={() => toggle(n)}
              >
                {n}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
