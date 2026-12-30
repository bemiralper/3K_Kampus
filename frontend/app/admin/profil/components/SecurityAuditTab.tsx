"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Circle,
  Clock,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Monitor,
  ShieldCheck,
  Smartphone,
  Tablet,
} from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { changePassword, type ProfileSummary } from "@/lib/profile-api";

type SecurityAuditTabProps = {
  summary: ProfileSummary | null;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  onRefreshSummary: () => void;
};

type LogFilter = "all" | "auth" | "security" | "ghost";

function formatDateTimeTr(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("tr-TR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function getBadgeTone(eylem: string): string {
  if (eylem === "LOGIN") return "is-good";
  if (eylem === "LOGOUT") return "is-warn";
  if (eylem === "LOGIN_FAILED" || eylem === "DATA_DELETE") return "is-bad";
  if (eylem === "IMPERSONATE_START" || eylem === "IMPERSONATE_STOP") return "is-ghost";
  return "";
}

function DeviceMiniIcon({ cihaz }: { cihaz?: string }) {
  if (cihaz === "Telefon") return <Smartphone size={12} aria-hidden />;
  if (cihaz === "Tablet") return <Tablet size={12} aria-hidden />;
  return <Monitor size={12} aria-hidden />;
}

export default function SecurityAuditTab({
  summary,
  onSuccess,
  onError,
  onRefreshSummary,
}: SecurityAuditTabProps) {
  const { checkAuth } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordConfirm, setNewPasswordConfirm] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [logFilter, setLogFilter] = useState<LogFilter>("all");

  const pwRules = useMemo(
    () => ({
      len: newPassword.length >= 8,
      caseMix: /[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword),
      numOrSym: /\d/.test(newPassword) || /[^A-Za-z0-9]/.test(newPassword),
      match: newPassword.length > 0 && newPassword === newPasswordConfirm,
    }),
    [newPassword, newPasswordConfirm],
  );

  const handlePasswordSave = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== newPasswordConfirm) {
      onError("Yeni şifre ile şifre tekrarı eşleşmiyor.");
      return;
    }
    setPasswordSaving(true);
    const res = await changePassword({
      current_password: currentPassword,
      new_password: newPassword,
      new_password_confirm: newPasswordConfirm,
    });
    setPasswordSaving(false);
    if (res.success) {
      setCurrentPassword("");
      setNewPassword("");
      setNewPasswordConfirm("");
      onSuccess("Şifreniz başarıyla güncellendi.");
      await checkAuth();
      onRefreshSummary();
    } else {
      onError(res.error || "Şifre güncellenemedi.");
    }
  };

  const filteredLogs = useMemo(() => {
    const logs = summary?.activity_logs || [];
    return logs.filter((item) => {
      if (logFilter === "all") return true;
      if (logFilter === "auth") {
        return item.eylem === "LOGIN" || item.eylem === "LOGOUT" || item.eylem === "LOGIN_FAILED";
      }
      if (logFilter === "security") {
        return (
          item.eylem === "PASSWORD_CHANGE" ||
          item.eylem === "PASSWORD_RESET" ||
          item.eylem === "PROFILE_UPDATE" ||
          item.eylem === "AVATAR_UPDATE"
        );
      }
      if (logFilter === "ghost") {
        return item.eylem === "IMPERSONATE_START" || item.eylem === "IMPERSONATE_STOP";
      }
      return true;
    });
  }, [summary, logFilter]);

  const stats = summary?.security_stats;
  const session = summary?.current_session;

  return (
    <div className="apf-tab-body">
      {/* 1. Şifre Değiştirme */}
      <form onSubmit={handlePasswordSave} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div className="apf-section-head">
          <h3>Şifre & Hesap Güvenliği</h3>
          <p>Yönetici hesabınızı korumak için güçlü ve benzersiz bir şifre kullanın.</p>
        </div>

        <div className="apf-form-grid">
          <div className="apf-field is-full">
            <label htmlFor="apf-pw-cur">Mevcut şifre</label>
            <div className="apf-input-wrap">
              <span className="apf-input-lead">
                <Lock size={16} aria-hidden />
              </span>
              <input
                id="apf-pw-cur"
                type={showCurrent ? "text" : "password"}
                className="apf-input has-trail"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="apf-eye"
                onClick={() => setShowCurrent((v) => !v)}
                aria-label={showCurrent ? "Şifreyi gizle" : "Şifreyi göster"}
              >
                {showCurrent ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          <div className="apf-field">
            <label htmlFor="apf-pw-new">Yeni şifre</label>
            <div className="apf-input-wrap">
              <span className="apf-input-lead">
                <Lock size={16} aria-hidden />
              </span>
              <input
                id="apf-pw-new"
                type={showNew ? "text" : "password"}
                className="apf-input has-trail"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                required
              />
              <button
                type="button"
                className="apf-eye"
                onClick={() => setShowNew((v) => !v)}
                aria-label={showNew ? "Şifreyi gizle" : "Şifreyi göster"}
              >
                {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          <div className="apf-field">
            <label htmlFor="apf-pw-rep">Yeni şifre (tekrar)</label>
            <div className="apf-input-wrap">
              <span className="apf-input-lead">
                <Lock size={16} aria-hidden />
              </span>
              <input
                id="apf-pw-rep"
                type={showConfirm ? "text" : "password"}
                className="apf-input has-trail"
                value={newPasswordConfirm}
                onChange={(e) => setNewPasswordConfirm(e.target.value)}
                autoComplete="new-password"
                required
              />
              <button
                type="button"
                className="apf-eye"
                onClick={() => setShowConfirm((v) => !v)}
                aria-label={showConfirm ? "Şifreyi gizle" : "Şifreyi göster"}
              >
                {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>
        </div>

        <div className="apf-pw-rules" aria-label="Şifre gereksinimleri">
          <span className={`apf-pw-rule ${pwRules.len ? "is-ok" : ""}`}>
            {pwRules.len ? <CheckCircle2 size={14} /> : <Circle size={14} />}
            En az 8 karakter
          </span>
          <span className={`apf-pw-rule ${pwRules.caseMix ? "is-ok" : ""}`}>
            {pwRules.caseMix ? <CheckCircle2 size={14} /> : <Circle size={14} />}
            Büyük ve küçük harf
          </span>
          <span className={`apf-pw-rule ${pwRules.numOrSym ? "is-ok" : ""}`}>
            {pwRules.numOrSym ? <CheckCircle2 size={14} /> : <Circle size={14} />}
            Rakam veya sembol
          </span>
          <span className={`apf-pw-rule ${pwRules.match ? "is-ok" : ""}`}>
            {pwRules.match ? <CheckCircle2 size={14} /> : <Circle size={14} />}
            Şifreler eşleşiyor
          </span>
        </div>

        <div className="apf-form-foot">
          <span className="apf-dirty-note">Güncelleme mevcut oturumunuzu koruyarak uygulanır</span>
          <button type="submit" className="apf-btn apf-btn-primary" disabled={passwordSaving}>
            <ShieldCheck size={15} aria-hidden />
            <span>{passwordSaving ? "Güncelleniyor…" : "Şifreyi Güncelle"}</span>
          </button>
        </div>
      </form>

      <div className="apf-divider" />

      {/* 2. Dijital Sistem Verileri & Aktif Oturum */}
      <div className="apf-section-head">
        <h3>Dijital Sistem Verileri & Oturum</h3>
        <p>Aktif bağlantı bilgileri, giriş istatistikleri ve son güvenlik hareketleri.</p>
      </div>

      <div className="apf-session-banner">
        <div className="apf-session-kv">
          <span>Güncel IP Adresi</span>
          <strong>{session?.ip_adresi || "—"}</strong>
        </div>
        <div className="apf-session-kv">
          <span>Cihaz / Sistem</span>
          <strong>
            {session ? `${session.cihaz} · ${session.isletim_sistemi}` : "—"}
          </strong>
        </div>
        <div className="apf-session-kv">
          <span>Aktif Oturum</span>
          <strong>{stats?.active_session_count ?? 1} cihaz</strong>
        </div>
        <div className="apf-session-kv">
          <span>Hareketsizlik Kilidi</span>
          <strong>{stats?.idle_timeout_minutes ?? 30} dakika</strong>
        </div>
      </div>

      <div className="apf-kpi-grid">
        <div className="apf-kpi-box">
          <strong>{stats?.toplam_giris ?? 0}</strong>
          <span>Toplam Giriş</span>
        </div>
        <div className="apf-kpi-box">
          <strong>{stats?.bu_ay_giris ?? 0}</strong>
          <span>Bu Ay Giriş</span>
        </div>
        <div className="apf-kpi-box">
          <strong>{stats?.bu_hafta_giris ?? 0}</strong>
          <span>Bu Hafta Giriş</span>
        </div>
        <div className="apf-kpi-box">
          <strong>{stats?.basarisiz_giris_30g ?? 0}</strong>
          <span>Başarısız (30g)</span>
        </div>
      </div>

      <div className="apf-filter-pills" role="group" aria-label="Aktivite filtresi">
        {(
          [
            { id: "all", label: "Tümü" },
            { id: "auth", label: "Giriş / Çıkış" },
            { id: "security", label: "Şifre & Profil" },
            { id: "ghost", label: "Hayalet Girişler" },
          ] as { id: LogFilter; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`apf-pill-btn ${logFilter === tab.id ? "is-active" : ""}`}
            onClick={() => setLogFilter(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {filteredLogs.length === 0 ? (
        <div className="apf-empty-box">Seçilen filtrede güvenlik veya oturum kaydı bulunmuyor.</div>
      ) : (
        <div className="apf-log-list">
          {filteredLogs.map((log) => (
            <div key={log.id} className="apf-log-item">
              <div className="apf-log-main">
                <div className="apf-log-title-row">
                  <span className={`apf-log-badge ${getBadgeTone(log.eylem)}`}>
                    {log.eylem_display}
                  </span>
                  {log.detay ? <span className="apf-log-detail">{log.detay}</span> : null}
                </div>
                <div className="apf-log-meta">
                  {log.ip_adresi ? (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Globe size={12} aria-hidden />
                      {log.ip_adresi}
                    </span>
                  ) : null}
                  {(log.cihaz || log.isletim_sistemi) ? (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <DeviceMiniIcon cihaz={log.cihaz} />
                      {[log.cihaz, log.isletim_sistemi].filter(Boolean).join(" · ")}
                    </span>
                  ) : null}
                </div>
              </div>
              <span className="apf-log-time">
                <Clock size={11} style={{ display: "inline", marginRight: 4, verticalAlign: -1 }} aria-hidden />
                {formatDateTimeTr(log.created_at)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
