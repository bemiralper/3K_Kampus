"use client";

import { useState } from "react";
import { useKurum } from "@/lib/contexts/KurumContext";
import SchoolAutocomplete from "@/components/okul/SchoolAutocomplete";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import AppDatePicker from "@/components/ui/AppDatePicker";
import { LookupOption, MetadataResponse, WizardData } from "../types";

interface KurumsalStepProps {
  data: WizardData;
  metadata: MetadataResponse;
  errors: Record<string, string>;
  onChange: (data: WizardData) => void;
  onStudentNumberRefresh: (sinifSeviyesiId?: number) => void;
}

export default function KurumsalStep({ 
  data, 
  metadata, 
  errors, 
  onChange, 
  onStudentNumberRefresh 
}: KurumsalStepProps) {
  const { activeSube } = useKurum();
  const [noEditable, setNoEditable] = useState(false);
  const selectedSeviye = metadata.sinif_seviyeleri.find(
    (seviye) => seviye.id === data.enrollment.sinif_seviyesi
  );

  const isMezun =
    selectedSeviye?.ad?.toLowerCase().includes("mezun") ||
    selectedSeviye?.kod?.toLowerCase().includes("mezun");
  const schoolLabel = isMezun ? "Mezun Olduğu Okul" : "Geldiği Okul";

  const filteredSiniflar = (metadata.siniflar || []).filter((sinif) => {
    if (data.enrollment.egitim_yili && sinif.egitim_yili_id !== data.enrollment.egitim_yili) return false;
    if (data.enrollment.sinif_seviyesi && sinif.sinif_seviyesi_id !== data.enrollment.sinif_seviyesi) return false;
    if (selectedSeviye?.has_alan && data.enrollment.alan) {
      if (sinif.alan_id && sinif.alan_id !== data.enrollment.alan) return false;
    }
    return true;
  });

  return (
    <div className="wizard-step-content">
      <div className="step-header">
        <div className="step-icon green">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
            <path d="M6 12v5c3 3 9 3 12 0v-5" />
          </svg>
        </div>
        <div>
          <h3>Kurumsal Bilgiler</h3>
          <p>Öğrencinin eğitim ve kayıt bilgilerini girin</p>
        </div>
      </div>

      {!activeSube && (
        <div className="oyk-banner is-danger">
          Okul listesi ve paket seçimi için üst menüden <strong>şube seçin</strong>.
        </div>
      )}

      <div className="wizard-form-grid">
        {/* Öğrenci Numarası - Otomatik Üret */}
        <div className="wizard-field">
          <div className="oyk-label-bar">
            <label className="wizard-label required">Öğrenci Numarası</label>
            <button
              type="button"
              className="oyk-mini-link"
              onClick={() => setNoEditable((v) => !v)}
            >
              {noEditable ? "Kilitle" : "Düzenle"}
            </button>
          </div>
          <input
            type="text"
            readOnly={!noEditable && Boolean(data.enrollment.ogrenci_no)}
            className={`wizard-input ${errors.ogrenci_no ? 'error' : ''}`}
            value={data.enrollment.ogrenci_no}
            maxLength={5}
            placeholder="Sınıf seçilince otomatik üretilir"
            onChange={(e) =>
              onChange({
                ...data,
                enrollment: {
                  ...data.enrollment,
                  ogrenci_no: e.target.value.replace(/\D/g, "").slice(0, 5),
                },
              })
            }
          />
          <small className="oyk-field-help">
            Otomatik atanır; değiştirmek için &quot;Düzenle&quot;ye tıklayın.
          </small>
          {errors.ogrenci_no && <span className="wizard-error">{errors.ogrenci_no}</span>}
        </div>

        {/* Eğitim Yılı - Disabled (Aktif olan) */}
        <div className="wizard-field">
          <label className="wizard-label required">Eğitim Yılı</label>
          <AuraSelect
            value={data.enrollment.egitim_yili ? String(data.enrollment.egitim_yili) : ""}
            disabled
            placeholder="Seçiniz"
            options={metadata.egitim_yillari.map((yil) => ({
              value: String(yil.id),
              label: `${yil.yil}${yil.aktif_mi ? ' (Aktif)' : ''}`,
            }))}
            onChange={() => {}}
          />
          <small className="oyk-field-help">
            Üst menüde seçili eğitim yılı otomatik kullanılır
          </small>
        </div>

        {/* Sınıf Seviyesi */}
        <div className="wizard-field">
          <label className="wizard-label required">Sınıf Seviyesi</label>
          <AuraSelect
            value={data.enrollment.sinif_seviyesi ? String(data.enrollment.sinif_seviyesi) : ""}
            placeholder="Seçiniz"
            options={[
              { value: "", label: "Seçiniz" },
              ...metadata.sinif_seviyeleri.map((seviye) => ({
                value: String(seviye.id),
                label: seviye.ad,
              })),
            ]}
            onChange={(val) => {
              const seviyeId = val ? Number(val) : undefined;
              onChange({
                ...data,
                enrollment: {
                  ...data.enrollment,
                  sinif_seviyesi: seviyeId,
                  alan: undefined,
                  sinif: undefined,
                },
              });
              if (seviyeId) onStudentNumberRefresh(seviyeId);
            }}
          />
          {errors.sinif_seviyesi && <span className="wizard-error">{errors.sinif_seviyesi}</span>}
        </div>

        {/* Alan (koşullu ve zorunlu) */}
        {selectedSeviye?.has_alan && (
          <div className="wizard-field">
            <label className="wizard-label required">Alan</label>
            <AuraSelect
              value={data.enrollment.alan ? String(data.enrollment.alan) : ""}
              placeholder="Seçiniz"
              options={[
                { value: "", label: "Seçiniz" },
                ...metadata.alanlar.map((alan) => ({
                  value: String(alan.id),
                  label: alan.ad,
                })),
              ]}
              onChange={(val) =>
                onChange({
                  ...data,
                  enrollment: { ...data.enrollment, alan: val ? Number(val) : undefined, sinif: undefined },
                })
              }
            />
            {errors.alan && <span className="wizard-error">{errors.alan}</span>}
          </div>
        )}

        {/* Sınıf ataması (opsiyonel) */}
        <div className="wizard-field">
          <label className="wizard-label">Sınıf</label>
          <AuraSelect
            value={data.enrollment.sinif ? String(data.enrollment.sinif) : ""}
            disabled={!data.enrollment.sinif_seviyesi}
            placeholder="Seçiniz (opsiyonel)"
            options={[
              { value: "", label: "Seçiniz (opsiyonel — manuel atama)" },
              ...filteredSiniflar.map((sinif) => ({
                value: String(sinif.id),
                label: sinif.ad,
              })),
            ]}
            onChange={(val) =>
              onChange({
                ...data,
                enrollment: {
                  ...data.enrollment,
                  sinif: val ? Number(val) : undefined,
                },
              })
            }
          />
          <small className="oyk-field-help">
            Boş bırakılırsa kayıt sınıfsız oluşturulur; sınıf daha sonra atanabilir.
          </small>
        </div>

        {/* Giriş Tarihi */}
        <div className="wizard-field">
          <label className="wizard-label required">Giriş Tarihi</label>
          <AppDatePicker
            value={data.enrollment.giris_tarihi}
            disableFuture
            allowClear={false}
            status={errors.giris_tarihi ? "error" : undefined}
            onChange={(iso) =>
              onChange({
                ...data,
                enrollment: { ...data.enrollment, giris_tarihi: iso },
              })
            }
          />
          {errors.giris_tarihi && <span className="wizard-error">{errors.giris_tarihi}</span>}
        </div>

        {/* Giriş Türü */}
        <div className="wizard-field">
          <label className="wizard-label required">Giriş Türü</label>
          <AuraSelect
            value={data.enrollment.giris_turu ? String(data.enrollment.giris_turu) : ""}
            placeholder="Seçiniz"
            options={[
              { value: "", label: "Seçiniz" },
              ...(metadata.lookups.entry_type || []).map((option: LookupOption) => ({
                value: String(option.id),
                label: option.label,
              })),
            ]}
            onChange={(val) =>
              onChange({
                ...data,
                enrollment: { ...data.enrollment, giris_turu: val ? Number(val) : undefined },
              })
            }
          />
          {errors.giris_turu && <span className="wizard-error">{errors.giris_turu}</span>}
        </div>

        {/* Okul */}
        <SchoolAutocomplete
          label={schoolLabel}
          value={data.enrollment.school_id}
          displayValue={data.enrollment.school_ad}
          placeholder="Okul adı yazarak arayın"
          onChange={(schoolId, schoolAd) =>
            onChange({
              ...data,
              enrollment: {
                ...data.enrollment,
                school_id: schoolId,
                school_ad: schoolAd,
                geldigi_okul: "",
              },
            })
          }
        />

        {/* Referans */}
        <div className="wizard-field">
          <label className="wizard-label">Referans</label>
          <input
            type="text"
            className="wizard-input"
            value={data.enrollment.referans}
            placeholder="Referans kişi veya kurum"
            onChange={(e) =>
              onChange({
                ...data,
                enrollment: { ...data.enrollment, referans: e.target.value },
              })
            }
          />
        </div>
      </div>
    </div>
  );
}
