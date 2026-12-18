/* 3K Kampüs Öğrenci Portalı — İzole & Güvenli Service Worker (scope: /ogrenci)
 * - Yalnızca GET isteklerini işler; auth ve yazma isteklerine asla dokunmaz.
 * - Statik portal ikon/manifest dosyaları: Cache-First (arka planda güncelleme).
 * - Öğrenci API verileri (/api/student/*): Network-First (yalnızca çevrimdışıyken önbellek).
 * - Logout sırasında CLEAR_CACHE mesajıyla tüm öğrenci verisi anında silinir.
 */

const STATIC_CACHE = '3k-sp-static-v4';
const API_CACHE = '3k-sp-api-v1';

const STATIC_ASSETS = [
  '/student-manifest.webmanifest',
  '/icons/student-192.png',
  '/icons/student-512.png',
  '/icons/student-512-maskable.png',
  '/img/3k-logo.png',
  '/img/beyaz-logo.png',
];

const CACHEABLE_API_PREFIXES = [
  '/api/student/home/',
  '/api/student/schedule/',
  '/api/student/campus/',
  '/api/student/study-program/',
  '/api/student/exams/',
  '/api/student/courses/',
  '/api/student/achievements/',
  '/api/student/announcements/',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('3k-sp-') && k !== STATIC_CACHE && k !== API_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'CLEAR_CACHE') {
    event.waitUntil(caches.delete(API_CACHE));
  } else if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function swUrlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

/* Apple APNs / Google FCM abonelik anahtarını arka planda yenilerse otomatik güncelle */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const statusRes = await fetch('/api/student/push/status/', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
        });
        if (!statusRes.ok) return;
        const statusJson = await statusRes.json().catch(() => null);
        const statusData = statusJson && statusJson.data ? statusJson.data : null;
        if (!statusData) return;

        let nextSub = event.newSubscription || null;
        if (!nextSub) {
          const oldKey =
            event.oldSubscription &&
            event.oldSubscription.options &&
            event.oldSubscription.options.applicationServerKey;
          const appServerKey =
            oldKey ||
            (statusData.vapid_public_key
              ? swUrlBase64ToUint8Array(statusData.vapid_public_key).buffer
              : null);
          if (!appServerKey) return;
          nextSub = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: appServerKey,
          });
        }

        const subJson = nextSub && typeof nextSub.toJSON === 'function' ? nextSub.toJSON() : null;
        const endpoint = nextSub && nextSub.endpoint;
        const p256dh = subJson && subJson.keys && subJson.keys.p256dh;
        const auth = subJson && subJson.keys && subJson.keys.auth;
        if (!endpoint || !p256dh || !auth) return;

        const headers = { 'Content-Type': 'application/json' };
        if (statusData.csrf_token) {
          headers['X-CSRFToken'] = statusData.csrf_token;
        }
        await fetch('/api/student/push/subscribe/', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            endpoint,
            keys: { p256dh, auth },
          }),
        });
      } catch {
        /* çevrimdışıysa bir sonraki portal açılışında ön plan senkronu yeniler */
      }
    })(),
  );
});

/* ── PWA Web Push Bildirimleri (RFC 8291) ── */
self.addEventListener('push', (event) => {
  let payload = {
    title: '3K Kampüs',
    body: 'Yeni bir bildirimin var.',
    url: '/ogrenci',
    tag: '3k-campus-push',
    icon: '/icons/student-192.png?v=2',
    badge: '/icons/student-192.png?v=2',
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    } catch {
      const txt = event.data.text();
      if (txt) payload.body = txt;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || '3K Kampüs', {
      body: payload.body || '',
      icon: payload.icon || '/icons/student-192.png?v=2',
      badge: payload.badge || '/icons/student-192.png?v=2',
      tag: payload.tag || '3k-campus-push',
      renotify: true,
      data: { url: payload.url || '/ogrenci' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification && event.notification.data && event.notification.data.url) || '/ogrenci';
  const absoluteTarget = new URL(targetUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(`${self.location.origin}/ogrenci`)) {
          if ('navigate' in client && client.url !== absoluteTarget) {
            client.navigate(absoluteTarget).catch(() => {});
          }
          if ('focus' in client) {
            return client.focus();
          }
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(absoluteTarget);
      }
      return undefined;
    }),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never interfere with Next.js HMR, auth, or non-portal routes
  if (
    url.pathname.startsWith('/_next/webpack-hmr') ||
    url.pathname.startsWith('/api/auth/')
  ) {
    return;
  }

  // 1. Static portal assets: stale-while-revalidate
  if (
    STATIC_ASSETS.includes(url.pathname) ||
    url.pathname.startsWith('/icons/student-')
  ) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const netPromise = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              cache.put(req, res.clone());
            }
            return res;
          })
          .catch(() => cached);
        return cached || netPromise;
      }),
    );
    return;
  }

  // 2. Read-only student API endpoints: strictly Network-First, offline fallback only
  if (CACHEABLE_API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(API_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(API_CACHE);
          const cached = await cache.match(req);
          if (cached) return cached;
          return new Response(
            JSON.stringify({
              success: false,
              code: 'offline',
              error: 'Çevrimdışısınız ve bu ekran için kayıtlı veri bulunamadı.',
            }),
            {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        }),
    );
  }
});
