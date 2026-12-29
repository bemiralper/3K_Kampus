"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Inbox, PhoneCall } from "lucide-react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import { CommConfirmDialog, CommConfirmState, CommunicationPageShell } from "@/components/communication";
import "@/components/communication/communication.css";
import {
  AccountDeleteBlockedError,
  deleteWhatsAppAccount,
  fetchWhatsAppAccounts,
  fetchWhatsAppConfig,
  syncWhatsAppAccountTemplates,
  testWhatsAppAccount,
  WhatsAppAccount,
  WhatsAppAccountDependencies,
  WhatsAppConfig,
} from "@/lib/communication-api";
import { formatPhoneDisplay } from "@/lib/phone-format";
import AccountFormDrawer from "./AccountFormDrawer";
import WebhookInfoCard from "./WebhookInfoCard";

function formatDependencies(deps: WhatsAppAccountDependencies): string {
  const lines: string[] = [];
  if (deps.meta_templates) lines.push(`• ${deps.meta_templates} Meta şablonu (silinir)`);
  if (deps.notification_bindings) {
    lines.push(`• ${deps.notification_bindings} bildirim eşlemesi (silinir)`);
  }
  if (deps.conversations) {
    lines.push(`• ${deps.conversations} sohbet (hesap bağlantısı kopar)`);
  }
  if (deps.campaigns) {
    lines.push(`• ${deps.campaigns} kampanya (hesap bağlantısı kopar)`);
  }
  return lines.join("\n");
}

function StatusBadge({ account }: { account: WhatsAppAccount }) {
  if (!account.configured) {
    return (
      <span className="comm-connection-badge off">
        <span className="comm-connection-dot" />
        Yapılandırılmamış
      </span>
    );
  }
  if (!account.has_token) {
    return (
      <span className="comm-connection-badge disconnected">
        <span className="comm-connection-dot" />
        Token eksik
      </span>
    );
  }
  if (!account.is_active) {
    return (
      <span className="comm-connection-badge off">
        <span className="comm-connection-dot" />
        Pasif
      </span>
    );
  }
  return (
    <span className="comm-connection-badge connected">
      <span className="comm-connection-dot" />
      Aktif
    </span>
  );
}

