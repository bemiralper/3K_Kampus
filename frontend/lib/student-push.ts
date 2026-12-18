'use client';

import { studentPortalApi, type StudentPushStatusResponse } from './student-portal-api';

export interface PushEnvironmentInfo {
  isSecureContext: boolean;
  isIos: boolean;
  isIpad: boolean;
  isStandalone: boolean;
  iosNeedsHomeScreen: boolean;
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
}

export function detectPushEnvironment(): PushEnvironmentInfo {
  if (typeof window === 'undefined') {
    return {
      isSecureContext: false,
      isIos: false,
      isIpad: false,
      isStandalone: false,
      iosNeedsHomeScreen: false,
      supported: false,
      permission: 'unsupported',
    };
  }
  const ua = navigator.userAgent || '';
  const isIpad =
    /iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isIphone = /iPhone|iPod/i.test(ua);
  const isIos = isIpad || isIphone;
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const isSecureContext = Boolean(window.isSecureContext);
  const hasApis =
    isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;
  const iosNeedsHomeScreen = isIos && !isStandalone;
  return {
    isSecureContext,
    isIos,
    isIpad,
    isStandalone,
    iosNeedsHomeScreen,
    supported: hasApis && !iosNeedsHomeScreen,
    permission: 'Notification' in window ? Notification.permission : 'unsupported',
  };
}

