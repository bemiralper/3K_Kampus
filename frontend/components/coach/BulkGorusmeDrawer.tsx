'use client';

import { useEffect, useState } from 'react';
import { CalendarPlus, Info } from 'lucide-react';
import { useKurum } from '@/lib/contexts/KurumContext';
import CoachActionSheet from '@/components/coach/CoachActionSheet';
import { gorusmeService } from '@/app/admin/coaching/meetings/services/gorusme-api';
import type { GorusmeCreatePayload, KullaniciBilgi } from '@/app/admin/coaching/meetings/types';

interface BulkStudent {
  id: number;
  tam_ad: string;
}

interface BulkGorusmeDrawerProps {
  students: BulkStudent[];
  onClose: () => void;
  onSuccess?: (created: number) => void;
}

const TUR_OPTIONS = [
  { value: 'ogrenci', label: 'Öğrenci' },
  { value: 'veli', label: 'Veli' },
  { value: 'motivasyon', label: 'Motivasyon' },
  { value: 'akademik_analiz', label: 'Akademik' },
];

const YONTEM_OPTIONS = [
  { value: 'yuz_yuze', label: 'Yüz yüze' },
  { value: 'telefon', label: 'Telefon' },
  { value: 'online', label: 'Online' },
];

export default function BulkGorusmeDrawer({
  students,
  onClose,
  onSuccess,
}: BulkGorusmeDrawerProps) {
  const { activeKurum } = useKurum();
  const [kullanici, setKullanici] = useState<KullaniciBilgi | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    konu: '',
    gorusme_tarihi: new Date().toISOString().split('T')[0],
    gorusme_turu: 'ogrenci',
    yontem: 'yuz_yuze',
    notlar: '',
  });

  useEffect(() => {
    gorusmeService.kullaniciBilgi().then(setKullanici).catch(() => null);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.konu.trim()) {
      setError('Konu zorunludur.');
      return;
    }
    if (!activeKurum?.id) {
      setError('Kurum seçili değil.');
      return;
    }
    const coachId = kullanici?.coach_profile_id;
    if (!coachId) {
      setError('Koç profili bulunamadı.');
      return;
    }

    setSaving(true);
    setError('');
    let created = 0;

    try {
      for (const student of students) {
        const payload: GorusmeCreatePayload = {
          kurum_id: activeKurum.id,
          ogrenci_id: student.id,
          koc_id: coachId,
          gorusme_turu: form.gorusme_turu,
          durum: 'planlandi',
          yontem: form.yontem,
          oncelik: 'normal',
          gorusme_tarihi: form.gorusme_tarihi,
          konu: form.konu.trim(),
          notlar: form.notlar.trim() || undefined,
        };
        await gorusmeService.create(payload);
        created += 1;
      }
      onSuccess?.(created);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message}${created > 0 ? ` (${created} kayıt oluşturuldu)` : ''}`
          : 'Toplu planlama başarısız',
      );
    } finally {
      setSaving(false);
    }
  };

  const footer = (
    <>
      <button type="button" className="cam-btn-ghost" onClick={onClose} disabled={saving}>
        Vazgeç
      </button>
      <button
        type="submit"
        form="bulk-gorusme-form"
        className="cam-btn-primary"
        disabled={saving}
      >
        <CalendarPlus size={15} strokeWidth={2.2} />
        <span>{saving ? 'Planlanıyor…' : `${students.length} görüşme oluştur`}</span>
      </button>
    </>
  );

  return (
    <CoachActionSheet
      title="Toplu Görüşme Planla"
      subtitle={`${students.length} öğrenci için aynı görüşme taslağı oluşturulur.`}
      icon={<CalendarPlus size={18} strokeWidth={2.1} />}
      onClose={onClose}
      footer={footer}
    >
      <form id="bulk-gorusme-form" className="cam-stack" onSubmit={handleSubmit}>
        <div className="cam-field">
          <span className="cam-label">Seçili öğrenciler ({students.length})</span>
          <div className="cam-student-chips">
            {students.map((s) => (
              <span key={s.id} className="cam-student-tag">{s.tam_ad}</span>
            ))}
          </div>
        </div>

        <div className="cam-row2">
          <div className="cam-field">
            <label htmlFor="bulk-konu" className="cam-label">Konu *</label>
            <input
              id="bulk-konu"
              className="cam-input"
              value={form.konu}
              onChange={(e) => setForm({ ...form, konu: e.target.value })}
              placeholder="Örn. Haftalık değerlendirme"
            />
          </div>
          <div className="cam-field">
            <label htmlFor="bulk-tarih" className="cam-label">Tarih</label>
            <input
              id="bulk-tarih"
              type="date"
              className="cam-input"
              value={form.gorusme_tarihi}
              onChange={(e) => setForm({ ...form, gorusme_tarihi: e.target.value })}
            />
          </div>
        </div>

        <div className="cam-field">
          <span className="cam-label">Tür</span>
          <div className="cam-chips">
            {TUR_OPTIONS.map((t) => (
              <button
                key={t.value}
                type="button"
                className={`cam-chip${form.gorusme_turu === t.value ? ' is-active' : ''}`}
                onClick={() => setForm({ ...form, gorusme_turu: t.value })}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="cam-field">
          <span className="cam-label">Yöntem</span>
          <div className="cam-chips">
            {YONTEM_OPTIONS.map((y) => (
              <button
                key={y.value}
                type="button"
                className={`cam-chip${form.yontem === y.value ? ' is-active' : ''}`}
                onClick={() => setForm({ ...form, yontem: y.value })}
              >
                {y.label}
              </button>
            ))}
          </div>
        </div>

        <div className="cam-field">
          <label htmlFor="bulk-not" className="cam-label">Notlar (opsiyonel)</label>
          <textarea
            id="bulk-not"
            className="cam-textarea"
            rows={2}
            value={form.notlar}
            onChange={(e) => setForm({ ...form, notlar: e.target.value })}
            placeholder="Tüm öğrencilere eklenecek ortak not…"
          />
        </div>

        <div className="cam-note">
          <Info size={15} />
          <span>Görüşmeler &quot;Planlandı&quot; durumunda takviminize eklenir; sonrasında tek tek saat ve not güncelleyebilirsiniz.</span>
        </div>

        {error && <p className="cam-error" role="alert">{error}</p>}
      </form>
    </CoachActionSheet>
  );
}
