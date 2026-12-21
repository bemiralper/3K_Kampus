'use client';

import { useMemo, useState } from 'react';
import { Check, ChevronDown, Info, Search, Sparkles, X } from 'lucide-react';
import type { LookupItem } from '../types';
import a from './audiencePicker.module.css';

export type AudiencePickerProps = {
  sinifSeviyeleri: LookupItem[];
  siniflar: LookupItem[];
  denemePaketleri: LookupItem[];
  sinifSeviyesiIds: number[];
  sinifIds: number[];
  denemePaketiIds: number[];
  onToggleSeviye: (id: number) => void;
  onToggleSinif: (id: number) => void;
  onTogglePaket: (id: number) => void;
  /* İsteğe bağlı akıllı özet & kısayol özellikleri */
  examType?: string;
  totalCount?: number;
  previewLoading?: boolean;
  onClearAll?: () => void;
  onApplyPreset?: (seviyeIds: number[], paketIds?: number[], sinifIds?: number[]) => void;
};

type PresetDef = {
  id: string;
  label: string;
  seviyeIds: number[];
};

const norm = (v: string) =>
  v.trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');

function findSeviyeId(list: LookupItem[], match: (name: string) => boolean): number | null {
  const hit = list.find(item => match(norm(item.ad)));
  return hit ? hit.id : null;
}

