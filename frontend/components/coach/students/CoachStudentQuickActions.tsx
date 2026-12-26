'use client';

import { AlertTriangle, CalendarPlus, MessageSquare, Phone } from 'lucide-react';
import WhatsAppChatButton from '@/components/communication/WhatsAppChatButton';

interface CoachStudentQuickActionsProps {
  ogrenciTelefon?: string | null;
  ogrenciWhatsappUygun?: boolean;
  veliTelefon?: string | null;
  veliId?: number;
  ogrenciId?: number;
  ogrenciAd?: string;
  onGorusme: () => void;
  onRisk: () => void;
  onCall?: () => void;
  compact?: boolean;
}

export default function CoachStudentQuickActions({
  ogrenciTelefon,
  ogrenciWhatsappUygun = true,
  veliTelefon,
  veliId,
  ogrenciId,
  ogrenciAd,
  onGorusme,
  onRisk,
  onCall,
  compact = false,
}: CoachStudentQuickActionsProps) {
  const veliTel = veliTelefon?.replace(/\s/g, '') || '';
  const ogrTel = ogrenciTelefon?.replace(/\s/g, '') || '';
  const telHref = veliTel ? `tel:${veliTel}` : ogrTel ? `tel:${ogrTel}` : null;

  return (
    <div
      className={`coach-student-actions${compact ? ' is-compact' : ''}`}
      onClick={(e) => e.preventDefault()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {telHref ? (
        onCall ? (
          <button
            type="button"
            className="coach-student-action-btn"
            title={veliTel ? 'Veli / öğrenci ara' : 'İletişime geç'}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onCall();
            }}
          >
            <Phone size={14} strokeWidth={2} aria-hidden />
            {!compact && <span>{veliTel ? 'Veli Ara' : 'Ara'}</span>}
          </button>
        ) : (
          <a
            href={telHref}
            className="coach-student-action-btn"
            title={veliTel ? 'Veli ara' : 'Öğrenci ara'}
            onClick={(e) => e.stopPropagation()}
          >
            <Phone size={14} strokeWidth={2} aria-hidden />
            {!compact && <span>{veliTel ? 'Veli Ara' : 'Ara'}</span>}
          </a>
        )
      ) : (
        <button
          type="button"
          className="coach-student-action-btn is-disabled"
          disabled
          title="Telefon yok"
        >
          <Phone size={14} strokeWidth={2} aria-hidden />
          {!compact && <span>Ara</span>}
        </button>
      )}

      {ogrTel && ogrenciId && ogrenciWhatsappUygun ? (
        <WhatsAppChatButton
          phone={ogrenciTelefon!}
          ogrenciId={ogrenciId}
          contactLabel={ogrenciAd || 'Öğrenci'}
          className="coach-student-action-btn coach-student-action-btn--whatsapp coach-student-action-btn--wa-ogrenci"
          title="Öğrenciye WhatsApp"
          size={14}
          variant={compact ? 'icon' : 'pill'}
          label="Öğrenci"
        />
      ) : null}

      {veliTel && ogrenciId ? (
        <WhatsAppChatButton
          phone={veliTelefon!}
          ogrenciId={ogrenciId}
          veliId={veliId}
          contactLabel={ogrenciAd ? `${ogrenciAd} velisi` : 'Veli'}
          className="coach-student-action-btn coach-student-action-btn--whatsapp coach-student-action-btn--wa-veli"
          title="Veliye WhatsApp"
          size={14}
          variant={compact ? 'icon' : 'pill'}
          label="Veli"
        />
      ) : null}

      {!ogrTel && !veliTel ? (
        <button
          type="button"
          className="coach-student-action-btn is-disabled"
          disabled
          title="Telefon yok — öğrenci kartından kontrol edin"
        >
          <MessageSquare size={14} strokeWidth={2} aria-hidden />
          {!compact && <span>Mesaj</span>}
        </button>
      ) : null}

      <button
        type="button"
        className="coach-student-action-btn is-primary"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onGorusme();
        }}
        title="Görüşme ekle"
      >
        <CalendarPlus size={14} strokeWidth={2} aria-hidden />
        {!compact && <span>Görüşme</span>}
      </button>
      <button
        type="button"
        className="coach-student-action-btn is-danger"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onRisk();
        }}
        title="Risk bildir"
      >
        <AlertTriangle size={14} strokeWidth={2} aria-hidden />
        {!compact && <span>Risk</span>}
      </button>
    </div>
  );
}
