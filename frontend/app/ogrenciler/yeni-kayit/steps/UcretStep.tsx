"use client";

import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";

export type WalkOdemeYontemi = {
  id: number;
  ad: string;
  tip: string;
  mali_hesap_id: number | null;
};

export type WalkMaliHesap = {
  id: number;
  ad: string;
  tip: string;
};

type UcretStepProps = {
  value: string;
  odemeYontemiId?: string;
  maliHesapId?: string;
  odemeYontemleri?: WalkOdemeYontemi[];
  maliHesaplar?: WalkMaliHesap[];
  hint?: string;
  error?: string;
  onChange: (value: string) => void;
  onOdemeChange?: (odemeYontemiId: string, maliHesapId: string) => void;
};

function parseWholeTl(raw: string): { valid: boolean; amount: number } {
  let text = (raw || "").trim().replace(/\s+|₺|TL|tl/g, "");
  if (!text) return { valid: true, amount: 0 };
  if (text.includes(",")) {
    const [whole, frac = ""] = text.split(",", 2);
    if (frac.replace(/0/g, "") !== "") return { valid: false, amount: 0 };
    text = whole;
  }
  if (text.includes(".")) {
    const parts = text.split(".");
    if (!/^\d+$/.test(parts[0]) || parts.slice(1).some((p) => !/^\d{3}$/.test(p))) {
      return { valid: false, amount: 0 };
    }
    text = parts.join("");
  }
  if (!/^\d+$/.test(text)) return { valid: false, amount: 0 };
  return { valid: true, amount: Number(text) };
}

export default function UcretStep({
  value,
  odemeYontemiId = "",
  maliHesapId = "",
  odemeYontemleri = [],
  maliHesaplar = [],
  hint,
  error,
  onChange,
  onOdemeChange,
}: UcretStepProps) {
  const parsed = parseWholeTl(value);
  const cleanNum = parsed.valid ? parsed.amount : 0;
  const formatError = !parsed.valid ? "Deneme ücreti tam sayı TL olmalıdır (örn. 250 veya 1.500)." : "";

  return (
    <div className="wizard-form-grid">
      <div className="wizard-field" style={{ gridColumn: "1 / -1", maxWidth: 380 }}>
        <label className="wizard-label">Deneme ücreti (TL)</label>
        <input
          className={`wizard-input ${error ? "error" : ""}`}
          inputMode="numeric"
          value={value}
          placeholder="Ücret alınmayacaksa boş bırakın"
          onChange={(event) => onChange(event.target.value.replace(/[^\d.,]/g, ""))}
        />
        <span style={{ color: "#6b7280", fontSize: 13 }}>
          {hint || "Bu öğrenciden daha önce deneme ücreti alındıysa son tutar yazılır. Değiştirebilirsiniz."}
        </span>
      </div>

      {cleanNum > 0 && onOdemeChange && (
        <>
          <div className="wizard-field" style={{ maxWidth: 380 }}>
            <label className="wizard-label" htmlFor="ucret-odeme-yontemi">Ödeme şekli *</label>
            <AuraSelect
              id="ucret-odeme-yontemi"
              ariaLabel="Ödeme şekli"
              value={odemeYontemiId}
              placeholder="Seçiniz"
              options={[
                { value: "", label: "Seçiniz" },
                ...odemeYontemleri.map((item) => ({ value: String(item.id), label: item.ad })),
              ]}
              onChange={(nextYontemId) => {
                const yontem = odemeYontemleri.find((item) => String(item.id) === nextYontemId);
                const nextHesapId = yontem?.mali_hesap_id ? String(yontem.mali_hesap_id) : maliHesapId;
                onOdemeChange(nextYontemId, nextHesapId);
              }}
            />
          </div>

          <div className="wizard-field" style={{ maxWidth: 380 }}>
            <label className="wizard-label" htmlFor="ucret-mali-hesap">Mali hesap / Kasa *</label>
            <AuraSelect
              id="ucret-mali-hesap"
              ariaLabel="Mali hesap / Kasa"
              value={maliHesapId}
              placeholder="Seçiniz"
              options={[
                { value: "", label: "Seçiniz" },
                ...maliHesaplar.map((item) => ({ value: String(item.id), label: item.ad })),
              ]}
              onChange={(nextHesapId) => onOdemeChange(odemeYontemiId, nextHesapId)}
            />
          </div>
        </>
      )}

      {(error || formatError) && (
        <div style={{ gridColumn: "1 / -1" }}>
          <span className="wizard-error" role="alert">{error || formatError}</span>
        </div>
      )}
    </div>
  );
}
