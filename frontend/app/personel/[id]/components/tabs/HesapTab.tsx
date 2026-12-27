"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  ShieldAlert,
  UserPlus,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { apiPost } from "@/lib/api";
import PersonelConfirmModal from "@/components/personel/PersonelConfirmModal";
import { PersonelDetay } from "../../types";

interface HesapTabProps {
  data: PersonelDetay;
  onRefresh: () => void;
}

type ConfirmAction = "create" | "reset" | null;

export default function HesapTab({ data, onRefresh }: HesapTabProps) {
  const { user } = useAuth();
  const canManage = Boolean(
    user?.is_superuser ||
      user?.permissions?.some((p) =>
        ["sistem.admin", "personel.write", "personel.manage"].includes(p),
      ),
  );
  const hasAccount = Boolean(data.has_user_account || data.user?.username);
  const isSharedAccount = Boolean(data.user_account_shared);

  const [loading, setLoading] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [credentials, setCredentials] = useState<{ username: string; password: string } | null>(null);

  const executeConfirmedAction = async () => {
    const action = confirmAction;
    if (!action) return;

    setLoading(true);
    setMessage(null);
    try {
      if (action === "create") {
        const result = await apiPost<{ username: string; temp_password: string }>(
          `/personel/api/${data.id}/create-user/`,
        );
        if (result.success && result.data) {
          setCredentials({
            username: result.data.username,
            password: result.data.temp_password,
          });
          setMessage({ type: "success", text: "Kullanıcı hesabı oluşturuldu." });
          setConfirmAction(null);
          onRefresh();
        } else {
          setMessage({ type: "error", text: result.error || "Hesap oluşturulamadı." });
          setConfirmAction(null);
        }
      } else {
        const result = await apiPost<{ temp_password: string }>(
          `/personel/api/${data.id}/reset-password/`,
        );
        if (result.success && result.data) {
          setCredentials({
            username: data.user?.username || data.email || data.tc_kimlik_no || "",
            password: result.data.temp_password,
          });
          setMessage({ type: "success", text: "Geçici şifre oluşturuldu." });
          setConfirmAction(null);
          onRefresh();
        } else {
          setMessage({ type: "error", text: result.error || "Şifre sıfırlanamadı." });
          setConfirmAction(null);
        }
      }
    } catch {
      setMessage({ type: "error", text: "İşlem sırasında bir hata oluştu." });
      setConfirmAction(null);
    } finally {
      setLoading(false);
    }
  };

  const copyToClipboard = (text: string) => {
    void navigator.clipboard.writeText(text);
    setMessage({ type: "success", text: "Panoya kopyalandı." });
    setTimeout(() => setMessage(null), 2000);
  };

  return (
    <div className="prsd-account-stack">
      {message ? (
        <div className={`prs-alert ${message.type === "success" ? "is-success" : "is-error"}`} role="status">
          {message.type === "success" ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{message.text}</span>
          <button
            type="button"
            className="prs-alert-close"
            onClick={() => setMessage(null)}
            aria-label="Mesajı kapat"
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {credentials ? (
        <div className="prsd-cred-card">
          <div className="prsd-cred-head">
            <h4>
              <Lock size={16} />
              <span>Giriş Bilgileri (yalnızca bir kez gösterilir)</span>
            </h4>
            <button
              type="button"
              className="prs-action-btn"
              onClick={() => setCredentials(null)}
              aria-label="Giriş bilgilerini gizle"
            >
              <X size={14} />
            </button>
          </div>
          <div className="prsd-cred-grid">
            <div className="prsd-cred-box">
              <div>
                <span className="prs-qv-label">Kullanıcı Adı</span>
                <code>{credentials.username}</code>
              </div>
              <button
                type="button"
                className="prs-action-btn"
                onClick={() => copyToClipboard(credentials.username)}
                aria-label="Kullanıcı adını kopyala"
              >
                <Copy size={14} />
              </button>
            </div>
            <div className="prsd-cred-box">
              <div>
                <span className="prs-qv-label">Geçici Şifre</span>
                <code>{credentials.password}</code>
              </div>
              <button
                type="button"
                className="prs-action-btn"
                onClick={() => copyToClipboard(credentials.password)}
                aria-label="Geçici şifreyi kopyala"
              >
                <Copy size={14} />
              </button>
            </div>
          </div>
          <p className="prs-hint">Kullanıcı ilk girişinde şifresini değiştirmek zorundadır.</p>
        </div>
      ) : null}

      <div>
        <div className={`prsd-account-status ${hasAccount ? "is-active" : "is-passive"}`}>
          {hasAccount ? <CheckCircle2 size={24} /> : <ShieldAlert size={24} />}
          <div>
            <h4>{hasAccount ? "Kullanıcı Hesabı Aktif" : "Kullanıcı Hesabı Yok"}</h4>
            <p>
              {hasAccount ? (
                <>
                  Bu personelin sisteme giriş yapabileceği bir kullanıcı hesabı bulunuyor.
                  {isSharedAccount && data.user_account_owner_sube_ad
                    ? ` Hesap ${data.user_account_owner_sube_ad} şubesindeki ana personel kaydına bağlıdır.`
                    : data.user_ana_sube_ad
                      ? ` Giriş hesabı kurum genelindedir; ana kayıt ${data.user_ana_sube_ad} şubesindedir.`
                      : ""}
                </>
              ) : (
                "Bu personel için henüz bir sistem giriş hesabı oluşturulmamış."
              )}
            </p>
          </div>
        </div>
      </div>

      {hasAccount && data.user ? (
        <div className="prsd-details-grid">
          <div className="prsd-detail-tile">
            <label>Kullanıcı Adı</label>
            <span>{data.user.username}</span>
          </div>
          <div className="prsd-detail-tile">
            <label>E-posta</label>
            <span>{data.user.email || "—"}</span>
          </div>
          <div className="prsd-detail-tile">
            <label>Hesap Durumu</label>
            <span className={`prs-badge ${data.user.is_active ? "is-active" : "is-passive"}`}>
              {data.user.is_active ? "Aktif" : "Devre Dışı"}
            </span>
          </div>
          <div className="prsd-detail-tile">
            <label>Son Giriş</label>
            <span>{data.user.last_login || "Hiç giriş yapmadı"}</span>
          </div>
          <div className="prsd-detail-tile">
            <label>Hesap Oluşturma</label>
            <span>{data.user.date_joined || "—"}</span>
          </div>
          <div className="prsd-detail-tile">
            <label>Şifre Değişikliği</label>
            <span className={`prs-badge ${data.must_change_password ? "is-warn" : "is-active"}`}>
              {data.must_change_password ? "Zorunlu" : "Değiştirildi"}
            </span>
          </div>
        </div>
      ) : null}

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        {!hasAccount ? (
          <button
            type="button"
            className="prs-btn prs-btn-primary"
            onClick={() => setConfirmAction("create")}
            disabled={loading || !canManage || (!data.email && !data.tc_kimlik_no)}
          >
            <UserPlus size={16} />
            <span>Kullanıcı Hesabı Oluştur</span>
          </button>
        ) : (
          <button
            type="button"
            className="prs-btn prs-btn-warning"
            onClick={() => setConfirmAction("reset")}
            disabled={loading || !canManage}
          >
            <KeyRound size={16} />
            <span>Şifreyi Sıfırla</span>
          </button>
        )}

        {!data.tc_kimlik_no && !data.email ? (
          <span className="prs-hint">
            Kullanıcı adı için e-posta veya TC Kimlik No gereklidir; geçici şifre rastgele üretilir.
          </span>
        ) : null}
      </div>

      <PersonelConfirmModal
        open={confirmAction !== null}
        title={
          confirmAction === "create" ? "Kullanıcı Hesabı Oluştur" : "Şifreyi Sıfırla"
        }
        description={
          confirmAction === "create"
            ? `"${data.tam_ad}" için rastgele geçici şifre ile yeni bir giriş hesabı oluşturulacak. İlk girişte şifre değişimi zorunlu olacaktır.`
            : `"${data.tam_ad}" için yeni bir rastgele geçici şifre üretilecek ve mevcut şifre geçersiz kalacaktır.`
        }
        confirmLabel={confirmAction === "create" ? "Hesabı Oluştur" : "Şifreyi Sıfırla"}
        cancelLabel="Vazgeç"
        variant={confirmAction === "create" ? "primary" : "warning"}
        loading={loading}
        onConfirm={executeConfirmedAction}
        onCancel={() => {
          if (!loading) setConfirmAction(null);
        }}
      />
    </div>
  );
}
