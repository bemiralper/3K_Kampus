'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import { Alert, Button, Modal } from 'antd';
import { BordroIbanLine } from './BordroIbanLine';
import dayjs from 'dayjs';
import AppDatePicker from '@/components/ui/AppDatePicker';
import PortalSelect from '@/components/ui/PortalSelect';
import {
  fetchFinansOdemeSecenekleri,
  odendiHakedis,
  topluOdendi,
  topluOdendiModelA,
} from '../services/api';
import type {
  FinansIslemMasrafiPayload,
  FinansMasrafTuruSecenek,
  FinansOdemeSatiri,
  FinansOdemeSecenekleri,
  Hakedis,
  TopluOdemeItemPayload,
} from '../types';
import { AY_ADLARI } from '../types';

export interface FeeLineDraft {
  key: string;
  masraf_turu_id: number | '';
  kesinti_turu: string;
  kesinti_tutar: string;
  kesinti_aciklama: string;
}

export interface PaymentLineDraft {
  key: string;
  mali_hesap_id: number | '';
  odeme_yontemi_id: number | '';
  tutar: string;
  masraflar?: FeeLineDraft[];
}

interface SavedFeeDefault {
  masraf_turu_id?: number | null;
  kesinti_turu?: string;
  kesinti_tutar: string;
  kesinti_aciklama?: string;
}

const fmtTL = (n: number) =>
  new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n) + ' ₺';

const round2 = (n: number) => Math.round(n * 100) / 100;

const parseAmount = (s: string) => {
  const cleaned = String(s || '').replace(',', '.').trim();
  const v = Number(cleaned);
  return Number.isFinite(v) ? round2(v) : 0;
};

let _seq = 1;
const nextKey = () => `line_${_seq++}`;
const nextFeeKey = () => `fee_${_seq++}`;

const LS_KEY = 'personel_bordro_finans_defaults_v1';
const LS_FEE_KEY = 'personel_bordro_last_fee_v1';

const HESAP_TURU_ETIKET: Record<string, string> = {
  kasa: 'Kasa',
  banka: 'Banka',
  pos: 'POS',
};

