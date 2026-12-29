'use client';

import { useRef, type RefObject } from 'react';
import Link from 'next/link';
import {
  resolveDersLabel,
  type BirebirOturum,
  type OgrenciDonemOzeti,
} from '@/lib/ozel-ders-api';
import { formatDateTr, formatWeekRangeTr } from './haftalikGridUtils';
import { ActionMenu, Badge, avatarGradient, initials } from './ozelDersUi';
import type { PickerStudentGroup } from './OgrenciOzelDersPanels';
import {
  IconAlertTriangle,
  IconBookOpen,
  IconCalendar,
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconClose,
  IconDownload,
  IconFileText,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSend,
  IconSliders,
  IconUsers,
  IconWand,
} from './icons';

export type OpsTab = 'program' | 'dersler' | 'ayarlar';
export type DersFilter =
  | 'all'
  | 'planlandi'
  | 'islenen'
  | 'iptal'
  | 'telafi'
  | 'telafi_bekliyor'
  | 'ek'
  | 'devamsiz';

type Props = {
  ogrenciId: number;
  ogrenciAd: string;
  listHref: string;
  summary: OgrenciDonemOzeti | null;
  donem: { baslangic: string; bitis: string };
  tab: OpsTab;
  programCount: number;
  slotCount: number;
  sessionCount: number;
  missingQuotaCount: number;
  todayPending: BirebirOturum[];
  telafiPendingCount: number;
  useKisaAd: boolean;
  weekStart: string;
  hasPrograms: boolean;
  canWrite?: boolean;
  loading: boolean;
  materializing: boolean;
  weekPdfBusy: boolean;
  exportBusy: boolean;
  busyOturumId: number | null;
  switcherOpen: boolean;
  switcherQ: string;
  switcherGroups: PickerStudentGroup[];
  pickerLoading: boolean;
  pickerLoaded: boolean;
  switcherRef: RefObject<HTMLDivElement>;
  switcherSearchRef: RefObject<HTMLInputElement>;
  onToggleSwitcher: () => void;
  onCloseSwitcher: () => void;
  onSwitcherSearchChange: (q: string) => void;
  onSelectStudent: (id: number) => void;
  onOpenPeriodSettings: () => void;
  onOpenHolidays: () => void;
  onOpenCreate: (mode?: 'template' | 'ek') => void;
  onDownloadWeekPdf: () => void;
  onDownloadTemplatePdf: () => void;
  onDownloadSummaryPdf: () => void;
  onShareWhatsApp: (mode: 'weekly' | 'summary') => void;
  onToggleKisaAd: () => void;
  onMaterialize: () => void;
  onRefresh: () => void;
  onClearStudent: () => void;
  onQuickApproveToday: (oturumId: number) => void;
  onSelectTab: (next: OpsTab, filter?: DersFilter) => void;
};

