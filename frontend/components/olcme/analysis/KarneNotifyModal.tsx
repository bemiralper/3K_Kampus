'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCheck, Info, Loader2, Send, X } from 'lucide-react';
import { useModalScrollLock } from '@/hooks/useModalScrollLock';
import { analysisApi, type KarneNotifyRecipient } from '../api';
import LiveSendProgress, { type FeedItem } from '../LiveSendProgress';
import m from './karneNotifyStudio.module.css';

interface KarneNotifyModalProps {
  examId: number;
  answerId: number;
  studentName?: string;
  rankingYear?: number;
  onClose: () => void;
  onSent?: (sent: number) => void;
}

function recipientKey(r: KarneNotifyRecipient): string {
  if (r.recipient_type === 'ogrenci') return `ogrenci:${r.ogrenci_id}`;
  return `veli:${r.ogrenci_id}:${r.veli_id}`;
}

export default function KarneNotifyModal({
  examId,
  answerId,
  studentName,
  rankingYear,
  onClose,
  onSent,
}: KarneNotifyModalProps) {
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [examName, setExamName] = useState('');
  const [sendMode, setSendMode] = useState<'document' | 'meta_template'>('document');
  const [recipients, setRecipients] = useState<KarneNotifyRecipient[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [doneState, setDoneState] = useState<{
    total: number;
    sent: number;
    failed: number;
    feed: FeedItem[];
    active: boolean;
    errorText?: string;
  } | null>(null);

  useEffect(() => { setMounted(true); }, []);
  useModalScrollLock(mounted);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const res = await analysisApi.karneNotifyPreview(examId, answerId, rankingYear);
        if (!res.success || !res.data) {
          throw new Error(res.error || 'Önizleme yüklenemedi');
        }
        if (!cancelled) {
          setExamName(res.data.exam_name || '');
          setSendMode(res.data.send_mode === 'meta_template' ? 'meta_template' : 'document');
          setRecipients(res.data.recipients || []);
          const initialExcluded = new Set<string>();
          for (const r of res.data.recipients || []) {
            if (r.skip_reason) initialExcluded.add(recipientKey(r));
          }
          setExcluded(initialExcluded);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Hata');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [examId, answerId, rankingYear]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sending) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sending, onClose]);

  const sendable = useMemo(
    () => recipients.filter(r => !r.skip_reason && !excluded.has(recipientKey(r))),
    [recipients, excluded],
  );

  const previewRec = sendable[0] || recipients.find(r => r.body) || null;

  const toggle = useCallback((r: KarneNotifyRecipient) => {
    const key = recipientKey(r);
    setExcluded(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleSend = async () => {
    if (!sendable.length) return;
    setSending(true);
    setError('');
    setDoneState({
      total: sendable.length,
      sent: 0,
      failed: 0,
      active: true,
      feed: sendable.map(r => ({
        label: `${r.display_name || (r.recipient_type === 'ogrenci' ? 'Öğrenci' : 'Veli')} (${r.telefon})`,
        detail: 'Gönderiliyor…',
        tone: 'pending',
      })),
    });
    try {
      const veliIds = sendable
        .filter(r => r.recipient_type === 'veli' && r.veli_id)
        .map(r => r.veli_id as number);
      const includeStudent = sendable.some(r => r.recipient_type === 'ogrenci');
      const res = await analysisApi.karneNotifySend(
        examId,
        answerId,
        { veli_ids: veliIds, include_student: includeStudent },
        rankingYear,
      );
      if (!res.success) {
        throw new Error(res.error || 'Gönderim başarısız');
      }
      const sentCount = res.data?.sent ?? 0;
      const extraErrors = res.data?.errors ?? [];
      const details = res.data?.sent_details || [];
      const failedCount = Math.max(0, sendable.length - sentCount);
      if (sentCount > 0) onSent?.(sentCount);
      setDoneState({
        total: sendable.length,
        sent: sentCount,
        failed: failedCount,
        active: false,
        errorText: sentCount === 0 ? (extraErrors[0] || 'Hiçbir alıcıya gönderilemedi.') : undefined,
        feed: [
          ...details.map(d => ({
            label: `${d.display_name} (${d.telefon})`,
            detail: 'Kuyruğa alındı',
            tone: 'ok' as const,
          })),
          ...extraErrors.map(errTxt => ({
            label: 'Gönderilemedi',
            detail: errTxt,
            tone: 'err' as const,
          })),
        ],
      });
    } catch (e) {
      setDoneState({
        total: sendable.length,
        sent: 0,
        failed: sendable.length,
        active: false,
        errorText: e instanceof Error ? e.message : 'Gönderim hatası',
        feed: [],
      });
    } finally {
      setSending(false);
    }
  };

  if (!mounted) return null;

  const nowTime = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

  return createPortal(
    <div className={m.overlay} onClick={e => { if (e.target === e.currentTarget && !sending) onClose(); }}>
      <div className={m.modal} role="dialog" aria-modal="true" aria-labelledby="kn-title" onClick={e => e.stopPropagation()}>
        <header className={m.head}>
          <div className={m.headLeft}>
            <span className={m.iconTile}><Send size={17} /></span>
            <div>
              <h3 id="kn-title" className={m.title}>WhatsApp Sınav Karnesi</h3>
              <p className={m.subtitle}>
                {studentName || 'Öğrenci'}{examName ? ` · ${examName}` : ''}
              </p>
            </div>
          </div>
          <button type="button" className={m.closeBtn} onClick={onClose} disabled={sending} aria-label="Kapat">
            <X size={16} />
          </button>
        </header>

        {doneState ? (
          <LiveSendProgress
            title={
              doneState.active
                ? 'Karne hazırlanıyor ve gönderiliyor'
                : doneState.sent === 0
                  ? 'Gönderim başarısız'
                  : doneState.failed > 0
                    ? 'Gönderim kısmen tamamlandı'
                    : 'Karne WhatsApp ile kuyruğa alındı'
            }
            subtitle={studentName || 'Öğrenci'}
            total={doneState.total}
            sent={doneState.sent}
            failed={doneState.failed}
            active={doneState.active}
            errorText={doneState.errorText}
            feed={doneState.feed}
            note={doneState.active ? undefined : 'Teslim ve okundu bilgisini Öğrenciler tablosundaki WA sütunundan anlık izleyebilirsiniz.'}
            onClose={onClose}
          />
        ) : loading ? (
          <div className={m.state}>
            <Loader2 size={22} />
            <span>Alıcılar ve karne önizlemesi yükleniyor…</span>
          </div>
        ) : (
          <>
            {error && <div className={m.errorBox} role="alert">{error}</div>}
            <div className={m.body}>
              <div className={m.left}>
                <div className={m.sectionLabel}>
                  <span>Alıcılar</span>
                  <span>{sendable.length} / {recipients.length} seçili</span>
                </div>
                <div className={m.modeNote}>
                  <Info size={14} style={{ flexShrink: 0 }} />
                  <span>
                    {sendMode === 'meta_template'
                      ? 'Onaylı Meta şablonu ile karne PDF ve mesaj tek balonda gider.'
                      : 'Onaylı şablon tanımlı değil; yalnızca son 24 saatte yazan kişilere ulaşır.'}
                  </span>
                </div>
                <div className={m.recList}>
                  {recipients.map(r => {
                    const key = recipientKey(r);
                    const blocked = Boolean(r.skip_reason);
                    const checked = !blocked && !excluded.has(key);
                    const isVeli = r.recipient_type === 'veli';
                    return (
                      <label
                        key={key}
                        className={`${m.recCard} ${blocked ? m.recBlocked : checked ? m.recSelected : ''}`}
                      >
                        <input
                          type="checkbox"
                          className={m.checkbox}
                          checked={checked}
                          disabled={blocked || sending}
                          onChange={() => toggle(r)}
                        />
                        <div className={m.recInfo}>
                          <div className={m.recNameRow}>
                            <span className={m.recName}>{r.display_name || (isVeli ? 'Veli' : 'Öğrenci')}</span>
                            <span className={`${m.rolePill} ${isVeli ? m.roleVeli : m.roleStudent}`}>
                              {isVeli ? 'Veli' : 'Öğrenci'}
                            </span>
                          </div>
                          <span className={m.recPhone}>{r.telefon || 'Telefon kayıtlı değil'}</span>
                          {r.skip_reason && (
                            <span className={m.skipPill}>
                              <AlertCircle size={12} />
                              {r.skip_reason}
                            </span>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className={m.right}>
                <span className={m.sectionLabel}>WhatsApp Önizleme</span>
                <div className={m.waPhone}>
                  <div className={m.waHead}>
                    <span className={m.waAvatar}>3K</span>
                    <div>
                      <div className={m.waHeadTitle}>{examName || '3K Kampüs'}</div>
                      <div className={m.waHeadSub}>Resmî WhatsApp İşletme</div>
                    </div>
                  </div>
                  <div className={m.waCanvas}>
                    <div className={m.waBubble}>
                      <div className={m.waDoc}>
                        <span className={m.waDocIcon}>PDF</span>
                        <div>
                          <div className={m.waDocName}>{studentName || 'Öğrenci'} — Karne.pdf</div>
                          <div className={m.waDocMeta}>Sınav Sonuç Belgesi · PDF</div>
                        </div>
                      </div>
                      <p className={m.waText}>
                        {previewRec?.body || `${studentName || 'Öğrencimiz'} için "${examName}" sınav sonuç belgesi ektedir.`}
                      </p>
                      <div className={m.waTime}>
                        {nowTime} <CheckCheck size={12} style={{ verticalAlign: -2 }} />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <footer className={m.foot}>
              <span className={m.footMeta}>{sendable.length} alıcıya karne PDF gönderilecek</span>
              <div className={m.footActions}>
                <button type="button" className={m.btnGhost} onClick={onClose} disabled={sending}>
                  Vazgeç
                </button>
                <button
                  type="button"
                  className={m.btnPrimary}
                  onClick={handleSend}
                  disabled={sending || sendable.length === 0}
                >
                  <Send size={13} />
                  {sendable.length} kişiye gönder
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
