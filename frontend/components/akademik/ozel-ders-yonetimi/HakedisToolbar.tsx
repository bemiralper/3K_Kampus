'use client';

import { useEffect, useId, useRef, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  MoreHorizontal,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import type { HakedisAcikDonem } from '@/lib/ozel-ders-api';
import {
  moneyFmt,
  monthShortLabel,
  type HakedisGroupBy,
  type HakedisRailFilter,
  type HakedisTab,
} from './hakedisUtils';

dayjs.locale('tr');

type Props = {
  period: dayjs.Dayjs;
  onChangePeriod: (next: dayjs.Dayjs) => void;
  onJumpToPeriod: (yil: number, ay: number) => void;
  openPeriods: HakedisAcikDonem[];
  currentMonthMissingCount: number;
  tab: HakedisTab;
  onTabChange: (t: HakedisTab) => void;
  tabCounts: Record<HakedisTab, number>;
  distribution: {
    total: number;
    inceleme: number;
    taslak: number;
    onayli: number;
    bordro: number;
    ucretsiz: number;
    iptal: number;
  };
  railFilter: HakedisRailFilter;
  onRailFilterChange: (f: HakedisRailFilter) => void;
  search: string;
  onSearchChange: (q: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement>;
  teacherFilter: string;
  onTeacherFilterChange: (v: string) => void;
  studentFilter: string;
  onStudentFilterChange: (v: string) => void;
  dersFilter: string;
  onDersFilterChange: (v: string) => void;
  typeFilter: string;
  onTypeFilterChange: (v: string) => void;
  availableTeachers: { id: number; name: string }[];
  availableStudents: { id: number; name: string }[];
  availableDersler: { id: number; label: string }[];
  groupBy: HakedisGroupBy;
  onGroupByChange: (g: HakedisGroupBy) => void;
  useKisaAd: boolean;
  onToggleKisaAd: () => void;
  canManage: boolean;
  loading: boolean;
  busy: boolean;
  bulkRecalcBusy: boolean;
  hasRows: boolean;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  onBulkRecalculate: () => void;
  onOpenMultiRecalc: () => void;
  onOpenRules: () => void;
  onExport: (format: 'xlsx' | 'pdf') => void;
  onRefresh: () => void;
  onOpenMobileSummary: () => void;
};

export default function HakedisToolbar(props: Props) {
  const {
    period,
    onChangePeriod,
    onJumpToPeriod,
    openPeriods,
    currentMonthMissingCount,
    tab,
    onTabChange,
    tabCounts,
    distribution,
    railFilter,
    onRailFilterChange,
    search,
    onSearchChange,
    searchInputRef,
    teacherFilter,
    onTeacherFilterChange,
    studentFilter,
    onStudentFilterChange,
    dersFilter,
    onDersFilterChange,
    typeFilter,
    onTypeFilterChange,
    availableTeachers,
    availableStudents,
    availableDersler,
    groupBy,
    onGroupByChange,
    useKisaAd,
    onToggleKisaAd,
    canManage,
    loading,
    busy,
    bulkRecalcBusy,
    hasRows,
    hasActiveFilters,
    onClearFilters,
    onBulkRecalculate,
    onOpenMultiRecalc,
    onOpenRules,
    onExport,
    onRefresh,
    onOpenMobileSummary,
  } = props;

  const uid = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen && !exportOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) setExportOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen, exportOpen]);

  const totalForBar = Math.max(distribution.total, 1);
  const toggleRail = (target: HakedisRailFilter) =>
    onRailFilterChange(railFilter === target ? '' : target);

  const hasOpenCalcMonths = openPeriods.some((p) => p.missing_count > 0 || p.inceleme_count > 0);
  const openDraftTotal = openPeriods.reduce((s, p) => s + p.taslak_count, 0);
  const openDraftAmount = openPeriods.reduce((s, p) => s + p.taslak_total, 0);
  const openMissingTotal = openPeriods.reduce((s, p) => s + p.missing_count, 0);
  const openReviewTotal = openPeriods.reduce((s, p) => s + p.inceleme_count, 0);

  return (
    <>
      <header className="owb-topbar">
        <div className="owb-topbar-left">
          <div className="owb-datenav" role="group" aria-label="Dönem seçici">
            <button
              type="button"
              className="owb-icon-btn"
              aria-label="Önceki ay"
              disabled={busy || (period.year() === 2000 && period.month() === 0)}
              onClick={() => onChangePeriod(period.subtract(1, 'month'))}
            >
              <ChevronLeft size={15} strokeWidth={2.2} />
            </button>
            <span className="hkw-month-label">{period.locale('tr').format('MMMM YYYY')}</span>
            <button
              type="button"
              className="owb-icon-btn"
              aria-label="Sonraki ay"
              disabled={busy || (period.year() === 2100 && period.month() === 11)}
              onClick={() => onChangePeriod(period.add(1, 'month'))}
            >
              <ChevronRight size={15} strokeWidth={2.2} />
            </button>
          </div>

          <div className="owb-preset-group hkw-tabs" role="tablist" aria-label="Hakediş görünüm sekmeleri">
            {(
              [
                ['kuyruk', `Kuyruk (${tabCounts.kuyruk})`],
                ['ogretmenler', `Öğretmenler (${tabCounts.ogretmenler})`],
                ['bordro', `Bordroda (${tabCounts.bordro})`],
                ['ucretsiz', `Ücretsiz (${tabCounts.ucretsiz})`],
                ['tumu', `Tümü (${tabCounts.tumu})`],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                aria-controls="hkw-workspace-panel"
                className={`owb-preset-btn${tab === k ? ' is-active' : ''}`}
                onClick={() => onTabChange(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="owb-topbar-right">
          {canManage && (currentMonthMissingCount + distribution.inceleme + distribution.ucretsiz + distribution.taslak) > 0 && (
            <button
              type="button"
              className="owb-btn owb-btn-primary"
              disabled={busy || bulkRecalcBusy}
              onClick={onBulkRecalculate}
              title="Seçili aydaki eksik, inceleme, ücretsiz ve taslak kayıtları tek tıkla yeniden hesaplar (onaylı ve bordroya işlenmiş satırlara dokunmaz)."
            >
              <RefreshCw size={14} strokeWidth={2.1} />
              {bulkRecalcBusy
                ? 'Hesaplanıyor…'
                : `Tümünü Hesapla (${currentMonthMissingCount + distribution.inceleme + distribution.ucretsiz + distribution.taslak})`}
            </button>
          )}
          <button
            type="button"
            className="owb-btn owb-mobile-summary-btn"
            onClick={onOpenMobileSummary}
          >
            <Sparkles size={13} strokeWidth={1.9} /> Özet
          </button>

          <div className="owb-popover-anchor" ref={exportRef}>
            <button
              type="button"
              className="owb-btn"
              disabled={busy || !hasRows}
              aria-expanded={exportOpen}
              onClick={() => setExportOpen((v) => !v)}
            >
              <Download size={14} strokeWidth={2} /> Dışa Aktar
            </button>
            {exportOpen && (
              <div className="owb-popover is-right is-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="owb-menu-card-item"
                  onClick={() => {
                    setExportOpen(false);
                    onExport('xlsx');
                  }}
                >
                  <span className="owb-menu-ico"><Download size={14} /></span>
                  <span className="owb-menu-copy">
                    <strong>Excel (.xlsx)</strong>
                    <span>Detay + öğretmen özet sayfası</span>
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="owb-menu-card-item"
                  onClick={() => {
                    setExportOpen(false);
                    onExport('pdf');
                  }}
                >
                  <span className="owb-menu-ico"><Download size={14} /></span>
                  <span className="owb-menu-copy">
                    <strong>PDF (A4 Yatay)</strong>
                    <span>Kurumsal logolu özet ve detay rapor</span>
                  </span>
                </button>
              </div>
            )}
          </div>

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
                {canManage && (
                  <button
                    type="button"
                    role="menuitem"
                    className="owb-menu-card-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenRules();
                    }}
                  >
                    <span className="owb-menu-ico"><Settings2 size={14} strokeWidth={2} /></span>
                    <span className="owb-menu-copy">
                      <strong>Ücret Kuralları</strong>
                      <span>Etkin mesai ve online kurallar</span>
                    </span>
                  </button>
                )}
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
                  <span className="owb-menu-ico"><RefreshCw size={14} strokeWidth={2} /></span>
                  <span className="owb-menu-copy">
                    <strong>Listeyi Yenile</strong>
                    <span>Seçili dönemi yeniden yükle</span>
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Cross-month open periods warning */}
      {(openPeriods.length > 0 || (canManage && currentMonthMissingCount > 0)) && (
        <div className="hkw-open-banner" role="status">
          <div className="hkw-open-head">
            <AlertTriangle size={14} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              {openPeriods.length > 0
                ? [
                    openDraftTotal > 0 ? `${openDraftTotal} onaysız taslak (${moneyFmt.format(openDraftAmount)})` : '',
                    openReviewTotal > 0 ? `${openReviewTotal} inceleme` : '',
                    openMissingTotal > 0 ? `${openMissingTotal} kayıtsız işlenmiş ders` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') + ' diğer aylarda bekliyor'
                : `Bu ayda hakediş kaydı olmayan ${currentMonthMissingCount} işlenmiş ders var`}
            </span>
          </div>
          <div className="hkw-open-chips">
            {openPeriods.slice(0, 6).map((p) => (
              <button
                key={`${p.yil}-${p.ay}`}
                type="button"
                className="hkw-period-chip"
                onClick={() => onJumpToPeriod(p.yil, p.ay)}
              >
                <strong>{monthShortLabel(p.yil, p.ay)}</strong>
                <span>
                  {[
                    p.taslak_count > 0 ? `${p.taslak_count}T` : '',
                    p.inceleme_count > 0 ? `${p.inceleme_count}İ` : '',
                    p.missing_count > 0 ? `${p.missing_count}E` : '',
                    p.onayli_count > 0 ? `${p.onayli_count}O` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            ))}
            {canManage && currentMonthMissingCount > 0 && (
              <button
                type="button"
                className="owb-btn owb-btn-sm owb-btn-primary"
                disabled={busy || bulkRecalcBusy}
                onClick={onBulkRecalculate}
              >
                <RefreshCw size={12} strokeWidth={2.2} />
                {bulkRecalcBusy ? 'Hesaplanıyor…' : `Bu ayı hesapla (${currentMonthMissingCount})`}
              </button>
            )}
            {canManage && hasOpenCalcMonths && (
              <button
                type="button"
                className="owb-btn owb-btn-sm"
                disabled={busy || bulkRecalcBusy}
                onClick={onOpenMultiRecalc}
              >
                Açık ayları hesapla
              </button>
            )}
          </div>
        </div>
      )}

      {/* Distribution rail */}
      <div className="owb-rail-strip" aria-label="Hakediş dağılımı ve hızlı filtreler">
        {distribution.total > 0 && (
          <div className="owb-rail-bar" aria-hidden="true">
            {distribution.inceleme > 0 && (
              <span
                className="owb-rail-seg is-miss"
                style={{ width: `${(distribution.inceleme / totalForBar) * 100}%` }}
              />
            )}
            {distribution.taslak > 0 && (
              <span
                className="owb-rail-seg is-overdue"
                style={{ width: `${(distribution.taslak / totalForBar) * 100}%` }}
              />
            )}
            {distribution.onayli > 0 && (
              <span
                className="owb-rail-seg is-done"
                style={{ width: `${(distribution.onayli / totalForBar) * 100}%` }}
              />
            )}
            {distribution.bordro > 0 && (
              <span
                className="owb-rail-seg is-live"
                style={{ width: `${(distribution.bordro / totalForBar) * 100}%` }}
              />
            )}
            {distribution.ucretsiz + distribution.iptal > 0 && (
              <span
                className="owb-rail-seg is-future"
                style={{ width: `${((distribution.ucretsiz + distribution.iptal) / totalForBar) * 100}%` }}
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
            <strong>{distribution.total}</strong> toplam
          </button>
          {distribution.inceleme > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'INCELEME' ? ' is-active' : ''}`}
              onClick={() => toggleRail('INCELEME')}
            >
              <span className="owb-dot is-miss" />
              <strong>{distribution.inceleme}</strong> inceleme
            </button>
          )}
          {distribution.taslak > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'TASLAK' ? ' is-active' : ''}`}
              onClick={() => toggleRail('TASLAK')}
            >
              <span className="owb-dot is-overdue" />
              <strong>{distribution.taslak}</strong> taslak
            </button>
          )}
          {distribution.onayli > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'ONAYLANDI' ? ' is-active' : ''}`}
              onClick={() => toggleRail('ONAYLANDI')}
            >
              <span className="owb-dot is-done" />
              <strong>{distribution.onayli}</strong> onaylı
            </button>
          )}
          {distribution.bordro > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'BORDOYA_ISLENDI' ? ' is-active' : ''}`}
              onClick={() => toggleRail('BORDOYA_ISLENDI')}
            >
              <span className="owb-dot is-live" />
              <strong>{distribution.bordro}</strong> bordroda
            </button>
          )}
          {distribution.ucretsiz > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'UCRETSIZ' ? ' is-active' : ''}`}
              onClick={() => toggleRail('UCRETSIZ')}
            >
              <strong>{distribution.ucretsiz}</strong> ücretsiz
            </button>
          )}
          {distribution.iptal > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'IPTAL' ? ' is-active' : ''}`}
              onClick={() => toggleRail('IPTAL')}
            >
              <strong>{distribution.iptal}</strong> iptal
            </button>
          )}
        </div>
      </div>

      {/* Filter row */}
      <div className="owb-filterbar">
        <div className="owb-search-wrap">
          <Search size={14} strokeWidth={2} aria-hidden="true" style={{ color: 'var(--owb-muted)', flexShrink: 0 }} />
          <input
            ref={searchInputRef}
            id={`${uid}-search`}
            name="hakedis-arama"
            type="text"
            aria-label="Öğretmen, öğrenci, ders veya açıklama ara"
            placeholder="Ara: öğretmen, öğrenci, ders…"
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

        <div className="owb-filter-select hkw-select-md">
          <AuraSelect
            size="sm"
            ariaLabel="Öğrenci filtresi"
            value={studentFilter}
            onChange={onStudentFilterChange}
            options={[
              { value: '', label: 'Tüm öğrenciler' },
              ...availableStudents.map((s) => ({ value: String(s.id), label: s.name })),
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

        <div className="owb-filter-select hkw-select-md">
          <AuraSelect
            size="sm"
            ariaLabel="Oturum türü filtresi"
            value={typeFilter}
            onChange={onTypeFilterChange}
            options={[
              { value: '', label: 'Tüm türler' },
              { value: 'OZEL', label: 'Özel Ders' },
              { value: 'TELAFI', label: 'Telafi' },
              { value: 'EK', label: 'Ek Ders' },
              { value: 'ETUT', label: 'Etüt' },
            ]}
          />
        </div>

        <div className="owb-filter-end">
          {hasActiveFilters && (
            <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onClearFilters}>
              <X size={12} strokeWidth={2} /> Temizle
            </button>
          )}
          {tab !== 'ogretmenler' && (
            <div style={{ width: 146 }}>
              <AuraSelect
                size="sm"
                ariaLabel="Gruplama"
                value={groupBy}
                onChange={(v) => onGroupByChange(v as HakedisGroupBy)}
                options={[
                  { value: 'durum', label: 'Duruma göre' },
                  { value: 'ogretmen', label: 'Öğretmene göre' },
                  { value: 'tarih', label: 'Tarihe göre' },
                  { value: 'ders', label: 'Derse göre' },
                ]}
              />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
