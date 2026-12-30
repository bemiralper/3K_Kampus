'use client';

import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  MessageSquareDashed,
} from 'lucide-react';
import type { BirebirOturum } from '@/lib/ozel-ders-api';
import { resolveWaRowStatus } from './oturumUtils';

type Props = {
  oturum: BirebirOturum;
  compact?: boolean;
  onClick?: () => void;
};

/** Seçenek A: kompakt WhatsApp teslimat ikon göstergesi (boş = henüz mesaj beklenmez). */
export default function OturumWaIcon({ oturum, compact = false, onClick }: Props) {
  const status = resolveWaRowStatus(oturum);
  if (status.state === 'none') {
    return compact ? null : <span className="owb-wa-col" aria-hidden="true" />;
  }

  const size = compact ? 12 : 14;
  const icon = (() => {
    switch (status.state) {
      case 'failed':
        return <AlertCircle size={size} strokeWidth={2.2} />;
      case 'read':
      case 'delivered':
        return <CheckCheck size={size} strokeWidth={2.2} />;
      case 'sent':
        return <Check size={size} strokeWidth={2.3} />;
      case 'pending':
        return <Clock size={size} strokeWidth={2.1} />;
      case 'unsent':
      default:
        return <MessageSquareDashed size={size} strokeWidth={1.9} />;
    }
  })();

  if (compact) {
    return (
      <span
        className={`owb-wa-mini is-${status.state}`}
        title={status.title}
        aria-label={status.title}
      >
        {icon}
      </span>
    );
  }

  return (
    <span className="owb-wa-col" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={`owb-wa-btn is-${status.state}`}
        title={status.title}
        aria-label={`${oturum.ogrenci_ad}: ${status.title}`}
        onClick={onClick}
      >
        {icon}
      </button>
    </span>
  );
}
