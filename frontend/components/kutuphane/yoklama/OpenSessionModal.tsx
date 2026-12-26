'use client';

import type { SubeInfo } from '@/lib/kutuphane-api';
import DropdownSelect from '@/components/attendance/DropdownSelect';
import YoklamaModalPortal from './YoklamaModalPortal';

interface PeriodOption {
  key: string;
  label: string;
  shortLabel: string;
  disabled: boolean;
}

interface OpenSessionModalProps {
  open: boolean;
  libraryName: string;
  librarySubeAdi?: string;
  openType: 'PERIOD' | 'LESSON';
  onOpenTypeChange: (next: 'PERIOD' | 'LESSON') => void;
  selectedPeriyot: string;
  onPeriyotChange: (next: string) => void;
  periodOptions: PeriodOption[];
  subeler: SubeInfo[];
  selectedSube: number | null;
  onSubeChange: (next: number | null) => void;
  selectedDate: string;
  onDateChange: (next: string) => void;
  busy: boolean;
  onClose: () => void;
  onOpenAllPeriods: () => void;
  onSubmit: () => void;
}

export default function OpenSessionModal({
  open,
  libraryName,
  librarySubeAdi,
  openType,
  onOpenTypeChange,
  selectedPeriyot,
  onPeriyotChange,
  periodOptions,
  subeler,
  selectedSube,
  onSubeChange,
  selectedDate,
  onDateChange,
  busy,
  onClose,
  onOpenAllPeriods,
  onSubmit,
}: OpenSessionModalProps) {
  if (!open) return null;

  return (
    <YoklamaModalPortal>
      <div className="sd-veil" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div
          className="sd-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sd-open-title"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sd-dialog-head">
            <p className="sd-dialog-kicker">{libraryName}</p>
            <h2 id="sd-open-title">Yoklamayı aç</h2>
          </div>
          <div className="sd-dialog-body">
            <div>
              <span className="sd-label">Tip</span>
              <div className="sd-choices" role="radiogroup" aria-label="Yoklama tipi">
                {[
                  { key: 'PERIOD' as const, label: 'Periyot', desc: 'Tüm periyot, tek liste' },
                  { key: 'LESSON' as const, label: 'Ders', desc: 'Her ders ayrı' },
                ].map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    role="radio"
                    aria-checked={openType === t.key}
                    className={`sd-choice${openType === t.key ? ' is-active' : ''}`}
                    onClick={() => onOpenTypeChange(t.key)}
                  >
                    <strong>{t.label}</strong>
                    <span>{t.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="sd-field">
              <label>Periyot</label>
              <DropdownSelect
                value={selectedPeriyot}
                ariaLabel="Periyot seç"
                options={periodOptions.map((p) => ({
                  value: p.key,
                  label: p.disabled ? `${p.shortLabel} (kapalı)` : p.shortLabel,
                }))}
                onChange={onPeriyotChange}
              />
              {periodOptions.every((p) => p.disabled) && (
                <p className="sd-hint is-warn">Bu gün için aktif periyot yok.</p>
              )}
            </div>

            {openType === 'LESSON' && (
              <div className="sd-field">
                <label>Şube</label>
                <DropdownSelect
                  value={selectedSube ? String(selectedSube) : ''}
                  ariaLabel="Şube seç"
                  options={[
                    { value: '', label: 'Şube seçin' },
                    ...subeler.filter((s) => s.program_var).map((s) => ({ value: String(s.id), label: s.ad })),
                  ]}
                  onChange={(val) => onSubeChange(val ? Number(val) : null)}
                />
                <p className="sd-hint">
                  {librarySubeAdi
                    ? `Salon şubesi: ${librarySubeAdi}`
                    : 'Ders programı olan şube gerekli'}
                </p>
              </div>
            )}

            <div className="sd-field">
              <label htmlFor="sd-open-tarih">Tarih</label>
              <input
                id="sd-open-tarih"
                type="date"
                value={selectedDate}
                onChange={(e) => { if (e.target.value) onDateChange(e.target.value); }}
                className="sd-input"
              />
            </div>
          </div>
          <div className="sd-dialog-foot">
            <button type="button" className="sd-btn" onClick={onClose} disabled={busy}>Vazgeç</button>
            <div className="sd-dialog-foot-actions">
              {openType === 'PERIOD' && periodOptions.some((p) => !p.disabled) && (
                <button type="button" className="sd-btn" onClick={onOpenAllPeriods} disabled={busy}>
                  Hepsini aç
                </button>
              )}
              <button type="button" className="sd-btn sd-btn-primary" onClick={onSubmit} disabled={busy}>
                {busy ? 'Açılıyor…' : 'Oturumu aç'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </YoklamaModalPortal>
  );
}
