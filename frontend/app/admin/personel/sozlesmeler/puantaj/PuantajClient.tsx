'use client';

import { Alert } from 'antd';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  FileSpreadsheet,
  FileText,
  Landmark,
  RefreshCw,
  Search,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import '@/app/personel/personel-aura.css';
import {
  fetchHakedisler, topluHakedisOlustur, updateHakedis,
  onaylaHakedis, onayGeriAlHakedis, odemeIptalHakedis, deleteHakedis, fetchHakedisStats,
  fetchAvanslar, createAvans, deleteAvans, iptalAvans,
  topluOnayla, topluOnayGeriAl, fetchFinansOdemeSecenekleri,
  downloadBordroPdfTekil, downloadBordroPdfToplu, downloadBordroEftExcel,
  geriAlOzelDersHakedis,
} from '../services/api';
import { BordroIbanLine } from '../components/BordroIbanLine';
import BordroOdemeModal from '../components/BordroOdemeModal';
import type {
  Hakedis, HakedisDurumu, HakedisStats, AvansKaydi, FinansOdemeSatiri,
} from '../types';
import { AY_ADLARI, odemeHesapMetni } from '../types';
import type { BordroDonemi } from '../lib/bordro-navigation';
import PersonelConfirmModal, { type PersonelConfirmVariant } from '@/components/personel/PersonelConfirmModal';
import { bordroAktar, fetchHakedisForBordro, type BirebirHakedis } from '@/lib/ozel-ders-api';
import { useKurum } from '@/lib/contexts/KurumContext';
import { downloadPersonelIbanExportXlsx } from '@/lib/personel-api';
import { downloadBlob } from '@/lib/download-file';
import AvansDrawer from './components/AvansDrawer';
import BordroDetailDrawer from './components/BordroDetailDrawer';
import EditSheet from './components/EditHakedisModal';
import {
  AY_KISA,
  DURUM_AD,
  addMonths,
  avansPlani,
  durumSinif,
  errMsg,
  fmtPara,
} from './bordro-utils';
import styles from './bordro.module.css';

type PreflightFilter = '' | 'sifir_net' | 'eksik_iban' | 'bekleyen_ozel' | 'ay_ici';

const BASE_PATH = '/admin/personel/sozlesmeler';

function pctDelta(current: number, prev: number | undefined): string | null {
  if (prev === undefined || prev <= 0) return null;
  const diff = ((current - prev) / prev) * 100;
  if (!Number.isFinite(diff) || Math.abs(diff) < 0.05) return '0%';
  return `${diff > 0 ? '+' : ''}${diff.toFixed(1).replace('.', ',')}%`;
}

