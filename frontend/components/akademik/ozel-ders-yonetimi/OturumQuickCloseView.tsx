'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import { AppDatePicker } from '@/components/ui';
import { Archive, CheckCheck, ChevronLeft, ChevronRight, Info, X } from 'lucide-react';
import { eskiOturumlariKapat, resolveDersLabel, type BirebirOturum } from '@/lib/ozel-ders-api';
import { SEBEP_OPTIONS, TELAFI_DURUM_LABEL } from './oturumDurum';
import { ConfirmDialog } from './ozelDersUi';

dayjs.locale('tr');

export type QuickCloseDecision = {
  action: 'ISLENDI' | 'OGRENCI_GELMEDI' | 'OGRETMEN_GELMEDI' | 'IPTAL' | 'SKIP';
  sebep_kodu: string;
  sebep_aciklama: string;
  telafi_durumu: 'BEKLENIYOR' | 'GEREKMIYOR';
  send_whatsapp: boolean;
};

type ScopeKey = 'recent2' | 'week' | 'month' | 'all';
const PAGE_SIZE = 25;

type Props = {
  sessions: BirebirOturum[];
  egitimYiliId?: number | null;
  useKisaAd: boolean;
  busy: boolean;
  onCancel: () => void;
  onCommit: (
    decisions: { oturum: BirebirOturum; decision: QuickCloseDecision }[],
    sendWhatsappForDone: boolean,
  ) => Promise<void>;
  onBacklogClosed: (closedCount: number, beforeDate: string) => Promise<void>;
  onError: (msg: string) => void;
};

const DEFAULT_DECISION: QuickCloseDecision = {
  action: 'SKIP',
  sebep_kodu: 'MAZERET',
  sebep_aciklama: '',
  telafi_durumu: 'BEKLENIYOR',
  send_whatsapp: true,
};

