'use client';

import { useEffect, useId, useState } from 'react';
import { Download } from 'lucide-react';
import { AppModal } from './ozelDersUi';
import type { YoklamaPdfGroupBy, YoklamaPdfOrientation } from '@/lib/ozel-ders-yoklama-pdf';

type Props = {
  open: boolean;
  busy: boolean;
  visibleCount: number;
  selectedCount: number;
  onClose: () => void;
  onConfirm: (opts: {
    scope: 'visible' | 'selected';
    groupBy: YoklamaPdfGroupBy;
    orientation: YoklamaPdfOrientation;
    includeSignature: boolean;
    includeNotes: boolean;
  }) => void;
};

export default function OturumPdfModal({
  open,
  busy,
  visibleCount,
  selectedCount,
  onClose,
  onConfirm,
}: Props) {
  const uid = useId();
  const [scope, setScope] = useState<'visible' | 'selected'>(
    selectedCount > 0 ? 'selected' : 'visible',
  );
  useEffect(() => {
    if (open) setScope(selectedCount > 0 ? 'selected' : 'visible');
  }, [open, selectedCount]);
  const [groupBy, setGroupBy] = useState<YoklamaPdfGroupBy>('gun');
  const [orientation, setOrientation] = useState<YoklamaPdfOrientation>('landscape');
  const [includeSignature, setIncludeSignature] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(true);

  const effectiveScope = scope === 'selected' && selectedCount > 0 ? 'selected' : 'visible';
  const targetCount = effectiveScope === 'selected' ? selectedCount : visibleCount;

  return (
    <AppModal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Yoklama PDF Hazırla"
      subtitle="İmzalı, özet şeritli ve yazdırılmaya hazır A4 yoklama föyü oluşturun."
      footer={
        <>
          <button type="button" className="od-btn od-btn-secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
          <button
            type="button"
            className="od-btn od-btn-primary"
            disabled={busy || targetCount === 0}
            onClick={() =>
              onConfirm({
                scope: effectiveScope,
                groupBy,
                orientation,
                includeSignature,
                includeNotes,
              })
            }
          >
            <Download size={14} strokeWidth={2.1} />
            {busy ? 'Hazırlanıyor…' : `PDF İndir (${targetCount} ders)`}
          </button>
        </>
      }
    >
      <div className="owb-root" style={{ gap: 14 }}>
        {selectedCount > 0 && (
          <div className="owb-field">
            <span className="owb-field-label" id={`${uid}-scope`}>Kapsam</span>
            <div className="owb-preset-group" role="group" aria-labelledby={`${uid}-scope`} style={{ width: 'fit-content' }}>
              <button
                type="button"
                className={`owb-preset-btn${effectiveScope === 'selected' ? ' is-active' : ''}`}
                onClick={() => setScope('selected')}
              >
                Seçilenler ({selectedCount})
              </button>
              <button
                type="button"
                className={`owb-preset-btn${effectiveScope === 'visible' ? ' is-active' : ''}`}
                onClick={() => setScope('visible')}
              >
                Görünen liste ({visibleCount})
              </button>
            </div>
          </div>
        )}

        <div className="owb-field">
          <span className="owb-field-label" id={`${uid}-group`}>Sayfa Gruplaması</span>
          <div className="owb-preset-group" role="group" aria-labelledby={`${uid}-group`} style={{ width: 'fit-content', flexWrap: 'wrap', height: 'auto', minHeight: 34 }}>
            {(
              [
                ['gun', 'Güne göre'],
                ['ogretmen', 'Öğretmene göre'],
                ['tek', 'Tek liste'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`owb-preset-btn${groupBy === k ? ' is-active' : ''}`}
                style={{ minHeight: 28 }}
                onClick={() => setGroupBy(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
          <span style={{ fontSize: '0.73rem', color: 'var(--owb-muted)' }}>
            {groupBy === 'gun'
              ? 'Her gün ayrı bir A4 sayfasında yazdırılır.'
              : groupBy === 'ogretmen'
                ? 'Her öğretmen için kendi derslerini içeren ayrı imzalı föy oluşur.'
                : 'Tüm oturumlar tarih sırasıyla tek akış halinde basılır.'}
          </span>
        </div>

        <div className="owb-field">
          <span className="owb-field-label" id={`${uid}-orient`}>Sayfa Yönü</span>
          <div className="owb-preset-group" role="group" aria-labelledby={`${uid}-orient`} style={{ width: 'fit-content' }}>
            <button
              type="button"
              className={`owb-preset-btn${orientation === 'landscape' ? ' is-active' : ''}`}
              onClick={() => setOrientation('landscape')}
            >
              Yatay A4 (Önerilen)
            </button>
            <button
              type="button"
              className={`owb-preset-btn${orientation === 'portrait' ? ' is-active' : ''}`}
              onClick={() => setOrientation('portrait')}
            >
              Dikey A4
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 2 }}>
          <label className="owb-check-line">
            <input
              type="checkbox"
              checked={includeSignature}
              onChange={(e) => setIncludeSignature(e.target.checked)}
            />
            İmza sütunu ekle
          </label>
          <label className="owb-check-line">
            <input
              type="checkbox"
              checked={includeNotes}
              onChange={(e) => setIncludeNotes(e.target.checked)}
            />
            Not / sebep sütunu ekle
          </label>
        </div>
      </div>
    </AppModal>
  );
}