export function detectFriendlyDeviceLabel(): string {
  if (typeof window === 'undefined') return 'Web Tarayıcı';
  const ua = navigator.userAgent || '';
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const isIpad =
    /iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isIphone = /iPhone|iPod/i.test(ua);
  const suffix = isStandalone ? ' (Uygulama)' : '';
  if (isIpad) return `iPad${suffix}`;
  if (isIphone) return `iPhone${suffix}`;
  if (/Android/i.test(ua)) return `Android${suffix}`;
  if (/Mac/i.test(ua)) return `Mac${suffix || ' Tarayıcı'}`;
  if (/Windows/i.test(ua)) return `Windows${suffix || ' Tarayıcı'}`;
  return `Tarayıcı${suffix}`;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

async function ensureStudentServiceWorker(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/ogrenci');
  if (existing) {
    if (existing.waiting) {
      existing.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    return existing;
  }
  await navigator.serviceWorker.register('/student-sw.js', { scope: '/ogrenci' });
  const ready = await navigator.serviceWorker.ready;
  return ready;
}

export async function getCurrentDevicePushSubscription(): Promise<PushSubscription | null> {
  const env = detectPushEnvironment();
  if (!env.supported) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/ogrenci');
    if (!reg || !reg.pushManager) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

const PUSH_SYNC_META_KEY = 'sp-push-sync-meta-v1';
const PUSH_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 saatte bir sessiz sağlık kontrolü

interface PushSyncMeta {
  endpoint: string;
  syncedAt: number;
}

function readPushSyncMeta(): PushSyncMeta | null {
  try {
    const raw = window.localStorage.getItem(PUSH_SYNC_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PushSyncMeta>;
    if (typeof parsed.endpoint === 'string' && typeof parsed.syncedAt === 'number') {
      return { endpoint: parsed.endpoint, syncedAt: parsed.syncedAt };
    }
  } catch {
    /* ignore */
  }
  return null;
}

function writePushSyncMeta(endpoint: string): void {
  try {
    window.localStorage.setItem(
      PUSH_SYNC_META_KEY,
      JSON.stringify({ endpoint, syncedAt: Date.now() }),
    );
  } catch {
    /* ignore */
  }
}

function clearPushSyncMeta(): void {
  try {
    window.localStorage.removeItem(PUSH_SYNC_META_KEY);
  } catch {
    /* ignore */
  }
}

function subscriptionKeyMatches(sub: PushSubscription, vapidPublicKey: string): boolean {
  try {
    const existingBuf = sub.options?.applicationServerKey;
    if (!existingBuf) return true;
    const existing = new Uint8Array(existingBuf);
    const expected = urlBase64ToUint8Array(vapidPublicKey);
    if (existing.length !== expected.length) return false;
    for (let i = 0; i < existing.length; i += 1) {
      if (existing[i] !== expected[i]) return false;
    }
    return true;
  } catch {
    return true;
  }
}

let inFlightSilentSync: Promise<void> | null = null;

export async function subscribeCurrentDeviceToPush(
  vapidPublicKey?: string,
): Promise<{ status: StudentPushStatusResponse; endpoint: string }> {
  const env = detectPushEnvironment();
  if (env.iosNeedsHomeScreen) {
    throw new Error(
      'iPhone ve iPad’de anlık bildirimler için önce Paylaş → Ana Ekrana Ekle ile uygulamayı kurup oradan açmalısın.',
    );
  }
  if (!env.isSecureContext) {
    throw new Error(
      'Anlık bildirimler tarayıcı güvenliği gereği yalnızca HTTPS veya localhost üzerinden açılabilir.',
    );
  }
  if (!env.supported) {
    throw new Error('Bu tarayıcı PWA anlık bildirimlerini desteklemiyor.');
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    throw new Error(
      'Bildirim izni verilmedi. Tarayıcı veya cihaz ayarlarından bildirimlere izin verip tekrar dene.',
    );
  }

  const pubKey = vapidPublicKey || (await studentPortalApi.pushStatus()).vapid_public_key;
  const reg = await ensureStudentServiceWorker();
  let sub = await reg.pushManager.getSubscription();
  if (sub && pubKey && !subscriptionKeyMatches(sub, pubKey)) {
    await sub.unsubscribe().catch(() => false);
    sub = null;
  }
  if (!sub) {
    const appServerKey = urlBase64ToUint8Array(pubKey);
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: appServerKey.buffer as ArrayBuffer,
    });
  }

  const json = sub.toJSON();
  const endpoint = sub.endpoint;
  const p256dh = json.keys?.p256dh || '';
  const auth = json.keys?.auth || '';
  if (!endpoint || !p256dh || !auth) {
    throw new Error('Cihaz bildirim anahtarı alınamadı. Sayfayı yenileyip tekrar dene.');
  }

  const status = await studentPortalApi.pushSubscribe({
    endpoint,
    keys: { p256dh, auth },
    device_label: detectFriendlyDeviceLabel(),
  });
  writePushSyncMeta(endpoint);
  return { status, endpoint };
}

/**
 * Bildirim izni zaten verilmiş (granted) cihazda arka plan sağlık kontrolü yapar:
 * - Apple/Google endpoint anahtarını değiştirdiyse veya OS aboneliği temizlediyse
 *   kullanıcıya hiç tekrar izin sormadan otomatik yeniden senkronlar.
 * - Sağlıklıysa 6 saatte bir çalışır (sıfır gereksiz ağ maliyeti).
 */
export function syncExistingPushSubscriptionSilently(): Promise<void> {
  if (inFlightSilentSync) return inFlightSilentSync;

  const task = (async () => {
    const env = detectPushEnvironment();
    if (!env.supported || env.permission !== 'granted') return;

    const reg = await ensureStudentServiceWorker();
    let sub = await reg.pushManager.getSubscription();
    const meta = readPushSyncMeta();
    const now = Date.now();
    if (
      sub &&
      meta &&
      meta.endpoint === sub.endpoint &&
      now - meta.syncedAt < PUSH_SYNC_INTERVAL_MS
    ) {
      return;
    }

    const status = await studentPortalApi.pushStatus();
    const pubKey = status.vapid_public_key;
    if (!pubKey) return;

    if (sub && !subscriptionKeyMatches(sub, pubKey)) {
      await sub.unsubscribe().catch(() => false);
      sub = null;
    }

    if (!sub) {
      const appServerKey = urlBase64ToUint8Array(pubKey);
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });
    }

    const json = sub.toJSON();
    const endpoint = sub.endpoint;
    const p256dh = json.keys?.p256dh || '';
    const auth = json.keys?.auth || '';
    if (!endpoint || !p256dh || !auth) return;

    const activeOnServer = status.subscriptions.some(
      (item) => item.endpoint === endpoint && item.is_active,
    );
    if (!activeOnServer || !meta || meta.endpoint !== endpoint) {
      await studentPortalApi.pushSubscribe({
        endpoint,
        keys: { p256dh, auth },
        device_label: detectFriendlyDeviceLabel(),
      });
    }
    writePushSyncMeta(endpoint);
  })()
    .catch(() => undefined)
    .finally(() => {
      inFlightSilentSync = null;
    });

  inFlightSilentSync = task;
  return task;
}

export async function unsubscribeCurrentDeviceFromPush(): Promise<StudentPushStatusResponse | null> {
  clearPushSyncMeta();
  try {
    const sub = await getCurrentDevicePushSubscription();
    if (!sub) return null;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => false);
    return await studentPortalApi.pushUnsubscribe({ endpoint });
  } catch {
    return null;
  }
}