export default function OturumQuickCloseView({
  sessions,
  egitimYiliId,
  useKisaAd,
  busy,
  onCancel,
  onCommit,
  onBacklogClosed,
  onError,
}: Props) {
  const uid = useId();
  const [scope, setScope] = useState<ScopeKey>(() => (sessions.length > 40 ? 'week' : 'all'));
  const [page, setPage] = useState(1);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [decisions, setDecisions] = useState<Record<number, QuickCloseDecision>>({});
  const [doneWa, setDoneWa] = useState(false);

  // Eski dönemi sessizce kapatma (arşivleme) aracı
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [cutoffDate, setCutoffDate] = useState(() => dayjs().startOf('week').format('YYYY-MM-DD'));
  const [archiveNote, setArchiveNote] = useState('Eski dönem toplu kapatıldı');
  const [archivePreviewCount, setArchivePreviewCount] = useState<number | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  const today = dayjs().format('YYYY-MM-DD');
  const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD');
  const weekAgo = dayjs().subtract(7, 'day').format('YYYY-MM-DD');
  const monthStart = dayjs().startOf('month').format('YYYY-MM-DD');

  const scopeBuckets = useMemo(() => {
    const recent2 = sessions.filter((s) => s.session_date.slice(0, 10) >= yesterday);
    const week = sessions.filter((s) => s.session_date.slice(0, 10) >= weekAgo);
    const month = sessions.filter((s) => s.session_date.slice(0, 10) >= monthStart);
    return { recent2, week, month, all: sessions };
  }, [sessions, yesterday, weekAgo, monthStart]);

  useEffect(() => {
    if (scope === 'week' && scopeBuckets.week.length === 0 && scopeBuckets.all.length > 0) {
      setScope('all');
    }
  }, [scope, scopeBuckets.week.length, scopeBuckets.all.length]);

  useEffect(() => {
    if (!archiveOpen || !cutoffDate) return;
    let cancelled = false;
    setArchivePreviewCount(null);
    eskiOturumlariKapat({
      before_date: cutoffDate,
      egitim_yili_id: egitimYiliId,
      dry_run: true,
    })
      .then((res) => {
        if (!cancelled) setArchivePreviewCount(res.count);
      })
      .catch(() => {
        if (!cancelled) setArchivePreviewCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [archiveOpen, cutoffDate, egitimYiliId]);

  const scopedSessions = scopeBuckets[scope];
  const totalPages = Math.max(1, Math.ceil(scopedSessions.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedSessions = useMemo(
    () => scopedSessions.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [scopedSessions, safePage],
  );

  const patch = (id: number, partial: Partial<QuickCloseDecision>) => {
    setDecisions((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? DEFAULT_DECISION), ...partial },
    }));
  };

  const applyAllInScope = (action: 'ISLENDI' | 'SKIP') => {
    setDecisions((prev) => {
      const next = { ...prev };
      for (const s of scopedSessions) {
        next[s.id] = { ...(next[s.id] ?? DEFAULT_DECISION), action };
      }
      return next;
    });
  };

  const counts = useMemo(() => {
    let done = 0;
    let miss = 0;
    let skip = 0;
    let telafi = 0;
    let wa = 0;
    let invalid = 0;
    for (const s of scopedSessions) {
      const d = decisions[s.id] ?? DEFAULT_DECISION;
      if (d.action === 'ISLENDI') {
        done += 1;
        if (doneWa) wa += 1;
      } else if (d.action === 'SKIP') {
        skip += 1;
      } else {
        miss += 1;
        if (d.action === 'OGRETMEN_GELMEDI' || d.telafi_durumu === 'BEKLENIYOR') {
          telafi += 1;
        }
        if (d.send_whatsapp) wa += 1;
        if (!d.sebep_kodu || (d.sebep_kodu === 'DIGER' && !d.sebep_aciklama.trim())) {
          invalid += 1;
        }
      }
    }
    return { done, miss, skip, telafi, wa, invalid };
  }, [scopedSessions, decisions, doneWa]);

  const handleConfirmExecute = () => {
    const payload = scopedSessions
      .map((oturum) => ({
        oturum,
        decision: decisions[oturum.id] ?? DEFAULT_DECISION,
      }))
      .filter((x) => x.decision.action !== 'SKIP');
    setConfirmOpen(false);
    void onCommit(payload, doneWa);
  };

  const handleArchiveConfirm = async () => {
    if (!cutoffDate || archiveBusy) return;
    setArchiveBusy(true);
    try {
      const res = await eskiOturumlariKapat({
        before_date: cutoffDate,
        egitim_yili_id: egitimYiliId,
        reason_note: archiveNote.trim() || 'Eski dönem toplu kapatıldı',
        dry_run: false,
      });
      setArchiveOpen(false);
      await onBacklogClosed(res.closed_count, res.before_date);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Eski oturumlar kapatılamadı');
    } finally {
      setArchiveBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div className="owb-qc-banner">
        <div className="owb-qc-title">
          <strong>Hızlı Kapat — {scopedSessions.length} oturum seçili kapsamda</strong>
          <span>
            <Info size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
            Güvenlik için varsayılan seçim <strong>Atla</strong>’dır (hakediş ve mesaj oluşmaz). Onaylamak istediklerinizi seçin veya <strong>Tümünü İşlendi</strong> kullanın; eski birikimi sessizce temizlemek için <strong>Eski Dönemi Kapat</strong> kullanın.
          </span>
        </div>
        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="owb-btn owb-btn-sm owb-btn-amber"
            onClick={() => setArchiveOpen(true)}
            disabled={busy || archiveBusy}
          >
            <Archive size={13} strokeWidth={2} /> Eski Dönemi Kapat
          </button>
          <button type="button" className="owb-btn owb-btn-sm" onClick={onCancel} disabled={busy}>
            <X size={13} /> Çık
          </button>
        </div>
      </div>

      {/* Scope, Quick Bulk Toggle & Pagination Strip */}
      <div className="owb-qc-scope">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <div className="owb-preset-group" role="tablist" aria-label="Hızlı kapat tarih kapsamı" style={{ height: 30 }}>
            {(
              [
                ['recent2', `Dün/Bugün (${scopeBuckets.recent2.length})`],
                ['week', `Son 7 gün (${scopeBuckets.week.length})`],
                ['month', `Bu ay (${scopeBuckets.month.length})`],
                ['all', `Tümü (${scopeBuckets.all.length})`],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={scope === k}
                aria-controls={`${uid}-qc-panel`}
                className={`owb-preset-btn${scope === k ? ' is-active' : ''}`}
                onClick={() => {
                  setScope(k);
                  setPage(1);
                }}
              >
                {lbl}
              </button>
            ))}
          </div>

          {scopedSessions.length > 0 && (
            <div style={{ display: 'inline-flex', gap: 4 }}>
              <button
                type="button"
                className="owb-btn owb-btn-sm owb-btn-ghost"
                onClick={() => applyAllInScope('ISLENDI')}
              >
                Tümünü İşlendi
              </button>
              <button
                type="button"
                className="owb-btn owb-btn-sm owb-btn-ghost"
                onClick={() => applyAllInScope('SKIP')}
              >
                Tümünü Atla
              </button>
            </div>
          )}
        </div>

        {totalPages > 1 && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="owb-btn owb-btn-sm owb-btn-ghost"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={13} />
            </button>
            <span className="owb-tnum" style={{ fontWeight: 600 }}>
              Sayfa {safePage} / {totalPages}
            </span>
            <button
              type="button"
              className="owb-btn owb-btn-sm owb-btn-ghost"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              <ChevronRight size={13} />
            </button>
          </div>
        )}
      </div>

      <div id={`${uid}-qc-panel`} role="tabpanel" aria-label="Hızlı kapat oturum listesi">
      {scopedSessions.length === 0 ? (
        <div className="owb-empty">
          <h4>Bu kapsamda gecikmiş oturum yok</h4>
          <p>Üstteki kapsam seçiciden daha geniş bir dönem seçebilir veya listeye dönebilirsiniz.</p>
          <button type="button" className="owb-btn owb-btn-sm" onClick={onCancel}>
            Listeye Dön
          </button>
        </div>
      ) : (
        <>
          <div>
            {pagedSessions.map((s) => {
              const d = decisions[s.id] ?? DEFAULT_DECISION;
              const isMiss =
                d.action === 'OGRENCI_GELMEDI' ||
                d.action === 'OGRETMEN_GELMEDI' ||
                d.action === 'IPTAL';
              const isSkip = d.action === 'SKIP';
              const dateLabel = s.session_date.slice(0, 10) === today ? 'Bugün' : dayjs(s.session_date).format('D MMM');

              return (
                <div
                  key={s.id}
                  className={`owb-qc-row${isMiss ? ' is-miss' : isSkip ? ' is-skip' : ''}`}
                >
                  <div className="owb-qc-main">
                    <div className="owb-qc-info">
                      <div className="owb-row-time" style={{ minWidth: 68 }}>
                        <span className="owb-row-date-sub">{dateLabel}</span>
                        <strong>{(s.start_time || '').slice(0, 5)}</strong>
                      </div>
                      <div className="owb-row-main">
                        <span className="owb-row-student">{s.ogrenci_ad}</span>
                        <span className="owb-row-meta">
                          {resolveDersLabel(s, useKisaAd)} · {s.ogretmen_ad}
                        </span>
                      </div>
                    </div>

                    <div className="owb-qc-pills" role="radiogroup" aria-label={`${s.ogrenci_ad} yoklama`}>
                      <button
                        type="button"
                        className={`owb-qc-pill${d.action === 'ISLENDI' ? ' is-active-done' : ''}`}
                        onClick={() => patch(s.id, { action: 'ISLENDI' })}
                      >
                        İşlendi
                      </button>
                      <button
                        type="button"
                        className={`owb-qc-pill${d.action === 'OGRENCI_GELMEDI' ? ' is-active-miss' : ''}`}
                        onClick={() => patch(s.id, { action: 'OGRENCI_GELMEDI', send_whatsapp: true })}
                      >
                        Öğrenci Gelmedi
                      </button>
                      <button
                        type="button"
                        className={`owb-qc-pill${d.action === 'OGRETMEN_GELMEDI' ? ' is-active-miss' : ''}`}
                        onClick={() => patch(s.id, { action: 'OGRETMEN_GELMEDI', send_whatsapp: true })}
                      >
                        Öğretmen Gelmedi
                      </button>
                      <button
                        type="button"
                        className={`owb-qc-pill${d.action === 'IPTAL' ? ' is-active-miss' : ''}`}
                        onClick={() => patch(s.id, { action: 'IPTAL', send_whatsapp: true })}
                      >
                        İptal
                      </button>
                      <button
                        type="button"
                        className={`owb-qc-pill${d.action === 'SKIP' ? ' is-active-skip' : ''}`}
                        onClick={() => patch(s.id, { action: 'SKIP' })}
                      >
                        Atla
                      </button>
                    </div>
                  </div>

                  {isMiss && (
                    <div className="owb-qc-extra">
                      <div className="owb-chip-row">
                        {SEBEP_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className={`owb-choice-chip${d.sebep_kodu === opt.value ? ' is-active' : ''}`}
                            onClick={() => patch(s.id, { sebep_kodu: opt.value })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      {d.sebep_kodu === 'DIGER' && (
                        <input
                          type="text"
                          className="owb-textarea"
                          style={{ padding: '4px 8px', width: 200 }}
                          placeholder="Sebep açıklaması…"
                          value={d.sebep_aciklama}
                          onChange={(e) => patch(s.id, { sebep_aciklama: e.target.value })}
                        />
                      )}
                      {(d.action === 'OGRENCI_GELMEDI' || d.action === 'IPTAL') && (
                        <button
                          type="button"
                          className={`owb-choice-chip${d.telafi_durumu === 'BEKLENIYOR' ? ' is-active' : ''}`}
                          onClick={() =>
                            patch(s.id, {
                              telafi_durumu:
                                d.telafi_durumu === 'BEKLENIYOR' ? 'GEREKMIYOR' : 'BEKLENIYOR',
                            })
                          }
                        >
                          {TELAFI_DURUM_LABEL[d.telafi_durumu]}
                        </button>
                      )}
                      <label className="owb-check-line" style={{ fontSize: '0.73rem' }}>
                        <input
                          type="checkbox"
                          checked={d.send_whatsapp}
                          onChange={(e) => patch(s.id, { send_whatsapp: e.target.checked })}
                        />
                        WA bildir
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="owb-qc-footer">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 14px' }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 650 }} className="owb-tnum">
                {counts.done} İşlendi · {counts.miss} İstisna · {counts.skip} Atla
              </span>
              <label className="owb-check-line" style={{ fontSize: '0.74rem' }}>
                <input
                  type="checkbox"
                  checked={doneWa}
                  onChange={(e) => setDoneWa(e.target.checked)}
                />
                İşlendi için de veliye WA gönder
              </label>
            </div>
            <div style={{ display: 'inline-flex', gap: 8 }}>
              <button type="button" className="owb-btn owb-btn-sm" onClick={onCancel} disabled={busy}>
                Vazgeç
              </button>
              <button
                type="button"
                className="owb-btn owb-btn-sm owb-btn-primary"
                disabled={busy || counts.invalid > 0 || counts.done + counts.miss === 0}
                onClick={() => setConfirmOpen(true)}
              >
                <CheckCheck size={14} strokeWidth={2.2} />
                {busy ? 'Kaydediliyor…' : `Özeti Gör ve Onayla (${counts.done + counts.miss})`}
              </button>
            </div>
          </div>
        </>
      )}
      </div>

      {/* Normal quick-close confirmation dialog */}
      <ConfirmDialog
        open={confirmOpen}
        busy={busy}
        title="Hızlı kapatma özeti ve onay"
        description="Aşağıdaki işlemler seçili kapsamdaki oturumlara uygulanacaktır."
        confirmLabel={`Onayla ve Uygula (${counts.done + counts.miss})`}
        cancelLabel="Geri Dön"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmExecute}
      >
        <div className="owb-qc-summary-grid">
          <div className="owb-qc-summary-box">
            <strong>{counts.done}</strong>
            <span>İşlendi yapılacak (hakediş hesaplanır)</span>
          </div>
          <div className="owb-qc-summary-box">
            <strong>{counts.miss}</strong>
            <span>Gelmedi / İptal olarak işlenecek</span>
          </div>
          <div className="owb-qc-summary-box">
            <strong>{counts.telafi}</strong>
            <span>Telafi bekleyenler kuyruğuna eklenecek</span>
          </div>
          <div className="owb-qc-summary-box">
            <strong>{counts.wa}</strong>
            <span>{counts.wa > 0 ? 'WhatsApp bildirimi kuyruğa alınacak' : 'Sessiz — veliye mesaj gönderilmeyecek'}</span>
          </div>
        </div>
        {counts.skip > 0 && (
          <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--owb-muted)' }}>
            {counts.skip} oturum <strong>Atla</strong> olarak işaretlendi; durumları değişmeyecek.
          </p>
        )}
      </ConfirmDialog>

      {/* Silent backlog archive dialog */}
      <ConfirmDialog
        open={archiveOpen}
        busy={archiveBusy}
        danger
        title="Eski dönemi sessizce kapat"
        description="Seçtiğiniz tarihten önceki tüm Planlandı oturumlar tek seferde İptal (Telafisiz) olarak kapatılır. Kayıtlar silinmez."
        confirmLabel={
          archivePreviewCount != null
            ? `Eski Kayıtları Kapat (${archivePreviewCount})`
            : 'Kapat'
        }
        disableConfirm={!cutoffDate || !archivePreviewCount}
        cancelLabel="Vazgeç"
        onCancel={() => setArchiveOpen(false)}
        onConfirm={() => void handleArchiveConfirm()}
      >
        <div className="owb-root is-in-drawer" style={{ gap: 10 }}>
          <div className="owb-field">
            <label htmlFor={`${uid}-cutoff`}>Bu tarihten öncekiler kapatılsın</label>
            <AppDatePicker
              id={`${uid}-cutoff`}
              ariaLabel="Kapatma sınırı tarihi"
              allowClear={false}
              value={cutoffDate}
              maxDate={today}
              onChange={setCutoffDate}
            />
          </div>
          <div className="owb-field">
            <label htmlFor={`${uid}-note`}>Kapatma açıklaması</label>
            <input
              id={`${uid}-note`}
              type="text"
              className="owb-textarea"
              style={{ padding: '7px 9px' }}
              value={archiveNote}
              onChange={(e) => setArchiveNote(e.target.value)}
              placeholder="Örn: Eski dönem toplu kapatıldı"
            />
          </div>
          <div className="owb-note-box is-overdue">
            <Info size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong>{archivePreviewCount ?? '…'}</strong> eski <em>Planlandı</em> oturum kapatılacak:
              <br />• <strong>0</strong> öğretmen hakedişi oluşur
              <br />• <strong>0</strong> telafi borcu açılır
              <br />• <strong>0</strong> veliye WhatsApp mesajı gider
              <br />• İstenirse herhangi bir oturum sonradan <em>Planlandıya Al</em> ile geri açılabilir.
            </span>
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}
