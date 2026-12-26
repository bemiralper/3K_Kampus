/**
 * Eşzamanlı tekrarlı salt-okunur GET isteklerini tek uçuşta birleştirir
 * ve kısa bir TTL süresince (varsayılan 2 sn) önbellekler. Hatalar önbelleklenmez.
 */
type CacheEntry = {
  value: unknown;
  expiresAt: number;
};

const inFlight = new Map<string, Promise<unknown>>();
const cache = new Map<string, CacheEntry>();

export function dedupeAsync<T>(
  key: string,
  fn: () => Promise<T>,
  ttlMs = 2000,
): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) {
    return Promise.resolve(hit.value as T);
  }
  const existing = inFlight.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  const promise = fn()
    .then(result => {
      cache.set(key, { value: result, expiresAt: Date.now() + ttlMs });
      return result;
    })
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, promise);
  return promise;
}
