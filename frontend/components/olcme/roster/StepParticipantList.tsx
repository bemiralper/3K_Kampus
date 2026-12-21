'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  Filter,
  RotateCcw,
  Search,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { resolveCoachPhotoUrl } from '@/lib/coach-media';
import { examApi } from '../api';
import type { PreviewStudent } from '../types';
import s from './stepParticipantList.module.css';

type SortKey = 'soyad' | 'ad' | 'sinif' | 'okul_no';
type GroupFilter = '' | 'HAFTA_ICI' | 'HAFTA_SONU' | 'manual';
type TabMode = 'active' | 'removed';

const SORT_LABELS: Record<SortKey, string> = {
  soyad: 'Soyad (A–Z)',
  ad: 'Ad (A–Z)',
  sinif: 'Sınıf',
  okul_no: 'Okul no',
};

const PAGE_STEP = 50;

const normTr = (v: string) =>
  (v || '').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');

function initials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr');
}

function StudentAvatar({ foto, name, small = false }: { foto?: string | null; name: string; small?: boolean }) {
  const [broken, setBroken] = useState(false);
  const src = resolveCoachPhotoUrl(foto);
  return (
    <span className={`${s.avatar} ${small ? s.avatarSm : ''}`} aria-hidden="true">
      {src && !broken ? (
        <img src={src} alt="" onError={() => setBroken(true)} />
      ) : (
        initials(name)
      )}
    </span>
  );
}

export type StepParticipantListProps = {
  activeStudents: PreviewStudent[];
  removedStudents: PreviewStudent[];
  loading: boolean;
  hasAudienceRule: boolean;
  onRemoveIds: (ids: number[]) => void;
  onRestoreIds: (ids: number[]) => void;
  onAddManual: (student: PreviewStudent) => void;
  onGoAudience?: () => void;
};

