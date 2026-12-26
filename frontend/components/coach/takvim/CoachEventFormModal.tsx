'use client';

import { useEffect, useState } from 'react';
import { CalendarPlus, Edit3, MapPin, Save } from 'lucide-react';
import CoachActionSheet from '@/components/coach/CoachActionSheet';
import PortalSelect from '@/components/ui/PortalSelect';
import type {
  CalendarEvent,
  EventStatus,
  EventType,
  RecurrenceType,
} from '@/lib/takvim-api';

interface CoachEventFormModalProps {
  mode: 'create' | 'edit';
  defaults: Partial<CalendarEvent>;
  eventTypes: EventType[];
  onSave: (data: Partial<CalendarEvent>) => Promise<void>;
  onClose: () => void;
}

const SWATCHES = [
  '#0262a7', '#0ea5e9', '#14b8a6', '#16a34a', '#f59e0b',
  '#f97316', '#ef4444', '#8b5cf6', '#6366f1', '#64748b',
];

const STATUS_OPTIONS: { value: EventStatus; label: string }[] = [
  { value: 'SCHEDULED', label: 'Planlandı' },
  { value: 'IN_PROGRESS', label: 'Sürüyor' },
  { value: 'COMPLETED', label: 'Tamamlandı' },
  { value: 'CANCELLED', label: 'İptal' },
];

