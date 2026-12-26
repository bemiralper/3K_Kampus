"use client";

import { useState } from "react";
import { Check, ChevronDown, ChevronUp, Copy } from "lucide-react";
import { WhatsAppConfig } from "@/lib/communication-api";

interface WebhookInfoCardProps {
  config: WhatsAppConfig;
  configLoaded?: boolean;
}

export default function WebhookInfoCard({ config, configLoaded = false }: WebhookInfoCardProps) {
  const [open, setOpen] = useState(false);
  const [ngrokBase, setNgrokBase] = useState("");
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const ngrokCallbackUrl = ngrokBase.trim()
    ? `${ngrokBase.trim().replace(/\/$/, "")}/api/communication/webhook/`
    : "";

  const handleCopy = async () => {
    if (!ngrokCallbackUrl) return;
    try {
      await navigator.clipboard.writeText(ngrokCallbackUrl);
      setCopied(true);
      setCopyError(null);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopyError("Kopyalanamadı. Adresi elle seçip kopyalayın.");
    }
  };

  const showMissingWebhookWarning =
    configLoaded && config.configured === true && !config.webhook_event_count;

  return (
    <div className="comm-card comm-webhook-card">
      <button
        type="button"
        className="comm-webhook-card-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="comm-webhook-card-heading">
          <strong>Webhook &amp; genel bilgi</strong>
          <span className="comm-webhook-card-subtitle">
            Gelen mesaj bağlantısı tüm hesaplar için ortaktır — Meta bunu telefon numarasına göre yönlendirir.
          </span>
        </span>
        <span className="comm-webhook-chevron" aria-hidden="true">
          {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
        </span>
      </button>

      {showMissingWebhookWarning && (
        <div className="comm-alert comm-alert-danger" style={{ margin: "0 1rem 0.9rem" }}>
          Meta&apos;dan henüz hiç webhook gelmemiş. Bu yüzden telefondan yazılan cevaplar sisteme
          düşmez. Aşağıdaki Callback URL&apos;i Meta&apos;ya kaydedin.
        </div>
      )}

      {open && (
        <div className="comm-webhook-card-body">
          <p>
            Meta&apos;daki Callback URL <strong>doğrudan Django backend</strong> adresinize işaret
            etmeli (Next.js proxy değil).
          </p>
          <p>
            Örnek: <code>https://api.sizinkurum.com/api/communication/webhook/</code>
          </p>
          <p>
            Verify Token, hesabınızdaki &quot;Webhook Verify Token&quot; ile Meta&apos;daki aynı
            olmalı. Abone alanları: <code>messages</code>, <code>message_status</code>.
          </p>

          <div className="comm-form-field">
            <label htmlFor="wh-ngrok-base">Yerel geliştirme — tünel adresi (opsiyonel)</label>
            <input
              id="wh-ngrok-base"
              type="url"
              value={ngrokBase}
              onChange={(e) => {
                setNgrokBase(e.target.value);
                setCopied(false);
                setCopyError(null);
              }}
              placeholder="https://abc123.ngrok-free.app"
            />
            {ngrokCallbackUrl && (
              <div className="comm-webhook-copy-row">
                <code>{ngrokCallbackUrl}</code>
                <button
                  type="button"
                  className="comm-btn-secondary"
                  onClick={handleCopy}
                >
                  {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  {copied ? "Kopyalandı" : "Kopyala"}
                </button>
              </div>
            )}
            {copyError && <p className="comm-webhook-error" style={{ color: "#b91c1c" }}>{copyError}</p>}
          </div>

          {configLoaded && config.configured && (
            <div
              className={`comm-alert ${config.webhook_event_count ? "comm-alert-success" : "comm-alert-danger"}`}
            >
              {config.webhook_event_count ? (
                <>
                  Son webhook:{" "}
                  {config.webhook_last_received_at
                    ? new Date(config.webhook_last_received_at).toLocaleString("tr-TR")
                    : "—"}{" "}
                  ({config.webhook_event_count} olay)
                </>
              ) : (
                <>
                  Webhook kaydı yok. Meta → WhatsApp → Configuration → Callback URL örneği:{" "}
                  <code>https://TUNEL_ADRESI/api/communication/webhook/</code> · Abonelik:{" "}
                  <code>messages</code>, <code>message_status</code>
                </>
              )}
              {config.webhook_last_error ? (
                <div className="comm-webhook-error">Son hata: {config.webhook_last_error}</div>
              ) : null}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
