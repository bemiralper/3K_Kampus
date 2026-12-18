'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Send,
  Share,
  ShieldAlert,
  Smartphone,
  Trash2,
} from 'lucide-react';
import {
  studentPortalApi,
  type StudentPushStatusResponse,
} from '@/lib/student-portal-api';
import {
  detectPushEnvironment,
  getCurrentDevicePushSubscription,
  subscribeCurrentDeviceToPush,
  unsubscribeCurrentDeviceFromPush,
  type PushEnvironmentInfo,
} from '@/lib/student-push';

export default function StudentPushSettingsCard() {
  const [env, setEnv] = useState<PushEnvironmentInfo>(() => detectPushEnvironment());
  const [status, setStatus] = useState<StudentPushStatusResponse | null>(null);
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [savingCat, setSavingCat] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshState = useCallback(async () => {
    setEnv(detectPushEnvironment());
    try {
      const [remote, browserSub] = await Promise.all([
        studentPortalApi.pushStatus(),
        getCurrentDevicePushSubscription(),
      ]);
      setStatus(remote);
      setCurrentEndpoint(browserSub?.endpoint || null);
    } catch {
      /* ignore transient fetch error */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  const isThisDeviceSubscribed = Boolean(
    currentEndpoint && status?.subscriptions.some((s) => s.endpoint === currentEndpoint),
  );

  const handleEnableThisDevice = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const { status: updated, endpoint } = await subscribeCurrentDeviceToPush(
        status?.vapid_public_key,
      );
      setStatus(updated);
      setCurrentEndpoint(endpoint);
      setEnv(detectPushEnvironment());
      setFeedback({
        ok: true,
        text: 'Bu cihazda anlık bildirimler açıldı! Dilersen "Test Gönder" ile hemen deneyebilirsin.',
      });
    } catch (err) {
      setEnv(detectPushEnvironment());
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Bildirimler açılamadı.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDisableThisDevice = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await unsubscribeCurrentDeviceFromPush();
      if (updated) {
        setStatus(updated);
      } else {
        await refreshState();
      }
      setCurrentEndpoint(null);
      setFeedback({ ok: true, text: 'Bu cihazda anlık bildirimler kapatıldı.' });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Bildirim kapatılamadı.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveDevice = async (subscriptionId: number, endpoint: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      if (endpoint === currentEndpoint) {
        const updated = await unsubscribeCurrentDeviceFromPush();
        if (updated) setStatus(updated);
        setCurrentEndpoint(null);
      } else {
        const updated = await studentPortalApi.pushUnsubscribe({ subscription_id: subscriptionId });
        setStatus(updated);
      }
      setFeedback({ ok: true, text: 'Cihaz bildirim listesinden kaldırıldı.' });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Cihaz kaldırılamadı.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCategory = async (code: string, nextValue: boolean) => {
    setSavingCat(code);
    setFeedback(null);
    try {
      const updated = await studentPortalApi.pushUpdatePreferences({ [code]: nextValue });
      setStatus(updated);
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Bildirim tercihi kaydedilemedi.',
      });
    } finally {
      setSavingCat(null);
    }
  };

  const handleSendTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await studentPortalApi.pushSendTest();
      setStatus(res.status);
      if (res.sent_count > 0) {
        setFeedback({
          ok: true,
          text: `${res.sent_count} cihaza test bildirimi gönderildi!`,
        });
      } else {
        setFeedback({
          ok: false,
          text: 'Bildirim iletilemedi. Cihaz aboneliğini kapatıp tekrar açmayı deneyebilirsin.',
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Test bildirimi gönderilemedi.',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="sp-card sp-col-12">
      <div className="sp-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <span className="sp-eyebrow">PWA Anlık Uyarılar (Web Push)</span>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '2px 0 0' }}>
            <BellRing size={19} color="var(--sp-accent)" />
            <span>Anlık Bildirimler</span>
          </h2>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {status && status.active_device_count > 0 ? (
            <button
              type="button"
              className="sp-btn sp-btn-secondary sp-btn-sm"
              disabled={testing || busy}
              onClick={handleSendTest}
            >
              <Send size={13} />
              <span>{testing ? 'Gönderiliyor…' : 'Test Gönder'}</span>
            </button>
          ) : null}

          {env.supported ? (
            isThisDeviceSubscribed ? (
              <button
                type="button"
                className="sp-btn sp-btn-secondary sp-btn-sm"
                disabled={busy}
                onClick={handleDisableThisDevice}
              >
                <BellOff size={14} />
                <span>{busy ? 'İşleniyor…' : 'Bu Cihazda Kapat'}</span>
              </button>
            ) : (
              <button
                type="button"
                className="sp-btn sp-btn-primary sp-btn-sm"
                disabled={busy || env.permission === 'denied'}
                onClick={handleEnableThisDevice}
              >
                <Bell size={14} />
                <span>{busy ? 'Açılıyor…' : 'Bu Cihazda Bildirimleri Aç'}</span>
              </button>
            )
          ) : null}
        </div>
      </div>

      {/* Ortam / iOS / İzin Rehber Kutusu */}
      {env.iosNeedsHomeScreen ? (
        <div className="sp-push-notice" data-tone="accent">
          <Share size={17} />
          <div>
            <strong>{env.isIpad ? 'iPad' : 'iPhone'} için önce Ana Ekrana Ekle</strong>
            <p>
              Apple kuralları gereği Safari sekmesinde değil, <strong>Paylaş → Ana Ekrana Ekle</strong>{' '}
              ile eklediğin 3K Kampüs uygulamasını açtığında anlık bildirimleri tek tıkla açabilirsin.
            </p>
          </div>
        </div>
      ) : !env.isSecureContext ? (
        <div className="sp-push-notice" data-tone="warm">
          <ShieldAlert size={17} />
          <div>
            <strong>HTTPS Bağlantısı Gerekli</strong>
            <p>
              Tarayıcı güvenlik kuralı gereği anlık bildirimler yerel IP (HTTP) yerine canlı HTTPS
              adresinde veya <code>localhost</code> üzerinde aktif olur.
            </p>
          </div>
        </div>
      ) : env.permission === 'denied' ? (
        <div className="sp-push-notice" data-tone="warm">
          <ShieldAlert size={17} />
          <div>
            <strong>Tarayıcı Bildirim İzni Engellenmiş</strong>
            <p>
              Tarayıcı adres çubuğundaki kilit ikonundan veya cihaz Ayarlar → Bildirimler menüsünden
              3K Kampüs bildirimlerine izin verip sayfayı yenile.
            </p>
          </div>
        </div>
      ) : isThisDeviceSubscribed ? (
        <div className="sp-push-notice" data-tone="emerald">
          <CheckCircle2 size={17} />
          <div>
            <strong>Bu cihazda anlık bildirimler aktif</strong>
            <p>
              Koç mesajları, yeni ödevler, deneme sonuçları ve duyurular ekran kapalıyken bile
              anında bildirim olarak düşer.
            </p>
          </div>
        </div>
      ) : null}

      {feedback ? (
        <div
          className={feedback.ok ? 'sp-push-feedback-ok' : 'sp-inline-error'}
          role="status"
          style={{ marginTop: 10 }}
        >
          {feedback.text}
        </div>
      ) : null}

      {loading || !status ? (
        <div className="sp-skeleton" style={{ height: 110, marginTop: 12 }} />
      ) : (
        <div className="sp-push-grid">
          {/* Sol: 5 Bildirim Kategorisi */}
          <div className="sp-stack" style={{ gap: 8 }}>
            <span className="sp-eyebrow" style={{ marginBottom: 2 }}>
              Hangi Bildirimleri Almak İstiyorsun?
            </span>
            {status.category_items.map((cat) => (
              <div key={cat.code} className="sp-push-cat-row">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <strong>{cat.label}</strong>
                  <span>{cat.description}</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={cat.enabled}
                  disabled={savingCat === cat.code}
                  className="sp-switch-btn"
                  data-checked={cat.enabled ? '1' : '0'}
                  onClick={() => void handleToggleCategory(cat.code, !cat.enabled)}
                >
                  <span className="sp-switch-thumb" />
                </button>
              </div>
            ))}
          </div>

          {/* Sağ: Kayıtlı Cihazlar */}
          <div className="sp-stack" style={{ gap: 8 }}>
            <span className="sp-eyebrow" style={{ marginBottom: 2 }}>
              Kayıtlı Cihazlar ({status.subscriptions.length})
            </span>
            {status.subscriptions.length === 0 ? (
              <div className="sp-push-empty-devices">
                <Smartphone size={20} color="var(--sp-muted)" />
                <span>Henüz bildirim açık bir cihazın yok.</span>
              </div>
            ) : (
              status.subscriptions.map((sub) => {
                const isMine = sub.endpoint === currentEndpoint;
                return (
                  <div key={sub.id} className="sp-push-device-row">
                    <Smartphone size={16} color={isMine ? 'var(--sp-emerald)' : 'var(--sp-muted)'} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span>{sub.device_label}</span>
                        {isMine ? (
                          <span className="sp-chip sp-chip-emerald" style={{ fontSize: 10 }}>
                            Bu cihaz
                          </span>
                        ) : null}
                      </strong>
                      <span>
                        {sub.last_pushed_at
                          ? `Son bildirim: ${new Date(sub.last_pushed_at).toLocaleDateString('tr-TR', {
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : 'Aktif abonelik'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="sp-icon-btn"
                      disabled={busy}
                      onClick={() => void handleRemoveDevice(sub.id, sub.endpoint)}
                      aria-label={`${sub.device_label} cihazını kaldır`}
                      title="Cihazı kaldır"
                      style={{ width: 30, height: 30 }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </section>
  );
}
