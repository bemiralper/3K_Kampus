'use client';

import Link from 'next/link';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  RefreshCw,
  Send,
  Undo2,
  X,
} from 'lucide-react';
import { resolveDersLabel, type BirebirHakedis } from '@/lib/ozel-ders-api';
import { avatarGradient, initials } from './ozelDersUi';
import {
  RULE_LABELS,
  UNIT_LABELS,
  formatHours,
  moneyFmt,
  statusDotTone,
  statusTagTone,
  sumHakedisMoney,
  type HakedisTab,
  type TeacherAggregate,
} from './hakedisUtils';

dayjs.locale('tr');

type Props = {
  tab: HakedisTab;
  inDrawer?: boolean;
  yil: number;
  ay: number;
  isMuhasebe: boolean;
  oturumHrefBase: string;
  detail: BirebirHakedis | null;
  selectedTeacher: TeacherAggregate | null;
  selectedDrafts: BirebirHakedis[];
  allRows: BirebirHakedis[];
  teacherAggregates: TeacherAggregate[];
  distribution: {
    periodTotal: number;
    inceleme: number;
    taslak: number;
    taslakTotal: number;
    onayli: number;
    onayliTotal: number;
    bordro: number;
    bordroTotal: number;
  };
  useKisaAd: boolean;
  canManage: boolean;
  canApprove: boolean;
  busy: boolean;
  bulkRecalcBusy: boolean;
  onCloseFocus: () => void;
  onUncheckOne: (id: number) => void;
  onClearChecked: () => void;
  onApproveRows: (rows: BirebirHakedis[]) => void;
  onRecalculateOne: (row: BirebirHakedis) => void;
  onBulkRecalculate: (teacherId?: number) => void;
  onDecision: (action: 'cancel' | 'undo' | 'restore', row: BirebirHakedis) => void;
  onPrepareTransfer: (teacherId?: number) => void;
  onUnapplyBordro: (aylikHakedisId: number) => void;
  onPickTeacherFilter: (teacherId: number, status?: string) => void;
  onOpenTeacherLedger: (teacherId: number) => void;
};