/** Adım 3 — Modern Katılımcı Kontrol Masası (arama, filtre, toplu işlem, geri al, manuel ekleme). */
export default function StepParticipantList({
  activeStudents,
  removedStudents,
  loading,
  hasAudienceRule,
  onRemoveIds,
  onRestoreIds,
  onAddManual,
  onGoAudience,
}: StepParticipantListProps) {
  const [tab, setTab] = useState<TabMode>('active');
  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<GroupFilter>('');
  const [seviyeFilter, setSeviyeFilter] = useState('');
  const [sinifFilter, setSinifFilter] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('soyad');
  const [limit, setLimit] = useState(PAGE_STEP);
  const [selected, setSelected] = useState<Set<number>>(new Set());

  const [sortOpen, setSortOpen] = useState(false);
  const [classOpen, setClassOpen] = useState(false);
  const sortRef = useRef<HTMLDivElement>(null);
  const classRef = useRef<HTMLDivElement>(null);

  /* Öğrenci ekle popover state */
  const [addOpen, setAddOpen] = useState(false);
  const [addQuery, setAddQuery] = useState('');
  const [addHits, setAddHits] = useState<PreviewStudent[]>([]);
  const [addBusy, setAddBusy] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);
  const addInputRef = useRef<HTMLInputElement>(null);

  /* Undo bildirimi */
  const [undoMsg, setUndoMsg] = useState<{ text: string; ids: number[] } | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  const showUndo = (text: string, ids: number[]) => {
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setUndoMsg({ text, ids });
    undoTimerRef.current = window.setTimeout(() => setUndoMsg(null), 5500);
  };

  useEffect(() => () => {
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
  }, []);

  /* Popover dışına tıklama / Escape */
  useEffect(() => {
    if (!addOpen && !sortOpen && !classOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (addOpen && addRef.current && !addRef.current.contains(target)) setAddOpen(false);
      if (sortOpen && sortRef.current && !sortRef.current.contains(target)) setSortOpen(false);
      if (classOpen && classRef.current && !classRef.current.contains(target)) setClassOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddOpen(false);
        setSortOpen(false);
        setClassOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [addOpen, sortOpen, classOpen]);

  useEffect(() => {
    if (addOpen) {
      window.setTimeout(() => addInputRef.current?.focus(), 40);
    }
  }, [addOpen]);

  /* Canlı manuel öğrenci arama */
  useEffect(() => {
    if (!addOpen) return;
    const trimmed = addQuery.trim();
    if (trimmed.length < 2) {
      setAddHits([]);
      setAddBusy(false);
      return;
    }
    const controller = new AbortController();
    setAddBusy(true);
    const timer = window.setTimeout(() => {
      examApi.searchCandidateStudents(trimmed, controller.signal)
        .then(rows => {
          setAddHits(rows);
          setAddBusy(false);
        })
        .catch(err => {
          if ((err as { name?: string })?.name === 'AbortError') return;
          setAddHits([]);
          setAddBusy(false);
        });
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [addOpen, addQuery]);

  /* Çıkarılanlar boşalırsa aktif sekmeye dön */
  useEffect(() => {
    if (tab === 'removed' && removedStudents.length === 0) setTab('active');
  }, [tab, removedStudents.length]);

  /* Sekme veya kaynak listesi değişince seçimi temizle */
  useEffect(() => {
    setSelected(new Set());
  }, [tab]);

  /* Sayımlar (KPI hapları) */
  const counts = useMemo(() => {
    let weekday = 0;
    let weekend = 0;
    let manual = 0;
    for (const st of activeStudents) {
      if (st.schedule_group === 'HAFTA_SONU') weekend += 1;
      else weekday += 1;
      if (st.source === 'manual') manual += 1;
    }
    return { weekday, weekend, manual };
  }, [activeStudents]);

  const activeIdSet = useMemo(() => new Set(activeStudents.map(x => x.student_id)), [activeStudents]);
  const removedIdSet = useMemo(() => new Set(removedStudents.map(x => x.student_id)), [removedStudents]);

  const sourceList = tab === 'active' ? activeStudents : removedStudents;

  const levels = useMemo(() => {
    const names = new Set<string>();
    for (const st of sourceList) {
      const label = (st.sinif_seviyesi || '').trim();
      if (label) names.add(label);
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'tr'));
  }, [sourceList]);

  const classes = useMemo(() => {
    const names = new Set<string>();
    for (const st of sourceList) {
      if (seviyeFilter && (st.sinif_seviyesi || '').trim() !== seviyeFilter) continue;
      const label = (st.sinif || '').trim();
      if (label) names.add(label);
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'tr'));
  }, [sourceList, seviyeFilter]);

  /* Filtrele + sırala */
  const filtered = useMemo(() => {
    const q = normTr(query);
    const out = sourceList.filter(st => {
      if (tab === 'active') {
        if (groupFilter === 'manual' && st.source !== 'manual') return false;
        if (groupFilter === 'HAFTA_ICI' && st.schedule_group === 'HAFTA_SONU') return false;
        if (groupFilter === 'HAFTA_SONU' && st.schedule_group !== 'HAFTA_SONU') return false;
      }
      if (seviyeFilter && (st.sinif_seviyesi || '').trim() !== seviyeFilter) return false;
      if (sinifFilter && (st.sinif || '').trim() !== sinifFilter) return false;
      if (q) {
        const hay = normTr(`${st.full_name} ${st.okul_no || ''} ${st.sinif || ''} ${st.sinif_seviyesi || ''}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    out.sort((a, b) => {
      if (sortBy === 'ad') {
        return (a.ad || '').localeCompare(b.ad || '', 'tr')
          || (a.soyad || '').localeCompare(b.soyad || '', 'tr');
      }
      if (sortBy === 'sinif') {
        return (a.sinif || 'ZZZ').localeCompare(b.sinif || 'ZZZ', 'tr')
          || (a.soyad || '').localeCompare(b.soyad || '', 'tr');
      }
      if (sortBy === 'okul_no') {
        return (a.okul_no || '999999').localeCompare(b.okul_no || '999999', 'tr', { numeric: true })
          || (a.soyad || '').localeCompare(b.soyad || '', 'tr');
      }
      return (a.soyad || '').localeCompare(b.soyad || '', 'tr')
        || (a.ad || '').localeCompare(b.ad || '', 'tr');
    });
    return out;
  }, [sourceList, tab, groupFilter, seviyeFilter, sinifFilter, query, sortBy]);

  const visible = filtered.slice(0, limit);
  const remaining = Math.max(0, filtered.length - visible.length);
  const hasFilters = Boolean(query.trim() || groupFilter || seviyeFilter || sinifFilter);

  const visibleAllSelected = visible.length > 0 && visible.every(st => selected.has(st.student_id));

  const toggleOne = (id: number) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelected(prev => {
      const next = new Set(prev);
      if (visibleAllSelected) {
        visible.forEach(st => next.delete(st.student_id));
      } else {
        visible.forEach(st => next.add(st.student_id));
      }
      return next;
    });
  };

  const clearFilters = () => {
    setQuery('');
    setGroupFilter('');
    setSeviyeFilter('');
    setSinifFilter('');
    setLimit(PAGE_STEP);
  };

  const handleRemove = (students: PreviewStudent[]) => {
    if (!students.length) return;
    const ids = students.map(x => x.student_id);
    onRemoveIds(ids);
    setSelected(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.delete(id));
      return next;
    });
    const label = students.length === 1
      ? `${students[0].full_name} çıkarıldı.`
      : `${students.length} öğrenci çıkarıldı.`;
    showUndo(label, ids);
  };

  const handleRestore = (ids: number[]) => {
    if (!ids.length) return;
    onRestoreIds(ids);
    setSelected(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.delete(id));
      return next;
    });
    if (undoMsg) setUndoMsg(null);
  };

  const handleSelectGroupPill = (next: GroupFilter) => {
    setTab('active');
    setGroupFilter(curr => (curr === next ? '' : next));
    setLimit(PAGE_STEP);
  };

  return (
    <div className={s.wrap}>
      {/* ── Üst Özet Hapları + Manuel Öğrenci Ekle ───────────────────────── */}
      <div className={s.topBar}>
        <div className={s.kpiStrip}>
          <button
            type="button"
            className={`${s.kpiPill} ${tab === 'active' && !groupFilter ? s.kpiPillOn : ''}`}
            onClick={() => { setTab('active'); setGroupFilter(''); }}
          >
            <span>Dahil</span>
            <span className={s.kpiCount}>{activeStudents.length}</span>
          </button>

          {counts.weekday > 0 && (
            <button
              type="button"
              className={`${s.kpiPill} ${tab === 'active' && groupFilter === 'HAFTA_ICI' ? s.kpiPillOn : ''}`}
              onClick={() => handleSelectGroupPill('HAFTA_ICI')}
            >
              <span>Hafta İçi</span>
              <span className={s.kpiCount}>{counts.weekday}</span>
            </button>
          )}

          {counts.weekend > 0 && (
            <button
              type="button"
              className={`${s.kpiPill} ${tab === 'active' && groupFilter === 'HAFTA_SONU' ? s.kpiPillOn : ''}`}
              onClick={() => handleSelectGroupPill('HAFTA_SONU')}
            >
              <span>Hafta Sonu</span>
              <span className={s.kpiCount}>{counts.weekend}</span>
            </button>
          )}

          {counts.manual > 0 && (
            <button
              type="button"
              className={`${s.kpiPill} ${s.kpiPillGood} ${tab === 'active' && groupFilter === 'manual' ? s.kpiPillOn : ''}`}
              onClick={() => handleSelectGroupPill('manual')}
            >
              <span>Manuel</span>
              <span className={s.kpiCount}>{counts.manual}</span>
            </button>
          )}

          {removedStudents.length > 0 && (
            <button
              type="button"
              className={`${s.kpiPill} ${s.kpiPillWarn} ${tab === 'removed' ? s.kpiPillOn : ''}`}
              onClick={() => setTab(curr => (curr === 'removed' ? 'active' : 'removed'))}
            >
              <span>Çıkarılan</span>
              <span className={s.kpiCount}>{removedStudents.length}</span>
            </button>
          )}
        </div>

        <div className={s.addWrap} ref={addRef}>
          <button
            type="button"
            className={s.addBtn}
            aria-expanded={addOpen}
            onClick={() => setAddOpen(v => !v)}
          >
            <UserPlus size={14} />
            Öğrenci ekle
          </button>

          {addOpen && (
            <div className={s.addPopover} role="dialog" aria-label="Listeye öğrenci ekle">
              <div className={s.addPopHead}>
                <span className={s.addPopTitle}>Listeye manuel öğrenci ekle</span>
                <button type="button" className={s.iconBtn} aria-label="Kapat" onClick={() => setAddOpen(false)}>
                  <X size={15} />
                </button>
              </div>
              <div className={s.searchBox} style={{ maxWidth: 'none', flex: 'none' }}>
                <Search size={13} className={s.searchIcon} />
                <input
                  ref={addInputRef}
                  type="text"
                  className={s.searchInput}
                  placeholder="Ad, soyad veya okul no…"
                  aria-label="Eklenecek öğrenciyi ara"
                  value={addQuery}
                  onChange={e => setAddQuery(e.target.value)}
                />
                {addQuery && (
                  <button
                    type="button"
                    className={s.searchClear}
                    aria-label="Aramayı temizle"
                    onClick={() => setAddQuery('')}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <div className={s.addHits}>
                {addQuery.trim().length < 2 ? (
                  <p className={s.addEmpty}>Aramak için en az 2 karakter yazın.</p>
                ) : addBusy ? (
                  <p className={s.addEmpty}>Aranıyor…</p>
                ) : addHits.length === 0 ? (
                  <p className={s.addEmpty}>Eşleşen aktif öğrenci bulunamadı.</p>
                ) : (
                  addHits.map(hit => {
                    const inActive = activeIdSet.has(hit.student_id);
                    const inRemoved = removedIdSet.has(hit.student_id);
                    const metaText = [hit.okul_no ? `#${hit.okul_no}` : '', hit.sinif || hit.sinif_seviyesi || 'Sınıfsız']
                      .filter(Boolean).join(' · ');
                    return (
                      <div key={hit.student_id} className={s.addHit}>
                        <div className={s.addHitInfo}>
                          <StudentAvatar foto={hit.profil_foto} name={hit.full_name} small />
                          <div className={s.addHitText}>
                            <strong>{hit.full_name}</strong>
                            <span>{metaText}</span>
                          </div>
                        </div>
                        {inActive ? (
                          <span className={s.addHitDone}>Listede</span>
                        ) : inRemoved ? (
                          <button
                            type="button"
                            className={s.addHitBtn}
                            onClick={() => handleRestore([hit.student_id])}
                          >
                            <RotateCcw size={11} />
                            Geri al
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={s.addHitBtn}
                            onClick={() => onAddManual({ ...hit, source: 'manual' })}
                          >
                            <UserPlus size={11} />
                            Ekle
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Ana Katılımcı Kartı ───────────────────────────────────────────── */}
      <section className={s.card}>
        <div className={s.toolbar}>
          <div className={s.toolbarRow}>
            <div className={s.tabs} role="tablist" aria-label="Liste görünümü">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'active'}
                className={tab === 'active' ? s.tabOn : s.tab}
                onClick={() => setTab('active')}
              >
                Aktif ({activeStudents.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'removed'}
                className={tab === 'removed' ? s.tabOn : s.tab}
                onClick={() => setTab('removed')}
              >
                Çıkarılanlar ({removedStudents.length})
              </button>
            </div>

            <div className={s.controls}>
              <div className={s.searchBox}>
                <Search size={13} className={s.searchIcon} />
                <input
                  type="text"
                  className={s.searchInput}
                  placeholder="Ad, okul no veya sınıf ara…"
                  aria-label="Katılımcı listesinde ara"
                  value={query}
                  onChange={e => { setQuery(e.target.value); setLimit(PAGE_STEP); }}
                />
                {query && (
                  <button
                    type="button"
                    className={s.searchClear}
                    aria-label="Aramayı temizle"
                    onClick={() => { setQuery(''); setLimit(PAGE_STEP); }}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              {classes.length > 1 && (
                <div className={s.menuWrap} ref={classRef}>
                  <button
                    type="button"
                    className={s.menuBtn}
                    aria-expanded={classOpen}
                    onClick={() => setClassOpen(v => !v)}
                  >
                    <Filter size={13} />
                    <span>{sinifFilter || 'Tüm sınıflar'}</span>
                    <ChevronDown size={13} />
                  </button>
                  {classOpen && (
                    <div className={s.menuList} role="menu">
                      <button
                        type="button"
                        className={!sinifFilter ? s.menuItemOn : s.menuItem}
                        onClick={() => { setSinifFilter(''); setClassOpen(false); setLimit(PAGE_STEP); }}
                      >
                        Tüm sınıflar
                        {!sinifFilter && <Check size={13} />}
                      </button>
                      {classes.map(cls => (
                        <button
                          key={cls}
                          type="button"
                          className={sinifFilter === cls ? s.menuItemOn : s.menuItem}
                          onClick={() => { setSinifFilter(cls); setClassOpen(false); setLimit(PAGE_STEP); }}
                        >
                          {cls}
                          {sinifFilter === cls && <Check size={13} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className={s.menuWrap} ref={sortRef}>
                <button
                  type="button"
                  className={s.menuBtn}
                  aria-expanded={sortOpen}
                  onClick={() => setSortOpen(v => !v)}
                >
                  <ArrowUpDown size={13} />
                  <span>{SORT_LABELS[sortBy]}</span>
                  <ChevronDown size={13} />
                </button>
                {sortOpen && (
                  <div className={s.menuList} role="menu">
                    {(Object.keys(SORT_LABELS) as SortKey[]).map(key => (
                      <button
                        key={key}
                        type="button"
                        className={sortBy === key ? s.menuItemOn : s.menuItem}
                        onClick={() => { setSortBy(key); setSortOpen(false); }}
                      >
                        {SORT_LABELS[key]}
                        {sortBy === key && <Check size={13} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {(levels.length > 1 || hasFilters) && (
            <div className={s.levelRow}>
              {levels.length > 1 && (
                <>
                  <button
                    type="button"
                    className={!seviyeFilter ? s.levelChipOn : s.levelChip}
                    onClick={() => { setSeviyeFilter(''); setSinifFilter(''); setLimit(PAGE_STEP); }}
                  >
                    Tüm seviyeler
                  </button>
                  {levels.map(lv => (
                    <button
                      key={lv}
                      type="button"
                      className={seviyeFilter === lv ? s.levelChipOn : s.levelChip}
                      onClick={() => { setSeviyeFilter(lv); setSinifFilter(''); setLimit(PAGE_STEP); }}
                    >
                      {lv}
                    </button>
                  ))}
                </>
              )}
              {hasFilters && (
                <button type="button" className={s.resetLink} onClick={clearFilters}>
                  Filtreyi temizle
                </button>
              )}
            </div>
          )}
        </div>

        {/* Toplu işlem şeridi */}
        {selected.size > 0 && (
          <div className={s.bulkBar}>
            <span className={s.bulkInfo}>{selected.size} öğrenci seçildi</span>
            <div className={s.bulkActions}>
              {tab === 'active' ? (
                <button
                  type="button"
                  className={s.bulkDanger}
                  onClick={() => handleRemove(activeStudents.filter(st => selected.has(st.student_id)))}
                >
                  Seçilenleri çıkar ({selected.size})
                </button>
              ) : (
                <button
                  type="button"
                  className={s.bulkGood}
                  onClick={() => handleRestore([...selected])}
                >
                  Seçilenleri geri al ({selected.size})
                </button>
              )}
              <button type="button" className={s.bulkGhost} onClick={() => setSelected(new Set())}>
                Vazgeç
              </button>
            </div>
          </div>
        )}

        {/* Çıkarılanlar sekmesinde tümünü geri al kolaylığı */}
        {tab === 'removed' && removedStudents.length > 0 && selected.size === 0 && (
          <div className={s.bulkBar}>
            <span className={s.bulkInfo}>
              {removedStudents.length} öğrenci bu sınavdan çıkarıldı; kayıt oluşturulmaz.
            </span>
            <button
              type="button"
              className={s.bulkGood}
              onClick={() => handleRestore(removedStudents.map(st => st.student_id))}
            >
              Tümünü geri al
            </button>
          </div>
        )}

        {/* İçerik */}
        {loading ? (
          <div className={s.rows} aria-busy="true" aria-label="Liste yükleniyor">
            {[0, 1, 2, 3, 4, 5].map(i => (
              <div key={i} className={s.skelRow}>
                <span className={s.skelBlock} style={{ width: 34, height: 34, borderRadius: 10 }} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span className={s.skelBlock} style={{ width: `${42 + (i % 3) * 14}%`, height: 13 }} />
                  <span className={s.skelBlock} style={{ width: `${26 + (i % 2) * 10}%`, height: 10 }} />
                </div>
                <span className={s.skelBlock} style={{ width: 72, height: 26, borderRadius: 8 }} />
              </div>
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className={s.empty}>
            {tab === 'removed' ? (
              <>
                <b>Çıkarılan öğrenci yok</b>
                <span>Listeden çıkardığınız öğrenciler burada görünür ve tek tıkla geri alınabilir.</span>
              </>
            ) : hasFilters ? (
              <>
                <b>Eşleşen öğrenci bulunamadı</b>
                <span>Arama veya filtre ölçütlerini değiştirin.</span>
                <button type="button" className={s.emptyBtn} onClick={clearFilters}>
                  Filtreyi temizle
                </button>
              </>
            ) : !hasAudienceRule ? (
              <>
                <b>Henüz kitle seçilmedi</b>
                <span>Bir önceki adımda seviye, paket veya sınıf seçin ya da üstten manuel öğrenci ekleyin.</span>
                {onGoAudience && (
                  <button type="button" className={s.emptyBtn} onClick={onGoAudience}>
                    Kitle adımına dön
                  </button>
                )}
              </>
            ) : (
              <>
                <b>Bu kitleye uyan öğrenci yok</b>
                <span>Kitle seçimini güncelleyin veya manuel öğrenci ekleyin.</span>
                {onGoAudience && (
                  <button type="button" className={s.emptyBtn} onClick={onGoAudience}>
                    Kitleyi düzenle
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <>
            <div className={s.listHead}>
              <button
                type="button"
                className={`${s.checkBtn} ${visibleAllSelected ? s.checkBtnOn : ''}`}
                aria-label={visibleAllSelected ? 'Görünenlerin seçimini kaldır' : 'Görünenleri seç'}
                onClick={toggleAllVisible}
              >
                <Check size={11} strokeWidth={3} />
              </button>
              <span style={{ textAlign: 'center' }}>#</span>
              <span>Öğrenci</span>
              <span className={s.listHeadRight}>Grup</span>
              <span className={s.listHeadRight}>İşlem</span>
            </div>

            <div className={s.rows}>
              {visible.map((st, idx) => {
                const checked = selected.has(st.student_id);
                const metaText = [
                  st.okul_no ? `#${st.okul_no}` : '',
                  st.sinif || st.sinif_seviyesi || 'Sınıfsız',
                ].filter(Boolean).join(' · ');
                const isWeekend = st.schedule_group === 'HAFTA_SONU';
                const isManual = st.source === 'manual';

                return (
                  <div
                    key={st.student_id}
                    className={`${s.row} ${checked ? s.rowSelected : ''}`}
                  >
                    <span className={s.checkWrap}>
                      <button
                        type="button"
                        className={`${s.checkBtn} ${checked ? s.checkBtnOn : ''}`}
                        aria-label={`${st.full_name} seç`}
                        aria-pressed={checked}
                        onClick={() => toggleOne(st.student_id)}
                      >
                        <Check size={11} strokeWidth={3} />
                      </button>
                    </span>

                    <span className={s.idx}>{idx + 1}</span>

                    <div className={s.studentCell}>
                      <StudentAvatar foto={st.profil_foto} name={st.full_name} />
                      <div className={s.studentText}>
                        <span className={s.name}>{st.full_name}</span>
                        <span className={s.meta}>{metaText}</span>
                      </div>
                    </div>

                    <div className={s.badges}>
                      {isManual && <span className={s.badgeManual}>Manuel</span>}
                      <span className={isWeekend ? s.badgeWeekend : s.badgeWeekday}>
                        {isWeekend ? 'Hafta Sonu' : 'Hafta İçi'}
                      </span>
                    </div>

                    <div className={s.actionCell}>
                      {tab === 'active' ? (
                        <button
                          type="button"
                          className={s.removeBtn}
                          aria-label={`${st.full_name} çıkar`}
                          onClick={() => handleRemove([st])}
                        >
                          <UserMinus size={13} />
                          Çıkar
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={s.restoreBtn}
                          aria-label={`${st.full_name} geri al`}
                          onClick={() => handleRestore([st.student_id])}
                        >
                          <RotateCcw size={13} />
                          Geri al
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {filtered.length > PAGE_STEP && (
              <div className={s.moreBar}>
                <span className={s.moreMeta}>
                  {visible.length} / {filtered.length} öğrenci gösteriliyor
                </span>
                {remaining > 0 && (
                  <div className={s.moreBtns}>
                    <button
                      type="button"
                      className={s.moreBtn}
                      onClick={() => setLimit(v => v + PAGE_STEP)}
                    >
                      +{Math.min(PAGE_STEP, remaining)} daha göster
                    </button>
                    <button
                      type="button"
                      className={s.moreBtn}
                      onClick={() => setLimit(filtered.length)}
                    >
                      Tümünü göster ({filtered.length})
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {/* ── Alt Undo Bildirimi ────────────────────────────────────────────── */}
      {undoMsg && (
        <div className={s.undoToast} role="status" aria-live="polite">
          <span>{undoMsg.text}</span>
          <button
            type="button"
            className={s.undoBtn}
            onClick={() => handleRestore(undoMsg.ids)}
          >
            Geri al
          </button>
        </div>
      )}
    </div>
  );
}
