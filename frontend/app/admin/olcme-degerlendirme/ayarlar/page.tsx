'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Calculator, Info, RotateCcw, Save } from 'lucide-react';
import { puanAyarlariApi } from '@/components/olcme/api';
import type { KatsayiKind, PuanAyarlari, PuanYilSeti } from '@/components/olcme/types';
import TanimlarTabs from '@/components/olcme/TanimlarTabs';
import { TanimConfirmModal } from '@/components/olcme/tanimlar/TanimlarModal';
import TanimlarToast from '@/components/olcme/tanimlar/TanimlarToast';
import t from '@/components/olcme/tanimlar/tanimlar.module.css';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import UnsavedChangesModal from '@/components/UnsavedChangesModal';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { useOlcmePermissions } from '@/components/olcme/useOlcmePath';
import s from './ayarlar.module.css';

const KIND_ORDER: KatsayiKind[] = ['TYT', 'TYT_11', 'AYT_SAY', 'AYT_EA', 'AYT_SOZ', 'LGS', 'LGS_7'];

const KIND_GROUPS: Array<{ title: string; kinds: KatsayiKind[]; cols: 2 | 3 }> = [
  { title: 'TYT', kinds: ['TYT', 'TYT_11'], cols: 2 },
  { title: 'AYT', kinds: ['AYT_SAY', 'AYT_EA', 'AYT_SOZ'], cols: 3 },
  { title: 'LGS', kinds: ['LGS', 'LGS_7'], cols: 2 },
];

function splitEntries(coefficients: Record<string, number>) {
  const subjects = Object.keys(coefficients)
    .filter(k => !k.startsWith('_'))
    .map(k => [k, coefficients[k]] as const);
  const extras: Array<readonly [string, number]> = [];
  if ('_max_weighted' in coefficients) {
    extras.push(['_max_weighted', coefficients._max_weighted ?? 0]);
  }
  extras.push(['_base', coefficients._base ?? 0]);
  return { subjects, extras };
}

function labelForKey(key: string) {
  if (key === '_base') return 'Başlangıç puanı';
  if (key === '_max_weighted') return 'Azami ağırlıklı net';
  return key;
}

function serializeSet(set: PuanYilSeti | null): string {
  if (!set) return '';
  return JSON.stringify(
    KIND_ORDER.map(kind => [kind, set.sets[kind]?.coefficients ?? {}]),
  );
}

