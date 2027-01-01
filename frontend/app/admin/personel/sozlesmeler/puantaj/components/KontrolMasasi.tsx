'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  AlertOctagon, AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, Eye, EyeOff, Info, RefreshCw, ShieldCheck,
} from 'lucide-react';
import type { BordroKontrol, BordroKontrolSeviye, BordroKontrolSonucu } from '../../types';
import { isCheckMuteable } from '../lib/bordro-view';
import { fmtPara } from '../bordro-utils';
import s from '../maas-bordrosu.module.css';

const SEVIYE_META: Record<BordroKontrolSeviye, { label: string; icon: React.ReactNode }> = {
  hata: { label: 'Hata', icon: <AlertOctagon size={15} aria-hidden /> },
  uyari: { label: 'Uyarı', icon: <AlertTriangle size={15} aria-hidden /> },
  bilgi: { label: 'Bilgi', icon: <Info size={15} aria-hidden /> },
};

export type KontrolAksiyon =
  | { tip: 'filtre'; kontrol: BordroKontrol }
  | { tip: 'hesapla' }
  | { tip: 'aktar' }
  | { tip: 'donem'; yil: number; ay: number };

export default function KontrolMasasi({
  sonuc,
  loading,
  error,
  busy,
  activeKod,
  mutedCodes = [],
  onToggleMute,
  onUnmuteAll,
  onAction,
  onRetry,
}: {
  sonuc: BordroKontrolSonucu | null;
  loading: boolean;
  error: string;
  busy: boolean;
  activeKod: string | null;
  mutedCodes?: string[];
  onToggleMute?: (kod: string) => void;
  onUnmuteAll?: () => void;
  onAction: (a: KontrolAksiyon) => void;
  onRetry: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [openKod, setOpenKod] = useState<string | null>(null);

  const mutedSet = new Set(mutedCodes);
  const rawKontroller = sonuc?.kontroller ?? [];
  const visibleKontroller = rawKontroller.filter((k) => !isCheckMuteable(k) || !mutedSet.has(k.kod));
  const mutedKontroller = rawKontroller.filter((k) => isCheckMuteable(k) && mutedSet.has(k.kod));
  const ozet: Record<BordroKontrolSeviye, number> = { hata: 0, uyari: 0, bilgi: 0 };
  for (const k of visibleKontroller) ozet[k.seviye] += k.adet;
  const temiz = !loading && !error && visibleKontroller.filter((k) => k.seviye !== 'bilgi').length === 0;

  return (
    <section className={s.checks} data-state={error ? 'error' : temiz ? 'clean' : ozet.hata > 0 ? 'error-level' : 'warn-level'} aria-label="Bordro ön kontrolleri">
      <button
        type="button"
        className={s.checksBar}
        aria-expanded={open}
        aria-controls="bordro-kontrol-paneli"
        onClick={() => setOpen((v) => !v)}
      >
        <span className={s.checksTitle}>
          {temiz ? <ShieldCheck size={16} aria-hidden /> : <AlertTriangle size={16} aria-hidden />}
          <b>Kontrol masası</b>
        </span>
        <span className={s.checksSummary}>
          {loading ? (
            <span className={s.checksMuted}>Kontroller çalışıyor…</span>
          ) : error ? (
            <span className={s.checksMuted}>Kontroller yüklenemedi</span>
          ) : temiz ? (
            <>
              <span className={s.checksClean}>
                <CheckCircle2 size={14} aria-hidden /> Onay ve ödemeyi engelleyen sorun yok
                {ozet.bilgi > 0 ? ` · ${ozet.bilgi} bilgi` : ''}
              </span>
              {mutedKontroller.length > 0 && (
                <span className={s.checksMutedPill}>
                  <EyeOff size={12} aria-hidden /> {mutedKontroller.length} gizli uyarı
                </span>
              )}
            </>
          ) : (
            <>
              {(['hata', 'uyari', 'bilgi'] as BordroKontrolSeviye[]).map((lvl) => (
                ozet[lvl] > 0 ? (
                  <span key={lvl} className={s.sevPill} data-sev={lvl}>
                    {SEVIYE_META[lvl].icon}
                    <b>{ozet[lvl]}</b> {SEVIYE_META[lvl].label.toLocaleLowerCase('tr')}
                  </span>
                ) : null
              ))}
              {mutedKontroller.length > 0 && (
                <span className={s.checksMutedPill}>
                  <EyeOff size={12} aria-hidden /> {mutedKontroller.length} gizli
                </span>
              )}
            </>
          )}
        </span>
        <ChevronDown size={16} aria-hidden className={s.checksChevron} data-open={open} />
      </button>

      {open && (
        <div id="bordro-kontrol-paneli" className={s.checksPanel}>
          {error ? (
            <div className={s.checksError} role="alert">
              <span>{error}</span>
              <button type="button" className={s.btnGhost} onClick={onRetry}>
                <RefreshCw size={14} aria-hidden /> Tekrar dene
              </button>
            </div>
          ) : (
            <>
              {visibleKontroller.length === 0 ? (
                <p className={s.checksEmptyText}>
                  {mutedKontroller.length > 0
                    ? 'Aktif uyarı kalmadı. Gizlediğiniz kuralları aşağıdan tekrar açabilirsiniz.'
                    : 'Bu dönem için bulgu yok. Bordrolar onaya hazır.'}
                </p>
              ) : (
                <ul className={s.checkList}>
                  {visibleKontroller.map((k) => {
                    const expanded = openKod === k.kod;
                    const people = k.kayitlar.slice(0, expanded ? 60 : 4);
                    const muteable = Boolean(onToggleMute && isCheckMuteable(k));
                    return (
                      <li key={k.kod} className={s.checkItem} data-sev={k.seviye} data-active={activeKod === k.kod}>
                        <span className={s.checkIcon} aria-hidden>{SEVIYE_META[k.seviye].icon}</span>
                        <div className={s.checkBody}>
                          <div className={s.checkHead}>
                            <b>{k.baslik}</b>
                            <span className={s.checkCount}>{k.adet}</span>
                            {k.tutar !== null && k.tutar !== 0 && <span className={s.checkAmount}>{fmtPara(k.tutar)}</span>}
                            <span className="sr-only">{SEVIYE_META[k.seviye].label}</span>
                          </div>
                          <p className={s.checkWhy}>{k.aciklama}</p>
                          <p className={s.checkFix}><ArrowRight size={12} aria-hidden /> {k.cozum}</p>
                          <div className={s.checkPeople}>
                            {people.map((p, i) => (
                              <span key={`${p.hakedis_id ?? p.sozlesme_id ?? i}-${i}`} className={s.personChip} title={p.detay}>
                                {p.sozlesme_id && (k.aksiyon.tip === 'sozlesme') ? (
                                  <Link href={`/admin/personel/sozlesmeler/${p.sozlesme_id}`}>{p.personel_ad}</Link>
                                ) : p.personel_id && k.aksiyon.tip === 'personel' ? (
                                  <Link href={`/personel/${p.personel_id}`}>{p.personel_ad}</Link>
                                ) : (
                                  <span>{p.personel_ad}</span>
                                )}
                                {p.detay && <small>{p.detay}</small>}
                              </span>
                            ))}
                            {k.kayitlar.length > 4 && (
                              <button type="button" className={s.linkBtn} onClick={() => setOpenKod(expanded ? null : k.kod)}>
                                {expanded ? 'Daha az göster' : `+${k.kayitlar.length - 4} kişi daha`}
                              </button>
                            )}
                          </div>
                        </div>
                        <div className={s.checkActions}>
                          {k.aksiyon.tip === 'hesapla' && (
                            <button type="button" className={s.btnSoft} disabled={busy} onClick={() => onAction({ tip: 'hesapla' })}>
                              <RefreshCw size={13} aria-hidden /> Yeniden hesapla
                            </button>
                          )}
                          {k.aksiyon.tip === 'aktar' && (
                            <button type="button" className={s.btnSoft} disabled={busy} onClick={() => onAction({ tip: 'aktar' })}>
                              Özel dersleri aktar
                            </button>
                          )}
                          {k.aksiyon.tip === 'donem' && k.aksiyon.yil && k.aksiyon.ay && (
                            <button
                              type="button"
                              className={s.btnSoft}
                              onClick={() => onAction({ tip: 'donem', yil: k.aksiyon.yil as number, ay: k.aksiyon.ay as number })}
                            >
                              Döneme git
                            </button>
                          )}
                          {k.aksiyon.tip === 'link' && k.aksiyon.href && (
                            <Link href={k.aksiyon.href} className={s.btnSoft}>Ekrana git</Link>
                          )}
                          {k.kayitlar.some((p) => p.hakedis_id) && (
                            <button
                              type="button"
                              className={s.btnGhost}
                              aria-pressed={activeKod === k.kod}
                              onClick={() => onAction({ tip: 'filtre', kontrol: k })}
                            >
                              {activeKod === k.kod ? 'Filtreyi kaldır' : 'Listede göster'}
                            </button>
                          )}
                          {muteable && (
                            <button
                              type="button"
                              className={s.btnGhost}
                              title="Bu uyarıyı tüm aylarda kapat; istediğiniz zaman aşağıdan tekrar açabilirsiniz"
                              onClick={() => onToggleMute?.(k.kod)}
                            >
                              <EyeOff size={13} aria-hidden /> Uyarıyı kapat
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {mutedKontroller.length > 0 && onToggleMute && (
                <div className={s.mutedChecksWrap}>
                  <div className={s.mutedChecksHead}>
                    <span className={s.mutedChecksTitle}>
                      <EyeOff size={14} aria-hidden /> Kapatılan uyarılar ({mutedKontroller.length})
                    </span>
                    {onUnmuteAll && mutedKontroller.length > 1 && (
                      <button type="button" className={s.linkBtn} onClick={onUnmuteAll}>Tümünü tekrar aç</button>
                    )}
                  </div>
                  <ul className={s.mutedChecksList}>
                    {mutedKontroller.map((k) => (
                      <li key={k.kod} className={s.mutedCheckRow}>
                        <div className={s.mutedCheckInfo}>
                          <strong>{k.baslik}</strong>
                          <span className={s.checkCount}>{k.adet}</span>
                          {k.tutar !== null && k.tutar !== 0 && <span className={s.checkAmount}>{fmtPara(k.tutar)}</span>}
                        </div>
                        <button type="button" className={s.btnGhost} onClick={() => onToggleMute(k.kod)}>
                          <Eye size={13} aria-hidden /> Tekrar aç
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
