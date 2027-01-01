'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Alert, Drawer } from 'antd';
import {
  AlertTriangle,
  Banknote,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileDown,
  FileText,
  Info,
  Landmark,
  Pencil,
  ReceiptText,
  RotateCcw,
  Sparkles,
  Undo2,
  Wallet,
} from 'lucide-react';
import { BordroIbanLine } from '../../components/BordroIbanLine';
import type { BordroSatirBulgusu, Hakedis } from '../../types';
import BordroGecmisPanel from './BordroGecmisPanel';
import ms from '../maas-bordrosu.module.css';
import { AY_ADLARI, odemeHesapMetni } from '../../types';
import { odemeGecmisiHref } from '../../lib/bordro-navigation';
import { fmtTarih } from '../../lib/contractCalc';
import type { BirebirHakedis } from '@/lib/ozel-ders-api';
import { AY_KISA, DURUM_AD, durumSinif, fmtKurus, fmtPara } from '../bordro-utils';
import styles from '../bordro.module.css';

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr-TR');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr-TR');
}

export default function BordroDetailDrawer({
  h,
  returnYil,
  returnAy,
  busy,
  finansWrite,
  bulgular = [],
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
  bulgular?: BordroSatirBulgusu[];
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
  const [ozelExpanded, setOzelExpanded] = useState(false);

  const pending = h.bekleyen_ozel_ders;
  const pendingTotal =
    (pending?.onayli_adet || 0) + (pending?.taslak_adet || 0) + (pending?.inceleme_adet || 0);
  const ozelToplam = h.ozel_ders_hakedis_toplam || 0;
  const ozelAdet = h.ozel_ders_adet || 0;
  const ozelBirim = h.ozel_ders_birim_ucret || null;
  const gelecekAvans = h.gelecek_avans_toplam || 0;
  const gelecekAvanslar = h.gelecek_avans_ozet || [];
  const totalDed = h.avans + h.kesintiler;
  const hakedisTakibiHref = `/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi?yil=${h.yil}&ay=${h.ay}&ogretmen_id=${h.personel_id}`;

  const isFullTimeNoLessonFee = h.sozlesme_turu === 'TAM_ZAMANLI' && h.ders_basi_ucret <= 0;
  const showAttendedMismatch =
    h.durum === 'HESAPLANDI'
    && (h.yoklama_ders_saati || 0) > 0
    && h.toplam_ders_saati !== h.yoklama_ders_saati;
  const showDersUcretliPlanStrip =
    !showAttendedMismatch
    && h.durum === 'HESAPLANDI'
    && h.sozlesme_turu === 'DERS_UCRETLI'
    && h.ders_basi_ucret > 0
    && (h.planlanan_ders_saati || 0) > 0
    && h.toplam_ders_saati !== h.planlanan_ders_saati;
  const showKarmaShiftInfo =
    !showAttendedMismatch
    && h.durum === 'HESAPLANDI'
    && h.sozlesme_turu === 'KARMA'
    && h.ders_basi_ucret > 0
    && (h.yoklama_ders_saati || 0) === 0
    && (h.toplam_ders_saati || 0) === 0;

  const classLessonLabel = h.sozlesme_turu === 'DERS_UCRETLI' ? 'Sınıf / ek ders' : 'Sınıf / ek ders (mesai dışı)';
  const ozelLabel = ozelAdet > 0
    ? ozelBirim
      ? `Birebir özel ders (${ozelAdet} ders × ${fmtKurus(ozelBirim)})`
      : `Birebir özel ders (${ozelAdet} ders)`
    : 'Birebir özel ders (aktarılan)';
  const earnings = [
    { label: 'Sabit maaş', value: h.sabit_maas },
    {
      label: h.ders_basi_ucret > 0
        ? `${classLessonLabel} (${h.toplam_ders_saati || 0} ders × ${fmtKurus(h.ders_basi_ucret)})`
        : classLessonLabel,
      value: h.ders_ucreti_toplam,
    },
    { label: ozelLabel, value: ozelToplam },
    { label: 'Prim', value: h.prim },
    { label: 'Fazla mesai', value: h.fazla_mesai },
    { label: 'Ek ödeme', value: h.ek_odeme },
  ].filter((item, idx) => idx === 0 || item.value !== 0);

  const deductions = [
    { label: 'Avans mahsubu (bu ay)', value: h.avans },
    { label: 'Diğer kesintiler', value: h.kesintiler },
  ].filter((item) => item.value !== 0);

  const gelecekSummary = gelecekAvanslar
    .map((g) => `${AY_KISA[g.ay] || g.ay_display} ${String(g.yil).slice(-2)} ${fmtPara(g.tutar)}`)
    .join(' · ');

  return (
    <Drawer
      open
      width="min(580px, 100vw)"
      rootClassName={styles.bordroDrawer}
      onClose={onClose}
      title={
        <div className={styles.drawerTitle}>
          <span className={styles.drawerAvatar} aria-hidden>{getInitials(h.personel_ad)}</span>
          <div className={styles.drawerHeadInfo}>
            <div className={styles.drawerTitleMain}>
              <strong>{h.personel_ad}</strong>
              <span className={`${styles.pill} ${durumSinif(h.durum)}`}>{DURUM_AD[h.durum] || h.durum_display}</span>
            </div>
            <div className={styles.overlaySubtitle}>
              {AY_ADLARI[h.ay]} {h.yil} · {h.sozlesme_turu_display}
              {h.ders_basi_ucret > 0 ? ` · ${fmtPara(h.ders_basi_ucret)}/ders` : ''}
            </div>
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
        {/* Öne çıkan Aura net özet kartı */}
        <section className={styles.waterfallHero}>
          <div className={styles.waterfallHeroTop}>
            <div>
              <span>Ödenecek net</span>
              <strong className={h.net_hakedis < 0 ? styles.heroNeg : undefined}>{fmtKurus(h.net_hakedis)}</strong>
            </div>
            <div className={styles.waterfallIban}>
              {h.eksik_iban ? (
                <span className={styles.inlineWarn}><AlertTriangle size={13} aria-hidden /> IBAN eksik</span>
              ) : (
                <BordroIbanLine iban={h.personel_iban} sahibi={h.personel_iban_sahibi} />
              )}
            </div>
          </div>
          <div className={styles.waterfallHeroStats}>
            <div>
              <span>Toplam hakediş</span>
              <b>{fmtKurus(h.brut_toplam)}</b>
            </div>
            <div>
              <span>Bu ay kesinti</span>
              <b>{totalDed > 0 ? `−${fmtKurus(totalDed)}` : '₺0,00'}</b>
            </div>
            <div>
              <span>{isFullTimeNoLessonFee ? 'Özel ders' : 'Ders / Özel ders'}</span>
              <b>
                {isFullTimeNoLessonFee
                  ? fmtKurus(ozelToplam)
                  : `${fmtPara(h.ders_ucreti_toplam + ozelToplam)}`}
              </b>
            </div>
          </div>
        </section>

        {bulgular.length > 0 && (
          <section className={ms.drawerFindings} aria-label="Kontrol bulguları">
            {bulgular.map((b) => (
              <p key={`${b.kod}-${b.detay}`} data-sev={b.seviye}>
                {b.seviye === 'bilgi' ? <Info size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />}
                <span><b>{b.baslik}</b>{b.detay ? ` — ${b.detay}` : ''}</span>
              </p>
            ))}
          </section>
        )}

        {/* Gelecek dönem avans bilgisi */}
        {gelecekAvans > 0 && (
          <div className={styles.futureAvansStrip}>
            <Wallet size={15} aria-hidden />
            <div>
              <strong>Gelecek aylarda kesilecek avans: {fmtKurus(gelecekAvans)}</strong>
              <span>
                {gelecekSummary} — bu tutar bu ayın ({AY_ADLARI[h.ay]} {h.yil}) ödenecek netine ({fmtKurus(h.net_hakedis)}) dahil değildir.
              </span>
            </div>
            <button type="button" className={styles.stripActionBtn} disabled={busy} onClick={onOpenAvans}>
              Avanslar
            </button>
          </div>
        )}

        {/* Ay içi hareket uyarısı */}
        {h.ay_ici_hareket && (
          <Alert
            type="info"
            showIcon
            icon={<CalendarClock size={16} />}
            message="Ay içi sözleşme hareketi"
            description={`Sözleşme aralığı: ${h.baslangic_tarihi ? fmtTarih(h.baslangic_tarihi) : '—'} – ${fmtTarih(h.fesih_tarihi || h.bitis_tarihi || '')}. Kıst maaş kontrolünü manuel yapın.`}
          />
        )}

        {/* Ders / yoklama şeridi — yalnızca anlamlı olduğunda göster */}
        {showAttendedMismatch ? (
          <div className={styles.infoStrip}>
            <Sparkles size={15} aria-hidden />
            <div>
              <strong>
                {h.sozlesme_turu === 'DERS_UCRETLI' ? 'İşlenen sınıf yoklaması' : 'Mesai dışı sınıf yoklaması'}: {h.yoklama_ders_saati} ders
              </strong>
              <span>Bordroda {h.toplam_ders_saati || 0} ders kayıtlı. «Güncelle» ile eşitlenir veya «Düzenle» ile değiştirebilirsiniz.</span>
            </div>
            <button type="button" className={styles.stripActionBtn} disabled={busy} onClick={onEdit}>Düzenle</button>
          </div>
        ) : showDersUcretliPlanStrip ? (
          <div className={styles.infoStrip}>
            <Sparkles size={15} aria-hidden />
            <div>
              <strong>Planlanan program: {h.planlanan_ders_saati} ders</strong>
              <span>Mevcut bordroda {h.toplam_ders_saati || 0} ders kayıtlı (işlenen ücretli yoklama henüz yok).</span>
            </div>
            <button type="button" className={styles.stripActionBtn} disabled={busy} onClick={onEdit}>Düzenle</button>
          </div>
        ) : showKarmaShiftInfo ? (
          <div className={styles.mutedInfoStrip}>
            <Info size={15} aria-hidden />
            <span>
              Mesai içi sınıf dersleri sabit maaşa dahildir. Yalnız mesai dışı işlenen yoklama dersleri bu bordroya eklenir.
            </span>
          </div>
        ) : null}

        {/* Bekleyen özel ders uyarı şeridi */}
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
            <small>SGK ve vergi kesintisi içermez</small>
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

        {/* Aktarılan Özel Ders Satırları — açılıp kapanabilir (varsayılan kapalı) */}
        {ozelToplam > 0 && (
          <section className={styles.drawerCard}>
            <button
              type="button"
              className={styles.accordionHead}
              aria-expanded={ozelExpanded}
              onClick={() => setOzelExpanded((prev) => !prev)}
            >
              <div className={styles.accordionTitle}>
                <h3>Bordroya İşlenen Özel Dersler</h3>
                <span className={styles.accordionCount}>
                  {ozelLoading ? '…' : `${ozelRows.length} ders`}
                </span>
              </div>
              <div className={styles.accordionRight}>
                <strong>{fmtKurus(ozelToplam)}</strong>
                <ChevronDown
                  size={16}
                  aria-hidden
                  className={`${styles.accordionChevron} ${ozelExpanded ? styles.accordionChevronOpen : ''}`}
                />
              </div>
            </button>

            {ozelExpanded && (
              <div className={styles.accordionBody}>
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
                          <span>{r.tarih} · {r.durum_display}</span>
                        </div>
                        <strong>{fmtPara(r.tutar)}</strong>
                      </li>
                    ))}
                  </ul>
                )}
                <div className={styles.accordionFoot}>
                  <Link href={hakedisTakibiHref} className={styles.inlineLink}>
                    Hakediş Takibinde aç <ExternalLink size={12} aria-hidden />
                  </Link>
                  {h.durum === 'HESAPLANDI' && ozelRows.length > 0 && (
                    <button type="button" className={styles.linkDanger} onClick={onUndoOzel} disabled={ozelUndoBusy}>
                      Bordrodan geri al
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        <section className={styles.drawerCard}>
          <BordroGecmisPanel hakedisId={h.id} refreshKey={h.updated_at} limit={8} />
        </section>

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
            {h.durum !== 'IPTAL' && (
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
