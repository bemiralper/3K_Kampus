"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Contact2, Copy } from "lucide-react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import { CommConfirmDialog, CommConfirmState, CommunicationPageShell } from "@/components/communication";
import "@/components/communication/communication.css";
import {
  connectGoogleContacts,
  disconnectGoogleContacts,
  fetchGoogleContactsStatus,
  GoogleContactsAccountStatus,
  GoogleContactsStatus,
  saveGoogleContactsCredentials,
  syncGoogleContacts,
} from "@/lib/communication-api";

function formatWhen(value: string | null): string {
  if (!value) return "Henüz yok";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Henüz yok";
  return date.toLocaleString("tr-TR");
}

function queueSize(account: GoogleContactsAccountStatus | undefined): number {
  if (!account?.counts) return 0;
  return (account.counts.pending ?? 0) + (account.counts.pending_delete ?? 0) + (account.counts.removing ?? 0);
}

function purgeConfirmed(value: string): boolean {
  return value.trim().toLocaleUpperCase("tr-TR").replace(/İ/g, "I") === "SIL";
}

function isSafeGoogleAuthUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && parsed.hostname === "accounts.google.com";
  } catch {
    return false;
  }
}

export default function GoogleKisilerClient() {
  const [status, setStatus] = useState<GoogleContactsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [redirectUri, setRedirectUri] = useState("");
  const [copiedUri, setCopiedUri] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [purgeAccountId, setPurgeAccountId] = useState<string | null>(null);
  const [purgeText, setPurgeText] = useState("");
  const [pollingAccountId, setPollingAccountId] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<CommConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const reqSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const purgeAbortRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    purgeAbortRef.current = false;
    return () => {
      mountedRef.current = false;
      purgeAbortRef.current = true;
    };
  }, []);

  const load = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    try {
      const data = await fetchGoogleContactsStatus();
      if (!mountedRef.current || seq !== reqSeqRef.current) return null;
      setStatus(data);
      const override = (data.redirect_uri_override || "").trim();
      const path = data.redirect_path || "/api/communication/google-contacts/oauth/callback/";
      setRedirectUri(override || `${window.location.origin}${path}`);
      setClientId((current) => current || data.client_id || "");
      setError(null);
      return data;
    } catch (err) {
      if (!mountedRef.current || seq !== reqSeqRef.current) return null;
      setError(err instanceof Error ? err.message : "Durum yüklenemedi");
      return null;
    } finally {
      if (mountedRef.current && seq === reqSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const google = params.get("google");
    if (google === "connected") {
      const email = params.get("email");
      setMessage(email ? `${email} bağlandı. Rehberi aktarmak için eşitleyin.` : "Google hesabı bağlandı.");
    } else if (google === "error") {
      setError(params.get("message") || "Google bağlantısı tamamlanamadı.");
    }
    if (google) {
      // `?tab=google` parametresini koru; sadece OAuth callback anahtarlarını temizle.
      params.delete("google");
      params.delete("email");
      params.delete("message");
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}`;
      window.history.replaceState({}, "", nextUrl);
    }
    load();
  }, [load]);

  const anySyncing = (status?.accounts || []).some((account) => account.syncing);
  const shouldPoll = Boolean(pollingAccountId) || anySyncing;

  useEffect(() => {
    if (!shouldPoll) return;
    let cancelled = false;
    let quietPolls = 0;
    const timer = window.setInterval(async () => {
      if (cancelled) return;
      const data = await load();
      if (cancelled || !data) return;
      if (pollingAccountId) {
        const current = data.accounts.find((item) => item.id === pollingAccountId);
        const pending = queueSize(current);
        const synced = current?.counts?.synced ?? 0;
        if (current) {
          setProgress(
            `${current.email}: rehberde ${synced}, kuyrukta ${pending}. Sayfadan çıksanız da yazma sürer.`,
          );
          if (!current.syncing && pending === 0) {
            setPollingAccountId(null);
            setProgress(null);
            setBusy(null);
            setMessage(`${current.email} eşitlendi. Rehberde ${synced} kişi var.`);
          } else if (!current.syncing && pending > 0) {
            quietPolls += 1;
            if (quietPolls >= 3) {
              setPollingAccountId(null);
              setProgress(null);
              setBusy(null);
              if (current.last_sync_error) setError(current.last_sync_error);
              setMessage(`Durdu. Rehberde ${synced}, kuyrukta ${pending}. Tekrar başlatınca kaldığı yerden sürer.`);
            }
          } else {
            quietPolls = 0;
          }
        }
      }
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [load, pollingAccountId, shouldPoll]);

  const copyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopiedUri(true);
      setMessage("Yönlendirme adresi kopyalandı.");
      window.setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      setError("Adres kopyalanamadı. Elle seçip kopyalayın.");
    }
  };

  const handleSaveCredentials = async () => {
    const trimmedId = clientId.trim();
    if (!trimmedId) {
      setError("Client ID zorunludur.");
      return;
    }
    const clientChanged = status?.client_id && status.client_id.trim() !== trimmedId;
    if ((!status?.has_client_secret || clientChanged) && !clientSecret.trim()) {
      setError(
        clientChanged
          ? "Client ID değiştiğinde yeni Client secret girilmelidir."
          : "Client secret zorunludur.",
      );
      return;
    }
    setBusy("credentials");
    setError(null);
    setMessage(null);
    try {
      await saveGoogleContactsCredentials({
        client_id: trimmedId,
        client_secret: clientSecret.trim(),
      });
      setClientSecret("");
      setMessage("Google istemci bilgileri bu kuruma kaydedildi.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "İstemci bilgileri kaydedilemedi");
    } finally {
      setBusy(null);
    }
  };

  const handleConnect = async () => {
    setBusy("connect");
    setError(null);
    setMessage(null);
    try {
      const result = await connectGoogleContacts(window.location.origin);
      if (!isSafeGoogleAuthUrl(result.authorization_url)) {
        throw new Error("Geçersiz Google yetkilendirme adresi alındı.");
      }
      window.location.href = result.authorization_url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bağlantı başlatılamadı");
      setBusy(null);
    }
  };

  const handleSync = async (account: GoogleContactsAccountStatus) => {
    setBusy(`sync-${account.id}`);
    setError(null);
    setMessage(null);
    setProgress(`${account.email}: kuyruk sunucuda yazılıyor. Bu sayfadan çıksanız da devam eder.`);
    try {
      const result = await syncGoogleContacts({
        account_id: account.id,
        enqueue: true,
        retry_failed: true,
        background: true,
      });
      if (result.error && !result.started && !result.already_running) {
        throw new Error(result.error);
      }
      setPollingAccountId(account.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Eşitleme başarısız");
      setProgress(null);
      setBusy(null);
    }
  };

  const performDisconnect = async (account: GoogleContactsAccountStatus, purge: boolean) => {
    setBusy(`off-${account.id}`);
    setError(null);
    setMessage(null);
    try {
      let result = await disconnectGoogleContacts(account.id, purge);
      while (
        purge
        && !purgeAbortRef.current
        && !result.disconnected
        && result.remaining > 0
        && result.failed === 0
      ) {
        const wait = result.retry_after_seconds || 0;
        setProgress(
          wait
            ? `${account.email}: Google limiti doldu, ${wait} sn sonra silmeye devam`
            : `${account.email}: rehberden siliniyor, ${result.remaining} kaldı`,
        );
        if (wait) {
          await new Promise((resolve) => window.setTimeout(resolve, wait * 1000));
          if (purgeAbortRef.current) return;
        }
        result = await disconnectGoogleContacts(account.id, true);
      }
      if (!mountedRef.current) return;
      if (purge && !result.disconnected) {
        setError(result.error || "Kişiler tamamen silinemedi. Bağlantı duruyor.");
      } else {
        setMessage(purge ? "Hesap ayrıldı ve kurum kişileri rehberden silindi." : "Hesap ayrıldı. Kişiler Google'da duruyor.");
        setPurgeAccountId(null);
        setPurgeText("");
      }
      await load();
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : "Bağlantı kesilemedi");
    } finally {
      if (mountedRef.current) {
        setProgress(null);
        setBusy(null);
      }
    }
  };

  const requestDisconnect = (account: GoogleContactsAccountStatus) => {
    setConfirmState({
      title: "Google bağlantısını kes",
      description: `${account.email} bağlantısı kesilsin mi? Rehberdeki kişiler Google'da kalır.`,
      confirmLabel: "Bağlantıyı kes",
      danger: false,
      onConfirm: async () => {
        setConfirmBusy(true);
        try {
          await performDisconnect(account, false);
        } finally {
          setConfirmBusy(false);
          setConfirmState(null);
        }
      },
    });
  };

  if (loading) {
    return (
      <CommunicationPageShell
        title="Google Kişiler"
        subtitle="Öğrenci, veli ve personel telefonlarını kurumun Google rehberine yazar"
        icon={<Contact2 size={20} strokeWidth={2} />}
        breadcrumbs={[{ label: "İletişim", href: "/admin/iletisim/sohbetler" }, { label: "Google Kişiler" }]}
      >
        <PageLoadingCard label="Google Kişiler yükleniyor…" />
      </CommunicationPageShell>
    );
  }

  const accounts = status?.accounts || [];
  const connected = accounts.filter((account) => account.connected);

  return (
    <CommunicationPageShell
      title="Google Kişiler"
      subtitle="Merkez Google hesabına öğrenci, veli ve personel numaralarını isimle yazar. Varsa profil fotoğrafı kartın fotoğrafı olur; öğretmen branşı da yazılır."
      icon={<Contact2 size={20} strokeWidth={2} />}
      breadcrumbs={[{ label: "İletişim", href: "/admin/iletisim/sohbetler" }, { label: "Google Kişiler" }]}
      actions={
        status?.oauth_configured ? (
          <button type="button" className="comm-btn-primary" onClick={handleConnect} disabled={busy !== null}>
            {connected.length ? "Başka hesap bağla" : "Google ile bağlan"}
          </button>
        ) : null
      }
    >
      {message && <div className="comm-alert comm-alert-success" role="status">{message}</div>}
      {error && <div className="comm-alert comm-alert-danger" role="alert">{error}</div>}
      {progress && <div className="comm-alert comm-alert-info" role="status">{progress}</div>}

      <section className="comm-card">
        <h2 className="comm-gcontact-title">Nasıl görünür?</h2>
        <p className="comm-gcontact-muted">
          Aktif öğrenciler ve velileri rehbere şu adlarla düşer. Pasif öğrenci ve numarası silinen kayıt rehberden de kalkar.
        </p>
        <ul className="comm-gcontact-list">
          <li>Ali Yılmaz [Öğrenci]</li>
          <li>Fatma Yılmaz [Ali Yılmaz - Anne]</li>
          <li>Gruplar: 3K - Öğrenciler ve 3K - Veliler</li>
        </ul>
      </section>

      <section className="comm-card">
        <h2 className="comm-gcontact-title">Google istemcisi</h2>
        <p className="comm-gcontact-muted">
          Client ID ve Client secret buraya yapıştırılır. Sunucu dosyasına yazmanız gerekmez.
          Sır kaydedildikten sonra tekrar gösterilmez.
        </p>
        {status?.credential_source === "environment" && (
          <p className="comm-gcontact-note">
            Şu an sunucu ayarından okunuyor. Kaydet derseniz bu kurumun kaydına geçer.
          </p>
        )}
        {status?.has_client_secret && status.credential_source === "database" && (
          <p className="comm-gcontact-note">İstemci sırrı kayıtlı. Değiştirmek için yenisini yazın.</p>
        )}
        <div className="comm-form-grid">
          <div className="comm-form-field">
            <label htmlFor="google-client-id">Client ID</label>
            <input
              id="google-client-id"
              type="text"
              autoComplete="off"
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              placeholder="....apps.googleusercontent.com"
            />
          </div>
          <div className="comm-form-field">
            <label htmlFor="google-client-secret">Client secret</label>
            <input
              id="google-client-secret"
              type="password"
              autoComplete="new-password"
              value={clientSecret}
              onChange={(event) => setClientSecret(event.target.value)}
              placeholder={status?.has_client_secret ? "Kayıtlı — değiştirmek için yazın" : "GOCSPX-..."}
            />
          </div>
        </div>
        <div className="comm-btn-row">
          <button
            type="button"
            className="comm-btn-primary"
            onClick={handleSaveCredentials}
            disabled={busy !== null}
          >
            {busy === "credentials" ? "Kaydediliyor…" : "İstemciyi kaydet"}
          </button>
        </div>
        <label className="comm-gcontact-uri-label">
          Google Cloud’a yazılacak yönlendirme adresi
        </label>
        <div className="comm-gcontact-uri-row">
          <code className="comm-gcontact-uri-code">{redirectUri}</code>
          <button type="button" className="comm-btn-secondary" onClick={copyRedirect}>
            {copiedUri ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copiedUri ? "Kopyalandı" : "Kopyala"}
          </button>
        </div>
      </section>

      {status?.oauth_configured && accounts.length === 0 && (
        <section className="comm-card" style={{ textAlign: "center", padding: "2rem" }}>
          <p className="comm-gcontact-muted" style={{ margin: "0 0 1rem" }}>
            Henüz bağlı hesap yok. Kurumun resmi Workspace adresiyle bağlayın; telefon da aynı hesapla açık olsun.
          </p>
          <button type="button" className="comm-btn-primary" onClick={handleConnect} disabled={busy !== null}>
            Google ile bağlan
          </button>
          <p className="comm-gcontact-muted" style={{ margin: "1rem 0 0", fontSize: "0.8125rem", wordBreak: "break-all" }}>
            Google Cloud yönlendirme adresi: {redirectUri}
          </p>
        </section>
      )}

      {accounts.map((account) => (
        <section key={account.id} className="comm-card">
          <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
            <div>
              <h2 className="comm-gcontact-title" style={{ margin: 0 }}>
                {account.email}
                {account.is_default && (
                  <span className="comm-account-default-badge" style={{ marginLeft: "0.5rem" }}>Varsayılan</span>
                )}
              </h2>
              <p className="comm-gcontact-muted" style={{ margin: "0.25rem 0 0" }}>
                {account.account_type_label}
                {account.connected ? " · Bağlı" : " · Bağlantı kapalı"}
              </p>
            </div>
            <span className={account.connected ? "comm-connection-badge connected" : "comm-connection-badge off"}>
              <span className="comm-connection-dot" />
              {account.connected ? "Aktif" : "Pasif"}
            </span>
          </div>
          <dl className="comm-account-meta" style={{ marginTop: "1rem" }}>
            <div>
              <dt>Son eşitleme</dt>
              <dd>{formatWhen(account.last_synced_at)}</dd>
            </div>
            <div>
              <dt>Rehberde</dt>
              <dd>{account.counts?.synced ?? 0}</dd>
            </div>
            <div>
              <dt>Bekleyen</dt>
              <dd>{(account.counts?.pending ?? 0) + (account.counts?.pending_delete ?? 0) + (account.counts?.removing ?? 0)}</dd>
            </div>
            <div>
              <dt>Hatalı</dt>
              <dd>{account.counts?.failed ?? 0}</dd>
            </div>
          </dl>
          {account.last_sync_error && (
            <p className="comm-gcontact-err">{account.last_sync_error}</p>
          )}
          {(account.counts?.photo_errors ?? 0) > 0 && (
            <p className="comm-gcontact-err">
              {account.counts?.photo_errors} kişinin profil fotoğrafı Google kartına yazılamadı.
              {account.photo_error ? ` ${account.photo_error}` : ""} Eşitleme bu kartları yeniden dener.
            </p>
          )}
          {account.connected && (
            <>
              {queueSize(account) >= 20 && !account.syncing && (
                <p className="comm-gcontact-warn">
                  Takılmadı. Rehberde {account.counts?.synced ?? 0} kişi yazıldı, {queueSize(account)} kişi
                  kuyrukta kaldı. Tur yarım kesilmiş; devam edince sunucu kalanını kendi yazar.
                </p>
              )}
              {account.syncing && (
                <p className="comm-gcontact-info">
                  Eşitleniyor. Rehberde {account.counts?.synced ?? 0}, kuyrukta {queueSize(account)}.
                  Bu sayfadan çıksanız da yazma sürer.
                </p>
              )}
              <div className="comm-btn-row">
                <button
                  type="button"
                  className="comm-btn-primary"
                  disabled={busy !== null || Boolean(account.syncing)}
                  onClick={() => handleSync(account)}
                >
                  {busy === `sync-${account.id}` || account.syncing
                    ? "Eşitleniyor…"
                    : queueSize(account) > 0
                      ? `Eşitlemeye devam et (${queueSize(account)})`
                      : "Tüm rehberi eşitle"}
                </button>
                <button
                  type="button"
                  className="comm-btn-secondary"
                  disabled={busy !== null || Boolean(account.syncing)}
                  onClick={() => requestDisconnect(account)}
                >
                  Bağlantıyı kes
                </button>
              </div>
              <p className="comm-gcontact-hint">
                Bağlantıyı kesmek Google’daki kişilere dokunmaz. Yalnızca yeni kayıtların yazılması durur.
              </p>
              <div className="comm-danger-zone">
                <div className="comm-danger-zone-head">
                  <div>
                    <strong>Rehberden sil</strong>
                    <p>
                      Yalnızca bu uygulamanın eklediği öğrenci, veli ve personel kartları silinir. Kişisel rehberinize dokunulmaz.
                    </p>
                  </div>
                  {purgeAccountId !== account.id && (
                    <button
                      type="button"
                      className="comm-btn-secondary comm-btn-danger"
                      disabled={busy !== null || Boolean(account.syncing)}
                      onClick={() => {
                        setPurgeAccountId(account.id);
                        setPurgeText("");
                      }}
                    >
                      Rehberden sil…
                    </button>
                  )}
                </div>
                {purgeAccountId === account.id && (
                  <div className="comm-danger-zone-confirm">
                    <p>
                      Google’da yazılmış {account.counts?.synced ?? 0} kişi silinir.
                      Henüz yazılmamış {queueSize(account)} kayıt yalnızca kuyruktan düşer.
                      İş bitince {account.email} bağlantısı da kapanır.
                    </p>
                    <label>
                      Onay için SİL yazın
                      <input
                        type="text"
                        value={purgeText}
                        onChange={(event) => setPurgeText(event.target.value)}
                        autoComplete="off"
                      />
                    </label>
                    <div className="comm-btn-row" style={{ marginTop: "0.75rem" }}>
                      <button
                        type="button"
                        className="comm-btn-secondary comm-btn-danger"
                        disabled={busy !== null || !purgeConfirmed(purgeText)}
                        onClick={() => performDisconnect(account, true)}
                      >
                        Sil ve bağlantıyı kes
                      </button>
                      <button
                        type="button"
                        className="comm-btn-secondary"
                        disabled={busy !== null}
                        onClick={() => {
                          setPurgeAccountId(null);
                          setPurgeText("");
                        }}
                      >
                        Vazgeç
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      ))}

      <CommConfirmDialog
        state={confirmState}
        busy={confirmBusy}
        onClose={() => setConfirmState(null)}
      />
    </CommunicationPageShell>
  );
}
