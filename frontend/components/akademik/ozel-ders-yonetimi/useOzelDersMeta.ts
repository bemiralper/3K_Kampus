'use client';

import { useEffect, useState } from 'react';
import { fetchOzelDersMeta, type OzelDersMeta } from '@/lib/ozel-ders-api';
import { useKurum } from '@/lib/contexts/KurumContext';

// Aynı kurum/şube için eşzamanlı istekleri (örn. StrictMode çift mount) tek ağ çağrısında birleştir.
const inflightMetaRequests = new Map<string, Promise<OzelDersMeta>>();

function fetchMetaDeduped(key: string): Promise<OzelDersMeta> {
  const existing = inflightMetaRequests.get(key);
  if (existing) return existing;
  const req = fetchOzelDersMeta().finally(() => {
    inflightMetaRequests.delete(key);
  });
  inflightMetaRequests.set(key, req);
  return req;
}

export function useOzelDersMeta() {
  const { activeKurum, activeSube, activeEgitimYili, initialized } = useKurum();
  const [meta, setMeta] = useState<OzelDersMeta | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!initialized || !activeKurum || !activeSube) return;
    let cancelled = false;
    setError('');
    fetchMetaDeduped(`${activeKurum.id}:${activeSube.id}`)
      .then((m) => {
        if (!cancelled) setMeta(m);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Meta yüklenemedi');
      });
    return () => {
      cancelled = true;
    };
  }, [initialized, activeKurum, activeSube]);

  return {
    meta,
    error,
    ready: Boolean(initialized && activeKurum && activeSube),
    egitimYiliId: activeEgitimYili?.id ?? null,
  };
}