/** Akıllı Kitle Oluşturucu — canlı kişi sayıları, kesişim/birleşim şeffaflığı ve sticky özet. */
export default function AudiencePicker({
  sinifSeviyeleri,
  siniflar,
  denemePaketleri,
  sinifSeviyesiIds,
  sinifIds,
  denemePaketiIds,
  onToggleSeviye,
  onToggleSinif,
  onTogglePaket,
  examType,
  totalCount,
  previewLoading = false,
  onClearAll,
  onApplyPreset,
}: AudiencePickerProps) {
  const [seviyeFilter, setSeviyeFilter] = useState<number | ''>('');
  const [classSearch, setClassSearch] = useState('');
  const [showOtherPackages, setShowOtherPackages] = useState(false);

  const selectedSeviyeSet = useMemo(() => new Set(sinifSeviyesiIds), [sinifSeviyesiIds]);
  const hasAnySelection = sinifSeviyesiIds.length > 0 || sinifIds.length > 0 || denemePaketiIds.length > 0;
  const showSummary = typeof totalCount === 'number';

  /* Sınav türüne göre tek tık hazır şablonlar */
  const presets = useMemo<PresetDef[]>(() => {
    if (!onApplyPreset || sinifSeviyeleri.length === 0) return [];
    const s12 = findSeviyeId(sinifSeviyeleri, n => n.startsWith('12'));
    const s11 = findSeviyeId(sinifSeviyeleri, n => n.startsWith('11'));
    const s8 = findSeviyeId(sinifSeviyeleri, n => n.startsWith('8'));
    const s7 = findSeviyeId(sinifSeviyeleri, n => n.startsWith('7'));
    const mezun = findSeviyeId(sinifSeviyeleri, n => n.includes('mezun'));

    const isLgs = examType === 'LGS' || examType === 'LGS_7';
    if (isLgs) {
      const items: PresetDef[] = [];
      if (s8) items.push({ id: 'lgs8', label: '8. Sınıf', seviyeIds: [s8] });
      if (s7) items.push({ id: 'lgs7', label: '7. Sınıf', seviyeIds: [s7] });
      return items;
    }

    const items: PresetDef[] = [];
    if (s12 && mezun) items.push({ id: 'yks', label: '12. Sınıf + Mezun', seviyeIds: [s12, mezun] });
    if (s12) items.push({ id: 's12', label: 'Sadece 12. Sınıf', seviyeIds: [s12] });
    if (mezun) items.push({ id: 'mezun', label: 'Sadece Mezun', seviyeIds: [mezun] });
    if (s11) items.push({ id: 's11', label: '11. Sınıf', seviyeIds: [s11] });
    return items;
  }, [examType, sinifSeviyeleri, onApplyPreset]);

  /* Paketleri seçili seviyeye göre "Uyumlu" ve "Diğer" olarak ayır */
  const { matchingPackages, otherPackages } = useMemo(() => {
    if (sinifSeviyesiIds.length === 0) {
      return { matchingPackages: denemePaketleri, otherPackages: [] as LookupItem[] };
    }
    const matching: LookupItem[] = [];
    const other: LookupItem[] = [];
    for (const pak of denemePaketleri) {
      const pSevs = pak.seviye_ids || [];
      if (pSevs.length === 0 || pSevs.some(id => selectedSeviyeSet.has(id))) {
        matching.push(pak);
      } else {
        other.push(pak);
      }
    }
    return { matchingPackages: matching, otherPackages: other };
  }, [denemePaketleri, sinifSeviyesiIds.length, selectedSeviyeSet]);

  /* Sınıf filtreleme (seviye segmented bar + arama) */
  const filteredSiniflar = useMemo(() => {
    const q = norm(classSearch);
    return siniflar.filter(si => {
      if (seviyeFilter !== '' && si.seviye_id !== seviyeFilter) return false;
      if (q && !norm(si.ad).includes(q)) return false;
      return true;
    });
  }, [siniflar, seviyeFilter, classSearch]);

  const selectedSeviyeler = useMemo(
    () => sinifSeviyeleri.filter(x => sinifSeviyesiIds.includes(x.id)),
    [sinifSeviyeleri, sinifSeviyesiIds],
  );
  const selectedPaketler = useMemo(
    () => denemePaketleri.filter(x => denemePaketiIds.includes(x.id)),
    [denemePaketleri, denemePaketiIds],
  );
  const selectedSiniflar = useMemo(
    () => siniflar.filter(x => sinifIds.includes(x.id)),
    [siniflar, sinifIds],
  );

  /* Düz Türkçe kural açıklaması (AND / OR şeffaflığı) */
  const formulaText = useMemo(() => {
    if (!hasAnySelection) return '';
    const parts: string[] = [];
    if (selectedSeviyeler.length > 0 && selectedPaketler.length > 0) {
      const sLbl = selectedSeviyeler.map(x => x.ad.trim()).join(' + ');
      const pLbl = selectedPaketler.map(x => x.ad.trim()).join(' + ');
      parts.push(`(${sLbl}) içinden (${pLbl}) paketine sahip olanlar`);
    } else if (selectedSeviyeler.length > 0) {
      parts.push(selectedSeviyeler.map(x => x.ad.trim()).join(' + '));
    } else if (selectedPaketler.length > 0) {
      parts.push(`${selectedPaketler.map(x => x.ad.trim()).join(' + ')} sahipleri`);
    }
    if (selectedSiniflar.length > 0) {
      const cLbl = selectedSiniflar.map(x => x.ad.trim()).join(', ');
      parts.push(parts.length > 0 ? `+ ${cLbl} (ek olarak)` : cLbl);
    }
    return parts.join(' ');
  }, [hasAnySelection, selectedSeviyeler, selectedPaketler, selectedSiniflar]);

  const isPresetActive = (p: PresetDef) =>
    denemePaketiIds.length === 0
    && sinifIds.length === 0
    && p.seviyeIds.length === sinifSeviyesiIds.length
    && p.seviyeIds.every(id => selectedSeviyeSet.has(id));

  const renderPackageTile = (p: LookupItem) => {
    const active = denemePaketiIds.includes(p.id);
    const count = p.student_count;
    const isZero = count === 0 && !active;
    return (
      <button
        key={p.id}
        type="button"
        aria-pressed={active}
        aria-label={`${p.ad}${typeof count === 'number' ? `, ${count} öğrenci` : ''}`}
        title={p.ad}
        className={`${a.tile} ${active ? a.tileOn : ''} ${isZero ? a.tileZero : ''}`}
        onClick={() => onTogglePaket(p.id)}
      >
        <span className={a.tileNameWrap}>
          <span className={a.tileCheck} aria-hidden="true">
            <Check size={11} strokeWidth={3} />
          </span>
          <span className={a.tileName} title={p.ad}>{p.ad}</span>
        </span>
        {typeof count === 'number' && (
          <span className={a.countBadge}>{count}</span>
        )}
      </button>
    );
  };

  const handleClear = () => {
    if (onClearAll) {
      onClearAll();
      return;
    }
    sinifSeviyesiIds.forEach(onToggleSeviye);
    denemePaketiIds.forEach(onTogglePaket);
    sinifIds.forEach(onToggleSinif);
  };

  return (
    <div className={a.wrap}>
      {presets.length > 0 && onApplyPreset && (
        <div className={a.presets}>
          <span className={a.presetsLabel}>
            <Sparkles size={13} />
            Hızlı seçim:
          </span>
          {presets.map(p => (
            <button
              key={p.id}
              type="button"
              className={`${a.presetBtn} ${isPresetActive(p) ? a.presetBtnActive : ''}`}
              onClick={() => onApplyPreset(p.seviyeIds, [], [])}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      <div className={`${a.layout} ${!showSummary ? a.layoutNoSummary : ''}`}>
        {/* ── Sol Bölge: Dengeli 3 Yatay Bölüm ──────────────────────────── */}
        <div className={a.leftCol}>
          {/* 1. Hedef Seviyeler */}
          <section className={a.section}>
            <div className={a.sectionHead}>
              <div className={a.sectionTitleWrap}>
                <h3 className={a.sectionTitle}>1. Hedef seviyeler</h3>
                <span className={a.sectionHint}>Birden çok seçilebilir</span>
              </div>
            </div>
            {sinifSeviyeleri.length === 0 ? (
              <p className={a.emptyText}>Bu şubede tanımlı seviye yok.</p>
            ) : (
              <div className={a.tileGrid}>
                {sinifSeviyeleri.map(sv => {
                  const active = sinifSeviyesiIds.includes(sv.id);
                  const count = sv.student_count;
                  const isZero = count === 0 && !active;
                  return (
                    <button
                      key={sv.id}
                      type="button"
                      aria-pressed={active}
                      aria-label={`${sv.ad.trim()}${typeof count === 'number' ? `, ${count} öğrenci` : ''}`}
                      title={sv.ad.trim()}
                      className={`${a.tile} ${active ? a.tileOn : ''} ${isZero ? a.tileZero : ''}`}
                      onClick={() => onToggleSeviye(sv.id)}
                    >
                      <span className={a.tileNameWrap}>
                        <span className={a.tileCheck} aria-hidden="true">
                          <Check size={11} strokeWidth={3} />
                        </span>
                        <span className={a.tileName}>{sv.ad.trim()}</span>
                      </span>
                      {typeof count === 'number' && (
                        <span className={a.countBadge}>{count}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2. Deneme Paketleri */}
          <section className={a.section}>
            <div className={a.sectionHead}>
              <div className={a.sectionTitleWrap}>
                <h3 className={a.sectionTitle}>2. Deneme paketleri</h3>
                <span className={a.sectionHint}>İsteğe bağlı daraltma</span>
              </div>
              {sinifSeviyesiIds.length > 0 ? (
                <span className={a.rulePill} title="Seviye ile birlikte seçilen paketler yalnızca her iki koşulu sağlayanları alır">
                  <Info size={11} />
                  Kesişim (VE)
                </span>
              ) : (
                <span className={`${a.rulePill} ${a.rulePillSoft}`}>Paket sahipleri</span>
              )}
            </div>

            {denemePaketleri.length === 0 ? (
              <p className={a.emptyText}>Bu şubede tanımlı deneme paketi yok.</p>
            ) : (
              <>
                <div className={a.packageGrid}>
                  {matchingPackages.map(renderPackageTile)}
                </div>
                {matchingPackages.length === 0 && (
                  <p className={a.emptyText}>Seçili seviyelere bağlı deneme paketi yok.</p>
                )}
                {otherPackages.length > 0 && (
                  <div className={a.moreWrap}>
                    <button
                      type="button"
                      className={a.moreToggle}
                      aria-expanded={showOtherPackages}
                      onClick={() => setShowOtherPackages(v => !v)}
                    >
                      <ChevronDown
                        size={13}
                        className={`${a.moreChevron} ${showOtherPackages ? a.moreChevronOpen : ''}`}
                      />
                      Diğer seviyelerdeki paketler ({otherPackages.length})
                    </button>
                    {showOtherPackages && (
                      <div className={a.packageGrid}>
                        {otherPackages.map(renderPackageTile)}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </section>

          {/* 3. Ek Sınıflar */}
          <section className={a.section}>
            <div className={a.sectionHead}>
              <div className={a.sectionTitleWrap}>
                <h3 className={a.sectionTitle}>3. Ek sınıflar</h3>
                <span className={a.sectionHint}>Seçili sınıflar her zaman listeye eklenir</span>
              </div>
              <span className={`${a.rulePill} ${a.rulePillSoft}`}>Ekleme (VEYA)</span>
            </div>

            {siniflar.length === 0 ? (
              <p className={a.emptyText}>Bu şubede tanımlı sınıf bulunamadı.</p>
            ) : (
              <>
                <div className={a.classTools}>
                  <div className={a.segBar} role="tablist" aria-label="Sınıf seviyesi filtresi">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={seviyeFilter === ''}
                      className={seviyeFilter === '' ? a.segBtnOn : a.segBtn}
                      onClick={() => setSeviyeFilter('')}
                    >
                      Tümü
                    </button>
                    {sinifSeviyeleri
                      .filter(sv => siniflar.some(si => si.seviye_id === sv.id))
                      .map(sv => (
                        <button
                          key={sv.id}
                          type="button"
                          role="tab"
                          aria-selected={seviyeFilter === sv.id}
                          className={seviyeFilter === sv.id ? a.segBtnOn : a.segBtn}
                          onClick={() => setSeviyeFilter(sv.id)}
                        >
                          {sv.ad.trim()}
                        </button>
                      ))}
                  </div>

                  <div className={a.searchBox}>
                    <Search size={13} className={a.searchIcon} />
                    <input
                      type="text"
                      className={a.searchInput}
                      placeholder="Sınıf ara…"
                      aria-label="Sınıf ara"
                      value={classSearch}
                      onChange={e => setClassSearch(e.target.value)}
                    />
                    {classSearch && (
                      <button
                        type="button"
                        className={a.searchClear}
                        aria-label="Aramayı temizle"
                        onClick={() => setClassSearch('')}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </div>

                {filteredSiniflar.length === 0 ? (
                  <p className={a.emptyText}>Filtreye uyan sınıf yok.</p>
                ) : (
                  <div className={a.classGrid}>
                    {filteredSiniflar.map(si => {
                      const active = sinifIds.includes(si.id);
                      const count = si.student_count;
                      const alreadyCovered = Boolean(
                        denemePaketiIds.length === 0
                        && si.seviye_id
                        && selectedSeviyeSet.has(si.seviye_id),
                      );
                      return (
                        <button
                          key={si.id}
                          type="button"
                          aria-pressed={active}
                          aria-label={`${si.ad}${alreadyCovered && !active ? ', dahil' : ''}${typeof count === 'number' ? `, ${count} öğrenci` : ''}`}
                          className={`${a.tile} ${active ? a.tileOn : ''} ${count === 0 && !active ? a.tileZero : ''}`}
                          onClick={() => onToggleSinif(si.id)}
                          title={alreadyCovered ? `${si.ad} — Seçili seviye bu sınıfı zaten kapsıyor` : si.ad}
                        >
                          <span className={a.tileNameWrap}>
                            <span className={a.tileCheck} aria-hidden="true">
                              <Check size={11} strokeWidth={3} />
                            </span>
                            <span className={a.tileName}>{si.ad}</span>
                          </span>
                          <span className={a.tileMeta}>
                            {alreadyCovered && !active && <span className={a.includedTag}>Dahil</span>}
                            {typeof count === 'number' && (
                              <span className={a.countBadge}>{count}</span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        {/* ── Sağ Bölge: Sticky Canlı Özet Paneli ───────────────────────── */}
        {showSummary && (
          <aside className={a.summary} aria-live="polite">
            <div className={a.summaryHead}>
              <span className={a.summaryTitle}>Kitle özeti</span>
              {hasAnySelection && (
                <button type="button" className={a.clearBtn} onClick={handleClear}>
                  Temizle
                </button>
              )}
            </div>

            <div className={`${a.countHero} ${hasAnySelection && !previewLoading && totalCount === 0 ? a.countHeroWarn : ''}`}>
              <span className={a.countNum}>
                {!hasAnySelection ? '0' : previewLoading ? '…' : totalCount}
              </span>
              <span className={a.countUnit}>benzersiz öğrenci</span>
            </div>

            {!hasAnySelection ? (
              <p className={a.emptyText}>
                En az bir seviye, deneme paketi veya sınıf seçin.
              </p>
            ) : (
              <>
                <div className={`${a.formula} ${!previewLoading && totalCount === 0 ? a.formulaWarn : ''}`}>
                  {!previewLoading && totalCount === 0
                    ? `Bu kurala uyan öğrenci yok: ${formulaText}`
                    : formulaText}
                </div>

                <div className={a.chipGroups}>
                  {selectedSeviyeler.length > 0 && (
                    <div className={a.chipGroup}>
                      <span className={a.chipGroupLabel}>Seviyeler</span>
                      <div className={a.selectedChips}>
                        {selectedSeviyeler.map(sv => (
                          <span key={sv.id} className={a.selChip}>
                            <span>{sv.ad.trim()}</span>
                            <button
                              type="button"
                              className={a.selChipRemove}
                              aria-label={`${sv.ad.trim()} kaldır`}
                              onClick={() => onToggleSeviye(sv.id)}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedPaketler.length > 0 && (
                    <div className={a.chipGroup}>
                      <span className={a.chipGroupLabel}>Deneme paketleri</span>
                      <div className={a.selectedChips}>
                        {selectedPaketler.map(pak => (
                          <span key={pak.id} className={a.selChip}>
                            <span title={pak.ad}>{pak.ad}</span>
                            <button
                              type="button"
                              className={a.selChipRemove}
                              aria-label={`${pak.ad} kaldır`}
                              onClick={() => onTogglePaket(pak.id)}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedSiniflar.length > 0 && (
                    <div className={a.chipGroup}>
                      <span className={a.chipGroupLabel}>Ek sınıflar</span>
                      <div className={a.selectedChips}>
                        {selectedSiniflar.map(si => (
                          <span key={si.id} className={a.selChip}>
                            <span>{si.ad}</span>
                            <button
                              type="button"
                              className={a.selChipRemove}
                              aria-label={`${si.ad} kaldır`}
                              onClick={() => onToggleSinif(si.id)}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            <p className={a.summaryNote}>
              Aynı öğrenci bir kez sayılır; günübirlik deneme kayıtları otomatik hariç tutulur.
            </p>
          </aside>
        )}
      </div>
    </div>
  );
}
