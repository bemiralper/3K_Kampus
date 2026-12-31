import { useEffect, useMemo, useRef, useState } from "react";
import type { MesaiSaati, MaasPlaniSatiri, OzetMetrikleri } from "../types";
import { calcOzetMetrikleri } from "../lib/contractCalc";
import { previewHesap } from "../services/api";

export interface SozlesmeHesapInput {
  maas_plani: MaasPlaniSatiri[];
  mesai_saatleri: MesaiSaati[];
  ders_birim_ucret: number;
  ders_ucret_tipi: string;
  sgk_gun: number;
  haftalik_calisma_gun_sayisi: number;
  baslangic_tarihi?: string;
  bitis_tarihi: string;
}

export function useSozlesmeHesap(input: SozlesmeHesapInput, serverOzet?: OzetMetrikleri | null) {
  const payloadKey = useMemo(
    () =>
      JSON.stringify({
        maas_plani: input.maas_plani || [],
        mesai_saatleri: input.mesai_saatleri || [],
        ders_birim_ucret: input.ders_birim_ucret,
        ders_ucret_tipi: input.ders_ucret_tipi,
        sgk_gun: input.sgk_gun,
        haftalik_calisma_gun_sayisi: input.haftalik_calisma_gun_sayisi,
        baslangic_tarihi: input.baslangic_tarihi,
        bitis_tarihi: input.bitis_tarihi,
      }),
    [
      input.maas_plani,
      input.mesai_saatleri,
      input.ders_birim_ucret,
      input.ders_ucret_tipi,
      input.sgk_gun,
      input.haftalik_calisma_gun_sayisi,
      input.baslangic_tarihi,
      input.bitis_tarihi,
    ],
  );

  const localOzet = useMemo(() => {
    const parsed = JSON.parse(payloadKey) as SozlesmeHesapInput;
    return calcOzetMetrikleri({
      maas_plani: parsed.maas_plani || [],
      mesai_saatleri: parsed.mesai_saatleri || [],
      ders_birim_ucret: parsed.ders_birim_ucret,
      ders_ucret_tipi: parsed.ders_ucret_tipi,
      sgk_gun: parsed.sgk_gun,
      haftalik_calisma_gun: parsed.haftalik_calisma_gun_sayisi,
      baslangic_tarihi: parsed.baslangic_tarihi,
      bitis_tarihi: parsed.bitis_tarihi,
    });
  }, [payloadKey]);

  const [serverSynced, setServerSynced] = useState<OzetMetrikleri | null>(null);
  const requestSeq = useRef(0);

  useEffect(() => {
    const seq = ++requestSeq.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await previewHesap(JSON.parse(payloadKey) as Partial<SozlesmeHesapInput>, controller.signal);
        if (!controller.signal.aborted && seq === requestSeq.current && res.success && res.data) {
          setServerSynced(res.data);
        }
      } catch {
        // Ignore aborted or transient preview failures; localOzet remains authoritative fallback.
      }
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [payloadKey]);

  // İlk yükleme özeti yalnız sunucu yeniden hesaplaması gelene kadar yedektir.
  const ozet = serverSynced || localOzet || serverOzet;
  return { ozet, localOzet };
}
