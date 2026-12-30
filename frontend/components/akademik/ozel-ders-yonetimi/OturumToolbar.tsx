'use client';

import { useEffect, useId, useRef, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { AppDatePicker } from '@/components/ui';
import {
  AlertTriangle,
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  List,
  MessageSquare,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import type { OzelDersTatil } from '@/lib/ozel-ders-api';
import {
  formatRangeLabel,
  type DatePreset,
  type GroupByMode,
  type RailFilter,
  type WorkbenchView,
} from './oturumUtils';

dayjs.locale('tr');

type Props = {
  start: string;
  end: string;
  preset: DatePreset;
  onStep: (dir: -1 | 1) => void;
  onPreset: (p: Exclude<DatePreset, 'custom'>) => void;
  onCustomRange: (s: string, e: string) => void;
  view: WorkbenchView;
  onViewChange: (v: WorkbenchView) => void;
  groupBy: GroupByMode;
  onGroupByChange: (g: GroupByMode) => void;
  distribution: {
    total: number;
    overdue: number;
    live: number;
    done: number;
    miss: number;
    future: number;
    telafiPending: number;
    waPending: number;
  };
  railFilter: RailFilter;
  onRailFilterChange: (f: RailFilter) => void;
  holidays: OzelDersTatil[];
  holidayCounts: Record<string, number>;
  onOpenHoliday: (h: OzelDersTatil) => void;
  search: string;
  onSearchChange: (q: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement>;
  teacherFilter: string;
  onTeacherFilterChange: (v: string) => void;
  dersFilter: string;
  onDersFilterChange: (v: string) => void;
  turFilter: string;
  onTurFilterChange: (v: string) => void;
  availableTeachers: { id: number; name: string }[];
  availableDersler: { id: number; label: string }[];
  useKisaAd: boolean;
  onToggleKisaAd: () => void;
  waOnIslendi: boolean;
  onToggleWaOnIslendi: () => void;
  canWrite: boolean;
  loading: boolean;
  pdfBusy: boolean;
  hasRows: boolean;
  overdueCount: number;
  quickCloseOpen: boolean;
  onToggleQuickClose: () => void;
  onOpenCreate: () => void;
  onExportPdf: () => void;
  onRefresh: () => void;
  onOpenMobileSummary: () => void;
  onClearFilters: () => void;
  hasActiveFilters: boolean;
};

export default function OturumToolbar(props: Props) {
  const {
    start,
    end,
    preset,
    onStep,
    onPreset,
    onCustomRange,
    view,
    onViewChange,
    groupBy,
    onGroupByChange,
    distribution,
    railFilter,
    onRailFilterChange,
    holidays,
    holidayCounts,
    onOpenHoliday,
    search,
    onSearchChange,
    searchInputRef,
    teacherFilter,
    onTeacherFilterChange,
    dersFilter,
    onDersFilterChange,
    turFilter,
    onTurFilterChange,
    availableTeachers,
    availableDersler,
    useKisaAd,
    onToggleKisaAd,
    waOnIslendi,
    onToggleWaOnIslendi,
    canWrite,
    loading,
    pdfBusy,
    hasRows,
    overdueCount,
    quickCloseOpen,
    onToggleQuickClose,
    onOpenCreate,
    onExportPdf,
    onRefresh,
    onOpenMobileSummary,
    onClearFilters,
    hasActiveFilters,
  } = props;

  const uid = useId();
  const [rangeOpen, setRangeOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [draftStart, setDraftStart] = useState(start);
  const [draftEnd, setDraftEnd] = useState(end);
  const rangeRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftStart(start);
    setDraftEnd(end);
  }, [start, end]);

  useEffect(() => {
    if (!rangeOpen && !menuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (rangeOpen && rangeRef.current && !rangeRef.current.contains(e.target as Node)) {
        setRangeOpen(false);
      }
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setRangeOpen(false);
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [rangeOpen, menuOpen]);

  const totalForBar = Math.max(distribution.total, 1);
  const toggleRail = (target: RailFilter) =>
    onRailFilterChange(railFilter === target ? '' : target);

  return (
    <>
      <header className="owb-topbar">
        <div className="owb-topbar-left">
          <div className="owb-popover-anchor" ref={rangeRef}>
            <div className="owb-datenav" role="group" aria-label="Tarih aralığı gezgini">
              <button
                type="button"
                className="owb-datenav-step"
                onClick={() => onStep(-1)}
                aria-label="Önceki dönem"
              >
                <ChevronLeft size={15} strokeWidth={2} />
              </button>
              <button
                type="button"
                className="owb-datenav-label"
                onClick={() => setRangeOpen((v) => !v)}
                aria-expanded={rangeOpen}
                title="Özel tarih aralığı seç"
              >
                <Calendar size={13} strokeWidth={1.9} />
                {formatRangeLabel(start, end, preset)}
              </button>
              <button
                type="button"
                className="owb-datenav-step"
                onClick={() => onStep(1)}
                aria-label="Sonraki dönem"
              >
                <ChevronRight size={15} strokeWidth={2} />
              </button>
            </div>
            {rangeOpen && (
              <div className="owb-popover" role="dialog" aria-label="Özel tarih aralığı">
                <div className="owb-popover-grid">
                  <div className="owb-popover-field">
                    <label htmlFor={`${uid}-s`}>Başlangıç</label>
                    <AppDatePicker
                      id={`${uid}-s`}
                      ariaLabel="Başlangıç tarihi"
                      allowClear={false}
                      value={draftStart}
                      onChange={setDraftStart}
                    />
                  </div>
                  <div className="owb-popover-field">
                    <label htmlFor={`${uid}-e`}>Bitiş</label>
                    <AppDatePicker
                      id={`${uid}-e`}
                      ariaLabel="Bitiş tarihi"
                      allowClear={false}
                      value={draftEnd}
                      minDate={draftStart || undefined}
                      onChange={setDraftEnd}
                    />
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                  <button
                    type="button"
                    className="owb-btn owb-btn-sm owb-btn-ghost"
                    onClick={() => setRangeOpen(false)}
                  >
                    Vazgeç
                  </button>
                  <button
                    type="button"
                    className="owb-btn owb-btn-sm owb-btn-primary"
                    onClick={() => {
                      if (draftStart && draftEnd && draftEnd >= draftStart) {
                        onCustomRange(draftStart, draftEnd);
                        setRangeOpen(false);
                      }
                    }}
                  >
                    Uygula
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="owb-preset-group" role="tablist" aria-label="Hızlı aralık">
            {(
              [
                ['today', 'Bugün'],
                ['week', 'Hafta'],
                ['month', 'Ay'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={preset === k}
                aria-controls="owb-workspace-panel"
                className={`owb-preset-btn${preset === k ? ' is-active' : ''}`}
                onClick={() => onPreset(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="owb-topbar-right">
          <div className="owb-preset-group" role="tablist" aria-label="Görünüm modu">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'akis'}
              aria-controls="owb-workspace-panel"
              className={`owb-preset-btn${view === 'akis' ? ' is-active' : ''}`}
              onClick={() => onViewChange('akis')}
            >
              <List size={13} strokeWidth={2} /> Akış
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'saat'}
              aria-controls="owb-workspace-panel"
              className={`owb-preset-btn${view === 'saat' ? ' is-active' : ''}`}
              onClick={() => onViewChange('saat')}
            >
              <CalendarDays size={13} strokeWidth={1.9} /> Saat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'ogretmen'}
              aria-controls="owb-workspace-panel"
              className={`owb-preset-btn${view === 'ogretmen' ? ' is-active' : ''}`}
              onClick={() => onViewChange('ogretmen')}
            >
              <Columns3 size={13} strokeWidth={1.9} /> Öğretmen
            </button>
          </div>

          <button
            type="button"
            className={`owb-btn${view === 'ogretmen' ? '' : ' owb-mobile-summary-btn'}`}
            onClick={onOpenMobileSummary}
          >
            <Sparkles size={13} strokeWidth={1.9} /> Özet
          </button>

          {canWrite && (
            <button
              type="button"
              className="owb-btn owb-btn-primary"
              onClick={onOpenCreate}
            >
              <Plus size={14} strokeWidth={2.2} /> Ders Ekle
            </button>
          )}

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
                <div className="owb-menu-section-label">Dışa Aktar</div>
                <button
                  type="button"
                  role="menuitem"
                  className="owb-menu-card-item"
                  disabled={pdfBusy || !hasRows}
                  onClick={() => {
                    setMenuOpen(false);
                    onExportPdf();
                  }}
                >
                  <span className="owb-menu-ico is-accent">
                    <Download size={15} strokeWidth={2} />
                  </span>
                  <span className="owb-menu-copy">
                    <strong>{pdfBusy ? 'PDF hazırlanıyor…' : 'Yoklama PDF İndir'}</strong>
                    <span>İmzalı A4 föy · güne veya öğretmene göre</span>
                  </span>
                </button>

                <div className="owb-menu-sep" />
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

                {canWrite && (
                  <div className="owb-menu-row">
                    <div className="owb-menu-copy">
                      <strong>İşlendi onayında WA</strong>
                      <span>{waOnIslendi ? 'Veliye otomatik gönderilir' : 'Sessiz onayla (önerilen)'}</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={waOnIslendi}
                      aria-label="İşlendi onayında WhatsApp gönder"
                      className={`owb-switch${waOnIslendi ? ' is-on' : ''}`}
                      onClick={onToggleWaOnIslendi}
                    />
                  </div>
                )}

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
                    <span>Güncel oturum ve bildirimleri çek</span>
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Interactive distribution rail */}
      <div className="owb-rail-strip" aria-label="Dönem dağılımı ve filtreleri">
        {distribution.total > 0 && (
          <div className="owb-rail-bar" aria-hidden="true">
            {distribution.overdue > 0 && (
              <span
                className="owb-rail-seg is-overdue"
                style={{ width: `${(distribution.overdue / totalForBar) * 100}%` }}
              />
            )}
            {distribution.live > 0 && (
              <span
                className="owb-rail-seg is-live"
                style={{ width: `${(distribution.live / totalForBar) * 100}%` }}
              />
            )}
            {distribution.done > 0 && (
              <span
                className="owb-rail-seg is-done"
                style={{ width: `${(distribution.done / totalForBar) * 100}%` }}
              />
            )}
            {distribution.miss > 0 && (
              <span
                className="owb-rail-seg is-miss"
                style={{ width: `${(distribution.miss / totalForBar) * 100}%` }}
              />
            )}
            {distribution.future > 0 && (
              <span
                className="owb-rail-seg is-future"
                style={{ width: `${(distribution.future / totalForBar) * 100}%` }}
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
          {distribution.overdue > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'overdue' ? ' is-active' : ''}`}
              onClick={() => toggleRail('overdue')}
            >
              <span className="owb-dot is-overdue" />
              <strong>{distribution.overdue}</strong> gecikmiş
            </button>
          )}
          {distribution.live > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'live' ? ' is-active' : ''}`}
              onClick={() => toggleRail('live')}
            >
              <span className="owb-dot is-live" />
              <strong>{distribution.live}</strong> bugün
            </button>
          )}
          <button
            type="button"
            className={`owb-stat-chip${railFilter === 'done' ? ' is-active' : ''}`}
            onClick={() => toggleRail('done')}
          >
            <span className="owb-dot is-done" />
            <strong>{distribution.done}</strong> işlendi
          </button>
          {distribution.miss > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'miss' ? ' is-active' : ''}`}
              onClick={() => toggleRail('miss')}
            >
              <span className="owb-dot is-miss" />
              <strong>{distribution.miss}</strong> gelmedi/iptal
            </button>
          )}
          {distribution.future > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'future' ? ' is-active' : ''}`}
              onClick={() => toggleRail('future')}
            >
              <span className="owb-dot is-future" />
              <strong>{distribution.future}</strong> gelecek
            </button>
          )}
          {distribution.telafiPending > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'telafi_pending' ? ' is-active' : ''}`}
              onClick={() => toggleRail('telafi_pending')}
            >
              <RotateCcw size={12} strokeWidth={2} />
              <strong>{distribution.telafiPending}</strong> telafi bekleyen
            </button>
          )}
          {distribution.waPending > 0 && (
            <button
              type="button"
              className={`owb-stat-chip${railFilter === 'wa_pending' ? ' is-active' : ''}`}
              onClick={() => toggleRail('wa_pending')}
              title="Sonuçlanmış ancak henüz veliye WhatsApp mesajı gönderilmemiş dersler"
            >
              <MessageSquare size={12} strokeWidth={2} />
              <strong>{distribution.waPending}</strong> mesaj bekleyen
            </button>
          )}
        </div>

        {holidays.length > 0 && (
          <div className="owb-rail-alerts">
            {holidays.map((h) => {
              const cnt = holidayCounts[h.date] ?? 0;
              return (
                <button
                  key={h.date}
                  type="button"
                  className={`owb-alert-link${h.ozel_ders_aktif ? ' is-ok' : ''}`}
                  onClick={() => onOpenHoliday(h)}
                  title={`${h.title} — etkilenen dersleri sağ panelde gör (tarih filtreniz değişmez)`}
                >
                  <AlertTriangle size={12} strokeWidth={2} />
                  {dayjs(h.date).format('DD.MM')} {h.title}
                  {cnt > 0 ? ` (${cnt} ders)` : ''}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Compact single-purpose filter row */}
      <div className="owb-filterbar">
        <div className="owb-search-wrap">
          <Search size={14} strokeWidth={2} aria-hidden="true" style={{ color: 'var(--owb-muted)', flexShrink: 0 }} />
          <input
            ref={searchInputRef}
            id={`${uid}-search`}
            name="oturum-arama"
            type="text"
            aria-label="Öğrenci, ders, öğretmen veya derslik ara"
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
              ...availableDersler.map((d) => ({
                value: String(d.id),
                label: d.label,
              })),
            ]}
          />
        </div>

        <div className="owb-filter-select" style={{ flexBasis: 130, minWidth: 112 }}>
          <AuraSelect
            size="sm"
            ariaLabel="Oturum türü filtresi"
            value={turFilter}
            onChange={onTurFilterChange}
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
          {canWrite && waOnIslendi && (
            <button
              type="button"
              className="owb-filter-toggle is-active"
              title="İşlendi onayı veliye otomatik WhatsApp mesajı gönderir. Kapatmak için tıklayın."
              onClick={onToggleWaOnIslendi}
            >
              <MessageSquare size={12} strokeWidth={2} /> WA: Otomatik
            </button>
          )}
          {hasActiveFilters && (
            <button
              type="button"
              className="owb-btn owb-btn-sm owb-btn-ghost"
              onClick={onClearFilters}
            >
              <X size={12} strokeWidth={2} /> Temizle
            </button>
          )}

          {view === 'akis' && (
            <div style={{ width: 126 }}>
              <AuraSelect
                size="sm"
                ariaLabel="Gruplama"
                value={groupBy}
                onChange={(v) => onGroupByChange(v as GroupByMode)}
                options={[
                  { value: 'gun', label: 'Güne göre' },
                  { value: 'ogretmen', label: 'Öğretmene göre' },
                  { value: 'ogrenci', label: 'Öğrenciye göre' },
                ]}
              />
            </div>
          )}

          {canWrite && overdueCount > 0 && (
            <button
              type="button"
              className={`owb-btn owb-btn-sm ${quickCloseOpen ? 'owb-btn-primary' : 'owb-btn-amber'}`}
              onClick={onToggleQuickClose}
            >
              <Zap size={13} strokeWidth={2} />
              {quickCloseOpen ? 'Listeye Dön' : `Hızlı Kapat (${overdueCount})`}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
