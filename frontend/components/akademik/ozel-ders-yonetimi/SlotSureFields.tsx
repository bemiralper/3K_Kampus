'use client';

import { useId } from 'react';
import dayjs from 'dayjs';
import { AppDatePicker } from '@/components/ui';
import { addWeeksToDate, slotSureHint, type SlotSureForm } from './slotSure';

function fmtTr(iso?: string | null): string {
  if (!iso) return '';
  const d = dayjs(iso);
  return d.isValid() ? d.format('DD.MM.YYYY') : iso;
}

type Props = {
  value: SlotSureForm;
  onChange: (next: SlotSureForm) => void;
  programStart?: string | null;
  programEnd?: string | null;
  gunLabel?: string;
  saatLabel?: string;
  onEndEarly?: () => void;
  endingEarly?: boolean;
};

export default function SlotSureFields({
  value,
  onChange,
  programStart,
  programEnd,
  gunLabel,
  saatLabel,
  onEndEarly,
  endingEarly,
}: Props) {
  const uid = useId();
  const startId = `${uid}-sure-start`;
  const endId = `${uid}-sure-end`;
  const hedefId = `${uid}-sure-hedef`;
  const startFallback = value.baslangic_tarihi || programStart || '';

  function applyWeeks(weeks: number) {
    const start = startFallback;
    onChange({
      ...value,
      baslangic_tarihi: start || value.baslangic_tarihi,
      bitis_tarihi: addWeeksToDate(start, weeks),
    });
  }

  const hint = slotSureHint(value, { gunLabel, saat: saatLabel });

  return (
    <div className="od-drawer-section">
      <div className="od-form-section-title">Ders süresi</div>
      <p className="od-form-hint" style={{ marginTop: 0 }}>
        Boş bırakılırsa program dönemi kullanılır
        {programStart ? ` (${fmtTr(programStart)}${programEnd ? ` – ${fmtTr(programEnd)}` : ' · süresiz'})` : ''}.
        Aynı dersin diğer şablon saatleri bu tarih ve kotayı paylaşır.
      </p>
      <div className="od-form-row">
        <div className="od-form-group">
          <label htmlFor={startId}>Başlangıç</label>
          <AppDatePicker
            id={startId}
            ariaLabel="Ders başlangıç tarihi"
            value={value.baslangic_tarihi}
            maxDate={programEnd || undefined}
            onChange={(iso) => onChange({ ...value, baslangic_tarihi: iso })}
          />
        </div>
        <div className="od-form-group">
          <label htmlFor={endId}>Bitiş</label>
          <AppDatePicker
            id={endId}
            ariaLabel="Ders bitiş tarihi"
            value={value.bitis_tarihi}
            minDate={value.baslangic_tarihi || undefined}
            maxDate={programEnd || undefined}
            onChange={(iso) => onChange({ ...value, bitis_tarihi: iso })}
          />
        </div>
      </div>
      <div className="od-form-row" style={{ alignItems: 'flex-end' }}>
        <div className="od-form-group" style={{ flex: 1 }}>
          <label htmlFor={hedefId}>Hedef saat</label>
          <input
            id={hedefId}
            type="number"
            min={0}
            step={0.5}
            inputMode="decimal"
            placeholder="Örn. 5"
            value={value.hedef_saat}
            onChange={(e) => onChange({ ...value, hedef_saat: e.target.value })}
          />
          <span className="od-form-hint">İşlenen + planlanan süre bu saate düşünce oturum üretilmez.</span>
        </div>
        <div className="od-form-group" style={{ flex: '0 0 auto' }}>
          <div className="od-attend-actions" role="group" aria-label="Hafta kısayolu">
            <button type="button" className="od-btn od-btn-secondary od-btn-sm" onClick={() => applyWeeks(3)}>
              +3 hafta
            </button>
            <button type="button" className="od-btn od-btn-secondary od-btn-sm" onClick={() => applyWeeks(4)}>
              +4 hafta
            </button>
          </div>
        </div>
      </div>
      {hint && <p className="od-form-hint">{hint}</p>}
      {onEndEarly ? (
        <>
          <button
            type="button"
            className="od-btn od-btn-secondary od-btn-sm"
            disabled={endingEarly}
            onClick={onEndEarly}
          >
            {endingEarly ? 'Kapatılıyor…' : 'Dersi erken bitir'}
          </button>
          <span className="od-form-hint">
            İşlenen dersler kalır; seçilen ders ve sonrasındaki planlı oturumlar kapanır. Saat kotası varsa işlenen süreye çekilir.
          </span>
        </>
      ) : null}
    </div>
  );
}
