'use client';

import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import AppDatePicker from '@/components/ui/AppDatePicker';
import PortalSelect from '@/components/ui/PortalSelect';
import {
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Copy,
  Download,
  Eye,
  FileText,
  Gem,
  type LucideIcon,
  Plus,
  Settings,
  Wallet,
  X,
} from 'lucide-react';
import SozlesmePdfPreview from './SozlesmePdfPreview';
import PersonelConfirmModal from '@/components/personel/PersonelConfirmModal';
import { formatTrIban, validateTrIbanClient } from './tr-iban';
import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useKurum } from '@/lib/contexts/KurumContext';
import {
  fetchSozlesme,
  fetchHelperData,
  createSozlesme,
  changeSozlesmeDurum,
  updateSozlesme,
  saveTaslak,
  downloadSozlesmePdf,
} from '../services/api';
import type {
  Sozlesme,
  SozlesmeFormData,
  HelperData,
  HelperPersonel,
  MaasPlaniSatiri,
  MesaiSaati,
  SozlesmeMadde,
  OzetMetrikleri,
  SozlesmeTuru,
  DersUcret,
  UcretTipi,
} from '../types';
import {
  SOZLESME_TURU_COLORS,
  DURUM_COLORS,
  DURUM_LABELS,
} from '../types';
import {
  deriveMonthDates,
  defaultMesaiSaatleri,
  normalizeIzinGunleri,
  deriveIzinFromMesai,
  syncMesaiWithIzin,
  findIzinMesaiMismatchDays,
  generateDefaultMaasPlani,
  GUN_ADLARI,
  fmtTL,
  fmtTLDec,
  fmtTarih,
  fmtAySuresi,
  formatCalismaGunu,
  parseCalismaGunu,
  toIsoDate,
  contractNetMaas,
} from '../lib/contractCalc';
import { useMaasPlaniChainFill } from '../hooks/useMaasPlaniChainFill';
import { useSozlesmeHesap } from '../hooks/useSozlesmeHesap';
import { useSozlesmeForm } from '../hooks/useSozlesmeForm';
import '../sozlesme-editor.css';

type EditorTab =
  | 'genel'
  | 'calisma-modeli'
  | 'maas-plani'
  | 'ders-ucreti'
  | 'calisma-duzeni'
  | 'mesai'
  | 'maddeler';

const TABS: {
  id: EditorTab;
  label: string;
  Icon: LucideIcon;
}[] = [
  { id: 'genel', label: 'Genel', Icon: ClipboardList },
  { id: 'calisma-modeli', label: 'Çalışma Modeli', Icon: Settings },
  { id: 'maas-plani', label: 'Maaş Planı', Icon: Wallet },
  { id: 'ders-ucreti', label: 'Ders Ücreti', Icon: Gem },
  { id: 'calisma-duzeni', label: 'Çalışma Düzeni', Icon: CalendarDays },
  { id: 'mesai', label: 'Mesai', Icon: Clock },
  { id: 'maddeler', label: 'Maddeler', Icon: FileText },
];

function todayIso(): string {
  return toIsoDate(new Date());
}

function defaultBitis(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return toIsoDate(d);
}

