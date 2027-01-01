import type { Hakedis } from '../types';
import styles from './bordro.module.css';

export const fmtPara = (n: number) =>
  new Intl.NumberFormat('tr-TR', {
    style: 'currency', currency: 'TRY', minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(n || 0);

export const fmtKurus = (n: number) =>
  new Intl.NumberFormat('tr-TR', {
    style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(n || 0);

export const AY_KISA: Record<number, string> = {
  1: 'Oca', 2: 'Şub', 3: 'Mar', 4: 'Nis', 5: 'May', 6: 'Haz',
  7: 'Tem', 8: 'Ağu', 9: 'Eyl', 10: 'Eki', 11: 'Kas', 12: 'Ara',
};

/** Sayfa genelinde tek terim: taslak bordro "Hazırlıkta" olarak gösterilir (sistem kodu HESAPLANDI). */
export const DURUM_AD: Record<string, string> = {
  HESAPLANDI: 'Hazırlıkta',
  ONAYLANDI: 'Onaylandı',
  ODENDI: 'Ödendi',
  IPTAL: 'İptal',
};

export function durumSinif(durum: string) {
  if (durum === 'HESAPLANDI') return styles.d_HESAPLANDI;
  if (durum === 'ONAYLANDI') return styles.d_ONAYLANDI;
  if (durum === 'ODENDI') return styles.d_ODENDI;
  if (durum === 'IPTAL') return styles.d_IPTAL;
  return '';
}

export function addMonths(year: number, month: number, delta: number) {
  const index = year * 12 + (month - 1) + delta;
  return { yil: Math.floor(index / 12), ay: (index % 12) + 1 };
}

export function avansPlani(tutar: number, yil: number, ay: number, taksit: number) {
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

export function errMsg(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

export function parseMoneyInput(value: string): number {
  const normalized = value.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(?:\.\d{0,2})?$/.test(normalized)) return 0;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

export function newAvansGroupId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

export function eklerToplam(h: Hakedis) {
  return h.prim + h.fazla_mesai + h.ek_odeme + (h.ozel_ders_hakedis_toplam || 0);
}
