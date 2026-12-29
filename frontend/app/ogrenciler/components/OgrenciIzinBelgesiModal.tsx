'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CalendarCheck2, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useKurum } from '@/lib/contexts/KurumContext';
import { apiGet } from '@/lib/api';
import { fetchClassScheduleGrid } from '@/lib/academic-api';
import { brandingFromKurum, getAppLogo } from '@/lib/kurum-branding';
import { useVectorPrint } from '@/lib/useVectorPrint';
import AppDatePicker from '@/components/ui/AppDatePicker';
import type { OgrenciDetay } from '../[id]/types';
import type { OgrenciRow } from './OgrenciListResults';
import AuraSelect from '../[id]/components/AuraSelect';
import ResmiYaziMeta from './ResmiYaziMeta';
import {
  absoluteAssetUrl,
  buildProgramRowsFromGrid,
  formatDotDate,
  formatSchoolForPermission,
  newProgramRow,
  studentDisplayName,
  todayIso,
  unwrapApiPayload,
  type ProgramSatiri,
} from './belge-modal-utils';

export type { ProgramSatiri };

export interface OgrenciIzinBelgesiForm {
  izin_alinacak_kurum: string;
  sayi: string;
  konu: string;
  tc_kimlik_no: string;
  adi_soyadi: string;
  varsayilan_baslangic: string;
  varsayilan_bitis: string;
  program: ProgramSatiri[];
  belge_tarihi: string; // ISO YYYY-MM-DD
  kurs_muduru: string;
}

interface Props {
  student: OgrenciRow & { dogum_tarihi?: string };
  onClose: () => void;
}

const DEFAULT_KONU = 'Eğitim Programı Kapsamında İzin Talebi';
const DEFAULT_BASLANGIC = '17.00';
const DEFAULT_BITIS = '21.00';

const GUN_SECENEKLERI = [
  'Pazartesi',
  'Salı',
  'Çarşamba',
  'Perşembe',
  'Cuma',
  'Cumartesi',
  'Pazar',
] as const;

function defaultProgramRows(): ProgramSatiri[] {
  return GUN_SECENEKLERI.map((gun) => newProgramRow(gun, DEFAULT_BASLANGIC, DEFAULT_BITIS));
}

function saatAraligi(row: ProgramSatiri): string {
  if (!row.baslangic && !row.bitis) return '';
  return `${row.baslangic || '……'} – ${row.bitis || '……'}`;
}

