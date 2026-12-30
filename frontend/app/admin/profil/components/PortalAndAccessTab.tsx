"use client";

import { useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Building2,
  Check,
  Ghost,
  GraduationCap,
  Loader2,
  MapPin,
  ShieldCheck,
  Target,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { resolveActivePortal } from "@/lib/auth-routes";
import { clearContextGate } from "@/lib/post-login-routing";
import {
  activatePortal,
  portalHomePath,
  type PortalView,
  type ProfileSummary,
} from "@/lib/profile-api";

type PortalAndAccessTabProps = {
  summary: ProfileSummary | null;
  onError: (msg: string) => void;
  onOpenStudentGhost?: () => void;
};

const ACTION_LABELS: Record<string, string> = {
  read: "Görüntüleme",
  write: "Düzenleme",
  manage: "Tam Yönetim",
  delete: "Silme",
  config: "Yapılandırma",
  hakedis_approve: "Hakediş Onayı",
  admin: "Sistem Admin",
  full: "Tam Yetki",
};

const PORTAL_CARDS: {
  code: PortalView | "teacher";
  title: string;
  desc: string;
  icon: typeof ShieldCheck;
  requiresTeacher?: boolean;
}[] = [
  {
    code: "admin",
    title: "Yönetici Paneli",
    desc: "Kurum, personel, akademik operasyonlar, ölçme, iletişim ve sistem yönetimi.",
    icon: ShieldCheck,
  },
  {
    code: "coach",
    title: "Koç Portalı",
    desc: "Koçluk görüşmeleri, çalışma programı, ödev kontrolü ve öğrenci takibi.",
    icon: Target,
  },
  {
    code: "muhasebe",
    title: "Muhasebe Portalı",
    desc: "Sözleşmeler, taksit tahsilatı, cari hesaplar, gelir-gider ve bordro işlemleri.",
    icon: Wallet,
  },
  {
    code: "teacher",
    title: "Öğretmen Portalı",
    desc: "Ders programı, sınıf yoklaması, konu günlüğü ve ders materyalleri.",
    icon: BookOpen,
    requiresTeacher: true,
  },
];

export default function PortalAndAccessTab({
  summary,
  onError,
  onOpenStudentGhost,
}: PortalAndAccessTabProps) {
  const { user, checkAuth } = useAuth();
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const currentPortal = resolveActivePortal(user) || "admin";

  const handleOpenPortal = async (code: PortalView | "teacher") => {
    if (code === "teacher") {
      clearContextGate();
      window.location.assign("/ogretmen");
      return;
    }
    setBusyCode(code);
    const res = await activatePortal(code);
    if (!res.success) {
      onError(res.error || "Portal açılamadı.");
      setBusyCode(null);
      return;
    }
    await checkAuth();
    window.location.assign(portalHomePath(code));
  };

  const modules = summary?.permissions_summary.modules || [];
  const kurumlar = summary?.accessible_scope.kurumlar || [];
  const subeler = summary?.accessible_scope.subeler || [];

  return (
    <div className="apf-tab-body">
      {/* Portal Geçiş Merkezi */}
      <div className="apf-section-head">
        <h3>Portal Geçiş Merkezi</h3>
        <p>
          Yönetici oturumunuzu kapatmadan Koç veya Muhasebe portallarına geçiş yapabilir, üst
          çubuktaki &ldquo;← Yöneticiye Dön&rdquo; butonuyla anında geri dönebilirsiniz.
        </p>
      </div>

      <div className="apf-portal-cards">
        {PORTAL_CARDS.filter((p) => !p.requiresTeacher || user?.teacher_portal).map((portal) => {
          const Icon = portal.icon;
          const isCurrent = portal.code === currentPortal;
          const isBusy = busyCode === portal.code;
          return (
            <div
              key={portal.code}
              className={`apf-portal-card ${isCurrent ? "is-current" : ""}`}
            >
              <div className="apf-portal-card-top">
                <div className="apf-portal-card-icon">
                  <Icon size={20} strokeWidth={2} aria-hidden />
                </div>
                <div>
                  <h4 className="apf-portal-card-title">{portal.title}</h4>
                  <p className="apf-portal-card-desc">{portal.desc}</p>
                </div>
              </div>

              <div>
                {isCurrent ? (
                  <span
                    className="apf-btn apf-btn-ghost"
                    style={{ minHeight: 34, fontSize: 12, cursor: "default" }}
                  >
                    <Check size={14} aria-hidden />
                    <span>Şu An Bu Portaldasınız</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="apf-btn apf-btn-primary"
                    style={{ minHeight: 34, fontSize: 12.5 }}
                    disabled={busyCode !== null}
                    onClick={() => void handleOpenPortal(portal.code)}
                  >
                    {isBusy ? (
                      <Loader2 size={14} className="animate-spin" aria-hidden />
                    ) : (
                      <ArrowUpRight size={14} aria-hidden />
                    )}
                    <span>{isBusy ? "Açılıyor…" : "Portala Geç"}</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {user?.can_impersonate && onOpenStudentGhost ? (
          <div className="apf-portal-card">
            <div className="apf-portal-card-top">
              <div className="apf-portal-card-icon">
                <GraduationCap size={20} strokeWidth={2} aria-hidden />
              </div>
              <div>
                <h4 className="apf-portal-card-title">Öğrenci Portalı (Hayalet Giriş)</h4>
                <p className="apf-portal-card-desc">
                  Portal hesabı açık bir öğrenciyi seçip /ogrenci ekranlarını birebir onun gözünden
                  görüntüleyin.
                </p>
              </div>
            </div>
            <div>
              <button
                type="button"
                className="apf-btn apf-btn-primary"
                style={{ minHeight: 34, fontSize: 12.5 }}
                onClick={onOpenStudentGhost}
              >
                <Ghost size={14} aria-hidden />
                <span>Öğrenci Seç & Gir</span>
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="apf-divider" />

      {/* Erişim Kapsamı */}
      <div className="apf-section-head">
        <h3>Kurum & Şube Erişim Kapsamı</h3>
        <p>Bu hesabın görüntüleyebildiği ve yönetebildiği aktif kurum ve şubeler.</p>
      </div>

      <div className="apf-scope-pills">
        {kurumlar.map((k) => (
          <span key={`k-${k.id}`} className="apf-scope-pill">
            <Building2 size={14} aria-hidden />
            <span>{k.ad}</span>
          </span>
        ))}
        {subeler.map((s) => (
          <span key={`s-${s.id}`} className="apf-scope-pill">
            <MapPin size={14} aria-hidden />
            <span>{s.ad}</span>
          </span>
        ))}
        {kurumlar.length === 0 && subeler.length === 0 ? (
          <span className="apf-dirty-note">Erişim kapsamı yükleniyor…</span>
        ) : null}
      </div>

      <div className="apf-divider" />

      {/* Yetki Matrisi */}
      <div className="apf-section-head">
        <h3>Rol & Modül Yetkileri</h3>
        <p>
          {summary?.permissions_summary.is_full_admin
            ? "Hesabınız tam yönetici (sistem.admin) yetkisine sahiptir; tüm modüllere erişebilir."
            : `Aktif rolünüz kapsamında ${summary?.permissions_summary.total_count ?? 0} yetki tanımlıdır.`}
        </p>
      </div>

      {summary?.permissions_summary.is_full_admin && modules.length <= 1 ? (
        <div className="apf-perm-module">
          <div className="apf-perm-module-head">
            <span>Tam Sistem Yönetimi</span>
            <span className="apf-perm-chip">Tüm Modüller Açık</span>
          </div>
          <p className="apf-portal-card-desc" style={{ margin: 0 }}>
            Süper Admin / Sistem Yöneticisi rolü tüm kurum, şube, finans, koçluk, akademik ve sistem
            ayarlarını kısıtsız yönetir.
          </p>
        </div>
      ) : (
        <div className="apf-perm-modules">
          {modules.map((mod) => (
            <div key={mod.module} className="apf-perm-module">
              <div className="apf-perm-module-head">
                <span>{mod.label}</span>
              </div>
              <div className="apf-perm-chips">
                {mod.actions.map((act) => (
                  <span key={act} className="apf-perm-chip">
                    {ACTION_LABELS[act] || act}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
