"use client";

import { useKurum } from "@/lib/contexts/KurumContext";
import {
  DenemePaketiInfo,
  DistrictOption,
  EkHizmetInfo,
  LookupOption,
  MetadataResponse,
  PackageInfo,
  WizardData,
  YayinPaketiInfo,
} from "../types";
import { calculateAge } from "../utils";

interface LiveSummaryPanelProps {
  data: WizardData;
  metadata: MetadataResponse;
  districts: DistrictOption[];
  packages: PackageInfo[];
  ekHizmetler: EkHizmetInfo[];
  denemePaketleri: DenemePaketiInfo[];
  yayinPaketleri: YayinPaketiInfo[];
  variant: "sidebar" | "inline";
  onJumpToStep?: (stepIndex: number) => void;
}

const SMS_LABELS: Record<string, string> = {
  duyuru: "Duyuru",
  devamsizlik: "Devamsızlık",
  odeme: "Ödeme",
};

function formatPrice(val: number): string {
  return new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
    maximumFractionDigits: 0,
  }).format(val);
}

export default function LiveSummaryPanel({
  data,
  metadata,
  districts,
  packages,
  ekHizmetler,
  denemePaketleri,
  yayinPaketleri,
  variant,
  onJumpToStep,
}: LiveSummaryPanelProps) {
  const { activeSube } = useKurum();

  const lookup = (category: string, id?: number) => {
    if (!id) return "";
    return metadata.lookups[category]?.find((o: LookupOption) => o.id === id)?.label || "";
  };

  const fullName = `${data.student.ad} ${data.student.soyad}`.trim();
  const initials =
    `${data.student.ad.charAt(0)}${data.student.soyad.charAt(0)}`.toLocaleUpperCase("tr-TR") || "Ö";
  const age = calculateAge(data.student.dogum_tarihi);
  const kayitTuru = lookup("registration_type", data.student.kayit_turu);
  const cinsiyet = lookup("gender", data.student.cinsiyet);

  const cityName = metadata.cities?.find((c) => c.id === data.address.il)?.name || "";
  const districtName = data.address.ilce
    ? districts.find((d) => d.id === data.address.ilce)?.ad || data.address.ilce_adi || ""
    : data.address.ilce_adi || "";
  const addressSummary = [districtName, cityName].filter(Boolean).join(" / ");

  const seviye = metadata.sinif_seviyeleri.find((s) => s.id === data.enrollment.sinif_seviyesi);
  const alan = metadata.alanlar.find((a) => a.id === data.enrollment.alan);
  const girisTuru = lookup("entry_type", data.enrollment.giris_turu);
  const schoolName = data.enrollment.school_ad || data.enrollment.geldigi_okul || "";

  // Package & pricing calculations
  const selectedPackages = packages.filter((p) => (data.package.paketler || []).includes(p.id));
  const dahilEkIds = new Set<number>();
  const dahilDenemeIds = new Set<number>();
  const dahilYayinIds = new Set<number>();
  selectedPackages.forEach((p) => {
    (p.dahil_ek_hizmet_ids || []).forEach((id) => dahilEkIds.add(id));
    (p.dahil_deneme_paketi_ids || []).forEach((id) => dahilDenemeIds.add(id));
    (p.dahil_yayin_paketi_ids || []).forEach((id) => dahilYayinIds.add(id));
  });

  const paidEk = ekHizmetler.filter(
    (h) => (data.package.ek_hizmet_ids || []).includes(h.id) && h.hizmet_turu !== "deneme",
  );
  const paidDeneme = denemePaketleri.filter(
    (d) => data.package.deneme_paketi_id === d.id && !dahilDenemeIds.has(d.id),
  );
  const paidYayin = yayinPaketleri.filter(
    (y) => (data.package.yayin_paketi_ids || []).includes(y.id) && !dahilYayinIds.has(y.id),
  );
  const freeCount = dahilEkIds.size + dahilDenemeIds.size + dahilYayinIds.size;

  const totalAmount =
    selectedPackages.reduce((s, p) => s + (p.kdv_dahil_fiyat ?? p.fiyat ?? 0), 0) +
    paidEk.reduce((s, h) => s + (h.kdv_dahil_fiyat ?? h.fiyat ?? 0), 0) +
    paidDeneme.reduce((s, d) => s + (d.kdv_dahil_fiyat ?? d.fiyat ?? 0), 0) +
    paidYayin.reduce((s, y) => s + (y.kdv_dahil_fiyat ?? y.fiyat ?? 0), 0);

  const hasAnyPackage =
    selectedPackages.length > 0 || paidEk.length > 0 || paidDeneme.length > 0 || paidYayin.length > 0;

  // Completion indicators
  const studentDone = Boolean(
    data.student.kayit_turu &&
      data.student.tc_kimlik_no.length === 11 &&
      data.student.ad.trim() &&
      data.student.soyad.trim() &&
      data.student.dogum_tarihi &&
      data.student.cinsiyet &&
      data.address.adres_turu &&
      data.address.il &&
      (data.address.ilce || data.address.ilce_adi?.trim()) &&
      data.address.acik_adres.trim(),
  );
  const eduDone = Boolean(
    data.enrollment.ogrenci_no &&
      data.enrollment.sinif_seviyesi &&
      (!seviye?.has_alan || data.enrollment.alan) &&
      data.enrollment.giris_tarihi &&
      data.enrollment.giris_turu,
  );
  const veliDone =
    data.veliSecimi === "self" ||
    (data.veliSecimi === "add" &&
      data.guardians.length > 0 &&
      data.guardians.every(
        (g) => g.yakinlik_turu && g.tc_kimlik_no.length === 11 && g.ad.trim() && g.soyad.trim() && g.telefon.trim(),
      ));

  return (
    <aside className={`oyk-live-summary is-${variant}`} aria-label="Canlı kayıt özeti">
      <div className="oyk-ls-head">
        <span className="oyk-ls-kicker">Canlı Kayıt Özeti</span>
        {activeSube?.ad && <span className="oyk-ls-branch">{activeSube.ad}</span>}
      </div>

      {/* Student Card */}
      <div className="oyk-ls-student">
        <div className="oyk-ls-avatar">{initials}</div>
        <div className="oyk-ls-student-copy">
          <div className="oyk-ls-name">{fullName || "Yeni Öğrenci"}</div>
          <div className="oyk-ls-sub">
            {[kayitTuru, cinsiyet, age !== null ? `${age} yaş` : ""].filter(Boolean).join(" · ") ||
              "Bilgiler girildikçe güncellenir"}
          </div>
        </div>
      </div>

      {/* Section 1: Öğrenci & Adres */}
      <div className="oyk-ls-block">
        <div className="oyk-ls-block-head">
          <span className={`oyk-ls-dot${studentDone ? " is-done" : ""}`}>1</span>
          <span>Öğrenci & Adres</span>
          {onJumpToStep && (
            <button type="button" className="oyk-ls-edit" onClick={() => onJumpToStep(0)}>
              Düzenle
            </button>
          )}
        </div>
        <div className="oyk-ls-rows">
          <div className="oyk-ls-row">
            <span>TC</span>
            <strong>{data.student.tc_kimlik_no || "—"}</strong>
          </div>
          <div className="oyk-ls-row">
            <span>Telefon</span>
            <strong>{data.student.telefon || "—"}</strong>
          </div>
          <div className="oyk-ls-row">
            <span>Adres</span>
            <strong>{addressSummary || "—"}</strong>
          </div>
        </div>
      </div>

      {/* Section 2: Eğitim */}
      <div className="oyk-ls-block">
        <div className="oyk-ls-block-head">
          <span className={`oyk-ls-dot${eduDone ? " is-done" : ""}`}>2</span>
          <span>Eğitim</span>
          {onJumpToStep && (
            <button type="button" className="oyk-ls-edit" onClick={() => onJumpToStep(1)}>
              Düzenle
            </button>
          )}
        </div>
        <div className="oyk-ls-rows">
          <div className="oyk-ls-row">
            <span>Seviye</span>
            <strong>{[seviye?.ad, alan?.ad].filter(Boolean).join(" · ") || "—"}</strong>
          </div>
          <div className="oyk-ls-row">
            <span>Öğr. No</span>
            <strong>{data.enrollment.ogrenci_no || "—"}</strong>
          </div>
          <div className="oyk-ls-row">
            <span>Giriş</span>
            <strong>{girisTuru || "—"}</strong>
          </div>
          {schoolName && (
            <div className="oyk-ls-row">
              <span>Okul</span>
              <strong>{schoolName}</strong>
            </div>
          )}
        </div>
      </div>

      {/* Section 3: Veli */}
      <div className="oyk-ls-block">
        <div className="oyk-ls-block-head">
          <span className={`oyk-ls-dot${veliDone ? " is-done" : ""}`}>3</span>
          <span>Veli & Bildirim</span>
          {onJumpToStep && (
            <button type="button" className="oyk-ls-edit" onClick={() => onJumpToStep(2)}>
              Düzenle
            </button>
          )}
        </div>
        {data.veliSecimi === "self" ? (
          <div className="oyk-ls-chip is-good">Öğrenci kendi velisi</div>
        ) : data.veliSecimi === "add" && data.guardians.length > 0 ? (
          <div className="oyk-ls-rows">
            {data.guardians.map((g, idx) => {
              const name = `${g.ad} ${g.soyad}`.trim() || `${idx + 1}. Veli`;
              const ch = Array.isArray(g.sms_bildirimleri)
                ? g.sms_bildirimleri.map((c) => SMS_LABELS[c] || c)
                : g.is_sms_enabled
                  ? ["Duyuru", "Devamsızlık", "Ödeme"]
                  : [];
              return (
                <div key={idx} className="oyk-ls-veli-item">
                  <strong>{name}</strong>
                  <span>
                    {g.telefon || "Telefon yok"}
                    {ch.length > 0 ? ` · ${ch.join(", ")}` : ""}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="oyk-ls-muted">Henüz seçilmedi</div>
        )}
      </div>

      {/* Section 4: Paket */}
      <div className="oyk-ls-block">
        <div className="oyk-ls-block-head">
          <span className={`oyk-ls-dot${hasAnyPackage ? " is-done" : ""}`}>4</span>
          <span>Paket & Hizmet</span>
          {onJumpToStep && (
            <button type="button" className="oyk-ls-edit" onClick={() => onJumpToStep(3)}>
              Düzenle
            </button>
          )}
        </div>
        {!hasAnyPackage ? (
          <div className="oyk-ls-muted">Paket veya hizmet seçilmedi</div>
        ) : (
          <div className="oyk-ls-rows">
            {selectedPackages.map((p) => (
              <div key={p.id} className="oyk-ls-row">
                <span>{p.ad}</span>
                <strong>{formatPrice(p.kdv_dahil_fiyat ?? p.fiyat ?? 0)}</strong>
              </div>
            ))}
            {paidEk.map((h) => (
              <div key={`ek-${h.id}`} className="oyk-ls-row">
                <span>{h.ad}</span>
                <strong>{formatPrice(h.kdv_dahil_fiyat ?? h.fiyat ?? 0)}</strong>
              </div>
            ))}
            {paidDeneme.map((d) => (
              <div key={`dn-${d.id}`} className="oyk-ls-row">
                <span>{d.ad}</span>
                <strong>{formatPrice(d.kdv_dahil_fiyat ?? d.fiyat ?? 0)}</strong>
              </div>
            ))}
            {paidYayin.map((y) => (
              <div key={`yp-${y.id}`} className="oyk-ls-row">
                <span>{y.ad}</span>
                <strong>{formatPrice(y.kdv_dahil_fiyat ?? y.fiyat ?? 0)}</strong>
              </div>
            ))}
            {freeCount > 0 && (
              <div className="oyk-ls-chip is-good">+{freeCount} ücretsiz dahil hizmet</div>
            )}
          </div>
        )}
      </div>

      {/* Total */}
      <div className="oyk-ls-total">
        <span>Genel Toplam</span>
        <strong>{formatPrice(totalAmount)}</strong>
      </div>
    </aside>
  );
}
