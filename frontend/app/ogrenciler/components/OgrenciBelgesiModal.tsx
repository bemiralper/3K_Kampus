'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, FileText, RefreshCw, X } from 'lucide-react';
import { useKurum } from '@/lib/contexts/KurumContext';
import { apiGet } from '@/lib/api';
import { brandingFromKurum, getAppLogo } from '@/lib/kurum-branding';
import { useVectorPrint } from '@/lib/useVectorPrint';
import AppDatePicker from '@/components/ui/AppDatePicker';
import type { OgrenciDetay } from '../[id]/types';
import type { OgrenciRow } from './OgrenciListResults';
import ResmiYaziMeta from './ResmiYaziMeta';
import {
  absoluteAssetUrl,
  buildAlanBolum,
  formatDotDate,
  resolveParentNames,
  studentDisplayName,
  todayIso,
  toIsoDate,
  unwrapApiPayload,
} from './belge-modal-utils';

export interface OgrenciBelgesiForm {
  sayi: string;
  konu: string;
  tc_kimlik_no: string;
  adi_soyadi: string;
  baba_adi: string;
  anne_adi: string;
  dogum_yeri: string;
  dogum_tarihi: string; // ISO YYYY-MM-DD
  alan_bolum: string;
  belge_tarihi: string; // ISO YYYY-MM-DD
  kurs_muduru: string;
}

interface Props {
  student: OgrenciRow & {
    veli_ad_soyad?: string;
    veli_yakinlik?: string;
    dogum_tarihi?: string;
  };
  onClose: () => void;
}

function fieldLine(label: string, value: string) {
  return (
    <div style={{ marginBottom: 6, fontSize: '12pt', lineHeight: 1.6 }}>
      <span style={{ fontWeight: 600 }}>{label}</span>
      {' : '}
      <span>{value || '\u00A0'}</span>
    </div>
  );
}

