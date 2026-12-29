'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { WhatsAppPreviewBubble } from '@/components/communication';
import '@/components/communication/communication.css';
import type { SetOturumDurumPayload } from '@/lib/ozel-ders-api';
import {
  OZEL_DERS_WHATSAPP_TEMPLATES,
  ozelDersEventKey,
  resolveOzelDersTemplate,
  type OzelDersPreviewContext,
} from '@/lib/ozel-ders-whatsapp-templates';
import { Drawer } from './ozelDersUi';
import {
  defaultSendWhatsapp,
  needsSebep,
  needsTelafiChoice,
  OTURUM_DURUM_LABEL,
  SEBEP_OPTIONS,
  TELAFI_DURUM_LABEL,
} from './oturumDurum';

type Props = {
  open: boolean;
  onClose: () => void;
  durum: string;
  description?: string;
  notes?: string;
  preview?: OzelDersPreviewContext;
  busy?: boolean;
  onConfirm: (payload: SetOturumDurumPayload) => void | Promise<void>;
};

function sebepLabel(kod: string, aciklama: string): string {
  const opt = SEBEP_OPTIONS.find((o) => o.value === kod);
  if (kod === 'DIGER' && aciklama.trim()) return aciklama.trim();
  if (opt && aciklama.trim()) return `${opt.label} — ${aciklama.trim()}`;
  return aciklama.trim() || opt?.label || '';
}