export default function OgrenciOzelDersHeader({
  ogrenciId,
  ogrenciAd,
  listHref,
  summary,
  donem,
  tab,
  programCount,
  slotCount,
  sessionCount,
  missingQuotaCount,
  todayPending,
  telafiPendingCount,
  useKisaAd,
  weekStart,
  hasPrograms,
  canWrite = true,
  loading,
  materializing,
  weekPdfBusy,
  exportBusy,
  busyOturumId,
  switcherOpen,
  switcherQ,
  switcherGroups,
  pickerLoading,
  pickerLoaded,
  switcherRef,
  switcherSearchRef,
  onToggleSwitcher,
  onCloseSwitcher,
  onSwitcherSearchChange,
  onSelectStudent,
  onOpenPeriodSettings,
  onOpenHolidays,
  onOpenCreate,
  onDownloadWeekPdf,
  onDownloadTemplatePdf,
  onDownloadSummaryPdf,
  onShareWhatsApp,
  onToggleKisaAd,
  onMaterialize,
  onRefresh,
  onClearStudent,
  onQuickApproveToday,
  onSelectTab,
}: Props) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const ozet = summary?.ozet;
  const pct =
    ozet && ozet.planlanan_ders > 0
      ? Math.min(100, Math.round((ozet.islenen_ders / ozet.planlanan_ders) * 100))
      : 0;
  const tatilCount = (summary?.tatiller || []).length || ozet?.tatil_gun_sayisi || 0;
  const tatilDrop = ozet?.tatilden_dusulen_ders || 0;

  const tabs: { value: OpsTab; label: string; count?: number; warn?: boolean }[] = [
    { value: 'program', label: 'Program', count: slotCount, warn: missingQuotaCount > 0 },
    { value: 'dersler', label: 'Dersler', count: sessionCount },
    { value: 'ayarlar', label: 'Ayarlar', count: programCount },
  ];

  function handleTabKeyDown(e: React.KeyboardEvent, idx: number) {
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    else return;
    e.preventDefault();
    const target = tabs[nextIdx];
    onSelectTab(target.value);
    tabRefs.current[nextIdx]?.focus();
  }

  return (
    <header className="od-ws-shell">
      <div className="od-ws-head">
        <div className="od-ws-identity-cluster">
          <Link
            href={listHref}
            className="od-ws-back"
            aria-label="Öğrenci Planlarına Dön"
            title="Öğrenci Planlarına Dön"
          >
            <IconChevronLeft size={15} />
            <span>Planlar</span>
          </Link>

          <div
            className="od-avatar od-ws-avatar"
            style={{ background: avatarGradient(ogrenciId) }}
            aria-hidden="true"
          >
            {initials(ogrenciAd)}
          </div>

          <div className="od-ws-identity-text">
            <div className="od-ws-title-row" ref={switcherRef}>
              <h1 className="od-ws-title">{ogrenciAd}</h1>
              <button
                type="button"
                className={`od-ws-switcher-btn${switcherOpen ? ' is-open' : ''}`}
                aria-expanded={switcherOpen}
                aria-haspopup="listbox"
                aria-label="Başka öğrenciye geç"
                title="Hızlı öğrenci değiştir"
                onClick={onToggleSwitcher}
              >
                <IconChevronDown size={14} />
              </button>
              {summary?.sinif_ad && <Badge tone="secondary">{summary.sinif_ad}</Badge>}

              {switcherOpen && (
                <div className="od-ws-switcher-pop" role="dialog" aria-label="Öğrenci seç">
                  <div className="od-ws-switcher-search">
                    <IconSearch size={14} aria-hidden="true" />
                    <input
                      ref={switcherSearchRef}
                      type="text"
                      aria-label="Öğrenci listesinde ara"
                      placeholder="Öğrenci ara…"
                      value={switcherQ}
                      onChange={(e) => onSwitcherSearchChange(e.target.value)}
                    />
                    {switcherQ && (
                      <button
                        type="button"
                        className="od-ws-switcher-clear"
                        aria-label="Aramayı temizle"
                        onClick={() => onSwitcherSearchChange('')}
                      >
                        <IconClose size={12} />
                      </button>
                    )}
                  </div>
                  <div className="od-ws-switcher-list" role="listbox" aria-label="Aktif öğrenciler">
                    {pickerLoading && !pickerLoaded ? (
                      <div className="od-ws-switcher-empty">Yükleniyor…</div>
                    ) : switcherGroups.length === 0 ? (
                      <div className="od-ws-switcher-empty">Eşleşen öğrenci yok</div>
                    ) : (
                      switcherGroups.slice(0, 40).map((g) => {
                        const active = g.ogrenci === ogrenciId;
                        return (
                          <button
                            key={g.ogrenci}
                            type="button"
                            role="option"
                            aria-selected={active}
                            className={`od-ws-switcher-item${active ? ' is-active' : ''}`}
                            onClick={() => {
                              onCloseSwitcher();
                              if (!active) onSelectStudent(g.ogrenci);
                            }}
                          >
                            <strong>{g.ogrenci_ad}</strong>
                            {g.paketAds.length > 0 && <span>{g.paketAds.join(', ')}</span>}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="od-ws-meta-row">
              {(summary?.paketler || []).length > 0 && (
                <span className="od-ws-meta-pkgs">
                  {(summary?.paketler || []).map((p) => p.ad).join(' · ')}
                </span>
              )}
              <button
                type="button"
                className="od-ws-meta-pill"
                onClick={onOpenPeriodSettings}
                title="Program dönemini Ayarlar sekmesinde düzenle"
              >
                <IconCalendar size={12} />
                <span>
                  {donem.baslangic ? formatDateTr(donem.baslangic) : '—'} –{' '}
                  {donem.bitis ? formatDateTr(donem.bitis) : 'Süresiz'}
                </span>
              </button>
              {tatilCount > 0 && (
                <button
                  type="button"
                  className="od-ws-meta-pill is-holiday"
                  onClick={onOpenHolidays}
                  title="Dönem tatil günlerini ve çakışmaları yönet"
                >
                  <IconAlertTriangle size={12} />
                  <span>
                    {tatilCount} tatil{tatilDrop > 0 ? ` (−${tatilDrop})` : ''}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="od-ws-actions">
          {hasPrograms && (
            <button
              type="button"
              className="od-btn od-btn-primary od-btn-sm"
              disabled={!canWrite}
              title={!canWrite ? 'Salt okuma yetkisi' : undefined}
              onClick={() => onOpenCreate('template')}
            >
              <IconPlus size={14} /> Ders Ekle
            </button>
          )}
          <ActionMenu
            label="PDF indir ve WhatsApp paylaşım seçenekleri"
            buttonText={weekPdfBusy || exportBusy ? 'Hazırlanıyor…' : 'Paylaş'}
            buttonIcon={<IconChevronDown size={13} />}
            buttonClassName="od-btn od-btn-secondary od-btn-sm"
            disabled={weekPdfBusy || exportBusy}
            items={[
              {
                key: 'week-pdf',
                label: `Seçili Hafta PDF (${formatWeekRangeTr(weekStart)})`,
                icon: <IconDownload size={14} />,
                onSelect: onDownloadWeekPdf,
              },
              {
                key: 'template-pdf',
                label: 'Genel Haftalık Şablon · PDF',
                icon: <IconFileText size={14} />,
                onSelect: onDownloadTemplatePdf,
              },
              {
                key: 'template-wa',
                label: 'Genel Haftalık Şablon · WhatsApp',
                icon: <IconSend size={14} />,
                tone: 'primary',
                onSelect: () => onShareWhatsApp('weekly'),
              },
              {
                key: 'summary-pdf',
                label: 'Dönem Ders Özeti · PDF',
                icon: <IconFileText size={14} />,
                onSelect: onDownloadSummaryPdf,
              },
              {
                key: 'summary-wa',
                label: 'Dönem Ders Özeti · WhatsApp',
                icon: <IconSend size={14} />,
                tone: 'primary',
                onSelect: () => onShareWhatsApp('summary'),
              },
            ]}
          />
          <ActionMenu
            label="Görünüm ve program işlemleri"
            items={[
              {
                key: 'add-ek',
                label: 'Tek Seferlik Ek Ders Ekle',
                icon: <IconPlus size={14} />,
                disabled: !canWrite || !hasPrograms,
                onSelect: () => onOpenCreate('ek'),
              },
              {
                key: 'materialize',
                label: materializing ? 'Dönem Dersleri Oluşturuluyor…' : 'Dönem Derslerini Oluştur / Eşitle',
                icon: <IconWand size={14} />,
                disabled: !canWrite || !hasPrograms || materializing,
                onSelect: onMaterialize,
              },
              {
                key: 'toggle-short',
                label: useKisaAd ? 'Tam Ders Adlarını Göster' : 'Kısa Ders Adlarını Göster',
                icon: <IconBookOpen size={14} />,
                onSelect: onToggleKisaAd,
              },
              {
                key: 'calendar-settings',
                label: 'Takvim & Saat Izgarası Ayarları',
                icon: <IconSliders size={14} />,
                onSelect: () => onSelectTab('ayarlar'),
              },
              {
                key: 'refresh',
                label: loading ? 'Yenileniyor…' : 'Verileri Yenile',
                icon: <IconRefresh size={14} />,
                disabled: loading,
                onSelect: onRefresh,
              },
              {
                key: 'switch-student',
                label: 'Tüm Öğrenci Planları',
                icon: <IconUsers size={14} />,
                onSelect: onClearStudent,
              },
            ]}
          />
        </div>
      </div>

      {(ozet || todayPending.length > 0 || telafiPendingCount > 0) && (
        <div className="od-ws-pulse">
          {ozet ? (
            <div className="od-ws-pulse-stats">
              <button
                type="button"
                className="od-ws-pulse-metric"
                onClick={() => onSelectTab('dersler', 'islenen')}
                title="İşlenen dersleri listele"
              >
                <strong>{ozet.islenen_ders}</strong>
                <span>/ {ozet.planlanan_ders} işlendi</span>
                <em>%{pct}</em>
              </button>
              <div className="od-ws-pulse-bar" aria-hidden="true">
                <i style={{ width: `${pct}%` }} />
              </div>
              <button
                type="button"
                className="od-ws-pulse-link"
                onClick={() => onSelectTab('dersler', 'planlandi')}
              >
                {ozet.kalan_ders} kalan
              </button>
              {ozet.telafi_ders > 0 && (
                <button
                  type="button"
                  className="od-ws-pulse-chip is-info"
                  onClick={() => onSelectTab('dersler', 'telafi')}
                >
                  {ozet.telafi_ders} telafi
                </button>
              )}
              {ozet.ek_ders > 0 && (
                <button
                  type="button"
                  className="od-ws-pulse-chip is-primary"
                  onClick={() => onSelectTab('dersler', 'ek')}
                >
                  {ozet.ek_ders} ek
                </button>
              )}
              {ozet.iptal_ders > 0 && (
                <button
                  type="button"
                  className="od-ws-pulse-chip is-danger"
                  onClick={() => onSelectTab('dersler', 'iptal')}
                >
                  {ozet.iptal_ders} iptal
                </button>
              )}
            </div>
          ) : (
            <div />
          )}

          {todayPending.length > 0 ? (
            <div className="od-ws-today-pill">
              <span className="od-ws-today-dot" aria-hidden="true" />
              <span className="od-ws-today-text">
                <strong>Bugün</strong> {todayPending[0].start_time.slice(0, 5)} ·{' '}
                {resolveDersLabel(todayPending[0], useKisaAd)} ({todayPending[0].ogretmen_ad})
              </span>
              <button
                type="button"
                className="od-ws-today-approve"
                disabled={!canWrite || busyOturumId != null}
                title={!canWrite ? 'Salt okuma yetkisi' : undefined}
                onClick={() => onQuickApproveToday(todayPending[0].id)}
              >
                <IconCheck size={13} />
                <span>İşlendi</span>
              </button>
              {todayPending.length > 1 && (
                <button
                  type="button"
                  className="od-ws-today-more"
                  onClick={() => onSelectTab('dersler', 'planlandi')}
                >
                  +{todayPending.length - 1}
                </button>
              )}
            </div>
          ) : telafiPendingCount > 0 ? (
            <button
              type="button"
              className="od-ws-today-pill is-warn"
              onClick={() => onSelectTab('dersler', 'telafi_bekliyor')}
            >
              <span>Telafi bekleyen {telafiPendingCount} ders var →</span>
            </button>
          ) : null}
        </div>
      )}

      <nav className="od-ws-tabs" role="tablist" aria-label="Öğrenci özel ders sekmeleri">
        {tabs.map((t, idx) => {
          const selected = tab === t.value;
          return (
            <button
              key={t.value}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              id={`od-ws-tab-${t.value}`}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              className="od-ws-tab"
              onClick={() => onSelectTab(t.value)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              <span>{t.label}</span>
              {typeof t.count === 'number' && (
                <span className={`od-ws-tab-count${t.warn ? ' is-warn' : ''}`}>
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
