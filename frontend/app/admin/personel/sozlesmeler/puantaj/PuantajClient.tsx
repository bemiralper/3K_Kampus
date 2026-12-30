'use client';

import dayjs from 'dayjs';
import { Alert, Drawer, Modal } from 'antd';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Wallet } from 'lucide-react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import '@/app/personel/personel-aura.css';
import {
  fetchHakedisler, topluHakedisOlustur, updateHakedis,
  onaylaHakedis, onayGeriAlHakedis, odemeIptalHakedis, deleteHakedis, fetchHakedisStats,
  fetchAvanslar, createAvans, deleteAvans, iptalAvans,
  topluOnayla, topluOnayGeriAl, fetchFinansOdemeSecenekleri,
  downloadBordroPdfToplu, geriAlOzelDersHakedis,
} from '../services/api';
import { BordroIbanLine } from '../components/BordroIbanLine';
import BordroOdemeModal, {
  PaymentLinesEditor,
  validatePaymentLines,
  type PaymentLineDraft,
} from '../components/BordroOdemeModal';
import type {
  Hakedis, HakedisDurumu, HakedisStats, AvansKaydi,
  FinansOdemeSatiri, FinansOdemeSecenekleri,
} from '../types';
import { AY_ADLARI, odemeHesapMetni } from '../types';
import { odemeGecmisiHref, type BordroDonemi } from '../lib/bordro-navigation';
import AppDatePicker from '@/components/ui/AppDatePicker';
import PortalSelect from '@/components/ui/PortalSelect';
import PersonelConfirmModal, { type PersonelConfirmVariant } from '@/components/personel/PersonelConfirmModal';
import { fetchHakedisForBordro, type BirebirHakedis } from '@/lib/ozel-ders-api';
import { useKurum } from '@/lib/contexts/KurumContext';
import { downloadPersonelIbanExportXlsx } from '@/lib/personel-api';
import { downloadBlob } from '@/lib/download-file';
import styles from './bordro.module.css';