export default function YoklamaDurumDrawer({
  open,
  onClose,
  durum,
  description,
  notes,
  preview,
  busy,
  onConfirm,
}: Props) {
  const uid = useId();
  const sebepAciklamaId = `${uid}-sebep-aciklama`;
  const veliNotuId = `${uid}-veli-notu`;
  const localNotesId = `${uid}-local-notes`;

  const [sebepKodu, setSebepKodu] = useState('');
  const [sebepAciklama, setSebepAciklama] = useState('');
  const [telafiDurumu, setTelafiDurumu] = useState<'GEREKMIYOR' | 'BEKLENIYOR'>('BEKLENIYOR');
  const [sendWhatsapp, setSendWhatsapp] = useState(false);
  const [localNotes, setLocalNotes] = useState('');
  const [veliNotu, setVeliNotu] = useState('');

  useEffect(() => {
    if (!open) return;
    setSebepKodu('');
    setSebepAciklama('');
    setTelafiDurumu('BEKLENIYOR');
    setSendWhatsapp(defaultSendWhatsapp(durum));
    setLocalNotes(notes || '');
    setVeliNotu('');
  }, [open, durum, notes]);

  const sebepRequired = needsSebep(durum);
  const telafiRequired = needsTelafiChoice(durum);
  const showWhatsapp = ['ISLENDI', 'ONLINE', 'OGRETMEN_GELMEDI', 'OGRENCI_GELMEDI', 'IPTAL'].includes(
    durum,
  );
  const sebepInvalid =
    sebepRequired && (!sebepKodu || (sebepKodu === 'DIGER' && !sebepAciklama.trim()));

  const eventKey = ozelDersEventKey(durum, telafiDurumu);
  const template = eventKey ? OZEL_DERS_WHATSAPP_TEMPLATES[eventKey] : undefined;
  const usesEkBilgi = eventKey === 'ozel_ders.iptal';
  const showVeliNotu = showWhatsapp && sendWhatsapp && usesEkBilgi;

  const previewText = useMemo(() => {
    if (!template) return '';
    return resolveOzelDersTemplate(template.body, {
      ogrenci_ad: preview?.ogrenci_ad || '…',
      ders_tarihi: preview?.ders_tarihi || '…',
      ders_saati: preview?.ders_saati || '…',
      ders_adi: preview?.ders_adi || '…',
      ogretmen_ad: preview?.ogretmen_ad || '',
      sebep: sebepLabel(sebepKodu, sebepAciklama) || '…',
      ek_bilgi: veliNotu.trim(),
      telafi_tarihi: preview?.telafi_tarihi || '',
      telafi_saati: preview?.telafi_saati || '',
    });
  }, [template, preview, sebepKodu, sebepAciklama, veliNotu]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (sebepInvalid) return;
    const payload: SetOturumDurumPayload = {
      durum,
      notes: localNotes.trim(),
      send_whatsapp: sendWhatsapp,
    };
    if (showVeliNotu && veliNotu.trim()) payload.veli_notu = veliNotu.trim();
    if (sebepRequired) {
      payload.sebep_kodu = sebepKodu;
      if (sebepAciklama.trim()) payload.sebep_aciklama = sebepAciklama.trim();
    }
    if (telafiRequired) payload.telafi_durumu = telafiDurumu;
    await onConfirm(payload);
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      layer={1}
      title={`Yoklama: ${OTURUM_DURUM_LABEL[durum] || durum}`}
      description={description}
      footer={
        <>
          <button type="button" className="od-btn od-btn-secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
          <button
            type="submit"
            form="od-yoklama-durum-form"
            className="od-btn od-btn-primary"
            disabled={busy || sebepInvalid}
          >
            {busy ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </>
      }
    >
      <form id="od-yoklama-durum-form" className="od-form" onSubmit={handleSubmit}>
        {sebepRequired && (
          <>
            <div className="od-form-group">
              <label>
                Sebep <span className="req">*</span>
              </label>
              <AuraSelect
                value={sebepKodu}
                onChange={setSebepKodu}
                ariaLabel="Sebep"
                placeholder="Seçin"
                options={[
                  { value: '', label: 'Seçin' },
                  ...SEBEP_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
                ]}
              />
            </div>
            {sebepKodu === 'DIGER' && (
              <div className="od-form-group">
                <label htmlFor={sebepAciklamaId}>
                  Açıklama <span className="req">*</span>
                </label>
                <textarea
                  id={sebepAciklamaId}
                  rows={2}
                  required
                  value={sebepAciklama}
                  onChange={(e) => setSebepAciklama(e.target.value)}
                  placeholder="Kısa açıklama"
                />
              </div>
            )}
          </>
        )}

        {telafiRequired && (
          <div className="od-form-group">
            <label>
              Telafi <span className="req">*</span>
            </label>
            <AuraSelect
              value={telafiDurumu}
              onChange={(val) => setTelafiDurumu(val as 'GEREKMIYOR' | 'BEKLENIYOR')}
              ariaLabel="Telafi"
              options={[
                { value: 'BEKLENIYOR', label: TELAFI_DURUM_LABEL.BEKLENIYOR },
                { value: 'GEREKMIYOR', label: TELAFI_DURUM_LABEL.GEREKMIYOR },
              ]}
            />
          </div>
        )}

        {showWhatsapp && (
          <label className="od-checkbox-row">
            <input
              type="checkbox"
              checked={sendWhatsapp}
              onChange={(e) => setSendWhatsapp(e.target.checked)}
            />
            Veliye WhatsApp bildirimi gönder
            {template ? ` — ${template.title}` : ''}
          </label>
        )}

        {showVeliNotu && (
          <div className="od-form-group">
            <label htmlFor={veliNotuId}>Veliye ek bilgi</label>
            <textarea
              id={veliNotuId}
              rows={2}
              value={veliNotu}
              onChange={(e) => setVeliNotu(e.target.value)}
              placeholder="İsteğe bağlı; WhatsApp mesajına eklenir"
            />
          </div>
        )}

        <div className="od-form-group">
          <label htmlFor={localNotesId}>İç not (veliye gitmez)</label>
          <textarea
            id={localNotesId}
            rows={2}
            value={localNotes}
            onChange={(e) => setLocalNotes(e.target.value)}
            placeholder="Opsiyonel"
          />
        </div>

        {showWhatsapp && sendWhatsapp && template && (
          <div className="od-wa-preview-wrap">
            <span className="od-form-hint">
              Şablon: {template.title}
              {preview?.ogrenci_ad ? ` · ${preview.ogrenci_ad}` : ''}
            </span>
            <WhatsAppPreviewBubble text={previewText} className="od-wa-preview" />
          </div>
        )}
      </form>
    </Drawer>
  );
}
