"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  ChevronRight,
  LayoutGrid,
  Loader2,
  LogOut,
  ShieldCheck,
  Target,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { activatePortal, portalHomePath, type PortalView } from "@/lib/profile-api";
import { clearContextGate } from "@/lib/post-login-routing";
import "@/components/auth/context-picker.css";

const PORTAL_META: Record<PortalView, { icon: typeof ShieldCheck; hint: string }> = {
  admin: { icon: ShieldCheck, hint: "Kurum, personel ve yönetim ekranları" },
  coach: { icon: Target, hint: "Öğrenciler, ödev ve koçluk takibi" },
  muhasebe: { icon: Wallet, hint: "Finans, sözleşme ve tahsilat" },
};

export default function PortalSecPage() {
  const router = useRouter();
  const { user, isLoading: authLoading, checkAuth, logout } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<PortalView | "teacher" | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) router.replace("/login");
  }, [authLoading, user, router]);

  if (authLoading || !user) {
    return (
      <div className="auth-picker-page" role="status" aria-label="Paneller yükleniyor">
        <div className="auth-picker-spinner" />
      </div>
    );
  }

  const portals = (user.portals ?? []).filter(
    (portal): portal is { code: PortalView; label: string } =>
      portal.code === "admin" || portal.code === "coach" || portal.code === "muhasebe",
  );

  const handleSelect = async (code: PortalView) => {
    setSubmitting(code);
    setError(null);
    const res = await activatePortal(code);
    if (!res.success) {
      setError(res.error || "Panel seçilemedi");
      setSubmitting(null);
      return;
    }
    clearContextGate();
    await checkAuth();
    window.location.assign(portalHomePath(code));
  };

  const openTeacher = () => {
    setSubmitting("teacher");
    clearContextGate();
    window.location.assign("/ogretmen");
  };

  return (
    <div className="auth-picker-page">
      <div className="auth-picker-card">
        <div className="auth-picker-head">
          <div className="auth-picker-icon" aria-hidden="true">
            <LayoutGrid size={25} />
          </div>
          <h1 className="auth-picker-title">Panel Seçin</h1>
          <p className="auth-picker-sub">
            Birden fazla göreviniz var. Devam etmek için çalışacağınız paneli seçin; seçiminiz hatırlanır.
          </p>
        </div>

        <div className="auth-picker-body">
          {error ? (
            <div className="auth-picker-error" role="alert">{error}</div>
          ) : null}

          {portals.length === 0 && !user.teacher_portal ? (
            <p className="auth-picker-empty">
              Açılabilir panel bulunamadı. Lütfen sistem yöneticinize başvurun.
            </p>
          ) : (
            <>
              {portals.map((portal) => {
                const meta = PORTAL_META[portal.code];
                const Icon = meta.icon;
                const busy = submitting === portal.code;
                return (
                  <button
                    key={portal.code}
                    type="button"
                    disabled={submitting !== null}
                    onClick={() => handleSelect(portal.code)}
                    className="auth-picker-option"
                  >
                    <span className="auth-picker-option-icon" aria-hidden="true">
                      <Icon size={18} />
                    </span>
                    <span className="auth-picker-option-copy">
                      <span className="auth-picker-option-title">{portal.label}</span>
                      <span className="auth-picker-option-sub">{meta.hint}</span>
                    </span>
                    {busy ? (
                      <Loader2 size={18} className="animate-spin" style={{ color: "var(--ap-brand)", flexShrink: 0 }} />
                    ) : (
                      <ChevronRight size={18} style={{ color: "var(--ap-text-3)", flexShrink: 0 }} />
                    )}
                  </button>
                );
              })}

              {user.teacher_portal ? (
                <button
                  type="button"
                  disabled={submitting !== null}
                  onClick={openTeacher}
                  className="auth-picker-option"
                >
                  <span className="auth-picker-option-icon" aria-hidden="true">
                    <BookOpen size={18} />
                  </span>
                  <span className="auth-picker-option-copy">
                    <span className="auth-picker-option-title">Öğretmen Portalı</span>
                    <span className="auth-picker-option-sub">Ders programı, sınıflar ve notlar</span>
                  </span>
                  {submitting === "teacher" ? (
                    <Loader2 size={18} className="animate-spin" style={{ color: "var(--ap-brand)", flexShrink: 0 }} />
                  ) : (
                    <ChevronRight size={18} style={{ color: "var(--ap-text-3)", flexShrink: 0 }} />
                  )}
                </button>
              ) : null}
            </>
          )}
        </div>

        <div className="auth-picker-foot">
          <span>{user.first_name ? `${user.first_name} ${user.last_name || ""}`.trim() : user.username}</span>
          <button
            type="button"
            className="auth-picker-logout"
            onClick={() => {
              void logout().then(() => {
                window.location.href = "/?giris=1";
              });
            }}
          >
            <LogOut size={14} />
            <span>Çıkış Yap</span>
          </button>
        </div>
      </div>
    </div>
  );
}
