"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import {
  DistrictOption,
  GuardianAddressData,
  LookupOption,
  MetadataResponse,
  RenewalState,
  VeliTcCheckResponse,
  WizardData,
} from "../types";
import {
  calculateAge,
  formatAddress,
  isValidEmail,
  normalizeTrPhoneDigits,
  titleCase,
  validateTcKimlik,
} from "../utils";
import { apiFetch } from "@/lib/api";
import KisiBulunduModal from "@/components/kimlik/KisiBulunduModal";
import { pickVeliRol, resolveKimlik, type KimlikResolveResponse } from "@/lib/kimlik-api";
import {
  digitsOnlyPhone,
  flashHighlightedFields,
  kimlikFieldClass,
  mergeKimlikForVeli,
  resolveConflictResetField,
  tcReadonlyClass,
} from "@/lib/kimlik-form-utils";
import VeliTelefonEditor, {
  ensureTelefonlar,
  whatsappDefaultPhone,
} from "@/components/ogrenci/VeliTelefonEditor";

interface VeliStepProps {
  data: WizardData;
  metadata: MetadataResponse;
  districts?: DistrictOption[];
  errors: Record<string, string>;
  onChange: (data: WizardData) => void;
  renewalState: RenewalState;
}

const DEFAULT_SMS_CHANNELS = ["duyuru", "devamsizlik", "odeme"];

const SMS_CHANNELS = [
  { key: "duyuru", title: "Duyuru", desc: "Kurum ve sınav duyuruları" },
  { key: "devamsizlik", title: "Devamsızlık", desc: "Gelmeme ve geç kalma bildirimi" },
  { key: "odeme", title: "Ödeme", desc: "Taksit ve hatırlatma bildirimleri" },
];