export default function HakedisInspector(props: Props) {
  const {
    tab,
    inDrawer = false,
    yil,
    ay,
    isMuhasebe,
    oturumHrefBase,
    detail,
    selectedTeacher,
    selectedDrafts,
    teacherAggregates,
    distribution,
    useKisaAd,
    canManage,
    canApprove,
    busy,
    bulkRecalcBusy,
    onCloseFocus,
    onUncheckOne,
    onClearChecked,
    onApproveRows,
    onRecalculateOne,
    onBulkRecalculate,
    onDecision,
    onPrepareTransfer,
    onUnapplyBordro,
    onPickTeacherFilter,
    onOpenTeacherLedger,
  } = props;

  const puantajBase = `/admin/personel/sozlesmeler/puantaj?yil=${yil}&ay=${ay}`;

  // ---------- MODE: BULK (2+ drafts checked) ----------
  if (tab !== 'ogretmenler' && selectedDrafts.length >= 2) {
    return (
      <aside className="owb-insp" aria-label="Toplu hakediş onayı">
        {!inDrawer ? (
          <div className="owb-insp-head">
            <div>
              <h2>{selectedDrafts.length} taslak seçili</h2>
              <p className="owb-insp-sub">Toplam {moneyFmt.format(sumHakedisMoney(selectedDrafts))}</p>
            </div>
            <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onClearChecked}>
              <X size={14} /> Temizle
            </button>
          </div>
        ) : (
          <div className="owb-insp-section" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4 }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 650 }}>
              {selectedDrafts.length} taslak · {moneyFmt.format(sumHakedisMoney(selectedDrafts))}
            </span>
            <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onClearChecked}>
              <X size={13} /> Temizle
            </button>
          </div>
        )}

        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>Seçilen taslaklar</span>
            <span className="owb-tnum">{selectedDrafts.length}</span>
          </div>
          <div className="owb-mini-list" style={{ maxHeight: 260, overflowY: 'auto' }}>
            {selectedDrafts.map((r) => (
              <div key={r.id} className="owb-mini-row">
                <div className="owb-mini-row-info">
                  <strong>{r.ogretmen_ad}</strong>
                  <span>
                    {dayjs(r.tarih).format('D MMM')} · {resolveDersLabel(r, useKisaAd)} · {moneyFmt.format(r.tutar)}
                  </span>
                </div>
                <button
                  type="button"
                  className="owb-btn owb-btn-sm owb-btn-ghost"
                  style={{ padding: '0 5px', height: 24 }}
                  aria-label={`${r.ogretmen_ad} kaydını seçimden çıkar`}
                  onClick={() => onUncheckOne(r.id)}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {canApprove && (
          <div className="owb-insp-section">
            <button
              type="button"
              className="owb-btn owb-btn-done"
              disabled={busy}
              onClick={() => onApproveRows(selectedDrafts)}
            >
              <Check size={14} strokeWidth={2.3} />
              Seçilenleri Onayla ({selectedDrafts.length})
            </button>
          </div>
        )}
      </aside>
    );
  }

  // ---------- MODE: TEACHER FILE ----------
  if (tab === 'ogretmenler' && selectedTeacher) {
    const t = selectedTeacher;
    const totalCount = Math.max(t.count, 1);

    return (
      <aside className="owb-insp" aria-label="Öğretmen hakediş dosyası">
        {!inDrawer && (
          <div className="owb-insp-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <span
                className="hkw-avatar"
                style={{ background: avatarGradient(t.ogretmen) }}
                aria-hidden="true"
              >
                {initials(t.ogretmen_ad)}
              </span>
              <div style={{ minWidth: 0 }}>
                <h2 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t.ogretmen_ad}
                </h2>
                <p className="owb-insp-sub">
                  {t.count} oturum · {formatHours(t.sureDk)}
                </p>
              </div>
            </div>
            <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onCloseFocus} aria-label="Özete dön">
              <X size={14} />
            </button>
          </div>
        )}

        <div className="owb-insp-section">
          <div className="hkw-calc-card">
            <div className="hkw-calc-total">
              <span>Dönem toplamı</span>
              <strong>{moneyFmt.format(t.tutar)}</strong>
            </div>
            <div className="hkw-bar" aria-hidden="true">
              {t.inceleme > 0 && <span className="is-miss" style={{ width: `${(t.inceleme / totalCount) * 100}%` }} />}
              {t.taslak > 0 && <span className="is-overdue" style={{ width: `${(t.taslak / totalCount) * 100}%` }} />}
              {t.onayli > 0 && <span className="is-done" style={{ width: `${(t.onayli / totalCount) * 100}%` }} />}
              {t.bordro > 0 && <span className="is-live" style={{ width: `${(t.bordro / totalCount) * 100}%` }} />}
            </div>
            <dl className="owb-inline-kv">
              <dt>İnceleme</dt>
              <dd>{t.inceleme} ders</dd>
              <dt>Taslak</dt>
              <dd>{t.taslak} ders ({moneyFmt.format(t.taslakTutar)})</dd>
              <dt>Onaylı</dt>
              <dd>{t.onayli} ders ({moneyFmt.format(t.onayliTutar)})</dd>
              <dt>Bordroda</dt>
              <dd>{t.bordro} ders ({moneyFmt.format(t.bordroTutar)})</dd>
              <dt>Ücretsiz / İptal</dt>
              <dd>{t.ucretsiz} / {t.iptal}</dd>
            </dl>
          </div>
        </div>

        {(t.missingContract > 0 || t.missingRate > 0) && (
          <div className="owb-insp-section">
            <div className="owb-note-box is-overdue" style={{ flexDirection: 'column', gap: 5 }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  {t.missingContract > 0 && `${t.missingContract} derste aktif sözleşme yok. `}
                  {t.missingRate > 0 && `${t.missingRate} derste birim ücret tanımlı değil.`}
                </span>
              </div>
              {!isMuhasebe && (
                <Link href={puantajBase} className="hkw-row-link">
                  Personel Sözleşmeleri &amp; Puantaj <ArrowUpRight size={12} />
                </Link>
              )}
            </div>
          </div>
        )}

        <div className="owb-insp-section">
          <div className="owb-insp-label"><span>Dersler</span></div>
          <span style={{ fontSize: '0.78rem', color: 'var(--owb-ink-2)', lineHeight: 1.45 }}>
            {t.dersler.join(', ') || '—'}
          </span>
        </div>

        <div className="owb-insp-section">
          <div className="owb-insp-label"><span>Hızlı işlemler</span></div>
          {canApprove && t.draftRows.length > 0 && (
            <button
              type="button"
              className="owb-btn owb-btn-done"
              disabled={busy}
              onClick={() => onApproveRows(t.draftRows)}
            >
              <Check size={14} strokeWidth={2.3} />
              Tüm Taslaklarını Onayla ({t.draftRows.length})
            </button>
          )}
          {canManage && t.count > t.onayli + t.bordro && (
            <button
              type="button"
              className="owb-btn"
              disabled={busy || bulkRecalcBusy}
              onClick={() => onBulkRecalculate(t.ogretmen)}
            >
              <RefreshCw size={14} strokeWidth={2} />
              {bulkRecalcBusy ? 'Hesaplanıyor…' : `Açık Kayıtlarını Hesapla (${t.count - t.onayli - t.bordro})`}
            </button>
          )}
          {canManage && t.onayli > 0 && (
            <button
              type="button"
              className="owb-btn owb-btn-primary"
              disabled={busy}
              onClick={() => onPrepareTransfer(t.ogretmen)}
            >
              <Send size={14} strokeWidth={2} />
              Bordroya Aktar ({t.onayli})
            </button>
          )}
          <button
            type="button"
            className="owb-btn owb-btn-ghost owb-btn-sm"
            onClick={() => onOpenTeacherLedger(t.ogretmen)}
          >
            Bu öğretmenin oturumlarını aç <ArrowUpRight size={12} />
          </button>
          {!isMuhasebe && (
            <div className="hkw-link-row" style={{ paddingTop: 2 }}>
              <Link href={`/admin/personel/sozlesmeler/personel-detay/${t.ogretmen}`} className="hkw-row-link">
                Bordro &amp; sözleşme detayı <ArrowUpRight size={11} />
              </Link>
              <Link href={`/personel/${t.ogretmen}`} className="hkw-row-link">
                Personel kartı <ArrowUpRight size={11} />
              </Link>
            </div>
          )}
        </div>
      </aside>
    );
  }

  // ---------- MODE: SINGLE DETAIL ----------
  if (detail) {
    const unit = UNIT_LABELS[detail.hesap_detayi?.ucret_tipi || ''];
    const payableMin = detail.hesap_detayi?.ucretli_dakika ?? detail.sure_dk;
    const oturumUrl = `${oturumHrefBase}?date=${(detail.session_date || detail.tarih).slice(0, 10)}&oturum_id=${detail.oturum}`;
    const hist = detail.islem_gecmisi || [];
    const ruleLabel = RULE_LABELS[detail.hesap_detayi?.mesai_modu || ''] || 'Kural bilgisi yok';
    const isMissingContract = (detail.aciklama || '').toLocaleLowerCase('tr').includes('sözleşme');
    const isMissingRate = (detail.aciklama || '').toLocaleLowerCase('tr').includes('ücret');
    const bordroLocked = Boolean(
      detail.aylik_hakedis_durum && detail.aylik_hakedis_durum !== 'HESAPLANDI',
    );

    return (
      <aside className="owb-insp" aria-label="Hakediş ayrıntısı">
        {!inDrawer ? (
          <div className="owb-insp-head">
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3, flexWrap: 'wrap' }}>
                <span className={`owb-dot ${statusDotTone(detail.durum)}`} />
                <span className={`owb-tag ${statusTagTone(detail.durum)}`}>{detail.durum_display}</span>
                {detail.oturum_turu_display && (
                  <span className="owb-tag is-cancel">{detail.oturum_turu_display}</span>
                )}
              </div>
              <h2>{detail.ogretmen_ad}</h2>
              <p className="owb-insp-sub">
                {resolveDersLabel(detail, useKisaAd)} · {dayjs(detail.tarih).format('D MMM ddd')}{' '}
                {(detail.start_time || '').slice(0, 5)}
                {detail.end_time ? `–${detail.end_time.slice(0, 5)}` : ''}
              </p>
            </div>
            <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onCloseFocus} aria-label="Özete dön">
              <X size={14} />
            </button>
          </div>
        ) : (
          <div className="owb-insp-section" style={{ paddingTop: 4, gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className={`owb-dot ${statusDotTone(detail.durum)}`} />
              <span className={`owb-tag ${statusTagTone(detail.durum)}`}>{detail.durum_display}</span>
              {detail.oturum_turu_display && (
                <span className="owb-tag is-cancel">{detail.oturum_turu_display}</span>
              )}
            </div>
            <p className="owb-insp-sub" style={{ margin: 0 }}>
              {resolveDersLabel(detail, useKisaAd)} · {dayjs(detail.tarih).format('D MMM ddd')}{' '}
              {(detail.start_time || '').slice(0, 5)}
              {detail.end_time ? `–${detail.end_time.slice(0, 5)}` : ''}
            </p>
          </div>
        )}

        <div className="owb-insp-section">
          <div className="hkw-calc-card">
            <div className="hkw-calc-total">
              <span>Hesaplanan tutar</span>
              <strong>{moneyFmt.format(detail.tutar)}</strong>
            </div>
            <dl className="owb-inline-kv">
              <dt>Öğrenci</dt>
              <dd>
                {detail.ogrenci && !isMuhasebe ? (
                  <Link href={`/ogrenciler/${detail.ogrenci}`} className="hkw-row-link">
                    {detail.ogrenci_ad || `#${detail.ogrenci}`} <ArrowUpRight size={11} />
                  </Link>
                ) : (
                  detail.ogrenci_ad || '—'
                )}
              </dd>
              <dt>Birim ücret</dt>
              <dd>
                {moneyFmt.format(detail.birim_ucret)}
                {unit ? ` / ${unit}` : ''}
              </dd>
              <dt>Süre</dt>
              <dd>
                {payableMin} dk ücretli / {detail.sure_dk} dk toplam
              </dd>
              <dt>Ücret kuralı</dt>
              <dd>{ruleLabel}</dd>
              {detail.oturum_durumu_display && (
                <>
                  <dt>Yoklama</dt>
                  <dd>{detail.oturum_durumu_display}</dd>
                </>
              )}
              {detail.hesap_detayi?.sozlesme_id && (
                <>
                  <dt>Sözleşme</dt>
                  <dd>
                    {isMuhasebe ? (
                      `#${detail.hesap_detayi.sozlesme_id}`
                    ) : (
                      <Link
                        href={`/admin/personel/sozlesmeler/${detail.hesap_detayi.sozlesme_id}`}
                        className="hkw-row-link"
                      >
                        #{detail.hesap_detayi.sozlesme_id} <ArrowUpRight size={11} />
                      </Link>
                    )}
                  </dd>
                </>
              )}
              {detail.aylik_hakedis && (
                <>
                  <dt>Bordro</dt>
                  <dd style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                    {isMuhasebe ? (
                      `#${detail.aylik_hakedis}`
                    ) : (
                      <Link href={`${puantajBase}&bordro=${detail.aylik_hakedis}`} className="hkw-row-link">
                        Bordro #{detail.aylik_hakedis} <ArrowUpRight size={11} />
                      </Link>
                    )}
                    {detail.aylik_hakedis_durum_display && (
                      <span className={`owb-tag${bordroLocked ? ' is-live' : ' is-cancel'}`}>
                        {detail.aylik_hakedis_durum_display}
                      </span>
                    )}
                  </dd>
                </>
              )}
            </dl>
          </div>

          {detail.aciklama && (
            <div className={`owb-note-box${detail.durum === 'INCELEME' ? ' is-overdue' : ''}`} style={{ flexDirection: 'column', gap: 4 }}>
              <span>{detail.aciklama}</span>
              {detail.durum === 'INCELEME' && (isMissingContract || isMissingRate) && !isMuhasebe && (
                <Link href={puantajBase} className="hkw-row-link">
                  Sözleşme &amp; Puantaj ekranında düzelt <ArrowUpRight size={12} />
                </Link>
              )}
            </div>
          )}

          <div className="hkw-link-row">
            <Link href={oturumUrl} className="hkw-row-link">
              Oturum &amp; Yoklama ekranında aç <ArrowUpRight size={12} />
            </Link>
            {!isMuhasebe && (
              <Link href={`/admin/personel/sozlesmeler/personel-detay/${detail.ogretmen}`} className="hkw-row-link">
                Öğretmen bordro detayı <ArrowUpRight size={12} />
              </Link>
            )}
          </div>
        </div>

        {/* Actions */}
        {(canManage || canApprove) && (
          <div className="owb-insp-section">
            <div className="owb-insp-label"><span>İşlemler</span></div>
            <div className="hkw-action-row">
              {canApprove && detail.durum === 'TASLAK' && (
                <button
                  type="button"
                  className="owb-btn owb-btn-done"
                  disabled={busy}
                  onClick={() => onApproveRows([detail])}
                >
                  <Check size={14} strokeWidth={2.3} /> Onayla
                </button>
              )}
              {canManage && detail.durum === 'ONAYLANDI' && (
                <button
                  type="button"
                  className="owb-btn owb-btn-primary"
                  disabled={busy}
                  onClick={() => onPrepareTransfer(detail.ogretmen)}
                >
                  <Send size={14} strokeWidth={2} /> Bordroya Aktar
                </button>
              )}
              {canManage && ['INCELEME', 'UCRETSIZ', 'TASLAK'].includes(detail.durum) && (
                <button
                  type="button"
                  className={detail.durum === 'INCELEME' ? 'owb-btn owb-btn-primary' : 'owb-btn'}
                  disabled={busy}
                  onClick={() => onRecalculateOne(detail)}
                >
                  <RefreshCw size={14} strokeWidth={2} /> Yeniden Hesapla
                </button>
              )}
              {canManage && detail.durum === 'BORDOYA_ISLENDI' && detail.aylik_hakedis && (
                <button
                  type="button"
                  className="owb-btn"
                  disabled={busy || bordroLocked}
                  title={
                    bordroLocked
                      ? `Bordro kilitli (${detail.aylik_hakedis_durum_display || detail.aylik_hakedis_durum})`
                      : 'Bu bordroya aktarılan özel ders satırlarını Onaylandı durumuna geri alır'
                  }
                  onClick={() => onUnapplyBordro(detail.aylik_hakedis!)}
                >
                  <Undo2 size={14} strokeWidth={2} />
                  {bordroLocked
                    ? `Bordro Kilitli (${detail.aylik_hakedis_durum_display || detail.aylik_hakedis_durum})`
                    : 'Bordrodan Geri Al'}
                </button>
              )}
              {canApprove && detail.durum === 'ONAYLANDI' && (
                <button
                  type="button"
                  className="owb-btn owb-btn-sm"
                  disabled={busy}
                  onClick={() => onDecision('undo', detail)}
                >
                  <Undo2 size={13} /> Onayı Geri Al
                </button>
              )}
              {canApprove && detail.manuel_iptal && (
                <button
                  type="button"
                  className="owb-btn owb-btn-sm"
                  disabled={busy}
                  onClick={() => onDecision('restore', detail)}
                >
                  <Undo2 size={13} /> İptali Geri Al
                </button>
              )}
              {canApprove && ['TASLAK', 'ONAYLANDI'].includes(detail.durum) && (
                <button
                  type="button"
                  className="owb-btn owb-btn-sm owb-btn-miss"
                  disabled={busy}
                  onClick={() => onDecision('cancel', detail)}
                >
                  <X size={13} /> İptal Et
                </button>
              )}
            </div>
          </div>
        )}

        {/* History */}
        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>İşlem geçmişi</span>
            <span className="owb-tnum">{hist.length}</span>
          </div>
          {hist.length === 0 ? (
            <span style={{ fontSize: '0.74rem', color: 'var(--owb-muted)' }}>
              Henüz kayıtlı işlem hareketi yok.
            </span>
          ) : (
            <div className="hkw-hist-list">
              {[...hist].reverse().map((ev, i) => (
                <div key={`${ev.zaman}-${i}`} className="hkw-hist-item">
                  <strong>{ev.islem}</strong>
                  <span className="hkw-hist-meta">
                    {dayjs(ev.zaman).format('DD.MM.YYYY HH:mm')} ·{' '}
                    {ev.kullanici_ad || (ev.kullanici_id ? `Kullanıcı #${ev.kullanici_id}` : 'Sistem')}
                  </span>
                  {ev.gerekce && <span>{ev.gerekce}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    );
  }

  // ---------- MODE: OVERVIEW (Idle) ----------
  const gapTeachers = teacherAggregates
    .filter((t) => t.inceleme > 0)
    .sort((a, b) => b.inceleme - a.inceleme)
    .slice(0, 5);
  const topEarners = teacherAggregates.filter((t) => t.tutar > 0).slice(0, 5);

  return (
    <aside className="owb-insp" aria-label="Hakediş özeti">
      {!inDrawer && (
        <div className="owb-insp-head">
          <div>
            <h2>Hakediş Özeti</h2>
            <p className="owb-insp-sub">Kayıt veya öğretmen seçip hızlıca onaylayın</p>
          </div>
        </div>
      )}

      <div className="owb-insp-section" style={{ gap: 7 }}>
        <div className="hkw-kpi-hero">
          <span>Dönem toplamı</span>
          <strong>{moneyFmt.format(distribution.periodTotal)}</strong>
        </div>
        <div className="hkw-kpi-row3">
          <div className="hkw-kpi-mini">
            <strong className={distribution.inceleme > 0 ? 'is-miss' : ''}>{distribution.inceleme}</strong>
            <span>İnceleme</span>
          </div>
          <div className="hkw-kpi-mini">
            <strong className="is-overdue">{distribution.taslak}</strong>
            <span title={moneyFmt.format(distribution.taslakTotal)}>Taslak</span>
          </div>
          <div className="hkw-kpi-mini">
            <strong className="is-done">{distribution.onayli}</strong>
            <span title={moneyFmt.format(distribution.onayliTotal)}>Onaylı</span>
          </div>
        </div>
      </div>

      {canManage && (distribution.inceleme > 0 || distribution.onayli > 0) && (
        <div className="owb-insp-section">
          <div className="owb-insp-label"><span>Dönem aksiyonları</span></div>
          {distribution.onayli > 0 && (
            <button
              type="button"
              className="owb-btn owb-btn-primary"
              disabled={busy}
              onClick={() => onPrepareTransfer(undefined)}
            >
              <Send size={14} strokeWidth={2} />
              Bordroya Aktar ({distribution.onayli})
            </button>
          )}
          {distribution.inceleme + distribution.taslak > 0 && (
            <button
              type="button"
              className="owb-btn"
              disabled={busy || bulkRecalcBusy}
              onClick={() => onBulkRecalculate(undefined)}
            >
              <RefreshCw size={14} strokeWidth={2} />
              {bulkRecalcBusy ? 'Hesaplanıyor…' : `Açıkları Hesapla (${distribution.inceleme + distribution.taslak})`}
            </button>
          )}
        </div>
      )}

      {gapTeachers.length > 0 && (
        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>Sözleşme / tarife eksiği</span>
            <span>filtrele</span>
          </div>
          <div className="owb-mini-list">
            {gapTeachers.map((t) => (
              <button
                key={t.ogretmen}
                type="button"
                className="hkw-top-item is-warn"
                onClick={() => onPickTeacherFilter(t.ogretmen, 'INCELEME')}
              >
                <strong>{t.ogretmen_ad}</strong>
                <span>{t.inceleme} ders</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {topEarners.length > 0 && (
        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>En yüksek hakediş</span>
            <span>filtrele</span>
          </div>
          <div className="owb-mini-list">
            {topEarners.map((t) => (
              <button
                key={t.ogretmen}
                type="button"
                className="hkw-top-item"
                onClick={() => onPickTeacherFilter(t.ogretmen)}
              >
                <strong>{t.ogretmen_ad}</strong>
                <span>{moneyFmt.format(t.tutar)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