export default function PuanKatsayilariPage() {
  const { canManageGlobal: canWrite } = useOlcmePermissions();
  const [data, setData] = useState<PuanAyarlari | null>(null);
  const [defaultYear, setDefaultYear] = useState(2025);
  const [activeYear, setActiveYear] = useState(2025);
  const [yearSet, setYearSet] = useState<PuanYilSeti | null>(null);
  const [savedSig, setSavedSig] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingDefault, setSavingDefault] = useState(false);
  const [savingYear, setSavingYear] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const timerRef = useRef<number | null>(null);
  const didFetchRef = useRef(false);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setToast({ msg, type });
    timerRef.current = window.setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, 3500);
  }, []);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const dirty = useMemo(() => Boolean(yearSet && serializeSet(yearSet) !== savedSig), [yearSet, savedSig]);
  const defaultDirty = Boolean(data && defaultYear !== data.default_puan_yili);

  const { leaveDialogProps, requestNavigation } = useUnsavedChangesGuard({
    isDirty: dirty || defaultDirty,
    title: 'Kaydedilmemiş katsayı değişikliği',
    message: 'Kaydetmediğiniz puan katsayısı değişiklikleri kaybolur.',
  });

  const applyPayload = useCallback((payload: PuanAyarlari, year?: number) => {
    setData(payload);
    setDefaultYear(payload.default_puan_yili);
    const y = year ?? payload.default_puan_yili;
    setActiveYear(y);
    const found = payload.years.find(item => item.year === y) || payload.years[0];
    const cloned = found ? structuredClone(found) : null;
    setYearSet(cloned);
    setSavedSig(serializeSet(cloned));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const payload = await puanAyarlariApi.get();
      applyPayload(payload);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Ayarlar yüklenemedi');
    } finally {
      setLoading(false);
    }
  }, [applyPayload]);

  useEffect(() => {
    if (didFetchRef.current) return;
    didFetchRef.current = true;
    void load();
  }, [load]);

  const selectYear = (year: number) => {
    if (!data || year === activeYear) return;
    requestNavigation(() => {
      setActiveYear(year);
      const found = data.years.find(item => item.year === year);
      const cloned = found ? structuredClone(found) : null;
      setYearSet(cloned);
      setSavedSig(serializeSet(cloned));
    });
  };

  const handleSaveDefault = async () => {
    setSavingDefault(true);
    try {
      const payload = await puanAyarlariApi.updateDefault(defaultYear);
      setData(prev => (prev ? { ...prev, default_puan_yili: payload.default_puan_yili } : payload));
      setDefaultYear(payload.default_puan_yili);
      showToast('Varsayılan puan yılı kaydedildi');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Kaydedilemedi', 'error');
    } finally {
      setSavingDefault(false);
    }
  };

  const updateCoeff = (kind: KatsayiKind, key: string, value: string) => {
    const num = Number(value);
    setYearSet(prev => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      next.sets[kind].coefficients[key] = Number.isFinite(num) ? Math.min(1000, Math.max(0, num)) : 0;
      return next;
    });
  };

  const handleSaveYear = async () => {
    if (!yearSet) return;
    setSavingYear(true);
    try {
      const sets = Object.fromEntries(
        KIND_ORDER.map(kind => [kind, { coefficients: yearSet.sets[kind].coefficients }]),
      ) as Parameters<typeof puanAyarlariApi.saveYear>[1];
      const updated = await puanAyarlariApi.saveYear(activeYear, sets);
      const cloned = structuredClone(updated);
      setYearSet(cloned);
      setSavedSig(serializeSet(cloned));
      setData(prev => (prev ? {
        ...prev,
        years: prev.years.map(y => (y.year === activeYear ? updated : y)),
      } : prev));
      showToast(`${activeYear} katsayıları kaydedildi`);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Kaydedilemedi', 'error');
    } finally {
      setSavingYear(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      const updated = await puanAyarlariApi.resetYear(activeYear);
      const cloned = structuredClone(updated);
      setYearSet(cloned);
      setSavedSig(serializeSet(cloned));
      setData(prev => (prev ? {
        ...prev,
        years: prev.years.map(y => (y.year === activeYear ? updated : y)),
      } : prev));
      setConfirmReset(false);
      showToast(`${activeYear} varsayılana sıfırlandı`);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Sıfırlanamadı', 'error');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className={t.page}>
      <TanimlarTabs />
      <TanimlarToast toast={toast} />

      <header className={t.hero}>
        <div className={t.heroTop}>
          <div className={t.heroMain}>
            <span className={t.heroIcon} aria-hidden="true">
              <Calculator size={22} />
            </span>
            <div>
              <h1 className={t.heroTitle}>Puan Katsayıları</h1>
              <p className={t.heroSub}>Yıl bazlı TYT, AYT ve LGS tabloları.</p>
            </div>
          </div>
          {!loading && data && (canWrite ? (
            <div className={t.heroActions}>
              <button
                type="button"
                className={t.btnGhost}
                onClick={() => setConfirmReset(true)}
                disabled={resetting || savingYear}
              >
                <RotateCcw size={14} />
                Sıfırla
              </button>
              <button
                type="button"
                className={t.btnPrimary}
                onClick={() => void handleSaveYear()}
                disabled={savingYear || !yearSet || !dirty}
              >
                <Save size={14} />
                {savingYear ? 'Kaydediliyor…' : `${activeYear} kaydet`}
              </button>
            </div>
          ) : (
            <span className={t.pill}>Salt okunur</span>
          ))}
        </div>
        <div className={t.metrics}>
          <div className={t.metric}>
            <span className={t.metricValue}>{loading ? '—' : data?.default_puan_yili ?? '—'}</span>
            <span className={t.metricLabel}>Varsayılan yıl</span>
          </div>
          <div className={t.metric}>
            <span className={t.metricValue}>{loading ? '—' : activeYear}</span>
            <span className={t.metricLabel}>Düzenlenen</span>
          </div>
          <div className={t.metric}>
            <span className={t.metricValue}>{loading ? '—' : KIND_ORDER.length}</span>
            <span className={t.metricLabel}>Puan seti</span>
          </div>
        </div>
      </header>

      {error && (
        <div className={t.bannerError} role="alert">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <div className={t.card}>
          <div className={t.stateBox}>Yükleniyor…</div>
        </div>
      )}

      {!loading && data && (
        <>
          <section className={t.card}>
            <div className={t.cardHead}>
              <div>
                <h2 className={t.cardTitle}>Varsayılan puan yılı</h2>
              </div>
              {defaultDirty && <span className={`${t.pill} ${t.pillWarn}`}>Kaydedilmedi</span>}
            </div>
            <div className={t.cardBody}>
              <div className={s.defaultBar}>
                <div className={`${t.field} ${s.defaultSelect}`}>
                  <label htmlFor="puan-default-year">Varsayılan yıl</label>
                  <AuraSelect
                    id="puan-default-year"
                    size="sm"
                    value={String(defaultYear)}
                    options={data.managed_years.map(y => ({ value: String(y), label: `${y} YKS / LGS` }))}
                    onChange={val => setDefaultYear(Number(val))}
                  />
                </div>
                <button
                  type="button"
                  className={t.btnPrimary}
                  onClick={() => void handleSaveDefault()}
                  disabled={!canWrite || savingDefault || !defaultDirty}
                >
                  <Save size={14} />
                  {savingDefault ? 'Kaydediliyor…' : 'Kaydet'}
                </button>
              </div>
            </div>
          </section>

          <section className={t.card}>
            <div className={t.cardHead}>
              <h2 className={t.cardTitle}>Yıl tabloları</h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {dirty && <span className={`${t.pill} ${t.pillWarn}`}>Kaydedilmedi</span>}
                <div className={s.yearTabs} role="tablist" aria-label="Puan yılı">
                  {data.managed_years.map(y => (
                    <button
                      key={y}
                      type="button"
                      role="tab"
                      aria-selected={activeYear === y}
                      onClick={() => selectYear(y)}
                      className={`${s.yearTab}${activeYear === y ? ` ${s.yearTabOn}` : ''}`}
                    >
                      {y}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className={t.cardBody}>
              {activeYear === 2026 && (
                <div className={t.bannerWarn} style={{ marginBottom: 16 }}>
                  <Info size={16} />
                  <span className={s.noticeText}>
                    TYT/11. sınıf: Okulizyon 2026. Sıra: ÖSYM 2026. AYT: 2025 tablosu.
                  </span>
                </div>
              )}

              {yearSet && (
                <div className={s.families}>
                  {KIND_GROUPS.map(group => (
                    <div key={group.title} className={s.family}>
                      <h3 className={s.familyTitle}>{group.title}</h3>
                      <div className={group.cols === 3 ? s.familyGrid3 : s.familyGrid2}>
                        {group.kinds.map(kind => {
                          const set = yearSet.sets[kind];
                          if (!set) return null;
                          const { subjects, extras } = splitEntries(set.coefficients);
                          return (
                            <article key={kind} className={s.coeffCard}>
                              <div className={s.coeffHead}>{set.kind_display}</div>
                              <div className={s.coeffBody}>
                                {subjects.map(([key, val]) => (
                                  <label key={key} className={s.coeffRow}>
                                    <span className={s.coeffLabel}>{labelForKey(key)}</span>
                                    <input
                                      type="number"
                                      aria-label={`${set.kind_display} ${labelForKey(key)}`}
                                      min={0}
                                      max={1000}
                                      step="0.01"
                                      value={val}
                                      disabled={!canWrite}
                                      onChange={e => updateCoeff(kind, key, e.target.value)}
                                      className={`${t.input} ${s.coeffInput}`}
                                    />
                                  </label>
                                ))}
                              </div>
                              <div className={s.coeffFooter}>
                                {extras.map(([key, val]) => (
                                  <label key={key} className={s.coeffRow}>
                                    <span className={s.coeffLabel}>{labelForKey(key)}</span>
                                    <input
                                      type="number"
                                      aria-label={`${set.kind_display} ${labelForKey(key)}`}
                                      min={0}
                                      max={1000}
                                      step="0.01"
                                      value={val}
                                      disabled={!canWrite}
                                      onChange={e => updateCoeff(kind, key, e.target.value)}
                                      className={`${t.input} ${s.coeffInput}`}
                                    />
                                  </label>
                                ))}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      <TanimConfirmModal
        open={confirmReset}
        title={`${activeYear} katsayılarını sıfırla`}
        description={`${activeYear} katsayıları varsayılanlara döndürülecek.`}
        confirmLabel="Sıfırla"
        loading={resetting}
        onConfirm={() => void handleReset()}
        onCancel={() => {
          if (!resetting) setConfirmReset(false);
        }}
      />

      <UnsavedChangesModal
        {...leaveDialogProps}
        cancelLabel="Düzenlemeye Dön"
        confirmLabel="Kaydetmeden Çık"
      />
    </div>
  );
}