export default function VeliStep({ data, metadata, districts = [], errors, onChange }: VeliStepProps) {
  // Veli TC kontrolü state'leri
  const [veliTcChecking, setVeliTcChecking] = useState<number | null>(null);
  const [veliTcResult, setVeliTcResult] = useState<VeliTcCheckResponse | null>(null);
  const [kimlikResult, setKimlikResult] = useState<KimlikResolveResponse | null>(null);
  const [showKimlikModal, setShowKimlikModal] = useState(false);
  const [veliModalIndex, setVeliModalIndex] = useState<number>(0);
  const [phoneConflictByIndex, setPhoneConflictByIndex] = useState<Record<number, string>>({});
  const [emailTouchedByIndex, setEmailTouchedByIndex] = useState<Record<number, boolean>>({});
  const [highlightedFields, setHighlightedFields] = useState<Set<string>>(new Set());
  const [veliDistrictsByCity, setVeliDistrictsByCity] = useState<Record<number, DistrictOption[]>>({});
  const veliDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const phoneDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const phoneResolveSeqRef = useRef(0);
  const suppressedPhoneByIndexRef = useRef<Record<number, string>>({});

  // Varsayılan il ve adres türü
  const defaultCity = metadata.cities?.find((c) => c.is_default) || metadata.cities?.[0];
  const defaultAddressTypeId = metadata.lookups.address_type?.[0]?.id;
  const studentAge = calculateAge(data.student.dogum_tarihi);
  const isUnder18 = studentAge !== null && studentAge < 18;

  const ensureCityDistricts = useCallback(async (cityId?: number) => {
    if (!cityId || veliDistrictsByCity[cityId]) return;
    try {
      const res = await apiFetch<{ districts?: DistrictOption[] } | DistrictOption[]>(
        `/api/ogrenci-kayit/districts/?city_id=${cityId}`,
      );
      if (res.success && res.data) {
        const list = Array.isArray(res.data) ? res.data : res.data.districts || [];
        setVeliDistrictsByCity((prev) => ({
          ...prev,
          [cityId]: list.map((item) => ({ id: item.id, ad: item.ad || "" })),
        }));
      }
    } catch {
      // ignore — text fallback available
    }
  }, [veliDistrictsByCity]);

  // Öğrenci adresini göster
  const getOgrenciAdresBilgisi = () => {
    const { address } = data;
    const il = metadata.cities?.find((c) => c.id === address.il);
    const ilce = address.ilce
      ? districts.find((d) => d.id === address.ilce)?.ad || address.ilce_adi || "Belirtilmemiş"
      : address.ilce_adi || "Belirtilmemiş";

    return {
      il: il?.name || "Belirtilmemiş",
      ilce,
      acik_adres: address.acik_adres || "Belirtilmemiş",
      posta_kodu: address.posta_kodu || "",
    };
  };

  const handleVeliSecimi = (secim: "self" | "add") => {
    if (secim === "self") {
      if (isUnder18) return;
      onChange({ ...data, veliSecimi: "self", guardians: [] });
    } else {
      if (data.guardians.length === 0) {
        onChange({
          ...data,
          veliSecimi: "add",
          guardians: [
            {
              yakinlik_turu: undefined,
              tc_kimlik_no: "",
              ad: "",
              soyad: "",
              telefon: "",
              telefonlar: ensureTelefonlar(null, ""),
              email: "",
              meslek: "",
              is_sms_enabled: true,
              is_email_enabled: true,
              sms_bildirimleri: [...DEFAULT_SMS_CHANNELS],
              adres_ayni_mi: true,
              adres: undefined,
            },
          ],
        });
      } else {
        onChange({ ...data, veliSecimi: "add" });
      }
    }
  };

  const handleTcChange = (index: number, value: string) => {
    const cleanValue = value.replace(/\D/g, "").slice(0, 11);
    const newGuardians = [...data.guardians];
    newGuardians[index] = { ...newGuardians[index], tc_kimlik_no: cleanValue };
    onChange({ ...data, guardians: newGuardians });

    // Debounce ile veli TC kontrolü
    if (veliDebounceRef.current) clearTimeout(veliDebounceRef.current);
    if (cleanValue.length === 11 && validateTcKimlik(cleanValue)) {
      veliDebounceRef.current = setTimeout(() => checkVeliKimlik(cleanValue, index), 300);
    } else {
      setVeliTcResult(null);
      setKimlikResult(null);
    }
  };

  const checkVeliKimlik = useCallback(async (tc: string, index: number) => {
    setVeliTcChecking(index);
    try {
      const [kimlikRes, veliRes] = await Promise.all([
        resolveKimlik({ tc, context: "veli" }),
        apiFetch<VeliTcCheckResponse>(`/api/ogrenci-kayit/veli-tc-check/?tc=${tc}`),
      ]);
      const kimlik = kimlikRes.success ? kimlikRes.data ?? null : null;
      const veliCheck = veliRes.success ? veliRes.data ?? null : null;
      setKimlikResult(kimlik);
      setVeliTcResult(veliCheck);
      if (kimlik?.found || veliCheck?.found) {
        setVeliModalIndex(index);
        setShowKimlikModal(true);
      }
    } catch {
      // silently ignore
    } finally {
      setVeliTcChecking(null);
    }
  }, []);

  const checkVeliPhone = useCallback(
    async (phone: string, index: number, excludeKisiId?: number) => {
      const digits = digitsOnlyPhone(phone);
      if (digits.length < 10) {
        delete suppressedPhoneByIndexRef.current[index];
        setPhoneConflictByIndex((prev) => {
          const next = { ...prev };
          delete next[index];
          return next;
        });
        return;
      }
      const suppressed = suppressedPhoneByIndexRef.current[index];
      if (suppressed && digits !== suppressed) {
        delete suppressedPhoneByIndexRef.current[index];
      } else if (suppressed && digits === suppressed) {
        return;
      }
      const seq = ++phoneResolveSeqRef.current;
      setVeliTcChecking(index);
      try {
        const res = await resolveKimlik({
          telefon: digits,
          context: "veli",
          exclude_kisi_id: excludeKisiId,
        });
        if (seq !== phoneResolveSeqRef.current) return;
        if (res.success && res.data?.found) {
          if (suppressedPhoneByIndexRef.current[index] === digits) return;
          setKimlikResult(res.data);
          setVeliModalIndex(index);
          setPhoneConflictByIndex((prev) => ({
            ...prev,
            [index]: "Bu telefon numarası başka bir kişiye ait.",
          }));
          setShowKimlikModal(true);
        } else {
          setPhoneConflictByIndex((prev) => {
            const next = { ...prev };
            delete next[index];
            return next;
          });
        }
      } finally {
        if (seq === phoneResolveSeqRef.current) setVeliTcChecking(null);
      }
    },
    [],
  );

  // Component unmount temizliği
  useEffect(() => {
    return () => {
      if (veliDebounceRef.current) clearTimeout(veliDebounceRef.current);
      if (phoneDebounceRef.current) clearTimeout(phoneDebounceRef.current);
    };
  }, []);

  const modalKimlik = mergeKimlikForVeli(kimlikResult, veliTcResult);

  const applyKimlikVeli = () => {
    if (!modalKimlik) return;
    const ortak = modalKimlik.ortak_alanlar || {};
    const veliRol = pickVeliRol(modalKimlik.roller);
    const idx = veliModalIndex;
    const newGuardians = [...data.guardians];
    const phone =
      ortak.telefon || veliRol?.telefon || veliTcResult?.veli?.telefon || newGuardians[idx].telefon;
    newGuardians[idx] = {
      ...newGuardians[idx],
      kisi_id: modalKimlik.kisi?.id || veliTcResult?.veli?.kisi_id || undefined,
      tc_locked: true,
      tc_kimlik_no: ortak.tc_kimlik_no || newGuardians[idx].tc_kimlik_no,
      ad: ortak.ad || veliRol?.ad || newGuardians[idx].ad,
      soyad: ortak.soyad || veliRol?.soyad || newGuardians[idx].soyad,
      telefon: phone,
      telefonlar: ensureTelefonlar(newGuardians[idx].telefonlar, phone),
      email: ortak.email || veliRol?.email || veliTcResult?.veli?.email || newGuardians[idx].email,
      meslek: veliRol?.meslek || veliTcResult?.veli?.meslek || newGuardians[idx].meslek,
    };
    onChange({ ...data, guardians: newGuardians });
    setPhoneConflictByIndex((prev) => {
      const next = { ...prev };
      delete next[idx];
      return next;
    });
    flashHighlightedFields(
      [`g${idx}_ad`, `g${idx}_soyad`, `g${idx}_telefon`, `g${idx}_email`, `g${idx}_tc`],
      setHighlightedFields,
    );
    if (phoneDebounceRef.current) clearTimeout(phoneDebounceRef.current);
    phoneResolveSeqRef.current += 1;
    const digits = digitsOnlyPhone(phone);
    if (digits.length >= 10) suppressedPhoneByIndexRef.current[idx] = digits;
    setShowKimlikModal(false);
  };

  const handleFieldChange = (index: number, field: string, value: any) => {
    const newGuardians = [...data.guardians];
    newGuardians[index] = { ...newGuardians[index], [field]: value };
    onChange({ ...data, guardians: newGuardians });
  };

  const getGuardianSmsChannels = (guardian: WizardData["guardians"][number]) =>
    Array.isArray(guardian.sms_bildirimleri)
      ? guardian.sms_bildirimleri
      : guardian.is_sms_enabled
        ? DEFAULT_SMS_CHANNELS
        : [];

  const handleToggleSmsChannel = (index: number, channel: string) => {
    const newGuardians = [...data.guardians];
    const current = getGuardianSmsChannels(newGuardians[index]);
    const next = current.includes(channel)
      ? current.filter((c) => c !== channel)
      : [...current, channel];
    newGuardians[index] = {
      ...newGuardians[index],
      sms_bildirimleri: next,
      is_sms_enabled: next.length > 0,
    };
    onChange({ ...data, guardians: newGuardians });
  };

  const handleAdresSecimi = (index: number, ayniMi: boolean) => {
    const newGuardians = [...data.guardians];
    if (ayniMi) {
      newGuardians[index] = {
        ...newGuardians[index],
        adres_ayni_mi: true,
        adres: undefined,
      };
    } else {
      newGuardians[index] = {
        ...newGuardians[index],
        adres_ayni_mi: false,
        adres: {
          adres_turu: defaultAddressTypeId,
          il: defaultCity?.id,
          ilce: undefined,
          ilce_adi: "",
          posta_kodu: "",
          acik_adres: "",
        },
      };
      if (defaultCity?.id) void ensureCityDistricts(defaultCity.id);
    }
    onChange({ ...data, guardians: newGuardians });
  };

  const handleAdresFieldChange = (index: number, field: keyof GuardianAddressData, value: any) => {
    const newGuardians = [...data.guardians];
    const currentAdres = newGuardians[index].adres || {
      adres_turu: defaultAddressTypeId,
      il: defaultCity?.id,
      ilce: undefined,
      ilce_adi: "",
      posta_kodu: "",
      acik_adres: "",
    };

    if (field === "il") {
      const nextCityId = value ? Number(value) : undefined;
      newGuardians[index] = {
        ...newGuardians[index],
        adres: { ...currentAdres, il: nextCityId, ilce: undefined, ilce_adi: "" },
      };
      if (nextCityId) void ensureCityDistricts(nextCityId);
    } else {
      newGuardians[index] = {
        ...newGuardians[index],
        adres: { ...currentAdres, [field]: value },
      };
    }
    onChange({ ...data, guardians: newGuardians });
  };

  const addGuardian = () => {
    if (data.guardians.length >= 3) return;
    onChange({
      ...data,
      guardians: [
        ...data.guardians,
        {
          yakinlik_turu: undefined,
          tc_kimlik_no: "",
          ad: "",
          soyad: "",
          telefon: "",
          telefonlar: ensureTelefonlar(null, ""),
          email: "",
          meslek: "",
          is_sms_enabled: true,
          is_email_enabled: true,
          sms_bildirimleri: [...DEFAULT_SMS_CHANNELS],
          adres_ayni_mi: true,
          adres: undefined,
        },
      ],
    });
  };

  const removeGuardian = (index: number) => {
    if (data.guardians.length <= 1) return;
    const newGuardians = data.guardians.filter((_, i) => i !== index);
    onChange({ ...data, guardians: newGuardians });
  };

  const ogrenciAdres = getOgrenciAdresBilgisi();

  return (
    <div className="wizard-step-content">
      <div className="step-header">
        <div className="step-icon purple">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
        </div>
        <div>
          <h3>Veli Bilgileri</h3>
          <p>Öğrencinin veli/vasi bilgilerini girin</p>
        </div>
      </div>

      {/* Veli Seçimi */}
      {data.veliSecimi === null && (
        <div className="veli-secim-container">
          <h4 className="secim-baslik">Veli durumunu seçin</h4>
          {isUnder18 && (
            <div className="oyk-banner is-warn" style={{ marginBottom: 16 }}>
              Öğrenci <strong>{studentAge} yaşında</strong> olduğu için kendi velisi olarak kaydedilemez. Lütfen veli bilgisi ekleyin.
            </div>
          )}
          <div className="veli-secim-grid">
            <button
              type="button"
              className="veli-secim-card"
              disabled={isUnder18}
              onClick={() => handleVeliSecimi('self')}
            >
              <div className="secim-icon green">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
              </div>
              <h5>Öğrenci Kendi Velisi</h5>
              <p>
                {isUnder18
                  ? "18 yaş altı öğrenciler için kullanılamaz"
                  : "18 yaş üstü öğrenci kendi velisi olarak kaydedilecek"}
              </p>
            </button>
            
            <button
              type="button"
              className="veli-secim-card"
              onClick={() => handleVeliSecimi('add')}
            >
              <div className="secim-icon purple">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="8.5" cy="7" r="4" />
                  <line x1="20" y1="8" x2="20" y2="14" />
                  <line x1="23" y1="11" x2="17" y2="11" />
                </svg>
              </div>
              <h5>Veli Ekle</h5>
              <p>Öğrenci için veli/vasi bilgilerini gireceksiniz</p>
            </button>
          </div>
          {errors.veli_secimi && <div className="oyk-banner is-danger" style={{ marginTop: 14 }}>{errors.veli_secimi}</div>}
        </div>
      )}

      {/* Öğrenci Kendi Velisi */}
      {data.veliSecimi === 'self' && (
        <div className="veli-self-info">
          {isUnder18 ? (
            <div className="oyk-banner is-danger" style={{ marginBottom: 16 }}>
              <div>
                <strong>Yaş sınırı uyarısı:</strong>{" "}
                {data.student.ad} {data.student.soyad} ({studentAge} yaş) 18 yaşından küçük olduğu için
                kendi velisi olamaz. Lütfen seçimi değiştirip veli ekleyin.
              </div>
            </div>
          ) : (
            <div className="oyk-banner is-good" style={{ marginBottom: 16 }}>
              <div>
                <strong>Öğrenci Kendi Velisi Olarak Kaydedilecek</strong> —{" "}
                {data.student.ad} {data.student.soyad}
                {studentAge !== null ? ` (${studentAge} yaş)` : ""} kendi velisi olarak sisteme kaydedilecektir.
              </div>
            </div>
          )}
          {errors.veli_secimi && <div className="oyk-banner is-danger" style={{ marginBottom: 14 }}>{errors.veli_secimi}</div>}
          
          <button
            type="button"
            className="wizard-btn-secondary"
            onClick={() => onChange({ ...data, veliSecimi: null })}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            Seçimi Değiştir
          </button>
        </div>
      )}

      {/* Veli Ekleme Formu */}
      {data.veliSecimi === 'add' && (
        <>
          <button
            type="button"
            className="wizard-btn-secondary mb-4"
            onClick={() => onChange({ ...data, veliSecimi: null })}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            Seçimi Değiştir
          </button>

          {data.guardians.map((guardian, index) => (
            <div key={index} className="guardian-card">
              <div className="guardian-card-header">
                <h4>{index + 1}. Veli</h4>
                {data.guardians.length > 1 && (
                  <button
                    type="button"
                    className="wizard-btn-danger-sm"
                    onClick={() => removeGuardian(index)}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    </svg>
                    Kaldır
                  </button>
                )}
              </div>

              <div className="wizard-form-grid">
                {/* Yakınlık Türü */}
                <div className="wizard-field">
                  <label className="wizard-label required">Yakınlık Türü</label>
                  <AuraSelect
                    value={guardian.yakinlik_turu ? String(guardian.yakinlik_turu) : ""}
                    placeholder="Seçiniz"
                    options={[
                      { value: "", label: "Seçiniz" },
                      ...(metadata.lookups.guardian_type || []).map((option: LookupOption) => ({
                        value: String(option.id),
                        label: option.label,
                      })),
                    ]}
                    onChange={(val) =>
                      handleFieldChange(index, "yakinlik_turu", val ? Number(val) : undefined)
                    }
                  />
                  {errors["guardian_" + index + "_yakinlik_turu"] && (
                    <span className="wizard-error">{errors["guardian_" + index + "_yakinlik_turu"]}</span>
                  )}
                </div>

                {/* TC Kimlik No */}
                <div className="wizard-field">
                  <label className="wizard-label required">TC Kimlik No</label>
                  <div className="tc-input-wrapper">
                    <input
                      type="text"
                      className={kimlikFieldClass(
                        `wizard-input ${errors["guardian_" + index + "_tc_kimlik_no"] ? "error" : ""}`,
                        `g${index}_tc`,
                        highlightedFields,
                      ) + tcReadonlyClass(Boolean(guardian.tc_locked))}
                      value={guardian.tc_kimlik_no}
                      maxLength={11}
                      placeholder="11 haneli TC Kimlik No"
                      readOnly={Boolean(guardian.tc_locked)}
                      onChange={(e) => {
                        if (guardian.tc_locked) return;
                        handleTcChange(index, e.target.value);
                      }}
                    />
                    {veliTcChecking === index && (
                      <div className="tc-spinner">
                        <svg className="spinner-svg" viewBox="0 0 24 24">
                          <circle cx="12" cy="12" r="10" fill="none" stroke="#0262a7" strokeWidth="3" strokeDasharray="31" strokeLinecap="round" />
                        </svg>
                      </div>
                    )}
                  </div>
                  {guardian.tc_locked && (
                    <span className="kimlik-tc-hint">
                      TC Kimlik Numarası sistemde tekil kimlik olarak kullanıldığı için değiştirilemez.
                    </span>
                  )}
                  {guardian.tc_kimlik_no.length === 11 && !validateTcKimlik(guardian.tc_kimlik_no) && (
                    <span className="wizard-warning">Geçersiz TC Kimlik No</span>
                  )}
                  {errors["guardian_" + index + "_tc_kimlik_no"] && (
                    <span className="wizard-error">{errors["guardian_" + index + "_tc_kimlik_no"]}</span>
                  )}
                </div>

                {/* Ad */}
                <div className="wizard-field">
                  <label className="wizard-label required">Ad</label>
                  <input
                    type="text"
                    className={kimlikFieldClass(
                      `wizard-input ${errors["guardian_" + index + "_ad"] ? "error" : ""}`,
                      `g${index}_ad`,
                      highlightedFields,
                    )}
                    value={guardian.ad}
                    placeholder="Veli adı"
                    onChange={(e) => handleFieldChange(index, "ad", titleCase(e.target.value))}
                  />
                  {errors["guardian_" + index + "_ad"] && (
                    <span className="wizard-error">{errors["guardian_" + index + "_ad"]}</span>
                  )}
                </div>

                {/* Soyad */}
                <div className="wizard-field">
                  <label className="wizard-label required">Soyad</label>
                  <input
                    type="text"
                    className={kimlikFieldClass(
                      `wizard-input ${errors["guardian_" + index + "_soyad"] ? "error" : ""}`,
                      `g${index}_soyad`,
                      highlightedFields,
                    )}
                    value={guardian.soyad}
                    placeholder="Veli soyadı"
                    onChange={(e) => handleFieldChange(index, "soyad", titleCase(e.target.value))}
                  />
                  {errors["guardian_" + index + "_soyad"] && (
                    <span className="wizard-error">{errors["guardian_" + index + "_soyad"]}</span>
                  )}
                </div>

                {/* Telefonlar */}
                <div className="wizard-field full-width">
                  <VeliTelefonEditor
                    idPrefix={`g${index}`}
                    value={ensureTelefonlar(guardian.telefonlar, guardian.telefon)}
                    error={errors["guardian_" + index + "_telefon"]}
                    onChange={(telefonlar) => {
                      const newGuardians = [...data.guardians];
                      const telefon = whatsappDefaultPhone(telefonlar);
                      newGuardians[index] = { ...newGuardians[index], telefonlar, telefon };
                      onChange({ ...data, guardians: newGuardians });
                      if (telefon) checkVeliPhone(telefon, index, guardian.kisi_id);
                    }}
                  />
                  {phoneConflictByIndex[index] && (
                    <span className="kimlik-phone-error">{phoneConflictByIndex[index]}</span>
                  )}
                  {(() => {
                    const sDigits = normalizeTrPhoneDigits(data.student.telefon);
                    const gDigits = normalizeTrPhoneDigits(guardian.telefon);
                    if (sDigits.length === 10 && gDigits.length === 10 && sDigits === gDigits) {
                      return (
                        <div className="oyk-banner is-warn" style={{ marginTop: 8 }}>
                          Öğrencinin telefonu ile velinin telefonu aynı görünüyor. Farklı bir numaranız varsa ayrı girmeniz önerilir.
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>

                {/* E-posta */}
                <div className="wizard-field">
                  <label className="wizard-label">E-posta</label>
                  <input
                    type="email"
                    className={kimlikFieldClass(
                      `wizard-input${
                        errors["guardian_" + index + "_email"] ||
                        (emailTouchedByIndex[index] && !isValidEmail(guardian.email))
                          ? " error"
                          : ""
                      }`,
                      `g${index}_email`,
                      highlightedFields,
                    )}
                    value={guardian.email}
                    placeholder="veli@email.com"
                    onChange={(e) => handleFieldChange(index, "email", e.target.value)}
                    onBlur={() =>
                      setEmailTouchedByIndex((prev) => ({ ...prev, [index]: true }))
                    }
                  />
                  {(errors["guardian_" + index + "_email"] ||
                    (emailTouchedByIndex[index] && !isValidEmail(guardian.email))) && (
                    <span className="wizard-error">
                      {errors["guardian_" + index + "_email"] ||
                        "Geçerli bir e-posta adresi giriniz"}
                    </span>
                  )}
                </div>

                {/* Meslek */}
                <div className="wizard-field">
                  <label className="wizard-label">Meslek</label>
                  <input
                    type="text"
                    className="wizard-input"
                    value={guardian.meslek}
                    placeholder="Meslek"
                    onChange={(e) => handleFieldChange(index, "meslek", e.target.value)}
                  />
                </div>

                {/* Bildirim Tercihleri */}
                <div className="wizard-field full-width">
                  <label className="wizard-label">Otomatik Bildirimler (WhatsApp / SMS & E-posta)</label>
                  <div className="oyk-notif-grid">
                    {SMS_CHANNELS.map((ch) => {
                      const active = getGuardianSmsChannels(guardian).includes(ch.key);
                      return (
                        <button
                          key={ch.key}
                          type="button"
                          className={`oyk-toggle-card${active ? " is-on" : ""}`}
                          aria-pressed={active}
                          onClick={() => handleToggleSmsChannel(index, ch.key)}
                        >
                          <div className="oyk-toggle-copy">
                            <span className="oyk-toggle-title">{ch.title}</span>
                            <span className="oyk-toggle-desc">{ch.desc}</span>
                          </div>
                          <span className={`oyk-switch${active ? " is-on" : ""}`} aria-hidden="true" />
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className={`oyk-toggle-card is-brand${guardian.is_email_enabled ? " is-on" : ""}`}
                      aria-pressed={guardian.is_email_enabled}
                      onClick={() => handleFieldChange(index, "is_email_enabled", !guardian.is_email_enabled)}
                    >
                      <div className="oyk-toggle-copy">
                        <span className="oyk-toggle-title">E-posta Bildirimleri</span>
                        <span className="oyk-toggle-desc">Bilgilendirmeleri e-posta ile de ilet</span>
                      </div>
                      <span className={`oyk-switch is-brand${guardian.is_email_enabled ? " is-on" : ""}`} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Veli Adresi Bölümü */}
              <div className="veli-adres-section">
                <h5 className="section-title">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                    <circle cx="12" cy="10" r="3" />
                  </svg>
                  Veli Adresi
                </h5>

                {/* Adres Seçimi */}
                <div className="adres-secim-group">
                  <label className="adres-secim-option">
                    <input
                      type="radio"
                      name={"adres_secim_" + index}
                      checked={guardian.adres_ayni_mi}
                      onChange={() => handleAdresSecimi(index, true)}
                    />
                    <span className="radio-label">Öğrenci adresi ile aynı</span>
                  </label>
                  <label className="adres-secim-option">
                    <input
                      type="radio"
                      name={"adres_secim_" + index}
                      checked={!guardian.adres_ayni_mi}
                      onChange={() => handleAdresSecimi(index, false)}
                    />
                    <span className="radio-label">Farklı adres gir</span>
                  </label>
                </div>

                {/* Öğrenci Adresi Gösterimi */}
                {guardian.adres_ayni_mi && (
                  <div className="ogrenci-adres-preview">
                    <div className="adres-preview-header">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                        <polyline points="22 4 12 14.01 9 11.01" />
                      </svg>
                      <span>Öğrenci Adresi Kullanılacak</span>
                    </div>
                    <div className="adres-detay">
                      <p><strong>İl:</strong> {ogrenciAdres.il}</p>
                      <p><strong>İlçe:</strong> {ogrenciAdres.ilce}</p>
                      <p><strong>Açık Adres:</strong> {ogrenciAdres.acik_adres}</p>
                      {ogrenciAdres.posta_kodu && <p><strong>Posta Kodu:</strong> {ogrenciAdres.posta_kodu}</p>}
                    </div>
                  </div>
                )}

                {/* Farklı Adres Formu */}
                {!guardian.adres_ayni_mi && guardian.adres && (() => {
                  const guardianCityId = guardian.adres.il;
                  const guardianDistricts = guardianCityId ? veliDistrictsByCity[guardianCityId] || [] : [];
                  return (
                    <div className="veli-adres-form">
                      <div className="wizard-form-grid">
                        {/* İl */}
                        <div className="wizard-field">
                          <label className="wizard-label required">İl</label>
                          <AuraSelect
                            value={guardian.adres.il ? String(guardian.adres.il) : ""}
                            placeholder="Seçiniz"
                            options={[
                              { value: "", label: "Seçiniz" },
                              ...(metadata.cities || []).map((city) => ({
                                value: String(city.id),
                                label: city.name,
                              })),
                            ]}
                            onChange={(val) =>
                              handleAdresFieldChange(index, "il", val ? Number(val) : undefined)
                            }
                          />
                          {errors["guardian_" + index + "_adres_il"] && (
                            <span className="wizard-error">{errors["guardian_" + index + "_adres_il"]}</span>
                          )}
                        </div>

                        {/* İlçe */}
                        <div className="wizard-field">
                          <label className="wizard-label">İlçe</label>
                          {guardianDistricts.length > 0 ? (
                            <AuraSelect
                              value={guardian.adres.ilce ? String(guardian.adres.ilce) : ""}
                              placeholder="Seçiniz"
                              options={[
                                { value: "", label: "Seçiniz" },
                                ...guardianDistricts.map((d) => ({
                                  value: String(d.id),
                                  label: d.ad,
                                })),
                              ]}
                              onChange={(val) => {
                                const picked = guardianDistricts.find((d) => String(d.id) === val);
                                const newGuardians = [...data.guardians];
                                if (newGuardians[index].adres) {
                                  newGuardians[index] = {
                                    ...newGuardians[index],
                                    adres: {
                                      ...newGuardians[index].adres!,
                                      ilce: val ? Number(val) : undefined,
                                      ilce_adi: picked?.ad || "",
                                    },
                                  };
                                  onChange({ ...data, guardians: newGuardians });
                                }
                              }}
                            />
                          ) : (
                            <input
                              type="text"
                              className="wizard-input"
                              value={guardian.adres.ilce_adi || ""}
                              placeholder="İlçe adını girin"
                              onChange={(e) =>
                                handleAdresFieldChange(index, "ilce_adi", formatAddress(e.target.value))
                              }
                            />
                          )}
                        </div>

                        {/* Posta Kodu */}
                        <div className="wizard-field">
                          <label className="wizard-label">Posta Kodu</label>
                          <input
                            type="text"
                            className="wizard-input"
                            value={guardian.adres.posta_kodu}
                            placeholder="Posta kodu"
                            maxLength={5}
                            onChange={(e) =>
                              handleAdresFieldChange(index, "posta_kodu", e.target.value.replace(/\D/g, ""))
                            }
                          />
                        </div>

                        {/* Açık Adres */}
                        <div className="wizard-field full-width">
                          <label className="wizard-label required">Açık Adres</label>
                          <textarea
                            className={`wizard-textarea ${errors["guardian_" + index + "_adres_acik_adres"] ? "error" : ""}`}
                            value={guardian.adres.acik_adres}
                            placeholder="Mahalle, sokak, bina no, daire no vb."
                            rows={3}
                            onChange={(e) =>
                              handleAdresFieldChange(index, "acik_adres", formatAddress(e.target.value))
                            }
                          />
                          {errors["guardian_" + index + "_adres_acik_adres"] && (
                            <span className="wizard-error">{errors["guardian_" + index + "_adres_acik_adres"]}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          ))}

          {data.guardians.length < 3 && (
            <button type="button" className="wizard-btn-add" onClick={addGuardian}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 8v8M8 12h8" />
              </svg>
              Veli Ekle
            </button>
          )}
        </>
      )}

      <style jsx>{`
        .veli-secim-container {
          padding: 20px 0;
        }

        .secim-baslik {
          font-size: 16px;
          font-weight: 600;
          color: var(--text-primary);
          margin-bottom: 20px;
          text-align: center;
        }

        .veli-secim-grid {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 20px;
        }

        @media (max-width: 640px) {
          .veli-secim-grid {
            grid-template-columns: 1fr;
          }
        }

        .veli-secim-card {
          display: flex;
          flex-direction: column;
          align-items: center;
          padding: 30px 20px;
          background: var(--bg-secondary);
          border: 2px solid var(--border-color);
          border-radius: 12px;
          cursor: pointer;
          transition: all 0.2s ease;
          text-align: center;
        }

        .veli-secim-card:hover {
          border-color: var(--primary-color);
          background: var(--bg-hover);
          transform: translateY(-2px);
        }

        .secim-icon {
          width: 64px;
          height: 64px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-bottom: 16px;
        }

        .secim-icon.green {
          background: rgba(16, 185, 129, 0.1);
          color: #10b981;
        }

        .secim-icon.purple {
          background: rgba(139, 92, 246, 0.1);
          color: #8b5cf6;
        }

        .veli-secim-card h5 {
          font-size: 16px;
          font-weight: 600;
          color: var(--text-primary);
          margin-bottom: 8px;
        }

        .veli-secim-card p {
          font-size: 13px;
          color: var(--text-secondary);
          margin: 0;
        }

        .veli-self-info {
          padding: 20px 0;
        }

        .info-card {
          display: flex;
          gap: 16px;
          padding: 20px;
          border-radius: 12px;
          margin-bottom: 20px;
        }

        .info-card.success {
          background: rgba(16, 185, 129, 0.1);
          border: 1px solid rgba(16, 185, 129, 0.2);
        }

        .info-icon {
          flex-shrink: 0;
          width: 48px;
          height: 48px;
          border-radius: 50%;
          background: rgba(16, 185, 129, 0.2);
          color: #10b981;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .info-content h4 {
          font-size: 15px;
          font-weight: 600;
          color: #10b981;
          margin-bottom: 8px;
        }

        .info-content p {
          font-size: 14px;
          color: var(--text-secondary);
          margin: 0;
        }

        .mb-4 {
          margin-bottom: 16px;
        }

        .veli-adres-section {
          margin-top: 24px;
          padding-top: 24px;
          border-top: 1px solid var(--border-color);
        }

        .section-title {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 15px;
          font-weight: 600;
          color: var(--text-primary);
          margin-bottom: 16px;
        }

        .adres-secim-group {
          display: flex;
          gap: 24px;
          margin-bottom: 16px;
        }

        .adres-secim-option {
          display: flex;
          align-items: center;
          gap: 8px;
          cursor: pointer;
        }

        .adres-secim-option input[type="radio"] {
          width: 18px;
          height: 18px;
          accent-color: var(--primary-color);
        }

        .radio-label {
          font-size: 14px;
          color: var(--text-primary);
        }

        .ogrenci-adres-preview {
          background: rgba(59, 130, 246, 0.05);
          border: 1px solid rgba(59, 130, 246, 0.2);
          border-radius: 8px;
          padding: 16px;
        }

        .adres-preview-header {
          display: flex;
          align-items: center;
          gap: 8px;
          color: #3b82f6;
          font-weight: 500;
          font-size: 14px;
          margin-bottom: 12px;
        }

        .adres-detay {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 8px;
        }

        .adres-detay p {
          font-size: 13px;
          color: var(--text-secondary);
          margin: 0;
        }

        .adres-detay p:last-child {
          grid-column: 1 / -1;
        }

        .veli-adres-form {
          margin-top: 16px;
          padding: 16px;
          background: var(--bg-secondary);
          border-radius: 8px;
        }
      `}</style>

      <KisiBulunduModal
        open={showKimlikModal}
        result={modalKimlik}
        context="veli"
        loading={veliTcChecking !== null}
        onApply={applyKimlikVeli}
        onClose={() => {
          const idx = veliModalIndex;
          const phone = data.guardians[idx]?.telefon || "";
          const digits = digitsOnlyPhone(phone);
          if (phoneDebounceRef.current) clearTimeout(phoneDebounceRef.current);
          phoneResolveSeqRef.current += 1;
          if (digits.length >= 10) suppressedPhoneByIndexRef.current[idx] = digits;
          setKimlikResult(null);
          setShowKimlikModal(false);
        }}
        onChangeNumber={() => {
          const idx = veliModalIndex;
          if (resolveConflictResetField(modalKimlik) === "tc") {
            if (veliDebounceRef.current) clearTimeout(veliDebounceRef.current);
            const newGuardians = [...data.guardians];
            newGuardians[idx] = { ...newGuardians[idx], tc_kimlik_no: "" };
            onChange({ ...data, guardians: newGuardians });
            setVeliTcResult(null);
            setKimlikResult(null);
            setShowKimlikModal(false);
            return;
          }
          const phone = data.guardians[idx]?.telefon || "";
          const digits = digitsOnlyPhone(phone);
          if (phoneDebounceRef.current) clearTimeout(phoneDebounceRef.current);
          phoneResolveSeqRef.current += 1;
          if (digits.length >= 10) suppressedPhoneByIndexRef.current[idx] = digits;
          const newGuardians = [...data.guardians];
          const existing = ensureTelefonlar(newGuardians[idx].telefonlar, phone);
          const matched = Boolean(digits && existing.some((row) => digitsOnlyPhone(row.numara) === digits));
          const telefonlar = matched
            ? existing.map((row) =>
                digitsOnlyPhone(row.numara) === digits ? { ...row, numara: "" } : row,
              )
            : existing.map((row, i) => (i === 0 ? { ...row, numara: "" } : row));
          newGuardians[idx] = {
            ...newGuardians[idx],
            telefon: "",
            telefonlar,
          };
          onChange({ ...data, guardians: newGuardians });
          setPhoneConflictByIndex((prev) => {
            const next = { ...prev };
            delete next[idx];
            return next;
          });
          setKimlikResult(null);
          setShowKimlikModal(false);
        }}
      />
    </div>
  );
}
