"use client";

import { useState } from "react";
import { ArrowLeft, Ghost, Loader2, ShieldAlert } from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { stopImpersonation } from "@/lib/profile-api";
import "./ghost-mode-banner.css";

export default function GhostModeBanner() {
  const { user, checkAuth } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const imp = user?.impersonation;
  if (!imp?.active) return null;

  const handleExit = async () => {
    setBusy(true);
    setError(null);
    const res = await stopImpersonation();
    if (!res.success) {
      setError(res.error || "Yönetici oturumuna dönülemedi.");
      setBusy(false);
      return;
    }
    await checkAuth();
    window.location.assign(res.redirect_path || "/dashboard");
  };

  return (
    <div className="gmb-bar" role="region" aria-label="Hayalet kullanıcı oturum çubuğu">
      <div className="gmb-inner">
        <div className="gmb-left">
          <span className="gmb-badge">
            <Ghost size={14} aria-hidden />
            <span>Hayalet Modu</span>
          </span>
          <span className="gmb-copy">
            <strong>{imp.target_name || user?.username}</strong>
            {user?.username ? <span className="gmb-username">(@{user.username})</span> : null}
            <span className="gmb-sep" aria-hidden>·</span>
            <span className="gmb-origin">
              Asıl Yönetici: <b>{imp.original_name || imp.original_username}</b>
            </span>
          </span>
        </div>

        <div className="gmb-right">
          {error ? (
            <span className="gmb-error" role="alert">
              <ShieldAlert size={14} aria-hidden />
              {error}
            </span>
          ) : null}
          <button
            type="button"
            className="gmb-exit-btn"
            disabled={busy}
            onClick={() => void handleExit()}
          >
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <ArrowLeft size={14} aria-hidden />}
            <span>{busy ? "Dönülüyor…" : "Yöneticiye Dön"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