const RECURRENCE_OPTIONS: { value: string; label: string }[] = [
  { value: 'NONE', label: 'Tekrar yok' },
  { value: 'DAILY', label: 'Her gün' },
  { value: 'WEEKLY', label: 'Her hafta' },
  { value: 'MONTHLY', label: 'Her ay' },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** ISO değerini tarayıcı yerel saatinde YYYY-MM-DDTHH:mm formatına çevirir (UTC kaymasını önler). */
function toLocalDateTimeInput(iso?: string | null): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return `${iso}T09:00`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function toLocalDateInput(iso?: string | null): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export default function CoachEventFormModal({
  mode,
  defaults,
  eventTypes,
  onSave,
  onClose,
}: CoachEventFormModalProps) {
  const [baslik, setBaslik] = useState(defaults.baslik || '');
  const [aciklama, setAciklama] = useState(defaults.aciklama || '');
  const [eventTypeId, setEventTypeId] = useState(defaults.event_type_id || '');
  const [durum, setDurum] = useState<EventStatus>(defaults.durum || 'SCHEDULED');
  const [tumGun, setTumGun] = useState(defaults.tum_gun ?? true);
  const [baslangic, setBaslangic] = useState(() =>
    defaults.tum_gun ?? true
      ? toLocalDateInput(defaults.baslangic)
      : toLocalDateTimeInput(defaults.baslangic),
  );
  const [bitis, setBitis] = useState(() =>
    defaults.tum_gun ?? true
      ? toLocalDateInput(defaults.bitis || defaults.baslangic)
      : toLocalDateTimeInput(defaults.bitis || defaults.baslangic),
  );
  const [tekrarTipi, setTekrarTipi] = useState<RecurrenceType>(defaults.tekrar_tipi || 'NONE');
  const [tekrarBitis, setTekrarBitis] = useState(() => toLocalDateInput(defaults.tekrar_bitis));
  const [salonAdi, setSalonAdi] = useState(defaults.salon_adi || '');
  const [konum, setKonum] = useState(defaults.konum || '');
  const [renk, setRenk] = useState(defaults.renk || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (mode === 'create' && !eventTypeId && eventTypes.length) {
      const def =
        eventTypes.find(t => t.varsayilan_mi && t.is_active) ||
        eventTypes.find(t => t.is_active) ||
        eventTypes[0];
      if (def) {
        setEventTypeId(def.id);
        if (!renk) setRenk(def.renk || '#0262a7');
      }
    }
  }, [mode, eventTypeId, eventTypes, renk]);

  const handleToggleAllDay = (checked: boolean) => {
    setTumGun(checked);
    if (checked) {
      setBaslangic(prev => toLocalDateInput(prev));
      setBitis(prev => toLocalDateInput(prev || baslangic));
    } else {
      setBaslangic(prev => (prev ? `${toLocalDateInput(prev)}T09:00` : ''));
      setBitis(prev => (prev ? `${toLocalDateInput(prev)}T10:00` : ''));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!baslik.trim()) {
      setError('Başlık zorunludur.');
      return;
    }
    if (!eventTypeId) {
      setError('Etkinlik türü seçmelisiniz.');
      return;
    }
    if (!baslangic) {
      setError('Başlangıç tarihi seçmelisiniz.');
      return;
    }
    if (bitis && bitis < baslangic) {
      setError('Bitiş tarihi/saati başlangıçtan önce olamaz.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      await onSave({
        baslik: baslik.trim(),
        aciklama: aciklama.trim(),
        event_type_id: eventTypeId,
        durum,
        baslangic,
        bitis: bitis || baslangic,
        tum_gun: tumGun,
        tekrar_tipi: tekrarTipi,
        tekrar_bitis: tekrarTipi !== 'NONE' && tekrarBitis ? tekrarBitis : null,
        salon_adi: salonAdi.trim(),
        konum: konum.trim(),
        renk: renk || undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const footer = (
    <>
      <button type="button" className="cam-btn-ghost" onClick={onClose} disabled={saving}>
        Vazgeç
      </button>
      <button type="submit" form="ctk-event-form" className="cam-btn-primary" disabled={saving}>
        <Save size={14} strokeWidth={2.2} />
        <span>{saving ? 'Kaydediliyor…' : mode === 'create' ? 'Etkinlik Oluştur' : 'Kaydet'}</span>
      </button>
    </>
  );

  return (
    <CoachActionSheet
      title={mode === 'create' ? 'Yeni Etkinlik' : 'Etkinliği Düzenle'}
      subtitle={mode === 'create' ? 'Takvime yeni plan veya hatırlatma ekleyin.' : 'Etkinlik bilgilerini güncelleyin.'}
      icon={mode === 'create' ? <CalendarPlus size={18} strokeWidth={2.1} /> : <Edit3 size={18} strokeWidth={2.1} />}
      onClose={onClose}
      footer={footer}
    >
      <form id="ctk-event-form" className="cam-stack" onSubmit={handleSubmit}>
        <div className="cam-field">
          <label htmlFor="ctk-f-title" className="cam-label">Başlık *</label>
          <input
            id="ctk-f-title"
            className="cam-input"
            value={baslik}
            onChange={e => setBaslik(e.target.value)}
            placeholder="Örn. Veli toplantısı, Deneme hazırlık…"
            autoFocus
          />
        </div>

        <div className="cam-field">
          <span className="cam-label">Etkinlik Türü *</span>
          <div className="cam-chips">
            {eventTypes.map(t => {
              const active = eventTypeId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`cam-chip${active ? ' is-active' : ''}`}
                  onClick={() => {
                    setEventTypeId(t.id);
                    setRenk(t.renk || '#0262a7');
                  }}
                >
                  <i
                    className="ctk-swatch-dot"
                    style={{ background: active ? '#ffffff' : (t.renk || '#0262a7') }}
                    aria-hidden
                  />
                  <span>{t.ad}</span>
                </button>
              );
            })}
          </div>
        </div>

        <label className="cam-toggle-row">
          <span className="cam-toggle-copy">
            <strong>Tüm gün</strong>
            <span>Saat seçmeden tam gün olarak işaretle</span>
          </span>
          <input
            type="checkbox"
            checked={tumGun}
            onChange={e => handleToggleAllDay(e.target.checked)}
          />
        </label>

        <div className="cam-row2">
          <div className="cam-field">
            <label htmlFor="ctk-f-start" className="cam-label">Başlangıç *</label>
            <input
              id="ctk-f-start"
              type={tumGun ? 'date' : 'datetime-local'}
              className="cam-input"
              value={baslangic}
              onChange={e => setBaslangic(e.target.value)}
            />
          </div>
          <div className="cam-field">
            <label htmlFor="ctk-f-end" className="cam-label">Bitiş</label>
            <input
              id="ctk-f-end"
              type={tumGun ? 'date' : 'datetime-local'}
              className="cam-input"
              value={bitis}
              onChange={e => setBitis(e.target.value)}
            />
          </div>
        </div>

        <div className="cam-row2">
          <div className="cam-field">
            <span className="cam-label">Durum</span>
            <PortalSelect
              fullWidth
              ariaLabel="Etkinlik durumu"
              value={durum}
              onChange={v => setDurum(v as EventStatus)}
              options={STATUS_OPTIONS}
            />
          </div>
          <div className="cam-field">
            <span className="cam-label">Tekrar</span>
            <PortalSelect
              fullWidth
              ariaLabel="Tekrar sıklığı"
              value={tekrarTipi}
              onChange={v => setTekrarTipi(v as RecurrenceType)}
              options={RECURRENCE_OPTIONS}
            />
          </div>
        </div>

        {tekrarTipi !== 'NONE' && (
          <div className="cam-field">
            <label htmlFor="ctk-f-rec-end" className="cam-label">Tekrar bitiş tarihi</label>
            <input
              id="ctk-f-rec-end"
              type="date"
              className="cam-input"
              value={tekrarBitis}
              onChange={e => setTekrarBitis(e.target.value)}
            />
          </div>
        )}

        <div className="cam-row2">
          <div className="cam-field">
            <label htmlFor="ctk-f-room" className="cam-label"><MapPin size={11} style={{ display: 'inline', verticalAlign: '-1px' }} /> Salon</label>
            <input
              id="ctk-f-room"
              className="cam-input"
              value={salonAdi}
              onChange={e => setSalonAdi(e.target.value)}
              placeholder="Opsiyonel"
            />
          </div>
          <div className="cam-field">
            <label htmlFor="ctk-f-loc" className="cam-label">Konum</label>
            <input
              id="ctk-f-loc"
              className="cam-input"
              value={konum}
              onChange={e => setKonum(e.target.value)}
              placeholder="Opsiyonel"
            />
          </div>
        </div>

        <div className="cam-field">
          <span className="cam-label">Renk</span>
          <div className="ctk-swatch-row">
            {SWATCHES.map(hex => (
              <button
                key={hex}
                type="button"
                className={`ctk-swatch${renk === hex ? ' is-active' : ''}`}
                style={{ background: hex }}
                aria-label={`Renk ${hex}`}
                onClick={() => setRenk(hex)}
              />
            ))}
          </div>
        </div>

        <div className="cam-field">
          <label htmlFor="ctk-f-desc" className="cam-label">Açıklama</label>
          <textarea
            id="ctk-f-desc"
            className="cam-textarea"
            rows={2}
            value={aciklama}
            onChange={e => setAciklama(e.target.value)}
            placeholder="Kısa not veya detay…"
          />
        </div>

        {error && <p className="cam-error" role="alert">{error}</p>}
      </form>
    </CoachActionSheet>
  );
}
