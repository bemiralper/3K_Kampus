import { resolveMediaUrl } from '@/lib/resolve-media-url';

/**
 * Profil fotoğrafı URL — same-origin /media rewrite (Docker/LAN/tablet uyumlu).
 * backend/localhost mutlak URL'lerini göreli /media/... yoluna indirger.
 */
export function resolveCoachPhotoUrl(path?: string | null): string | null {
  if (!path) return null;
  const trimmed = path.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return resolveMediaUrl(trimmed);
  }
  if (trimmed.startsWith('/')) {
    return resolveMediaUrl(trimmed);
  }
  return resolveMediaUrl(`/media/${trimmed.replace(/^\/?media\//, '')}`);
}
