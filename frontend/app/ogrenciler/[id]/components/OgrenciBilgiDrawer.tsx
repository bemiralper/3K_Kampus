"use client";

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import AppDatePicker from "@/components/ui/AppDatePicker";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  GraduationCap,
  IdCard,
  Info,
  Mail,
  MapPin,
  MessageCircle,
  PencilLine,
  Phone,
  Save,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import SchoolAutocomplete from "@/components/okul/SchoolAutocomplete";
import { apiFetch, apiGet, apiPut } from "@/lib/api";
import { bildirErisimDegisti } from "@/lib/erisim-olay";
import KisiBulunduModal from "@/components/kimlik/KisiBulunduModal";
import { useKimlikLookup } from "@/hooks/useKimlikLookup";
import { pickOgrenciRol } from "@/lib/kimlik-api";
import { isValidEmail, resolveConflictResetField, validateTcKimlik } from "@/lib/kimlik-form-utils";
import { formatPhone, normalizeTrPhoneDigits } from "@/lib/phone-format";
import { formatAddressInputTr } from "@/lib/text-format";
import { OgrenciDetay } from "../types";
import ConfirmModal from "./ConfirmModal";
import AuraSelect from "./AuraSelect";
import "../ogrenci-drawers-aura.css";

interface CityItem {
  id: number;
  name: string;
  ad?: string;
}

interface DistrictItem {
  id: number;
  ad: string;
}

const ADRES_TURU_OPTIONS = [
  { value: 'ev', label: 'Ev' },
  { value: 'is', label: 'İş' },
  { value: 'diger', label: 'Diğer' },
];

type FormStep = 'kisisel' | 'iletisim' | 'egitim';

interface OgrenciBilgiDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  data: OgrenciDetay;
  onSuccess: (updatedData: OgrenciDetay) => void;
  initialStep?: FormStep;
}

interface KayitTuru {
  value: string;
  label: string;
}

interface CinsiyetSecenegi {
  value: string;
  label: string;
}

const STEPS: { key: FormStep; label: string; icon: React.ReactNode }[] = [
  { key: 'kisisel', label: 'Kişisel', icon: <User size={14} strokeWidth={2.2} /> },
  { key: 'iletisim', label: 'İletişim', icon: <Phone size={14} strokeWidth={2.2} /> },
  { key: 'egitim', label: 'Eğitim', icon: <GraduationCap size={15} strokeWidth={2.2} /> },
];

