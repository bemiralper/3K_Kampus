'use client';

import { useEffect, useId, useRef, useState } from 'react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  Clock,
  Download,
  MessageSquare,
  MoreHorizontal,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { TelafiGroupBy, TelafiRailFilter, TelafiTab } from './telafiUtils';

type Props = {
  tab: TelafiTab;
  onTabChange: (t: TelafiTab) => void;
  tabCounts: Record<TelafiTab, number>;
  distribution: {
    total: number;
    kurum: number;
    ogrenci: number;
    iptal: number;
    stale60: number;
    waPending: number;
  };
  railFilter: TelafiRailFilter;
  onRailFilterChange: (f: TelafiRailFilter) => void;
  search: string;
  onSearchChange: (q: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement>;
  sourceFilter: string;
  onSourceFilterChange: (v: string) => void;
  teacherFilter: string;
  onTeacherFilterChange: (v: string) => void;
  dersFilter: string;
  onDersFilterChange: (v: string) => void;
  ageFilter: string;
  onAgeFilterChange: (v: string) => void;
  availableTeachers: { id: number; name: string }[];
  availableDersler: { id: number; label: string }[];
  groupBy: TelafiGroupBy;
  onGroupByChange: (g: TelafiGroupBy) => void;
  useKisaAd: boolean;
  onToggleKisaAd: () => void;
  loading: boolean;
  pdfBusy: boolean;
  hasRows: boolean;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  onExportPdf: () => void;
  onRefresh: () => void;
  onOpenMobileSummary: () => void;
};

export default function TelafiToolbar(props: Props) {
  const {
    tab,
    onTabChange,
    tabCounts,
    distribution,
    railFilter,
    onRailFilterChange,
    search,
    onSearchChange,
    searchInputRef,
    sourceFilter,
    onSourceFilterChange,
    teacherFilter,
    onTeacherFilterChange,
    dersFilter,
    onDersFilterChange,
    ageFilter,
    onAgeFilterChange,
    availableTeachers,
    availableDersler,
    groupBy,
    onGroupByChange,
    useKisaAd,
    onToggleKisaAd,
    loading,
    pdfBusy,
    hasRows,
    hasActiveFilters,
    onClearFilters,
    onExportPdf,
    onRefresh,
    onOpenMobileSummary,
  } = props;

  const uid = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const totalForBar = Math.max(distribution.total, 1);
  const toggleRail = (target: TelafiRailFilter) =>
    onRailFilterChange(railFilter === target ? '' : target);

  return (
    <>
      <header className="owb-topbar">
        <div className="owb-topbar-left">
          <div className="owb-preset-group tfw-tabs" role="tablist" aria-label="Telafi görünüm sekmeleri">
            {(
              [
                ['kuyruk', `Kuyruk (${tabCounts.kuyruk})`],
                ['planlanan', `Planlanan (${tabCounts.planlanan})`],
                ['tamamlanan', `Tamamlanan (${tabCounts.tamamlanan})`],
                ['vazgecilen', `Vazgeçilen (${tabCounts.vazgecilen})`],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                aria-controls="tfw-workspace-panel"
                className={`owb-preset-btn${tab === k ? ' is-active' : ''}`}
                onClick={() => onTabChange(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="owb-topbar-right">
          <button
            type="button"
            className="owb-btn owb-mobile-summary-btn"
            onClick={onOpenMobileSummary}
          >
            <Sparkles size={13} strokeWidth={1.9} /> Özet
          </button>

          <button
            type="button"
            className="owb-btn"
            disabled={pdfBusy || !hasRows}
            onClick={onExportPdf}
          >
            <Download size={14} strokeWidth={2} />
            {pdfBusy ? 'Hazırlanıyor…' : 'Takip PDF'}
          </button>

          <div className="owb-popover-anchor" ref={menuRef}>
            <button
              type="button"
              className="owb-btn owb-btn-icon"
              aria-label="Diğer işlemler"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <MoreHorizontal size={16} strokeWidth={2} />
            </button>
            {menuOpen && (
              <div className="owb-popover is-right is-menu" role="menu">
                <div className="owb-menu-section-label">Tercihler</div>
                <div className="owb-menu-row">
                  <div className="owb-menu-copy">
                    <strong>Ders adı</strong>
                    <span>{useKisaAd ? 'Kısa (Fizik)' : 'Tam (Fizik-1)'}</span>
                  </div>
                  <div className="owb-mini-seg" role="group" aria-label="Ders adı biçimi">
                    <button
                      type="button"
                      className={!useKisaAd ? 'is-active' : ''}
                      onClick={() => {
                        if (useKisaAd) onToggleKisaAd();
                      }}
                    >
                      Tam
                    </button>
                    <button
                      type="button"
                      className={useKisaAd ? 'is-active' : ''}
                      onClick={() => {
                        if (!useKisaAd) onToggleKisaAd();
                      }}
                    >
                      Kısa
                    </button>
                  </div>
                </div>
                <div className="owb-menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="owb-menu-card-item"
                  disabled={loading}
                  onClick={() => {
                    setMenuOpen(false);
                    onRefresh();
                  }}
                >
                  <span className="owb-menu-ico">
                    <RefreshCw size={14} strokeWidth={2} />
                  </span>
                  <span className="owb-menu-copy">
                    <strong>Listeyi Yenile</strong>
                    <span>Güncel telafi kayıtlarını getir</span>
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Queue distribution rail */}
      {tab === 'kuyruk' && (
        <div className="owb-rail-strip" aria-label="Telafi dağılımı ve hızlı filtreler">
          {distribution.total > 0 && (
            <div className="owb-rail-bar" aria-hidden="true">
              {distribution.kurum > 0 && (
                <span
                  className="owb-rail-seg is-miss"
                  style={{ width: `${(distribution.kurum / totalForBar) * 100}%` }}
                />
              )}
              {distribution.ogrenci > 0 && (
                <span
                  className="owb-rail-seg is-overdue"
                  style={{ width: `${(distribution.ogrenci / totalForBar) * 100}%` }}
                />
              )}
              {distribution.iptal > 0 && (
                <span
                  className="owb-rail-seg is-future"
                  style={{ width: `${(distribution.iptal / totalForBar) * 100}%` }}
                />
              )}
            </div>
          )}

          <div className="owb-rail-stats">
            <button
              type="button"
              className={`owb-stat-chip${railFilter === '' ? ' is-active' : ''}`}
              onClick={() => onRailFilterChange('')}
            >
              <strong>{distribution.total}</strong> bekleyen
            </button>
            {distribution.kurum > 0 && (
              <button
                type="button"
                className={`owb-stat-chip${railFilter === 'kurum' ? ' is-active' : ''}`}
                onClick={() => toggleRail('kurum')}
                title="Öğretmen gelmediği için kurumun borçlu olduğu telafiler"
              >
                <span className="owb-dot is-miss" />
                <strong>{distribution.kurum}</strong> öğrt. kaynaklı
              </button>
            )}
            {distribution.ogrenci > 0 && (
              <button
                type="button"
                className={`owb-stat-chip${railFilter === 'ogrenci' ? ' is-active' : ''}`}
                onClick={() => toggleRail('ogrenci')}
              >
                <span className="owb-dot is-overdue" />
                <strong>{distribution.ogrenci}</strong> öğr. kaynaklı
              </button>
            )}
            {distribution.stale60 > 0 && (
              <button
                type="button"
                className={`owb-stat-chip${railFilter === 'stale60' ? ' is-active' : ''}`}
                onClick={() => toggleRail('stale60')}
              >
                <Clock size={12} strokeWidth={2} />
                <strong>{distribution.stale60}</strong> 60+ gün
              </button>
            )}
            {distribution.waPending > 0 && (
              <button
                type="button"
                className={`owb-stat-chip${railFilter === 'wa_pending' ? ' is-active' : ''}`}
                onClick={() => toggleRail('wa_pending')}
                title="Henüz veliye WhatsApp bildirimi gitmemiş telafiler"
              >
                <MessageSquare size={12} strokeWidth={2} />
                <strong>{distribution.waPending}</strong> mesaj bekleyen
              </button>
            )}
          </div>
        </div>
      )}

      {/* Filter row */}
      <div className="owb-filterbar">
        <div className="owb-search-wrap">
          <Search size={14} strokeWidth={2} aria-hidden="true" style={{ color: 'var(--owb-muted)', flexShrink: 0 }} />
          <input
            ref={searchInputRef}
            id={`${uid}-search`}
            name="telafi-arama"
            type="text"
            aria-label="Öğrenci, ders veya öğretmen ara"
            placeholder="Ara: öğrenci, ders, öğretmen…"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          {search ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Aramayı temizle"
              style={{ border: 0, background: 'transparent', color: 'var(--owb-muted)', cursor: 'pointer', display: 'inline-flex', padding: 2 }}
            >
              <X size={13} strokeWidth={2} />
            </button>
          ) : (
            <kbd className="owb-kbd" aria-hidden="true">/</kbd>
          )}
        </div>

        {tab === 'kuyruk' && (
          <div className="owb-filter-select" style={{ flexBasis: 146, minWidth: 124 }}>
            <AuraSelect
              size="sm"
              ariaLabel="Kaynak filtresi"
              value={sourceFilter}
              onChange={onSourceFilterChange}
              options={[
                { value: '', label: 'Tüm kaynaklar' },
                { value: 'OGRETMEN_GELMEDI', label: 'Öğretmen Gelmedi' },
                { value: 'OGRENCI_GELMEDI', label: 'Öğrenci Gelmedi' },
                { value: 'IPTAL', label: 'İptal' },
              ]}
            />
          </div>
        )}

        <div className="owb-filter-select is-teacher">
          <AuraSelect
            size="sm"
            ariaLabel="Öğretmen filtresi"
            value={teacherFilter}
            onChange={onTeacherFilterChange}
            options={[
              { value: '', label: 'Tüm öğretmenler' },
              ...availableTeachers.map((t) => ({ value: String(t.id), label: t.name })),
            ]}
          />
        </div>

        <div className="owb-filter-select">
          <AuraSelect
            size="sm"
            ariaLabel="Ders filtresi"
            value={dersFilter}
            onChange={onDersFilterChange}
            options={[
              { value: '', label: 'Tüm dersler' },
              ...availableDersler.map((d) => ({ value: String(d.id), label: d.label })),
            ]}
          />
        </div>

        {tab === 'kuyruk' && (
          <div className="owb-filter-select" style={{ flexBasis: 130, minWidth: 108 }}>
            <AuraSelect
              size="sm"
              ariaLabel="Bekleme süresi filtresi"
              value={ageFilter}
              onChange={onAgeFilterChange}
              options={[
                { value: '', label: 'Tüm süreler' },
                { value: '0_7', label: 'Son 7 gün' },
                { value: '8_21', label: '8–21 gün' },
                { value: '22_60', label: '22–60 gün' },
                { value: '61_plus', label: '60+ gün' },
              ]}
            />
          </div>
        )}

        <div className="owb-filter-end">
          {hasActiveFilters && (
            <button
              type="button"
              className="owb-btn owb-btn-sm owb-btn-ghost"
              onClick={onClearFilters}
            >
              <X size={12} strokeWidth={2} /> Temizle
            </button>
          )}
          <div style={{ width: 146 }}>
            <AuraSelect
              size="sm"
              ariaLabel="Gruplama"
              value={groupBy}
              onChange={(v) => onGroupByChange(v as TelafiGroupBy)}
              options={[
                { value: 'yas', label: 'Süreye göre' },
                { value: 'ogrenci', label: 'Öğrenciye göre' },
                { value: 'ogretmen', label: 'Öğretmene göre' },
                { value: 'ders', label: 'Derse göre' },
              ]}
            />
          </div>
        </div>
      </div>
    </>
  );
}