function HaftalikCalismaGunField({
  value,
  onChange,
}: {
  value: number;
  onChange: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? formatCalismaGunu(value);

  return (
    <div className="se-field">
      <label htmlFor="se-haftalik-gun">Haftalık Çalışma Günü</label>
      <input
        id="se-haftalik-gun"
        type="text"
        inputMode="decimal"
        className="se-input"
        value={shown === '—' ? '' : shown}
        onFocus={() => setDraft(shown === '—' ? '' : shown)}
        onChange={(e) => {
          const raw = e.target.value;
          setDraft(raw);
          const n = parseCalismaGunu(raw);
          if (n != null) onChange(n);
        }}
        onBlur={() => {
          const n = parseCalismaGunu(draft ?? '');
          if (n != null) onChange(n);
          setDraft(null);
        }}
      />
      <p className="se-hint">
        Yarım gün için 0,5 adım kullanın (ör. 2,5).
      </p>
    </div>
  );
}

function emptyForm(): SozlesmeFormData {
  const bas = todayIso();
  const bit = defaultBitis();
  return {
    personel_id: 0,
    sozlesme_turu: 'TAM_ZAMANLI',
    durum: 'TASLAK',
    baslangic_tarihi: bas,
    bitis_tarihi: bit,
    duzenlenme_tarihi: bas,
    brut_maas: 0,
    net_maas: 0,
    sgk_gun: 30,
    ders_ucreti_aktif: false,
    notlar: '',
    ders_ucretleri: [],
    ucret_donemleri: [],
    iban: '',
    iban_ad: '',
    iban_soyad: '',
    haftalik_calisma_gun_sayisi: 5,
    haftalik_izin_gunleri: [6, 7],
    ders_ucret_tipi: '',
    ders_birim_ucret: 0,
    maas_plani: generateDefaultMaasPlani(bas, bit, 0),
    mesai_saatleri: defaultMesaiSaatleri(),
    maddeler: [],
  };
}

function sozlesmeToForm(s: Sozlesme): SozlesmeFormData {
  const parts = (s.personel_ad || '').trim().split(/\s+/);
  const fallbackSoyad = parts.length > 1 ? parts[parts.length - 1] : '';
  const fallbackAd = parts.length > 1 ? parts.slice(0, -1).join(' ') : (parts[0] || '');
  return {
    personel_id: s.personel_id,
    auto_save_rev: s.auto_save_rev ?? 0,
    sozlesme_turu: s.sozlesme_turu,
    durum: s.durum,
    baslangic_tarihi: s.baslangic_tarihi,
    bitis_tarihi: s.bitis_tarihi,
    duzenlenme_tarihi: s.duzenlenme_tarihi || s.baslangic_tarihi,
    brut_maas: s.brut_maas,
    net_maas: s.net_maas,
    sgk_gun: s.sgk_gun,
    ders_ucreti_aktif: s.ders_ucreti_aktif,
    notlar: s.notlar,
    ders_ucretleri: s.ders_ucretleri || [],
    ucret_donemleri: s.ucret_donemleri || [],
    iban: formatTrIban(s.personel_iban || ''),
    iban_ad: (s.personel_iban_ad || fallbackAd).trim(),
    iban_soyad: (s.personel_iban_soyad || fallbackSoyad).trim(),
    sube_id: s.sube_id,
    gorevlendirme_id: s.gorevlendirme_id,
    personel_no_snapshot: s.personel_no_snapshot,
    brans_snapshot: s.brans_snapshot,
    gorev_snapshot: s.gorev_snapshot,
    departman_snapshot: s.departman_snapshot,
    haftalik_calisma_gun_sayisi: s.haftalik_calisma_gun_sayisi ?? 5,
    haftalik_izin_gunleri: s.haftalik_izin_gunleri ?? (
      s.mesai_saatleri?.length ? deriveIzinFromMesai(s.mesai_saatleri) : [6, 7]
    ),
    ders_ucret_tipi: s.ders_ucret_tipi || '',
    ders_birim_ucret: s.ders_birim_ucret ?? 0,
    maas_plani: s.maas_plani?.length
      ? s.maas_plani
      : generateDefaultMaasPlani(s.baslangic_tarihi, s.bitis_tarihi, s.net_maas || s.brut_maas),
    mesai_saatleri: s.mesai_saatleri?.length ? s.mesai_saatleri : defaultMesaiSaatleri(),
    maddeler: s.maddeler || [],
  };
}

/* ═══ Özet Paneli ═══ */
function SozlesmeOzetiPanel({
  ozet,
  dersUcretli,
}: {
  ozet: OzetMetrikleri;
  dersUcretli: boolean;
}) {
  return (
    <div className="sozlesme-editor__ozet-panel">
      <div className="sozlesme-editor__ozet-header">
        <h3>Sözleşme Özeti</h3>
        <p>Canlı hesaplama</p>
      </div>
      <div className="sozlesme-editor__ozet-body">
        {!dersUcretli && (
          <div className="sozlesme-editor__ozet-row">
            <span className="sozlesme-editor__ozet-label">Toplam Net Maaş</span>
            <span className="sozlesme-editor__ozet-value">{fmtTL(ozet.toplam_maas)}</span>
          </div>
        )}
        <div className="sozlesme-editor__ozet-row">
          <span className="sozlesme-editor__ozet-label">Çalışma Süresi</span>
          <span className="sozlesme-editor__ozet-value">{fmtAySuresi(ozet.toplam_calisma_suresi_ay)}</span>
        </div>
        {!dersUcretli && (
          <>
            <div className="sozlesme-editor__ozet-row">
              <span className="sozlesme-editor__ozet-label">Haftalık Saat</span>
              <span className="sozlesme-editor__ozet-value">{ozet.haftalik_calisma_saati.toFixed(1)} saat</span>
            </div>
            <div className="sozlesme-editor__ozet-row">
              <span className="sozlesme-editor__ozet-label">Günlük Ücret</span>
              <span className="sozlesme-editor__ozet-value">{fmtTLDec(ozet.gunluk_ucret)}</span>
            </div>
            <div className="sozlesme-editor__ozet-row">
              <span className="sozlesme-editor__ozet-label">Plan dönemi ortalaması</span>
              <span className="sozlesme-editor__ozet-value">{fmtTL(ozet.tahmini_aylik_maliyet)}</span>
            </div>
          </>
        )}
        {ozet.ders_ucreti > 0 && (
          <div className="sozlesme-editor__ozet-row">
            <span className="sozlesme-editor__ozet-label">Ders Ücreti</span>
            <span className="sozlesme-editor__ozet-value">{fmtTLDec(ozet.ders_ucreti)}</span>
          </div>
        )}
        {ozet.sgk_gun > 0 && (
          <div className="sozlesme-editor__ozet-row">
            <span className="sozlesme-editor__ozet-label">SGK Gün</span>
            <span className="sozlesme-editor__ozet-value">{ozet.sgk_gun}</span>
          </div>
        )}
        {ozet.kalan_gun > 0 && (
          <div className="sozlesme-editor__ozet-row">
            <span className="sozlesme-editor__ozet-label">Kalan Gün</span>
            <span className="sozlesme-editor__ozet-value">{ozet.kalan_gun} gün</span>
          </div>
        )}
        {!dersUcretli && (
          <div className="sozlesme-editor__ozet-highlight">
            <div className="sozlesme-editor__ozet-row">
              <span className="sozlesme-editor__ozet-label">Toplam Net Bedel</span>
              <span className="sozlesme-editor__ozet-value">{fmtTL(ozet.toplam_maas)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══ Maaş Planı Grid ═══ */
function MaasPlaniGrid({
  rows,
  contractStart,
  onChange,
}: {
  rows: MaasPlaniSatiri[];
  contractStart: string;
  onChange: (rows: MaasPlaniSatiri[]) => void;
}) {
  const { applyChainFill } = useMaasPlaniChainFill();

  const updateRow = (idx: number, field: keyof MaasPlaniSatiri, val: string | number) => {
    const next = rows.map((r, i) => (i === idx ? { ...r, [field]: val } : r));
    if (field === 'maas') {
      onChange(applyChainFill(next, idx, 'maas'));
    } else if (field === 'baslangic_tarihi' || field === 'bitis_tarihi') {
      onChange(deriveMonthDates(next, contractStart));
    } else {
      onChange(deriveMonthDates(next, contractStart));
    }
  };

  const addRow = () => {
    const last = rows[rows.length - 1];
    const newRow: MaasPlaniSatiri = {
      sira_no: rows.length + 1,
      baslangic_tarihi: '',
      bitis_tarihi: '',
      calisilan_gun: 0,
      maas: last?.maas ?? 0,
      aciklama: '',
    };
    onChange(deriveMonthDates([...rows, newRow], contractStart));
  };

  const removeRow = (idx: number) => {
    if (rows.length <= 1) return;
    const next = rows.filter((_, i) => i !== idx).map((r, i) => ({ ...r, sira_no: i + 1 }));
    onChange(deriveMonthDates(next, contractStart));
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <span className="se-hint" style={{ margin: 0, fontSize: 12 }}>
          Maaş değişikliği sonraki aylara kopyalanır. Son ay kısmi ise bitiş tarihini kısaltın (ör. 15 gün).
        </span>
        <button type="button" className="se-btn se-btn-secondary se-btn-sm" onClick={addRow}>
          <Plus size={14} aria-hidden /> Ay Ekle
        </button>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="se-maas-grid">
          <thead>
            <tr>
              <th>Ay</th>
              <th>Başlangıç</th>
              <th>Bitiş</th>
              <th>Gün</th>
              <th>Net Maaş (₺)</th>
              <th>Açıklama</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr key={idx}>
                <td>{row.sira_no}</td>
                <td style={{ minWidth: 142 }}>
                  <AppDatePicker
                    size="small"
                    allowClear={false}
                    ariaLabel={`${row.sira_no}. ay başlangıç tarihi`}
                    value={(row.baslangic_tarihi || '').slice(0, 10)}
                    onChange={(iso) => updateRow(idx, 'baslangic_tarihi', iso)}
                  />
                </td>
                <td style={{ minWidth: 142 }}>
                  <AppDatePicker
                    size="small"
                    allowClear={false}
                    ariaLabel={`${row.sira_no}. ay bitiş tarihi`}
                    value={(row.bitis_tarihi || '').slice(0, 10)}
                    onChange={(iso) => updateRow(idx, 'bitis_tarihi', iso)}
                  />
                </td>
                <td style={{ textAlign: 'center', fontWeight: 600 }}>{row.calisilan_gun}</td>
                <td>
                  <input
                    type="number"
                    step="0.01"
                    className="se-input"
                    aria-label={`${row.sira_no}. ay net maaş`}
                    value={row.maas || ''}
                    onChange={(e) => updateRow(idx, 'maas', parseFloat(e.target.value) || 0)}
                  />
                </td>
                <td>
                  <input
                    type="text"
                    className="se-input"
                    aria-label={`${row.sira_no}. ay açıklama`}
                    value={row.aciklama}
                    onChange={(e) => updateRow(idx, 'aciklama', e.target.value)}
                    placeholder="Opsiyonel"
                  />
                </td>
                <td>
                  {rows.length > 1 && (
                    <button
                      type="button"
                      className="se-btn se-btn-ghost se-btn-sm"
                      onClick={() => removeRow(idx)}
                      title="Satırı sil"
                      aria-label={`${row.sira_no}. ay satırını sil`}
                    >
                      <X size={14} aria-hidden />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ═══ Mesai Hafta Grid ═══ */
function MesaiHaftaGrid({
  rows,
  onChange,
}: {
  rows: MesaiSaati[];
  onChange: (rows: MesaiSaati[]) => void;
}) {
  const updateRow = (idx: number, field: keyof MesaiSaati, val: string | number | boolean | null) => {
    const next = rows.map((r, i) => (i === idx ? { ...r, [field]: val } : r));
    onChange(next);
  };

  const copyToAll = () => {
    const source = rows.find((r) => r.aktif && r.baslangic && r.bitis);
    if (!source) return;
    onChange(
      rows.map((r) =>
        r.aktif
          ? { ...r, baslangic: source.baslangic, bitis: source.bitis, mola_dakika: source.mola_dakika }
          : r,
      ),
    );
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
        <button type="button" className="se-btn se-btn-secondary se-btn-sm" onClick={copyToAll}>
          <Copy size={14} aria-hidden /> Aktif günlere kopyala
        </button>
      </div>
      <div className="se-mesai-grid">
        {rows.map((row, idx) => (
          <div key={row.gun} className={`se-mesai-row${row.aktif ? '' : ' is-off'}`}>
            <div className="se-mesai-day">
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={row.aktif}
                  onChange={(e) => updateRow(idx, 'aktif', e.target.checked)}
                />
                {GUN_ADLARI[row.gun]}
              </label>
            </div>
            <input
              type="time"
              className="se-input"
              aria-label={`${GUN_ADLARI[row.gun]} başlangıç saati`}
              value={row.baslangic || ''}
              disabled={!row.aktif}
              onChange={(e) => updateRow(idx, 'baslangic', e.target.value || null)}
            />
            <input
              type="time"
              className="se-input"
              aria-label={`${GUN_ADLARI[row.gun]} bitiş saati`}
              value={row.bitis || ''}
              disabled={!row.aktif}
              onChange={(e) => updateRow(idx, 'bitis', e.target.value || null)}
            />
            <input
              type="number"
              min={0}
              className="se-input"
              aria-label={`${GUN_ADLARI[row.gun]} mola dakikası`}
              value={row.mola_dakika}
              disabled={!row.aktif}
              onChange={(e) => updateRow(idx, 'mola_dakika', parseInt(e.target.value, 10) || 0)}
              title="Mola (dk)"
            />
            <span className="se-hint" style={{ margin: 0 }}>dk mola</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ═══ Maddeler Listesi ═══ */
function MaddelerList({
  maddeler,
  onChange,
}: {
  maddeler: SozlesmeMadde[];
  onChange: (maddeler: SozlesmeMadde[]) => void;
}) {
  const addMadde = () => {
    onChange([...maddeler, { sira: maddeler.length + 1, metin: '' }]);
  };

  const updateMadde = (idx: number, metin: string) => {
    onChange(maddeler.map((m, i) => (i === idx ? { ...m, metin } : m)));
  };

  const removeMadde = (idx: number) => {
    onChange(
      maddeler
        .filter((_, i) => i !== idx)
        .map((m, i) => ({ ...m, sira: i + 1 })),
    );
  };

  const moveMadde = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= maddeler.length) return;
    const next = [...maddeler];
    [next[idx], next[target]] = [next[target], next[idx]];
    onChange(next.map((m, i) => ({ ...m, sira: i + 1 })));
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
        <button type="button" className="se-btn se-btn-secondary se-btn-sm" onClick={addMadde}>
          <Plus size={14} aria-hidden /> Madde Ekle
        </button>
      </div>
      {maddeler.length === 0 ? (
        <p style={{ textAlign: 'center', color: '#94a3b8', fontSize: 13, padding: 24 }}>
          Henüz sözleşme maddesi eklenmedi.
        </p>
      ) : (
        maddeler.map((madde, idx) => (
          <div key={idx} className="se-madde-item">
            <div className="se-madde-order">
              <button
                type="button"
                className="se-btn se-btn-ghost se-btn-sm"
                disabled={idx === 0}
                onClick={() => moveMadde(idx, -1)}
                title="Yukarı"
                aria-label={`${madde.sira}. maddeyi yukarı taşı`}
              >
                <ChevronUp size={14} aria-hidden />
              </button>
              <button
                type="button"
                className="se-btn se-btn-ghost se-btn-sm"
                disabled={idx === maddeler.length - 1}
                onClick={() => moveMadde(idx, 1)}
                title="Aşağı"
                aria-label={`${madde.sira}. maddeyi aşağı taşı`}
              >
                <ChevronDown size={14} aria-hidden />
              </button>
            </div>
            <span className="se-madde-num">{madde.sira}.</span>
            <textarea
              className="se-textarea"
              aria-label={`${madde.sira}. sözleşme maddesi metni`}
              style={{ flex: 1, minHeight: 64 }}
              value={madde.metin}
              onChange={(e) => updateMadde(idx, e.target.value)}
              placeholder="Sözleşme maddesi metni..."
            />
            <button
              type="button"
              className="se-btn se-btn-danger se-btn-sm"
              onClick={() => removeMadde(idx)}
              title="Sil"
              aria-label={`${madde.sira}. maddeyi sil`}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        ))
      )}
    </div>
  );
}

/* ═══ Ana Editör ═══ */
export interface SozlesmeEditorClientProps {
  mode: 'create' | 'edit';
  sozlesmeId?: number;
}

export default function SozlesmeEditorClient({ mode, sozlesmeId }: SozlesmeEditorClientProps) {
  const router = useRouter();
  const isEdit = mode === 'edit';
  const { activeSube, activeEgitimYili, initialized } = useKurum();

  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [helper, setHelper] = useState<HelperData | null>(null);
  const [sozlesme, setSozlesme] = useState<Sozlesme | null>(null);
  const [form, setForm] = useState<SozlesmeFormData>(emptyForm);
  const [activeTab, setActiveTab] = useState<EditorTab>('genel');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [serverOzet, setServerOzet] = useState<OzetMetrikleri | null>(null);
  const [crossSubeConfirm, setCrossSubeConfirm] = useState<{ open: boolean; asTaslak: boolean }>({ open: false, asTaslak: false });

  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3500);
  };

  const buildPayload = useCallback((durum?: string): SozlesmeFormData => {
    const dersUcretli = form.sozlesme_turu === 'DERS_UCRETLI';
    const dersAktif = dersUcretli || form.sozlesme_turu === 'KARMA';
    const nominalMaas = contractNetMaas(form);
    // Düzenlemede kayıtlı brüt/net korunur. Planın en uzun ayına yazmak,
    // onaylı bordrosu olan sözleşmede IBAN kaydını maaş değişikliği sanır.
    const netMaas = isEdit ? form.net_maas : (dersUcretli ? 0 : nominalMaas);
    const brutMaas = isEdit ? form.brut_maas : (dersUcretli ? 0 : nominalMaas);
    return {
      ...form,
      durum: (durum || form.durum || 'TASLAK') as SozlesmeFormData['durum'],
      ders_ucreti_aktif: dersAktif,
      ders_ucretleri: dersAktif ? form.ders_ucretleri : [],
      maas_plani: dersUcretli ? [] : form.maas_plani,
      mesai_saatleri: dersUcretli ? [] : form.mesai_saatleri,
      net_maas: dersUcretli && !isEdit ? 0 : netMaas,
      brut_maas: dersUcretli && !isEdit ? 0 : brutMaas,
    };
  }, [form, isEdit]);

  const { setDirty, markClean, dirty, saveState, saveError, retrySave } = useSozlesmeForm(form, {
    isEdit: isEdit && form.durum === 'TASLAK',
    sozlesmeId,
    buildPayload,
    onRevision: (revision) => {
      setForm((prev) => (
        prev.auto_save_rev === revision ? prev : { ...prev, auto_save_rev: revision }
      ));
    },
  });

  const patchForm = useCallback((patch: Partial<SozlesmeFormData>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  }, [setDirty]);

  const { ozet } = useSozlesmeHesap(
    {
      maas_plani: form.maas_plani || [],
      mesai_saatleri: form.mesai_saatleri || [],
      ders_birim_ucret: form.ders_birim_ucret ?? 0,
      ders_ucret_tipi: form.ders_ucret_tipi ?? '',
      sgk_gun: form.sgk_gun,
      haftalik_calisma_gun_sayisi: form.haftalik_calisma_gun_sayisi ?? 5,
      baslangic_tarihi: form.baslangic_tarihi,
      bitis_tarihi: form.bitis_tarihi,
    },
    serverOzet,
  );

  useEffect(() => {
    if (!initialized || !activeSube?.id) {
      setLoading(false);
      return;
    }
    if (dirty && sozlesme) {
      showToast('error', 'Kaydedilmemiş değişiklikler varken şube veya eğitim yılı değiştirilemez.');
      return;
    }
    (async () => {
      setLoading(isEdit);
      try {
        const hRes = await fetchHelperData(isEdit && sozlesmeId ? sozlesmeId : undefined);
        if (hRes.success && hRes.data) setHelper(hRes.data);

        if (isEdit && sozlesmeId) {
          const sRes = await fetchSozlesme(sozlesmeId);
          if (sRes.success && sRes.data) {
            setSozlesme(sRes.data);
            const loaded = sozlesmeToForm(sRes.data);
            setForm(loaded);
            markClean(loaded, 'idle');
            if (sRes.data.ozet) setServerOzet(sRes.data.ozet);
          } else {
            showToast('error', sRes.error || 'Sözleşme yüklenemedi.');
          }
        }
      } finally {
        setLoading(false);
      }
    })();
  // dirty/sozlesme intentionally read as a guard; adding them would refetch after each edit.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, sozlesmeId, markClean, initialized, activeSube?.id, activeEgitimYili?.id]);

  const selectedPersonel = helper?.personeller.find((p) => p.id === form.personel_id);
  const personelAd = sozlesme?.personel_ad || selectedPersonel?.tam_ad || 'Yeni Sözleşme';
  const personelFoto = sozlesme?.personel_foto || selectedPersonel?.fotograf || null;
  const crossSubeUyari = !isEdit ? selectedPersonel?.uyari || null : null;

  const isDersUcretli = form.sozlesme_turu === 'DERS_UCRETLI';
  const showDersUcreti = isDersUcretli || form.sozlesme_turu === 'KARMA';

  useEffect(() => {
    if (isDersUcretli && (activeTab === 'maas-plani' || activeTab === 'mesai')) {
      setActiveTab('ders-ucreti');
    }
  }, [isDersUcretli, activeTab]);

  const handlePersonelChange = (personelId: number) => {
    const p = helper?.personeller.find((x) => x.id === personelId);
    const currentSubeId = activeSube?.id ?? helper?.sube_id;
    const g =
      helper?.gorevlendirmeler?.find(
        (x) => x.personel_id === personelId && (!currentSubeId || x.sube_id === currentSubeId),
      ) || helper?.gorevlendirmeler?.find((x) => x.personel_id === personelId);
    patchForm({
      personel_id: personelId,
      personel_no_snapshot: p?.personel_no || '',
      iban: formatTrIban(p?.iban || ''),
      iban_ad: (p?.iban_ad || p?.ad || '').trim(),
      iban_soyad: (p?.iban_soyad || p?.soyad || '').trim(),
      sube_id: currentSubeId ?? g?.sube_id ?? p?.sube_id ?? null,
      gorevlendirme_id: g?.id ?? null,
      brans_snapshot: g?.brans_ad || '',
      gorev_snapshot: g?.gorev_ad || '',
      departman_snapshot: g?.sube_ad || activeSube?.ad || '',
    });
  };

  const handleTarihChange = (field: 'baslangic_tarihi' | 'bitis_tarihi', val: string) => {
    const bas = field === 'baslangic_tarihi' ? val : form.baslangic_tarihi;
    const bit = field === 'bitis_tarihi' ? val : form.bitis_tarihi;
    const firstMaas = contractNetMaas(form);
    const existing = form.maas_plani || [];
    const resized = generateDefaultMaasPlani(bas, bit, firstMaas).map((row, index) => ({
      ...row,
      maas: existing[index]?.maas ?? row.maas,
      aciklama: existing[index]?.aciklama ?? row.aciklama,
    }));
    patchForm({
      [field]: val,
      maas_plani: resized,
    });
  };

  const handleSave = async (asTaslak = false, skipCrossSubeConfirm = false) => {
    if (!form.personel_id) {
      showToast('error', 'Personel seçimi zorunludur.');
      setActiveTab('genel');
      return;
    }
    if (!form.baslangic_tarihi || !form.bitis_tarihi) {
      showToast('error', 'Başlangıç ve bitiş tarihleri zorunludur.');
      setActiveTab('genel');
      return;
    }
    if (form.baslangic_tarihi > form.bitis_tarihi) {
      showToast('error', 'Bitiş tarihi başlangıç tarihinden önce olamaz.');
      setActiveTab('genel');
      return;
    }
    const ibanError = validateTrIbanClient(form.iban || '');
    if (ibanError) {
      showToast('error', ibanError);
      setActiveTab('genel');
      return;
    }

    if (!isEdit && crossSubeUyari && !skipCrossSubeConfirm) {
      setCrossSubeConfirm({ open: true, asTaslak });
      return;
    }

    setSaving(true);
    const targetStatus = isEdit ? form.durum : 'TASLAK';
    const payload = buildPayload(targetStatus);
    if (activeSube?.id) {
      payload.sube_id = activeSube.id;
    }

    try {
      let res;
      if (isEdit && sozlesmeId) {
        res = asTaslak
          ? await saveTaslak(sozlesmeId, payload)
          : await updateSozlesme(sozlesmeId, payload);
      } else {
        res = await createSozlesme(payload);
      }

      if (res.success && res.data) {
        const id = res.data.id;
        markClean(payload);
        if (!isEdit && !asTaslak) {
          try {
            const activation = await changeSozlesmeDurum(id, 'AKTIF');
            if (!activation.success) {
              router.push(`/admin/personel/sozlesmeler/${id}?aktivasyon=1`);
              return;
            }
          } catch {
            router.push(`/admin/personel/sozlesmeler/${id}?aktivasyon=1`);
            return;
          }
        }
        showToast('success', isEdit ? 'Sözleşme güncellendi.' : 'Sözleşme oluşturuldu.');
        router.push(`/admin/personel/sozlesmeler/${id}`);
      } else {
        showToast('error', res.error || 'Kayıt başarısız.');
      }
    } catch {
      showToast('error', 'Sunucu hatası.');
    } finally {
      setSaving(false);
    }
  };

  const [previewId, setPreviewId] = useState<number | null>(null);
  const handlePdfPreview = () => {
    if (sozlesmeId) setPreviewId(sozlesmeId);
    else showToast('error', 'Önce sözleşmeyi kaydedin.');
  };

  const handlePdfDownload = async () => {
    if (!sozlesmeId) {
      showToast('error', 'Önce sözleşmeyi kaydedin.');
      return;
    }
    const res = await downloadSozlesmePdf(sozlesmeId);
    if (!res.success) showToast('error', res.error || 'PDF indirilemedi.');
  };

  const addDersUcret = () => {
    const row: DersUcret = {
      brans_id: null,
      ucret_tipi: 'DERS_BASI' as UcretTipi,
      birim_ucret: 0,
      haftalik_saat: 0,
      min_saat: null,
      max_saat: null,
      notlar: '',
    };
    patchForm({ ders_ucretleri: [...form.ders_ucretleri, row] });
  };

  const updateDersUcret = (idx: number, field: string, val: unknown) => {
    const arr = [...form.ders_ucretleri];
    (arr[idx] as unknown as Record<string, unknown>)[field] = val;
    patchForm({ ders_ucretleri: arr });
  };

  const toggleIzinGunu = (gun: number) => {
    const current = normalizeIzinGunleri(form.haftalik_izin_gunleri);
    const next = current.includes(gun)
      ? current.filter((g) => g !== gun)
      : [...current, gun].sort((a, b) => a - b);
    patchForm({
      haftalik_izin_gunleri: next,
      mesai_saatleri: syncMesaiWithIzin(form.mesai_saatleri, next),
    });
  };

  const handleMesaiChange = (rows: MesaiSaati[]) => {
    patchForm({
      mesai_saatleri: rows,
      haftalik_izin_gunleri: deriveIzinFromMesai(rows),
    });
  };

  const izinMesaiMismatchDays =
    form.sozlesme_turu === 'DERS_UCRETLI'
      ? []
      : findIzinMesaiMismatchDays(form.haftalik_izin_gunleri, form.mesai_saatleri);

  const applyIzinToMesai = () => {
    const nextIzin = normalizeIzinGunleri(form.haftalik_izin_gunleri);
    patchForm({
      haftalik_izin_gunleri: nextIzin,
      mesai_saatleri: syncMesaiWithIzin(form.mesai_saatleri, nextIzin),
    });
  };

  const applyMesaiToIzin = () => {
    patchForm({
      haftalik_izin_gunleri: deriveIzinFromMesai(form.mesai_saatleri),
    });
  };

  const renderIzinMesaiMismatchBanner = () => {
    if (!izinMesaiMismatchDays.length) return null;
    const labels = izinMesaiMismatchDays.map((g) => GUN_ADLARI[g]).join(', ');
    return (
      <div className="se-warn-banner" role="alert" style={{ marginBottom: 14 }}>
        <strong>İzin günleri ve mesai saatleri çelişiyor:</strong> {labels}.
        Bordro ve özel ders ücret hesabında <strong>mesai saatleri</strong> esas alınır.
        <div className="se-warn-banner__actions">
          <button type="button" className="se-btn se-btn-secondary se-btn-sm" onClick={applyIzinToMesai}>
            İzin günlerini esas al (mesaiyi kapat)
          </button>
          <button type="button" className="se-btn se-btn-secondary se-btn-sm" onClick={applyMesaiToIzin}>
            Mesai saatlerini esas al (izni güncelle)
          </button>
        </div>
      </div>
    );
  };

  if (loading) {
    return <PageLoadingCard label="Sözleşme düzenleyici yükleniyor…" />;
  }

  return (
    <div className="sozlesme-editor">
      {previewId !== null && <SozlesmePdfPreview key={previewId} id={previewId} onClose={() => setPreviewId(null)} />}
      {toast && (
        <div className={`se-toast se-toast--${toast.type}`}>{toast.msg}</div>
      )}

      {isEdit && <div role="status" aria-live="polite" className="se-save-state">
        {saveState === 'saving' ? 'Kaydediliyor…' : saveState === 'error' ? saveError : dirty ? 'Kaydedilmemiş değişiklikler var.' : saveState === 'saved' ? 'Değişiklikler kaydedildi.' : ''}
        {saveState === 'error' && <button type="button" onClick={retrySave}>Tekrar dene</button>}
      </div>}
      {/* Header */}
      <header className="sozlesme-editor__header">
        <div className="sozlesme-editor__header-left">
          {personelFoto ? (
            <img src={personelFoto} alt="" className="sozlesme-editor__avatar" />
          ) : (
            <div className="sozlesme-editor__avatar-fallback">
              {personelAd.charAt(0)}
            </div>
          )}
          <div className="sozlesme-editor__title-block">
            <h1>{isEdit ? 'Sözleşme Düzenle' : 'Yeni Sözleşme'}</h1>
            <p>{personelAd}{sozlesme?.sozlesme_no ? ` · ${sozlesme.sozlesme_no}` : ''}</p>
            <div className="sozlesme-editor__badges">
              <span
                className="sozlesme-editor__badge"
                style={{ backgroundColor: SOZLESME_TURU_COLORS[form.sozlesme_turu] }}
              >
                {helper?.sozlesme_turleri.find((t) => t.value === form.sozlesme_turu)?.label || form.sozlesme_turu}
              </span>
              <span
                className="sozlesme-editor__badge"
                style={{ backgroundColor: DURUM_COLORS[form.durum || 'TASLAK'] || '#6b7280' }}
              >
                {DURUM_LABELS[form.durum || 'TASLAK'] || form.durum}
              </span>
            </div>
          </div>
        </div>
        <div className="sozlesme-editor__header-actions">
          <button
            type="button"
            className="se-btn se-btn-secondary"
            onClick={() => router.push('/admin/personel/sozlesmeler')}
          >
            <ArrowLeft size={15} aria-hidden /> Listeye Dön
          </button>
          {isEdit && (
            <>
              <button type="button" className="se-btn se-btn-secondary" onClick={handlePdfPreview}>
                <Eye size={15} aria-hidden /> Önizle
              </button>
              <button type="button" className="se-btn se-btn-secondary" onClick={handlePdfDownload}>
                <Download size={15} aria-hidden /> PDF
              </button>
            </>
          )}
          {(!isEdit || form.durum === 'TASLAK') && (
            <button
              type="button"
              className="se-btn se-btn-ghost"
              disabled={saving || saveState === 'saving'}
              onClick={() => handleSave(true)}
            >
              Taslak kaydet
            </button>
          )}
          <button
            type="button"
            className="se-btn se-btn-primary"
            disabled={saving || saveState === 'saving'}
            onClick={() => handleSave(false)}
          >
            {saving ? 'Kaydediliyor…' : isEdit ? 'Kaydet' : 'Kaydet ve aktifleştir'}
          </button>
        </div>
      </header>

      <div className="sozlesme-editor__body">
        {/* Main column */}
        <div className="sozlesme-editor__main-col">
          <nav className="sozlesme-editor__tabs">
            {TABS.map((tab) => {
              const passive = isDersUcretli && (tab.id === 'maas-plani' || tab.id === 'mesai');
              const Icon = tab.Icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={`sozlesme-editor__tab-btn${activeTab === tab.id ? ' is-active' : ''}`}
                  disabled={passive}
                  title={passive ? 'Ders ücretli sözleşmede kullanılmaz' : undefined}
                  onClick={() => {
                    if (!passive) setActiveTab(tab.id);
                  }}
                >
                  <Icon size={15} aria-hidden />
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="sozlesme-editor__content">
            {/* Genel */}
            {activeTab === 'genel' && (
              <div className="sozlesme-editor__section">
                <h2 className="sozlesme-editor__section-title">
                  <ClipboardList size={16} aria-hidden /> Genel Bilgiler
                </h2>
                <div className="se-field">
                  <label htmlFor="se-personel">Personel *</label>
                  {activeSube && !isEdit && (
                    <div className="se-info-banner">
                      Şube: <strong>{activeSube.ad}</strong> — yalnızca bu şubede görevli personeller listelenir.
                    </div>
                  )}
                  <PortalSelect
                    id="se-personel"
                    ariaLabel="Personel *"
                    fullWidth
                    searchable
                    disabled={isEdit}
                    value={form.personel_id || ''}
                    placeholder="Seçiniz..."
                    onChange={(val) => handlePersonelChange(Number(val))}
                    options={[
                      { value: '', label: 'Seçiniz...' },
                      ...(helper?.personeller.map((p: HelperPersonel) => ({
                        value: p.id,
                        label: p.uyari
                          ? `⚠ ${p.tam_ad} — ${p.diger_sube_sozlesme?.sube_ad || 'diğer şube'} sözleşmesi var`
                          : p.tam_ad,
                      })) || []),
                    ]}
                  />
                  {crossSubeUyari && (
                    <div className="se-warn-banner">
                      {crossSubeUyari} Bu şubede de sözleşme oluşturabilirsiniz; kayıt sırasında onay istenecektir.
                    </div>
                  )}
                </div>

                <div className="se-iban-card">
                  <div className="se-iban-card__title">
                    Banka / IBAN Bilgileri
                  </div>
                  <div className="se-iban-card__sub">
                    Hesap sahibi varsayılan olarak seçilen personeldir; farklı birine ait IBAN kullanılacaksa adı ve soyadı değiştirebilirsiniz.
                  </div>
                  <div className="se-field" style={{ marginBottom: 10 }}>
                    <label htmlFor="se-iban">IBAN</label>
                    <input
                      id="se-iban"
                      className="se-input"
                      style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', letterSpacing: '0.03em' }}
                      value={form.iban || ''}
                      maxLength={32}
                      onChange={(e) => patchForm({ iban: formatTrIban(e.target.value) })}
                      placeholder="TR00 0000 0000 0000 0000 0000 00"
                    />
                    {form.iban && validateTrIbanClient(form.iban) && (
                      <div className="se-iban-error">
                        {validateTrIbanClient(form.iban)}
                      </div>
                    )}
                  </div>
                  <div className="se-grid-2">
                    <div className="se-field" style={{ marginBottom: 0 }}>
                      <label htmlFor="se-iban-ad">IBAN Sahibi Adı</label>
                      <input
                        id="se-iban-ad"
                        className="se-input"
                        value={form.iban_ad || ''}
                        onChange={(e) => patchForm({ iban_ad: e.target.value })}
                        placeholder={selectedPersonel?.ad || 'Personel adı'}
                      />
                    </div>
                    <div className="se-field" style={{ marginBottom: 0 }}>
                      <label htmlFor="se-iban-soyad">IBAN Sahibi Soyadı</label>
                      <input
                        id="se-iban-soyad"
                        className="se-input"
                        value={form.iban_soyad || ''}
                        onChange={(e) => patchForm({ iban_soyad: e.target.value })}
                        placeholder={selectedPersonel?.soyad || 'Personel soyadı'}
                      />
                    </div>
                  </div>
                </div>
                <div className="se-grid-2">
                  <div className="se-field">
                    <label htmlFor="se-tur">Sözleşme Türü *</label>
                    <PortalSelect
                      id="se-tur"
                      ariaLabel="Sözleşme Türü *"
                      fullWidth
                      value={form.sozlesme_turu}
                      onChange={(val) => {
                        const tur = val as SozlesmeTuru;
                        patchForm({
                          sozlesme_turu: tur,
                          ders_ucreti_aktif: tur !== 'TAM_ZAMANLI',
                        });
                      }}
                      options={helper?.sozlesme_turleri.map((t) => ({ value: t.value, label: t.label })) || []}
                    />
                  </div>
                  <div className="se-field">
                    <label htmlFor="se-duzenlenme">Düzenlenme Tarihi</label>
                    <AppDatePicker
                      id="se-duzenlenme"
                      ariaLabel="Düzenlenme Tarihi"
                      allowClear={false}
                      value={(form.duzenlenme_tarihi || '').slice(0, 10)}
                      onChange={(iso) => patchForm({ duzenlenme_tarihi: iso })}
                    />
                  </div>
                </div>
                <div className="se-grid-2">
                  <div className="se-field">
                    <label htmlFor="se-baslangic">Başlangıç Tarihi *</label>
                    <AppDatePicker
                      id="se-baslangic"
                      ariaLabel="Başlangıç Tarihi *"
                      allowClear={false}
                      value={(form.baslangic_tarihi || '').slice(0, 10)}
                      onChange={(iso) => handleTarihChange('baslangic_tarihi', iso)}
                    />
                  </div>
                  <div className="se-field">
                    <label htmlFor="se-bitis">Bitiş Tarihi *</label>
                    <AppDatePicker
                      id="se-bitis"
                      ariaLabel="Bitiş Tarihi *"
                      allowClear={false}
                      value={(form.bitis_tarihi || '').slice(0, 10)}
                      onChange={(iso) => handleTarihChange('bitis_tarihi', iso)}
                    />
                  </div>
                </div>
                <div className="se-grid-2">
                  <div className="se-field">
                    <label htmlFor="se-pno">Personel No</label>
                    <input
                      id="se-pno"
                      className="se-input"
                      value={form.personel_no_snapshot || ''}
                      onChange={(e) => patchForm({ personel_no_snapshot: e.target.value })}
                      placeholder="Otomatik doldurulur"
                    />
                  </div>
                  <div className="se-field">
                    <label htmlFor="se-brans">Branş</label>
                    <input
                      id="se-brans"
                      className="se-input"
                      value={form.brans_snapshot || ''}
                      onChange={(e) => patchForm({ brans_snapshot: e.target.value })}
                    />
                  </div>
                </div>
                <div className="se-grid-2">
                  <div className="se-field">
                    <label htmlFor="se-gorev">Görev</label>
                    <input
                      id="se-gorev"
                      className="se-input"
                      value={form.gorev_snapshot || ''}
                      onChange={(e) => patchForm({ gorev_snapshot: e.target.value })}
                    />
                  </div>
                  <div className="se-field">
                    <label htmlFor="se-dept">Departman / Şube</label>
                    <input
                      id="se-dept"
                      className="se-input"
                      value={form.departman_snapshot || ''}
                      onChange={(e) => patchForm({ departman_snapshot: e.target.value })}
                    />
                  </div>
                </div>
                <div className="se-field">
                  <label htmlFor="se-notlar">Notlar</label>
                  <textarea
                    id="se-notlar"
                    className="se-textarea"
                    rows={3}
                    value={form.notlar}
                    onChange={(e) => patchForm({ notlar: e.target.value })}
                    placeholder="Opsiyonel notlar..."
                  />
                </div>
              </div>
            )}

            {/* Çalışma Modeli */}
            {activeTab === 'calisma-modeli' && (
              <div className="sozlesme-editor__section">
                <h2 className="sozlesme-editor__section-title">
                  <Settings size={16} aria-hidden /> Çalışma Modeli
                </h2>
                <div className="se-grid-3">
                  <div className="se-field">
                    <label htmlFor="se-sgk-gun">SGK Gün Sayısı</label>
                    <input
                      id="se-sgk-gun"
                      type="number"
                      min={0}
                      max={30}
                      className="se-input"
                      value={form.sgk_gun}
                      onChange={(e) => {
                        const n = parseInt(e.target.value, 10);
                        patchForm({
                          sgk_gun: Number.isFinite(n) ? Math.max(0, Math.min(30, n)) : 0,
                        });
                      }}
                    />
                    <p className="se-hint">
                      0 girilirse sözleşmede sigorta bilgisi yer almaz.
                    </p>
                  </div>
                  <HaftalikCalismaGunField
                    value={form.haftalik_calisma_gun_sayisi ?? 5}
                    onChange={(n) => patchForm({ haftalik_calisma_gun_sayisi: n })}
                  />
                  {!isDersUcretli && (
                    <div className="se-field">
                      <label htmlFor="se-net-maas">Net Maaş (₺)</label>
                      <input
                        id="se-net-maas"
                        type="number"
                        step="0.01"
                        className="se-input"
                        value={form.net_maas || ''}
                        onChange={(e) => {
                          const net = parseFloat(e.target.value) || 0;
                          const plan = [...(form.maas_plani || [])];
                          if (plan.length > 0) plan[0] = { ...plan[0], maas: net };
                          patchForm({ net_maas: net, maas_plani: plan.length ? plan : form.maas_plani });
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Maaş Planı */}
            {activeTab === 'maas-plani' && (
              <div className="sozlesme-editor__section">
                <h2 className="sozlesme-editor__section-title">
                  <Wallet size={16} aria-hidden /> Maaş Planı
                </h2>
                <MaasPlaniGrid
                  rows={form.maas_plani || []}
                  contractStart={form.baslangic_tarihi}
                  onChange={(rows) => {
                    const lastEnd = rows[rows.length - 1]?.bitis_tarihi;
                    patchForm({
                      maas_plani: rows,
                      net_maas: isEdit ? form.net_maas : (isDersUcretli ? 0 : contractNetMaas({ maas_plani: rows })),
                      ...(lastEnd ? { bitis_tarihi: lastEnd } : {}),
                    });
                  }}
                />
              </div>
            )}

            {/* Ders Ücreti */}
            {activeTab === 'ders-ucreti' && (
              <div className="sozlesme-editor__section">
                <h2 className="sozlesme-editor__section-title">
                  <Gem size={16} aria-hidden /> Ders Ücreti
                </h2>
                {!showDersUcreti ? (
                  <p style={{ color: 'var(--se-muted)', fontSize: 13 }}>
                    Ders ücreti yalnızca &quot;Ders Ücretli&quot; veya &quot;Karma&quot; sözleşmelerde aktiftir.
                  </p>
                ) : (
                  <>
                    <div className="se-grid-2">
                      <div className="se-field">
                        <label htmlFor="se-ders-ucret-tipi">Ders Ücret Tipi</label>
                        <PortalSelect
                          id="se-ders-ucret-tipi"
                          ariaLabel="Ders Ücret Tipi"
                          fullWidth
                          value={form.ders_ucret_tipi === 'SAAT_BASI' ? 'DERS_BASI' : (form.ders_ucret_tipi || 'DERS_BASI')}
                          placeholder="Ders Başı"
                          onChange={(val) => patchForm({ ders_ucret_tipi: val })}
                          options={[
                            ...((helper?.ders_ucret_tipleri || [{ value: 'DERS_BASI', label: 'Ders Başı' }]).map((t) => ({
                              value: t.value,
                              label: t.label,
                            }))),
                          ]}
                        />
                      </div>
                      <div className="se-field">
                        <label htmlFor="se-ders-birim-ucret">Birim Ücret (₺)</label>
                        <input
                          id="se-ders-birim-ucret"
                          type="number"
                          step="0.01"
                          className="se-input"
                          value={form.ders_birim_ucret || ''}
                          onChange={(e) =>
                            patchForm({ ders_birim_ucret: parseFloat(e.target.value) || 0 })
                          }
                        />
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '16px 0 12px' }}>
                      <span style={{ fontSize: 13, fontWeight: 600 }}>Branş Bazlı Tanımlar</span>
                      <button type="button" className="se-btn se-btn-secondary se-btn-sm" onClick={addDersUcret}>
                        <Plus size={14} aria-hidden /> Ekle
                      </button>
                    </div>
                    {form.ders_ucretleri.length === 0 ? (
                      <p style={{ color: 'var(--se-muted)', fontSize: 13, textAlign: 'center', padding: 16 }}>
                        Henüz ders ücreti tanımı yok.
                      </p>
                    ) : (
                      form.ders_ucretleri.map((du, idx) => (
                        <div key={idx} className="se-ders-card">
                          <button
                            type="button"
                            style={{ position: 'absolute', top: 8, right: 8 }}
                            className="se-btn se-btn-ghost se-btn-sm"
                            aria-label={`${idx + 1}. ders ücreti tanımını sil`}
                            onClick={() =>
                              patchForm({
                                ders_ucretleri: form.ders_ucretleri.filter((_, i) => i !== idx),
                              })
                            }
                          >
                            <X size={14} aria-hidden />
                          </button>
                          <div className="se-grid-2">
                            <div className="se-field">
                              <label htmlFor={`se-du-${idx}-brans`}>Branş</label>
                              <PortalSelect
                                id={`se-du-${idx}-brans`}
                                ariaLabel={`${idx + 1}. tanım branş`}
                                fullWidth
                                searchable
                                value={du.brans_id || ''}
                                placeholder="Genel"
                                onChange={(val) =>
                                  updateDersUcret(idx, 'brans_id', val ? Number(val) : null)
                                }
                                options={[
                                  { value: '', label: 'Genel' },
                                  ...(helper?.branslar.map((b) => ({ value: b.id, label: b.ad })) || []),
                                ]}
                              />
                            </div>
                            <div className="se-field">
                              <label htmlFor={`se-du-${idx}-tip`}>Ücret Tipi</label>
                              <PortalSelect
                                id={`se-du-${idx}-tip`}
                                ariaLabel={`${idx + 1}. tanım ücret tipi`}
                                fullWidth
                                value={du.ucret_tipi}
                                onChange={(val) => updateDersUcret(idx, 'ucret_tipi', val)}
                                options={helper?.ucret_tipleri.map((t) => ({ value: t.value, label: t.label })) || []}
                              />
                            </div>
                            <div className="se-field">
                              <label htmlFor={`se-du-${idx}-ucret`}>Birim Ücret (₺)</label>
                              <input
                                id={`se-du-${idx}-ucret`}
                                type="number"
                                step="0.01"
                                className="se-input"
                                value={du.birim_ucret || ''}
                                onChange={(e) =>
                                  updateDersUcret(idx, 'birim_ucret', parseFloat(e.target.value) || 0)
                                }
                              />
                            </div>
                            <div className="se-field">
                              <label htmlFor={`se-du-${idx}-saat`}>Haftalık Saat</label>
                              <input
                                id={`se-du-${idx}-saat`}
                                type="number"
                                step="0.5"
                                className="se-input"
                                value={du.haftalik_saat || ''}
                                onChange={(e) =>
                                  updateDersUcret(idx, 'haftalik_saat', parseFloat(e.target.value) || 0)
                                }
                              />
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </>
                )}
              </div>
            )}

            {/* Çalışma Düzeni */}
            {activeTab === 'calisma-duzeni' && (
              <div className="sozlesme-editor__section">
                <h2 className="sozlesme-editor__section-title">
                  <CalendarDays size={16} aria-hidden /> Çalışma Düzeni
                </h2>
                <p className="se-hint" style={{ fontSize: 12, marginBottom: 16 }}>
                  Haftalık izin günlerini işaretleyin. İzinli günler Mesai sekmesinde otomatik kapatılır; çalışma günleri aktif edilir.
                </p>
                {renderIzinMesaiMismatchBanner()}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {[1, 2, 3, 4, 5, 6, 7].map((gun) => {
                    const isIzin = (form.haftalik_izin_gunleri || []).includes(gun);
                    return (
                      <button
                        key={gun}
                        type="button"
                        aria-pressed={isIzin}
                        className={`se-btn se-btn-sm se-day-pill${isIzin ? ' is-izin' : ''}`}
                        onClick={() => toggleIzinGunu(gun)}
                      >
                        {GUN_ADLARI[gun]}{isIzin ? ' (İzin)' : ' (Çalışma)'}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Mesai */}
            {activeTab === 'mesai' && (
              <div className="sozlesme-editor__section">
                <h2 className="sozlesme-editor__section-title">
                  <Clock size={16} aria-hidden /> Mesai Saatleri
                </h2>
                <p className="se-hint" style={{ fontSize: 12, marginBottom: 12 }}>
                  Kapalı günler Çalışma Düzeni sekmesinde otomatik izin günü olarak işaretlenir.
                </p>
                {renderIzinMesaiMismatchBanner()}
                <MesaiHaftaGrid
                  rows={form.mesai_saatleri || defaultMesaiSaatleri()}
                  onChange={handleMesaiChange}
                />
              </div>
            )}

            {/* Maddeler */}
            {activeTab === 'maddeler' && (
              <div className="sozlesme-editor__section">
                <h2 className="sozlesme-editor__section-title">
                  <FileText size={16} aria-hidden /> Sözleşme Maddeleri
                </h2>
                <MaddelerList
                  maddeler={form.maddeler || []}
                  onChange={(maddeler) => patchForm({ maddeler })}
                />
              </div>
            )}
          </div>
        </div>

        {/* Summary column */}
        <aside className="sozlesme-editor__summary-col">
          <SozlesmeOzetiPanel ozet={ozet} dersUcretli={isDersUcretli} />
        </aside>
      </div>

      <PersonelConfirmModal
        open={crossSubeConfirm.open}
        title="Şube Dışı Sözleşme Uyarısı"
        description={`${crossSubeUyari || ''} Bu şubede yine de yeni sözleşme oluşturmak istiyor musunuz?`}
        confirmLabel="Yine de Oluştur"
        cancelLabel="Vazgeç"
        variant="warning"
        loading={saving}
        onConfirm={() => {
          const asTaslak = crossSubeConfirm.asTaslak;
          setCrossSubeConfirm({ open: false, asTaslak: false });
          void handleSave(asTaslak, true);
        }}
        onCancel={() => setCrossSubeConfirm({ open: false, asTaslak: false })}
      />
    </div>
  );
}