export default function OgrenciBelgesiModal({ student, onClose }: Props) {
  const { activeKurum, activeSube } = useKurum();
  const branding = useMemo(
    () => (activeKurum ? brandingFromKurum(activeKurum) : null),
    [activeKurum],
  );
  const logoUrl = branding ? getAppLogo(branding) : '/img/3k-logo.png';
  const kurumResmiAd = (activeSube?.resmi_ad || activeSube?.ad || activeKurum?.ad || 'KURUM').toLocaleUpperCase('tr-TR');

  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [phase, setPhase] = useState<'form' | 'preview'>('form');
  const [pdfBusy, setPdfBusy] = useState(false);
  const [metaSinif, setMetaSinif] = useState<string>(student.sinif_ad || '');

  const listVeli = useMemo(
    () =>
      resolveParentNames({
        listVeliler: student.veliler,
        fallbackSummary: student.veli_ad_soyad,
        fallbackYakinlik: student.veli_yakinlik,
      }),
    [student.veliler, student.veli_ad_soyad, student.veli_yakinlik],
  );

  const [form, setForm] = useState<OgrenciBelgesiForm>({
    sayi: '',
    konu: 'Öğrenci Durum Belgesi',
    tc_kimlik_no: student.tc_kimlik_no || '',
    adi_soyadi: studentDisplayName(student),
    baba_adi: listVeli.baba,
    anne_adi: listVeli.anne,
    dogum_yeri: '',
    dogum_tarihi: toIsoDate(student.dogum_tarihi),
    alan_bolum: buildAlanBolum(student.sinif_seviyesi, student.alan_ad),
    belge_tarihi: todayIso(),
    kurs_muduru: activeSube?.kurs_muduru || '',
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  const { contentRef, print } = useVectorPrint({
    title: 'Öğrenci Belgesi',
    marginMm: '15mm 18mm',
    extraCss: `
      body {
        font-family: 'Times New Roman', Times, serif;
        font-size: 12pt;
        color: #000;
        line-height: 1.5;
      }
      .resmi-belge { max-width: 100%; }
    `,
  });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await apiGet<OgrenciDetay>(`/ogrenciler/api/${student.id}/`);
        if (!res.success) {
          throw new Error(res.error || 'Öğrenci detayları alınamadı.');
        }
        const detay = unwrapApiPayload<OgrenciDetay>(res);
        if (cancelled) return;

        const veli = resolveParentNames({
          detailVeliler: detay.veliler,
          listVeliler: student.veliler,
          fallbackSummary: detay.veli_ad_soyad || student.veli_ad_soyad,
          fallbackYakinlik: student.veli_yakinlik,
        });

        setMetaSinif(detay.donem_sinif?.ad || detay.sinif?.ad || student.sinif_ad || '');

        setForm((prev) => ({
          ...prev,
          tc_kimlik_no: detay.tc_kimlik_no || prev.tc_kimlik_no,
          adi_soyadi: studentDisplayName(detay) || prev.adi_soyadi,
          baba_adi: veli.baba || prev.baba_adi,
          anne_adi: veli.anne || prev.anne_adi,
          dogum_tarihi: toIsoDate(detay.dogum_tarihi_iso || detay.dogum_tarihi) || prev.dogum_tarihi,
          alan_bolum:
            buildAlanBolum(detay.sinif_seviyesi, detay.alan) ||
            buildAlanBolum(student.sinif_seviyesi, student.alan_ad) ||
            prev.alan_bolum,
          kurs_muduru: activeSube?.kurs_muduru || prev.kurs_muduru,
        }));
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error && err.message ? err.message : 'Öğrenci detayları yüklenemedi.';
          setError(`${msg} Alanları elle doldurabilir veya tekrar deneyebilirsiniz.`);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    student.id,
    student.veliler,
    student.veli_ad_soyad,
    student.veli_yakinlik,
    student.sinif_seviyesi,
    student.alan_ad,
    student.sinif_ad,
    activeSube?.kurs_muduru,
    reloadTick,
  ]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const setField = (key: keyof OgrenciBelgesiForm, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleOlustur = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.adi_soyadi.trim()) return;
    setPhase('preview');
  };

  const handlePdf = useCallback(async () => {
    setPdfBusy(true);
    try {
      await print();
    } finally {
      setPdfBusy(false);
    }
  }, [print]);

  const belgeIcerik = (
    <div className="resmi-belge" style={{ fontFamily: "'Times New Roman', Times, serif", color: '#000' }}>
      <div style={{ textAlign: 'center', marginBottom: 24 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={absoluteAssetUrl(logoUrl)}
          alt="Kurum logosu"
          style={{ maxHeight: 72, maxWidth: 180, objectFit: 'contain', marginBottom: 16 }}
        />
        <div style={{ fontSize: '13pt', fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase' }}>
          {kurumResmiAd}
        </div>
      </div>

      <div style={{ textAlign: 'center', marginBottom: 28 }}>
        <div style={{ fontSize: '14pt', fontWeight: 700, textDecoration: 'underline' }}>Öğrenci Belgesi</div>
      </div>

      <div style={{ marginBottom: 28 }}>
        <ResmiYaziMeta sayi={form.sayi} konu={form.konu} tarih={formatDotDate(form.belge_tarihi)} />
        <div style={{ height: '4.8em' }} aria-hidden="true" />
        {fieldLine('T.C. Kimlik No', form.tc_kimlik_no)}
        {fieldLine('Adı Soyadı', form.adi_soyadi)}
        {fieldLine('Baba Adı', form.baba_adi)}
        {fieldLine('Anne Adı', form.anne_adi)}
        {fieldLine('Doğum Yeri', form.dogum_yeri)}
        {fieldLine('Doğum Tarihi', formatDotDate(form.dogum_tarihi))}
        {fieldLine('Alan / Bölüm', form.alan_bolum)}
      </div>

      <p style={{ fontSize: '12pt', lineHeight: 1.8, textAlign: 'justify', marginBottom: 48 }}>
        Yukarıda açık kimliği yazılı <strong>{form.adi_soyadi}</strong> kursumuzun devamlı öğrencisidir.
      </p>

      <div style={{ marginTop: 64, textAlign: 'right', paddingRight: 24 }}>
        <div style={{ fontSize: '12pt', fontWeight: 600, marginBottom: 8 }}>Kurs Müdürü</div>
        {form.kurs_muduru.trim() && (
          <div style={{ fontSize: '12pt' }}>{form.kurs_muduru}</div>
        )}
      </div>
    </div>
  );

  if (!mounted) return null;

  return createPortal(
    <div className="ogrenci-belge-overlay" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Öğrenci Belgesi"
        className={`ogrenci-belge-modal ${phase === 'preview' ? 'ogrenci-belge-modal--wide' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ogrenci-belge-modal-header">
          <div className="ogb-head-main">
            <span className="ogb-head-ico is-blue" aria-hidden="true">
              <FileText size={18} />
            </span>
            <div className="ogb-head-text">
              <h3>Öğrenci Belgesi</h3>
              <div className="ogb-head-meta">
                <span>{form.adi_soyadi || studentDisplayName(student)}</span>
                {metaSinif && <em className="ogb-meta-chip">{metaSinif}</em>}
              </div>
            </div>
          </div>
          <button type="button" className="ogrenci-belge-close" onClick={onClose} aria-label="Kapat">
            <X size={16} />
          </button>
        </div>

        {loading ? (
          <div className="ogrenci-belge-loading">Öğrenci bilgileri yükleniyor…</div>
        ) : phase === 'form' ? (
          <form className="ogrenci-belge-form" onSubmit={handleOlustur}>
            <div className="ogb-body">
              {error && (
                <div className="ogrenci-belge-error" role="alert">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                  <button
                    type="button"
                    className="ogb-retry-btn"
                    onClick={() => setReloadTick((t) => t + 1)}
                  >
                    <RefreshCw size={13} />
                    <span>Tekrar dene</span>
                  </button>
                </div>
              )}

              <section className="ogb-section">
                <h4 className="ogb-section-title">Yazı Bilgileri</h4>
                <div className="ogrenci-belge-form-grid">
                  <label>
                    <span>Sayı</span>
                    <input value={form.sayi} onChange={(e) => setField('sayi', e.target.value)} placeholder="Örn. 25" />
                  </label>
                  <label>
                    <span>Belge Tarihi</span>
                    <AppDatePicker
                      value={form.belge_tarihi}
                      onChange={(iso) => setField('belge_tarihi', iso)}
                      placeholder="GG.AA.YYYY"
                    />
                  </label>
                  <label className="ogrenci-belge-form-full">
                    <span>Konu</span>
                    <input
                      value={form.konu}
                      onChange={(e) => setField('konu', e.target.value)}
                      placeholder="Örn. Öğrenci Durum Belgesi"
                    />
                  </label>
                </div>
              </section>

              <section className="ogb-section">
                <h4 className="ogb-section-title">Öğrenci Kimlik Bilgileri</h4>
                <div className="ogrenci-belge-form-grid">
                  <label>
                    <span>T.C. Kimlik No</span>
                    <input
                      value={form.tc_kimlik_no}
                      onChange={(e) => setField('tc_kimlik_no', e.target.value.replace(/\D/g, '').slice(0, 11))}
                      inputMode="numeric"
                      placeholder="11 haneli T.C. No"
                    />
                  </label>
                  <label>
                    <span>Adı Soyadı *</span>
                    <input value={form.adi_soyadi} onChange={(e) => setField('adi_soyadi', e.target.value)} required />
                  </label>
                  <label>
                    <span>Baba Adı</span>
                    <input value={form.baba_adi} onChange={(e) => setField('baba_adi', e.target.value)} placeholder="Baba adı" />
                  </label>
                  <label>
                    <span>Anne Adı</span>
                    <input value={form.anne_adi} onChange={(e) => setField('anne_adi', e.target.value)} placeholder="Anne adı" />
                  </label>
                  <label>
                    <span>Doğum Yeri</span>
                    <input value={form.dogum_yeri} onChange={(e) => setField('dogum_yeri', e.target.value)} placeholder="Örn. Erzurum" />
                  </label>
                  <label>
                    <span>Doğum Tarihi</span>
                    <AppDatePicker
                      value={form.dogum_tarihi}
                      onChange={(iso) => setField('dogum_tarihi', iso)}
                      disableFuture
                      placeholder="GG.AA.YYYY"
                    />
                  </label>
                  <label className="ogrenci-belge-form-full">
                    <span>Alan / Bölüm</span>
                    <input
                      value={form.alan_bolum}
                      onChange={(e) => setField('alan_bolum', e.target.value)}
                      placeholder="Örn. 12. Sınıf · Sayısal"
                    />
                  </label>
                </div>
              </section>

              <section className="ogb-section">
                <h4 className="ogb-section-title">Onay Bilgileri</h4>
                <div className="ogrenci-belge-form-grid">
                  <label className="ogrenci-belge-form-full">
                    <span>Kurs Müdürü</span>
                    <input value={form.kurs_muduru} onChange={(e) => setField('kurs_muduru', e.target.value)} placeholder="İmza yetkilisi adı" />
                  </label>
                </div>
              </section>
            </div>

            <div className="ogrenci-belge-form-actions">
              <button type="button" className="btn-modern btn-secondary" onClick={onClose}>
                İptal
              </button>
              <button type="submit" className="btn-modern btn-primary">
                Önizle &amp; Oluştur
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="ogrenci-belge-preview-toolbar">
              <button type="button" className="btn-modern btn-secondary" onClick={() => setPhase('form')}>
                Düzenle
              </button>
              <button type="button" className="btn-modern btn-secondary" onClick={handlePdf} disabled={pdfBusy}>
                {pdfBusy ? 'Hazırlanıyor…' : 'Yazdır'}
              </button>
              <button type="button" className="btn-modern btn-primary" onClick={handlePdf} disabled={pdfBusy}>
                {pdfBusy ? 'Hazırlanıyor…' : 'PDF İndir'}
              </button>
            </div>
            <div className="ogrenci-belge-preview-wrap">
              <div ref={contentRef} className="ogrenci-belge-preview-paper">
                {belgeIcerik}
              </div>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
