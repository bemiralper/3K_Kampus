'use client';

import type { KeyboardEvent } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  MessageSquare,
  Phone,
  Users,
  Video,
} from 'lucide-react';
import type { GorusmeKaydiListItem } from '@/app/admin/coaching/meetings/types';
import {
  fmtGorusmeDate,
  fmtGorusmeTime,
  gorusmeDurumLabel,
} from './gorusme-meeting-utils';

interface GorusmeMeetingCardProps {
  meeting: GorusmeKaydiListItem;
  variant: 'veli' | 'full';
  clickable?: boolean;
  showHint?: boolean;
  onClick?: () => void;
}

function statusPillClass(durum: string) {
  if (durum === 'tamamlandi') return 'is-good';
  if (durum === 'planlandi') return 'is-blue';
  if (durum === 'iptal') return 'is-bad';
  if (durum === 'ertelendi') return 'is-warn';
  return 'is-muted';
}

function methodMeta(yontem: string) {
  if (yontem === 'telefon') return { cls: 'is-telefon', Icon: Phone };
  if (yontem === 'online') return { cls: 'is-online', Icon: Video };
  if (yontem === 'yuz_yuze') return { cls: '', Icon: Users };
  return { cls: '', Icon: MessageSquare };
}

export default function GorusmeMeetingCard({
  meeting,
  variant,
  clickable = false,
  onClick,
}: GorusmeMeetingCardProps) {
  const { cls, Icon } = methodMeta(meeting.yontem);
  const timeStr = fmtGorusmeTime(meeting.gorusme_saati);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!clickable || !onClick) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClick();
    }
  };

  return (
    <article
      className={`s360i-meet-card${cls ? ` ${cls}` : ''}`}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? onClick : undefined}
      onKeyDown={clickable ? handleKeyDown : undefined}
    >
      <div className="s360i-meet-top">
        <span className="s360i-pill is-blue">
          <Icon size={12} />
          {meeting.yontem_display}
        </span>
        <span className={`s360i-pill ${statusPillClass(meeting.durum)}`}>
          {gorusmeDurumLabel(meeting.durum, meeting.durum_display)}
        </span>
      </div>

      <h3 className="s360i-meet-title">{meeting.konu}</h3>

      <div className="s360i-meet-meta">
        <span>
          <Calendar size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
          {fmtGorusmeDate(meeting.gorusme_tarihi)}
        </span>
        {timeStr && (
          <span>
            <Clock size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
            {timeStr}
          </span>
        )}
        {variant === 'full' && <span>{meeting.gorusme_turu_display}</span>}
      </div>

      <div className="s360i-meet-foot">
        <span>
          {meeting.koc_adi}
          {variant === 'full' && meeting.aksiyon_sayisi > 0 && (
            <>
              {' · '}
              <CheckCircle2 size={12} style={{ verticalAlign: '-2px', marginRight: 3 }} />
              {meeting.tamamlanan_aksiyon}/{meeting.aksiyon_sayisi} aksiyon
            </>
          )}
        </span>
        <ChevronRight size={15} />
      </div>
    </article>
  );
}