export default function WhatsAppHesaplariClient() {
  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [config, setConfig] = useState<WhatsAppConfig>({});
  const [configLoaded, setConfigLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<WhatsAppAccount | null>(null);
  const [busyAction, setBusyAction] = useState<Record<string, string>>({});
  const [confirmState, setConfirmState] = useState<CommConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const reqSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    try {
      setError(null);
      const data = await fetchWhatsAppAccounts();
      if (seq !== reqSeqRef.current) return;
      setAccounts(data.accounts || []);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : "Hatlar yüklenemedi");
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    load();
    fetchWhatsAppConfig()
      .then((res) => {
        if (!alive) return;
        setConfig(res || {});
        setConfigLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setConfig({});
        setConfigLoaded(false);
      });
    return () => {
      alive = false;
    };
  }, [load]);

  const setAccountBusy = (id: string, action: string | null) => {
    setBusyAction((prev) => {
      const next = { ...prev };
      if (action) next[id] = action;
      else delete next[id];
      return next;
    });
  };

  const handleTest = async (account: WhatsAppAccount) => {
    setAccountBusy(account.id, "test");
    setMessage(null);
    setError(null);
    try {
      const result = await testWhatsAppAccount(account.id);
      const label = account.name || account.display_phone || "Hat";
      if (result.success) {
        setMessage(`${label}: ${result.message || "Bağlantı başarılı"}`);
      } else {
        setError(`${label}: ${result.message || "Bağlantı başarısız"}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Test başarısız");
    } finally {
      setAccountBusy(account.id, null);
    }
  };

  const handleSync = async (account: WhatsAppAccount) => {
    setAccountBusy(account.id, "sync");
    setMessage(null);
    setError(null);
    try {
      const result = await syncWhatsAppAccountTemplates(account.id);
      if (result.success) {
        const n = result.upserted ?? result.templates?.length ?? 0;
        const reverted = result.reverted ?? 0;
        setMessage(
          `${account.name || account.display_phone}: ${n} şablon senkronize edildi.`
          + (reverted ? ` Meta’da olmayan ${reverted} şablon taslağa alındı.` : ""),
        );
        await load();
      } else {
        setError(result.error || "Şablon senkronizasyonu başarısız");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Şablon senkronizasyonu başarısız");
    } finally {
      setAccountBusy(account.id, null);
    }
  };

  const performDeactivate = async (account: WhatsAppAccount) => {
    setConfirmBusy(true);
    setAccountBusy(account.id, "deactivate");
    setError(null);
    setMessage(null);
    try {
      await deleteWhatsAppAccount(account.id);
      setConfirmState(null);
      setMessage(`${account.name || account.display_phone} pasifleştirildi.`);
      await load();
    } catch (err) {
      setConfirmState(null);
      setError(err instanceof Error ? err.message : "İşlem başarısız");
    } finally {
      setConfirmBusy(false);
      setAccountBusy(account.id, null);
    }
  };

  const handleDeactivate = (account: WhatsAppAccount) => {
    const label = account.name || account.display_phone || "WhatsApp hattı";
    setConfirmState({
      title: "Hattı pasifleştir",
      description: `"${label}" hattını pasifleştirmek istediğinize emin misiniz?`,
      confirmLabel: "Pasifleştir",
      danger: true,
      onConfirm: () => performDeactivate(account),
    });
  };

  const performPermanentDelete = async (account: WhatsAppAccount, force = false) => {
    const label = account.name || account.display_phone || "WhatsApp hattı";
    setConfirmBusy(true);
    setAccountBusy(account.id, "delete");
    setError(null);
    setMessage(null);
    try {
      await deleteWhatsAppAccount(account.id, { permanent: true, force });
      setConfirmState(null);
      setMessage(`"${label}" kalıcı olarak silindi.`);
      await load();
    } catch (err) {
      if (!force && err instanceof AccountDeleteBlockedError) {
        const detail = formatDependencies(err.dependencies);
        setConfirmState({
          title: "Bağlı kayıtlar var",
          description: `${err.message}\n\n${detail}\n\nYine de kalıcı olarak silinsin mi?`,
          confirmLabel: "Yine de sil",
          danger: true,
          onConfirm: () => performPermanentDelete(account, true),
        });
        return;
      }
      setConfirmState(null);
      setError(err instanceof Error ? err.message : "Silme başarısız");
    } finally {
      setConfirmBusy(false);
      setAccountBusy(account.id, null);
    }
  };

  const handlePermanentDelete = (account: WhatsAppAccount) => {
    const label = account.name || account.display_phone || "WhatsApp hattı";
    setConfirmState({
      title: "Hattı kalıcı olarak sil",
      description: `"${label}" hattını kalıcı olarak silmek istediğinize emin misiniz? Bu işlem geri alınamaz.`,
      confirmLabel: "Kalıcı Sil",
      danger: true,
      onConfirm: () => performPermanentDelete(account, false),
    });
  };

  const openCreate = () => {
    setEditing(null);
    setDrawerOpen(true);
  };

  const openEdit = (account: WhatsAppAccount) => {
    setEditing(account);
    setDrawerOpen(true);
  };

  const handleSaved = (feedback?: string) => {
    if (feedback) setMessage(feedback);
    load();
  };

  if (loading) {
    return (
      <CommunicationPageShell
        title="WhatsApp Hatları"
        subtitle="Aynı numarayı birden fazla şubeye bağlayın; token tekrar girilmez"
        icon={<PhoneCall size={20} strokeWidth={2} />}
        breadcrumbs={[{ label: "İletişim", href: "/admin/iletisim/sohbetler" }, { label: "WhatsApp Hatları" }]}
      >
        <PageLoadingCard label="WhatsApp hatları yükleniyor…" />
      </CommunicationPageShell>
    );
  }

  return (
    <CommunicationPageShell
      title="WhatsApp Hatları"
      subtitle="Aynı numarayı birden fazla şubeye bağlayın. Token, WABA ve şablon ayarlarını her şube için tekrar girmeniz gerekmez."
      icon={<PhoneCall size={20} strokeWidth={2} />}
      breadcrumbs={[{ label: "İletişim", href: "/admin/iletisim/sohbetler" }, { label: "WhatsApp Hatları" }]}
      actions={
        <button type="button" className="comm-btn-primary" onClick={openCreate}>
          + Yeni Hesap
        </button>
      }
    >
      {message && <div className="comm-alert comm-alert-success" role="status">{message}</div>}
      {error && <div className="comm-alert comm-alert-danger" role="alert">{error}</div>}

      <WebhookInfoCard config={config} configLoaded={configLoaded} />

      {accounts.length === 0 ? (
        <div className="comm-card" style={{ textAlign: "center", padding: "2.5rem" }}>
          <Inbox size={36} strokeWidth={1.5} style={{ opacity: 0.55, marginBottom: "0.75rem" }} aria-hidden="true" />
          <p className="comm-studio-muted" style={{ margin: "0 0 1rem" }}>Henüz WhatsApp hattı tanımlanmadı.</p>
          <button type="button" className="comm-btn-primary" onClick={openCreate}>
            İlk hattınızı oluşturun
          </button>
        </div>
      ) : (
        <div className="comm-account-grid">
          {accounts.map((account) => {
            const busy = busyAction[account.id] || null;
            const formattedPhone = account.display_phone ? formatPhoneDisplay(account.display_phone) : "—";
            return (
              <div key={account.id} className="comm-account-card">
                <div className="comm-account-card-head">
                  <div className="comm-account-card-title-wrap">
                    <h3 className="comm-account-card-title">
                      {account.name || formattedPhone || "WhatsApp Hattı"}
                      {account.is_default && <span className="comm-account-default-badge">Varsayılan</span>}
                      {account.send_error && (
                        <span
                          className="comm-account-error-badge"
                          title={`${account.send_error.error}${account.send_error.at ? ` · ${new Date(account.send_error.at).toLocaleString("tr-TR")}` : ""}`}
                        >
                          <AlertTriangle size={12} aria-hidden="true" />
                          Hesap hatası
                        </span>
                      )}
                    </h3>
                    <p className="comm-account-card-phone">{formattedPhone}</p>
                  </div>
                  <StatusBadge account={account} />
                </div>

                <dl className="comm-account-meta">
                  <div>
                    <dt>Phone Number ID</dt>
                    <dd>{account.phone_number_id || "—"}</dd>
                  </div>
                  <div>
                    <dt>WABA ID</dt>
                    <dd>{account.waba_id || "—"}</dd>
                  </div>
                  <div>
                    <dt>Son senkron</dt>
                    <dd>
                      {account.last_synced_at
                        ? new Date(account.last_synced_at).toLocaleString("tr-TR")
                        : "Henüz yok"}
                    </dd>
                  </div>
                </dl>

                <div className="comm-account-chip-row">
                  <span className="comm-scope-chip">
                    {account.scope_type === "ALL_SUBES" ? "Tüm şubeler" : "Seçili şubeler"}
                  </span>
                  {account.scope_type === "SELECTED_SUBES" &&
                    (account.sube_names || []).map((name) => (
                      <span key={name} className="comm-scope-chip muted">
                        {name}
                      </span>
                    ))}
                  {(account.role_names || []).length === 0 ? (
                    <span className="comm-scope-chip muted">Tüm roller</span>
                  ) : (
                    account.role_names.map((name) => (
                      <span key={name} className="comm-scope-chip muted">
                        {name}
                      </span>
                    ))
                  )}
                </div>

                <div className="comm-account-actions">
                  <button type="button" className="comm-btn-secondary" onClick={() => openEdit(account)}>
                    Düzenle
                  </button>
                  <button
                    type="button"
                    className="comm-btn-secondary"
                    disabled={Boolean(busy)}
                    onClick={() => handleTest(account)}
                  >
                    {busy === "test" ? "Test ediliyor…" : "Bağlantıyı Test Et"}
                  </button>
                  <button
                    type="button"
                    className="comm-btn-secondary"
                    disabled={Boolean(busy)}
                    onClick={() => handleSync(account)}
                  >
                    {busy === "sync" ? "Senkronize ediliyor…" : "Şablonları Senkronize Et"}
                  </button>
                  {account.is_active ? (
                    <button
                      type="button"
                      className="comm-btn-secondary comm-btn-danger"
                      disabled={Boolean(busy)}
                      onClick={() => handleDeactivate(account)}
                    >
                      {busy === "deactivate" ? "…" : "Pasifleştir"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="comm-btn-secondary comm-btn-danger"
                      disabled={Boolean(busy)}
                      onClick={() => handlePermanentDelete(account)}
                    >
                      {busy === "delete" ? "…" : "Kalıcı Sil"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <AccountFormDrawer
        open={drawerOpen}
        account={editing}
        existingAccounts={accounts}
        onClose={() => setDrawerOpen(false)}
        onSaved={handleSaved}
      />

      <CommConfirmDialog
        state={confirmState}
        busy={confirmBusy}
        onClose={() => setConfirmState(null)}
      />
    </CommunicationPageShell>
  );
}
