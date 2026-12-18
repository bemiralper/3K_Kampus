/**
 * Öğrenci Portalı — İzole Bellek İçi Stale-While-Revalidate (SWR) Önbelleği.
 *
 * - Her kayıt aktif `studentId` kapsamına bağlıdır; kullanıcı değiştiğinde veya
 *   çıkış yapıldığında tüm önbellek anında temizlenir (çapraz öğrenci sızıntısı olmaz).
 * - Aynı anahtar için eşzamanlı istekler tek Promise'te birleştirilir.
 * - Sekmeler arası geçişte önbellekteki veri 0 ms'de gösterilir, eskiyse arka planda
 *   sessizce yenilenir.
 */

interface CacheEntry<T = unknown> {
  data: T;
  updatedAt: number;
}

const DEFAULT_STALE_MS = 30_000;

let activeScopeStudentId: number | null = null;
const store = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();

export function setPortalCacheScope(studentId: number | null): void {
  if (studentId === activeScopeStudentId) return;
  activeScopeStudentId = studentId;
  store.clear();
  inFlight.clear();
}

export const FOCUS_STORAGE_KEY = '3k_sp_focus_v1';

export function clearPortalCache(): void {
  activeScopeStudentId = null;
  store.clear();
  inFlight.clear();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(FOCUS_STORAGE_KEY);
    } catch {
      /* ignore storage errors */
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          for (const reg of regs) {
            reg.active?.postMessage({ type: 'CLEAR_CACHE' });
          }
        })
        .catch(() => {});
    }
  }
}

export function getCachedPortalData<T>(key: string): T | null {
  const entry = store.get(key);
  return entry ? (entry.data as T) : null;
}

export function isPortalCacheFresh(key: string, staleMs = DEFAULT_STALE_MS): boolean {
  const entry = store.get(key);
  if (!entry) return false;
  return Date.now() - entry.updatedAt < staleMs;
}

export function setPortalCacheData<T>(key: string, data: T): void {
  store.set(key, { data, updatedAt: Date.now() });
}

export function invalidatePortalCache(prefixes?: string[]): void {
  if (!prefixes || prefixes.length === 0) {
    store.clear();
    return;
  }
  for (const key of Array.from(store.keys())) {
    if (prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}:`))) {
      store.delete(key);
    }
  }
}

export function fetchPortalCached<T>(
  key: string,
  fetcher: () => Promise<T>,
  opts?: { force?: boolean; staleMs?: number },
): Promise<T> {
  const staleMs = opts?.staleMs ?? DEFAULT_STALE_MS;
  if (!opts?.force && isPortalCacheFresh(key, staleMs)) {
    const existing = store.get(key);
    if (existing) {
      return Promise.resolve(existing.data as T);
    }
  }

  const running = inFlight.get(key);
  if (running && !opts?.force) {
    return running as Promise<T>;
  }

  const scopeAtStart = activeScopeStudentId;
  const promise = fetcher()
    .then((data) => {
      if (scopeAtStart === activeScopeStudentId) {
        store.set(key, { data, updatedAt: Date.now() });
      }
      return data;
    })
    .finally(() => {
      if (inFlight.get(key) === promise) {
        inFlight.delete(key);
      }
    });

  inFlight.set(key, promise);
  return promise;
}
