"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  Ghost,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import { apiGet, apiPatch, apiPost } from "@/lib/api";
import { useAuth } from "@/lib/contexts/AuthContext";
import { startStudentImpersonation } from "@/lib/profile-api";
import { clearPortalCache } from "@/lib/student-portal-cache";
import { PermissionChecks } from "@/app/roles/role.permissions";
import type { OgrenciDetay } from "../../types";
import ConfirmModal from "../ConfirmModal";

interface PortalAccountInfo {
  has_account: boolean;
  username?: string;
  suggested_username?: string;
  is_enabled?: boolean;
  user_is_active?: boolean;
  can_login?: boolean;
  block_reason?: string | null;
  must_change_password?: boolean;
  last_login?: string | null;
  last_seen_at?: string | null;
  created_at?: string | null;
  tc_kimlik_no?: string;
  okul_no?: string;
  student_active?: boolean;
  temp_password?: string;
}

function formatIsoDate(value?: string | null): string {
  if (!value) return "Henüz yok";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function unwrapPortalAccount(raw: unknown): PortalAccountInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if ("has_account" in obj) return obj as unknown as PortalAccountInfo;
  if (obj.data && typeof obj.data === "object" && "has_account" in (obj.data as object)) {
    return obj.data as PortalAccountInfo;
  }
  return null;
}

