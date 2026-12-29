'use client';

import { useId } from 'react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  durationBetween,
  shiftTime,
  type PeriodRow,
} from './haftalikGridUtils';
import { QuickTimePicker } from './ozelDersUi';

type ClockValue = {
  baslangic: string;
  bitis: string;
  sure_dk: string;
};

type Props = {
  value: ClockValue;
  onChange: (next: ClockValue) => void;
  periods: PeriodRow[];
  defaultSureDk: number;
};

export default function SlotClockFields({ value, onChange, periods, defaultSureDk }: Props) {
  const uid = useId();
  const startId = `${uid}-start`;
  const endId = `${uid}-end`;
  const start = (value.baslangic || '').slice(0, 5);
  const end = (value.bitis || '').slice(0, 5);
  const matched = periods.find((p) => p.baslangic === start && p.bitis === end);
  const sure = durationBetween(start, end);
  const invalid = Boolean(start && end && sure == null);

  function onStart(baslangic: string) {
    const keep = durationBetween(value.baslangic, value.bitis) ?? (Number(value.sure_dk) || defaultSureDk);
    onChange({
      baslangic,
      bitis: baslangic ? shiftTime(baslangic, keep) : value.bitis,
      sure_dk: String(keep),
    });
  }

  function onEnd(bitis: string) {
    const nextSure = durationBetween(value.baslangic, bitis);
    onChange({
      baslangic: value.baslangic,
      bitis,
      sure_dk: nextSure != null ? String(nextSure) : value.sure_dk,
    });
  }

  function onPeriod(key: string) {
    const period = periods.find((p) => p.key === key);
    if (!period) return;
    const nextSure = durationBetween(period.baslangic, period.bitis) ?? defaultSureDk;
    onChange({
      baslangic: period.baslangic,
      bitis: period.bitis,
      sure_dk: String(nextSure),
    });
  }

  return (
    <>
      <div className="od-form-group">
        <label>Tablo satırı</label>
        <AuraSelect
          value={matched?.key || ''}
          onChange={onPeriod}
          ariaLabel="Tablo satırı"
          placeholder="Özel saat"
          options={[
            { value: '', label: 'Özel saat' },
            ...periods.map((p) => ({
              value: p.key,
              label: `${p.label}: ${p.baslangic}–${p.bitis}`,
            })),
          ]}
        />
        <span className="od-form-hint">
          Çoğu ders satırdan gelir. Bu ders farklıysa başlangıç ve bitişi aşağıdan seçin.
        </span>
      </div>
      <div className="od-form-row">
        <div className="od-form-group">
          <label htmlFor={startId}>
            Başlangıç <span className="req">*</span>
          </label>
          <QuickTimePicker
            id={startId}
            ariaLabel="Başlangıç saati"
            required
            value={start}
            onChange={onStart}
          />
        </div>
        <div className="od-form-group">
          <label htmlFor={endId}>
            Bitiş <span className="req">*</span>
          </label>
          <QuickTimePicker
            id={endId}
            ariaLabel="Bitiş saati"
            required
            value={end}
            onChange={onEnd}
          />
        </div>
      </div>
      <p className="od-form-hint" style={{ marginTop: 0 }}>
        {invalid
          ? 'Bitiş saati başlangıçtan sonra olmalı.'
          : sure != null
            ? `${sure} dk${matched ? '' : ' · tablodan farklı'}`
            : ''}
      </p>
    </>
  );
}