const fmtPara = (n: number) =>
  new Intl.NumberFormat('tr-TR', {
    style: 'currency', currency: 'TRY', minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(n || 0);

const fmtKurus = (n: number) =>
  new Intl.NumberFormat('tr-TR', {
    style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(n || 0);

const AY_KISA: Record<number, string> = {
  1: 'Oca', 2: 'Şub', 3: 'Mar', 4: 'Nis', 5: 'May', 6: 'Haz',
  7: 'Tem', 8: 'Ağu', 9: 'Eyl', 10: 'Eki', 11: 'Kas', 12: 'Ara',
};

const DURUM_AD: Record<string, string> = {
  HESAPLANDI: 'Hesaplandı',
  ONAYLANDI: 'Onaylandı',
  ODENDI: 'Ödendi',
  IPTAL: 'İptal',
};

function durumSinif(durum: string) {
  if (durum === 'HESAPLANDI') return styles.d_HESAPLANDI;
  if (durum === 'ONAYLANDI') return styles.d_ONAYLANDI;
  if (durum === 'ODENDI') return styles.d_ODENDI;
  if (durum === 'IPTAL') return styles.d_IPTAL;
  return '';
}

function addMonths(year: number, month: number, delta: number) {
  const index = year * 12 + (month - 1) + delta;
  return { yil: Math.floor(index / 12), ay: (index % 12) + 1 };
}

function avansPlani(tutar: number, yil: number, ay: number, taksit: number) {
  const parts = Math.min(24, Math.max(1, taksit || 1));
  const kurus = Math.round(tutar * 100);
  const base = Math.floor(kurus / parts);
  const rows: { yil: number; ay: number; tutar: number }[] = [];
  let cursor = { yil, ay };
  for (let i = 0; i < parts; i += 1) {
    const pay = i === parts - 1 ? kurus - base * (parts - 1) : base;
    rows.push({ ...cursor, tutar: pay / 100 });
    cursor = addMonths(cursor.yil, cursor.ay, 1);
  }
  return rows;
}

function errMsg(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

function parseMoneyInput(value: string): number {
  const normalized = value.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(?:\.\d{0,2})?$/.test(normalized)) return 0;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

function newAvansGroupId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

function eklerToplam(h: Hakedis) {
  return h.prim + h.fazla_mesai + h.ek_odeme + (h.ozel_ders_hakedis_toplam || 0);
}

export default function MaasBordrosuClient({ initialBordroPeriod, initialOzelDetayId }: { initialBordroPeriod?: BordroDonemi; initialOzelDetayId?: number }) {
  const router = useRouter();
  const { activeSube, activeEgitimYili, initialized } = useKurum();
  const now = new Date();
  const yearLabel = activeEgitimYili
    ? `${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}`
    : null;
  const [yil, setYil] = useState(initialBordroPeriod?.year ?? now.getFullYear());
  const [ay, setAy] = useState(initialBordroPeriod?.month ?? now.getMonth() + 1);
  const [hakedisler, setHakedisler] = useState<Hakedis[]>([]);
  const [stats, setStats] = useState<HakedisStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [arama, setArama] = useState('');
  const [durumFiltre, setDurumFiltre] = useState<'' | HakedisDurumu>('');
  const [pdfLoading, setPdfLoading] = useState(false);
  const [ibanLoading, setIbanLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const [editItem, setEditItem] = useState<Hakedis | null>(null);
  const [odemeIds, setOdemeIds] = useState<number[] | null>(null);

  const [avansOpen, setAvansOpen] = useState(false);
  const [avansHakedis, setAvansHakedis] = useState<Hakedis | null>(null);
  const [avanslar, setAvanslar] = useState<AvansKaydi[]>([]);
  const [avansLoading, setAvansLoading] = useState(false);
  const [finansWrite, setFinansWrite] = useState(false);

  const [ozelDetayId, setOzelDetayId] = useState<number | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    variant: PersonelConfirmVariant;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const openConfirm = (opts: {
    title: string;
    description: string;
    confirmLabel: string;
    variant: PersonelConfirmVariant;
    action: () => Promise<void>;
  }) => setConfirmState(opts);
  const [ozelDetayRows, setOzelDetayRows] = useState<BirebirHakedis[]>([]);
  const [ozelDetayLoading, setOzelDetayLoading] = useState(false);
  const [ozelUndoBusy, setOzelUndoBusy] = useState(false);
  const openedInitialOzel = useRef<number>();

  const showToast = (type: 'ok' | 'err', msg: string) => {
    setToast({ type, msg });
    window.setTimeout(() => setToast(null), 3600);
  };

  const loadSeq = useRef(0);
  const avansLoadSeq = useRef(0);
  const ozelLoadSeq = useRef(0);
  const [ozelError, setOzelError] = useState('');
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setHakedisler([]);
    setStats(null);
    setLoadError('');
    setSelectedIds(new Set());
    setFinansWrite(false);
    if (!initialized || !activeSube?.id) { setLoading(false); return; }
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
      if (seq === loadSeq.current) setLoadError(errMsg(err, 'Bordro yüklenemedi.'));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [yil, ay, initialized, activeSube?.id, activeEgitimYili?.id]);

  useEffect(() => { load(); }, [load]);

  const handleTopluOlustur = useCallback(async () => {
    setBusy(true);
    try {
      const res = await topluHakedisOlustur(yil, ay);
      if (res.success && res.data) {
        showToast('ok', res.data.olusturulan > 0
          ? `${res.data.olusturulan} personel için bordro hazır.`
          : 'Bordrolar güncel.');
        load();
      } else {
        showToast('err', res.error || 'Bordro oluşturulamadı.');
      }
    } catch (err) {
      showToast('err', errMsg(err, 'Bordro oluşturulamadı.'));
    }
    setBusy(false);
  }, [yil, ay, load]);


  const yilSecenek = useMemo(() => {
    const bu = new Date().getFullYear();
    const set = new Set<number>([yil]);
    for (let y = bu - 4; y <= bu + 1; y += 1) set.add(y);
    return [...set].sort((a, b) => b - a);
  }, [yil]);

  const sayac = useMemo(() => {
    const n = (d: HakedisDurumu) => hakedisler.filter((h) => h.durum === d).length;
    return {
      HESAPLANDI: n('HESAPLANDI'),
      ONAYLANDI: n('ONAYLANDI'),
      ODENDI: n('ODENDI'),
      IPTAL: n('IPTAL'),
    };
  }, [hakedisler]);

  const gorunen = useMemo(() => {
    const q = arama.trim().toLocaleLowerCase('tr');
    return hakedisler.filter((h) => {
      if (durumFiltre && h.durum !== durumFiltre) return false;
      if (q && !h.personel_ad.toLocaleLowerCase('tr').includes(q)) return false;
      return true;
    });
  }, [hakedisler, arama, durumFiltre]);

  const odemeHakedisler = useMemo(
    () => (odemeIds ? hakedisler.filter((h) => odemeIds.includes(h.id)) : []),
    [odemeIds, hakedisler],
  );

  const secilebilir = gorunen.filter((h) => h.durum !== 'ODENDI' && h.durum !== 'IPTAL');
  const hepsiSecili = secilebilir.length > 0 && secilebilir.every((h) => selectedIds.has(h.id));
  const secili = hakedisler.filter((h) => selectedIds.has(h.id));
  const seciliHesap = secili.filter((h) => h.durum === 'HESAPLANDI').length;
  const seciliOnay = secili.filter((h) => h.durum === 'ONAYLANDI').length;
  const gorunenOnaylilar = gorunen.filter((h) => h.durum === 'ONAYLANDI');
  const yalnizOnaylilarSecili = gorunenOnaylilar.length > 0 &&
    selectedIds.size === gorunenOnaylilar.length &&
    gorunenOnaylilar.every((h) => selectedIds.has(h.id));

  function shift(delta: number) {
    const next = addMonths(yil, ay, delta);
    setYil(next.yil);
    setAy(next.ay);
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

  async function executeOnayla(ids: number[]) {
    setBusy(true);
    try {
      if (ids.length === 1) {
        const res = await onaylaHakedis(ids[0]);
        if (!res.success) throw new Error(res.error || 'Bordro onaylanamadı.');
        showToast('ok', 'Onaylandı.');
      } else {
        const res = await topluOnayla(ids);
        if (!res.success) throw new Error(res.error || 'Bordrolar onaylanamadı.');
        const errors = res.data?.hatalar || [];
        if (errors.length) {
          showToast('err', errors.join(' · '));
        } else {
          showToast('ok', `${res.data?.onaylanan ?? ids.length} bordro onaylandı.`);
        }
      }
      load();
    } catch (err) {
      showToast('err', errMsg(err, 'Onaylanamadı.'));
    }
    setBusy(false);
  }

  function handleOnayla(ids: number[]) {
    if (ids.length === 0) {
      showToast('err', 'Onaylanacak kayıt yok. Yalnızca hesaplanmış bordrolar onaylanır.');
      return;
    }
    openConfirm({
      title: 'Bordro Onayı',
      description: `${ids.length} bordro onaylanacaktır. Devam etmek istiyor musunuz?`,
      confirmLabel: 'Onayla',
      variant: 'primary',
      action: () => executeOnayla(ids),
    });
  }

  async function executeOnayGeriAl(ids: number[]) {
    setBusy(true);
    try {
      if (ids.length === 1) {
        const res = await onayGeriAlHakedis(ids[0]);
        if (!res.success) throw new Error(res.error || 'Onay geri alınamadı.');
        showToast('ok', 'Onay geri alındı.');
      } else {
        const res = await topluOnayGeriAl(ids);
        if (!res.success) throw new Error(res.error || 'Onaylar geri alınamadı.');
        const errors = res.data?.hatalar || [];
        if (errors.length) {
          showToast('err', errors.join(' · '));
        } else {
          showToast('ok', `${res.data?.geri_alinan ?? ids.length} bordronun onayı geri alındı.`);
        }
      }
      load();
    } catch (err) {
      showToast('err', errMsg(err, 'Onay geri alınamadı.'));
    }
    setBusy(false);
  }

  function handleOnayGeriAl(ids: number[]) {
    if (ids.length === 0) {
      showToast('err', 'Onayı geri alınacak kayıt yok. Yalnızca onaylanmış bordrolar geri alınır.');
      return;
    }
    openConfirm({
      title: 'Onayı Geri Al',
      description: `${ids.length} bordronun onayı geri alınacak ve kayıt tekrar Hesaplandı olacaktır. Ödenmiş bordrolar bu adımda değişmez.`,
      confirmLabel: 'Geri Al',
      variant: 'warning',
      action: () => executeOnayGeriAl(ids),
    });
  }

  function openOdeme(ids: number[]) {
    if (ids.length === 0) {
      showToast('err', 'Ödenecek kayıt yok. Yalnızca onaylanmış bordrolar işaretlenir.');
      return;
    }
    setOdemeIds(ids);
  }

  function handleOdemeIptal(h: Hakedis) {
    const msg = h.finans_gider_id
      ? `${h.personel_ad} bordro ödemesi iptal edilecek ve bağlı finans/kasa hareketleri terslenecektir. Devam edilsin mi?`
      : `${h.personel_ad} bordro ödemesi iptal edilip Onaylandı durumuna alınacaktır. Devam edilsin mi?`;
    openConfirm({
      title: 'Ödemeyi İptal Et',
      description: msg,
      confirmLabel: 'Ödemeyi İptal Et',
      variant: 'danger',
      action: async () => {
        setBusy(true);
        try {
          const res = await odemeIptalHakedis(h.id);
          if (!res.success) {
            showToast('err', res.error || 'Ödeme iptal edilemedi.');
          } else {
            showToast('ok', 'Bordro ödemesi iptal edildi.');
            load();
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
          showToast('ok', 'Silindi.');
          setEditItem(null);
          load();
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
      load();
    } catch (err) {
      showToast('err', errMsg(err, 'Kaydedilemedi.'));
    }
    setBusy(false);
  }

  async function openAvans(h: Hakedis) {
    const seq = ++avansLoadSeq.current;
    setAvansHakedis(h);
    setAvansOpen(true);
    setAvansLoading(true);
    setAvanslar([]);
    try {
      const res = await fetchAvanslar({ sozlesme_id: h.sozlesme_id });
      if (seq !== avansLoadSeq.current) return;
      if (!res.success || !res.data) throw new Error(res.error || 'Avanslar yüklenemedi.');
      setAvanslar(res.data);
    } catch (err) {
      if (seq === avansLoadSeq.current) {
        setAvanslar([]);
        showToast('err', errMsg(err, 'Avanslar yüklenemedi.'));
      }
    } finally {
      if (seq === avansLoadSeq.current) setAvansLoading(false);
    }
  }

  async function handleAvansEkle(form: {
    tarih: string;
    tutar: number;
    aciklama: string;
    mahsup_yil: number;
    mahsup_ay: number;
    taksit_sayisi: number;
    avans_grup_id: string;
    gider_kategorisi_id?: number;
    odemeler?: FinansOdemeSatiri[];
    skip_finans?: boolean;
    skip_finans_nedeni?: string;
  }) {
    if (!avansHakedis) return false;
    const taksit = Math.min(24, Math.max(1, form.taksit_sayisi || 1));
    try {
      const payload: Record<string, unknown> = {
        sozlesme_id: avansHakedis.sozlesme_id,
        tarih: form.tarih,
        tutar: form.tutar,
        aciklama: form.aciklama,
        mahsup_yil: form.mahsup_yil,
        mahsup_ay: form.mahsup_ay,
        taksit_sayisi: taksit,
        avans_grup_id: form.avans_grup_id,
      };
      if (form.gider_kategorisi_id) payload.gider_kategorisi_id = form.gider_kategorisi_id;
      if (form.odemeler) payload.odemeler = form.odemeler;
      if (form.skip_finans) {
        payload.skip_finans = true;
        payload.skip_finans_nedeni = form.skip_finans_nedeni || '';
      }
      const res = await createAvans(payload);
      if (!res.success) {
        showToast('err', res.error || 'Avans eklenemedi.');
        return false;
      }
      const plan = avansPlani(form.tutar, form.mahsup_yil, form.mahsup_ay, taksit);
      const ozet = plan.map((p) => `${AY_ADLARI[p.ay]} ${p.yil} ${fmtPara(p.tutar)}`).join(', ');
      showToast('ok', taksit === 1 ? `${ozet} bordrosundan düşülecek.` : `${taksit} aya bölündü: ${ozet}`);
      const aRes = await fetchAvanslar({ sozlesme_id: avansHakedis.sozlesme_id });
      if (aRes.success && aRes.data) setAvanslar(aRes.data);
      load();
      return true;
    } catch (err) {
      showToast('err', errMsg(err, 'Avans eklenemedi.'));
      return false;
    }
  }

  function handleAvansSil(avans: AvansKaydi) {
    if (avans.finans_gider_id) {
      openConfirm({
        title: 'Avans ve Finans Kaydını İptal Et',
        description:
          'Bu avans finans kaydına bağlıdır. Avansa ait tüm taksitler silinecek ve kasa/banka ödemesi iptal edilerek iade edilecektir. Devam edilsin mi?',
        confirmLabel: 'İptal Et',
        variant: 'danger',
        action: async () => {
          try {
            const res = await iptalAvans(avans.id);
            if (!res.success) {
              showToast('err', res.error || 'Avans iptal edilemedi.');
              return;
            }
            showToast('ok', `Avans grubu (${res.data?.silinen_adet ?? 1} kayıt) ve finans ödemesi iptal edildi.`);
            if (avansHakedis) {
              const aRes = await fetchAvanslar({ sozlesme_id: avansHakedis.sozlesme_id });
              if (aRes.success && aRes.data) setAvanslar(aRes.data);
            }
            load();
          } catch (err) {
            showToast('err', errMsg(err, 'Avans iptal edilemedi.'));
          }
        },
      });
      return;
    }
    openConfirm({
      title: 'Avans Kaydını Sil',
      description: 'Bu avans kaydı silinecektir. Devam etmek istiyor musunuz?',
      confirmLabel: 'Sil',
      variant: 'danger',
      action: async () => {
        try {
          const result = await deleteAvans(avans.id);
          if (!result.success) throw new Error(result.error || 'Avans silinemedi.');
          showToast('ok', 'Avans silindi.');
          if (avansHakedis) {
            const aRes = await fetchAvanslar({ sozlesme_id: avansHakedis.sozlesme_id });
            if (aRes.success && aRes.data) setAvanslar(aRes.data);
          }
          load();
        } catch (err) {
          showToast('err', errMsg(err, 'Silinemedi.'));
        }
      },
    });
  }

  function closeOzel() {
    ozelLoadSeq.current += 1;
    setOzelDetayId(null);
  }

  const openOzel = useCallback(async (id: number) => {
    const seq = ++ozelLoadSeq.current;
    setOzelDetayId(id);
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

  useEffect(() => {
    if (!initialOzelDetayId || initialOzelDetayId === openedInitialOzel.current) return;
    if (!hakedisler.some((row) => row.id === initialOzelDetayId)) return;
    openedInitialOzel.current = initialOzelDetayId;
    void openOzel(initialOzelDetayId);
  }, [hakedisler, initialOzelDetayId, openOzel]);

  function geriAlOzelDers() {
    if (ozelDetayId == null || ozelUndoBusy) return;
    const totalLabel = fmtPara(ozelDetayRows.reduce((sum, row) => sum + row.tutar, 0));
    openConfirm({
      title: 'Özel Ders Aktarımını Geri Al',
      description: `${ozelDetayRows.length} özel ders satırı (${totalLabel}) açık bordrodan geri alınsın mı?`,
      confirmLabel: 'Geri Al',
      variant: 'warning',
      action: async () => {
        setOzelUndoBusy(true);
        try {
          const result = await geriAlOzelDersHakedis(ozelDetayId);
          if (!result.success) throw new Error(result.error || 'Özel ders aktarımı geri alınamadı.');
          showToast('ok', `${result.data?.geri_alinan ?? 0} özel ders satırı geri alındı.`);
          closeOzel();
          load();
        } catch (err) {
          showToast('err', errMsg(err, 'Özel ders aktarımı geri alınamadı.'));
        } finally {
          setOzelUndoBusy(false);
        }
      },
    });
  }

  async function indirPdf() {
    setPdfLoading(true);
    try {
      const res = await downloadBordroPdfToplu(yil, ay);
      if (!res.success) showToast('err', res.error || 'PDF indirilemedi.');
    } catch (err) {
      showToast('err', errMsg(err, 'PDF indirilemedi.'));
    } finally {
      setPdfLoading(false);
    }
  }

  async function indirIbanListesi() {
    setIbanLoading(true);
    try {
      const blob = await downloadPersonelIbanExportXlsx({ show_inactive: false });
      downloadBlob(blob, 'personel_iban_listesi.xlsx');
    } catch (err) {
      showToast('err', errMsg(err, 'IBAN listesi indirilemedi.'));
    }
    setIbanLoading(false);
  }

  const ozelAy = hakedisler.reduce((s, h) => s + (h.ozel_ders_hakedis_toplam || 0), 0);
  const filtreli = Boolean(arama.trim() || durumFiltre);
  const odenen = hakedisler.filter((h) => h.durum === 'ODENDI');
  const odenecek = hakedisler.filter((h) => (h.durum === 'ONAYLANDI' || h.durum === 'HESAPLANDI') && h.net_hakedis > 0);

  function changeStatus(status: '' | HakedisDurumu) {
    setDurumFiltre(status);
    setSelectedIds(new Set());
  }

  const aksiyon = (h: Hakedis) => (
    <>
      {h.durum === 'HESAPLANDI' && (
        <button type="button" className={styles.textBtn} disabled={busy} onClick={() => setEditItem(h)}>Düzenle</button>
      )}
      {h.durum === 'HESAPLANDI' && (
        <button type="button" className={styles.textBtn} disabled={busy} onClick={() => handleOnayla([h.id])}>Onayla</button>
      )}
      {h.durum === 'ONAYLANDI' && (
        <button type="button" className={styles.textBtn} disabled={busy} onClick={() => openOdeme([h.id])}>Ödeme kaydet</button>
      )}
      {h.durum === 'ONAYLANDI' && (
        <button type="button" className={styles.textBtn} disabled={busy} onClick={() => handleOnayGeriAl([h.id])}>Onayı geri al</button>
      )}
      {h.durum === 'ODENDI' && (!h.finans_gider_id || finansWrite) && (
        <button type="button" className={styles.textBtn} disabled={busy} onClick={() => handleOdemeIptal(h)}>Ödeme iptal</button>
      )}
      {h.durum === 'ODENDI' && h.finans_gider_id && !finansWrite && (
        <span className={styles.muted} title="Finans bağlantılı ödemeyi iptal etmek için finans.write yetkisi gerekir.">İptal yetkisi yok</span>
      )}
      {h.durum === 'HESAPLANDI' && (
        <button type="button" className={styles.textBtn} disabled={busy} onClick={() => openAvans(h)}>Avans</button>
      )}
      {(h.ozel_ders_hakedis_toplam || 0) > 0 && (
        <button type="button" className={styles.textBtn} disabled={busy} onClick={() => openOzel(h.id)}>Özel ders</button>
      )}
    </>
  );

  return (
    <div className={`${styles.page} prs-page`}>
      {toast && (
        <div className={`${styles.toast} ${toast.type === 'ok' ? styles.toastOk : styles.toastErr}`} role="status">
          {toast.msg}
        </div>
      )}

      <header className="prs-hero">
        <div className="prs-hero-left">
          <div className="prs-hero-icon" aria-hidden="true">
            <Wallet size={24} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 className="prs-hero-title">Maaş Bordrosu</h1>
            <p className="prs-hero-sub">
              {[activeSube?.ad || 'Personel', yearLabel ? `${yearLabel} eğitim yılı` : 'Aylık ödeme ve hakedişler'].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <div className="prs-hero-actions">
          <button type="button" className="prs-btn prs-btn-ghost" onClick={() => router.push('/admin/personel/sozlesmeler')}>
            <ArrowLeft size={15} />
            <span>Sözleşmelere Dön</span>
          </button>
        </div>
      </header>

      <section className={styles.monthBar}>
        <div className={styles.stepper}>
          <button type="button" className={styles.step} aria-label="Önceki ay" onClick={() => shift(-1)}>‹</button>
          <div className={styles.monthLabel}>
            <strong>{AY_ADLARI[ay]} {yil}</strong>
          </div>
          <button type="button" className={styles.step} aria-label="Sonraki ay" onClick={() => shift(1)}>›</button>
        </div>
        <div className={styles.jumps}>
          <PortalSelect
            ariaLabel="Ay"
            size="sm"
            value={ay}
            onChange={(val) => setAy(Number(val))}
            options={Object.entries(AY_ADLARI).map(([k, v]) => ({ value: Number(k), label: v }))}
          />
          <PortalSelect
            ariaLabel="Yıl"
            size="sm"
            value={yil}
            onChange={(val) => setYil(Number(val))}
            options={yilSecenek.map((y) => ({ value: y, label: String(y) }))}
          />
        </div>
        <div className={styles.monthActions}>
          <button type="button" className={styles.ghost} disabled={busy} onClick={handleTopluOlustur}>
            {busy ? 'Güncelleniyor…' : 'Bordroları güncelle'}
          </button>
          <button type="button" className={styles.ghost} disabled={ibanLoading} onClick={indirIbanListesi}>
            {ibanLoading ? 'IBAN listesi hazırlanıyor…' : 'IBAN listesi (Excel)'}
          </button>
          <button type="button" className={styles.primary} disabled={pdfLoading} onClick={indirPdf}>
            {pdfLoading ? 'PDF hazırlanıyor…' : 'PDF indir'}
          </button>
        </div>
      </section>

      <section className={styles.kpis}>
        <article className={styles.kpi}>
          <div className={styles.kpiLabel}>Personel</div>
          <div className={styles.kpiValue}>{stats?.kayit_sayisi ?? '—'}</div>
        </article>
        <article className={styles.kpi}>
          <div className={styles.kpiLabel}>Brüt</div>
          <div className={styles.kpiValue}>{stats ? fmtPara(stats.toplam_brut) : '—'}</div>
        </article>
        <article className={styles.kpi}>
          <div className={styles.kpiLabel}>Net ödeme</div>
          <div className={styles.kpiValue}>{stats ? fmtPara(stats.toplam_net) : '—'}</div>
        </article>
        <article className={styles.kpi}>
          <div className={styles.kpiLabel}>Ders saati</div>
          <div className={styles.kpiValue}>{stats ? stats.toplam_ders_saat : '—'}</div>
        </article>
      </section>

      {!loading && !loadError && hakedisler.length > 0 && (
        <div className={styles.paymentSummary} aria-label="Ödeme durumu özeti">
          <span><b>Ödenen</b> {fmtPara(odenen.reduce((total, h) => total + h.net_hakedis, 0))} · {odenen.length} bordro</span>
          <span><b>Ödenecek</b> {fmtPara(odenecek.reduce((total, h) => total + h.net_hakedis, 0))} · {odenecek.length} bordro</span>
        </div>
      )}

      <div className={styles.tools}>
        <input
          className={styles.search}
          value={arama}
          onChange={(e) => { setArama(e.target.value); setSelectedIds(new Set()); }}
          placeholder="Personel ara"
          aria-label="Personel ara"
        />
        <div className={styles.chips} role="group" aria-label="Bordro durumu">
          <button type="button" className={`${styles.chip} ${durumFiltre === '' ? styles.chipOn : ''}`} aria-pressed={durumFiltre === ''} onClick={() => changeStatus('')}>
            Tümü
          </button>
          {(['HESAPLANDI', 'ONAYLANDI', 'ODENDI', 'IPTAL'] as const).map((d) => (
            sayac[d] > 0 || durumFiltre === d ? (
              <button
                key={d}
                type="button"
                className={`${styles.chip} ${durumFiltre === d ? styles.chipOn : ''}`}
                aria-pressed={durumFiltre === d}
                onClick={() => changeStatus(durumFiltre === d ? '' : d)}
              >
                {DURUM_AD[d]} {sayac[d]}
              </button>
            ) : null
          ))}
        </div>
        <button type="button" className={`${styles.ghost} ${styles.desktopOnly}`} aria-pressed={showDetails} onClick={() => setShowDetails(!showDetails)}>
          Bordro kalemleri
        </button>
        {gorunenOnaylilar.length > 0 && (
          <button
            type="button"
            className={`${styles.ghost} ${styles.selectApproved}`}
            aria-pressed={yalnizOnaylilarSecili}
            disabled={busy}
            onClick={() => setSelectedIds(new Set(yalnizOnaylilarSecili ? [] : gorunenOnaylilar.map((h) => h.id)))}
          >
            Onaylıları seç ({gorunenOnaylilar.length})
          </button>
        )}
      </div>

      {selectedIds.size > 0 && (
        <div className={styles.bulk}>
          <span>{selectedIds.size} seçili</span>
          {seciliHesap > 0 && (
            <button type="button" className={styles.primary} disabled={busy} onClick={() => handleOnayla(secili.filter((h) => h.durum === 'HESAPLANDI').map((h) => h.id))}>
              Onayla ({seciliHesap})
            </button>
          )}
          {seciliOnay > 0 && (
            <button type="button" className={styles.ok} disabled={busy} onClick={() => openOdeme(secili.filter((h) => h.durum === 'ONAYLANDI').map((h) => h.id))}>
              Ödeme kaydet ({seciliOnay})
            </button>
          )}
          {seciliOnay > 0 && (
            <button type="button" className={styles.ghost} disabled={busy} onClick={() => handleOnayGeriAl(secili.filter((h) => h.durum === 'ONAYLANDI').map((h) => h.id))}>
              Onayı geri al ({seciliOnay})
            </button>
          )}
          <button type="button" className={styles.ghost} onClick={() => setSelectedIds(new Set())}>Temizle</button>
        </div>
      )}

      {loading && hakedisler.length === 0 ? (
        <PageLoadingCard label="Bordro hazırlanıyor…" />
      ) : loadError ? (
        <Alert type="error" showIcon message={loadError} action={
          <button type="button" className={styles.ghost} onClick={load}>Tekrar dene</button>
        } />
      ) : hakedisler.length === 0 ? (
        <div className={styles.empty}>
          Bu ay için bordro yok. Aktif sözleşme varsa «Bordroları güncelle» ile oluşturulur.
        </div>
      ) : gorunen.length === 0 ? (
        <div className={styles.empty}>Bu süzgeçte personel yok.</div>
      ) : (
        <>
          <div className={styles.cards}>
            {gorunen.map((h) => (
              <article key={h.id} className={`${styles.card} ${selectedIds.has(h.id) ? styles.cardOn : ''}`}>
                <div className={styles.cardTop}>
                  {h.durum !== 'ODENDI' && h.durum !== 'IPTAL' ? (
                    <input className={styles.check} type="checkbox" checked={selectedIds.has(h.id)} onChange={() => toggleSelect(h.id)} aria-label={`${h.personel_ad} seç`} />
                  ) : <span className={styles.check} />}
                  <div className={styles.who}>
                    <Link className={styles.name} href={odemeGecmisiHref(h.personel_id, 'puantaj', yil, ay)}>
                      {h.personel_ad}
                    </Link>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={styles.meta}>{h.sozlesme_turu_display}</span>
                      <BordroIbanLine iban={h.personel_iban} sahibi={h.personel_iban_sahibi} />
                    </div>
                  </div>
                  <div className={styles.cardNet}>
                    <strong>{fmtPara(h.net_hakedis)}</strong>
                    <span className={`${styles.pill} ${durumSinif(h.durum)}`}>{h.durum_display || DURUM_AD[h.durum]}</span>
                  </div>
                </div>
                <p className={styles.metaLine}>
                  Maaş {fmtPara(h.sabit_maas)}
                  {' · '}Ders ücreti {h.ders_ucreti_toplam > 0 ? fmtPara(h.ders_ucreti_toplam) : '—'}
                  {h.ders_basi_ucret > 0 ? ` (${h.toplam_ders_saati || 0} sa × ${fmtKurus(h.ders_basi_ucret)})` : ''}
                  {eklerToplam(h) > 0 ? ` · Ek ${fmtPara(eklerToplam(h))}` : ''}
                  {h.avans > 0 ? ` · Avans ${fmtPara(h.avans)}` : ''}
                  {h.kesintiler > 0 ? ` · Kesinti ${fmtPara(h.kesintiler)}` : ''}
                  {h.durum === 'ODENDI' ? ` · ${odemeHesapMetni(h.odeme_hesaplari, h.durum).split('\n').join(' / ')}` : ''}
                </p>
                <div className={styles.cardActions}>{aksiyon(h)}</div>
              </article>
            ))}
          </div>

          <div className={styles.desk}>
            <div className={styles.tableWrap}>
              <table>
                <thead>
                  <tr>
                    <th>
                      <input className={styles.check} type="checkbox" checked={hepsiSecili} onChange={toggleAll} aria-label="Tümünü seç" />
                    </th>
                    <th>Personel</th>
                    <th>Net</th>
                    <th>Durum</th>
                    <th>Hesap</th>
                    {showDetails && (<>
                    <th>Maaş</th>
                    <th>Ders saat</th>
                    <th>Birim</th>
                    <th>Ders ücreti</th>
                    <th>Ekler</th>
                    <th>Avans</th>
                    <th>Kesinti</th>
                    </>)}
                    <th>İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {gorunen.map((h) => (
                    <tr key={h.id}>
                      <td>
                        {h.durum !== 'ODENDI' && h.durum !== 'IPTAL' ? (
                          <input className={styles.check} type="checkbox" checked={selectedIds.has(h.id)} onChange={() => toggleSelect(h.id)} aria-label={`${h.personel_ad} seç`} />
                        ) : '—'}
                      </td>
                      <td>
                        <Link className={styles.name} href={odemeGecmisiHref(h.personel_id, 'puantaj', yil, ay)}>{h.personel_ad}</Link>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className={styles.meta}>{h.sozlesme_turu_display}</span>
                          <BordroIbanLine iban={h.personel_iban} sahibi={h.personel_iban_sahibi} />
                        </div>
                      </td>
                      <td className={styles.net}>{fmtPara(h.net_hakedis)}</td>
                      <td><span className={`${styles.pill} ${durumSinif(h.durum)}`}>{h.durum_display || DURUM_AD[h.durum]}</span></td>
                      <td className={styles.meta}>{odemeHesapMetni(h.odeme_hesaplari, h.durum).split('\n').join(' / ')}</td>
                    {showDetails && (<>
                      <td>{fmtPara(h.sabit_maas)}</td>
                      <td>{h.toplam_ders_saati || '—'}</td>
                      <td>{h.ders_basi_ucret > 0 ? fmtKurus(h.ders_basi_ucret) : <span className={styles.muted}>—</span>}</td>
                      <td>{h.ders_ucreti_toplam > 0 ? fmtPara(h.ders_ucreti_toplam) : <span className={styles.muted}>—</span>}</td>
                      <td>{eklerToplam(h) > 0 ? fmtPara(eklerToplam(h)) : <span className={styles.muted}>—</span>}</td>
                      <td className={h.avans > 0 ? styles.neg : undefined}>{h.avans > 0 ? fmtPara(h.avans) : <span className={styles.muted}>—</span>}</td>
                      <td className={h.kesintiler > 0 ? styles.neg : undefined}>{h.kesintiler > 0 ? fmtPara(h.kesintiler) : <span className={styles.muted}>—</span>}</td>
                    </>)}
                      <td>
                        <div className={styles.rowActions}>{aksiyon(h)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td />
                    <td>{filtreli ? 'Görünen' : 'Toplam'} ({gorunen.length})</td>
                    <td className={styles.net}>{fmtPara(gorunen.reduce((s, h) => s + h.net_hakedis, 0))}</td>
                    <td />
                    <td />
                    {showDetails && (<>
                    <td>{fmtPara(gorunen.reduce((s, h) => s + h.sabit_maas, 0))}</td>
                    <td>{gorunen.reduce((s, h) => s + h.toplam_ders_saati, 0).toFixed(1)}</td>
                    <td />
                    <td>{fmtPara(gorunen.reduce((s, h) => s + h.ders_ucreti_toplam, 0))}</td>
                    <td>{fmtPara(gorunen.reduce((s, h) => s + eklerToplam(h), 0))}</td>
                    <td className={styles.neg}>{fmtPara(gorunen.reduce((s, h) => s + h.avans, 0))}</td>
                    <td>{fmtPara(gorunen.reduce((s, h) => s + h.kesintiler, 0))}</td>
                    </>)}
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {ozelAy > 0 && (
            <p className={styles.hint}>
              Bu ay bordroya aktarılan özel ders tutarı {fmtPara(ozelAy)}. Satırlar ilgili personelde «Özel ders» ile açılır; yeniden hesaplanmaz.
            </p>
          )}
        </>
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
          load();
        }}
      />

      {ozelDetayId != null && (
        <Modal open title="Özel ders satırları" width={560} footer={null} onCancel={closeOzel}>
            <Link
              href={`/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi?yil=${yil}&ay=${ay}${ozelDetayRows[0]?.ogretmen ? `&ogretmen_id=${ozelDetayRows[0].ogretmen}` : ''}`}
            >
              Hakediş Takibi
            </Link>
            {ozelDetayLoading ? <p className={styles.hint} role="status">Yükleniyor…</p> : ozelError ? (
              <Alert type="error" showIcon message={ozelError} action={
                <button type="button" className={styles.ghost} onClick={() => openOzel(ozelDetayId)}>Tekrar dene</button>
              } />
            ) : ozelDetayRows.length === 0 ? (
              <p className={styles.hint}>Kayıt yok.</p>
            ) : (
              <ul className={styles.lineList}>
                {ozelDetayRows.map((r) => (
                  <li key={r.id}>
                    <div>
                      <b>{r.ders_ad}</b>
                      <span>{r.tarih} · {r.sure_dk} dk · {r.durum_display}</span>
                    </div>
                    <strong>{fmtPara(r.tutar)}</strong>
                  </li>
                ))}
              </ul>
            )}
            {hakedisler.find((h) => h.id === ozelDetayId)?.durum === 'HESAPLANDI' && ozelDetayRows.length > 0 && (
              <div className={styles.sheetFoot}>
                <button type="button" className={styles.linkDanger} onClick={geriAlOzelDers} disabled={ozelUndoBusy}>
                  Bordrodan geri al
                </button>
              </div>
            )}
        </Modal>
      )}

      {avansOpen && avansHakedis && (
        <AvansDrawer
          key={avansHakedis.id}
          h={avansHakedis}
          rows={avanslar}
          loading={avansLoading}
          canFinansCancel={finansWrite}
          onClose={() => setAvansOpen(false)}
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

function AvansDrawer({
  h, rows, loading, canFinansCancel, onClose, onSave, onDelete,
}: {
  h: Hakedis;
  rows: AvansKaydi[];
  loading: boolean;
  canFinansCancel: boolean;
  onClose: () => void;
  onSave: (form: {
    tarih: string;
    tutar: number;
    aciklama: string;
    mahsup_yil: number;
    mahsup_ay: number;
    taksit_sayisi: number;
    avans_grup_id: string;
    gider_kategorisi_id?: number;
    odemeler?: FinansOdemeSatiri[];
    skip_finans?: boolean;
    skip_finans_nedeni?: string;
  }) => Promise<boolean>;
  onDelete: (avans: AvansKaydi) => void;
}) {
  const [tarih, setTarih] = useState(dayjs().format('YYYY-MM-DD'));
  const [tutar, setTutar] = useState('');
  const [aciklama, setAciklama] = useState('');
  const [mod, setMod] = useState<'toplu' | 'bol'>('toplu');
  const [offset, setOffset] = useState(0);
  const [taksit, setTaksit] = useState(2);
  const [saving, setSaving] = useState(false);
  const [finansLoading, setFinansLoading] = useState(true);
  const [secenekler, setSecenekler] = useState<FinansOdemeSecenekleri | null>(null);
  const [kategoriId, setKategoriId] = useState<number | ''>('');
  const [paymentLines, setPaymentLines] = useState<PaymentLineDraft[]>([]);
  const [skipFinans, setSkipFinans] = useState(false);
  const [skipNedeni, setSkipNedeni] = useState('');
  const [finansErr, setFinansErr] = useState<string | null>(null);
  const [avansGrupId, setAvansGrupId] = useState(newAvansGroupId);
  const railRef = useRef<HTMLDivElement>(null);

  const aylar = useMemo(
    () => Array.from({ length: 18 }, (_, i) => addMonths(h.yil, h.ay, i)),
    [h.yil, h.ay],
  );
  const hedef = aylar[Math.min(offset, aylar.length - 1)];
  const taksitSayisi = mod === 'toplu' ? 1 : taksit;
  const tutarSayi = parseMoneyInput(tutar);
  const plan = tutarSayi > 0 ? avansPlani(tutarSayi, hedef.yil, hedef.ay, taksitSayisi) : [];
  const sirali = [...rows].sort((a, b) => a.mahsup_yil - b.mahsup_yil || a.mahsup_ay - b.mahsup_ay || a.id - b.id);

  useEffect(() => {
    let active = true;
    setFinansLoading(true);
    fetchFinansOdemeSecenekleri()
      .then((res) => {
        if (!active) return;
        if (!res.success || !res.data) {
          setFinansErr(res.error || 'Finans ödeme seçenekleri yüklenemedi.');
          return;
        }
        const data = res.data;
        setSecenekler(data);
        const defaultKat =
          data.gider_kategorileri.find((k) => k.ad.toLowerCase().includes('avans') || k.ad.toLowerCase().includes('maaş'))?.id ??
          data.gider_kategorileri[0]?.id ??
          '';
        setKategoriId(defaultKat);
        const defaultHesap = data.mali_hesaplar[0]?.id ?? '';
        const ms = defaultHesap ? data.odeme_yontemleri.filter((y) => y.mali_hesap_id === defaultHesap) : [];
        setPaymentLines([
          {
            key: 'avans_line_1',
            mali_hesap_id: defaultHesap,
            odeme_yontemi_id: ms.length === 1 ? ms[0].id : '',
            tutar: '',
          },
        ]);
      })
      .catch(() => {
        if (active) setFinansErr('Finans ödeme seçenekleri yüklenemedi.');
      })
      .finally(() => {
        if (active) setFinansLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (paymentLines.length === 1 && tutarSayi > 0) {
      setPaymentLines((prev) =>
        prev.length === 1 ? [{ ...prev[0], tutar: tutarSayi.toFixed(2) }] : prev,
      );
    }
  }, [tutarSayi]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    railRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [offset]);

  const modelA = Boolean(secenekler?.model_a_enabled);
  const canPayFinance = Boolean(secenekler?.finans_write || secenekler?.finans_manage);
  const canSkipFinance = Boolean(secenekler?.finans_manage);

  async function kaydet() {
    if (tutarSayi <= 0) return;
    setFinansErr(null);
    if (!secenekler) {
      setFinansErr('Finans ödeme seçenekleri yüklenmeden avans kaydedilemez.');
      return;
    }

    let extra: {
      gider_kategorisi_id?: number;
      odemeler?: FinansOdemeSatiri[];
      skip_finans?: boolean;
      skip_finans_nedeni?: string;
    } = {};

    if (modelA) {
      if (skipFinans) {
        if (skipNedeni.trim().length < 3) {
          setFinansErr('Finans kaydı olmadan avans girmek için gerekçe yazılmalıdır.');
          return;
        }
        extra = { skip_finans: true, skip_finans_nedeni: skipNedeni.trim() };
      } else {
        if (!canPayFinance) {
          setFinansErr('Kasadan/bankadan avans ödemesi için finans.write yetkisi gerekir.');
          return;
        }
        if (!kategoriId) {
          setFinansErr('Gider kategorisi seçilmelidir.');
          return;
        }
        const checked = validatePaymentLines(paymentLines, tutarSayi);
        if (!checked.ok) {
          setFinansErr(checked.error);
          return;
        }
        extra = { gider_kategorisi_id: Number(kategoriId), odemeler: checked.payload };
      }
    }

    setSaving(true);
    const ok = await onSave({
      tarih,
      tutar: tutarSayi,
      avans_grup_id: avansGrupId,
      aciklama,
      mahsup_yil: hedef.yil,
      mahsup_ay: hedef.ay,
      taksit_sayisi: taksitSayisi,
      ...extra,
    });
    if (ok) {
      setTutar('');
      setAciklama('');
      setMod('toplu');
      setOffset(0);
      setTaksit(2);
      setSkipFinans(false);
      setSkipNedeni('');
      setAvansGrupId(newAvansGroupId());
      const defaultHesap = secenekler.mali_hesaplar[0]?.id ?? '';
      const methods = defaultHesap
        ? secenekler.odeme_yontemleri.filter((y) => y.mali_hesap_id === defaultHesap)
        : [];
      setPaymentLines([{
        key: `avans_line_${Date.now()}`,
        mali_hesap_id: defaultHesap,
        odeme_yontemi_id: methods.length === 1 ? methods[0].id : '',
        tutar: '',
      }]);
    }
    setSaving(false);
  }

  return (
    <Drawer
      open
      title={<div>Avans <div className={styles.overlaySubtitle}>{h.personel_ad} · {AY_ADLARI[h.ay]} {h.yil}</div></div>}
      width="min(820px, 100vw)"
      onClose={onClose}
      closable={!saving}
      keyboard={!saving}
      maskClosable={false}
      styles={{ body: { padding: 0 }, footer: { padding: 0 } }}
      footer={
        <div className={styles.sheetFoot}>
          <button type="button" className={styles.ghost} disabled={saving} onClick={onClose}>Vazgeç</button>
          <button type="button" className={styles.primary} disabled={saving || finansLoading || !secenekler || tutarSayi <= 0} onClick={kaydet}>
            {saving ? 'Kaydediliyor…' : 'Avansı kaydet'}
          </button>
        </div>
      }
    >
        <div className={styles.drawerBody}>
          <div>
            <div className={styles.grid2}>
              <div className={styles.field}>
                <label>Veriliş tarihi</label>
                <AppDatePicker
                  value={tarih}
                  onChange={(iso) => setTarih(iso || tarih)}
                  allowClear={false}
                  disableFuture
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="avans-tutar">Tutar (₺)</label>
                <input id="avans-tutar" inputMode="decimal" placeholder="0" value={tutar} onChange={(e) => setTutar(e.target.value)} />
              </div>
            </div>
            <div className={styles.field} style={{ marginTop: 10 }}>
              <label htmlFor="avans-aciklama">Açıklama</label>
              <input id="avans-aciklama" value={aciklama} placeholder="İsteğe bağlı" onChange={(e) => setAciklama(e.target.value)} />
            </div>

            <p className={styles.groupLabel}>Ne zaman kesilsin</p>
            <div className={styles.delay}>
              <button type="button" className={styles.step} aria-label="Daha erken" disabled={offset === 0} onClick={() => setOffset((n) => Math.max(0, n - 1))}>−</button>
              <div>
                <strong>{offset === 0 ? 'Bu ay' : `${offset} ay sonra`}</strong>
                <span>{AY_ADLARI[hedef.ay]} {hedef.yil}</span>
              </div>
              <button type="button" className={styles.step} aria-label="Daha ileri" disabled={offset >= aylar.length - 1} onClick={() => setOffset((n) => Math.min(aylar.length - 1, n + 1))}>+</button>
            </div>
            <div className={styles.monthRail} ref={railRef} role="group" aria-label="Mahsup ayı">
              {aylar.map((a, i) => (
                <button
                  key={`${a.yil}-${a.ay}`}
                  type="button"
                  className={`${styles.monthChip} ${i === offset ? styles.monthChipOn : ''}`}
                  onClick={() => setOffset(i)}
                  aria-pressed={i === offset}
                >
                  {AY_KISA[a.ay]} {String(a.yil).slice(2)}
                </button>
              ))}
            </div>

            <div className={styles.modes} role="group" aria-label="Kesim şekli">
              <button type="button" className={`${styles.mode} ${mod === 'toplu' ? styles.modeOn : ''}`} aria-pressed={mod === 'toplu'} onClick={() => setMod('toplu')}>
                Toplu kes
              </button>
              <button type="button" className={`${styles.mode} ${mod === 'bol' ? styles.modeOn : ''}`} aria-pressed={mod === 'bol'} onClick={() => setMod('bol')}>
                Aylara böl
              </button>
            </div>
            {mod === 'bol' && (
              <div className={styles.delay}>
                <button type="button" className={styles.step} aria-label="Taksiti azalt" disabled={taksit <= 2} onClick={() => setTaksit((n) => Math.max(2, n - 1))}>−</button>
                <div>
                  <strong>{taksit} taksit</strong>
                  <span>{AY_ADLARI[hedef.ay]} {hedef.yil} tarihinden itibaren</span>
                </div>
                <button type="button" className={styles.step} aria-label="Taksiti artır" disabled={taksit >= 24} onClick={() => setTaksit((n) => Math.min(24, n + 1))}>+</button>
              </div>
            )}
            <p className={styles.hint}>
              {mod === 'toplu'
                ? (offset === 0
                  ? 'Tutarın tamamı bu ayın bordrosundan düşer.'
                  : `Tutarın tamamı ${offset} ay sonra, ${AY_ADLARI[hedef.ay]} ${hedef.yil} bordrosundan tek seferde düşer.`)
                : `Tutar ${taksit} eşit aya bölünür. İlk kesim ${AY_ADLARI[hedef.ay]} ${hedef.yil}.`}
            </p>
            {plan.length > 0 && (
              <div className={styles.plan}>
                {plan.map((p) => (
                  <div key={`${p.yil}-${p.ay}`}>
                    <span>{AY_ADLARI[p.ay]} {p.yil}</span>
                    <b>{fmtKurus(p.tutar)}</b>
                  </div>
                ))}
              </div>
            )}

            {finansLoading && (
              <p className={styles.hint}>Finans ödeme seçenekleri yükleniyor…</p>
            )}
            {finansErr && !secenekler && (
              <div className="mt-3 p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[12px]">
                {finansErr}
              </div>
            )}
            {modelA && secenekler && (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #e5e7eb' }}>
                <p className={styles.groupLabel}>Finans Çıkışı (Bugün Kasadan/Bankadan Düşülecek)</p>
                {finansErr && (
                  <div className="mb-2 p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[12px]">
                    {finansErr}
                  </div>
                )}
                {!skipFinans && (
                  <>
                    <div className={styles.field} style={{ marginBottom: 10 }}>
                      <label htmlFor="avans-kategori">Gider Kategorisi</label>
                      <PortalSelect
                        ariaLabel="Gider Kategorisi"
                        fullWidth
                        size="sm"
                        value={kategoriId}
                        onChange={(val) => setKategoriId(val ? Number(val) : '')}
                        placeholder="Kategori seçin…"
                        options={[
                          { value: '', label: 'Kategori seçin…' },
                          ...secenekler.gider_kategorileri.map((k) => ({ value: k.id, label: k.ad })),
                        ]}
                      />
                    </div>
                    <PaymentLinesEditor
                      expectedTotal={tutarSayi}
                      lines={paymentLines}
                      onChange={setPaymentLines}
                      secenekler={secenekler}
                      disabled={saving || !canPayFinance}
                    />
                  </>
                )}
                {canSkipFinance && (
                  <div style={{ marginTop: 10 }}>
                    <label className="inline-flex items-center gap-2 text-[12px] text-gray-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipFinans}
                        onChange={(e) => setSkipFinans(e.target.checked)}
                      />
                      <span>İstisna: Finans kaydı olmadan avans gir</span>
                    </label>
                    {skipFinans && (
                      <input
                        type="text"
                        className="mt-1.5 w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-[12px]"
                        value={skipNedeni}
                        onChange={(e) => setSkipNedeni(e.target.value)}
                        placeholder="Gerekçe (zorunlu)…"
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <p className={styles.groupLabel}>Kayıtlı avanslar ({rows.length})</p>
            {loading ? <p className={styles.hint}>Yükleniyor…</p> : sirali.length === 0 ? (
              <p className={styles.hint}>Henüz avans yok.</p>
            ) : (
              <>
                {sirali.map((a) => (
                  <div key={a.id} className={styles.avansItem}>
                    <div>
                      <b>{fmtKurus(a.tutar)}</b>
                      <span className={styles.meta}> · {a.mahsup_ay_display} {a.mahsup_yil}</span>
                      {a.finans_gider_id && (
                        <span className={styles.meta}> · Finans #{a.finans_gider_id}</span>
                      )}
                      <div className={styles.meta}>
                        {new Date(a.tarih).toLocaleDateString('tr-TR')}
                        {a.aciklama ? ` — ${a.aciklama}` : ''}
                      </div>
                    </div>
                    {(!a.finans_gider_id || canFinansCancel) ? (
                      <button type="button" className={styles.textBtn} onClick={() => onDelete(a)}>
                        {a.finans_gider_id ? 'İptal et' : 'Sil'}
                      </button>
                    ) : (
                      <span className={styles.muted} title="Finans bağlantılı avansı iptal etmek için finans.write yetkisi gerekir.">
                        İptal yetkisi yok
                      </span>
                    )}
                  </div>
                ))}
                <p className={styles.hint}>Toplam {fmtPara(rows.reduce((s, a) => s + a.tutar, 0))}</p>
              </>
            )}
          </div>
        </div>
    </Drawer>
  );
}

function EditSheet({
  h, busy, onClose, onSave, onDelete,
}: {
  h: Hakedis;
  busy: boolean;
  onClose: () => void;
  onSave: (data: Record<string, unknown>) => void;
  onDelete: () => void;
}) {
  const [dersSaati, setDersSaati] = useState(String(h.toplam_ders_saati || ''));
  const [prim, setPrim] = useState(String(h.prim || ''));
  const [fazlaMesai, setFazlaMesai] = useState(String(h.fazla_mesai || ''));
  const [ekOdeme, setEkOdeme] = useState(String(h.ek_odeme || ''));
  const [kesintiler, setKesintiler] = useState(String(h.kesintiler || ''));

  function parseDecimal(value: string, fractionalDigits: number, integerDigits: number) {
    const normalized = value.trim().replace(',', '.');
    if (!normalized) return 0;
    const pattern = new RegExp(`^-?\\d{1,${integerDigits}}(?:\\.\\d{1,${fractionalDigits}})?$`);
    return pattern.test(normalized) ? Number(normalized) : NaN;
  }

  const values = {
    toplam_ders_saati: parseDecimal(dersSaati, 1, 6),
    prim: parseDecimal(prim, 2, 10),
    fazla_mesai: parseDecimal(fazlaMesai, 2, 10),
    ek_odeme: parseDecimal(ekOdeme, 2, 10),
    kesintiler: parseDecimal(kesintiler, 2, 10),
  };
  const valid = values.toplam_ders_saati >= 0 && Object.values(values).every(Number.isFinite);
  const dersUcret = Math.round(h.ders_basi_ucret * values.toplam_ders_saati * 100) / 100;
  const ozel = h.ozel_ders_hakedis_toplam || 0;
  const net = h.sabit_maas + dersUcret + values.prim + values.fazla_mesai + values.ek_odeme + ozel - h.avans - values.kesintiler;

  return (
    <Modal
      open
      width={640}
      title={<div>{h.personel_ad}<div className={styles.overlaySubtitle}>{AY_ADLARI[h.ay]} {h.yil} · {h.sozlesme_turu_display}</div></div>}
      closable={!busy}
      keyboard={!busy}
      maskClosable={false}
      onCancel={onClose}
      footer={
        <div className={styles.sheetFoot}>
          <button type="button" className={styles.linkDanger} disabled={busy} onClick={onDelete}>Bordroyu sil</button>
          <button type="button" className={styles.ghost} disabled={busy} onClick={onClose}>Vazgeç</button>
          <button type="button" className={styles.primary} disabled={busy || !valid} onClick={() => onSave(values)}>
            {busy ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </div>
      }
    >
        <div className={styles.netBanner}><span>Tahmini net</span><strong>{valid ? fmtKurus(net) : '—'}</strong></div>
        {!valid && <Alert type="error" showIcon message="Ders saatini bir, tutarları en fazla iki ondalık basamakla girin." />}
        <div className={styles.sheetBody}>
          <p className={styles.groupLabel}>Kazanç</p>
          <div className={styles.grid2}>
            <div className={styles.field}>
              <label>Aylık maaş</label>
              <div className={styles.readonly}>{fmtPara(h.sabit_maas)}</div>
            </div>
            <div className={styles.field}>
              <label>Özel ders</label>
              <div className={styles.readonly}>{ozel ? fmtPara(ozel) : '—'}</div>
            </div>
            <div className={styles.field}>
              <label htmlFor="payroll-edit-dersSaati">Ders saati</label>
              <input id="payroll-edit-dersSaati" inputMode="decimal" value={dersSaati} onChange={(e) => setDersSaati(e.target.value)} />
            </div>
            <div className={styles.field}>
              <label>Birim ders ücreti</label>
              <div className={styles.readonly}>{h.ders_basi_ucret > 0 ? fmtKurus(h.ders_basi_ucret) : '—'}</div>
            </div>
            <div className={styles.field}>
              <label>Ders ücreti</label>
              <div className={styles.readonly}>{Number.isFinite(dersUcret) ? fmtKurus(dersUcret) : '—'}</div>
            </div>
            <div className={styles.field}>
              <label htmlFor="payroll-edit-prim">Prim</label>
              <input id="payroll-edit-prim" inputMode="decimal" value={prim} onChange={(e) => setPrim(e.target.value)} />
            </div>
            <div className={styles.field}>
              <label htmlFor="payroll-edit-fazlaMesai">Fazla mesai</label>
              <input id="payroll-edit-fazlaMesai" inputMode="decimal" value={fazlaMesai} onChange={(e) => setFazlaMesai(e.target.value)} />
            </div>
            <div className={styles.field}>
              <label htmlFor="payroll-edit-ekOdeme">Ek ödeme</label>
              <input id="payroll-edit-ekOdeme" inputMode="decimal" value={ekOdeme} onChange={(e) => setEkOdeme(e.target.value)} />
            </div>
          </div>
          <p className={styles.groupLabel}>Düşülecek</p>
          <div className={styles.grid2}>
            <div className={styles.field}>
              <label>Avans mahsubu</label>
              <div className={styles.readonly}>{fmtPara(h.avans)}</div>
            </div>
            <div className={styles.field}>
              <label htmlFor="payroll-edit-kesintiler">Kesintiler</label>
              <input id="payroll-edit-kesintiler" inputMode="decimal" value={kesintiler} onChange={(e) => setKesintiler(e.target.value)} />
            </div>
          </div>
          <p className={styles.hint}>Ders ücreti, saat ile sözleşmedeki birim ücretin çarpımıdır.</p>
        </div>
    </Modal>
  );
}
