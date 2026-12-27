"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, ChevronRight, Loader2, LogOut } from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { personelAccessService, type MyKurumItem } from "@/lib/personel-access-api";
import {
  resolvePostKurumRedirect,
  STORAGE_KURUM,
  setContextGate,
} from "@/lib/post-login-routing";
import { setActiveContext } from "@/lib/api";
import "@/components/auth/context-picker.css";

export default function KurumSecPage() {
  const router = useRouter();
  const { user, isLoading: authLoading, logout } = useAuth();
  const [kurumlar, setKurumlar] = useState<MyKurumItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<number | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }

    personelAccessService
      .myKurumlar()
      .then(async (res) => {
        if (!res.needs_kurum_picker && res.kurumlar.length === 1) {
          const k = res.kurumlar[0];
          localStorage.setItem(STORAGE_KURUM, String(k.id));
          await setActiveContext(k.id, null, null);
          const next = await resolvePostKurumRedirect(user, k.id);
          router.replace(next);
          return;
        }
        if (!res.needs_kurum_picker && res.kurumlar.length > 0) {
          router.replace("/sube-sec");
          return;
        }
        setKurumlar(res.kurumlar);
        if (res.needs_kurum_picker && res.kurumlar.length > 1) {
          setContextGate("kurum");
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Kurum listesi yüklenemedi"))
      .finally(() => setLoading(false));
  }, [authLoading, user, router]);

  const handleSelect = async (kurum: MyKurumItem) => {
    setSubmitting(kurum.id);
    setError(null);
    try {
      localStorage.setItem(STORAGE_KURUM, String(kurum.id));
      await setActiveContext(kurum.id, null, null);
      window.dispatchEvent(new Event("3k:context-updated"));
      const next = await resolvePostKurumRedirect(user, kurum.id);
      router.replace(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kurum seçilemedi");
      setSubmitting(null);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="auth-picker-page" role="status" aria-label="Kurumlar yükleniyor">
        <div className="auth-picker-spinner" />
      </div>
    );
  }

  return (
    <div className="auth-picker-page">
      <div className="auth-picker-card">
        <div className="auth-picker-head">
          <div className="auth-picker-icon" aria-hidden="true">
            <Building2 size={25} />
          </div>
          <h1 className="auth-picker-title">Kurum Seçin</h1>
          <p className="auth-picker-sub">
            Birden fazla kurumda görevlisiniz. Devam etmek için çalışacağınız kurumu seçin.
          </p>
        </div>

        <div className="auth-picker-body">
          {error ? (
            <div className="auth-picker-error" role="alert">{error}</div>
          ) : null}

          {kurumlar.length === 0 ? (
            <p className="auth-picker-empty">
              Erişilebilir kurum bulunamadı. Lütfen sistem yöneticinize başvurun.
            </p>
          ) : (
            kurumlar.map((k) => {
              const busy = submitting === k.id;
              return (
                <button
                  key={k.id}
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => handleSelect(k)}
                  className="auth-picker-option"
                >
                  <span className="auth-picker-option-icon" aria-hidden="true">
                    <Building2 size={18} />
                  </span>
                  <span className="auth-picker-option-copy">
                    <span className="auth-picker-option-title">{k.ad}</span>
                    {k.kod ? <span className="auth-picker-option-sub">{k.kod}</span> : null}
                  </span>
                  {busy ? (
                    <Loader2 size={18} className="animate-spin" style={{ color: "var(--ap-brand)", flexShrink: 0 }} />
                  ) : (
                    <ChevronRight size={18} style={{ color: "var(--ap-text-3)", flexShrink: 0 }} />
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="auth-picker-foot">
          <span>{user?.first_name ? `${user.first_name} ${user.last_name || ""}`.trim() : user?.username}</span>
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