export default function OgrenciBilgiDrawer({
  isOpen,
  onClose,
  data,
  onSuccess,
  initialStep = 'kisisel',
}: OgrenciBilgiDrawerProps) {
  const [activeStep, setActiveStep] = useState<FormStep>(initialStep);
  const [formData, setFormData] = useState({
    ad: '',
    soyad: '',
    tc_kimlik_no: '',
    dogum_tarihi: '',
    cinsiyet: '',
    telefon: '',
    whatsapp_uygun: true,
    email: '',
    adres: '',
    adres_turu: 'ev',
    il: '',
    ilce: '',
    posta_kodu: '',
    kayit_turu: '',
    aktif_mi: true,
    sinif_seviyesi_id: '' as number | '',
    sinif_id: '' as number | '',
    alan_id: '' as number | '',
    school_id: null as number | null,
    school_ad: '',
  });
  const [cities, setCities] = useState<CityItem[]>([]);
  const [districts, setDistricts] = useState<DistrictItem[]>([]);
  const [emailTouched, setEmailTouched] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'tel' | 'email' | null>(null);
  const [sinifSeviyeleri, setSinifSeviyeleri] = useState<{ id: number; ad: string; kod?: string }[]>([]);
  const [siniflar, setSiniflar] = useState<{ id: number; ad: string; sinif_seviyesi_id: number | null }[]>([]);
  const [alanlar, setAlanlar] = useState<{ id: number; ad: string; kod?: string }[]>([]);
  const [kayitTurleri, setKayitTurleri] = useState<KayitTuru[]>([]);
  const [cinsiyetSecenekleri, setCinsiyetSecenekleri] = useState<CinsiyetSecenegi[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const initialSnapshotRef = useRef<string>('');
  const kimlik = useKimlikLookup({
    context: "ogrenci",
    enabled: isOpen,
    excludeKisiId: data.kisi_id ?? undefined,
  });

  const loadDistrictsForCityName = async (cityName: string, cityList: CityItem[]) => {
    const norm = cityName.trim().toLocaleLowerCase('tr-TR');
    const matched = cityList.find(
      (c) => (c.name || c.ad || '').toLocaleLowerCase('tr-TR') === norm,
    );
    if (!matched) {
      setDistricts([]);
      return;
    }
    try {
      const res = await apiFetch<{ districts?: DistrictItem[] } | DistrictItem[]>(
        `/api/ogrenci-kayit/districts/?city_id=${matched.id}`,
      );
      if (res.success && res.data) {
        const list = Array.isArray(res.data) ? res.data : res.data.districts || [];
        setDistricts(list.map((d) => ({ id: d.id, ad: d.ad || '' })));
      } else {
        setDistricts([]);
      }
    } catch {
      setDistricts([]);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    Promise.all([
      apiGet<{
        sinif_seviyeleri?: { id: number; ad: string; kod?: string }[];
        siniflar?: { id: number; ad: string; sinif_seviyesi_id: number | null }[];
        alanlar?: { id: number; ad: string; kod?: string }[];
        kayit_turleri?: KayitTuru[];
      }>('/ogrenciler/api/filter-options/'),
      apiGet<{ cinsiyetler?: CinsiyetSecenegi[] }>('/ogrenciler/api/cinsiyet-secenekleri/'),
      apiFetch<{ cities?: CityItem[] }>('/api/ogrenci-kayit/metadata/'),
    ])
      .then(([filterRes, cinsiyetRes, metaRes]) => {
        if (cancelled) return;
        const payload = (filterRes.data || filterRes) as {
          sinif_seviyeleri?: { id: number; ad: string; kod?: string }[];
          siniflar?: { id: number; ad: string; sinif_seviyesi_id: number | null }[];
          alanlar?: { id: number; ad: string; kod?: string }[];
          kayit_turleri?: KayitTuru[];
        };
        setSinifSeviyeleri(payload.sinif_seviyeleri || []);
        setSiniflar(payload.siniflar || []);
        setAlanlar(payload.alanlar || []);
        if (payload.kayit_turleri?.length) setKayitTurleri(payload.kayit_turleri);
        const cPayload = (cinsiyetRes.data || cinsiyetRes) as { cinsiyetler?: CinsiyetSecenegi[] };
        if (cPayload.cinsiyetler?.length) setCinsiyetSecenekleri(cPayload.cinsiyetler);
        const cityList = metaRes.success && metaRes.data?.cities ? metaRes.data.cities : [];
        setCities(cityList);
        const defAdres = data.adresler?.[0];
        if (defAdres?.il && cityList.length) {
          void loadDistrictsForCityName(defAdres.il, cityList);
        }
      })
      .catch(() => {
        /* seçenekler yüklenemezse mevcut değerlerle devam */
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, data.adresler]);

  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && data) {
      const defAdres = data.adresler?.find((a) => a.varsayilan) || data.adresler?.[0];
      const initial = {
        ad: data.ad || '',
        soyad: data.soyad || '',
        tc_kimlik_no: data.tc_kimlik_no || '',
        dogum_tarihi: data.dogum_tarihi_iso || '',
        cinsiyet: data.cinsiyet || '',
        telefon: formatPhone(data.telefon || ''),
        whatsapp_uygun: data.whatsapp_uygun !== false,
        email: data.email || '',
        adres: defAdres ? (defAdres.adres || '') : (data.adres || ''),
        adres_turu: defAdres?.adres_turu || 'ev',
        il: defAdres?.il || '',
        ilce: defAdres?.ilce || '',
        posta_kodu: defAdres?.posta_kodu || '',
        kayit_turu: data.kayit_turu || 'asil',
        aktif_mi: data.aktif_mi,
        sinif_seviyesi_id: (data.sinif_seviyesi?.id ?? '') as number | '',
        sinif_id: (data.sinif?.id ?? '') as number | '',
        alan_id: (data.alan?.id ?? '') as number | '',
        school_id: data.school_id ?? null,
        school_ad: data.school_ad || data.geldigi_okul || '',
      };
      setFormData(initial);
      initialSnapshotRef.current = JSON.stringify(initial);
      setConfirmDiscardOpen(false);
      setEmailTouched(false);
      setCopiedKey(null);
      setError('');
      setActiveStep(initialStep);
    }
  }, [isOpen, data, initialStep]);

  const requestClose = () => {
    if (loading) return;
    if (initialSnapshotRef.current && JSON.stringify(formData) !== initialSnapshotRef.current) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen && !e.defaultPrevented) {
        if (confirmDiscardOpen) setConfirmDiscardOpen(false);
        else requestClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  });

  useEffect(() => {
    if (!kimlik.showModal || !kimlik.result?.found) return;
    const ogrRol = pickOgrenciRol(kimlik.result.roller);
    if (ogrRol?.id === data.id) {
      kimlik.acceptLookup(formData.telefon);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kimlik.showModal, kimlik.result, data.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedAd = formData.ad.trim();
    const trimmedSoyad = formData.soyad.trim();
    if (!trimmedAd || !trimmedSoyad) {
      setActiveStep('kisisel');
      setError('Ad ve soyad alanları zorunludur.');
      return;
    }

    const tcClean = formData.tc_kimlik_no.trim();
    if (tcClean && !/^\d{11}$/.test(tcClean)) {
      setActiveStep('kisisel');
      setError('TC Kimlik No 11 haneli rakam olmalıdır.');
      return;
    }
    if (tcClean && tcClean !== (data.tc_kimlik_no || '').trim() && !validateTcKimlik(tcClean)) {
      setActiveStep('kisisel');
      setError('TC Kimlik No doğrulama basamağı geçersiz. Lütfen kontrol edin.');
      return;
    }

    const telClean = formData.telefon.trim();
    if (telClean && normalizeTrPhoneDigits(telClean).length !== 10) {
      setActiveStep('iletisim');
      setError('Telefon numarası 10 haneli olmalıdır (örn. 0555 123 45 67).');
      return;
    }

    const emailClean = formData.email.trim();
    if (emailClean && !isValidEmail(emailClean)) {
      setActiveStep('iletisim');
      setEmailTouched(true);
      setError('Geçerli bir e-posta adresi giriniz.');
      return;
    }

    const acikAdresClean = formData.adres.trim();
    const ilClean = formData.il.trim();
    const ilceClean = formData.ilce.trim();
    const postaClean = formData.posta_kodu.replace(/\D/g, '').slice(0, 5);
    const combinedAdres = [acikAdresClean, ilceClean, ilClean].filter(Boolean).join(', ');

    setLoading(true);
    try {
      const response = await apiPut(`/ogrenciler/api/${data.id}/`, {
        ...formData,
        ad: trimmedAd,
        soyad: trimmedSoyad,
        tc_kimlik_no: tcClean,
        telefon: telClean,
        email: emailClean,
        adres: combinedAdres,
        default_adres: {
          adres_turu: formData.adres_turu || 'ev',
          adres: acikAdresClean,
          il: ilClean,
          ilce: ilceClean,
          posta_kodu: postaClean,
        },
        sinif_seviyesi_id: formData.sinif_seviyesi_id || null,
        sinif_id: formData.sinif_id || null,
        alan_id: formData.alan_id || null,
        school_id: formData.school_id,
        clear_school: !formData.school_id && !formData.school_ad.trim(),
      });

      if (response.success) {
        bildirErisimDegisti();
        const cinsiyetMap: Record<string, string> = {};
        cinsiyetSecenekleri.forEach(c => { cinsiyetMap[c.value] = c.label; });
        const kayitTuruMap: Record<string, string> = {};
        kayitTurleri.forEach(k => { kayitTuruMap[k.value] = k.label; });
        const selectedSeviye = sinifSeviyeleri.find((s) => s.id === Number(formData.sinif_seviyesi_id));
        const selectedSinif = siniflar.find((s) => s.id === Number(formData.sinif_id));
        const selectedAlan = alanlar.find((a) => a.id === Number(formData.alan_id));
        const formattedBirthDate = formData.dogum_tarihi
          ? formData.dogum_tarihi.split('-').reverse().join('.')
          : '';

        const existingAdresler = data.adresler || [];
        const updatedAdresRow = {
          id: existingAdresler[0]?.id ?? 0,
          adres_turu: formData.adres_turu || 'ev',
          adres_turu_display:
            ADRES_TURU_OPTIONS.find((o) => o.value === (formData.adres_turu || 'ev'))?.label || 'Ev',
          adres: acikAdresClean,
          il: ilClean,
          ilce: ilceClean,
          posta_kodu: postaClean,
          varsayilan: true,
        };
        const updatedAdresler =
          existingAdresler.length > 0
            ? [updatedAdresRow, ...existingAdresler.slice(1)]
            : combinedAdres
              ? [updatedAdresRow]
              : [];

        const updatedData: OgrenciDetay = {
          ...data,
          ...formData,
          ad: trimmedAd,
          soyad: trimmedSoyad,
          tc_kimlik_no: tcClean,
          telefon: telClean,
          email: emailClean,
          adres: combinedAdres,
          adresler: updatedAdresler,
          tam_ad: `${trimmedAd} ${trimmedSoyad}`,
          cinsiyet_display: cinsiyetMap[formData.cinsiyet] || data.cinsiyet_display,
          kayit_turu_display: kayitTuruMap[formData.kayit_turu] || data.kayit_turu_display,
          dogum_tarihi: formattedBirthDate,
          dogum_tarihi_iso: formData.dogum_tarihi,
          school_id: formData.school_id,
          school_ad: formData.school_ad,
          geldigi_okul: formData.school_ad,
          sinif_seviyesi: formData.sinif_seviyesi_id
            ? {
                id: Number(formData.sinif_seviyesi_id),
                ad: selectedSeviye?.ad || data.sinif_seviyesi?.ad || '',
                kod: selectedSeviye?.kod || data.sinif_seviyesi?.kod,
              }
            : undefined,
          sinif: formData.sinif_id
            ? { id: Number(formData.sinif_id), ad: selectedSinif?.ad || data.sinif?.ad || '' }
            : undefined,
          donem_sinif: formData.sinif_id
            ? { id: Number(formData.sinif_id), ad: selectedSinif?.ad || data.donem_sinif?.ad || '' }
            : null,
          alan: formData.alan_id
            ? {
                id: Number(formData.alan_id),
                ad: selectedAlan?.ad || data.alan?.ad || '',
                kod: selectedAlan?.kod,
              }
            : null,
        };
        onSuccess(updatedData);
        onClose();
      } else {
        const errs = response.errors
          ? Object.values(response.errors).flat().join(", ")
          : response.error;
        setError(errs || "Güncelleme başarısız");
      }
    } catch {
      setError('Sunucu hatası oluştu');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  const tcLen = formData.tc_kimlik_no.trim().length;
  const selectedSeviye = sinifSeviyeleri.find((s) => s.id === Number(formData.sinif_seviyesi_id));
  const isMezun =
    selectedSeviye?.ad?.toLowerCase().includes('mezun') ||
    selectedSeviye?.kod?.toLowerCase().includes('mezun') ||
    data.sinif_seviyesi?.ad?.toLowerCase().includes('mezun') ||
    data.sinif_seviyesi?.kod?.toLowerCase().includes('mezun');

  const genderChoices = cinsiyetSecenekleri.length
    ? cinsiyetSecenekleri
    : [{ value: 'K', label: 'Kadın' }, { value: 'E', label: 'Erkek' }];

  const stepIndex = STEPS.findIndex((s) => s.key === activeStep);

  return createPortal(
    <div className="ogd-drw-portal">
      <div className="ogd-drw-backdrop" onClick={requestClose} />

      <div
        className="ogd-drw-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Öğrenci Bilgilerini Düzenle"
      >
        <div className="ogd-drw-head">
          <div className="ogd-drw-head-left">
            <span className="ogd-drw-badge">
              <PencilLine size={21} strokeWidth={2.2} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h2 className="ogd-drw-title">Öğrenci Bilgilerini Düzenle</h2>
              <p className="ogd-drw-sub">
                <span>{data.tam_ad}</span>
                {data.okul_no && <span className="ogd-drw-sub-pill">No: {data.okul_no}</span>}
              </p>
            </div>
          </div>
          <button type="button" className="ogd-drw-close" onClick={requestClose} aria-label="Kapat">
            <X size={18} strokeWidth={2.2} />
          </button>
        </div>

        <div className="ogd-drw-stepper-wrap">
          <div className="ogd-drw-stepper" role="tablist" aria-label="Düzenleme adımları">
            {STEPS.map((st) => (
              <button
                key={st.key}
                type="button"
                role="tab"
                aria-selected={activeStep === st.key}
                className={`ogd-drw-step${activeStep === st.key ? ' is-active' : ''}`}
                onClick={() => setActiveStep(st.key)}
              >
                {st.icon}
                <span>{st.label}</span>
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div className="ogd-drw-body">
            {error && (
              <div className="ogd-drw-alert is-err" role="alert">
                <AlertCircle size={17} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{error}</span>
              </div>
            )}

            {/* ── KİŞİSEL ── */}
            {activeStep === 'kisisel' && (
              <>
                <div className="ogd-fcard">
                  <h3 className="ogd-fcard-title">
                    <span className="ogd-fcard-icon"><User size={14} strokeWidth={2.2} /></span>
                    Temel Kimlik
                  </h3>
                  <div className="ogd-fgrid-2">
                    <div className="ogd-field">
                      <label className="ogd-label" htmlFor="obd-ad">Ad *</label>
                      <input
                        id="obd-ad"
                        type="text"
                        className="ogd-input"
                        value={formData.ad}
                        onChange={(e) => setFormData({ ...formData, ad: e.target.value })}
                        placeholder="Öğrenci adı"
                      />
                    </div>
                    <div className="ogd-field">
                      <label className="ogd-label" htmlFor="obd-soyad">Soyad *</label>
                      <input
                        id="obd-soyad"
                        type="text"
                        className="ogd-input"
                        value={formData.soyad}
                        onChange={(e) => setFormData({ ...formData, soyad: e.target.value })}
                        placeholder="Öğrenci soyadı"
                      />
                    </div>

                    <div className="ogd-field">
                      <div className="ogd-label-row">
                        <label className="ogd-label" htmlFor="obd-tc">TC Kimlik No</label>
                        {tcLen > 0 && (
                          <span className={`ogd-label-hint ${tcLen === 11 ? 'is-ok' : 'is-err'}`}>
                            {tcLen}/11
                          </span>
                        )}
                      </div>
                      <div className="ogd-input-wrap">
                        <span className="ogd-input-icon"><IdCard size={16} strokeWidth={2} /></span>
                        <input
                          id="obd-tc"
                          type="text"
                          inputMode="numeric"
                          maxLength={11}
                          className="ogd-input has-icon"
                          value={formData.tc_kimlik_no}
                          onChange={(e) =>
                            setFormData({ ...formData, tc_kimlik_no: e.target.value.replace(/\D/g, '') })
                          }
                          placeholder="11 haneli TC no"
                        />
                      </div>
                      {tcLen === 11 && !validateTcKimlik(formData.tc_kimlik_no.trim()) && (
                        <span className="ogd-field-err">
                          {formData.tc_kimlik_no.trim() === (data.tc_kimlik_no || '').trim()
                            ? 'Mevcut TC no doğrulama algoritmasına uymuyor (değiştirmediğiniz sürece kaydedebilirsiniz).'
                            : 'TC Kimlik No doğrulama basamağı geçersiz.'}
                        </span>
                      )}
                    </div>

                    <div className="ogd-field">
                      <label className="ogd-label">Doğum Tarihi</label>
                      <AppDatePicker
                        value={formData.dogum_tarihi}
                        disableFuture
                        onChange={(iso) =>
                          setFormData({ ...formData, dogum_tarihi: iso })
                        }
                      />
                    </div>
                  </div>
                </div>

                <div className="ogd-fcard">
                  <h3 className="ogd-fcard-title">
                    <span className="ogd-fcard-icon"><ShieldCheck size={14} strokeWidth={2.2} /></span>
                    Cinsiyet &amp; Kayıt Durumu
                  </h3>

                  <div className="ogd-field">
                    <span className="ogd-label">Cinsiyet</span>
                    <div className="ogd-seg-group">
                      {genderChoices.map((g) => (
                        <button
                          key={g.value}
                          type="button"
                          className={`ogd-seg-btn${formData.cinsiyet === g.value ? ' is-active' : ''}`}
                          onClick={() => setFormData({ ...formData, cinsiyet: g.value })}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    className={`ogd-toggle-card${formData.aktif_mi ? ' is-good is-on' : ' is-danger is-off'}`}
                    onClick={() => setFormData({ ...formData, aktif_mi: !formData.aktif_mi })}
                    role="switch"
                    aria-checked={formData.aktif_mi}
                  >
                    <span className="ogd-toggle-copy">
                      <span className="ogd-toggle-title">
                        {formData.aktif_mi ? 'Aktif Öğrenci' : 'Pasif Öğrenci'}
                      </span>
                      <span className="ogd-toggle-desc">
                        {formData.aktif_mi
                          ? 'Öğrenci sistemde aktif olarak listelenir ve işlem görür.'
                          : 'Pasif öğrenciler varsayılan aktif listelerde görünmez.'}
                      </span>
                    </span>
                    <span className={`ogd-switch is-good${formData.aktif_mi ? ' is-on' : ''}`} aria-hidden />
                  </button>
                </div>
              </>
            )}

            {/* ── İLETİŞİM ── */}
            {activeStep === 'iletisim' && (() => {
              const adresPreview = [
                formData.adres.trim(),
                formData.ilce.trim(),
                formData.il.trim(),
              ].filter(Boolean).join(', ');
              const handleCopy = (key: 'tel' | 'email', text: string) => {
                if (!text.trim() || !navigator?.clipboard) return;
                void navigator.clipboard.writeText(text.trim()).then(() => {
                  setCopiedKey(key);
                  window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1400);
                });
              };
              const emailInvalid = emailTouched && !isValidEmail(formData.email);
              const cityOptions = [
                { value: '', label: 'Seçiniz...' },
                ...cities.map((c) => ({ value: c.name || c.ad || '', label: c.name || c.ad || '' })),
              ];
              if (formData.il && !cityOptions.some((o) => o.value === formData.il)) {
                cityOptions.push({ value: formData.il, label: formData.il });
              }
              const districtOptions = [
                { value: '', label: 'Seçiniz...' },
                ...districts.map((d) => ({ value: d.ad, label: d.ad })),
              ];
              if (formData.ilce && districts.length > 0 && !districtOptions.some((o) => o.value === formData.ilce)) {
                districtOptions.push({ value: formData.ilce, label: formData.ilce });
              }

              return (
                <>
                  <div className="ogd-fcard">
                    <h3 className="ogd-fcard-title">
                      <span className="ogd-fcard-icon"><Phone size={14} strokeWidth={2.2} /></span>
                      Doğrudan İletişim
                    </h3>
                    <div className="ogd-fgrid-2">
                      <div className="ogd-field">
                        <div className="ogd-label-row">
                          <label className="ogd-label" htmlFor="obd-tel">Telefon</label>
                          {formData.telefon.trim() && (
                            <button
                              type="button"
                              className="ogd-copy-mini"
                              onClick={() => handleCopy('tel', formData.telefon)}
                            >
                              {copiedKey === 'tel' ? <Check size={12} /> : <Copy size={12} />}
                              {copiedKey === 'tel' ? 'Kopyalandı' : 'Kopyala'}
                            </button>
                          )}
                        </div>
                        <div className="ogd-input-wrap">
                          <span className="ogd-input-icon"><Phone size={15} strokeWidth={2} /></span>
                          <input
                            id="obd-tel"
                            type="tel"
                            inputMode="tel"
                            className={`ogd-input has-icon${kimlik.phoneError ? ' is-error' : ''}`}
                            value={formData.telefon}
                            onChange={(e) => {
                              const formatted = formatPhone(e.target.value);
                              setFormData({ ...formData, telefon: formatted });
                              kimlik.checkPhone(formatted);
                            }}
                            onBlur={() => kimlik.checkPhone(formData.telefon)}
                            placeholder="05XX XXX XX XX"
                          />
                        </div>
                        {kimlik.phoneError && <span className="ogd-field-err">{kimlik.phoneError}</span>}
                      </div>

                      <div className="ogd-field">
                        <div className="ogd-label-row">
                          <label className="ogd-label" htmlFor="obd-email">E-posta</label>
                          {formData.email.trim() && (
                            <button
                              type="button"
                              className="ogd-copy-mini"
                              onClick={() => handleCopy('email', formData.email)}
                            >
                              {copiedKey === 'email' ? <Check size={12} /> : <Copy size={12} />}
                              {copiedKey === 'email' ? 'Kopyalandı' : 'Kopyala'}
                            </button>
                          )}
                        </div>
                        <div className="ogd-input-wrap">
                          <span className="ogd-input-icon"><Mail size={15} strokeWidth={2} /></span>
                          <input
                            id="obd-email"
                            type="email"
                            className={`ogd-input has-icon${emailInvalid ? ' is-error' : ''}`}
                            value={formData.email}
                            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                            onBlur={() => setEmailTouched(true)}
                            placeholder="ornek@email.com"
                          />
                        </div>
                        {emailInvalid && (
                          <span className="ogd-field-err">Geçerli bir e-posta adresi giriniz.</span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      className={`ogd-toggle-card${formData.whatsapp_uygun ? ' is-good is-on' : ''}`}
                      onClick={() => setFormData({ ...formData, whatsapp_uygun: !formData.whatsapp_uygun })}
                      role="switch"
                      aria-checked={formData.whatsapp_uygun}
                    >
                      <span className="ogd-toggle-copy">
                        <span className="ogd-toggle-title">
                          <MessageCircle size={15} strokeWidth={2.2} />
                          WhatsApp mesajı gidebilir
                        </span>
                        <span className="ogd-toggle-desc">
                          WhatsApp olmayan numaralarda kapatın; kapalıysa otomatik mesaj gönderilmez.
                        </span>
                      </span>
                      <span className={`ogd-switch is-good${formData.whatsapp_uygun ? ' is-on' : ''}`} aria-hidden />
                    </button>
                  </div>

                  <div className="ogd-fcard">
                    <h3 className="ogd-fcard-title">
                      <span className="ogd-fcard-icon"><MapPin size={14} strokeWidth={2.2} /></span>
                      İkamet Adresi
                    </h3>

                    <div className="ogd-fgrid-2">
                      <div className="ogd-field">
                        <label className="ogd-label" htmlFor="obd-adres-turu">Adres Türü</label>
                        <AuraSelect
                          id="obd-adres-turu"
                          value={formData.adres_turu || 'ev'}
                          options={ADRES_TURU_OPTIONS}
                          onChange={(val) => setFormData({ ...formData, adres_turu: val || 'ev' })}
                        />
                      </div>

                      <div className="ogd-field">
                        <label className="ogd-label" htmlFor="obd-posta">Posta Kodu</label>
                        <input
                          id="obd-posta"
                          type="text"
                          inputMode="numeric"
                          maxLength={5}
                          className="ogd-input"
                          value={formData.posta_kodu}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              posta_kodu: e.target.value.replace(/\D/g, '').slice(0, 5),
                            })
                          }
                          placeholder="25100"
                        />
                      </div>

                      <div className="ogd-field">
                        <label className="ogd-label" htmlFor="obd-il">İl</label>
                        {cities.length > 0 ? (
                          <AuraSelect
                            id="obd-il"
                            value={formData.il}
                            options={cityOptions}
                            placeholder="İl seçiniz"
                            onChange={(val) => {
                              setFormData({ ...formData, il: val, ilce: '' });
                              if (val) void loadDistrictsForCityName(val, cities);
                              else setDistricts([]);
                            }}
                          />
                        ) : (
                          <input
                            id="obd-il"
                            type="text"
                            className="ogd-input"
                            value={formData.il}
                            onChange={(e) =>
                              setFormData({ ...formData, il: formatAddressInputTr(e.target.value) })
                            }
                            placeholder="Erzurum"
                          />
                        )}
                      </div>

                      <div className="ogd-field">
                        <label className="ogd-label" htmlFor="obd-ilce">İlçe</label>
                        {districts.length > 0 ? (
                          <AuraSelect
                            id="obd-ilce"
                            value={formData.ilce}
                            options={districtOptions}
                            placeholder="İlçe seçiniz"
                            onChange={(val) => setFormData({ ...formData, ilce: val })}
                          />
                        ) : (
                          <input
                            id="obd-ilce"
                            type="text"
                            className="ogd-input"
                            value={formData.ilce}
                            onChange={(e) =>
                              setFormData({ ...formData, ilce: formatAddressInputTr(e.target.value) })
                            }
                            placeholder="Yakutiye"
                          />
                        )}
                      </div>
                    </div>

                    <div className="ogd-field">
                      <label className="ogd-label" htmlFor="obd-acik-adres">Açık Adres</label>
                      <div className="ogd-input-wrap">
                        <span className="ogd-input-icon is-top"><MapPin size={15} strokeWidth={2} /></span>
                        <textarea
                          id="obd-acik-adres"
                          rows={3}
                          className="ogd-textarea has-icon"
                          value={formData.adres}
                          onChange={(e) =>
                            setFormData({ ...formData, adres: formatAddressInputTr(e.target.value) })
                          }
                          placeholder="Mahalle, sokak, bina no, daire no..."
                        />
                      </div>
                    </div>

                    {adresPreview && (
                      <div className="ogd-addr-preview">
                        <span className="ogd-addr-preview-label">Kartta görünecek:</span>
                        <span>{adresPreview}{formData.posta_kodu ? ` (${formData.posta_kodu})` : ''}</span>
                      </div>
                    )}
                  </div>
                </>
              );
            })()}

            {/* ── EĞİTİM ── */}
            {activeStep === 'egitim' && (
              <>
                <div className="ogd-fcard">
                  <h3 className="ogd-fcard-title">
                    <span className="ogd-fcard-icon"><GraduationCap size={15} strokeWidth={2.2} /></span>
                    Program &amp; Yerleşim
                  </h3>

                  <div className="ogd-fgrid-2">
                    <div className="ogd-field">
                      <label className="ogd-label" htmlFor="obd-kayit-turu">Kayıt Türü</label>
                      <AuraSelect
                        id="obd-kayit-turu"
                        value={formData.kayit_turu}
                        placeholder="Seçiniz..."
                        options={[
                          { value: '', label: 'Seçiniz...' },
                          ...kayitTurleri.map((tur) => ({ value: tur.value, label: tur.label })),
                        ]}
                        onChange={(val) => setFormData({ ...formData, kayit_turu: val })}
                      />
                    </div>

                    <div className="ogd-field">
                      <label className="ogd-label" htmlFor="obd-alan">Alan</label>
                      <AuraSelect
                        id="obd-alan"
                        value={formData.alan_id ? String(formData.alan_id) : ''}
                        placeholder="Seçiniz (opsiyonel)"
                        options={[
                          { value: '', label: 'Seçiniz (opsiyonel)' },
                          ...alanlar.map((alan) => ({ value: String(alan.id), label: alan.ad })),
                        ]}
                        onChange={(val) => setFormData({ ...formData, alan_id: val ? Number(val) : '' })}
                      />
                    </div>

                    <div className="ogd-field">
                      <label className="ogd-label" htmlFor="obd-seviye">Sınıf Seviyesi</label>
                      <AuraSelect
                        id="obd-seviye"
                        value={formData.sinif_seviyesi_id ? String(formData.sinif_seviyesi_id) : ''}
                        placeholder="Seçiniz..."
                        options={[
                          { value: '', label: 'Seçiniz...' },
                          ...sinifSeviyeleri.map((seviye) => ({ value: String(seviye.id), label: seviye.ad })),
                        ]}
                        onChange={(val) =>
                          setFormData({
                            ...formData,
                            sinif_seviyesi_id: val ? Number(val) : '',
                            sinif_id: '',
                          })
                        }
                      />
                    </div>

                    <div className="ogd-field">
                      <label className="ogd-label" htmlFor="obd-sinif">Sınıf</label>
                      <AuraSelect
                        id="obd-sinif"
                        value={formData.sinif_id ? String(formData.sinif_id) : ''}
                        placeholder="Seçiniz..."
                        disabled={!formData.sinif_seviyesi_id}
                        options={[
                          { value: '', label: 'Seçiniz...' },
                          ...siniflar
                            .filter((s) => !formData.sinif_seviyesi_id || s.sinif_seviyesi_id === Number(formData.sinif_seviyesi_id))
                            .map((sinif) => ({ value: String(sinif.id), label: sinif.ad })),
                        ]}
                        onChange={(val) => setFormData({ ...formData, sinif_id: val ? Number(val) : '' })}
                      />
                    </div>
                  </div>
                </div>

                <div className="ogd-fcard">
                  <SchoolAutocomplete
                    label={isMezun ? 'Mezun Olduğu Okul' : 'Geldiği Okul'}
                    value={formData.school_id}
                    displayValue={formData.school_ad}
                    placeholder="Okul adı yazarak arayın"
                    onChange={(schoolId, schoolAd) =>
                      setFormData({ ...formData, school_id: schoolId, school_ad: schoolAd })
                    }
                  />
                </div>

                <div className="ogd-drw-alert is-info">
                  <Info size={16} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>Sınıf değişikliği aktif döneme ait sınıf yerleşimini de otomatik olarak günceller.</span>
                </div>
              </>
            )}
          </div>

          <div className="ogd-drw-foot">
            <button type="button" className="ogd-drw-btn" onClick={requestClose} disabled={loading}>
              İptal
            </button>

            <div className="ogd-drw-foot-right">
              {stepIndex > 0 && (
                <button
                  type="button"
                  className="ogd-drw-btn"
                  style={{ padding: '0 14px' }}
                  onClick={() => setActiveStep(STEPS[stepIndex - 1].key)}
                  aria-label="Önceki adım"
                >
                  <ArrowLeft size={16} strokeWidth={2.2} />
                </button>
              )}
              {stepIndex < STEPS.length - 1 ? (
                <button
                  type="button"
                  className="ogd-drw-btn"
                  style={{ padding: '0 14px' }}
                  onClick={() => setActiveStep(STEPS[stepIndex + 1].key)}
                  aria-label="Sonraki adım"
                >
                  <ArrowRight size={16} strokeWidth={2.2} />
                </button>
              ) : null}
              <button type="submit" className="ogd-drw-btn is-primary" disabled={loading}>
                <Save size={16} strokeWidth={2.2} />
                {loading ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </div>
          </div>
        </form>
      </div>

      <KisiBulunduModal
        open={kimlik.showModal}
        result={kimlik.result}
        context="ogrenci"
        loading={kimlik.checking}
        hideApply
        onApply={() => kimlik.acceptLookup(formData.telefon)}
        onClose={() => kimlik.dismissForChangeNumber(formData.telefon)}
        onChangeNumber={() => {
          if (resolveConflictResetField(kimlik.result) === "tc") {
            kimlik.dismissForChangeNumber();
            setFormData((prev) => ({ ...prev, tc_kimlik_no: "" }));
            setError("Bu T.C. Kimlik No başka bir kişiye ait. Lütfen farklı bir TC girin.");
            return;
          }
          kimlik.dismissForChangeNumber(formData.telefon);
          setFormData((prev) => ({ ...prev, telefon: "" }));
          setError("Bu telefon başka bir kişiye ait. Lütfen farklı bir numara girin.");
        }}
      />

      <ConfirmModal
        open={confirmDiscardOpen}
        title="Kaydedilmemiş değişiklikler"
        description="Öğrenci bilgilerinde yaptığınız değişiklikler kaydedilmedi. Çıkarsanız değişiklikler kaybolacak."
        confirmLabel="Kaydetmeden Çık"
        danger
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </div>,
    document.body
  );
}
