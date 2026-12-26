'use client';

import { useState } from 'react';
import {
  Calendar,
  Clock,
  Edit3,
  Folder,
  MapPin,
  Tag,
  Trash2,
} from 'lucide-react';
import CoachActionSheet from '@/components/coach/CoachActionSheet';
import {
  EVENT_CATEGORY_LABELS,
  EVENT_STATUS_LABELS,
  type CalendarEvent,
} from '@/lib/takvim-api';

interface CoachEventDetailModalProps {
  event: CalendarEvent;
  onClose: () => void;
  onEdit: (event: CalendarEvent) => void;
  onDelete: (eventId: string) => Promise<void> | void;
}

function formatDateTime(iso?: string, allDay?: boolean): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('tr-TR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (allDay) {
    return d.toLocaleDateString('tr-TR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
  }
  return d.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function CoachEventDetailModal({
  event,
  onClose,
  onEdit,
  onDelete,
}: CoachEventDetailModalProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const et = event.event_type;
  const statusInfo = EVENT_STATUS_LABELS[event.durum];
  const color = event.renk || et?.renk || '#0262a7';

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDelete(event.id);
    } finally {
      setDeleting(false);
    }
  };

  const footer = confirmDelete ? (
    <>
      <button
        type="button"
        className="cam-btn-ghost"
        disabled={deleting}
        onClick={() => setConfirmDelete(false)}
      >
        Vazgeç
      </button>
      <button
        type="button"
        className="cam-btn-danger"
        disabled={deleting}
        onClick={() => void handleConfirmDelete()}
      >
        <Trash2 size={14} strokeWidth={2.2} />
        <span>{deleting ? 'Siliniyor…' : 'Evet, Sil'}</span>
      </button>
    </>
  ) : (
    <>
      <button
        type="button"
        className="cam-btn-ghost"
        onClick={() => setConfirmDelete(true)}
        style={{ marginRight: 'auto', color: '#be123c' }}
      >
        <Trash2 size={14} strokeWidth={2} />
        <span>Sil</span>
      </button>
      <button type="button" className="cam-btn-ghost" onClick={onClose}>
        Kapat
      </button>
      <button type="button" className="cam-btn-primary" onClick={() => onEdit(event)}>
        <Edit3 size={14} strokeWidth={2.1} />
        <span>Düzenle</span>
      </button>
    </>
  );

  return (
    <CoachActionSheet
      title={event.baslik}
      subtitle={statusInfo?.label || undefined}
      icon={<Calendar size={18} strokeWidth={2.1} style={{ color }} />}
      onClose={onClose}
      footer={footer}
    >
      <div className="cam-stack">
        {confirmDelete && (
          <div className="cam-error" role="alert">
            Bu etkinlik kalıcı olarak silinecek. Devam etmek istiyor musunuz?
          </div>
        )}

        <div className="ctk-detail-grid">
          {et && (
            <div className="ctk-detail-cell">
              <span className="ctk-detail-lbl"><Tag size={12} /> Tür</span>
              <strong>{et.ad}</strong>
            </div>
          )}
          {et && (
            <div className="ctk-detail-cell">
              <span className="ctk-detail-lbl"><Folder size={12} /> Kategori</span>
              <strong>{EVENT_CATEGORY_LABELS[et.kategori] || et.kategori}</strong>
            </div>
          )}
          <div className="ctk-detail-cell">
            <span className="ctk-detail-lbl"><Clock size={12} /> Başlangıç</span>
            <strong>{formatDateTime(event.baslangic, event.tum_gun)}</strong>
          </div>
          {event.bitis && (
            <div className="ctk-detail-cell">
              <span className="ctk-detail-lbl"><Clock size={12} /> Bitiş</span>
              <strong>{formatDateTime(event.bitis, event.tum_gun)}</strong>
            </div>
          )}
          {event.salon_adi && (
            <div className="ctk-detail-cell">
              <span className="ctk-detail-lbl"><MapPin size={12} /> Salon</span>
              <strong>{event.salon_adi}</strong>
            </div>
          )}
          {event.konum && (
            <div className="ctk-detail-cell">
              <span className="ctk-detail-lbl"><MapPin size={12} /> Konum</span>
              <strong>{event.konum}</strong>
            </div>
          )}
        </div>

        {event.tum_gun && (
          <div className="cam-note">
            <Calendar size={14} />
            <span>Bu kayıt tüm gün etkinliği olarak planlanmıştır.</span>
          </div>
        )}

        {event.aciklama && (
          <div className="cam-field">
            <span className="cam-label">Açıklama</span>
            <div className="ctk-detail-desc">{event.aciklama}</div>
          </div>
        )}
      </div>
    </CoachActionSheet>
  );
}