export default function PortalHesabiTab({ data }: { data: OgrenciDetay }) {
  const { user, checkAuth } = useAuth();
  const canManage =
    Boolean(user?.is_superuser) ||
    PermissionChecks.canWrite(user?.permissions || [], "ogrenci");
  const canGhost = Boolean(user?.can_impersonate);

  const [info, setInfo] = useState<PortalAccountInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [ghostBusy, setGhostBusy] = useState(false);
  const [customUsername, setCustomUsername] = useState("");
  const [credentials, setCredentials] = useState<{ username: string; password: string } | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    setCredentials(null);
    try {
      const res = await apiGet<PortalAccountInfo>(`/ogrenciler/api/${data.id}/portal-account/`);
      const payload = unwrapPortalAccount(res.data);
      if (res.success && payload) {
        setInfo(payload);
        setCustomUsername(payload.suggested_username || payload.username || data.tc_kimlik_no || "");
      } else {
        setNotice({ kind: "err", text: res.error || "Portal hesap bilgisi alınamadı." });
      }
    } catch {
      setNotice({ kind: "err", text: "Portal hesap bilgisi yüklenirken bağlantı hatası oluştu." });
    } finally {
      setLoading(false);
    }
  }, [data.id, data.tc_kimlik_no]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async () => {
    if (!customUsername.trim()) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await apiPost<PortalAccountInfo>(
        `/ogrenciler/api/${data.id}/portal-account/`,
        { action: "create", username: customUsername.trim() },
      );
      const payload = unwrapPortalAccount(res.data);
      if (res.success && payload) {
        setInfo(payload);
        if (payload.username && payload.temp_password) {
          setCredentials({ username: payload.username, password: payload.temp_password });
        }
        setNotice({ kind: "ok", text: "Öğrenci portal hesabı oluşturuldu." });
      } else {
        setNotice({ kind: "err", text: res.error || "Hesap oluşturulamadı." });
      }
    } catch {
      setNotice({ kind: "err", text: "Hesap oluşturulurken bağlantı hatası oluştu." });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async () => {
    setConfirmResetOpen(false);
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await apiPost<PortalAccountInfo>(
        `/ogrenciler/api/${data.id}/portal-account/`,
        { action: "reset_password" },
      );
      const payload = unwrapPortalAccount(res.data);
      if (res.success && payload) {
        setInfo(payload);
        if (payload.username && payload.temp_password) {
          setCredentials({ username: payload.username, password: payload.temp_password });
        }
        setNotice({ kind: "ok", text: "Yeni geçici şifre üretildi." });
      } else {
        setNotice({ kind: "err", text: res.error || "Şifre sıfırlanamadı." });
      }
    } catch {
      setNotice({ kind: "err", text: "Şifre sıfırlanırken bağlantı hatası oluştu." });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleAccess = async () => {
    if (!info) return;
    const nextState = !info.is_enabled;
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await apiPatch<PortalAccountInfo>(
        `/ogrenciler/api/${data.id}/portal-account/`,
        { is_enabled: nextState },
      );
      const payload = unwrapPortalAccount(res.data);
      if (res.success && payload) {
        setInfo(payload);
        setNotice({
          kind: "ok",
          text: nextState ? "Portal erişimi yeniden açıldı." : "Portal erişimi durduruldu.",
        });
      } else {
        setNotice({ kind: "err", text: res.error || "Durum güncellenemedi." });
      }
    } catch {
      setNotice({ kind: "err", text: "Durum güncellenirken bağlantı hatası oluştu." });
    } finally {
      setSubmitting(false);
    }
  };

  const copyShareText = async () => {
    if (!credentials) return;
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const text = [
      `3K Kampüs Öğrenci Portalı Giriş Bilgilerin`,
      `Giriş Adresi: ${origin}/login`,
      `Kullanıcı Adı: ${credentials.username}`,
      `Geçici Şifre: ${credentials.password}`,
      `Not: İlk girişte kendi şifreni belirlemen istenecektir.`,
    ].join("\n");
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const el = document.createElement("textarea");
        el.value = text;
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      setNotice({ kind: "ok", text: "Giriş bilgileri panoya kopyalandı." });
    } catch {
      setNotice({ kind: "err", text: "Tarayıcı pano erişimine izin vermedi; bilgileri manuel kopyalayın." });
    }
  };

  if (loading) {
    return (
      <section className="ogd-state-card">
        <div className="ogd-spinner" />
        <p style={{ color: "var(--ogd-text-3)", margin: 0, fontSize: 13.5 }}>Portal hesap durumu yükleniyor…</p>
      </section>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {notice && (
        <div role={notice.kind === "err" ? "alert" : "status"} className={`ogd-notice ${notice.kind === "ok" ? "is-ok" : "is-err"}`}>
          <span>{notice.text}</span>
          <button
            type="button"
            className="ogd-notice-close"
            onClick={() => setNotice(null)}
            aria-label="Bildirimi kapat"
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>
      )}

      {credentials && (
        <div
          style={{
            padding: 24,
            borderRadius: 24,
            background: "linear-gradient(135deg, #0b192c 0%, #0262a7 100%)",
            color: "#f8fafc",
            display: "grid",
            gap: 14,
            boxShadow: "0 22px 46px -20px rgba(2, 98, 167, 0.55)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div>
              <span style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", opacity: 0.78 }}>
                Tek Seferlik Gösterim
              </span>
              <h4 style={{ margin: "4px 0 0", fontSize: 18, color: "#fff", fontWeight: 800 }}>
                Öğrenci Geçici Giriş Bilgileri
              </h4>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                type="button"
                onClick={copyShareText}
                className="ogd-btn"
                style={{ background: "#38bdf8", color: "#062134", borderColor: "transparent", fontWeight: 700 }}
              >
                {copied ? <Check size={15} strokeWidth={2.5} /> : <Copy size={15} strokeWidth={2.2} />}
                {copied ? "Kopyalandı" : "Paylaşım Metnini Kopyala"}
              </button>
              <button
                type="button"
                onClick={() => setCredentials(null)}
                className="ogd-btn ogd-btn-icon"
                aria-label="Geçici giriş bilgilerini kapat"
                style={{ background: "rgba(255,255,255,0.16)", color: "#fff", borderColor: "transparent" }}
              >
                <X size={16} strokeWidth={2.2} />
              </button>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
            <div style={{ background: "rgba(255,255,255,0.12)", padding: "12px 16px", borderRadius: 16 }}>
              <div style={{ fontSize: 12, opacity: 0.75 }}>Kullanıcı Adı</div>
              <div className="ogd-mono" style={{ fontSize: 17, fontWeight: 800, marginTop: 2 }}>
                {credentials.username}
              </div>
            </div>
            <div style={{ background: "rgba(255,255,255,0.12)", padding: "12px 16px", borderRadius: 16 }}>
              <div style={{ fontSize: 12, opacity: 0.75 }}>Geçici Şifre</div>
              <div className="ogd-mono" style={{ fontSize: 17, fontWeight: 800, marginTop: 2 }}>
                {credentials.password}
              </div>
            </div>
          </div>
        </div>
      )}

      {!info?.has_account ? (
        <section className="ogd-panel-card ogd-portal-hero">
          <div style={{ display: "flex", flexDirection: "column", gap: 16, justifyContent: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span className="ogd-panel-icon" style={{ width: 46, height: 46, borderRadius: 16 }}>
                <Lock size={20} strokeWidth={2.1} />
              </span>
              <div>
                <h3 className="ogd-panel-title" style={{ fontSize: 19 }}>Öğrenci Portal Hesabı</h3>
                <p className="ogd-panel-sub">Henüz hesap oluşturulmamış</p>
              </div>
            </div>

            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: "var(--ogd-text-2)", maxWidth: 520 }}>
              <strong>{data.tam_ad}</strong> için tek tıkla öğrenci portalı açabilirsiniz. Öğrenci telefon, tablet ve bilgisayardan ders programını, sınav analizlerini ve ödevlerini takip eder.
            </p>

            {info !== null && !info.student_active && (
              <div className="ogd-alert-banner is-warn">
                Öğrencinin aktif eğitim yılı kaydı kapalı olduğu için hesap oluşturulamaz.
              </div>
            )}

            {canManage && info?.student_active && (
              <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 220px", maxWidth: 320 }}>
                  <span className="ogd-kv-label">Kullanıcı Adı</span>
                  <input
                    type="text"
                    value={customUsername}
                    onChange={(e) => setCustomUsername(e.target.value)}
                    placeholder="TC kimlik no veya okul no"
                    style={{
                      height: 42,
                      padding: "0 14px",
                      borderRadius: 14,
                      border: "1px solid var(--ogd-border-strong)",
                      background: "var(--ogd-tile)",
                      color: "var(--ogd-text)",
                      fontSize: 14,
                      fontWeight: 600,
                      outline: "none",
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="ogd-btn ogd-btn-primary"
                  style={{ height: 42, padding: "0 22px" }}
                  disabled={submitting || !customUsername.trim()}
                  onClick={handleCreate}
                >
                  <Sparkles size={15} strokeWidth={2.2} />
                  {submitting ? "Oluşturuluyor…" : "Portal Hesabı Oluştur"}
                </button>
              </div>
            )}
          </div>

          <div className="ogd-portal-feature-card">
            <span className="ogd-kv-label" style={{ textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 800 }}>
              Portalda Neler Var?
            </span>
            {[
              { icon: Smartphone, title: "Mobil & Web Erişim", desc: "Her ekrandan kesintisiz takip" },
              { icon: ShieldCheck, title: "Güvenli İlk Giriş", desc: "Geçici şifre zorunlu değişim" },
              { icon: KeyRound, title: "Tek Tıkla Sıfırlama", desc: "Anında yeni şifre üretimi" },
            ].map(({ icon: Icon, title, desc }) => (
              <div key={title} style={{ display: "flex", alignItems: "center", gap: 11 }}>
                <span className="ogd-tile-icon" style={{ width: 34, height: 34, borderRadius: 11 }}>
                  <Icon size={16} strokeWidth={2} />
                </span>
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--ogd-text)" }}>{title}</div>
                  <div style={{ fontSize: 12, color: "var(--ogd-text-3)" }}>{desc}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <section className="ogd-panel-card">
          <div className="ogd-panel-head">
            <div className="ogd-panel-title-wrap">
              <span className="ogd-panel-icon">
                <ShieldCheck size={18} strokeWidth={2.1} />
              </span>
              <div>
                <h3 className="ogd-panel-title">Öğrenci Portal Hesabı</h3>
                <p className="ogd-panel-sub">
                  Kullanıcı adı{info.tc_kimlik_no ? ", TC Kimlik No" : ""}{info.okul_no ? ` veya okul no (${info.okul_no})` : ""} ile giriş yapılabilir.
                </p>
              </div>
            </div>
            <span className={`ogd-status-pill ${info.can_login ? "is-active" : "is-inactive"}`}>
              <span className="ogd-status-dot" aria-hidden />
              {info.can_login ? "Girişe Açık" : "Erişim Kapalı"}
            </span>
          </div>

          <div className="ogd-panel-body" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {info.block_reason && (
              <div className="ogd-alert-banner is-danger">{info.block_reason}</div>
            )}

            <div className="ogd-portal-grid">
              <div className="ogd-portal-stat">
                <div className="ogd-portal-stat-label">Kullanıcı Adı</div>
                <div className="ogd-portal-stat-value ogd-mono">{info.username}</div>
              </div>
              <div className="ogd-portal-stat">
                <div className="ogd-portal-stat-label">Şifre Durumu</div>
                <div className="ogd-portal-stat-value" style={{ color: info.must_change_password ? "var(--ogd-warn-text)" : "var(--ogd-good)" }}>
                  {info.must_change_password ? "İlk girişte değiştirecek" : "Kendi şifresini belirledi"}
                </div>
              </div>
              <div className="ogd-portal-stat">
                <div className="ogd-portal-stat-label">Son Giriş</div>
                <div className="ogd-portal-stat-value ogd-mono">{formatIsoDate(info.last_login)}</div>
              </div>
              <div className="ogd-portal-stat">
                <div className="ogd-portal-stat-label">Portalda Son Görülme</div>
                <div className="ogd-portal-stat-value ogd-mono">{formatIsoDate(info.last_seen_at)}</div>
              </div>
            </div>

            {canManage && (
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="ogd-btn ogd-btn-primary"
                  disabled={submitting}
                  onClick={() => setConfirmResetOpen(true)}
                >
                  <KeyRound size={15} strokeWidth={2.1} />
                  Geçici Şifre Sıfırla
                </button>
                <button
                  type="button"
                  className="ogd-btn"
                  disabled={submitting}
                  onClick={handleToggleAccess}
                >
                  {info.is_enabled ? "Portal Erişimini Durdur" : "Portal Erişimini Aç"}
                </button>
                {canGhost && info.can_login ? (
                  <button
                    type="button"
                    className="ogd-btn"
                    disabled={ghostBusy || submitting}
                    onClick={() => {
                      setGhostBusy(true);
                      setNotice(null);
                      clearPortalCache();
                      void startStudentImpersonation(data.id).then(async (res) => {
                        if (!res.success) {
                          setNotice({
                            kind: "err",
                            text: res.error || "Öğrenci hayalet giriş başlatılamadı.",
                          });
                          setGhostBusy(false);
                          return;
                        }
                        await checkAuth();
                        window.location.assign(res.redirect_path || "/ogrenci");
                      });
                    }}
                  >
                    {ghostBusy ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Ghost size={15} strokeWidth={2.1} />
                    )}
                    {ghostBusy ? "Giriliyor…" : "Hayalet Giriş"}
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </section>
      )}

      <ConfirmModal
        open={confirmResetOpen}
        title="Geçici şifre sıfırla"
        description="Öğrenci için yeni bir geçici şifre üretilecek ve ilk girişte şifre değişimi istenecek. Devam etmek istiyor musunuz?"
        confirmLabel="Şifre Sıfırla"
        loading={submitting}
        onConfirm={handleResetPassword}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
}