export default function OgrenciIzinBelgesiModal({ student, onClose }: Props) {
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

  const [schoolAutoFilled, setSchoolAutoFilled] = useState(false);
  const [scheduleSource, setScheduleSource] = useState<{
    classroomId: number;
    classroomName: string;
    termId: number;
  } | null>(null);
  const [scheduleStatus, setScheduleStatus] = useState<'idle' | 'loaded' | 'empty' | 'loading'>('idle');

  const [form, setForm] = useState<OgrenciIzinBelgesiForm>({
    izin_alinacak_kurum: '',
    sayi: '',
    konu: DEFAULT_KONU,
    tc_kimlik_no: student.tc_kimlik_no || '',
    adi_soyadi: studentDisplayName(student),
    varsayilan_baslangic: DEFAULT_BASLANGIC,
    varsayilan_bitis: DEFAULT_BITIS,
    program: defaultProgramRows(),
    belge_tarihi: todayIso(),
    kurs_muduru: activeSube?.kurs_muduru || '',
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  const { contentRef, print } = useVectorPrint({
    title: 'Öğrenci İzin Belgesi',
    marginMm: '15mm 18mm',
    extraCss: `
      body {
        font-family: 'Times New Roman', Times, serif;
        font-size: 12pt;
        color: #000;
        line-height: 1.5;
      }
      .resmi-belge { max-width: 100%; }
      table { border-collapse: collapse; width: 100%; }
      th, td { border: 1px solid #000; padding: 6px 10px; text-align: left; }
      th { font-weight: 700; }
    `,
  });

  const loadScheduleRows = useCallback(async (classroomId: number, termId: number) => {
    setScheduleStatus('loading');
    try {
      const grid = await fetchClassScheduleGrid({ classroom_id: classroomId, term_id: termId });
      const rows = buildProgramRowsFromGrid(grid);
      if (rows.length > 0) {
        setForm((prev) => ({ ...prev, program: rows }));
        setScheduleStatus('loaded');
      } else {
        setScheduleStatus('empty');
      }
    } catch {
      setScheduleStatus('empty');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await apiGet<OgrenciDetay>(`/ogrenciler/api/${student.id}/`);
        if (!res.success) throw new Error(res.error || 'Öğrenci detayları alınamadı.');
        const detay = unwrapApiPayload<OgrenciDetay>(res);
        if (cancelled) return;

        const suggestedSchool = formatSchoolForPermission(detay.school_ad || detay.geldigi_okul);
        if (suggestedSchool) setSchoolAutoFilled(true);

        setForm((prev) => ({
          ...prev,
          tc_kimlik_no: detay.tc_kimlik_no || prev.tc_kimlik_no,
          adi_soyadi: studentDisplayName(detay) || prev.adi_soyadi,
          izin_alinacak_kurum: prev.izin_alinacak_kurum || suggestedSchool,
          kurs_muduru: activeSube?.kurs_muduru || prev.kurs_muduru,
        }));

        const sinif = detay.donem_sinif || detay.sinif;
        const termId = detay.aktif_donem?.id;
        if (sinif?.id && termId) {
          setScheduleSource({ classroomId: sinif.id, classroomName: sinif.ad, termId });
          await loadScheduleRows(sinif.id, termId);
        } else {
          setScheduleSource(null);
          setScheduleStatus('empty');
        }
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
  }, [student.id, activeSube?.kurs_muduru, loadScheduleRows, reloadTick]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const setField = <K extends keyof OgrenciIzinBelgesiForm>(key: K, value: OgrenciIzinBelgesiForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const updateProgramRow = (id: string, field: keyof Pick<ProgramSatiri, 'gun' | 'baslangic' | 'bitis'>, value: string) => {
    setForm((prev) => ({
      ...prev,
      program: prev.program.map((r) => (r.id === id ? { ...r, [field]: value } : r)),
    }));
  };

  const addProgramRow = () => {
    setForm((prev) => ({
      ...prev,
      program: [
        ...prev.program,
        newProgramRow('', prev.varsayilan_baslangic, prev.varsayilan_bitis),
      ],
    }));
  };

  const applyVarsayilanSaatler = () => {
    setForm((prev) => ({
      ...prev,
      program: prev.program.map((r) => ({
        ...r,
        baslangic: prev.varsayilan_baslangic,
        bitis: prev.varsayilan_bitis,
      })),
    }));
  };

  const removeProgramRow = (id: string) => {
    setForm((prev) => ({
      ...prev,
      program: prev.program.length <= 1 ? prev.program : prev.program.filter((r) => r.id !== id),
    }));
  };

  const handleOlustur = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.adi_soyadi.trim() || !form.izin_alinacak_kurum.trim()) return;
    if (!form.program.some((r) => r.gun.trim())) return;
    setPhase('preview');
  };

  const handlePrint = useCallback(async () => {
    setPdfBusy(true);
    try {
      await print();
    } finally {
      setPdfBusy(false);
    }
  }, [print]);

  const programTable = (rows: ProgramSatiri[]) => (
    <table style={{ width: '100%', marginTop: 8, marginBottom: 24, fontSize: '12pt' }}>
      <thead>
        <tr>
          <th style={{ border: '1px solid #000', padding: '6px 10px', width: '40%' }}>Gün</th>
          <th style={{ border: '1px solid #000', padding: '6px 10px' }}>Saat</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td style={{ border: '1px solid #000', padding: '6px 10px' }}>{row.gun || '\u00A0'}</td>
            <td style={{ border: '1px solid #000', padding: '6px 10px' }}>{saatAraligi(row) || '\u00A0'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  const belgeIcerik = (
    <div className="resmi-belge" style={{ fontFamily: "'Times New Roman', Times, serif", color: '#000' }}>
      <div style={{ textAlign: 'center', marginBottom: 20 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={absoluteAssetUrl(logoUrl)}
          alt="Kurum logosu"
          style={{ maxHeight: 64, maxWidth: 160, objectFit: 'contain', marginBottom: 12 }}
        />
        <div style={{ fontSize: '13pt', fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase' }}>
          {kurumResmiAd}
        </div>
      </div>

      <div style={{ marginBottom: 20 }}>
        <ResmiYaziMeta
          sayi={form.sayi}
          konu={form.konu}
          tarih={formatDotDate(form.belge_tarihi)}
          konuFallback={DEFAULT_KONU}
        />
        <div style={{ height: '4.8em' }} aria-hidden="true" />
        <div style={{ fontSize: '12pt', fontWeight: 700, textAlign: 'center', marginBottom: 24 }}>
          {form.izin_alinacak_kurum.trim().toLocaleUpperCase('tr-TR') || '………'}
        </div>
      </div>

      <p style={{ fontSize: '12pt', lineHeight: 1.8, textAlign: 'justify', marginBottom: 16 }}>
        Kurumumuz öğrencilerinden, T.C. Kimlik No:{' '}
        <strong>{form.tc_kimlik_no || '………………'}</strong> olan{' '}
        <strong>{form.adi_soyadi}</strong>, kurumumuzda yürütülen eğitim programına kayıtlı olup, aşağıda
        belirtilen gün ve saatlerde eğitim faaliyetlerine katılmaktadır.
      </p>
      <p style={{ fontSize: '12pt', lineHeight: 1.8, textAlign: 'justify', marginBottom: 8 }}>
        Öğrencimizin eğitim programına düzenli olarak katılım sağlayabilmesi amacıyla, belirtilen gün ve saatlerde
        kurumumuzda bulunmasına izin verilmesi hususunda;
      </p>
      <p style={{ fontSize: '12pt', lineHeight: 1.8, textAlign: 'justify', marginBottom: 8 }}>
        Bilgilerinizi ve gereğini arz ederiz.
      </p>

      {programTable(form.program.filter((r) => r.gun.trim()))}

      <div style={{ marginTop: 48, textAlign: 'right', paddingRight: 24 }}>
        <div style={{ fontSize: '12pt', fontWeight: 600, marginBottom: 8 }}>Kurs Müdürü</div>
        {form.kurs_muduru.trim() && <div style={{ fontSize: '12pt' }}>{form.kurs_muduru}</div>}
      </div>
    </div>
  );

  if (!mounted) return null;

  return createPortal(
    <div className="ogrenci-belge-overlay" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Öğrenci İzin Belgesi"
        className="ogrenci-belge-modal ogrenci-belge-modal--wide"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ogrenci-belge-modal-header">
          <div className="ogb-head-main">
            <span className="ogb-head-ico is-teal" aria-hidden="true">
              <CalendarCheck2 size={18} />
            </span>
            <div className="ogb-head-text">
              <h3>Öğrenci İzin Belgesi</h3>
              <div className="ogb-head-meta">
                <span>{form.adi_soyadi || studentDisplayName(student)}</span>
                {scheduleSource?.classroomName && (
                  <em className="ogb-meta-chip">{scheduleSource.classroomName}</em>
                )}
              </div>
            </div>
          </div>
          <button type="button" className="ogrenci-belge-close" onClick={onClose} aria-label="Kapat">
            <X size={16} />
          </button>
        </div>

        {loading ? (
          <div className="ogrenci-belge-loading">Öğrenci ve ders programı bilgileri yükleniyor…</div>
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
                <h4 className="ogb-section-title">Kurum ve Yazı Bilgileri</h4>
                <div className="ogrenci-belge-form-grid">
                  <div className="ogrenci-belge-form-full ogrenci-izin-veren-kurum">
                    <span className="ogrenci-belge-field-label">İzin Veren Kurum (Şube resmi adı)</span>
                    <div className="ogrenci-izin-veren-kurum-value">{kurumResmiAd}</div>
                  </div>

                  <label className="ogrenci-belge-form-full">
                    <span className="ogb-label-row">
                      <span>İzin Alınacak Kurum *</span>
                      {schoolAutoFilled && <em className="ogb-auto-chip">Kayıtlı okuldan alındı</em>}
                    </span>
                    <input
                      value={form.izin_alinacak_kurum}
                      onChange={(e) => {
                        setSchoolAutoFilled(false);
                        setField('izin_alinacak_kurum', e.target.value);
                      }}
                      placeholder="Örn. ABC Lisesi Okul Müdürlüğüne"
                      required
                    />
                  </label>

                  <label>
                    <span>Sayı</span>
                    <input
                      value={form.sayi}
                      onChange={(e) => setField('sayi', e.target.value)}
                      placeholder="Örn. 125/2026"
                    />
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
                    <input value={form.konu} onChange={(e) => setField('konu', e.target.value)} />
                  </label>
                </div>
              </section>

              <section className="ogb-section">
                <h4 className="ogb-section-title">Öğrenci ve Yetkili Bilgileri</h4>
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
                  <label className="ogrenci-belge-form-full">
                    <span>Kurs Müdürü</span>
                    <input value={form.kurs_muduru} onChange={(e) => setField('kurs_muduru', e.target.value)} placeholder="İmza yetkilisi adı" />
                  </label>
                </div>
              </section>

              <section className="ogb-section ogrenci-izin-program-editor">
                <div className="ogrenci-izin-program-header">
                  <div>
                    <h4 className="ogb-section-title" style={{ marginBottom: 0 }}>Eğitim Programı (Gün / Saat)</h4>
                    {scheduleStatus === 'loaded' && scheduleSource && (
                      <p className="ogb-schedule-hint is-ok">
                        <strong>{scheduleSource.classroomName}</strong> sınıf ders programından otomatik alındı.
                      </p>
                    )}
                    {scheduleStatus === 'empty' && (
                      <p className="ogb-schedule-hint">
                        {scheduleSource
                          ? `${scheduleSource.classroomName} için yerleştirilmiş ders programı bulunamadı; saatleri elle düzenleyebilirsiniz.`
                          : 'Öğrencinin aktif sınıf ders programı bulunamadı; saatleri elle düzenleyebilirsiniz.'}
                      </p>
                    )}
                  </div>
                  <div className="ogb-program-actions">
                    {scheduleSource && (
                      <button
                        type="button"
                        className="btn-modern btn-secondary btn-sm"
                        disabled={scheduleStatus === 'loading'}
                        onClick={() => void loadScheduleRows(scheduleSource.classroomId, scheduleSource.termId)}
                      >
                        <RefreshCw size={13} />
                        <span>Programdan yenile</span>
                      </button>
                    )}
                    <button type="button" className="btn-modern btn-secondary btn-sm" onClick={addProgramRow}>
                      <Plus size={14} />
                      <span>Satır Ekle</span>
                    </button>
                  </div>
                </div>

                <div className="ogrenci-izin-varsayilan-saat">
                  <label>
                    <span>Varsayılan Başlangıç</span>
                    <input
                      value={form.varsayilan_baslangic}
                      onChange={(e) => setField('varsayilan_baslangic', e.target.value)}
                      placeholder="17.00"
                    />
                  </label>
                  <label>
                    <span>Varsayılan Bitiş</span>
                    <input
                      value={form.varsayilan_bitis}
                      onChange={(e) => setField('varsayilan_bitis', e.target.value)}
                      placeholder="21.00"
                    />
                  </label>
                  <button
                    type="button"
                    className="btn-modern btn-secondary btn-sm ogrenci-izin-saat-uygula"
                    onClick={applyVarsayilanSaatler}
                  >
                    Tümüne uygula
                  </button>
                </div>

                <div className="ogrenci-izin-program-colhead">
                  <span>Gün</span>
                  <span>Başlangıç</span>
                  <span>Bitiş</span>
                  <span />
                </div>
                <div className="ogrenci-izin-program-rows">
                  {form.program.map((row) => (
                    <div key={row.id} className="ogrenci-izin-program-row">
                      <AuraSelect
                        ariaLabel="Gün seçin"
                        value={row.gun}
                        placeholder="Gün seçin"
                        options={[
                          { value: '', label: 'Gün seçin' },
                          ...GUN_SECENEKLERI.map((gun) => ({ value: gun, label: gun })),
                        ]}
                        onChange={(val) => updateProgramRow(row.id, 'gun', val)}
                      />
                      <input
                        value={row.baslangic}
                        onChange={(e) => updateProgramRow(row.id, 'baslangic', e.target.value)}
                        placeholder="17.00"
                      />
                      <input
                        value={row.bitis}
                        onChange={(e) => updateProgramRow(row.id, 'bitis', e.target.value)}
                        placeholder="21.00"
                      />
                      <button
                        type="button"
                        className="ogrenci-izin-program-remove"
                        onClick={() => removeProgramRow(row.id)}
                        disabled={form.program.length <= 1}
                        title="Satırı sil"
                        aria-label="Satırı sil"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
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
              <button type="button" className="btn-modern btn-secondary" onClick={handlePrint} disabled={pdfBusy}>
                {pdfBusy ? 'Hazırlanıyor…' : 'Yazdır'}
              </button>
              <button type="button" className="btn-modern btn-primary" onClick={handlePrint} disabled={pdfBusy}>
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
