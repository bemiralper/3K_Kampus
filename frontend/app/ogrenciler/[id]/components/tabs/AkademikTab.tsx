'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { apiGet } from '@/lib/api';
import { fetchProgramlar } from '@/lib/ozel-ders-api';
import '../../ogrenci-akademik.css';
import '../akademik/ozel-ders-ogrenci.css';
import AkademikSubNav from '../akademik/AkademikSubNav';
import GenelBakisPanel from '../akademik/GenelBakisPanel';
import OzelDerslerPanel from '../akademik/OzelDerslerPanel';
import OdevlerPanel from '../akademik/OdevlerPanel';
import type {
  AkademikKayit,
  AkademikSubId,
  OzelDersInnerTab,
} from '../akademik/types';

interface AkademikTabProps {
  ogrenciId: number;
  onSwitchTopTab?: (tab: string) => void;
}

const VALID_SUB: AkademikSubId[] = [
  'genel',
  'ozel-dersler',
  'odevler',
];

const VALID_OD: OzelDersInnerTab[] = ['ozet', 'program', 'gecmis', 'paket'];

export default function AkademikTab({ ogrenciId, onSwitchTopTab }: AkademikTabProps) {
  const searchParams = useSearchParams();

  const [kayitlar, setKayitlar] = useState<AkademikKayit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasOzelProgram, setHasOzelProgram] = useState(false);

  const initialSub = (() => {
    const raw = searchParams.get('akademik') || 'genel';
    return VALID_SUB.includes(raw as AkademikSubId) ? (raw as AkademikSubId) : 'genel';
  })();
  const initialOd = (() => {
    const raw = searchParams.get('od') || 'ozet';
    return VALID_OD.includes(raw as OzelDersInnerTab) ? (raw as OzelDersInnerTab) : 'ozet';
  })();

  const [activeSub, setActiveSub] = useState<AkademikSubId>(initialSub);
  const [innerTab, setInnerTab] = useState<OzelDersInnerTab>(initialOd);

  const setQuery = useCallback(
    (patch: { akademik?: AkademikSubId; od?: OzelDersInnerTab }) => {
      if (patch.akademik) setActiveSub(patch.akademik);
      if (patch.od) setInnerTab(patch.od);
      if (typeof window === 'undefined') return;
      const url = new URL(window.location.href);
      url.searchParams.set('tab', 'akademik');
      if (patch.akademik) url.searchParams.set('akademik', patch.akademik);
      if (patch.od) url.searchParams.set('od', patch.od);
      else if (patch.akademik && patch.akademik !== 'ozel-dersler') url.searchParams.delete('od');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      apiGet<{ kayitlar?: AkademikKayit[] }>(`/ogrenciler/api/${ogrenciId}/akademik/`),
      fetchProgramlar({ ogrenci_id: ogrenciId }).catch(() => []),
    ])
      .then(([akRes, programs]) => {
        if (cancelled) return;
        if (akRes.success) {
          const data = (akRes.data || akRes) as { kayitlar?: AkademikKayit[] };
          setKayitlar(data.kayitlar || []);
        } else {
          setError(akRes.error || 'Akademik veriler yüklenemedi');
        }
        setHasOzelProgram(Array.isArray(programs) && programs.length > 0);
      })
      .catch(() => {
        if (!cancelled) setError('Akademik veriler yüklenirken hata oluştu');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ogrenciId]);

  const showOzelDersler = useMemo(() => {
    if (hasOzelProgram) return true;
    return kayitlar.some((k) =>
      k.kalemler.some((kalem) => ['ozel_ders', 'premium'].includes(kalem.kalem_turu)),
    );
  }, [hasOzelProgram, kayitlar]);

  // Eski ?akademik=sinavlar bağlantısını doğrudan üst Sınav sekmesine yönlendir
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const raw = new URLSearchParams(window.location.search).get('akademik');
    if (raw === 'sinavlar' && onSwitchTopTab) {
      onSwitchTopTab('sinav');
    }
  }, [onSwitchTopTab]);

  // Geçersiz seçili alt menüyü düzelt
  useEffect(() => {
    if (activeSub === 'ozel-dersler' && !showOzelDersler && !loading) {
      setQuery({ akademik: 'genel' });
    }
  }, [activeSub, showOzelDersler, loading, setQuery]);

  return (
    <div className="tab-panel akademik-tab akd-shell">
      <AkademikSubNav
        active={activeSub}
        onChange={(id) => setQuery({ akademik: id })}
        showOzelDersler={showOzelDersler || activeSub === 'ozel-dersler'}
        showSinifDersleri={false}
      />

      <div className="akd-panel-body">
        {activeSub === 'genel' && (
          <GenelBakisPanel kayitlar={kayitlar} loading={loading} error={error} />
        )}

        {activeSub === 'ozel-dersler' && (
          <OzelDerslerPanel
            ogrenciId={ogrenciId}
            innerTab={innerTab}
            onInnerTabChange={(od) => setQuery({ akademik: 'ozel-dersler', od })}
          />
        )}

        {activeSub === 'odevler' && <OdevlerPanel ogrenciId={ogrenciId} />}
      </div>
    </div>
  );
}
