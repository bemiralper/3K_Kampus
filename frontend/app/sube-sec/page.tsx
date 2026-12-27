"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, ChevronRight, Loader2, LogOut, School } from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { personelAccessService, type MySubeItem } from "@/lib/personel-access-api";
import { setActiveContext } from "@/lib/api";
import {
  STORAGE_KURUM,
  STORAGE_SUBE,
  clearContextGate,
  resolvePortalRedirect,
  setContextGate,
} from "@/lib/post-login-routing";
import "@/components/auth/context-picker.css";

function readStoredKurumId(): number | undefined {
  if (typeof window === "undefined") return undefined;
  const raw = localStorage.getItem(STORAGE_KURUM);
  if (!raw) return undefined;
  const id = parseInt(raw, 10);
  return Number.isFinite(id) ? id : undefined;
}

export default function SubeSecPage() {
  const router = useRouter();
  const { user, isLoading: authLoading, logout } = useAuth();
  const [subeler, setSubeler] = useState<MySubeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<number | null>(null);
  const [isAdminPicker, setIsAdminPicker] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }

    const kurumId = readStoredKurumId();

    personelAccessService
      .mySubeler(kurumId ? { kurum_id: kurumId } : undefined, { omitContextHeaders: true })
      .then(async (res) => {
        const mustSelectSube =
          res.requires_login_sube_selection || res.needs_sube_picker;

        setIsAdminPicker(res.requires_login_sube_selection);

        if (!mustSelectSube && res.subeler.length > 0) {
          const next = await resolvePortalRedirect(user);
          window.location.replace(next);
          return;
        }

        if (mustSelectSube && res.subeler.length === 1) {
          const s = res.subeler[0];
          localStorage.setItem(STORAGE_SUBE, String(s.id));
          localStorage.setItem(STORAGE_KURUM, String(s.kurum_id));
          setActiveContext(s.kurum_id, s.id, null).finally(async () => {
            clearContextGate();
            window.dispatchEvent(new Event("3k:context-updated"));
            const next = await resolvePortalRedirect(user);
            window.location.replace(next);
          });
          return;
        }

        if (mustSelectSube && res.subeler.length === 0) {
          setSubeler([]);
          setContextGate("sube");
          return;
        }

        if (mustSelectSube && res.subeler.length > 1) {
          setContextGate("sube");
        }

        setSubeler(res.subeler);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Şube listesi yüklenemedi"))
      .finally(() => setLoading(false));
  }, [authLoading, user, router]);

  const handleSelect = async (sube: MySubeItem) => {
    setSubmitting(sube.id);
    setError(null);
    try {
      localStorage.setItem(STORAGE_SUBE, String(sube.id));
      localStorage.setItem(STORAGE_KURUM, String(sube.kurum_id));
      await setActiveContext(sube.kurum_id, sube.id, null);
      clearContextGate();
      window.dispatchEvent(new Event("3k:context-updated"));
      const next = await resolvePortalRedirect(user);
      window.location.replace(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Şube seçilemedi");
      setSubmitting(null);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="auth-picker-page" role="status" aria-label="Şubeler yükleniyor">
        <div className="auth-picker-spinner" />
      </div>
    );
  }

  return (
    <div className="auth-picker-page">
      <div className="auth-picker-card">
        <div className="auth-picker-head">
          <div className="auth-picker-icon" aria-hidden="true">
            <School size={25} />
          </div>
          <h1 className="auth-picker-title">Şube Seçin</h1>
          <p className="auth-picker-sub">
            {isAdminPicker
              ? "Devam etmek için çalışacağınız şubeyi seçin."
              : "Birden fazla şubede görevlisiniz. Devam etmek için çalışacağınız şubeyi seçin."}
          </p>
        </div>

        <div className="auth-picker-body">
          {error ? (
            <div className="auth-picker-error" role="alert">{error}</div>
          ) : null}

          {subeler.length === 0 ? (
            <p className="auth-picker-empty">
              Erişilebilir şube bulunamadı. Lütfen sistem yöneticinize başvurun.
            </p>
          ) : (
            subeler.map((s) => {
              const busy = submitting === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => handleSelect(s)}
                  className="auth-picker-option"
                >
                  <span className="auth-picker-option-icon" aria-hidden="true">
                    <Building2 size={18} />
                  </span>
                  <span className="auth-picker-option-copy">
                    <span className="auth-picker-option-title">{s.ad}</span>
                    {s.kurum_ad ? (
                      <span className="auth-picker-option-sub">{s.kurum_ad}</span>
                    ) : null}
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
