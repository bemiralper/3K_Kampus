'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CalendarClock, ChevronLeft, ChevronRight, Save, Search, X } from 'lucide-react';
import { oturumAyarlariApi } from '@/components/olcme/api';
import type { OturumOgrenciAyar, OturumSeviyeAyar } from '@/components/olcme/api';
import TanimlarTabs from '@/components/olcme/TanimlarTabs';
import TanimlarToast from '@/components/olcme/tanimlar/TanimlarToast';
import t from '@/components/olcme/tanimlar/tanimlar.module.css';
import { trFold } from '@/lib/text-format';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import UnsavedChangesModal from '@/components/UnsavedChangesModal';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { useOlcmePermissions } from '@/components/olcme/useOlcmePath';
import s from './oturumGruplari.module.css';

type Pref = 'HAFTA_ICI' | 'HAFTA_SONU';
const PAGE_SIZE = 25;

function matchesStudent(row: OturumOgrenciAyar, query: string) {
  const tokens = trFold(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const hay = trFold([row.full_name, row.tc_kimlik_no, row.sinif, row.sinif_seviyesi].filter(Boolean).join(' '));
  return tokens.every(tok => hay.includes(tok));
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

function Seg({
  value,
  onChange,
  label,
  disabled,
}: {
  value: Pref;
  onChange: (v: Pref) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className={s.seg} role="group" aria-label={label} aria-busy={disabled || undefined}>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={value === 'HAFTA_ICI'}
        className={`${s.segBtn} ${value === 'HAFTA_ICI' ? s.segOn : ''}`}
        onClick={() => onChange('HAFTA_ICI')}
      >
        Hafta içi
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={value === 'HAFTA_SONU'}
        className={`${s.segBtn} ${value === 'HAFTA_SONU' ? s.segOn : ''}`}
        onClick={() => onChange('HAFTA_SONU')}
      >
        Hafta sonu
      </button>
    </div>
  );
}

export default function OturumGruplariPage() {
  const { canWrite } = useOlcmePermissions();
  const [seviyeler, setSeviyeler] = useState<OturumSeviyeAyar[]>([]);
  const [savedSeviyeler, setSavedSeviyeler] = useState<OturumSeviyeAyar[]>([]);
  const [students, setStudents] = useState<OturumOgrenciAyar[]>([]);
  const [paketler, setPaketler] = useState<{ id: number; ad: string }[]>([]);
  const [paketId, setPaketId] = useState<number | ''>('');
  const [seviyeId, setSeviyeId] = useState<number | ''>('');
  const [group, setGroup] = useState('');
  const [q, setQ] = useState('');
  const [pageIdx, setPageIdx] = useState(1);
  const [booting, setBooting] = useState(true);
  const [listBusy, setListBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [patchingIds, setPatchingIds] = useState<Set<number>>(new Set());
  const [error, setError] = useState('');
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const timerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setToast({ msg, type });
    timerRef.current = window.setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const dirty = useMemo(
    () => seviyeler.some((row, i) => row.preference !== savedSeviyeler[i]?.preference),
    [seviyeler, savedSeviyeler],
  );

  const { leaveDialogProps } = useUnsavedChangesGuard({
    isDirty: dirty,
    title: 'Kaydedilmemiş seviye değişikliği',
    message: 'Sınıf seviyesi değişiklikleri henüz kaydedilmedi.',
  });

  const stats = useMemo(() => {
    const weekday = students.filter(x => x.preference === 'HAFTA_ICI').length;
    const weekend = students.filter(x => x.preference === 'HAFTA_SONU').length;
    const special = students.filter(x => x.is_override).length;
    return { weekday, weekend, special, total: students.length };
  }, [students]);

  const countByLevel = useMemo(() => {
    const map = new Map<string, number>();
    for (const st of students) {
      if (st.sinif_seviyesi) map.set(st.sinif_seviyesi, (map.get(st.sinif_seviyesi) || 0) + 1);
    }
    return map;
  }, [students]);

  const visible = useMemo(() => {
    let rows = group ? students.filter(row => row.preference === group) : students;
    if (q.trim()) rows = rows.filter(row => matchesStudent(row, q));
    return rows;
  }, [students, group, q]);

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const safePage = Math.min(pageIdx, totalPages);
  const pageRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return visible.slice(start, start + PAGE_SIZE);
  }, [visible, safePage]);

  useEffect(() => {
    setPageIdx(1);
  }, [q, paketId, seviyeId, group]);

  const hasFilter = Boolean(q.trim() || paketId || seviyeId || group);

  const loadSeviye = useCallback(async () => {
    const data = await oturumAyarlariApi.seviyeler();
    setSeviyeler(data.items);
    setSavedSeviyeler(data.items);
  }, []);

  const studentReqRef = useRef(0);

  const loadStudents = useCallback(async () => {
    const seq = ++studentReqRef.current;
    setListBusy(true);
    try {
      const data = await oturumAyarlariApi.ogrenciler({
        paket_id: paketId,
        seviye_id: seviyeId,
      });
      if (seq !== studentReqRef.current) return;
      setStudents(data.items);
      setPaketler(data.paketler);
    } finally {
      if (seq === studentReqRef.current) setListBusy(false);
    }
  }, [paketId, seviyeId]);

  useEffect(() => {
    setError('');
    loadSeviye()
      .catch(e => setError(e instanceof Error ? e.message : 'Yüklenemedi.'))
      .finally(() => setBooting(false));
  }, [loadSeviye]);

  useEffect(() => {
    if (booting) return;
    loadStudents().catch(e => setError(e instanceof Error ? e.message : 'Liste alınamadı.'));
  }, [booting, loadStudents]);

  const setSeviyePref = (id: number, preference: Pref) => {
    setSeviyeler(p => p.map(x => (x.sinif_seviyesi_id === id ? { ...x, preference } : x)));
  };

  const saveSeviyeler = async () => {
    setSaving(true);
    setError('');
    try {
      const data = await oturumAyarlariApi.saveSeviyeler(
        seviyeler.map(x => ({ sinif_seviyesi_id: x.sinif_seviyesi_id, preference: x.preference })),
      );
      setSeviyeler(data.items);
      setSavedSeviyeler(data.items);
      showToast('Sınıf seviyeleri kaydedildi');
      await loadStudents();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const clearFilters = () => {
    setQ('');
    setPaketId('');
    setSeviyeId('');
    setGroup('');
  };

  const patchStudent = async (id: number, preference: Pref | 'default') => {
    if (patchingIds.has(id)) return;
    setError('');
    const prevRow = students.find(row => row.ogrenci_id === id);
    setPatchingIds(prev => new Set(prev).add(id));
    setStudents(p =>
      p.map(row => {
        if (row.ogrenci_id !== id) return row;
        if (preference === 'default') return { ...row, is_override: false };
        return { ...row, preference, is_override: true };
      }),
    );
    try {
      await oturumAyarlariApi.patchOgrenci(id, preference);
      showToast(preference === 'default' ? 'Varsayılana döndü' : 'Oturum grubu güncellendi');
      await loadStudents();
    } catch (e: unknown) {
      if (prevRow) {
        setStudents(p => p.map(row => (row.ogrenci_id === id ? prevRow : row)));
      }
      setError(e instanceof Error ? e.message : 'Öğrenci güncellenemedi.');
    } finally {
      setPatchingIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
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
              <CalendarClock size={22} />
            </span>
            <div>
              <h1 className={t.heroTitle}>Oturum Grupları</h1>
              <p className={t.heroSub}>Seviye bazlı hafta içi / hafta sonu dağılımı.</p>
            </div>
          </div>
          <div className={t.heroActions}>
            {!canWrite && <span className={t.pill}>Salt okunur</span>}
            {canWrite && (
              <button
                type="button"
                className={t.btnPrimary}
                disabled={saving || !dirty}
                onClick={() => void saveSeviyeler()}
              >
                <Save size={14} />
                {saving ? 'Kaydediliyor…' : 'Seviyeleri kaydet'}
              </button>
            )}
          </div>
        </div>
        <div className={t.metrics}>
          <div className={t.metric}>
            <span className={t.metricValue}>{booting || (listBusy && students.length === 0) ? '—' : stats.weekday}</span>
            <span className={t.metricLabel}>Hafta içi</span>
          </div>
          <div className={t.metric}>
            <span className={t.metricValue}>{booting || (listBusy && students.length === 0) ? '—' : stats.weekend}</span>
            <span className={t.metricLabel}>Hafta sonu</span>
          </div>
          <div className={t.metric}>
            <span className={t.metricValue}>{booting || (listBusy && students.length === 0) ? '—' : stats.special}</span>
            <span className={t.metricLabel}>Özel istisna</span>
          </div>
        </div>
      </header>

      {error && (
        <div className={t.bannerError} role="alert">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {booting ? (
        <div className={t.card}>
          <div className={t.stateBox}>Yükleniyor…</div>
        </div>
      ) : (
        <>
          <section className={t.card}>
            <div className={t.cardHead}>
              <h2 className={t.cardTitle}>Sınıf seviyeleri</h2>
              {dirty && <span className={`${t.pill} ${t.pillWarn}`}>Kaydedilmedi</span>}
            </div>
            <div className={s.seviyeGrid}>
              {seviyeler.map(row => {
                const cnt = countByLevel.get(row.sinif_seviyesi);
                return (
                  <div
                    key={row.sinif_seviyesi_id}
                    className={`${s.seviyeCard}${row.aktif_mi === false ? ` ${s.seviyePasif}` : ''}`}
                  >
                    <div>
                      <div className={s.seviyeName}>{row.sinif_seviyesi}</div>
                      <div className={s.seviyeMeta}>
                        {row.aktif_mi === false
                          ? 'Pasif'
                          : cnt != null
                            ? `${cnt} öğrenci`
                            : 'Varsayılan grup'}
                      </div>
                    </div>
                    <Seg
                      label={`${row.sinif_seviyesi} oturum grubu`}
                      value={row.preference}
                      disabled={!canWrite}
                      onChange={pref => setSeviyePref(row.sinif_seviyesi_id, pref)}
                    />
                  </div>
                );
              })}
            </div>
          </section>

          <section className={t.card}>
            <div className={t.cardHead}>
              <h2 className={t.cardTitle}>Öğrenciler</h2>
              <span className={t.pill}>
                {q.trim() && visible.length !== stats.total
                  ? `${visible.length} / ${stats.total}`
                  : `${stats.total} kişi`}
              </span>
            </div>

            <div className={s.toolbar}>
              <div className={t.searchWrap}>
                <Search size={14} className={t.searchIcon} aria-hidden="true" />
                <input
                  className={t.searchInput}
                  type="search"
                  inputMode="search"
                  autoComplete="off"
                  placeholder="Ad, sınıf veya TC"
                  value={q}
                  onChange={e => setQ(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Escape' && q) setQ(''); }}
                  aria-label="Öğrenci ara"
                />
                {q && (
                  <button
                    type="button"
                    className={t.searchClear}
                    onClick={() => setQ('')}
                    aria-label="Aramayı temizle"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className={s.filterSelect}>
                <AuraSelect
                  size="sm"
                  value={paketId ? String(paketId) : ''}
                  ariaLabel="Paket filtresi"
                  placeholder="Tüm paketler"
                  options={[
                    { value: '', label: 'Tüm paketler' },
                    ...paketler.map(p => ({ value: String(p.id), label: p.ad })),
                  ]}
                  onChange={val => setPaketId(val ? Number(val) : '')}
                />
              </div>

              <div className={s.filterSelect}>
                <AuraSelect
                  size="sm"
                  value={seviyeId ? String(seviyeId) : ''}
                  ariaLabel="Seviye filtresi"
                  placeholder="Tüm seviyeler"
                  options={[
                    { value: '', label: 'Tüm seviyeler' },
                    ...seviyeler.map(sv => ({ value: String(sv.sinif_seviyesi_id), label: sv.sinif_seviyesi })),
                  ]}
                  onChange={val => setSeviyeId(val ? Number(val) : '')}
                />
              </div>

              <div className={s.chips} role="group" aria-label="Grup filtresi">
                <button
                  type="button"
                  aria-pressed={group === ''}
                  className={`${s.chip} ${group === '' ? s.chipOn : ''}`}
                  onClick={() => setGroup('')}
                >
                  Hepsi
                </button>
                <button
                  type="button"
                  aria-pressed={group === 'HAFTA_ICI'}
                  className={`${s.chip} ${group === 'HAFTA_ICI' ? s.chipOn : ''}`}
                  onClick={() => setGroup('HAFTA_ICI')}
                >
                  Hafta içi
                </button>
                <button
                  type="button"
                  aria-pressed={group === 'HAFTA_SONU'}
                  className={`${s.chip} ${group === 'HAFTA_SONU' ? s.chipOn : ''}`}
                  onClick={() => setGroup('HAFTA_SONU')}
                >
                  Hafta sonu
                </button>
              </div>

              {hasFilter && (
                <button type="button" className={t.btnLink} onClick={clearFilters}>
                  <X size={13} /> Sıfırla
                </button>
              )}
            </div>

            {listBusy && students.length === 0 ? (
              <div className={t.stateBox}>Liste yükleniyor…</div>
            ) : students.length === 0 ? (
              <div className={t.stateBox}>Bu filtrede öğrenci yok.</div>
            ) : visible.length === 0 ? (
              <div className={t.stateBox}>
                Aramaya uyan öğrenci yok.
                <div>
                  <button type="button" className={t.btnLink} onClick={() => setQ('')}>
                    Aramayı temizle
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className={s.tableWrap} role="region" aria-label="Öğrenci oturum grupları" tabIndex={0}>
                  <table className={s.table}>
                    <thead>
                      <tr>
                        <th scope="col">Öğrenci</th>
                        <th scope="col">Sınıf</th>
                        <th scope="col">Gün</th>
                        <th scope="col" className={s.actionCell}>İşlem</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map(row => (
                        <tr key={row.ogrenci_id}>
                          <td>
                            <div className={s.person}>
                              <span className={s.avatar}>{initials(row.full_name)}</span>
                              <div style={{ minWidth: 0 }}>
                                <div className={s.name}>
                                  {row.full_name}
                                  {row.is_override && <span className={s.ozel}>Özel</span>}
                                </div>
                                {row.tc_kimlik_no && <div className={s.meta}>{row.tc_kimlik_no}</div>}
                              </div>
                            </div>
                          </td>
                          <td className={s.meta}>{row.sinif || row.sinif_seviyesi || '—'}</td>
                          <td>
                            <Seg
                              label={`${row.full_name} oturum grubu`}
                              value={row.preference}
                              disabled={!canWrite || patchingIds.has(row.ogrenci_id)}
                              onChange={pref => void patchStudent(row.ogrenci_id, pref)}
                            />
                          </td>
                          <td className={s.actionCell}>
                            {row.is_override && canWrite && (
                              <button
                                type="button"
                                className={t.btnLink}
                                disabled={patchingIds.has(row.ogrenci_id)}
                                onClick={() => void patchStudent(row.ogrenci_id, 'default')}
                              >
                                Sıfırla
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className={s.mobileList} aria-label="Öğrenci oturum kartları">
                  {pageRows.map(row => (
                    <article key={row.ogrenci_id} className={s.mobileCard}>
                      <div className={s.mobileCardTop}>
                        <div className={s.person}>
                          <span className={s.avatar}>{initials(row.full_name)}</span>
                          <div style={{ minWidth: 0 }}>
                            <div className={s.name}>
                              {row.full_name}
                              {row.is_override && <span className={s.ozel}>Özel</span>}
                            </div>
                            <div className={s.meta}>
                              {row.sinif || row.sinif_seviyesi || '—'}
                              {row.tc_kimlik_no ? ` · ${row.tc_kimlik_no}` : ''}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className={s.mobileCardFoot}>
                        <Seg
                          label={`${row.full_name} oturum grubu`}
                          value={row.preference}
                          disabled={!canWrite || patchingIds.has(row.ogrenci_id)}
                          onChange={pref => void patchStudent(row.ogrenci_id, pref)}
                        />
                        {row.is_override && canWrite && (
                          <button
                            type="button"
                            className={t.btnGhost}
                            disabled={patchingIds.has(row.ogrenci_id)}
                            onClick={() => void patchStudent(row.ogrenci_id, 'default')}
                          >
                            Sıfırla
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>

                {totalPages > 1 && (
                  <div className={s.pager}>
                    <span>
                      {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, visible.length)} / {visible.length}
                    </span>
                    <div className={s.pagerBtns}>
                      <button
                        type="button"
                        className={t.btnGhost}
                        disabled={safePage <= 1}
                        onClick={() => setPageIdx(p => Math.max(1, p - 1))}
                        aria-label="Önceki sayfa"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <span style={{ paddingInline: 6, fontWeight: 700, color: 'var(--tm-text)' }}>
                        {safePage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        className={t.btnGhost}
                        disabled={safePage >= totalPages}
                        onClick={() => setPageIdx(p => Math.min(totalPages, p + 1))}
                        aria-label="Sonraki sayfa"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}

      <UnsavedChangesModal
        {...leaveDialogProps}
        cancelLabel="Düzenlemeye Dön"
        confirmLabel="Kaydetmeden Çık"
      />
    </div>
  );
}
