'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CalendarPlus,
  ChevronDown,
  ExternalLink,
  MessageCircle,
  MessageSquare,
} from 'lucide-react';
import { gorusmeService } from '@/app/admin/coaching/meetings/services/gorusme-api';
import type { GorusmeKaydiListItem } from '@/app/admin/coaching/meetings/types';
import {
  type ConversationListItem,
  fetchConversations,
  formatMessageTime,
} from '@/lib/communication-api';
import type { CoachStudentProfileStudent } from '@/lib/coach-api';
import { useCommunicationChat } from '@/components/communication/CommunicationChatProvider';
import GorusmeDetailDrawer from '@/components/coach/GorusmeDetailDrawer';
import GorusmeEkleDrawer from '@/components/coach/GorusmeEkleDrawer';
import GorusmeMeetingCard from '@/components/coach/student360/GorusmeMeetingCard';
import StudentPortalChatPanel from '@/components/coach/student360/StudentPortalChatPanel';
import { filterVeliMeetings } from '@/components/coach/student360/gorusme-meeting-utils';
import s from './StudentProfileV3.module.css';

export type V3CommFilter = 'all' | 'meeting' | 'whatsapp' | 'veli';

interface Props {
  student: CoachStudentProfileStudent;
  initialFilter?: V3CommFilter;
  onAddMeeting?: () => void;
  refreshKey?: number;
}

function waInitials(name?: string | null, phone?: string) {
  const src = (name || '').trim();
  if (src) {
    const parts = src.split(/\s+/);
    return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase() || 'WA';
  }
  return (phone || 'WA').replace(/\D/g, '').slice(-2) || 'WA';
}

function kindLabel(kind?: string) {
  if (kind === 'veli') return 'Veli';
  if (kind === 'ogrenci') return 'Öğrenci';
  if (kind === 'koc') return 'Koç';
  if (kind === 'ogretmen') return 'Öğretmen';
  return 'Sohbet';
}

