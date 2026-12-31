'use client';

import Link from 'next/link';
import { Alert, Drawer } from 'antd';
import {
  AlertTriangle,
  Banknote,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  FileDown,
  FileText,
  Landmark,
  Pencil,
  ReceiptText,
  RotateCcw,
  Sparkles,
  Undo2,
  Wallet,
} from 'lucide-react';
import { BordroIbanLine } from '../../components/BordroIbanLine';
import type { Hakedis } from '../../types';
import { AY_ADLARI, odemeHesapMetni } from '../../types';
import { odemeGecmisiHref } from '../../lib/bordro-navigation';
import { fmtTarih } from '../../lib/contractCalc';
import type { BirebirHakedis } from '@/lib/ozel-ders-api';
import { DURUM_AD, durumSinif, fmtKurus, fmtPara } from '../bordro-utils';
import styles from '../bordro.module.css';

export default function BordroDetailDrawer({
  h,
  returnYil,
  returnAy,
  busy,
  finansWrite,
  ozelRows,
  ozelLoading,
  ozelError,
  ozelUndoBusy,
  pdfBusy,
  transferBusy,
  onClose,
  onEdit,
  onOpenAvans,
  onOnayla,
  onOnayGeriAl,
  onOdeme,
  onOdemeIptal,
  onDownloadPdf,
  onTransferOzel,
  onUndoOzel,
  onRetryOzel,
}: {
  h: Hakedis;
  returnYil?: number;
  returnAy?: number;
  busy: boolean;
  finansWrite: boolean;
  ozelRows: BirebirHakedis[];
  ozelLoading: boolean;
  ozelError: string;
  ozelUndoBusy: boolean;
  pdfBusy: boolean;
  transferBusy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onOpenAvans: () => void;
  onOnayla: () => void;
  onOnayGeriAl: () => void;
  onOdeme: () => void;
  onOdemeIptal: () => void;
  onDownloadPdf: () => void;
  onTransferOzel: () => void;
  onUndoOzel: () => void;
  onRetryOzel: () => void;
}) {
  const pending = h.bekleyen_ozel_ders;
  const pendingTotal =
    (pending?.onayli_adet || 0) + (pending?.taslak_adet || 0) + (pending?.inceleme_adet || 0);
  const ozelToplam = h.ozel_ders_hakedis_toplam || 0;
  const hakedisTakibiHref = `/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi?yil=${h.yil}&ay=${h.ay}&ogretmen_id=${h.personel_id}`;

  const classLessonLabel = h.sozlesme_turu === 'DERS_UCRETLI' ? 'Sınıf / ek ders' : 'Sınıf / ek ders (mesai dışı)';
  const earnings = [
    { label: 'Sabit maaş', value: h.sabit_maas },
    {
      label: h.ders_basi_ucret > 0
        ? `${classLessonLabel} (${h.toplam_ders_saati || 0} ders × ${fmtKurus(h.ders_basi_ucret)})`
        : classLessonLabel,
      value: h.ders_ucreti_toplam,
    },
    { label: 'Birebir özel ders (aktarılan)', value: ozelToplam },
    { label: 'Prim', value: h.prim },
    { label: 'Fazla mesai', value: h.fazla_mesai },
    { label: 'Ek ödeme', value: h.ek_odeme },
  ].filter((item, idx) => idx === 0 || item.value !== 0);

  const deductions = [
    { label: 'Avans mahsubu', value: h.avans },
    { label: 'Diğer kesintiler', value: h.kesintiler },
  ].filter((item) => item.value !== 0);

  return (
    <Drawer
      open
      width="min(560px, 100vw)"
      rootClassName={styles.bordroDrawer}
      onClose={onClose}
      title={
        <div className={styles.drawerTitle}>
          <div className={styles.drawerTitleMain}>
            <strong>{h.personel_ad}</strong>
            <span className={`${styles.pill} ${durumSinif(h.durum)}`}>{h.durum_display || DURUM_AD[h.durum]}</span>
          </div>
          <div className={styles.overlaySubtitle}>
            {AY_ADLARI[h.ay]} {h.yil} · {h.sozlesme_turu_display}
          </div>
        </div>
      }
      styles={{ body: { padding: 0 }, footer: { padding: 0 } }}
      footer={
        <div className={styles.drawerFoot}>
          <button type="button" className={styles.ghost} disabled={pdfBusy} onClick={onDownloadPdf}>
            <FileDown size={15} aria-hidden />
            {pdfBusy ? 'PDF…' : 'Fiş PDF'}
          </button>
          <div className={styles.drawerFootRight}>
            {h.durum === 'HESAPLANDI' && (
              <>
                <button type="button" className={styles.ghost} disabled={busy} onClick={onEdit}>
                  <Pencil size={14} aria-hidden /> Düzenle
                </button>
                <button type="button" className={styles.primary} disabled={busy} onClick={onOnayla}>
                  <CheckCircle2 size={14} aria-hidden /> Onayla
                </button>
              </>
            )}
            {h.durum === 'ONAYLANDI' && (
              <>
                <button type="button" className={styles.ghost} disabled={busy} onClick={onOnayGeriAl}>
                  <Undo2 size={14} aria-hidden /> Geri al
                </button>
                <button type="button" className={styles.ok} disabled={busy} onClick={onOdeme}>
                  <Banknote size={14} aria-hidden /> Ödeme kaydet
                </button>
              </>
            )}
            {h.durum === 'ODENDI' && (!h.finans_gider_id || finansWrite) && (
              <button type="button" className={styles.dangerBtn} disabled={busy} onClick={onOdemeIptal}>
                <RotateCcw size={14} aria-hidden /> Ödemeyi iptal et
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className={styles.drawerContent}>
        {/* Öne çıkan net özet */}
        <section className={styles.waterfallHero}>
          <div>
            <span>Ödenecek net</span>
            <strong className={h.net_hakedis < 0 ? styles.neg : undefined}>{fmtKurus(h.net_hakedis)}</strong>
          </div>
          <div className={styles.waterfallMeta}>
            <span>Toplam hakediş: <b>{fmtKurus(h.brut_toplam)}</b></span>
            {h.eksik_iban ? (
              <span className={styles.inlineWarn}><AlertTriangle size={13} aria-hidden /> IBAN eksik</span>
            ) : (
              <BordroIbanLine iban={h.personel_iban} sahibi={h.personel_iban_sahibi} />
            )}
          </div>
        </section>

        {/* Uyarılar */}
        {h.ay_ici_hareket && (
          <Alert
            type="info"
            showIcon
            icon={<CalendarClock size={16} />}
            message="Ay içi sözleşme hareketi"
            description={`Sözleşme aralığı: ${h.baslangic_tarihi ? fmtTarih(h.baslangic_tarihi) : '—'} – ${fmtTarih(h.fesih_tarihi || h.bitis_tarihi || '')}. Kıst maaş kontrolünü manuel yapın.`}
          />
        )}

        {h.durum === 'HESAPLANDI' && (h.yoklama_ders_saati || 0) > 0 && h.toplam_ders_saati !== h.yoklama_ders_saati ? (
          <div className={styles.infoStrip}>
            <Sparkles size={15} aria-hidden />
            <div>
              <strong>
                {h.sozlesme_turu === 'DERS_UCRETLI' ? 'İşlenen sınıf yoklaması' : 'Mesai dışı sınıf yoklaması'}: {h.yoklama_ders_saati} ders
              </strong>
              <span>Bordroda {h.toplam_ders_saati || 0} ders kayıtlı. «Güncelle» ile otomatik eşitlenir veya «Düzenle» ile değiştirebilirsiniz.</span>
            </div>
            <button type="button" className={styles.textBtn} disabled={busy} onClick={onEdit}>Düzenle</button>
          </div>
        ) : h.durum === 'HESAPLANDI' && (h.planlanan_ders_saati || 0) > 0 && h.toplam_ders_saati !== h.planlanan_ders_saati ? (
          <div className={styles.infoStrip}>
            <Sparkles size={15} aria-hidden />
            <div>
              <strong>Planlanan program: {h.planlanan_ders_saati} ders</strong>
              <span>Mevcut bordroda {h.toplam_ders_saati || 0} ders kayıtlı (işlenen ücretli yoklama henüz yok).</span>
            </div>
            <button type="button" className={styles.textBtn} disabled={busy} onClick={onEdit}>Düzenle</button>
          </div>
        ) : null}

        {pendingTotal > 0 && (
          <div className={styles.warnStrip}>
            <AlertTriangle size={15} aria-hidden />
            <div>
              <strong>Bekleyen özel ders kayıtları</strong>
              <span>
                {[
                  pending?.onayli_adet ? `${pending.onayli_adet} onaylı (${fmtPara(pending.onayli_tutar)})` : '',
                  pending?.taslak_adet ? `${pending.taslak_adet} taslak` : '',
                  pending?.inceleme_adet ? `${pending.inceleme_adet} incelemede` : '',
                ].filter(Boolean).join(' · ')}
              </span>
            </div>
            <div className={styles.stripActions}>
              {h.durum === 'HESAPLANDI' && (pending?.onayli_adet || 0) > 0 && (
                <button type="button" className={styles.miniPrimary} disabled={transferBusy} onClick={onTransferOzel}>
                  {transferBusy ? 'Aktarılıyor…' : 'Onaylıları aktar'}
                </button>
              )}
              <Link href={hakedisTakibiHref} className={styles.stripLink}>Hakediş Takibi</Link>
            </div>
          </div>
        )}

        {/* Kazanç – Kesinti Şelalesi */}
        <section className={styles.drawerCard}>
          <div className={styles.drawerCardHead}>
            <h3>Kazanç ve Kesinti Dökümü</h3>
            <small>SGK ve vergi hesaplaması içermez</small>
          </div>
          <ul className={styles.waterfallList}>
            {earnings.map((row) => (
              <li key={row.label}>
                <span>{row.label}</span>
                <b>{fmtKurus(row.value)}</b>
              </li>
            ))}
            <li className={styles.waterfallSub}>
              <span>Toplam hakediş</span>
              <b>{fmtKurus(h.brut_toplam)}</b>
            </li>
            {deductions.map((row) => (
              <li key={row.label} className={styles.waterfallDeduct}>
                <span>(−) {row.label}</span>
                <b>−{fmtKurus(row.value)}</b>
              </li>
            ))}
            <li className={styles.waterfallTotal}>
              <span>Ödenecek net</span>
              <b>{fmtKurus(h.net_hakedis)}</b>
            </li>
          </ul>
        </section>

        {/* Ödeme / Hesap Bilgisi */}
        {h.durum === 'ODENDI' && (
          <section className={styles.drawerCard}>
            <div className={styles.drawerCardHead}>
              <h3>Ödeme Bilgisi</h3>
              {h.odeme_tarihi && <small>{fmtTarih(h.odeme_tarihi)}</small>}
            </div>
            <p className={styles.drawerMetaText}>{odemeHesapMetni(h.odeme_hesaplari, h.durum)}</p>
          </section>
        )}

        {/* Aktarılan Özel Ders Satırları */}
        {ozelToplam > 0 && (
          <section className={styles.drawerCard}>
            <div className={styles.drawerCardHead}>
              <h3>Bordroya İşlenen Özel Dersler</h3>
              <Link href={hakedisTakibiHref} className={styles.inlineLink}>
                Tümü <ExternalLink size={12} aria-hidden />
              </Link>
            </div>
            {ozelLoading ? (
              <p className={styles.hint} role="status">Yükleniyor…</p>
            ) : ozelError ? (
              <Alert type="error" showIcon message={ozelError} action={
                <button type="button" className={styles.ghost} onClick={onRetryOzel}>Tekrar dene</button>
              } />
            ) : ozelRows.length === 0 ? (
              <p className={styles.hint}>Kayıt bulunamadı.</p>
            ) : (
              <ul className={styles.lineList}>
                {ozelRows.map((r) => (
                  <li key={r.id}>
                    <div>
                      <b>{r.ders_ad}</b>
                      <span>{r.tarih} · {r.sure_dk} dk · {r.durum_display}</span>
                    </div>
                    <strong>{fmtPara(r.tutar)}</strong>
                  </li>
                ))}
              </ul>
            )}
            {h.durum === 'HESAPLANDI' && ozelRows.length > 0 && (
              <div className={styles.drawerCardFoot}>
                <button type="button" className={styles.linkDanger} onClick={onUndoOzel} disabled={ozelUndoBusy}>
                  Bordrodan geri al
                </button>
              </div>
            )}
          </section>
        )}

        {/* Hızlı Geçişler */}
        <section className={styles.drawerCard}>
          <div className={styles.drawerCardHead}>
            <h3>Bağlı Kayıtlar</h3>
          </div>
          <div className={styles.quickLinks}>
            <Link href={`/admin/personel/sozlesmeler/${h.sozlesme_id}`} className={styles.quickLink}>
              <FileText size={15} aria-hidden /> Sözleşmeyi Gör
            </Link>
            <Link href={odemeGecmisiHref(h.personel_id, 'puantaj', returnYil ?? h.yil, returnAy ?? h.ay)} className={styles.quickLink}>
              <ReceiptText size={15} aria-hidden /> Ödeme Geçmişi
            </Link>
            {h.durum === 'HESAPLANDI' && (
              <button type="button" className={styles.quickLink} disabled={busy} onClick={onOpenAvans}>
                <Wallet size={15} aria-hidden /> Avans Yönetimi
              </button>
            )}
            {h.finans_gider_id && (
              <Link href="/finans/gider-v2" className={styles.quickLink}>
                <Landmark size={15} aria-hidden /> Finans Giderleri (#{h.finans_gider_id})
              </Link>
            )}
          </div>
        </section>
      </div>
    </Drawer>
  );
}
