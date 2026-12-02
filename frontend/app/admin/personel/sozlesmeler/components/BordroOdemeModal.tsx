'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from 'antd';
import dayjs from 'dayjs';
import AppDatePicker from '@/components/ui/AppDatePicker';
import {
  fetchFinansOdemeSecenekleri,
  odendiHakedis,
  topluOdendi,
  topluOdendiModelA,
} from '../services/api';
import type {
  FinansOdemeSatiri,
  FinansOdemeSecenekleri,
  Hakedis,
  TopluOdemeItemPayload,
} from '../types';

export interface PaymentLineDraft {
  key: string;
  mali_hesap_id: number | '';
  odeme_yontemi_id: number | '';
  tutar: string;
}

const fmtTL = (n: number) =>
  new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n) + ' ₺';

const round2 = (n: number) => Math.round(n * 100) / 100;

const parseAmount = (s: string) => {
  const cleaned = s.replace(',', '.').trim();
  const v = Number(cleaned);
  return Number.isFinite(v) ? round2(v) : 0;
};

let _seq = 1;
const nextKey = () => `line_${_seq++}`;

const LS_KEY = 'personel_bordro_finans_defaults_v1';

function readDefaults(subeId?: number | null): { kategoriId?: number; hesapId?: number } {
  try {
    const raw = localStorage.getItem(`${LS_KEY}_${subeId ?? 'default'}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveDefaults(subeId: number | null | undefined, val: { kategoriId?: number; hesapId?: number }) {
  try {
    localStorage.setItem(`${LS_KEY}_${subeId ?? 'default'}`, JSON.stringify(val));
  } catch {
    // ignore storage errors
  }
}

function hesapSecenekMetni(hesap: { ad: string; bakiye?: number }) {
  const bakiye = new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: 'TRY',
  }).format(hesap.bakiye ?? 0);
  return `${hesap.ad} · Bakiye ${bakiye}`;
}

export function PaymentLinesEditor({
  expectedTotal,
  lines,
  onChange,
  secenekler,
  disabled,
}: {
  expectedTotal: number;
  lines: PaymentLineDraft[];
  onChange: (next: PaymentLineDraft[]) => void;
  secenekler: FinansOdemeSecenekleri;
  disabled?: boolean;
}) {
  const sum = useMemo(
    () => round2(lines.reduce((acc, l) => acc + parseAmount(l.tutar), 0)),
    [lines],
  );
  const kalan = round2(expectedTotal - sum);

  const methodsFor = (hesapId: number | '') => {
    if (!hesapId) return [];
    return secenekler.odeme_yontemleri.filter((y) => y.mali_hesap_id === hesapId);
  };

  const updateLine = (idx: number, patch: Partial<PaymentLineDraft>) => {
    const next = lines.map((l, i) => {
      if (i !== idx) return l;
      const merged = { ...l, ...patch };
      if ('mali_hesap_id' in patch) {
        const ms = methodsFor(merged.mali_hesap_id);
        merged.odeme_yontemi_id = ms.length === 1 ? ms[0].id : '';
      }
      return merged;
    });
    onChange(next);
  };

  const addLine = () => {
    const defaultHesap = secenekler.mali_hesaplar[0]?.id ?? '';
    const ms = defaultHesap ? methodsFor(defaultHesap) : [];
    onChange([
      ...lines,
      {
        key: nextKey(),
        mali_hesap_id: defaultHesap,
        odeme_yontemi_id: ms.length === 1 ? ms[0].id : '',
        tutar: kalan > 0 ? kalan.toFixed(2) : '',
      },
    ]);
  };

  const removeLine = (idx: number) => {
    if (lines.length <= 1) return;
    onChange(lines.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-2">
      {lines.map((line, idx) => {
        const methods = methodsFor(line.mali_hesap_id);
        const hesap = secenekler.mali_hesaplar.find((item) => item.id === line.mali_hesap_id);
        return (
          <div key={line.key} className="space-y-1">
          <div className="grid grid-cols-12 gap-2 items-center">
            <select
              disabled={disabled}
              className="col-span-4 px-2.5 py-1.5 rounded-lg border border-gray-200 text-[12px] bg-white"
              value={line.mali_hesap_id}
              onChange={(e) =>
                updateLine(idx, { mali_hesap_id: e.target.value ? Number(e.target.value) : '' })
              }
            >
              <option value="">Mali hesap seçin…</option>
              {secenekler.mali_hesaplar.map((h) => (
                <option key={h.id} value={h.id}>
                  {hesapSecenekMetni(h)}
                </option>
              ))}
            </select>

            <select
              disabled={disabled || !line.mali_hesap_id}
              className="col-span-4 px-2.5 py-1.5 rounded-lg border border-gray-200 text-[12px] bg-white disabled:bg-gray-50"
              value={line.odeme_yontemi_id}
              onChange={(e) =>
                updateLine(idx, { odeme_yontemi_id: e.target.value ? Number(e.target.value) : '' })
              }
            >
              <option value="">{line.mali_hesap_id ? 'Ödeme yöntemi…' : 'Önce hesap seçin'}</option>
              {methods.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.ad}
                </option>
              ))}
            </select>

            <input
              type="number"
              step="0.01"
              min="0.01"
              disabled={disabled}
              className="col-span-3 px-2.5 py-1.5 rounded-lg border border-gray-200 text-[12px] text-right font-mono"
              value={line.tutar}
              onChange={(e) => updateLine(idx, { tutar: e.target.value })}
              placeholder="0.00"
            />

            <div className="col-span-1 flex justify-end">
              {lines.length > 1 && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => removeLine(idx)}
                  className="text-red-500 hover:text-red-700 text-[12px] px-1.5 py-1"
                  title="Satırı kaldır"
                >
                  ×
                </button>
              )}
            </div>
          </div>
          {hesap && (
            <p className="text-[12px] font-medium text-slate-700">
              Seçilen hesap bakiyesi: {new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(hesap.bakiye ?? 0)}
            </p>
          )}
          </div>
        );
      })}

      <div className="flex items-center justify-between pt-1 text-[12px]">
        <button
          type="button"
          disabled={disabled}
          onClick={addLine}
          className="text-indigo-600 hover:text-indigo-800 font-medium disabled:opacity-50"
        >
          + Hesap Ekle
        </button>
        <div className="flex items-center gap-3 font-mono">
          <span className="text-gray-500">Girilen: {fmtTL(sum)}</span>
          <span
            className={
              Math.abs(kalan) < 0.005
                ? 'text-emerald-600 font-semibold'
                : 'text-red-600 font-semibold'
            }
          >
            Kalan: {fmtTL(kalan)}
          </span>
        </div>
      </div>
    </div>
  );
}

export function validatePaymentLines(
  lines: PaymentLineDraft[],
  expectedTotal: number,
): { ok: true; payload: FinansOdemeSatiri[] } | { ok: false; error: string } {
  if (!lines.length) return { ok: false, error: 'En az bir ödeme satırı gerekir.' };
  let sum = 0;
  const payload: FinansOdemeSatiri[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.mali_hesap_id) return { ok: false, error: `${i + 1}. satırda mali hesap seçilmelidir.` };
    if (!l.odeme_yontemi_id) return { ok: false, error: `${i + 1}. satırda ödeme yöntemi seçilmelidir.` };
    const amt = parseAmount(l.tutar);
    if (amt <= 0) return { ok: false, error: `${i + 1}. satır tutarı 0'dan büyük olmalıdır.` };
    sum = round2(sum + amt);
    payload.push({
      mali_hesap_id: Number(l.mali_hesap_id),
      odeme_yontemi_id: Number(l.odeme_yontemi_id),
      tutar: amt.toFixed(2),
    });
  }
  const expected = round2(expectedTotal);
  if (Math.abs(sum - expected) >= 0.005) {
    return {
      ok: false,
      error: `Ödeme toplamı (${fmtTL(sum)}) ödenecek tutara (${fmtTL(expected)}) eşit olmalıdır.`,
    };
  }
  return { ok: true, payload };
}

export default function BordroOdemeModal({
  open,
  hakedisler,
  subeId,
  onClose,
  onSuccess,
  onRefresh,
}: {
  open: boolean;
  hakedisler: Hakedis[];
  subeId?: number | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onRefresh?: () => void;
}) {
  const [loadingOpts, setLoadingOpts] = useState(false);
  const [secenekler, setSecenekler] = useState<FinansOdemeSecenekleri | null>(null);
  const [odemeTarihi, setOdemeTarihi] = useState(dayjs().format('YYYY-MM-DD'));
  const [kategoriId, setKategoriId] = useState<number | ''>('');
  const [bulkHesapId, setBulkHesapId] = useState<number | ''>('');
  const [bulkYontemId, setBulkYontemId] = useState<number | ''>('');
  const [linesByHakedis, setLinesByHakedis] = useState<Record<number, PaymentLineDraft[]>>({});
  const [skipFinans, setSkipFinans] = useState(false);
  const [skipNedeni, setSkipNedeni] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pozitifHakedisler = useMemo(
    () => hakedisler.filter((h) => round2(h.net_hakedis) > 0),
    [hakedisler],
  );
  const sifirHakedisler = useMemo(
    () => hakedisler.filter((h) => round2(h.net_hakedis) <= 0),
    [hakedisler],
  );

  useEffect(() => {
    if (!open || !hakedisler.length) return;
    let active = true;
    setError(null);
    setSecenekler(null);
    setSkipFinans(false);
    setSkipNedeni('');
    setOdemeTarihi(dayjs().format('YYYY-MM-DD'));
    setLoadingOpts(true);

    fetchFinansOdemeSecenekleri()
      .then((res) => {
        if (!active) return;
        const data = res.success && res.data ? res.data : null;
        setSecenekler(data);
        if (!data) {
          setError(res.error || 'Finans ödeme seçenekleri yüklenemedi.');
          return;
        }

        const saved = readDefaults(subeId);
        const validKat =
          data.gider_kategorileri.find((k) => k.id === saved.kategoriId)?.id ??
          data.gider_kategorileri.find((k) => k.ad.toLowerCase().includes('maaş'))?.id ??
          data.gider_kategorileri[0]?.id ??
          '';
        const validHesap =
          data.mali_hesaplar.find((h) => h.id === saved.hesapId)?.id ??
          data.mali_hesaplar[0]?.id ??
          '';
        const methods = validHesap
          ? data.odeme_yontemleri.filter((y) => y.mali_hesap_id === validHesap)
          : [];
        const validYontem = methods.length === 1 ? methods[0].id : '';

        setKategoriId(validKat);
        setBulkHesapId(validHesap);
        setBulkYontemId(validYontem);

        const initial: Record<number, PaymentLineDraft[]> = {};
        for (const h of hakedisler) {
          if (round2(h.net_hakedis) > 0) {
            initial[h.id] = [
              {
                key: nextKey(),
                mali_hesap_id: validHesap,
                odeme_yontemi_id: validYontem,
                tutar: round2(h.net_hakedis).toFixed(2),
              },
            ];
          }
        }
        setLinesByHakedis(initial);
      })
      .catch(() => {
        if (active) setError('Finans ödeme seçenekleri yüklenemedi.');
      })
      .finally(() => {
        if (active) setLoadingOpts(false);
      });

    return () => {
      active = false;
    };
  }, [open, hakedisler, subeId]);

  const bulkMethods = useMemo(() => {
    if (!secenekler || !bulkHesapId) return [];
    return secenekler.odeme_yontemleri.filter((y) => y.mali_hesap_id === bulkHesapId);
  }, [secenekler, bulkHesapId]);

  const applyBulkToAll = () => {
    if (!bulkHesapId || !bulkYontemId) return;
    const next: Record<number, PaymentLineDraft[]> = {};
    for (const h of pozitifHakedisler) {
      next[h.id] = [
        {
          key: nextKey(),
          mali_hesap_id: bulkHesapId,
          odeme_yontemi_id: bulkYontemId,
          tutar: round2(h.net_hakedis).toFixed(2),
        },
      ];
    }
    setLinesByHakedis(next);
  };

  const modelA = Boolean(secenekler?.model_a_enabled);
  const canPayFinance = Boolean(secenekler?.finans_write || secenekler?.finans_manage);
  const canSkipFinance = Boolean(secenekler?.finans_manage);

  const handleSubmit = async () => {
    if (submitting || !odemeTarihi) return;
    setError(null);
    if (!secenekler) {
      setError('Finans ödeme seçenekleri yüklenemedi. Pencereyi kapatıp yeniden deneyin.');
      return;
    }

    if (!modelA) {
      setSubmitting(true);
      try {
        if (hakedisler.length === 1) {
          const res = await odendiHakedis(hakedisler[0].id, odemeTarihi);
          if (!res.success) {
            setError(res.error || 'Bordro işaretlenemedi.');
            return;
          }
          onSuccess('Bordro ödendi olarak işaretlendi.');
        } else {
          const res = await topluOdendi(
            hakedisler.map((h) => h.id),
            odemeTarihi,
          );
          if (!res.success) {
            setError(res.error || 'Toplu ödeme tamamlanamadı.');
            return;
          }
          const odenen = res.data?.odenen ?? 0;
          const hatalar = res.data?.hatalar ?? [];
          if (hatalar.length > 0 || odenen !== hakedisler.length) {
            onRefresh?.();
            setError(
              `${odenen}/${hakedisler.length} bordro işlendi. ${
                hatalar.join(' ') || 'Bazı kayıtlar işlenemedi.'
              }`,
            );
            return;
          }
          onSuccess(`${odenen} bordro ödendi olarak işaretlendi.`);
        }
        onClose();
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (pozitifHakedisler.length > 0 && !skipFinans) {
      if (!canPayFinance) {
        setError('Finans bakiyesinden maaş ödemesi yapmak için finans.write yetkisi gerekir.');
        return;
      }
      if (!kategoriId) {
        setError('Gider kategorisi seçilmelidir.');
        return;
      }
    }

    if (pozitifHakedisler.length > 0 && skipFinans && skipNedeni.trim().length < 3) {
      setError('Finans kaydı olmadan kapatmak için gerekçe yazılmalıdır.');
      return;
    }

    const items: TopluOdemeItemPayload[] = [];
    for (const h of hakedisler) {
      const net = round2(h.net_hakedis);
      if (net <= 0) {
        items.push({ hakedis_id: h.id, odeme_tarihi: odemeTarihi });
        continue;
      }
      if (skipFinans) {
        items.push({
          hakedis_id: h.id,
          odeme_tarihi: odemeTarihi,
          skip_finans: true,
          skip_finans_nedeni: skipNedeni.trim(),
        });
        continue;
      }
      const checked = validatePaymentLines(linesByHakedis[h.id] || [], net);
      if (!checked.ok) {
        setError(`${h.personel_ad}: ${checked.error}`);
        return;
      }
      items.push({
        hakedis_id: h.id,
        odeme_tarihi: odemeTarihi,
        gider_kategorisi_id: Number(kategoriId),
        odemeler: checked.payload,
      });
    }

    if (kategoriId || bulkHesapId) {
      saveDefaults(subeId, {
        kategoriId: kategoriId ? Number(kategoriId) : undefined,
        hesapId: bulkHesapId ? Number(bulkHesapId) : undefined,
      });
    }

    setSubmitting(true);
    try {
      if (items.length === 1) {
        const { hakedis_id, ...singlePayload } = items[0];
        const res = await odendiHakedis(hakedis_id, singlePayload);
        if (!res.success) {
          setError(res.error || 'Ödeme kaydedilemedi.');
          return;
        }
        onSuccess(
          skipFinans || pozitifHakedisler.length === 0
            ? 'Bordro ödendi olarak kapatıldı.'
            : 'Bordro ödendi ve seçilen mali hesaplardan düşüldü.',
        );
      } else {
        const res = await topluOdendiModelA({
          items,
          odeme_tarihi: odemeTarihi,
          gider_kategorisi_id: kategoriId ? Number(kategoriId) : undefined,
        });
        if (!res.success) {
          setError(res.error || 'Toplu ödeme tamamlanamadı; hiçbir kayıt değiştirilmedi.');
          return;
        }
        const count = res.data?.odenen ?? items.length;
        onSuccess(
          skipFinans || pozitifHakedisler.length === 0
            ? `${count} bordro ödendi olarak kapatıldı.`
            : `${count} bordro ödendi ve mali hesaplardan düşüldü.`,
        );
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={
        hakedisler.length === 1
          ? `Bordro Ödemesi — ${hakedisler[0].personel_ad}`
          : `Toplu Bordro Ödemesi (${hakedisler.length} personel)`
      }
      open={open}
      width={modelA ? 760 : 440}
      confirmLoading={submitting}
      okText={modelA && !skipFinans && pozitifHakedisler.length > 0 ? 'Öde ve Bakiyeden Düş' : 'Ödendi Olarak İşaretle'}
      cancelText="Vazgeç"
      onCancel={() => {
        if (!submitting) onClose();
      }}
      onOk={handleSubmit}
      okButtonProps={{
        disabled:
          loadingOpts ||
          !secenekler ||
          !odemeTarihi ||
          (modelA && pozitifHakedisler.length > 0 && !skipFinans && !canPayFinance),
      }}
    >
      {loadingOpts ? (
        <div className="py-8 text-center text-gray-500 text-[13px]">Ödeme seçenekleri yükleniyor…</div>
      ) : (
        <div className="space-y-4 py-1">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[12px]">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-gray-600 mb-1">Ödeme Tarihi</label>
              <AppDatePicker
                value={odemeTarihi}
                onChange={(iso) => setOdemeTarihi(iso || odemeTarihi)}
                allowClear={false}
                disableFuture
              />
            </div>

            {modelA && pozitifHakedisler.length > 0 && !skipFinans && secenekler && (
              <div>
                <label className="block text-[12px] font-medium text-gray-600 mb-1">Gider Kategorisi</label>
                <select
                  className="w-full px-3 py-1.5 rounded-lg border border-gray-200 text-[13px] bg-white"
                  value={kategoriId}
                  onChange={(e) => setKategoriId(e.target.value ? Number(e.target.value) : '')}
                >
                  <option value="">Kategori seçin…</option>
                  {secenekler.gider_kategorileri.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.ad}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {!modelA && (
            <p className="text-[12px] text-gray-500">
              {hakedisler.length} bordro ödendi olarak işaretlenecektir. Bu işlem banka/kasa hareketi oluşturmaz.
            </p>
          )}

          {modelA && pozitifHakedisler.length > 0 && !canPayFinance && !skipFinans && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[12px]">
              Finans bakiyesinden maaş ödemesi yapmak için <b>finans.write</b> yetkisi gerekir.
            </div>
          )}

          {modelA && pozitifHakedisler.length > 1 && !skipFinans && secenekler && canPayFinance && (
            <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-2">
              <div className="text-[12px] font-semibold text-gray-700">Tümüne Hızlı Hesap Uygula</div>
              <div className="grid grid-cols-12 gap-2 items-center">
                <select
                  className="col-span-5 px-2.5 py-1.5 rounded-lg border border-gray-200 text-[12px] bg-white"
                  value={bulkHesapId}
                  onChange={(e) => {
                    const hid = e.target.value ? Number(e.target.value) : '';
                    setBulkHesapId(hid);
                    const ms = hid
                      ? secenekler.odeme_yontemleri.filter((y) => y.mali_hesap_id === hid)
                      : [];
                    setBulkYontemId(ms.length === 1 ? ms[0].id : '');
                  }}
                >
                  <option value="">Mali hesap seçin…</option>
                  {secenekler.mali_hesaplar.map((h) => (
                    <option key={h.id} value={h.id}>
                      {hesapSecenekMetni(h)}
                    </option>
                  ))}
                </select>
                <select
                  disabled={!bulkHesapId}
                  className="col-span-4 px-2.5 py-1.5 rounded-lg border border-gray-200 text-[12px] bg-white disabled:bg-gray-100"
                  value={bulkYontemId}
                  onChange={(e) => setBulkYontemId(e.target.value ? Number(e.target.value) : '')}
                >
                  <option value="">Ödeme yöntemi…</option>
                  {bulkMethods.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.ad}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!bulkHesapId || !bulkYontemId}
                  onClick={applyBulkToAll}
                  className="col-span-3 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[12px] font-medium hover:bg-indigo-700 disabled:opacity-40"
                >
                  Tümüne Uygula
                </button>
              </div>
              {bulkHesapId && (
                <p className="text-[12px] font-medium text-slate-700">
                  Seçilen hesap bakiyesi:{' '}
                  {new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(
                    secenekler.mali_hesaplar.find((h) => h.id === bulkHesapId)?.bakiye ?? 0,
                  )}
                </p>
              )}
            </div>
          )}

          {modelA && pozitifHakedisler.length > 0 && !skipFinans && secenekler && canPayFinance && (
            <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
              {pozitifHakedisler.map((h) => (
                <div key={h.id} className="p-3 rounded-xl border border-gray-200 bg-white space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-gray-900">{h.personel_ad}</span>
                    <span className="text-[13px] font-mono font-bold text-emerald-700">
                      Net: {fmtTL(h.net_hakedis)}
                    </span>
                  </div>
                  <PaymentLinesEditor
                    expectedTotal={round2(h.net_hakedis)}
                    lines={linesByHakedis[h.id] || []}
                    onChange={(next) =>
                      setLinesByHakedis((prev) => ({ ...prev, [h.id]: next }))
                    }
                    secenekler={secenekler}
                    disabled={submitting}
                  />
                </div>
              ))}
            </div>
          )}

          {modelA && sifirHakedisler.length > 0 && (
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 text-[12px]">
              Net hakedişi 0,00 ₺ veya altında olan {sifirHakedisler.length} bordro (
              {sifirHakedisler.map((h) => h.personel_ad).join(', ')}) kasa/banka çıkışı olmadan kapatılacaktır.
            </div>
          )}

          {modelA && pozitifHakedisler.length > 0 && canSkipFinance && (
            <div className="pt-2 border-t border-gray-100 space-y-2">
              <label className="inline-flex items-center gap-2 text-[12px] text-gray-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipFinans}
                  onChange={(e) => setSkipFinans(e.target.checked)}
                />
                <span>İstisna: Finans kaydı oluşturmadan yalnızca bordroyu kapat (denetim kaydı tutulur)</span>
              </label>
              {skipFinans && (
                <input
                  type="text"
                  className="w-full px-3 py-1.5 rounded-lg border border-gray-200 text-[12px]"
                  value={skipNedeni}
                  onChange={(e) => setSkipNedeni(e.target.value)}
                  placeholder="Finanssız kapatma gerekçesi (zorunlu)…"
                />
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