function readDefaults(subeId?: number | null): { kategoriId?: number; hesapId?: number } {
  try {
    const raw = localStorage.getItem(`${LS_KEY}_${subeId ?? 'default'}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveDefaults(
  subeId: number | null | undefined,
  val: { kategoriId?: number; hesapId?: number },
) {
  try {
    localStorage.setItem(`${LS_KEY}_${subeId ?? 'default'}`, JSON.stringify(val));
  } catch {
    // ignore storage errors
  }
}

function readLastFee(subeId?: number | null): SavedFeeDefault | null {
  try {
    const raw = localStorage.getItem(`${LS_FEE_KEY}_${subeId ?? 'default'}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.kesinti_tutar === 'string' && parseAmount(parsed.kesinti_tutar) > 0) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveLastFee(subeId: number | null | undefined, fee: SavedFeeDefault) {
  if (parseAmount(fee.kesinti_tutar) <= 0) return;
  try {
    localStorage.setItem(`${LS_FEE_KEY}_${subeId ?? 'default'}`, JSON.stringify(fee));
  } catch {
    // ignore storage errors
  }
}

function supportsBankFee(hesapTuru?: string): boolean {
  return hesapTuru === 'banka' || hesapTuru === 'pos';
}

function buildDefaultFeeDraft(
  masrafTurleri: FinansMasrafTuruSecenek[],
  subeId?: number | null,
  hesapTuru?: string,
  extra = false,
): FeeLineDraft {
  const last = !extra ? readLastFee(subeId) : null;
  if (last) {
    const matched = last.masraf_turu_id
      ? masrafTurleri.find((m) => m.id === last.masraf_turu_id)
      : masrafTurleri.find((m) => m.kesinti_turu === last.kesinti_turu);
    return {
      key: nextFeeKey(),
      masraf_turu_id: matched?.id ?? '',
      kesinti_turu: matched?.kesinti_turu || last.kesinti_turu || 'eft_masrafi',
      kesinti_tutar: last.kesinti_tutar,
      kesinti_aciklama: last.kesinti_aciklama || '',
    };
  }
  const preferred = extra
    ? masrafTurleri.find((m) => m.kesinti_turu === 'diger_banka_masraflari') || masrafTurleri[0]
    : hesapTuru === 'pos'
      ? masrafTurleri.find((m) => m.kesinti_turu === 'pos_komisyonu') || masrafTurleri[0]
      : masrafTurleri.find((m) => m.kesinti_turu === 'eft_masrafi') ||
        masrafTurleri.find((m) => m.kesinti_turu === 'havale_masrafi') ||
        masrafTurleri[0];
  return {
    key: nextFeeKey(),
    masraf_turu_id: preferred?.id ?? '',
    kesinti_turu: preferred?.kesinti_turu || (hesapTuru === 'pos' ? 'pos_komisyonu' : 'eft_masrafi'),
    kesinti_tutar: preferred && preferred.varsayilan_tutar > 0 ? preferred.varsayilan_tutar.toFixed(2) : '',
    kesinti_aciklama: '',
  };
}

function sumFeesForLines(lines: PaymentLineDraft[]): number {
  let total = 0;
  for (const line of lines) {
    for (const fee of line.masraflar || []) {
      const v = parseAmount(fee.kesinti_tutar);
      if (v > 0) total += v;
    }
  }
  return round2(total);
}

export function PaymentLinesEditor({
  expectedTotal,
  lines,
  onChange,
  secenekler,
  disabled,
  subeId,
  projectedBalanceByAccount,
  amountLabel = 'Maaş',
  compact = false,
}: {
  expectedTotal: number;
  lines: PaymentLineDraft[];
  onChange: (next: PaymentLineDraft[]) => void;
  secenekler: FinansOdemeSecenekleri;
  disabled?: boolean;
  subeId?: number | null;
  projectedBalanceByAccount?: Record<number, number>;
  amountLabel?: string;
  compact?: boolean;
}) {
  const fieldPrefix = useId();
  const masrafTurleri = secenekler.masraf_turleri || [];
  const sum = useMemo(
    () => round2(lines.reduce((acc, l) => acc + parseAmount(l.tutar), 0)),
    [lines],
  );
  const feeSum = useMemo(() => sumFeesForLines(lines), [lines]);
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
        const hesap = secenekler.mali_hesaplar.find((h) => h.id === merged.mali_hesap_id);
        if (!supportsBankFee(hesap?.hesap_turu)) {
          merged.masraflar = [];
        }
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
        masraflar: [],
      },
    ]);
  };

  const removeLine = (idx: number) => {
    if (lines.length <= 1) return;
    onChange(lines.filter((_, i) => i !== idx));
  };

  const addFee = (lineIdx: number, hesapTuru?: string, extra = false) => {
    const current = lines[lineIdx]?.masraflar || [];
    const draft = buildDefaultFeeDraft(masrafTurleri, subeId, hesapTuru, extra);
    updateLine(lineIdx, { masraflar: [...current, draft] });
  };

  const updateFee = (lineIdx: number, feeIdx: number, patch: Partial<FeeLineDraft>) => {
    const current = lines[lineIdx]?.masraflar || [];
    const nextFees = current.map((f, idx) => {
      if (idx !== feeIdx) return f;
      const merged = { ...f, ...patch };
      if ('masraf_turu_id' in patch && merged.masraf_turu_id) {
        const found = masrafTurleri.find((m) => m.id === merged.masraf_turu_id);
        if (found) {
          merged.kesinti_turu = found.kesinti_turu;
          if (!merged.kesinti_tutar && found.varsayilan_tutar > 0) {
            merged.kesinti_tutar = found.varsayilan_tutar.toFixed(2);
          }
        }
      }
      if (parseAmount(merged.kesinti_tutar) > 0) {
        saveLastFee(subeId, {
          masraf_turu_id: merged.masraf_turu_id ? Number(merged.masraf_turu_id) : null,
          kesinti_turu: merged.kesinti_turu,
          kesinti_tutar: merged.kesinti_tutar,
          kesinti_aciklama: merged.kesinti_aciklama,
        });
      }
      return merged;
    });
    updateLine(lineIdx, { masraflar: nextFees });
  };

  const removeFee = (lineIdx: number, feeIdx: number) => {
    const current = lines[lineIdx]?.masraflar || [];
    updateLine(lineIdx, { masraflar: current.filter((_, idx) => idx !== feeIdx) });
  };

  return (
    <div className="space-y-3">
      {lines.map((line, idx) => {
        const methods = methodsFor(line.mali_hesap_id);
        const hesap = secenekler.mali_hesaplar.find((item) => item.id === line.mali_hesap_id);
        const canFee = supportsBankFee(hesap?.hesap_turu);
        const fees = line.masraflar || [];
        const lineAmount = parseAmount(line.tutar);
        const lineFeesTotal = round2(fees.reduce((acc, f) => acc + parseAmount(f.kesinti_tutar), 0));
        const projected = hesap
          ? projectedBalanceByAccount?.[hesap.id]
            ?? round2((hesap.bakiye ?? 0) - lineAmount - lineFeesTotal)
          : null;

        return (
          <div
            key={line.key}
            className="prs-finans-card rounded-xl border border-slate-200/90 bg-slate-50/70 p-3 space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className={compact ? (lines.length > 1 ? 'sm:col-span-10 min-w-0' : 'sm:col-span-12 min-w-0') : (lines.length > 1 ? 'sm:col-span-4 min-w-0' : 'sm:col-span-5 min-w-0')}>
                <label htmlFor={`${fieldPrefix}-${line.key}-hesap`} className="prs-finans-label block text-[11px] font-medium text-slate-500 mb-1">
                  Mali Hesap
                </label>
                <PortalSelect
                  id={`${fieldPrefix}-${line.key}-hesap`}
                  ariaLabel="Mali Hesap"
                  fullWidth
                  size="sm"
                  disabled={disabled}
                  value={line.mali_hesap_id}
                  placeholder="Hesap seçin…"
                  onChange={(val) =>
                    updateLine(idx, {
                      mali_hesap_id: val ? Number(val) : '',
                    })
                  }
                  options={[
                    { value: '', label: 'Hesap seçin…' },
                    ...secenekler.mali_hesaplar.map((h) => ({
                      value: h.id,
                      label: `${h.ad} (${HESAP_TURU_ETIKET[h.hesap_turu] || h.hesap_turu})`,
                    })),
                  ]}
                />
              </div>

              {compact && lines.length > 1 && (
                <div className="sm:col-span-2 flex justify-end">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => removeLine(idx)}
                    className="prs-finans-icon-btn h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 transition-colors"
                    title="Satırı kaldır"
                    aria-label={`${idx + 1}. ödeme satırını kaldır`}
                  >
                    ×
                  </button>
                </div>
              )}

              <div className={compact ? 'sm:col-span-7 min-w-0' : 'sm:col-span-4 min-w-0'}>
                <label htmlFor={`${fieldPrefix}-${line.key}-yontem`} className="prs-finans-label block text-[11px] font-medium text-slate-500 mb-1">
                  Ödeme Yöntemi
                </label>
                <PortalSelect
                  id={`${fieldPrefix}-${line.key}-yontem`}
                  ariaLabel="Ödeme Yöntemi"
                  fullWidth
                  size="sm"
                  disabled={disabled || !line.mali_hesap_id}
                  value={line.odeme_yontemi_id}
                  placeholder={line.mali_hesap_id ? 'Yöntem seçin…' : 'Önce hesap seçin'}
                  onChange={(val) =>
                    updateLine(idx, {
                      odeme_yontemi_id: val ? Number(val) : '',
                    })
                  }
                  options={[
                    { value: '', label: line.mali_hesap_id ? 'Yöntem seçin…' : 'Önce hesap seçin' },
                    ...methods.map((y) => ({ value: y.id, label: y.ad })),
                  ]}
                />
              </div>

              <div className={compact ? 'sm:col-span-5 min-w-0' : 'sm:col-span-3 min-w-0'}>
                <label htmlFor={`${fieldPrefix}-${line.key}-tutar`} className="prs-finans-label block text-[11px] font-medium text-slate-500 mb-1">
                  {amountLabel} Tutarı (₺)
                </label>
                <input
                  id={`${fieldPrefix}-${line.key}-tutar`}
                  type="number"
                  step="0.01"
                  min="0.01"
                  disabled={disabled}
                  className="prs-finans-input prs-finans-num w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-[13px] text-right font-mono tabular-nums text-slate-900 outline-none focus:border-[#0061a6] focus:ring-2 focus:ring-[#0061a6]/15 disabled:bg-slate-100"
                  value={line.tutar}
                  onChange={(e) => updateLine(idx, { tutar: e.target.value })}
                  placeholder="0.00"
                />
              </div>

              {!compact && lines.length > 1 && (
                <div className="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => removeLine(idx)}
                    className="prs-finans-icon-btn h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 transition-colors"
                    title="Satırı kaldır"
                    aria-label={`${idx + 1}. ödeme satırını kaldır`}
                  >
                    ×
                  </button>
                </div>
              )}
            </div>

            {hesap && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[12px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="prs-finans-chip inline-flex items-center gap-1.5 rounded-md bg-white border border-slate-200 px-2 py-0.5 text-slate-600">
                    <span className="prs-finans-muted text-slate-400">Mevcut bakiye:</span>
                    <span className={`font-mono font-semibold tabular-nums ${(hesap.bakiye ?? 0) < 0 ? 'text-rose-600' : 'prs-finans-strong text-slate-800'}`}>
                      {fmtTL(hesap.bakiye ?? 0)}
                    </span>
                  </span>
                  {projected !== null && (lineAmount > 0 || lineFeesTotal > 0) && (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 border font-mono tabular-nums ${
                        projected < 0
                          ? 'bg-rose-50 border-rose-200 text-rose-700'
                          : 'bg-emerald-50/70 border-emerald-200 text-emerald-700'
                      }`}
                    >
                      <span className="font-sans text-[11px] opacity-80">Sonrası:</span>
                      <span className="font-semibold">{fmtTL(projected)}</span>
                    </span>
                  )}
                </div>

                {canFee && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => addFee(idx, hesap.hesap_turu, fees.length > 0)}
                    className="prs-finans-link inline-flex items-center gap-1 min-h-[28px] px-1.5 rounded border-0 bg-transparent text-[12px] font-semibold text-[#0061a6] hover:text-[#004a80] cursor-pointer disabled:opacity-50"
                  >
                    + {fees.length === 0 ? 'Havale/EFT veya masraf ekle' : 'Ekstra masraf ekle'}
                  </button>
                )}
              </div>
            )}

            {canFee && fees.length > 0 && (
              <div className="mt-2 pt-2.5 border-t border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                  <span>Banka / Ekstra İşlem Masrafları (Bordroya yansımaz, Banka Giderleri olarak düşer)</span>
                </div>
                {fees.map((fee, fIdx) => (
                  <div
                    key={fee.key}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white rounded-lg border border-amber-200/80 p-2"
                  >
                    <div className="sm:col-span-4 min-w-0">
                      <PortalSelect
                        ariaLabel={`${idx + 1}. ödeme satırı ${fIdx + 1}. masraf türü`}
                        fullWidth
                        size="sm"
                        disabled={disabled}
                        value={fee.masraf_turu_id}
                        placeholder="Masraf türü seçin…"
                        onChange={(val) =>
                          updateFee(idx, fIdx, {
                            masraf_turu_id: val ? Number(val) : '',
                          })
                        }
                        options={[
                          { value: '', label: 'Masraf türü seçin…' },
                          ...masrafTurleri.map((m) => ({ value: m.id, label: m.ad })),
                        ]}
                      />
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      disabled={disabled}
                      aria-label={`${idx + 1}. ödeme satırı ${fIdx + 1}. masraf tutarı`}
                      className="sm:col-span-3 h-8 px-2.5 rounded-md border border-slate-200 bg-white text-[12px] text-right font-mono tabular-nums text-slate-900 outline-none focus:border-indigo-500"
                      value={fee.kesinti_tutar}
                      onChange={(e) =>
                        updateFee(idx, fIdx, { kesinti_tutar: e.target.value })
                      }
                      placeholder="Masraf (₺)"
                    />
                    <input
                      type="text"
                      disabled={disabled}
                      aria-label={`${idx + 1}. ödeme satırı ${fIdx + 1}. masraf açıklaması`}
                      className="sm:col-span-4 h-8 px-2.5 rounded-md border border-slate-200 bg-white text-[12px] text-slate-700 outline-none focus:border-indigo-500"
                      value={fee.kesinti_aciklama}
                      onChange={(e) =>
                        updateFee(idx, fIdx, { kesinti_aciklama: e.target.value })
                      }
                      placeholder="Açıklama (isteğe bağlı)"
                    />
                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => removeFee(idx, fIdx)}
                        className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                        title="Masrafı kaldır"
                        aria-label={`${idx + 1}. ödeme satırı ${fIdx + 1}. masrafı kaldır`}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[12px]">
        <button
          type="button"
          disabled={disabled}
          onClick={addLine}
          className="prs-finans-link inline-flex items-center gap-1 min-h-[28px] px-1.5 rounded border-0 bg-transparent text-[#0061a6] hover:text-[#004a80] font-semibold cursor-pointer disabled:opacity-50"
        >
          + Parçalı ödeme için hesap ekle
        </button>
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          <span className="text-slate-500">{amountLabel}: {fmtTL(sum)}</span>
          {feeSum > 0 && (
            <span className="text-amber-700 font-medium">Masraf: +{fmtTL(feeSum)}</span>
          )}
          <span
            className={
              Math.abs(kalan) < 0.005
                ? 'text-emerald-600 font-semibold'
                : 'text-rose-600 font-semibold'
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
  if (!lines.length) {
    return { ok: false, error: 'En az bir ödeme satırı girilmelidir.' };
  }
  const payload: FinansOdemeSatiri[] = [];
  let sum = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    if (!l.mali_hesap_id) {
      return { ok: false, error: `${i + 1}. satırda mali hesap seçilmelidir.` };
    }
    if (!l.odeme_yontemi_id) {
      return { ok: false, error: `${i + 1}. satırda ödeme yöntemi seçilmelidir.` };
    }
    const amt = parseAmount(l.tutar);
    if (amt <= 0) {
      return { ok: false, error: `${i + 1}. satır tutarı 0'dan büyük olmalıdır.` };
    }

    const masraflarPayload: FinansIslemMasrafiPayload[] = [];
    for (let j = 0; j < (l.masraflar || []).length; j += 1) {
      const f = l.masraflar![j];
      const fAmt = parseAmount(f.kesinti_tutar);
      if (fAmt < 0) {
        return { ok: false, error: `${i + 1}. satır ${j + 1}. masraf tutarı negatif olamaz.` };
      }
      if (fAmt === 0) continue;
      if (!f.masraf_turu_id && !f.kesinti_turu) {
        return { ok: false, error: `${i + 1}. satır ${j + 1}. masraf için tür seçilmelidir.` };
      }
      masraflarPayload.push({
        masraf_turu_id: f.masraf_turu_id ? Number(f.masraf_turu_id) : null,
        kesinti_turu: f.kesinti_turu || undefined,
        kesinti_tutar: fAmt.toFixed(2),
        kesinti_aciklama: f.kesinti_aciklama.trim() || undefined,
      });
    }

    sum = round2(sum + amt);
    payload.push({
      mali_hesap_id: Number(l.mali_hesap_id),
      odeme_yontemi_id: Number(l.odeme_yontemi_id),
      tutar: amt.toFixed(2),
      ...(masraflarPayload.length > 0 ? { masraflar: masraflarPayload } : {}),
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
}: {
  open: boolean;
  hakedisler: Hakedis[];
  subeId?: number | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const modalFieldId = useId();
  const [ibanDialogOpen, setIbanDialogOpen] = useState(false);
  const [loadingOpts, setLoadingOpts] = useState(false);
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const [secenekler, setSecenekler] = useState<FinansOdemeSecenekleri | null>(null);
  const [odemeTarihi, setOdemeTarihi] = useState(dayjs().format('YYYY-MM-DD'));
  const [kategoriId, setKategoriId] = useState<number | ''>('');
  const [bulkHesapId, setBulkHesapId] = useState<number | ''>('');
  const [bulkYontemId, setBulkYontemId] = useState<number | ''>('');
  const [bulkFeeEnabled, setBulkFeeEnabled] = useState(false);
  const [bulkFees, setBulkFees] = useState<FeeLineDraft[]>([]);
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
    const request = new AbortController();
    setError(null);
    setIbanDialogOpen(false);
    setSecenekler(null);
    setSkipFinans(false);
    setSkipNedeni('');
    setBulkFeeEnabled(false);
    setBulkFees([]);
    setOdemeTarihi(dayjs().format('YYYY-MM-DD'));
    setLoadingOpts(true);

    fetchFinansOdemeSecenekleri(request.signal)
      .then((res) => {
        if (request.signal.aborted) return;
        const data = res.success && res.data ? res.data : null;
        if (!data) {
          setSecenekler(null);
          setError(res.error || 'Finans ödeme seçenekleri yüklenemedi.');
          return;
        }
        const activeAccounts = data.mali_hesaplar.filter((h) => h.aktif_mi !== false && !h.silindi_mi);
        const activeAccountIds = new Set(activeAccounts.map((h) => h.id));
        const activeMethods = data.odeme_yontemleri.filter((y) => !y.mali_hesap_id || activeAccountIds.has(y.mali_hesap_id));
        const cleanData: FinansOdemeSecenekleri = {
          ...data,
          mali_hesaplar: activeAccounts,
          odeme_yontemleri: activeMethods,
        };
        setSecenekler(cleanData);

        const saved = readDefaults(subeId);
        const validKat =
          cleanData.gider_kategorileri.find((k) => k.id === saved.kategoriId)?.id ??
          cleanData.gider_kategorileri.find((k) => k.ad.toLowerCase().includes('maaş'))?.id ??
          cleanData.gider_kategorileri[0]?.id ??
          '';
        const validHesap =
          activeAccounts.find((h) => h.id === saved.hesapId)?.id ??
          activeAccounts[0]?.id ??
          '';
        const methods = validHesap
          ? activeMethods.filter((y) => y.mali_hesap_id === validHesap)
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
                masraflar: [],
              },
            ];
          }
        }
        setLinesByHakedis(initial);
      })
      .catch(() => {
        if (!request.signal.aborted) setError('Finans ödeme seçenekleri yüklenirken bağlantı hatası oluştu.');
      })
      .finally(() => {
        if (!request.signal.aborted) setLoadingOpts(false);
      });

    return () => {
      request.abort();
    };
  }, [open, hakedisler, subeId, optionsAttempt]);

  const modelA = Boolean(secenekler?.model_a_enabled);
  const canPayFinance = Boolean(secenekler?.finans_write || secenekler?.finans_manage);
  const canSkipFinance = Boolean(secenekler?.finans_manage);
  const masrafTurleri = secenekler?.masraf_turleri || [];

  const bulkMethods = useMemo(() => {
    if (!secenekler || !bulkHesapId) return [];
    return secenekler.odeme_yontemleri.filter((y) => y.mali_hesap_id === bulkHesapId);
  }, [secenekler, bulkHesapId]);

  const bulkHesap = useMemo(
    () => secenekler?.mali_hesaplar.find((h) => h.id === bulkHesapId) || null,
    [secenekler, bulkHesapId],
  );
  const bulkSupportsFee = supportsBankFee(bulkHesap?.hesap_turu);

  const toggleBulkFee = (enabled: boolean) => {
    setBulkFeeEnabled(enabled);
    if (enabled && bulkFees.length === 0) {
      setBulkFees([buildDefaultFeeDraft(masrafTurleri, subeId, bulkHesap?.hesap_turu, false)]);
    }
    if (!enabled) {
      setBulkFees([]);
    }
  };

  const updateBulkFee = (fIdx: number, patch: Partial<FeeLineDraft>) => {
    setBulkFees((prev) =>
      prev.map((f, idx) => {
        if (idx !== fIdx) return f;
        const merged = { ...f, ...patch };
        if ('masraf_turu_id' in patch && merged.masraf_turu_id) {
          const found = masrafTurleri.find((m) => m.id === merged.masraf_turu_id);
          if (found) {
            merged.kesinti_turu = found.kesinti_turu;
            if (!merged.kesinti_tutar && found.varsayilan_tutar > 0) {
              merged.kesinti_tutar = found.varsayilan_tutar.toFixed(2);
            }
          }
        }
        if (parseAmount(merged.kesinti_tutar) > 0) {
          saveLastFee(subeId, {
            masraf_turu_id: merged.masraf_turu_id ? Number(merged.masraf_turu_id) : null,
            kesinti_turu: merged.kesinti_turu,
            kesinti_tutar: merged.kesinti_tutar,
            kesinti_aciklama: merged.kesinti_aciklama,
          });
        }
        return merged;
      }),
    );
  };

  const applyBulkToAll = () => {
    if (!bulkHesapId || !bulkYontemId) return;
    const validBulkFees = bulkSupportsFee && bulkFeeEnabled
      ? bulkFees.filter((f) => parseAmount(f.kesinti_tutar) > 0)
      : [];
    const next: Record<number, PaymentLineDraft[]> = {};
    for (const h of pozitifHakedisler) {
      next[h.id] = [
        {
          key: nextKey(),
          mali_hesap_id: bulkHesapId,
          odeme_yontemi_id: bulkYontemId,
          tutar: round2(h.net_hakedis).toFixed(2),
          masraflar: validBulkFees.map((f) => ({ ...f, key: nextFeeKey() })),
        },
      ];
    }
    setLinesByHakedis(next);
  };

  const ozet = useMemo(() => {
    let toplamNet = 0;
    let toplamMasraf = 0;
    const cikisByHesap: Record<number, number> = {};

    for (const h of pozitifHakedisler) {
      toplamNet = round2(toplamNet + round2(h.net_hakedis));
      const lines = linesByHakedis[h.id] || [];
      for (const l of lines) {
        const amt = parseAmount(l.tutar);
        const fees = round2((l.masraflar || []).reduce((acc, f) => acc + parseAmount(f.kesinti_tutar), 0));
        toplamMasraf = round2(toplamMasraf + fees);
        if (l.mali_hesap_id) {
          const hid = Number(l.mali_hesap_id);
          cikisByHesap[hid] = round2((cikisByHesap[hid] || 0) + amt + fees);
        }
      }
    }

    const hesapEtkileri = Object.entries(cikisByHesap)
      .map(([hidStr, cikis]) => {
        const h = secenekler?.mali_hesaplar.find((item) => item.id === Number(hidStr));
        if (!h) return null;
        return {
          id: h.id,
          ad: h.ad,
          mevcut: round2(h.bakiye ?? 0),
          cikis: round2(cikis),
          sonrasi: round2((h.bakiye ?? 0) - cikis),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    return {
      toplamNet,
      toplamMasraf,
      toplamCikis: round2(toplamNet + toplamMasraf),
      hesapEtkileri,
    };
  }, [pozitifHakedisler, linesByHakedis, secenekler]);

  const handleSubmit = async () => {
    if (submitting) return;
    if (!odemeTarihi) {
      setError('Ödeme tarihi zorunludur.');
      return;
    }
    setError(null);

    if (!modelA) {
      setSubmitting(true);
      try {
        if (hakedisler.length === 1) {
          const res = await odendiHakedis(hakedisler[0].id, odemeTarihi);
          if (!res.success) {
            setError(res.error || 'Ödeme kaydedilemedi.');
            return;
          }
          onSuccess('Ödendi olarak işaretlendi.');
        } else {
          const res = await topluOdendi(
            hakedisler.map((h) => h.id),
            odemeTarihi,
          );
          if (!res.success) {
            setError(res.error || 'Toplu ödeme kaydedilemedi.');
            return;
          }
          onSuccess(`${res.data?.odenen ?? hakedisler.length} hakediş ödendi olarak işaretlendi.`);
        }
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Ödeme kaydedilemedi.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (pozitifHakedisler.length > 0) {
      if (skipFinans) {
        if (!canSkipFinance) {
          setError('Finans kaydı olmadan kapatmak için finans.manage yetkisi gerekir.');
          return;
        }
        if (skipNedeni.trim().length < 3) {
          setError('Finans kaydı olmadan kapatmak için gerekçe yazılmalıdır.');
          return;
        }
      } else {
        if (!canPayFinance) {
          setError('Finans bakiyesinden maaş ödemesi yapmak için finans.write yetkisi gerekir.');
          return;
        }
        if (!kategoriId) {
          setError('Gider kategorisi seçilmelidir.');
          return;
        }
      }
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
      for (const line of checked.payload) {
        const firstFee = line.masraflar?.[0];
        if (firstFee && parseAmount(firstFee.kesinti_tutar) > 0) {
          saveLastFee(subeId, {
            masraf_turu_id: firstFee.masraf_turu_id ?? null,
            kesinti_turu: firstFee.kesinti_turu,
            kesinti_tutar: firstFee.kesinti_tutar,
            kesinti_aciklama: firstFee.kesinti_aciklama,
          });
        }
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
            : ozet.toplamMasraf > 0
              ? `Bordro ödendi; ${fmtTL(ozet.toplamNet)} maaş ve ${fmtTL(ozet.toplamMasraf)} masraf hesaptan düşüldü.`
              : 'Bordro ödendi ve seçilen mali hesaptan düşüldü.',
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
            : ozet.toplamMasraf > 0
              ? `${count} bordro ödendi; ${fmtTL(ozet.toplamNet)} maaş ve ${fmtTL(ozet.toplamMasraf)} masraf hesaplardan düşüldü.`
              : `${count} bordro ödendi ve mali hesaplardan düşüldü.`,
        );
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ödeme kaydedilemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  const primaryPeriod = hakedisler[0]
    ? `${AY_ADLARI[hakedisler[0].ay] || hakedisler[0].ay} ${hakedisler[0].yil}`
    : '';

  return (
    <Modal
      title={
        <div className="pr-6">
          <div className="text-[16px] font-semibold text-slate-900">
            {hakedisler.length === 1
              ? `Bordro Ödemesi — ${hakedisler[0].personel_ad}`
              : `Toplu Bordro Ödemesi (${hakedisler.length} personel)`}
          </div>
          {primaryPeriod && (
            <div className="text-[12px] font-normal text-slate-500 mt-0.5">
              {primaryPeriod} dönemi · {modelA && !skipFinans ? 'Seçilen mali hesaplardan anlık bakiye düşülür' : 'Finans çıkışı olmadan kapatma'}
            </div>
          )}
        </div>
      }
      open={open}
      width={modelA ? 860 : 460}
      centered
      confirmLoading={submitting}
      okText={
        modelA && !skipFinans && pozitifHakedisler.length > 0
          ? `Öde ve Bakiyeden Düş (${fmtTL(ozet.toplamCikis)})`
          : 'Ödendi Olarak İşaretle'
      }
      cancelText="Vazgeç"
      onCancel={() => {
        if (!submitting) onClose();
      }}
      onOk={handleSubmit}
      okButtonProps={{
        disabled:
          submitting ||
          !odemeTarihi ||
          loadingOpts ||
          !secenekler ||
          (modelA && pozitifHakedisler.length > 0 && !skipFinans && (!canPayFinance || secenekler.mali_hesaplar.length === 0)),
      }}
      destroyOnHidden
      maskClosable={false}
      keyboard={!submitting && !ibanDialogOpen}
      closable={!submitting}
      styles={{ body: { maxHeight: '65dvh', overflowY: 'auto' } }}
    >
      {loadingOpts ? (
        <div className="py-12 text-center text-[13px] text-slate-500">
          Mali hesaplar ve masraf türleri yükleniyor…
        </div>
      ) : (
        <div className="space-y-4 pt-2">
          {error && <Alert type="error" showIcon message={error} action={!secenekler && (
            <Button onClick={() => setOptionsAttempt((n) => n + 1)}>Tekrar dene</Button>
          )} />}
          {hakedisler.length === 1 && hakedisler[0].personel_iban && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-sm font-medium text-slate-800">Alıcı</p>
              <BordroIbanLine iban={hakedisler[0].personel_iban} sahibi={hakedisler[0].personel_iban_sahibi} onDialogChange={setIbanDialogOpen} />
            </div>
          )}

          {modelA && pozitifHakedisler.length > 0 && !skipFinans && secenekler && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-white border border-slate-200/80 px-3 py-2">
                  <div className="text-[11px] font-medium text-slate-500">Ödenecek Net Maaş</div>
                  <div className="text-[16px] font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {fmtTL(ozet.toplamNet)}
                  </div>
                </div>
                <div className="rounded-xl bg-white border border-slate-200/80 px-3 py-2">
                  <div className="text-[11px] font-medium text-slate-500">Banka / Ekstra Masraf</div>
                  <div className="text-[16px] font-bold font-mono tabular-nums text-amber-700 mt-0.5">
                    {fmtTL(ozet.toplamMasraf)}
                  </div>
                </div>
                <div className="rounded-xl bg-indigo-50/70 border border-indigo-200/80 px-3 py-2">
                  <div className="text-[11px] font-medium text-indigo-700">Finansa Yansıyacak Toplam</div>
                  <div className="text-[16px] font-bold font-mono tabular-nums text-indigo-900 mt-0.5">
                    {fmtTL(ozet.toplamCikis)}
                  </div>
                </div>
              </div>

              {ozet.hesapEtkileri.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {ozet.hesapEtkileri.map((e) => (
                    <div
                      key={e.id}
                      className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[12px] ${
                        e.sonrasi < 0
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <span className="font-semibold">{e.ad}</span>
                      <span className="font-mono tabular-nums text-slate-500">{fmtTL(e.mevcut)}</span>
                      <span className="text-slate-400">→</span>
                      <span className={`font-mono font-semibold tabular-nums ${e.sonrasi < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {fmtTL(e.sonrasi)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${modalFieldId}-tarih`} className="block text-[12px] font-medium text-slate-600 mb-1">
                Ödeme Tarihi
              </label>
              <AppDatePicker
                id={`${modalFieldId}-tarih`}
                ariaLabel="Ödeme Tarihi"
                value={odemeTarihi}
                onChange={(iso) => setOdemeTarihi(iso || '')}
                allowClear={false}
                disableFuture
                className="w-full"
              />
            </div>

            {modelA && pozitifHakedisler.length > 0 && !skipFinans && secenekler && (
              <div>
                <label htmlFor={`${modalFieldId}-kategori`} className="block text-[12px] font-medium text-slate-600 mb-1">
                  Gider Kategorisi
                </label>
                <PortalSelect
                  id={`${modalFieldId}-kategori`}
                  ariaLabel="Gider Kategorisi"
                  fullWidth
                  size="sm"
                  value={kategoriId}
                  placeholder="Kategori seçin…"
                  onChange={(val) => setKategoriId(val ? Number(val) : '')}
                  options={[
                    { value: '', label: 'Kategori seçin…' },
                    ...secenekler.gider_kategorileri.map((k) => ({ value: k.id, label: k.ad })),
                  ]}
                />
              </div>
            )}
          </div>

          {modelA && pozitifHakedisler.length > 0 && !skipFinans && secenekler && secenekler.mali_hesaplar.length === 0 && (
            <Alert
              type="warning"
              showIcon
              message="Ödeme yapılabilecek aktif mali hesap bulunamadı. Pasif hesaplar listede gösterilmez; Finans › Mali Hesaplar bölümünden aktif hesap tanımlayın."
            />
          )}

          {!modelA && (
            <p className="text-[13px] text-slate-500">
              {hakedisler.length} bordro ödendi olarak işaretlenecektir. Bu işlem banka/kasa hareketi oluşturmaz.
            </p>
          )}

          {modelA && pozitifHakedisler.length > 0 && !canPayFinance && !skipFinans && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[12px]">
              Finans bakiyesinden maaş ödemesi yapmak için <b>finans.write</b> yetkisi gerekir.
            </div>
          )}

          {modelA && pozitifHakedisler.length > 1 && !skipFinans && secenekler && canPayFinance && (
            <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-semibold text-indigo-950">
                    Tümüne Hızlı Hesap &amp; Masraf Uygula
                  </div>
                  <div className="text-[11px] text-indigo-700/80">
                    Seçtiğiniz hesap, yöntem ve varsa masraf tek tıkla {pozitifHakedisler.length} personele uygulanır.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!bulkHesapId || !bulkYontemId}
                  onClick={applyBulkToAll}
                  className="px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-[12px] font-semibold hover:bg-indigo-700 disabled:opacity-40 transition-colors"
                >
                  Tümüne Uygula ({pozitifHakedisler.length})
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <PortalSelect
                  ariaLabel="Toplu mali hesap"
                  fullWidth
                  size="sm"
                  value={bulkHesapId}
                  placeholder="Mali hesap seçin…"
                  onChange={(val) => {
                    const hid = val ? Number(val) : '';
                    setBulkHesapId(hid);
                    const ms = hid
                      ? secenekler.odeme_yontemleri.filter((y) => y.mali_hesap_id === hid)
                      : [];
                    setBulkYontemId(ms.length === 1 ? ms[0].id : '');
                    const hObj = secenekler.mali_hesaplar.find((item) => item.id === hid);
                    if (!supportsBankFee(hObj?.hesap_turu)) {
                      setBulkFeeEnabled(false);
                      setBulkFees([]);
                    }
                  }}
                  options={[
                    { value: '', label: 'Mali hesap seçin…' },
                    ...secenekler.mali_hesaplar.map((h) => ({
                      value: h.id,
                      label: `${h.ad} (${HESAP_TURU_ETIKET[h.hesap_turu] || h.hesap_turu})`,
                    })),
                  ]}
                />
                <PortalSelect
                  ariaLabel="Toplu ödeme yöntemi"
                  fullWidth
                  size="sm"
                  disabled={!bulkHesapId}
                  value={bulkYontemId}
                  placeholder="Ödeme yöntemi…"
                  onChange={(val) => setBulkYontemId(val ? Number(val) : '')}
                  options={[
                    { value: '', label: 'Ödeme yöntemi…' },
                    ...bulkMethods.map((y) => ({ value: y.id, label: y.ad })),
                  ]}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                {bulkHesap ? (
                  <span className="text-slate-700">
                    Mevcut bakiye:{' '}
                    <strong className={`font-mono tabular-nums ${(bulkHesap.bakiye ?? 0) < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                      {fmtTL(bulkHesap.bakiye ?? 0)}
                    </strong>
                  </span>
                ) : (
                  <span />
                )}

                {bulkSupportsFee && (
                  <label className="inline-flex items-center gap-2 text-indigo-900 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      className="rounded border-indigo-300"
                      checked={bulkFeeEnabled}
                      onChange={(e) => toggleBulkFee(e.target.checked)}
                    />
                    <span>Kişi başı Havale/EFT veya ekstra masraf ekle</span>
                  </label>
                )}
              </div>

              {bulkSupportsFee && bulkFeeEnabled && (
                <div className="space-y-2 pt-1">
                  {bulkFees.map((fee, fIdx) => (
                    <div
                      key={fee.key}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white rounded-lg border border-indigo-200/80 p-2"
                    >
                      <div className="sm:col-span-4 min-w-0">
                        <PortalSelect
                          ariaLabel={`Toplu ${fIdx + 1}. masraf türü`}
                          fullWidth
                          size="sm"
                          value={fee.masraf_turu_id}
                          placeholder="Masraf türü…"
                          onChange={(val) =>
                            updateBulkFee(fIdx, {
                              masraf_turu_id: val ? Number(val) : '',
                            })
                          }
                          options={[
                            { value: '', label: 'Masraf türü…' },
                            ...masrafTurleri.map((m) => ({ value: m.id, label: m.ad })),
                          ]}
                        />
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        aria-label={`Toplu ${fIdx + 1}. masraf tutarı`}
                        className="sm:col-span-3 h-8 px-2.5 rounded-md border border-slate-200 text-[12px] text-right font-mono tabular-nums"
                        value={fee.kesinti_tutar}
                        onChange={(e) => updateBulkFee(fIdx, { kesinti_tutar: e.target.value })}
                        placeholder="Tutar (₺)"
                      />
                      <input
                        type="text"
                        aria-label={`Toplu ${fIdx + 1}. masraf açıklaması`}
                        className="sm:col-span-4 h-8 px-2.5 rounded-md border border-slate-200 text-[12px]"
                        value={fee.kesinti_aciklama}
                        onChange={(e) => updateBulkFee(fIdx, { kesinti_aciklama: e.target.value })}
                        placeholder="Açıklama (isteğe bağlı)"
                      />
                      <div className="sm:col-span-1 flex justify-end">
                        <button
                          type="button"
                          aria-label={`Toplu ${fIdx + 1}. masrafı kaldır`}
                          onClick={() => {
                            const next = bulkFees.filter((_, idx) => idx !== fIdx);
                            setBulkFees(next);
                            if (next.length === 0) setBulkFeeEnabled(false);
                          }}
                          className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setBulkFees((prev) => [
                        ...prev,
                        buildDefaultFeeDraft(masrafTurleri, subeId, bulkHesap?.hesap_turu, true),
                      ])
                    }
                    className="text-[12px] font-medium text-indigo-700 hover:text-indigo-900"
                  >
                    + Ekstra masraf satırı ekle
                  </button>
                </div>
              )}
            </div>
          )}

          {modelA && pozitifHakedisler.length > 0 && !skipFinans && secenekler && canPayFinance && (
            <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
              {pozitifHakedisler.map((h) => {
                const personLines = linesByHakedis[h.id] || [];
                const personFee = sumFeesForLines(personLines);
                return (
                  <div
                    key={h.id}
                    className="p-3.5 rounded-2xl border border-slate-200 bg-white space-y-3 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-indigo-50 text-indigo-700 font-semibold text-[12px] flex items-center justify-center">
                          {h.personel_ad
                            .split(' ')
                            .slice(0, 2)
                            .map((s) => s[0])
                            .join('')
                            .toUpperCase()}
                        </div>
                        <div>
                          <div className="text-[13px] font-semibold text-slate-900">
                            {h.personel_ad}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {AY_ADLARI[h.ay] || h.ay} {h.yil}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {personFee > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-mono tabular-nums font-medium">
                            +{fmtTL(personFee)} masraf
                          </span>
                        )}
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[13px] font-mono tabular-nums font-bold">
                          Net: {fmtTL(h.net_hakedis)}
                        </span>
                      </div>
                    </div>

                    <PaymentLinesEditor
                      expectedTotal={round2(h.net_hakedis)}
                      lines={personLines}
                      onChange={(next) =>
                        setLinesByHakedis((prev) => ({ ...prev, [h.id]: next }))
                      }
                      secenekler={secenekler}
                      disabled={submitting}
                      subeId={subeId}
                      projectedBalanceByAccount={Object.fromEntries(
                        ozet.hesapEtkileri.map((e) => [e.id, e.sonrasi]),
                      )}
                    />
                  </div>
                );
              })}
            </div>
          )}

          {modelA && sifirHakedisler.length > 0 && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 text-[12px]">
              Net tutarı 0 veya altında olan {sifirHakedisler.length} bordro finans çıkışı oluşturulmadan kapatılacaktır.
            </div>
          )}

          {modelA && pozitifHakedisler.length > 0 && canSkipFinance && (
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <label className="inline-flex items-center gap-2 text-[12px] text-slate-500 cursor-pointer">
                <input
                  type="checkbox"
                  className="rounded border-slate-300"
                  checked={skipFinans}
                  onChange={(e) => setSkipFinans(e.target.checked)}
                />
                <span>İstisna: Finans kaydı oluşturmadan yalnızca bordroyu kapat (denetim kaydı tutulur)</span>
              </label>
              {skipFinans && (
                <input
                  type="text"
                  aria-label="Finans kaydı olmadan kapatma gerekçesi"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 text-[13px]"
                  value={skipNedeni}
                  onChange={(e) => setSkipNedeni(e.target.value)}
                  placeholder="Gerekçe yazın (zorunlu)…"
                />
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
