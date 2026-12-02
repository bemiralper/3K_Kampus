'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import {
  fetchHakedisler,
  onaylaHakedis,
  onayGeriAlHakedis,
  odemeIptalHakedis,
  fetchHakedisStats,
  fetchFinansOdemeSecenekleri,
  topluOnayla,
  topluOnayGeriAl,
} from '../services/api';
import BordroOdemeModal from '../components/BordroOdemeModal';
import type { Hakedis, HakedisStats } from '../types';
import { AY_ADLARI } from '../types';
import { useKurum } from '@/lib/contexts/KurumContext';
import { downloadPersonelIbanExportXlsx } from '@/lib/personel-api';
import { downloadBlob } from '@/lib/download-file';

const fmtPara = (n: number) =>
  new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: 'TRY',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n || 0);

const fmtTarih = (d: string | null) => {
  if (!d) return '—';
  return new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
};

const DURUM_STIL: Record<string, string> = {
  HESAPLANDI: 'bg-sky-50 text-sky-700 border-sky-200',
  ONAYLANDI: 'bg-amber-50 text-amber-800 border-amber-200',
  ODENDI: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  IPTAL: 'bg-rose-50 text-rose-700 border-rose-200',
};

export default function OdemeOnayClient() {
  const { activeSube, activeEgitimYili, initialized } = useKurum();
  const now = new Date();
  const [yil, setYil] = useState(now.getFullYear());
  const [ay, setAy] = useState(now.getMonth() + 1);
  const [durumFiltre, setDurumFiltre] = useState('');
  const [arama, setArama] = useState('');
  const [hakedisler, setHakedisler] = useState<Hakedis[]>([]);
  const [stats, setStats] = useState<HakedisStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [finansWrite, setFinansWrite] = useState(false);
  const [ibanLoading, setIbanLoading] = useState(false);
  const [paymentIds, setPaymentIds] = useState<number[] | null>(null);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 4000);
  };

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setHakedisler([]);
    setStats(null);
    setSelectedIds(new Set());
    setFinansWrite(false);
    if (!initialized || !activeSube?.id) {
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
      if (!sRes.success || !sRes.data) throw new Error(sRes.error || 'Özet yüklenemedi.');
      setHakedisler(hRes.data);
      setStats(sRes.data);
      setFinansWrite(Boolean(fRes.success && (fRes.data?.finans_write || fRes.data?.finans_manage)));
    } catch (error) {
      if (seq === loadSeq.current) {
        showToast('error', error instanceof Error ? error.message : 'Bordrolar yüklenemedi.');
      }
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [yil, ay, initialized, activeSube?.id, activeEgitimYili?.id]);

  useEffect(() => {
    load();
  }, [load]);

  const shiftMonth = (delta: number) => {
    const d = new Date(yil, ay - 1 + delta, 1);
    setYil(d.getFullYear());
    setAy(d.getMonth() + 1);
  };

  const gorunen = useMemo(() => {
    const q = arama.trim().toLocaleLowerCase('tr-TR');
    return hakedisler.filter((h) => {
      if (durumFiltre && h.durum !== durumFiltre) return false;
      if (q && !h.personel_ad.toLocaleLowerCase('tr-TR').includes(q)) return false;
      return true;
    });
  }, [hakedisler, durumFiltre, arama]);

  const eligibleVisible = useMemo(
    () => gorunen.filter((h) => h.durum === 'HESAPLANDI' || h.durum === 'ONAYLANDI'),
    [gorunen],
  );
  const onayliVisible = useMemo(
    () => gorunen.filter((h) => h.durum === 'ONAYLANDI'),
    [gorunen],
  );

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    const allSelected =
      eligibleVisible.length > 0 && eligibleVisible.every((h) => selectedIds.has(h.id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(eligibleVisible.map((h) => h.id)));
    }
  };

  const selectAllOnayli = () => {
    setSelectedIds(new Set(onayliVisible.map((h) => h.id)));
  };

  const handleOnayla = async (id: number) => {
    const res = await onaylaHakedis(id);
    if (res.success) {
      showToast('success', 'Bordro onaylandı.');
      load();
    } else {
      showToast('error', (res as { error?: string }).error || 'Onaylanamadı.');
    }
  };

  const handleOnayGeriAl = async (id: number) => {
    if (!confirm('Bu bordronun onayı geri alınacak ve kayıt tekrar Hesaplandı olacak. Devam edilsin mi?')) {
      return;
    }
    try {
      const res = await onayGeriAlHakedis(id);
      if (res.success) {
        showToast('success', 'Onay geri alındı.');
        load();
      } else {
        showToast('error', (res as { error?: string }).error || 'Onay geri alınamadı.');
      }
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Onay geri alınamadı.');
    }
  };

  const handleTopluOnayGeriAl = async () => {
    const eligible = [...selectedIds].filter(
      (id) => hakedisler.find((x) => x.id === id)?.durum === 'ONAYLANDI',
    );
    if (eligible.length === 0) {
      showToast('error', 'Onayı geri alınacak kayıt seçilmedi.');
      return;
    }
    if (!confirm(`${eligible.length} bordronun onayı geri alınacak. Devam edilsin mi?`)) return;
    try {
      const res = await topluOnayGeriAl(eligible);
      if (!res.success) throw new Error(res.error || 'Toplu onay geri alma başarısız.');
      const errors = res.data?.hatalar || [];
      if (errors.length) showToast('error', errors.join(' · '));
      else showToast('success', `${res.data?.geri_alinan ?? eligible.length} bordronun onayı geri alındı.`);
      load();
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Toplu onay geri alma başarısız.');
    }
  };

  const indirIbanListesi = async () => {
    setIbanLoading(true);
    try {
      const blob = await downloadPersonelIbanExportXlsx({ show_inactive: false });
      downloadBlob(blob, 'personel_iban_listesi.xlsx');
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'IBAN listesi indirilemedi.');
    }
    setIbanLoading(false);
  };

  const handleOdendi = (id: number) => setPaymentIds([id]);

  const handleOdemeIptal = async (h: Hakedis) => {
    const msg = h.finans_gider_id
      ? `${h.personel_ad} için bordro ödemesi iptal edilecek ve bağlı finans/masraf hareketleri terslenecek. Devam edilsin mi?`
      : `${h.personel_ad} için bordro ödemesi iptal edilip Onaylandı durumuna alınacak. Devam edilsin mi?`;
    if (!confirm(msg)) return;
    const res = await odemeIptalHakedis(h.id);
    if (res.success) {
      showToast('success', 'Bordro ödemesi iptal edildi.');
      load();
    } else {
      showToast('error', res.error || 'Ödeme iptal edilemedi.');
    }
  };

  const handleTopluOnayla = async () => {
    const eligible = [...selectedIds].filter(
      (id) => hakedisler.find((x) => x.id === id)?.durum === 'HESAPLANDI',
    );
    if (eligible.length === 0) {
      showToast('error', 'Onaylanacak kayıt seçilmedi.');
      return;
    }
    if (!confirm(`${eligible.length} hakediş onaylanacak. Devam edilsin mi?`)) return;
    try {
      const res = await topluOnayla(eligible);
      if (!res.success) throw new Error(res.error || 'Toplu onay başarısız.');
      const errors = res.data?.hatalar || [];
      if (errors.length) showToast('error', errors.join(' · '));
      else showToast('success', `${res.data?.onaylanan ?? eligible.length} hakediş onaylandı.`);
      load();
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Toplu onay başarısız.');
    }
  };

  const handleTopluOdendi = () => {
    const eligible = [...selectedIds].filter(
      (id) => hakedisler.find((x) => x.id === id)?.durum === 'ONAYLANDI',
    );
    if (eligible.length === 0) {
      showToast('error', 'Ödenecek onaylı kayıt seçilmedi.');
      return;
    }
    setPaymentIds(eligible);
  };

  const paymentHakedisler = useMemo(
    () => (paymentIds ? hakedisler.filter((h) => paymentIds.includes(h.id)) : []),
    [paymentIds, hakedisler],
  );

  useEffect(() => {
    if (paymentIds && paymentIds.length > 0 && paymentHakedisler.length === 0) {
      setPaymentIds(null);
    }
  }, [paymentIds, paymentHakedisler.length]);

  const summary = useMemo(() => {
    const hesaplandi = hakedisler.filter((h) => h.durum === 'HESAPLANDI');
    const onaylandi = hakedisler.filter((h) => h.durum === 'ONAYLANDI');
    const odendi = hakedisler.filter((h) => h.durum === 'ODENDI');
    const sumNet = (arr: Hakedis[]) => arr.reduce((a, h) => a + Number(h.net_hakedis || 0), 0);
    return {
      hesaplandiCount: hesaplandi.length,
      hesaplandiNet: sumNet(hesaplandi),
      onaylandiCount: onaylandi.length,
      onaylandiNet: sumNet(onaylandi),
      odendiCount: odendi.length,
      odendiNet: sumNet(odendi),
      toplamNet: durumFiltre || arama.trim()
        ? sumNet(gorunen)
        : (stats?.toplam_net ?? sumNet(hakedisler)),
    };
  }, [hakedisler, gorunen, durumFiltre, arama, stats]);

  const seciliKayitlar = useMemo(
    () => hakedisler.filter((h) => selectedIds.has(h.id)),
    [hakedisler, selectedIds],
  );
  const seciliHesaplandiCount = seciliKayitlar.filter((h) => h.durum === 'HESAPLANDI').length;
  const seciliOnayliCount = seciliKayitlar.filter((h) => h.durum === 'ONAYLANDI').length;
  const seciliToplamNet = seciliKayitlar.reduce((a, h) => a + Number(h.net_hakedis || 0), 0);

  const totals = useMemo(() => {
    return gorunen.reduce(
      (acc, h) => {
        const ekler = Number(h.prim || 0) + Number(h.fazla_mesai || 0) + Number(h.ek_odeme || 0);
        const kesinti = Number(h.avans || 0) + Number(h.kesintiler || 0);
        acc.sabit += Number(h.sabit_maas || 0);
        acc.ders += Number(h.ders_ucreti_toplam || 0);
        acc.ekler += ekler;
        acc.kesinti += kesinti;
        acc.brut += Number(h.brut_toplam || 0);
        acc.net += Number(h.net_hakedis || 0);
        return acc;
      },
      { sabit: 0, ders: 0, ekler: 0, kesinti: 0, brut: 0, net: 0 },
    );
  }, [gorunen]);

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      <BordroOdemeModal
        open={Boolean(paymentIds && paymentHakedisler.length > 0)}
        hakedisler={paymentHakedisler}
        subeId={activeSube?.id}
        onClose={() => setPaymentIds(null)}
        onRefresh={load}
        onSuccess={(msg) => {
          showToast('success', msg);
          setPaymentIds(null);
          load();
        }}
      />

      {toast && (
        <div
          className={`fixed top-5 right-5 z-[9999] px-4 py-3 rounded-xl shadow-lg text-white text-[13px] font-medium ${
            toast.type === 'success' ? 'bg-emerald-600' : 'bg-rose-600'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* Üst Başlık */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600">
            {activeSube?.ad || 'Personel Bordro'}
          </div>
          <h1 className="text-[22px] font-bold text-slate-900 tracking-tight mt-0.5">
            Ödeme Onay ve Banka Çıkışı
          </h1>
          <p className="text-[13px] text-slate-500 mt-0.5">
            {AY_ADLARI[ay]} {yil} dönemi hakedişlerini onaylayın, tekil veya toplu hesap seçerek ödeyin.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={ibanLoading}
            onClick={indirIbanListesi}
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-[13px] font-medium hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            {ibanLoading ? 'Hazırlanıyor…' : 'IBAN Listesi'}
          </button>
          <Link
            href="/admin/personel/sozlesmeler/puantaj"
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-[13px] font-medium hover:bg-slate-50 transition-colors"
          >
            Maaş Bordrosu
          </Link>
          <Link
            href="/admin/personel/sozlesmeler"
            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-[13px] font-medium hover:bg-slate-800 transition-colors"
          >
            Sözleşmelere Dön
          </Link>
        </div>
      </div>

      {/* KPI Kartları */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-slate-500">Hesaplandı</span>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
              {summary.hesaplandiCount} kişi
            </span>
          </div>
          <div className="text-[20px] font-bold font-mono tabular-nums text-slate-900 mt-2">
            {fmtPara(summary.hesaplandiNet)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">Onay bekleyen bordrolar</div>
        </div>

        <div className="bg-white rounded-2xl border border-amber-200/80 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-amber-800">Onaylandı (Ödemeye Hazır)</span>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
              {summary.onaylandiCount} kişi
            </span>
          </div>
          <div className="text-[20px] font-bold font-mono tabular-nums text-amber-700 mt-2">
            {fmtPara(summary.onaylandiNet)}
          </div>
          <div className="text-[11px] text-amber-700/70 mt-1">Tekil veya toplu hesap seçip ödenebilir</div>
        </div>

        <div className="bg-white rounded-2xl border border-emerald-200/80 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-emerald-800">Ödendi</span>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
              {summary.odendiCount} kişi
            </span>
          </div>
          <div className="text-[20px] font-bold font-mono tabular-nums text-emerald-700 mt-2">
            {fmtPara(summary.odendiNet)}
          </div>
          <div className="text-[11px] text-emerald-700/70 mt-1">Finans çıkışı tamamlananlar</div>
        </div>

        <div className="bg-indigo-600 rounded-2xl p-4 shadow-sm text-white">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-indigo-100">Dönem Toplam Net</span>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white/15 text-white">
              {gorunen.length} kayıt
            </span>
          </div>
          <div className="text-[20px] font-bold font-mono tabular-nums mt-2">
            {fmtPara(summary.toplamNet)}
          </div>
          <div className="text-[11px] text-indigo-100/80 mt-1">
            {AY_ADLARI[ay]} {yil} toplam net hakediş
          </div>
        </div>
      </div>

      {/* Filtre ve Araç Çubuğu */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50/70 p-0.5">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="h-8 w-8 rounded-lg text-slate-600 hover:bg-white hover:shadow-sm transition-all"
              title="Önceki ay"
            >
              ‹
            </button>
            <select
              className="h-8 px-2 bg-transparent text-[13px] font-semibold text-slate-800 outline-none cursor-pointer"
              value={ay}
              onChange={(e) => setAy(Number(e.target.value))}
            >
              {Object.entries(AY_ADLARI).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <input
              type="number"
              className="h-8 w-20 px-2 bg-transparent text-[13px] font-semibold text-slate-800 outline-none text-center"
              value={yil}
              onChange={(e) => setYil(Number(e.target.value))}
            />
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="h-8 w-8 rounded-lg text-slate-600 hover:bg-white hover:shadow-sm transition-all"
              title="Sonraki ay"
            >
              ›
            </button>
          </div>

          <input
            type="text"
            value={arama}
            onChange={(e) => {
              setArama(e.target.value);
              setSelectedIds(new Set());
            }}
            placeholder="Personel ara…"
            className="h-9 w-52 px-3 rounded-xl border border-slate-200 bg-white text-[13px] text-slate-800 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100/80 p-1">
            {[
              { value: '', label: `Tümü (${hakedisler.length})` },
              { value: 'HESAPLANDI', label: `Hesaplandı (${summary.hesaplandiCount})` },
              { value: 'ONAYLANDI', label: `Onaylandı (${summary.onaylandiCount})` },
              { value: 'ODENDI', label: `Ödendi (${summary.odendiCount})` },
            ].map((chip) => (
              <button
                key={chip.value || 'ALL'}
                type="button"
                onClick={() => {
                  setDurumFiltre(chip.value);
                  setSelectedIds(new Set());
                }}
                className={`px-3 py-1 rounded-lg text-[12px] font-medium transition-all ${
                  durumFiltre === chip.value
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {onayliVisible.length > 0 && (
            <button
              type="button"
              onClick={selectAllOnayli}
              className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[12px] font-semibold hover:bg-emerald-100 transition-colors"
            >
              Tüm Onaylıları Seç ({onayliVisible.length})
            </button>
          )}
        </div>
      </div>

      {/* Toplu İşlem Çubuğu */}
      {selectedIds.size > 0 && (
        <div className="sticky top-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-900 text-white px-4 py-3 shadow-lg">
          <div className="flex flex-wrap items-center gap-3">
            <span className="px-2.5 py-1 rounded-lg bg-white/15 text-[12px] font-semibold">
              {selectedIds.size} personel seçili
            </span>
            <span className="text-[13px] text-slate-200">
              Seçili Net:{' '}
              <strong className="font-mono tabular-nums text-white">
                {fmtPara(seciliToplamNet)}
              </strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {seciliHesaplandiCount > 0 && (
              <button
                type="button"
                onClick={handleTopluOnayla}
                className="px-3.5 py-1.5 rounded-xl bg-amber-500 text-slate-950 text-[12px] font-semibold hover:bg-amber-400 transition-colors"
              >
                Toplu Onayla ({seciliHesaplandiCount})
              </button>
            )}
            {seciliOnayliCount > 0 && (
              <button
                type="button"
                onClick={handleTopluOdendi}
                className="px-4 py-1.5 rounded-xl bg-emerald-500 text-white text-[12px] font-semibold hover:bg-emerald-400 transition-colors"
              >
                Seçilenleri Öde ({seciliOnayliCount})
              </button>
            )}
            {seciliOnayliCount > 0 && (
              <button
                type="button"
                onClick={handleTopluOnayGeriAl}
                className="px-3 py-1.5 rounded-xl bg-white/10 text-slate-100 text-[12px] font-medium hover:bg-white/20 transition-colors"
              >
                Onayı Geri Al
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-3 py-1.5 rounded-xl text-slate-300 text-[12px] hover:text-white transition-colors"
            >
              Temizle
            </button>
          </div>
        </div>
      )}

      {/* Tablo */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 py-16 text-center text-[13px] text-slate-400">
          Bordro kayıtları yükleniyor…
        </div>
      ) : gorunen.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 py-16 text-center">
          <p className="text-[14px] font-medium text-slate-600">
            {hakedisler.length === 0
              ? 'Bu dönem için hakediş kaydı bulunamadı.'
              : 'Seçili filtreye uyan bordro kaydı yok.'}
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-slate-500 text-[11px] font-semibold uppercase tracking-wide">
                  <th className="pl-4 pr-2 py-3 w-10 text-left">
                    <input
                      type="checkbox"
                      className="rounded border-slate-300 cursor-pointer"
                      checked={
                        eligibleVisible.length > 0 &&
                        eligibleVisible.every((h) => selectedIds.has(h.id))
                      }
                      onChange={toggleAll}
                      title="Tüm uygun kayıtları seç"
                    />
                  </th>
                  <th className="px-3 py-3 text-left">Personel</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Sabit Maaş</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Ders Ücreti</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Ek Ödemeler</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Avans / Kesinti</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Brüt</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Net Hakediş</th>
                  <th className="px-3 py-3 text-left whitespace-nowrap">Durum</th>
                  <th className="px-3 py-3 text-left min-w-[200px]">Ödeme Hesabı</th>
                  <th className="px-3 py-3 text-left whitespace-nowrap">Tarih</th>
                  <th className="pl-3 pr-4 py-3 text-right whitespace-nowrap">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gorunen.map((h) => {
                  const canSelect = h.durum === 'HESAPLANDI' || h.durum === 'ONAYLANDI';
                  const isSelected = selectedIds.has(h.id);
                  const ekToplam =
                    Number(h.prim || 0) + Number(h.fazla_mesai || 0) + Number(h.ek_odeme || 0);
                  const kesintiToplam = Number(h.avans || 0) + Number(h.kesintiler || 0);
                  const hesaplar = h.odeme_hesaplari || [];

                  return (
                    <tr
                      key={h.id}
                      className={`transition-colors ${
                        isSelected ? 'bg-indigo-50/40' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <td className="pl-4 pr-2 py-3.5">
                        {canSelect ? (
                          <input
                            type="checkbox"
                            className="rounded border-slate-300 cursor-pointer"
                            checked={isSelected}
                            onChange={() => toggleSelect(h.id)}
                          />
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <Link
                          href={`/admin/personel/sozlesmeler/personel-detay/${h.personel_id}`}
                          className="font-semibold text-slate-900 hover:text-indigo-600 transition-colors"
                        >
                          {h.personel_ad}
                        </Link>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {h.sozlesme_turu_display}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {h.sabit_maas > 0 ? fmtPara(h.sabit_maas) : '—'}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {h.ders_ucreti_toplam > 0 ? fmtPara(h.ders_ucreti_toplam) : '—'}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {ekToplam > 0 ? fmtPara(ekToplam) : '—'}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums text-rose-600 whitespace-nowrap">
                        {kesintiToplam > 0 ? `-${fmtPara(kesintiToplam)}` : '—'}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums font-medium text-slate-800 whitespace-nowrap">
                        {fmtPara(h.brut_toplam)}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums font-bold text-emerald-700 whitespace-nowrap">
                        {fmtPara(h.net_hakedis)}
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                            DURUM_STIL[h.durum] || 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {h.durum_display}
                        </span>
                      </td>
                      <td className="px-3 py-3.5">
                        {hesaplar.length > 0 ? (
                          <div className="flex flex-col gap-1">
                            {hesaplar.map((line, idx) => (
                              <div
                                key={idx}
                                className="inline-flex flex-wrap items-center gap-1.5 text-[12px]"
                              >
                                <span className="font-medium text-slate-800">{line.hesap_ad}</span>
                                {line.yontem_ad && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px]">
                                    {line.yontem_ad}
                                  </span>
                                )}
                                {hesaplar.length > 1 && (
                                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                                    {fmtPara(line.tutar)}
                                  </span>
                                )}
                                {line.islem_masrafi_toplam && line.islem_masrafi_toplam > 0 ? (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-mono tabular-nums">
                                    +{fmtPara(line.islem_masrafi_toplam)} masraf
                                  </span>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[12px] text-slate-400">
                            {h.durum === 'ODENDI' ? 'Hesap kaydı yok' : '—'}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3.5 text-[12px] text-slate-500 whitespace-nowrap">
                        {fmtTarih(h.odeme_tarihi)}
                      </td>
                      <td className="pl-3 pr-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {h.durum === 'HESAPLANDI' && (
                            <button
                              type="button"
                              className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[12px] font-semibold hover:bg-amber-100 transition-colors"
                              onClick={() => handleOnayla(h.id)}
                            >
                              Onayla
                            </button>
                          )}
                          {h.durum === 'ONAYLANDI' && (
                            <button
                              type="button"
                              className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-[12px] font-semibold hover:bg-emerald-700 transition-colors"
                              onClick={() => handleOdendi(h.id)}
                            >
                              Öde
                            </button>
                          )}
                          {h.durum === 'ONAYLANDI' && (
                            <button
                              type="button"
                              className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 text-[12px] font-medium hover:bg-slate-200 transition-colors"
                              onClick={() => handleOnayGeriAl(h.id)}
                            >
                              Geri Al
                            </button>
                          )}
                          {h.durum === 'ODENDI' && (!h.finans_gider_id || finansWrite) && (
                            <button
                              type="button"
                              className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[12px] font-medium hover:bg-rose-100 transition-colors"
                              onClick={() => handleOdemeIptal(h)}
                            >
                              İptal
                            </button>
                          )}
                          {h.durum === 'ODENDI' && h.finans_gider_id && !finansWrite && (
                            <span
                              className="text-[11px] text-slate-400"
                              title="Finans bağlantılı ödemeyi iptal etmek için finans.write yetkisi gerekir."
                            >
                              —
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-800">
                  <td className="pl-4 pr-3 py-3 text-[12px] uppercase tracking-wide" colSpan={2}>
                    Toplam ({gorunen.length})
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {fmtPara(totals.sabit)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {fmtPara(totals.ders)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {fmtPara(totals.ekler)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-rose-600 whitespace-nowrap">
                    {totals.kesinti > 0 ? `-${fmtPara(totals.kesinti)}` : '—'}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {fmtPara(totals.brut)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                    {fmtPara(totals.net)}
                  </td>
                  <td colSpan={4} />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
