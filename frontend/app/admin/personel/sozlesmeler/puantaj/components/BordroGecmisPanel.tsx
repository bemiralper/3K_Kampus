'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { fetchHakedisGecmis } from '../../services/api';
import type { BordroIslemKaydi } from '../../types';
import { fmtKurus } from '../bordro-utils';
import s from '../maas-bordrosu.module.css';

const MONEY_FIELDS = new Set([
  'sabit_maas', 'ders_basi_ucret', 'ders_ucreti_toplam', 'ozel_ders_hakedis_toplam', 'prim',
  'fazla_mesai', 'ek_odeme', 'avans', 'kesintiler', 'brut_toplam', 'net_hakedis',
]);
const DURUM_AD: Record<string, string> = {
  HESAPLANDI: 'Hazırlıkta', ONAYLANDI: 'Onaylandı', ODENDI: 'Ödendi', IPTAL: 'İptal',
};

function fmtValue(alan: string, value: string | null) {
  if (value === null || value === undefined || value === '') return '—';
  if (MONEY_FIELDS.has(alan)) {
    const n = Number(value);
    return Number.isFinite(n) ? fmtKurus(n) : value;
  }
  if (alan === 'durum') return DURUM_AD[value] || value;
  if (alan === 'odeme_tarihi') return value.split('-').reverse().join('.');
  if (alan === 'toplam_ders_saati') return `${Number(value).toLocaleString('tr-TR')} ders`;
  return value;
}

function fmtWhen(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
}

/** Bordronun hesap, düzeltme, onay ve ödeme geçmişi. `refreshKey` değiştikçe yeniden yüklenir. */
export default function BordroGecmisPanel({
  hakedisId,
  refreshKey,
  limit,
  compact = false,
}: {
  hakedisId: number;
  refreshKey?: string | number | null;
  limit?: number;
  compact?: boolean;
}) {
  const [rows, setRows] = useState<BordroIslemKaydi[] | null>(null);
  const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setError('');
    try {
      const res = await fetchHakedisGecmis(hakedisId);
      if (my !== seq.current) return;
      if (!res.success || !res.data) throw new Error(res.error || 'İşlem geçmişi yüklenemedi.');
      setRows(res.data);
    } catch (err) {
      if (my === seq.current) setError(err instanceof Error ? err.message : 'İşlem geçmişi yüklenemedi.');
    }
  }, [hakedisId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const visible = rows ? (limit && !showAll ? rows.slice(0, limit) : rows) : [];

  return (
    <div className={s.history} data-compact={compact}>
      <div className={s.historyHead}>
        <span><History size={14} aria-hidden /> İşlem geçmişi</span>
        {rows && rows.length > 0 && <small>{rows.length} kayıt</small>}
      </div>
      {error ? (
        <div className={s.inlineError} role="alert">
          <span>{error}</span>
          <button type="button" className={s.linkBtn} onClick={() => void load()}>
            <RefreshCw size={12} aria-hidden /> Tekrar dene
          </button>
        </div>
      ) : rows === null ? (
        <div className={s.historySkeleton} aria-busy="true" aria-label="İşlem geçmişi yükleniyor">
          <span /><span /><span />
        </div>
      ) : rows.length === 0 ? (
        <p className={s.mutedText}>Bu bordro için henüz kayıtlı işlem yok. Bundan sonraki her hesap ve düzeltme burada görünür.</p>
      ) : (
        <ol className={s.historyList}>
          {visible.map((r) => (
            <li key={r.id} data-islem={r.islem}>
              <span className={s.historyDot} aria-hidden />
              <div className={s.historyBody}>
                <div className={s.historyLine}>
                  <b>{r.islem_display}</b>
                  {r.net_once !== null && r.net_sonra !== null && r.net_once !== r.net_sonra && (
                    <span className={s.historyNet}>Net {fmtKurus(r.net_once)} → {fmtKurus(r.net_sonra)}</span>
                  )}
                </div>
                <small className={s.historyMeta}>{fmtWhen(r.tarih)} · {r.kullanici}</small>
                {r.aciklama && <p className={s.historyNote}>{r.aciklama}</p>}
                {!compact && r.degisiklikler.length > 0 && (
                  <ul className={s.historyDiff}>
                    {r.degisiklikler
                      .filter((d) => d.alan !== 'net_hakedis' && d.alan !== 'brut_toplam')
                      .map((d) => (
                        <li key={d.alan}>
                          <span>{d.etiket}</span>
                          <span><s>{fmtValue(d.alan, d.eski)}</s> → <b>{fmtValue(d.alan, d.yeni)}</b></span>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {rows && limit && rows.length > limit && (
        <button type="button" className={s.linkBtn} onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Daha az göster' : `Tüm geçmiş (${rows.length})`}
        </button>
      )}
    </div>
  );
}
