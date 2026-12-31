"use client";

import Link from "next/link";
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  CreditCard,
  FileText,
  Ghost,
  IdCard,
  Loader2,
  Phone,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { startImpersonation } from "@/lib/profile-api";
import { PersonelDetay } from "../types";
import { formatPhoneNumber, getInitials } from "../utils";
import { resolveMediaUrl } from "@/lib/resolve-media-url";
import WhatsAppChatButton from "@/components/communication/WhatsAppChatButton";
import { usePersonelPath } from "@/components/personel/PersonelPathProvider";

interface PersonelProfilKartProps {
  data: PersonelDetay;
  activeDutyCount?: number;
  contractHref?: string;
  contractCount?: number;
}

const getAvatarTone = (name: string) => {
  const tones = ["a", "b", "c", "d", "e", "f"] as const;
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash + name.charCodeAt(i)) % tones.length;
  return tones[hash];
};

export default function PersonelProfilKart({
  data,
  activeDutyCount = 0,
  contractHref,
  contractCount,
}: PersonelProfilKartProps) {
  const { user, checkAuth } = useAuth();
  const { href } = usePersonelPath();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [ghostBusy, setGhostBusy] = useState(false);
  const [ghostError, setGhostError] = useState<string | null>(null);
  const canGhost = Boolean(
    user?.can_impersonate &&
      data.has_user_account &&
      data.aktif_mi &&
      data.user?.id !== user.id,
  );
  const whatsappPhone = (data.cep_telefon || data.telefon || "").trim();
  const photoUrl = resolveMediaUrl(data.fotograf);
  const differentIbanOwner =
    data.iban_ad &&
    data.iban_soyad &&
    `${data.iban_ad} ${data.iban_soyad}`.trim().toLocaleLowerCase("tr-TR") !==
      `${data.ad} ${data.soyad}`.trim().toLocaleLowerCase("tr-TR");

  const copyValue = (key: string, val: string) => {
    void navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  return (
    <section className="prsd-hero" aria-label="Personel özet kartı">
      {/* Left: Identity & Quick Actions */}
      <div className="prsd-identity-card">
        <div className="prsd-identity-top">
          <div className={`prs-avatar is-lg tone-${getAvatarTone(data.tam_ad)}`}>
            {photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photoUrl} alt={data.tam_ad} />
            ) : (
              getInitials(data.tam_ad)
            )}
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="prsd-identity-name-row">
              <h1 className="prsd-identity-name">{data.tam_ad}</h1>
              <span className={`prs-badge ${data.aktif_mi ? "is-active" : "is-passive"}`}>
                {data.aktif_mi ? "Aktif" : "Pasif"}
              </span>
            </div>
            <p className="prsd-identity-sub">
              {[data.cinsiyet_display, data.sube?.ad].filter(Boolean).join(" · ") ||
                "Personel kaydı"}
            </p>
          </div>
        </div>

        <div className="prsd-identity-pills">
          <div className="prsd-mini-tile">
            <label>Aktif Görev</label>
            <strong>{activeDutyCount} görev</strong>
          </div>
          <div className="prsd-mini-tile">
            <label>Sistem Hesabı</label>
            <strong>{data.has_user_account ? "Açık" : "Yok"}</strong>
          </div>
        </div>

        <div className="prsd-identity-actions">
          {whatsappPhone ? (
            <WhatsAppChatButton
              phone={whatsappPhone}
              contactLabel={data.tam_ad}
              personelId={data.id}
              variant="pill"
              label="WhatsApp"
              title={`${data.tam_ad} kişisine WhatsApp mesajı gönder`}
            />
          ) : null}
          {whatsappPhone ? (
            <a href={`tel:${whatsappPhone}`} className="prs-btn prs-btn-ghost prs-btn-sm">
              <Phone size={14} />
              <span>Ara</span>
            </a>
          ) : null}
          <Link
            href={`${href("gorevlendirmeler")}?personel_id=${data.id}`}
            className="prs-btn prs-btn-primary prs-btn-sm"
          >
            <Building2 size={14} />
            <span>Görev Ekle</span>
          </Link>
          {contractHref ? (
            <Link href={contractHref} className="prs-btn prs-btn-ghost prs-btn-sm">
              <FileText size={14} />
              <span>{contractCount ? `Sözleşme (${contractCount})` : "Sözleşme Ekle"}</span>
            </Link>
          ) : null}
          {canGhost ? (
            <button
              type="button"
              className="prs-btn prs-btn-ghost prs-btn-sm"
              disabled={ghostBusy}
              title={`${data.tam_ad} hesabına hayalet kullanıcı olarak gir`}
              onClick={() => {
                setGhostBusy(true);
                setGhostError(null);
                void startImpersonation(data.id).then(async (res) => {
                  if (!res.success) {
                    setGhostError(res.error || "Hayalet giriş başlatılamadı.");
                    setGhostBusy(false);
                    return;
                  }
                  await checkAuth();
                  window.location.assign(res.redirect_path || "/dashboard");
                });
              }}
            >
              {ghostBusy ? <Loader2 size={14} className="animate-spin" /> : <Ghost size={14} />}
              <span>{ghostBusy ? "Giriliyor…" : "Hayalet Giriş"}</span>
            </button>
          ) : null}
        </div>
        {ghostError ? (
          <p style={{ margin: "6px 0 0", fontSize: 12, color: "#dc2626" }} role="alert">
            {ghostError}
          </p>
        ) : null}
      </div>

      {/* Right: 4-Card Bento Info Grid */}
      <div className="prsd-info-grid">
        <div className="prsd-info-card">
          <div className="prsd-info-card-head">
            <span className="prsd-info-card-icon is-blue" aria-hidden="true">
              <IdCard size={15} />
            </span>
            <span>Kimlik</span>
          </div>
          <div className="prsd-info-item">
            <label>TC Kimlik No</label>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span>{data.tc_kimlik_no || "Girilmemiş"}</span>
              {data.tc_kimlik_no ? (
                <button
                  type="button"
                  className="prs-btn prs-btn-ghost prs-btn-sm"
                  style={{ height: 24, padding: "0 8px", fontSize: 11 }}
                  onClick={() => copyValue("tc", data.tc_kimlik_no)}
                >
                  {copiedKey === "tc" ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copiedKey === "tc" ? "Kopyalandı" : "Kopyala"}</span>
                </button>
              ) : null}
            </div>
          </div>
          <div className="prsd-info-item">
            <label>Doğum Tarihi & Kayıt</label>
            <span>
              {data.dogum_tarihi || "—"}
              {data.created_at ? ` · ${data.created_at}` : ""}
            </span>
          </div>
        </div>

        <div className="prsd-info-card">
          <div className="prsd-info-card-head">
            <span className="prsd-info-card-icon is-green" aria-hidden="true">
              <Phone size={15} />
            </span>
            <span>İletişim & Adres</span>
          </div>
          <div className="prsd-info-item">
            <label>Cep Telefonu</label>
            <span>{data.cep_telefon ? formatPhoneNumber(data.cep_telefon) : "—"}</span>
          </div>
          <div className="prsd-info-item">
            <label>E-posta</label>
            {data.email ? <a href={`mailto:${data.email}`}>{data.email}</a> : <span>—</span>}
          </div>
          {(data.il || data.ilce || data.adres) ? (
            <div className="prsd-info-item">
              <label>Adres</label>
              <span>
                {[data.adres, [data.ilce, data.il].filter(Boolean).join(" / ")]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </div>
          ) : null}
        </div>

        <div className="prsd-info-card">
          <div className="prsd-info-card-head">
            <span className="prsd-info-card-icon is-purple" aria-hidden="true">
              <CreditCard size={15} />
            </span>
            <span>Banka & Ödeme</span>
          </div>
          <div className="prsd-info-item">
            <label>IBAN</label>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5 }}>
                {data.iban || "Girilmedi"}
              </span>
              {data.iban ? (
                <button
                  type="button"
                  className="prs-btn prs-btn-ghost prs-btn-sm"
                  style={{ height: 24, padding: "0 8px", fontSize: 11 }}
                  onClick={() => copyValue("iban", data.iban || "")}
                >
                  {copiedKey === "iban" ? <Check size={12} /> : <Copy size={12} />}
                </button>
              ) : null}
            </div>
          </div>
          {differentIbanOwner ? (
            <div className="prsd-info-item">
              <label>Hesap Sahibi</label>
              <span>
                {data.iban_ad} {data.iban_soyad}
              </span>
            </div>
          ) : null}
        </div>

        <div className="prsd-info-card">
          <div className="prsd-info-card-head">
            <span className="prsd-info-card-icon is-amber" aria-hidden="true">
              {data.acil_durum_kisi || data.acil_durum_telefon ? (
                <AlertTriangle size={15} />
              ) : (
                <ShieldCheck size={15} />
              )}
            </span>
            <span>Acil Durum & Not</span>
          </div>
          <div className="prsd-info-item">
            <label>Acil Durum İletişimi</label>
            <span>
              {data.acil_durum_kisi || data.acil_durum_telefon
                ? [
                    data.acil_durum_kisi,
                    data.acil_durum_telefon
                      ? formatPhoneNumber(data.acil_durum_telefon)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "Tanımlanmadı"}
            </span>
          </div>
          {data.notlar ? (
            <div className="prsd-info-item">
              <label>Notlar</label>
              <span style={{ fontWeight: 500 }}>{data.notlar}</span>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