function ts(val?: string | null) {
  if (!val) return 0;
  const t = new Date(val).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export default function StudentCommV3({
  student,
  initialFilter = 'all',
  onAddMeeting,
  refreshKey = 0,
}: Props) {
  const chat = useCommunicationChat();
  const [filter, setFilter] = useState<V3CommFilter>(initialFilter);
  const [meetings, setMeetings] = useState<GorusmeKaydiListItem[]>([]);
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [partialError, setPartialError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detailReadOnly, setDetailReadOnly] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [portalOpen, setPortalOpen] = useState(false);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  const veliTelefon = student.veli_telefon || student.veli?.telefon || null;
  const veliId =
    student.veli?.id ??
    student.veliler?.find((v) => v.varsayilan)?.id ??
    student.veliler?.[0]?.id ??
    undefined;

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    setPartialError(null);
    try {
      const [mRes, cRes] = await Promise.allSettled([
        gorusmeService.list({
          ogrenci_id: String(student.id),
          ordering: '-gorusme_tarihi',
        }),
        fetchConversations({ ogrenci_id: student.id }),
      ]);
      if (mRes.status === 'fulfilled') setMeetings(Array.isArray(mRes.value) ? mRes.value : []);
      if (cRes.status === 'fulfilled') setConversations(cRes.value.conversations || []);
      if (mRes.status === 'rejected' && cRes.status === 'rejected') {
        setError('İletişim geçmişi yüklenemedi.');
      } else if (mRes.status === 'rejected') {
        setMeetings([]);
        setPartialError('Görüşme kayıtları yüklenemedi; yalnız WhatsApp sohbetleri gösteriliyor.');
      } else if (cRes.status === 'rejected') {
        setConversations([]);
        setPartialError('WhatsApp sohbetleri yüklenemedi; yalnız görüşmeler gösteriliyor.');
      }
    } finally {
      setLoading(false);
    }
  }, [student.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshKey]);

  const veliMeetings = useMemo(() => filterVeliMeetings(meetings), [meetings]);

  const feed = useMemo(() => {
    type Row =
      | { id: string; kind: 'meeting'; at: number; data: GorusmeKaydiListItem }
      | { id: string; kind: 'whatsapp'; at: number; data: ConversationListItem };

    const out: Row[] = [];
    if (filter === 'all' || filter === 'meeting') {
      meetings.forEach((m) => out.push({ id: `m-${m.id}`, kind: 'meeting', at: ts(m.gorusme_tarihi), data: m }));
    } else if (filter === 'veli') {
      veliMeetings.forEach((m) => out.push({ id: `v-${m.id}`, kind: 'meeting', at: ts(m.gorusme_tarihi), data: m }));
    }
    if (filter === 'all' || filter === 'whatsapp') {
      conversations.forEach((c) => out.push({ id: `w-${c.id}`, kind: 'whatsapp', at: ts(c.last_message_at), data: c }));
    }
    return out.sort((a, b) => b.at - a.at);
  }, [filter, meetings, veliMeetings, conversations]);

  const openWa = (conv: ConversationListItem) => {
    const label = conv.contact_name || conv.veli_ad || student.full_name;
    if (chat?.openChat && conv.contact_phone) {
      chat.openChat({
        phone: conv.contact_phone,
        contactLabel: label,
        ogrenciId: student.id,
        veliId: conv.contact_kind === 'veli' ? veliId : undefined,
      });
    }
  };

  return (
    <div className={s.stack}>
      <div className={s.examBar}>
        <div className={s.filterGroup} role="tablist" aria-label="İletişim filtresi">
          {(
            [
              ['all', 'Tümü', meetings.length + conversations.length],
              ['meeting', 'Görüşme', meetings.length],
              ['whatsapp', 'WhatsApp', conversations.length],
              ['veli', 'Veli Notları', veliMeetings.length],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={`${s.filterBtn}${filter === id ? ` ${s.filterBtnActive}` : ''}`}
              onClick={() => setFilter(id)}
            >
              <span>{label}</span>
              <span className={s.filterCount}>{count}</span>
            </button>
          ))}
        </div>

        <div className={s.examActions}>
          {onAddMeeting && (
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={onAddMeeting}>
              <CalendarPlus size={14} />
              <span>Görüşme</span>
            </button>
          )}
          {veliTelefon && chat?.openChat && (
            <button
              type="button"
              className={`${s.btn} ${s.btnWa}`}
              onClick={() =>
                chat.openChat({
                  phone: veliTelefon,
                  ogrenciId: student.id,
                  veliId,
                  contactLabel: student.full_name ? `${student.full_name} velisi` : 'Veli',
                })
              }
            >
              <MessageSquare size={14} />
              <span>Veliye yaz</span>
            </button>
          )}
          <Link href="/coach/sohbetler" className={s.btn}>
            <ExternalLink size={13} />
            <span>Mesaj Merkezi</span>
          </Link>
        </div>
      </div>

      {partialError && (
        <div className={`${s.alertPill} ${s.alertWarn}`} role="alert">
          <AlertTriangle size={14} />
          <span>{partialError}</span>
          <button type="button" className={s.railLink} onClick={() => void loadAll()}>
            Tekrar dene
          </button>
        </div>
      )}

      {loading ? (
        <div className={s.stack} style={{ gap: 10 }}>
          {[1, 2, 3].map((i) => (
            <div key={i} className={s.skeleton} style={{ height: 78 }} />
          ))}
        </div>
      ) : error ? (
        <div className={s.empty}>
          <AlertTriangle size={20} />
          <h4>{error}</h4>
          <button type="button" className={s.btn} style={{ marginTop: 10 }} onClick={() => void loadAll()}>
            Tekrar dene
          </button>
        </div>
      ) : feed.length === 0 ? (
        <div className={s.empty}>
          <MessageCircle size={20} />
          <h4>Bu görünümde kayıt yok</h4>
          <p>Yeni bir görüşme ekleyebilir veya WhatsApp sohbeti başlatabilirsiniz.</p>
        </div>
      ) : (
        <div className={s.stack} style={{ gap: 10 }}>
          {feed.map((row) =>
            row.kind === 'meeting' ? (
              <GorusmeMeetingCard
                key={row.id}
                meeting={row.data}
                variant={filter === 'veli' ? 'veli' : 'full'}
                clickable
                onClick={() => {
                  setDetailReadOnly(filter === 'veli');
                  setDetailId(row.data.id);
                }}
              />
            ) : (
              <button key={row.id} type="button" className={s.waRow} onClick={() => openWa(row.data)}>
                <span className={s.waAvatar}>
                  {waInitials(row.data.contact_name || row.data.veli_ad, row.data.contact_phone)}
                </span>
                <span className={s.waBody}>
                  <span className={s.waTop}>
                    <strong>
                      {row.data.contact_name || row.data.veli_ad || row.data.contact_phone}
                    </strong>
                    <time>{formatMessageTime(row.data.last_message_at)}</time>
                  </span>
                  <span className={s.waPreview}>
                    {(row.data.last_message_preview || 'Henüz mesaj yok').replace(
                      /\*{1,2}([^*\n]+)\*{1,2}/g,
                      '$1',
                    )}
                  </span>
                  <span className={s.waTags}>
                    <span className={s.waTag}>{kindLabel(row.data.contact_kind)}</span>
                    {row.data.session?.is_open === false && (
                      <span className={`${s.waTag} ${s.waTagWarn}`}>24s kapalı</span>
                    )}
                    <span className={s.waOpenHint}>Sohbeti aç →</span>
                  </span>
                </span>
              </button>
            ),
          )}
        </div>
      )}

      <section className={s.programStrip}>
        <button
          type="button"
          className={s.programToggle}
          aria-expanded={portalOpen}
          onClick={() => setPortalOpen((o) => !o)}
        >
          <span className={s.programToggleLeft}>
            <MessageSquare size={15} />
            <span>Öğrenci Portal İçi Mesajları</span>
            <span className={s.programToggleHint}>{portalOpen ? 'Gizle' : 'Aç'}</span>
          </span>
          <ChevronDown size={16} className={`${s.chevron}${portalOpen ? ` ${s.chevronOpen}` : ''}`} />
        </button>
        {portalOpen && (
          <div className={s.programBody}>
            <StudentPortalChatPanel studentId={student.id} studentName={student.full_name} />
          </div>
        )}
      </section>

      {detailId != null && (
        <GorusmeDetailDrawer
          gorusmeId={detailId}
          readOnly={detailReadOnly}
          onClose={() => setDetailId(null)}
          onUpdated={loadAll}
          onEdit={(id) => {
            setDetailId(null);
            setEditId(id);
          }}
        />
      )}

      {editId != null && (
        <GorusmeEkleDrawer
          studentId={student.id}
          studentName={student.full_name || 'Öğrenci'}
          editId={editId}
          onClose={() => setEditId(null)}
          onSuccess={() => {
            setEditId(null);
            void loadAll();
          }}
        />
      )}
    </div>
  );
}