export default function MaasBordrosuClient({
  initialBordroPeriod,
  initialOzelDetayId,
}: {
  initialBordroPeriod?: BordroDonemi;
  initialOzelDetayId?: number;
}) {
  const { activeKurum, activeSube, activeEgitimYili, initialized } = useKurum();
  const now = new Date();
  const yearLabel = activeEgitimYili
    ? `${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}`
    : null;

  const [yil, setYil] = useState(initialBordroPeriod?.year ?? now.getFullYear());
  const [ay, setAy] = useState(initialBordroPeriod?.month ?? now.getMonth() + 1);
  const [durumFiltre, setDurumFiltre] = useState<'' | HakedisDurumu>('');
  const [preflightFiltre, setPreflightFiltre] = useState<PreflightFilter>('');
  const [urlReady, setUrlReady] = useState(false);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(yil);
  const [exportOpen, setExportOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  const [hakedisler, setHakedisler] = useState<Hakedis[]>([]);
  const [stats, setStats] = useState<HakedisStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [arama, setArama] = useState('');
  const [exportBusy, setExportBusy] = useState('');
  const [busy, setBusy] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [pdfRowBusyId, setPdfRowBusyId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [detailId, setDetailId] = useState<number | null>(null);
  const [editItem, setEditItem] = useState<Hakedis | null>(null);
  const [odemeIds, setOdemeIds] = useState<number[] | null>(null);

  const [avansOpen, setAvansOpen] = useState(false);
  const [avansHakedis, setAvansHakedis] = useState<Hakedis | null>(null);
  const [avanslar, setAvanslar] = useState<AvansKaydi[]>([]);
  const [avansLoading, setAvansLoading] = useState(false);
  const [avansError, setAvansError] = useState<string | null>(null);
  const [finansWrite, setFinansWrite] = useState(false);

  const [ozelDetayRows, setOzelDetayRows] = useState<BirebirHakedis[]>([]);
  const [ozelDetayLoading, setOzelDetayLoading] = useState(false);
  const [ozelError, setOzelError] = useState('');
  const [ozelUndoBusy, setOzelUndoBusy] = useState(false);
  const openedInitialOzel = useRef<number>();

  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    variant: PersonelConfirmVariant;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const showToast = useCallback((type: 'ok' | 'err', msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ type, msg });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3800);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  // URL hydration & sync (?yil=&ay=&durum=)
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const y = Number(sp.get('yil'));
    const m = Number(sp.get('ay'));
    const d = sp.get('durum');
    if (Number.isInteger(y) && y >= 2000 && y <= 2100 && Number.isInteger(m) && m >= 1 && m <= 12) {
      setYil(y);
      setAy(m);
      setPickerYear(y);
    }
    if (d === 'HESAPLANDI' || d === 'ONAYLANDI' || d === 'ODENDI' || d === 'IPTAL') {
      setDurumFiltre(d);
    }
    setUrlReady(true);
  }, []);

  useEffect(() => {
    if (!urlReady) return;
    const sp = new URLSearchParams(window.location.search);
    sp.set('yil', String(yil));
    sp.set('ay', String(ay));
    if (durumFiltre) sp.set('durum', durumFiltre);
    else sp.delete('durum');
    sp.delete('bordro');
    window.history.replaceState(null, '', `${window.location.pathname}?${sp.toString()}`);
  }, [yil, ay, durumFiltre, urlReady]);

  // Outside click & Escape for popovers
  useEffect(() => {
    if (!pickerOpen && !exportOpen) return;
    const onDown = (e: MouseEvent) => {
      if (pickerOpen && pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
      if (exportOpen && exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPickerOpen(false);
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pickerOpen, exportOpen]);

  const openConfirm = (opts: {
    title: string;
    description: string;
    confirmLabel: string;
    variant: PersonelConfirmVariant;
    action: () => Promise<void>;
  }) => setConfirmState(opts);

  const loadSeq = useRef(0);
  const avansLoadSeq = useRef(0);
  const ozelLoadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoadError('');
    setSelectedIds(new Set());
    if (!initialized || !activeKurum?.id || !activeSube?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [hRes, sRes, fRes] = await Promise.all([
        fetchHakedisler(yil, ay),
        fetchHakedisStats(yil, ay),
        fetchFinansOdemeSecenekleri(),
      ]);
      if (seq !== loadSeq.current) return;
      if (!hRes.success || !hRes.data) throw new Error(hRes.error || 'Bordrolar yüklenemedi.');
      if (!sRes.success || !sRes.data) throw new Error(sRes.error || 'Bordro özeti yüklenemedi.');
      setHakedisler(hRes.data);
      setStats(sRes.data);
      setFinansWrite(Boolean(fRes.success && (fRes.data?.finans_write || fRes.data?.finans_manage)));
    } catch (err) {
      if (seq === loadSeq.current) {
        setHakedisler([]);
        setStats(null);
        setLoadError(errMsg(err, 'Bordro yüklenemedi.'));
      }
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yil, ay, initialized, activeKurum?.id, activeSube?.id, activeEgitimYili?.id]);

  useEffect(() => {
    if (!urlReady) return;
    void load();
  }, [load, urlReady]);

  const loadOzelForRow = useCallback(async (id: number) => {
    const seq = ++ozelLoadSeq.current;
    setOzelDetayRows([]);
    setOzelError('');
    setOzelDetayLoading(true);
    try {
      const rows = await fetchHakedisForBordro(id);
      if (seq === ozelLoadSeq.current) setOzelDetayRows(rows);
    } catch (err) {
      if (seq === ozelLoadSeq.current) setOzelError(errMsg(err, 'Özel ders satırları yüklenemedi.'));
    } finally {
      if (seq === ozelLoadSeq.current) setOzelDetayLoading(false);
    }
  }, []);

  const openDetail = useCallback((h: Hakedis) => {
    setDetailId(h.id);
    if ((h.ozel_ders_hakedis_toplam || 0) > 0) {
      void loadOzelForRow(h.id);
    } else {
      setOzelDetayRows([]);
      setOzelError('');
      setOzelDetayLoading(false);
    }
  }, [loadOzelForRow]);

  useEffect(() => {
    if (!initialOzelDetayId || initialOzelDetayId === openedInitialOzel.current) return;
    const match = hakedisler.find((row) => row.id === initialOzelDetayId);
    if (!match) return;
    openedInitialOzel.current = initialOzelDetayId;
    openDetail(match);
  }, [hakedisler, initialOzelDetayId, openDetail]);

  const detailItem = useMemo(
    () => (detailId !== null ? hakedisler.find((h) => h.id === detailId) ?? null : null),
    [detailId, hakedisler],
  );

  const handleTopluOlustur = useCallback(async () => {
    setBusy(true);
    try {
      const res = await topluHakedisOlustur(yil, ay);
      if (res.success && res.data) {
        showToast('ok', res.data.olusturulan > 0
          ? `${res.data.olusturulan} personel için bordro hazırlandı.`
          : 'Tüm bordrolar güncel.');
        void load();
      } else {
        showToast('err', res.error || 'Bordro oluşturulamadı.');
      }
    } catch (err) {
      showToast('err', errMsg(err, 'Bordro oluşturulamadı.'));
    }
    setBusy(false);
  }, [yil, ay, load, showToast]);

  const handleTransferOzel = async (ogretmenId?: number) => {
    setTransferBusy(true);
    try {
      const data = await bordroAktar(yil, ay, ogretmenId);
      showToast('ok', `${data.hakedis_linked} özel ders satırı ${data.bordro_updated} bordroya aktarıldı.`);
      await load();
      if (detailId) void loadOzelForRow(detailId);
    } catch (err) {
      showToast('err', errMsg(err, 'Özel ders aktarımı başarısız.'));
    } finally {
      setTransferBusy(false);
    }
  };

  const sayac = useMemo(() => {
    const out: Record<HakedisDurumu, { adet: number; tutar: number }> = {
      HESAPLANDI: { adet: 0, tutar: 0 },
      ONAYLANDI: { adet: 0, tutar: 0 },
      ODENDI: { adet: 0, tutar: 0 },
      IPTAL: { adet: 0, tutar: 0 },
    };
    hakedisler.forEach((h) => {
      out[h.durum].adet += 1;
      out[h.durum].tutar += h.net_hakedis;
    });
    return out;
  }, [hakedisler]);

  const preflightCounts = useMemo(() => {
    let sifirNet = 0;
    let eksikIban = 0;
    let bekleyenOzel = 0;
    let bekleyenOnayliAdet = 0;
    let bekleyenOnayliTutar = 0;
    let ayIci = 0;
    hakedisler.forEach((h) => {
      if (h.durum === 'IPTAL') return;
      if (h.net_hakedis <= 0) sifirNet += 1;
      if (h.eksik_iban) eksikIban += 1;
      if (h.ay_ici_hareket) ayIci += 1;
      const b = h.bekleyen_ozel_ders;
      if (b) {
        const t = b.onayli_adet + b.taslak_adet + b.inceleme_adet;
        if (t > 0) bekleyenOzel += 1;
        bekleyenOnayliAdet += b.onayli_adet;
        bekleyenOnayliTutar += b.onayli_tutar;
      }
    });
    return {
      sifirNet: stats?.sifir_net_sayisi ?? sifirNet,
      eksikIban: stats?.eksik_iban_sayisi ?? eksikIban,
      ayIci: stats?.ay_ici_hareket_sayisi ?? ayIci,
      bekleyenOzel,
      bekleyenOnayliAdet: stats?.bekleyen_ozel_ders?.onayli_adet ?? bekleyenOnayliAdet,
      bekleyenOnayliTutar: stats?.bekleyen_ozel_ders?.onayli_tutar ?? bekleyenOnayliTutar,
      bekleyenTaslakAdet: stats?.bekleyen_ozel_ders?.taslak_adet ?? 0,
      bekleyenIncelemeAdet: stats?.bekleyen_ozel_ders?.inceleme_adet ?? 0,
    };
  }, [hakedisler, stats]);

  const gorunen = useMemo(() => {
    const q = arama.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
    return hakedisler.filter((h) => {
      if (durumFiltre && h.durum !== durumFiltre) return false;
      if (preflightFiltre === 'sifir_net' && h.net_hakedis > 0) return false;
      if (preflightFiltre === 'eksik_iban' && !h.eksik_iban) return false;
      if (preflightFiltre === 'ay_ici' && !h.ay_ici_hareket) return false;
      if (preflightFiltre === 'bekleyen_ozel') {
        const b = h.bekleyen_ozel_ders;
        if (!b || b.onayli_adet + b.taslak_adet + b.inceleme_adet === 0) return false;
      }
      if (q && !`${h.personel_ad} ${h.sozlesme_turu_display}`.replace(/\s+/g, ' ').toLocaleLowerCase('tr').includes(q)) return false;
      return true;
    });
  }, [hakedisler, arama, durumFiltre, preflightFiltre]);

  const odemeHakedisler = useMemo(
    () => (odemeIds ? hakedisler.filter((h) => odemeIds.includes(h.id)) : []),
    [odemeIds, hakedisler],
  );

  const secilebilir = gorunen.filter((h) => h.durum !== 'ODENDI' && h.durum !== 'IPTAL');
  const hepsiSecili = secilebilir.length > 0 && secilebilir.every((h) => selectedIds.has(h.id));
  const secili = hakedisler.filter((h) => selectedIds.has(h.id));
  const seciliHesap = secili.filter((h) => h.durum === 'HESAPLANDI').length;
  const seciliOnay = secili.filter((h) => h.durum === 'ONAYLANDI').length;
  const seciliNetToplam = secili.reduce((sum, h) => sum + h.net_hakedis, 0);

  function shift(delta: number) {
    const next = addMonths(yil, ay, delta);
    setYil(next.yil);
    setAy(next.ay);
    setPickerYear(next.yil);
  }

  function changeStage(next: '' | HakedisDurumu) {
    setDurumFiltre((prev) => (prev === next ? '' : next));
    setSelectedIds(new Set());
  }

  function togglePreflight(next: PreflightFilter) {
    setPreflightFiltre((prev) => (prev === next ? '' : next));
    setSelectedIds(new Set());
  }

  function toggleSelect(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (hepsiSecili) setSelectedIds(new Set());
    else setSelectedIds(new Set(secilebilir.map((h) => h.id)));
  }

  function handleOnayla(ids: number[]) {
    if (!ids.length) return showToast('err', 'Yalnızca hesaplanmış bordrolar onaylanabilir.');
    openConfirm({
      title: 'Bordro Onayı',
      description: `${ids.length} bordro onaylanacaktır. Devam etmek istiyor musunuz?`,
      confirmLabel: 'Onayla',
      variant: 'primary',
      action: async () => {
        setBusy(true);
        try {
          if (ids.length === 1) {
            const res = await onaylaHakedis(ids[0]);
            if (!res.success) throw new Error(res.error || 'Bordro onaylanamadı.');
            showToast('ok', 'Bordro onaylandı.');
          } else {
            const res = await topluOnayla(ids);
            if (!res.success) throw new Error(res.error || 'Bordrolar onaylanamadı.');
            const errs = res.data?.hatalar || [];
            if (errs.length) showToast('err', errs.join(' · '));
            else showToast('ok', `${res.data?.onaylanan ?? ids.length} bordro onaylandı.`);
          }
          void load();
        } catch (err) {
          showToast('err', errMsg(err, 'Onaylanamadı.'));
        }
        setBusy(false);
      },
    });
  }

  function handleOnayGeriAl(ids: number[]) {
    if (!ids.length) return showToast('err', 'Yalnızca onaylanmış bordrolar geri alınabilir.');
    openConfirm({
      title: 'Onayı Geri Al',
      description: `${ids.length} bordro tekrar Hesaplandı durumuna dönecek.`,
      confirmLabel: 'Geri Al',
      variant: 'warning',
      action: async () => {
        setBusy(true);
        try {
          if (ids.length === 1) {
            const res = await onayGeriAlHakedis(ids[0]);
            if (!res.success) throw new Error(res.error || 'Onay geri alınamadı.');
            showToast('ok', 'Onay geri alındı.');
          } else {
            const res = await topluOnayGeriAl(ids);
            if (!res.success) throw new Error(res.error || 'Onaylar geri alınamadı.');
            const errs = res.data?.hatalar || [];
            if (errs.length) showToast('err', errs.join(' · '));
            else showToast('ok', `${res.data?.geri_alinan ?? ids.length} bordronun onayı geri alındı.`);
          }
          void load();
        } catch (err) {
          showToast('err', errMsg(err, 'Onay geri alınamadı.'));
        }
        setBusy(false);
      },
    });
  }

  function handleOdemeIptal(h: Hakedis) {
    openConfirm({
      title: 'Ödemeyi İptal Et',
      description: h.finans_gider_id
        ? `${h.personel_ad} bordro ödemesi iptal edilecek ve bağlı finans hareketleri terslenecektir.`
        : `${h.personel_ad} bordro ödemesi iptal edilip Onaylandı durumuna alınacaktır.`,
      confirmLabel: 'Ödemeyi İptal Et',
      variant: 'danger',
      action: async () => {
        setBusy(true);
        try {
          const res = await odemeIptalHakedis(h.id);
          if (!res.success) showToast('err', res.error || 'Ödeme iptal edilemedi.');
          else {
            showToast('ok', 'Bordro ödemesi iptal edildi.');
            void load();
          }
        } catch (err) {
          showToast('err', errMsg(err, 'Ödeme iptal edilemedi.'));
        }
        setBusy(false);
      },
    });
  }

  function handleDelete(id: number) {
    openConfirm({
      title: 'Bordro Kaydını Sil',
      description: 'Bu bordro kaydı silinecektir. Devam etmek istiyor musunuz?',
      confirmLabel: 'Sil',
      variant: 'danger',
      action: async () => {
        setBusy(true);
        try {
          const res = await deleteHakedis(id);
          if (!res.success) throw new Error(res.error || 'Bordro silinemedi.');
          showToast('ok', 'Bordro silindi.');
          setEditItem(null);
          if (detailId === id) setDetailId(null);
          void load();
        } catch (err) {
          showToast('err', errMsg(err, 'Silinemedi.'));
        } finally {
          setBusy(false);
        }
      },
    });
  }

  async function handleSave(id: number, data: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await updateHakedis(id, data);
      if (!res.success) throw new Error(res.error || 'Bordro kaydedilemedi.');
      showToast('ok', 'Kaydedildi.');
      setEditItem(null);
      void load();
    } catch (err) {
      showToast('err', errMsg(err, 'Kaydedilemedi.'));
    }
    setBusy(false);
  }

  async function openAvans(h: Hakedis) {
    const seq = ++avansLoadSeq.current;
    setAvansHakedis(h);
    setAvansError(null);
    setAvansOpen(true);
    setAvansLoading(true);
    setAvanslar([]);
    try {
      const res = await fetchAvanslar({ sozlesme_id: h.sozlesme_id });
      if (seq !== avansLoadSeq.current) return;
      if (!res.success || !res.data) throw new Error(res.error || 'Avanslar yüklenemedi.');
      setAvanslar(res.data);
    } catch (err) {
      if (seq === avansLoadSeq.current) showToast('err', errMsg(err, 'Avanslar yüklenemedi.'));
    } finally {
      if (seq === avansLoadSeq.current) setAvansLoading(false);
    }
  }

  async function handleAvansEkle(form: {
    tarih: string; tutar: number; aciklama: string; mahsup_yil: number; mahsup_ay: number;
    taksit_sayisi: number; avans_grup_id: string; gider_kategorisi_id?: number;
    odemeler?: FinansOdemeSatiri[]; skip_finans?: boolean; skip_finans_nedeni?: string;
  }) {
    if (!avansHakedis) return false;
    const taksit = Math.min(24, Math.max(1, form.taksit_sayisi || 1));
    try {
      const payload: Record<string, unknown> = {
        sozlesme_id: avansHakedis.sozlesme_id, tarih: form.tarih, tutar: form.tutar,
        aciklama: form.aciklama, mahsup_yil: form.mahsup_yil, mahsup_ay: form.mahsup_ay,
        taksit_sayisi: taksit, avans_grup_id: form.avans_grup_id,
      };
      if (form.gider_kategorisi_id) payload.gider_kategorisi_id = form.gider_kategorisi_id;
      if (form.odemeler) payload.odemeler = form.odemeler;
      if (form.skip_finans) {
        payload.skip_finans = true;
        payload.skip_finans_nedeni = form.skip_finans_nedeni || '';
      }
      const res = await createAvans(payload);
      if (!res.success) {
        const message = res.error || 'Avans eklenemedi.';
        setAvansError(message);
        showToast('err', message);
        return false;
      }
      setAvansError(null);
      const plan = avansPlani(form.tutar, form.mahsup_yil, form.mahsup_ay, taksit);
      const ozet = plan.map((p) => `${AY_ADLARI[p.ay]} ${p.yil} ${fmtPara(p.tutar)}`).join(', ');
      showToast('ok', taksit === 1 ? `${ozet} bordrosundan düşülecek.` : `${taksit} aya bölündü: ${ozet}`);
      const aRes = await fetchAvanslar({ sozlesme_id: avansHakedis.sozlesme_id });
      if (aRes.success && aRes.data) setAvanslar(aRes.data);
      void load();
      return true;
    } catch (err) {
      const message = errMsg(err, 'Avans eklenemedi.');
      setAvansError(message);
      showToast('err', message);
      return false;
    }
  }

  function handleAvansSil(avans: AvansKaydi) {
    openConfirm({
      title: avans.finans_gider_id ? 'Avans ve Finans Kaydını İptal Et' : 'Avans Kaydını Sil',
      description: avans.finans_gider_id
        ? 'Bu avans finans kaydına bağlıdır. Tüm taksitler silinecek ve kasa/banka çıkışı terslenecektir.'
        : 'Bu avans kaydı silinecektir.',
      confirmLabel: avans.finans_gider_id ? 'İptal Et' : 'Sil',
      variant: 'danger',
      action: async () => {
        try {
          const res = avans.finans_gider_id ? await iptalAvans(avans.id) : await deleteAvans(avans.id);
          if (!res.success) {
            const message = res.error || 'Avans işlemi başarısız.';
            setAvansError(message);
            showToast('err', message);
            return;
          }
          setAvansError(null);
          showToast('ok', avans.finans_gider_id ? 'Avans ve finans ödemesi iptal edildi.' : 'Avans silindi.');
          if (avansHakedis) {
            const aRes = await fetchAvanslar({ sozlesme_id: avansHakedis.sozlesme_id });
            if (aRes.success && aRes.data) setAvanslar(aRes.data);
          }
          void load();
        } catch (err) {
          const message = errMsg(err, 'İşlem başarısız.');
          setAvansError(message);
          showToast('err', message);
        }
      },
    });
  }

  function handleUndoOzel(h: Hakedis) {
    const totalLabel = fmtPara(ozelDetayRows.reduce((sum, row) => sum + row.tutar, 0));
    openConfirm({
      title: 'Özel Ders Aktarımını Geri Al',
      description: `${ozelDetayRows.length} özel ders satırı (${totalLabel}) açık bordrodan geri alınsın mı?`,
      confirmLabel: 'Geri Al',
      variant: 'warning',
      action: async () => {
        setOzelUndoBusy(true);
        try {
          const res = await geriAlOzelDersHakedis(h.id);
          if (!res.success) throw new Error(res.error || 'Geri alınamadı.');
          showToast('ok', `${res.data?.geri_alinan ?? 0} özel ders satırı geri alındı.`);
          setOzelDetayRows([]);
          void load();
        } catch (err) {
          showToast('err', errMsg(err, 'Geri alınamadı.'));
        } finally {
          setOzelUndoBusy(false);
        }
      },
    });
  }

  async function handlePdfTekil(id: number) {
    setPdfRowBusyId(id);
    try {
      const res = await downloadBordroPdfTekil(id);
      if (!res.success) showToast('err', res.error || 'Bordro fişi indirilemedi.');
    } catch (err) {
      showToast('err', errMsg(err, 'Bordro fişi indirilemedi.'));
    } finally {
      setPdfRowBusyId(null);
    }
  }

  async function runExport(kind: 'pdf' | 'eft' | 'iban', ids?: number[]) {
    setExportOpen(false);
    setExportBusy(kind);
    try {
      if (kind === 'pdf') {
        const res = await downloadBordroPdfToplu(yil, ay);
        if (!res.success) showToast('err', res.error || 'PDF indirilemedi.');
      } else if (kind === 'eft') {
        const res = await downloadBordroEftExcel(yil, ay, ids);
        if (!res.success) showToast('err', res.error || 'EFT Excel indirilemedi.');
        else showToast('ok', 'Banka EFT listesi indirildi.');
      } else {
        const blob = await downloadPersonelIbanExportXlsx({ show_inactive: false });
        downloadBlob(blob, 'personel_iban_rehberi.xlsx');
      }
    } catch (err) {
      showToast('err', errMsg(err, 'Dışa aktarma başarısız.'));
    } finally {
      setExportBusy('');
    }
  }

  const activeTotalCount = hakedisler.filter((h) => h.durum !== 'IPTAL').length;
  const paidPct = activeTotalCount > 0 ? Math.round((sayac.ODENDI.adet / activeTotalCount) * 100) : 0;
  const approvedOrPaidPct = activeTotalCount > 0
    ? Math.round(((sayac.ONAYLANDI.adet + sayac.ODENDI.adet) / activeTotalCount) * 100)
    : 0;
  const brutDelta = pctDelta(stats?.toplam_brut ?? 0, stats?.onceki_ay?.toplam_brut);
  const netDelta = pctDelta(stats?.toplam_net ?? 0, stats?.onceki_ay?.toplam_net);
  const avansKesintiToplam = (stats?.toplam_avans ?? 0) + (stats?.toplam_kesinti ?? 0);
  const hasPreflight =
    preflightCounts.bekleyenOnayliAdet > 0
    || preflightCounts.bekleyenTaslakAdet > 0
    || preflightCounts.bekleyenIncelemeAdet > 0
    || preflightCounts.sifirNet > 0
    || preflightCounts.eksikIban > 0
    || preflightCounts.ayIci > 0;

  return (
    <div className={`${styles.page} prs-page`}>
      {toast && (
        <div className={`${styles.toast} ${toast.type === 'ok' ? styles.toastOk : styles.toastErr}`} role="status">
          {toast.msg}
        </div>
      )}

      {/* ── Aura Komuta Merkezi Hero ── */}
      <header className={styles.cmdHero}>
        <div className={styles.cmdHeroTop}>
          <div className={styles.cmdHeroLeft}>
            <span className={styles.cmdHeroIcon} aria-hidden><Wallet size={22} /></span>
            <div className={styles.cmdHeroText}>
              <h1 className={styles.cmdHeroTitle}>Maaş Bordrosu</h1>
              <p className={styles.cmdHeroSub}>
                {[activeSube?.ad || 'Personel', yearLabel ? `${yearLabel} eğitim yılı` : 'Aylık hakediş ve ödeme merkezi'].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>

          <div className={styles.cmdHeroActions}>
            <div className={styles.periodControl} ref={pickerRef}>
              <button type="button" className={styles.stepBtn} aria-label="Önceki ay" onClick={() => shift(-1)}>
                <ChevronLeft size={16} aria-hidden />
              </button>
              <button
                type="button"
                className={styles.periodTrigger}
                aria-expanded={pickerOpen}
                aria-haspopup="dialog"
                onClick={() => { setPickerYear(yil); setPickerOpen((v) => !v); }}
              >
                <span>{AY_ADLARI[ay]} {yil}</span>
                <ChevronDown size={14} aria-hidden />
              </button>
              <button type="button" className={styles.stepBtn} aria-label="Sonraki ay" onClick={() => shift(1)}>
                <ChevronRight size={16} aria-hidden />
              </button>

              {pickerOpen && (
                <div className={styles.periodPopover} role="dialog" aria-label="Dönem seç">
                  <div className={styles.popoverYearRow}>
                    <button type="button" aria-label="Önceki yıl" onClick={() => setPickerYear((y) => y - 1)}>
                      <ChevronLeft size={15} />
                    </button>
                    <strong>{pickerYear}</strong>
                    <button type="button" aria-label="Sonraki yıl" onClick={() => setPickerYear((y) => y + 1)}>
                      <ChevronRight size={15} />
                    </button>
                  </div>
                  <div className={styles.popoverMonthGrid}>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={pickerYear === yil && m === ay}
                        onClick={() => {
                          setYil(pickerYear);
                          setAy(m);
                          setPickerOpen(false);
                        }}
                      >
                        {AY_KISA[m]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <button type="button" className={styles.ghost} disabled={busy} onClick={handleTopluOlustur}>
              <RefreshCw size={14} aria-hidden />
              <span>{busy ? 'Güncelleniyor…' : 'Güncelle'}</span>
            </button>

            <div className={styles.exportWrap} ref={exportRef}>
              <button
                type="button"
                className={styles.primary}
                disabled={Boolean(exportBusy)}
                aria-expanded={exportOpen}
                aria-haspopup="menu"
                onClick={() => setExportOpen((v) => !v)}
              >
                <Download size={14} aria-hidden />
                <span>{exportBusy ? 'Hazırlanıyor…' : 'Dışa aktar'}</span>
                <ChevronDown size={13} aria-hidden />
              </button>
              {exportOpen && (
                <div className={styles.exportMenu} role="menu">
                  <button type="button" role="menuitem" onClick={() => void runExport('pdf')}>
                    <FileDown size={15} aria-hidden />
                    <span><b>Toplu Bordro PDF</b><small>Seçili ayın tüm bordroları</small></span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => void runExport('eft')}>
                    <FileSpreadsheet size={15} aria-hidden />
                    <span><b>Banka EFT Listesi (Excel)</b><small>Tutar, IBAN ve dönem açıklaması</small></span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => void runExport('iban')}>
                    <Landmark size={15} aria-hidden />
                    <span><b>IBAN Rehberi (Excel)</b><small>Tüm aktif personelin IBAN listesi</small></span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <nav className={styles.subNav} aria-label="Personel sözleşme ve bordro sayfaları">
          <Link href={BASE_PATH} className={styles.subNavLink}>
            <FileText size={14} aria-hidden /> Sözleşmeler
          </Link>
          <span className={`${styles.subNavLink} ${styles.subNavActive}`} aria-current="page">
            <Wallet size={14} aria-hidden /> Maaş Bordrosu
          </span>
          <Link href={`${BASE_PATH}/odeme-onay?yil=${yil}&ay=${ay}`} className={styles.subNavLink}>
            <CheckCircle2 size={14} aria-hidden /> Ödeme Onay
          </Link>
          <Link href={`${BASE_PATH}/rapor`} className={styles.subNavLink}>
            <BarChart3 size={14} aria-hidden /> Maliyet Raporu
          </Link>
        </nav>
      </header>

      {/* ── 3 Aşamalı Ödeme Hattı (Pipeline) ── */}
      <section className={styles.pipelineCard} aria-label="Ödeme aşamaları">
        <div className={styles.pipelineSteps}>
          <button
            type="button"
            className={styles.pipeStep}
            data-tone="calc"
            aria-pressed={durumFiltre === 'HESAPLANDI'}
            onClick={() => changeStage('HESAPLANDI')}
          >
            <span className={styles.pipeIdx}>1</span>
            <div className={styles.pipeBody}>
              <span>Hazırlık</span>
              <strong>{sayac.HESAPLANDI.adet} bordro</strong>
              <small>{fmtPara(sayac.HESAPLANDI.tutar)}</small>
            </div>
          </button>
          <button
            type="button"
            className={styles.pipeStep}
            data-tone="approved"
            aria-pressed={durumFiltre === 'ONAYLANDI'}
            onClick={() => changeStage('ONAYLANDI')}
          >
            <span className={styles.pipeIdx}>2</span>
            <div className={styles.pipeBody}>
              <span>Onaylı · Ödeme Bekliyor</span>
              <strong>{sayac.ONAYLANDI.adet} bordro</strong>
              <small>{fmtPara(sayac.ONAYLANDI.tutar)}</small>
            </div>
          </button>
          <button
            type="button"
            className={styles.pipeStep}
            data-tone="paid"
            aria-pressed={durumFiltre === 'ODENDI'}
            onClick={() => changeStage('ODENDI')}
          >
            <span className={styles.pipeIdx}>3</span>
            <div className={styles.pipeBody}>
              <span>Ödendi</span>
              <strong>{sayac.ODENDI.adet} bordro</strong>
              <small>{fmtPara(sayac.ODENDI.tutar)}</small>
            </div>
          </button>
        </div>
        <div className={styles.pipelineTrack} role="presentation">
          <span className={styles.pipeBarApproved} style={{ width: `${approvedOrPaidPct}%` }} />
          <span className={styles.pipeBarPaid} style={{ width: `${paidPct}%` }} />
        </div>
      </section>

      {/* ── Özet KPI Kartları ── */}
      <section className={styles.kpis}>
        <article className={styles.kpi} title="Sabit maaş + ders + özel ders + prim + fazla mesai + ek ödeme (SGK/vergi kesintisi içermez)">
          <div className={styles.kpiLabel}>Toplam Hakediş</div>
          <div className={styles.kpiValue}>{stats ? fmtPara(stats.toplam_brut) : '—'}</div>
          <div className={styles.kpiFoot}>
            {stats?.kayit_sayisi ?? 0} bordro
            {brutDelta && <span className={styles.deltaTag}>{brutDelta} geçen aya göre</span>}
          </div>
        </article>
        <article className={styles.kpi}>
          <div className={styles.kpiLabel}>Ödenecek Net</div>
          <div className={styles.kpiValue}>{stats ? fmtPara(stats.toplam_net) : '—'}</div>
          <div className={styles.kpiFoot}>
            Avans &amp; kesinti düşülmüş
            {netDelta && <span className={styles.deltaTag}>{netDelta}</span>}
          </div>
        </article>
        <article className={styles.kpi}>
          <div className={styles.kpiLabel}>Avans &amp; Kesinti</div>
          <div className={styles.kpiValue}>{stats ? fmtPara(avansKesintiToplam) : '—'}</div>
          <div className={styles.kpiFoot}>
            Avans {stats ? fmtPara(stats.toplam_avans ?? 0) : '—'} · Kesinti {stats ? fmtPara(stats.toplam_kesinti ?? 0) : '—'}
          </div>
        </article>
        <article className={styles.kpi}>
          <div className={styles.kpiLabel}>Ders Adedi</div>
          <div className={styles.kpiValue}>{stats ? stats.toplam_ders_saat : '—'}</div>
          <div className={styles.kpiFoot}>Ücretli yoklama · manuel düzeltilebilir</div>
        </article>
      </section>

      {/* ── Akıllı Ön Kontrol (Pre-flight) Şeridi ── */}
      {!loading && !loadError && hasPreflight && (
        <section className={styles.preflight} aria-label="Ön kontrol uyarıları">
          {preflightCounts.bekleyenOnayliAdet > 0 && (
            <div className={styles.prePill} data-tone="warn">
              <AlertTriangle size={14} aria-hidden />
              <span>{preflightCounts.bekleyenOnayliAdet} onaylı özel ders bekliyor ({fmtPara(preflightCounts.bekleyenOnayliTutar)})</span>
              <button type="button" disabled={transferBusy} onClick={() => void handleTransferOzel()}>
                {transferBusy ? 'Aktarılıyor…' : 'Aktar'}
              </button>
              <Link href={`/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi?yil=${yil}&ay=${ay}`}>İncele</Link>
            </div>
          )}
          {(preflightCounts.bekleyenTaslakAdet > 0 || preflightCounts.bekleyenIncelemeAdet > 0) && (
            <Link
              href={`/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi?yil=${yil}&ay=${ay}`}
              className={styles.prePill}
              data-tone="info"
            >
              <Sparkles size={14} aria-hidden />
              <span>
                {[
                  preflightCounts.bekleyenTaslakAdet ? `${preflightCounts.bekleyenTaslakAdet} taslak` : '',
                  preflightCounts.bekleyenIncelemeAdet ? `${preflightCounts.bekleyenIncelemeAdet} incelemede` : '',
                ].filter(Boolean).join(' · ')} özel ders
              </span>
            </Link>
          )}
          {preflightCounts.sifirNet > 0 && (
            <button
              type="button"
              className={styles.prePill}
              data-tone="muted"
              aria-pressed={preflightFiltre === 'sifir_net'}
              onClick={() => togglePreflight('sifir_net')}
            >
              <span>{preflightCounts.sifirNet} sıfır/negatif netli</span>
            </button>
          )}
          {preflightCounts.eksikIban > 0 && (
            <button
              type="button"
              className={styles.prePill}
              data-tone="bad"
              aria-pressed={preflightFiltre === 'eksik_iban'}
              onClick={() => togglePreflight('eksik_iban')}
            >
              <span>{preflightCounts.eksikIban} eksik IBAN</span>
            </button>
          )}
          {preflightCounts.ayIci > 0 && (
            <button
              type="button"
              className={styles.prePill}
              data-tone="info"
              aria-pressed={preflightFiltre === 'ay_ici'}
              onClick={() => togglePreflight('ay_ici')}
            >
              <CalendarClock size={14} aria-hidden />
              <span>{preflightCounts.ayIci} ay içi giriş/çıkış</span>
            </button>
          )}
        </section>
      )}

      {/* ── Arama ve Durum Araç Çubuğu ── */}
      <div className={styles.tools}>
        <label className={styles.searchWrap}>
          <Search size={15} aria-hidden />
          <input
            className={styles.searchInput}
            value={arama}
            onChange={(e) => { setArama(e.target.value); setSelectedIds(new Set()); }}
            placeholder="Personel veya sözleşme türü ara…"
            aria-label="Personel ara"
          />
        </label>
        <div className={styles.chips} role="group" aria-label="Bordro durumu">
          <button
            type="button"
            className={`${styles.chip} ${durumFiltre === '' && !preflightFiltre ? styles.chipOn : ''}`}
            aria-pressed={durumFiltre === '' && !preflightFiltre}
            onClick={() => { setDurumFiltre(''); setPreflightFiltre(''); setSelectedIds(new Set()); }}
          >
            Tümü {hakedisler.length}
          </button>
          {sayac.IPTAL.adet > 0 && (
            <button
              type="button"
              className={`${styles.chip} ${durumFiltre === 'IPTAL' ? styles.chipOn : ''}`}
              aria-pressed={durumFiltre === 'IPTAL'}
              onClick={() => changeStage('IPTAL')}
            >
              İptal {sayac.IPTAL.adet}
            </button>
          )}
          {preflightFiltre && (
            <button type="button" className={`${styles.chip} ${styles.chipOn}`} onClick={() => setPreflightFiltre('')}>
              Süzgeci temizle ×
            </button>
          )}
        </div>
      </div>

      {/* ── Liste / Kartlar ── */}
      {loading && hakedisler.length === 0 ? (
        <PageLoadingCard label="Bordrolar hazırlanıyor…" />
      ) : loadError ? (
        <Alert type="error" showIcon message={loadError} action={
          <button type="button" className={styles.ghost} onClick={load}>Tekrar dene</button>
        } />
      ) : hakedisler.length === 0 ? (
        <div className={styles.empty}>
          Bu ay için bordro yok. Aktif sözleşme varsa <strong>«Güncelle»</strong> butonuyla oluşturulur.
        </div>
      ) : gorunen.length === 0 ? (
        <div className={styles.empty}>Bu süzgeçte personel bulunamadı.</div>
      ) : (
        <>
          {/* Mobil / Tablet Kartlar */}
          <div className={styles.cards}>
            {gorunen.map((h) => {
              const pOzel = (h.bekleyen_ozel_ders?.onayli_adet || 0) + (h.bekleyen_ozel_ders?.taslak_adet || 0) + (h.bekleyen_ozel_ders?.inceleme_adet || 0);
              const digerEk = h.prim + h.fazla_mesai + h.ek_odeme;
              const ozelTutar = h.ozel_ders_hakedis_toplam || 0;
              const gelecekAvans = h.gelecek_avans_toplam || 0;
              const gelecekLabel = (h.gelecek_avans_ozet || [])
                .map((g) => `${AY_KISA[g.ay] || g.ay_display} ${String(g.yil).slice(-2)}`)
                .join(', ');
              const canOpenAvans = h.durum === 'HESAPLANDI' || h.avans > 0 || gelecekAvans > 0;
              return (
                <article key={h.id} className={`${styles.card} ${selectedIds.has(h.id) ? styles.cardOn : ''}`}>
                  <div className={styles.cardTop}>
                    {h.durum !== 'ODENDI' && h.durum !== 'IPTAL' ? (
                      <input className={styles.check} type="checkbox" checked={selectedIds.has(h.id)} onChange={() => toggleSelect(h.id)} aria-label={`${h.personel_ad} seç`} />
                    ) : <span className={styles.check} />}
                    <div className={styles.who}>
                      <button type="button" className={styles.nameBtn} onClick={() => openDetail(h)}>
                        {h.personel_ad}
                      </button>
                      <div className={styles.tagRow}>
                        <span className={styles.typeBadge}>{h.sozlesme_turu_display}</span>
                        {h.eksik_iban ? (
                          <span className={styles.miniTagBad}>IBAN yok</span>
                        ) : (
                          <BordroIbanLine iban={h.personel_iban} sahibi={h.personel_iban_sahibi} />
                        )}
                        {pOzel > 0 && <span className={styles.miniTagWarn}>{pOzel} özel ders bekliyor</span>}
                        {gelecekAvans > 0 && (
                          <button type="button" className={styles.miniTagAvans} onClick={() => void openAvans(h)}>
                            Gelecek avans: {fmtPara(gelecekAvans)} ({gelecekLabel})
                          </button>
                        )}
                        {h.ay_ici_hareket && <span className={styles.miniTagInfo}>Ay içi</span>}
                      </div>
                    </div>
                    <div className={styles.cardNet}>
                      <strong>{fmtPara(h.net_hakedis)}</strong>
                      <span className={`${styles.pill} ${durumSinif(h.durum)}`}>{h.durum_display || DURUM_AD[h.durum]}</span>
                    </div>
                  </div>
                  <div className={styles.cardGrid}>
                    <div>
                      <span>Sabit maaş</span>
                      <b>{fmtPara(h.sabit_maas)}</b>
                    </div>
                    <div>
                      <span>Sınıf / ek ders</span>
                      <b>
                        {h.ders_ucreti_toplam > 0
                          ? fmtPara(h.ders_ucreti_toplam)
                          : h.sozlesme_turu === 'TAM_ZAMANLI' && h.ders_basi_ucret <= 0
                            ? 'Maaş dahil'
                            : h.ders_basi_ucret > 0
                              ? `${fmtPara(h.ders_basi_ucret)}/ders`
                              : 'Ücret tanımsız'}
                      </b>
                    </div>
                    <div>
                      <span>Özel ders</span>
                      <b>{ozelTutar > 0 ? fmtPara(ozelTutar) : pOzel > 0 ? `${pOzel} bekliyor` : '—'}</b>
                    </div>
                    <div>
                      <span>Ekler</span>
                      <b>{digerEk > 0 ? fmtPara(digerEk) : '—'}</b>
                    </div>
                    <div>
                      <span>Bu ay avans / kesinti</span>
                      <b className={(h.avans + h.kesintiler) > 0 ? styles.neg : undefined}>
                        {(h.avans + h.kesintiler) > 0 ? `−${fmtPara(h.avans + h.kesintiler)}` : '—'}
                      </b>
                    </div>
                    {gelecekAvans > 0 && (
                      <div>
                        <span>Gelecek avans</span>
                        <b className={styles.futureText}>−{fmtPara(gelecekAvans)} · {gelecekLabel}</b>
                      </div>
                    )}
                  </div>
                  <div className={styles.cardActions}>
                    <button type="button" className={styles.textBtn} onClick={() => openDetail(h)}>Detay</button>
                    {canOpenAvans && (
                      <button type="button" className={styles.textBtn} disabled={busy} onClick={() => void openAvans(h)}>Avans</button>
                    )}
                    {h.durum === 'HESAPLANDI' && (
                      <button type="button" className={styles.textBtn} disabled={busy} onClick={() => handleOnayla([h.id])}>Onayla</button>
                    )}
                    {h.durum === 'ONAYLANDI' && (
                      <button type="button" className={styles.textBtn} disabled={busy} onClick={() => setOdemeIds([h.id])}>Ödeme kaydet</button>
                    )}
                    <button type="button" className={styles.textBtn} disabled={pdfRowBusyId === h.id} onClick={() => void handlePdfTekil(h.id)}>
                      {pdfRowBusyId === h.id ? 'PDF…' : 'PDF'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Masaüstü Tablo */}
          <div className={styles.desk}>
            <div className={styles.tableWrap}>
              <table>
                <thead>
                  <tr>
                    <th>
                      <input className={styles.check} type="checkbox" checked={hepsiSecili} onChange={toggleAll} aria-label="Tümünü seç" />
                    </th>
                    <th>Personel</th>
                    <th>Durum</th>
                    <th className={styles.numCol}>Sabit</th>
                    <th className={styles.numCol}>Ders Ücreti</th>
                    <th className={styles.numCol}>Özel Ders</th>
                    <th className={styles.numCol}>Ekler</th>
                    <th className={styles.numCol}>Avans / Kesinti</th>
                    <th className={styles.numCol}>Ödenecek Net</th>
                    <th>İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {gorunen.map((h) => {
                    const pOzel = (h.bekleyen_ozel_ders?.onayli_adet || 0) + (h.bekleyen_ozel_ders?.taslak_adet || 0) + (h.bekleyen_ozel_ders?.inceleme_adet || 0);
                    const digerEk = h.prim + h.fazla_mesai + h.ek_odeme;
                    const ozelTutar = h.ozel_ders_hakedis_toplam || 0;
                    const totalDed = h.avans + h.kesintiler;
                    const gelecekAvans = h.gelecek_avans_toplam || 0;
                    const gelecekLabel = (h.gelecek_avans_ozet || [])
                      .map((g) => `${AY_KISA[g.ay] || g.ay_display} ${String(g.yil).slice(-2)}`)
                      .join(', ');
                    const canOpenAvans = h.durum === 'HESAPLANDI' || h.avans > 0 || gelecekAvans > 0;
                    return (
                      <tr key={h.id} className={selectedIds.has(h.id) ? styles.rowSelected : undefined}>
                        <td>
                          {h.durum !== 'ODENDI' && h.durum !== 'IPTAL' ? (
                            <input className={styles.check} type="checkbox" checked={selectedIds.has(h.id)} onChange={() => toggleSelect(h.id)} aria-label={`${h.personel_ad} seç`} />
                          ) : <span className={styles.muted}>—</span>}
                        </td>
                        <td>
                          <button type="button" className={styles.nameBtn} onClick={() => openDetail(h)}>
                            {h.personel_ad}
                          </button>
                          <div className={styles.tagRow}>
                            <span className={styles.typeBadge}>{h.sozlesme_turu_display}</span>
                            {h.eksik_iban ? (
                              <span className={styles.miniTagBad}>IBAN yok</span>
                            ) : (
                              <BordroIbanLine iban={h.personel_iban} sahibi={h.personel_iban_sahibi} />
                            )}
                            {pOzel > 0 && <span className={styles.miniTagWarn}>{pOzel} özel ders</span>}
                            {gelecekAvans > 0 && (
                              <button
                                type="button"
                                className={styles.miniTagAvans}
                                title={`Bu avans ${gelecekLabel} bordrosundan düşülecek`}
                                onClick={() => void openAvans(h)}
                              >
                                Gelecek avans: {fmtPara(gelecekAvans)} ({gelecekLabel})
                              </button>
                            )}
                            {h.ay_ici_hareket && <span className={styles.miniTagInfo}>Ay içi</span>}
                            {h.durum === 'ODENDI' && (
                              <span className={styles.meta}>{odemeHesapMetni(h.odeme_hesaplari, h.durum).split('\n').join(' / ')}</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className={`${styles.pill} ${durumSinif(h.durum)}`}>{h.durum_display || DURUM_AD[h.durum]}</span>
                        </td>
                        <td className={styles.numCol}>{fmtPara(h.sabit_maas)}</td>
                        <td className={styles.numCol}>
                          {h.ders_ucreti_toplam > 0 ? (
                            <>
                              <div>{fmtPara(h.ders_ucreti_toplam)}</div>
                              <small className={styles.subNum}>
                                {h.toplam_ders_saati} ders × {fmtPara(h.ders_basi_ucret)}
                              </small>
                            </>
                          ) : h.ders_basi_ucret > 0 ? (
                            <>
                              <small className={styles.subNum}>{fmtPara(h.ders_basi_ucret)}/ders</small>
                              {(h.yoklama_ders_saati || 0) > 0 ? (
                                <small className={styles.suggestHint}>Yoklama: {h.yoklama_ders_saati} ders</small>
                              ) : h.sozlesme_turu === 'DERS_UCRETLI' && (h.planlanan_ders_saati || 0) > 0 ? (
                                <small className={styles.suggestHint}>Prog: {h.planlanan_ders_saati} ders</small>
                              ) : (
                                <small className={styles.muted}>0 ders</small>
                              )}
                            </>
                          ) : h.sozlesme_turu === 'KARMA' || h.sozlesme_turu === 'DERS_UCRETLI' ? (
                            <small className={styles.miniTagBad}>Ücret tanımsız</small>
                          ) : (
                            <small className={styles.muted}>Maaş dahil</small>
                          )}
                        </td>
                        <td className={styles.numCol}>
                          {ozelTutar > 0 ? (
                            <>
                              <div>{fmtPara(ozelTutar)}</div>
                              {pOzel > 0 && <small className={styles.pendingSub}>+{pOzel} bekliyor</small>}
                            </>
                          ) : pOzel > 0 ? (
                            <small className={styles.pendingSub}>{pOzel} bekliyor</small>
                          ) : (
                            <span className={styles.muted}>—</span>
                          )}
                        </td>
                        <td className={styles.numCol}>
                          {digerEk > 0 ? (
                            <>
                              <div>{fmtPara(digerEk)}</div>
                              <small className={styles.subNum}>
                                {[
                                  h.prim > 0 ? 'Prim' : '',
                                  h.fazla_mesai > 0 ? 'Mesai' : '',
                                  h.ek_odeme > 0 ? 'Ek' : '',
                                ].filter(Boolean).join(' · ')}
                              </small>
                            </>
                          ) : (
                            <span className={styles.muted}>—</span>
                          )}
                        </td>
                        <td className={styles.numCol}>
                          {totalDed > 0 ? (
                            <>
                              <div className={styles.neg}>−{fmtPara(totalDed)}</div>
                              <small className={styles.subNum}>
                                {[
                                  h.avans > 0 ? `Avans ${fmtPara(h.avans)}` : '',
                                  h.kesintiler > 0 ? `Kes. ${fmtPara(h.kesintiler)}` : '',
                                ].filter(Boolean).join(' · ')}
                              </small>
                            </>
                          ) : gelecekAvans > 0 ? (
                            <button
                              type="button"
                              className={styles.futureDedBtn}
                              title={`Bu ay kesilmedi; ${gelecekLabel} bordrosundan düşülecek`}
                              onClick={() => void openAvans(h)}
                            >
                              <span>−{fmtPara(gelecekAvans)}</span>
                              <small>{gelecekLabel}</small>
                            </button>
                          ) : (
                            <span className={styles.muted}>—</span>
                          )}
                          {totalDed > 0 && gelecekAvans > 0 && (
                            <button
                              type="button"
                              className={styles.futureInlineLink}
                              onClick={() => void openAvans(h)}
                            >
                              +{fmtPara(gelecekAvans)} ({gelecekLabel})
                            </button>
                          )}
                        </td>
                        <td className={`${styles.numCol} ${styles.net}`}>{fmtPara(h.net_hakedis)}</td>
                        <td>
                          <div className={styles.rowActions}>
                            <button type="button" className={styles.textBtn} onClick={() => openDetail(h)}>Detay</button>
                            {h.durum === 'HESAPLANDI' && (
                              <button type="button" className={styles.textBtn} disabled={busy} onClick={() => handleOnayla([h.id])}>Onayla</button>
                            )}
                            {h.durum === 'ONAYLANDI' && (
                              <button type="button" className={styles.textBtn} disabled={busy} onClick={() => setOdemeIds([h.id])}>Öde</button>
                            )}
                            {canOpenAvans && (
                              <button
                                type="button"
                                className={styles.iconActionBtn}
                                title="Avans ekle / görüntüle"
                                aria-label={`${h.personel_ad} avans yönetimi`}
                                disabled={busy}
                                onClick={() => void openAvans(h)}
                              >
                                <Wallet size={14} aria-hidden />
                              </button>
                            )}
                            <button
                              type="button"
                              className={styles.iconActionBtn}
                              title="Bordro fişi PDF indir"
                              aria-label={`${h.personel_ad} bordro fişi PDF indir`}
                              disabled={pdfRowBusyId === h.id}
                              onClick={() => void handlePdfTekil(h.id)}
                            >
                              <FileDown size={15} aria-hidden />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  {(() => {
                    const footerRows = durumFiltre === 'IPTAL' ? gorunen : gorunen.filter((h) => h.durum !== 'IPTAL');
                    const footerLabel = durumFiltre === 'IPTAL'
                      ? `İptal toplamı (${footerRows.length})`
                      : `Aktif toplam (${footerRows.length})`;
                    return (
                      <tr>
                        <td />
                        <td colSpan={2}>{footerLabel}</td>
                        <td className={styles.numCol}>{fmtPara(footerRows.reduce((s, h) => s + h.sabit_maas, 0))}</td>
                        <td className={styles.numCol}>{fmtPara(footerRows.reduce((s, h) => s + h.ders_ucreti_toplam, 0))}</td>
                        <td className={styles.numCol}>{fmtPara(footerRows.reduce((s, h) => s + (h.ozel_ders_hakedis_toplam || 0), 0))}</td>
                        <td className={styles.numCol}>{fmtPara(footerRows.reduce((s, h) => s + h.prim + h.fazla_mesai + h.ek_odeme, 0))}</td>
                        <td className={`${styles.numCol} ${styles.neg}`}>{fmtPara(footerRows.reduce((s, h) => s + h.avans + h.kesintiler, 0))}</td>
                        <td className={`${styles.numCol} ${styles.net}`}>{fmtPara(footerRows.reduce((s, h) => s + h.net_hakedis, 0))}</td>
                        <td />
                      </tr>
                    );
                  })()}
                </tfoot>
              </table>
            </div>
          </div>
        </>
      )}

      {/* ── Yüzen Toplu İşlem Çubuğu (Floating Bulk Dock) ── */}
      {selectedIds.size > 0 && (
        <div className={styles.bulkDock} role="region" aria-label="Toplu bordro işlemleri">
          <div className={styles.bulkDockInfo}>
            <strong>{selectedIds.size} bordro seçili</strong>
            <span>{fmtPara(seciliNetToplam)}</span>
          </div>
          <div className={styles.bulkDockActions}>
            {seciliHesap > 0 && (
              <button
                type="button"
                className={styles.primary}
                disabled={busy}
                onClick={() => handleOnayla(secili.filter((h) => h.durum === 'HESAPLANDI').map((h) => h.id))}
              >
                Onayla ({seciliHesap})
              </button>
            )}
            {seciliOnay > 0 && (
              <>
                <button
                  type="button"
                  className={styles.ok}
                  disabled={busy}
                  onClick={() => setOdemeIds(secili.filter((h) => h.durum === 'ONAYLANDI').map((h) => h.id))}
                >
                  Ödeme kaydet ({seciliOnay})
                </button>
                <button
                  type="button"
                  className={styles.ghost}
                  disabled={busy}
                  onClick={() => handleOnayGeriAl(secili.filter((h) => h.durum === 'ONAYLANDI').map((h) => h.id))}
                >
                  Geri al ({seciliOnay})
                </button>
              </>
            )}
            <button
              type="button"
              className={styles.ghost}
              disabled={Boolean(exportBusy)}
              onClick={() => void runExport('eft', Array.from(selectedIds))}
            >
              EFT Excel
            </button>
            <button type="button" className={styles.ghost} onClick={() => setSelectedIds(new Set())}>Temizle</button>
          </div>
        </div>
      )}

      {/* ── 360° Bordro Çekmecesi ── */}
      {detailItem && (
        <BordroDetailDrawer
          h={detailItem}
          returnYil={yil}
          returnAy={ay}
          busy={busy}
          finansWrite={finansWrite}
          ozelRows={ozelDetayRows}
          ozelLoading={ozelDetayLoading}
          ozelError={ozelError}
          ozelUndoBusy={ozelUndoBusy}
          pdfBusy={pdfRowBusyId === detailItem.id}
          transferBusy={transferBusy}
          onClose={() => setDetailId(null)}
          onEdit={() => setEditItem(detailItem)}
          onOpenAvans={() => void openAvans(detailItem)}
          onOnayla={() => handleOnayla([detailItem.id])}
          onOnayGeriAl={() => handleOnayGeriAl([detailItem.id])}
          onOdeme={() => setOdemeIds([detailItem.id])}
          onOdemeIptal={() => handleOdemeIptal(detailItem)}
          onDownloadPdf={() => void handlePdfTekil(detailItem.id)}
          onTransferOzel={() => void handleTransferOzel(detailItem.personel_id)}
          onUndoOzel={() => handleUndoOzel(detailItem)}
          onRetryOzel={() => void loadOzelForRow(detailItem.id)}
        />
      )}

      {editItem && (
        <EditSheet
          key={editItem.id}
          h={editItem}
          busy={busy}
          onClose={() => setEditItem(null)}
          onSave={(data) => handleSave(editItem.id, data)}
          onDelete={() => handleDelete(editItem.id)}
        />
      )}

      <BordroOdemeModal
        open={Boolean(odemeIds && odemeIds.length > 0)}
        hakedisler={odemeHakedisler}
        subeId={activeSube?.id}
        onClose={() => setOdemeIds(null)}
        onSuccess={(msg) => {
          showToast('ok', msg);
          setOdemeIds(null);
          void load();
        }}
      />

      {avansOpen && avansHakedis && (
        <AvansDrawer
          key={avansHakedis.id}
          h={avansHakedis}
          rows={avanslar}
          loading={avansLoading}
          actionError={avansError}
          onClearError={() => setAvansError(null)}
          canFinansCancel={finansWrite}
          subeId={activeSube?.id}
          onClose={() => { setAvansError(null); setAvansOpen(false); }}
          onSave={handleAvansEkle}
          onDelete={handleAvansSil}
        />
      )}

      <PersonelConfirmModal
        open={confirmState !== null}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel || 'Onayla'}
        variant={confirmState?.variant || 'primary'}
        loading={confirmBusy}
        onConfirm={async () => {
          if (!confirmState) return;
          setConfirmBusy(true);
          try {
            await confirmState.action();
          } finally {
            setConfirmBusy(false);
            setConfirmState(null);
          }
        }}
        onCancel={() => {
          if (!confirmBusy) setConfirmState(null);
        }}
      />
    </div>
  );
}
