'use client';

import { useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  BookX,
  CalendarOff,
  HeartCrack,
  Info,
  MessageSquareWarning,
  MoreHorizontal,
  TrendingDown,
} from 'lucide-react';
import { reportStudentRisk } from '@/lib/coach-api';
import CoachActionSheet from '@/components/coach/CoachActionSheet';

interface RiskBildirDrawerProps {
  studentId: number;
  studentName: string;
  onClose: () => void;
  onSuccess?: () => void;
}

const REASONS: { label: string; icon: ReactNode }[] = [
  { label: 'Ödev teslimi yok', icon: <BookX size={15} strokeWidth={2} /> },
  { label: 'Sınav performansı düştü', icon: <TrendingDown size={15} strokeWidth={2} /> },
  { label: 'Görüşme kaçırıldı', icon: <CalendarOff size={15} strokeWidth={2} /> },
  { label: 'Motivasyon kaybı', icon: <HeartCrack size={15} strokeWidth={2} /> },
  { label: 'Veli iletişimi gerekli', icon: <MessageSquareWarning size={15} strokeWidth={2} /> },
  { label: 'Diğer', icon: <MoreHorizontal size={15} strokeWidth={2} /> },
];

const QUICK_NOTES = [
  'Veli bilgilendirilecek',
  'Haftalık yakın takip başlatıldı',
  'Ödev desteği planlandı',
];

export default function RiskBildirDrawer({
  studentId,
  studentName,
  onClose,
  onSuccess,
}: RiskBildirDrawerProps) {
  const [reason, setReason] = useState(REASONS[0].label);
  const [notes, setNotes] = useState('');
  const [createDraft, setCreateDraft] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const appendQuickNote = (text: string) => {
    setNotes((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return text;
      if (trimmed.includes(text)) return prev;
      return `${trimmed}. ${text}`;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await reportStudentRisk(studentId, {
        reason,
        notes: notes.trim() || undefined,
        create_meeting_draft: createDraft,
      });
      if (res.success) {
        onSuccess?.();
        onClose();
        return;
      }
      setError(res.error || 'Risk bildirimi gönderilemedi.');
    } catch {
      setError('Risk bildirimi gönderilemedi.');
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
        form="risk-bildir-form"
        className="cam-btn-danger"
        disabled={saving}
      >
        <AlertTriangle size={15} strokeWidth={2.2} />
        <span>{saving ? 'Gönderiliyor…' : 'Risk Bildir'}</span>
      </button>
    </>
  );

  return (
    <CoachActionSheet
      title="Risk Bildir"
      subtitle="Risk Merkezi'ne kayıt düşer ve yönetim bilgilendirilir."
      studentName={studentName}
      tone="danger"
      icon={<AlertTriangle size={18} strokeWidth={2.1} />}
      onClose={onClose}
      footer={footer}
    >
      <form id="risk-bildir-form" className="cam-stack" onSubmit={handleSubmit}>
        <div className="cam-field">
          <span className="cam-label">Risk nedeni</span>
          <div className="cam-reason-grid" role="radiogroup" aria-label="Risk nedeni">
            {REASONS.map((r) => {
              const active = reason === r.label;
              return (
                <button
                  key={r.label}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`cam-reason-card${active ? ' is-active' : ''}`}
                  onClick={() => setReason(r.label)}
                >
                  <span className="cam-reason-icon" aria-hidden="true">
                    {r.icon}
                  </span>
                  <span>{r.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="cam-field">
          <label htmlFor="risk-notes" className="cam-label">Açıklama (opsiyonel)</label>
          <textarea
            id="risk-notes"
            className="cam-textarea"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Gözleminizi ve önerilen aksiyonu kısaca yazın…"
          />
          <div className="cam-chips">
            {QUICK_NOTES.map((tpl) => (
              <button
                key={tpl}
                type="button"
                className="cam-chip"
                onClick={() => appendQuickNote(tpl)}
              >
                + {tpl}
              </button>
            ))}
          </div>
        </div>

        <label className="cam-toggle-row">
          <span className="cam-toggle-copy">
            <strong>Görüşme taslağı da oluştur</strong>
            <span>Bildirimle birlikte planlanacak takip görüşmesi ekler</span>
          </span>
          <input
            type="checkbox"
            checked={createDraft}
            onChange={(e) => setCreateDraft(e.target.checked)}
          />
        </label>

        <div className="cam-note">
          <Info size={15} />
          <span>Bu bildirim yönetici ve müdürlere anlık olarak iletilir; öğrenci Risk Merkezi&apos;nde takip edilir.</span>
        </div>

        {error && <p className="cam-error" role="alert">{error}</p>}
      </form>
    </CoachActionSheet>
  );
}
