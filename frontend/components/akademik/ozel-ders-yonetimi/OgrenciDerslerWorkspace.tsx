'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { AppDatePicker } from '@/components/ui';
import {
  resolveDersLabel,
  type BirebirOturum,
  type DersOzetKirilimi,
  type OgrenciDonemOzeti,
} from '@/lib/ozel-ders-api';
import { formatDateTr, formatDurationDk, isoWeekday, timeToMinutes, todayIso } from './haftalikGridUtils';
import { formatSaatFromDakika } from './slotSure';
import {
  isHakedisLocked,
  TELAFI_DURUM_LABEL,
  yoklamaActionButtons,
} from './oturumDurum';
import type { DersFilter } from './OgrenciOzelDersHeader';
import {
  ActionMenu,
  Badge,
  EmptyState,
  avatarGradient,
  feeStatus,
  initials,
  oturumDurumTone,
  telafiDurumTone,
  type ActionMenuItem,
  type BadgeTone,
} from './ozelDersUi';
import {
  IconCalendar,
  IconCheck,
  IconCheckCircle,
  IconChevronRight,
  IconClose,
  IconFileText,
  IconPlus,
  IconRefresh,
  IconRotateCcw,
  IconSearch,
  IconUser,
  IconUsers,
  IconWand,
  IconXCircle,
} from './icons';

type Props = {
  summary: OgrenciDonemOzeti | null;
  oturumlar: BirebirOturum[];
  filteredOturumlar: BirebirOturum[];
  useKisaAd: boolean;
  dersFilter: DersFilter;
  dersQ: string;
  filterDersId: string;
  filterOgretmenId: string;
  filterFrom: string;
  filterTo: string;
  busyOturumId: number | null;
  bulkBusy: boolean;
  materializing: boolean;
  oturumHref: string;
  onDersFilterChange: (next: DersFilter) => void;
  onDersQChange: (q: string) => void;
  onFilterDersIdChange: (id: string) => void;
  onFilterOgretmenIdChange: (id: string) => void;
  onFilterFromChange: (iso: string) => void;
  onFilterToChange: (iso: string) => void;
  onClearFilters: () => void;
  onOpenDersDetay: (ders: DersOzetKirilimi) => void;
  onOpenOturum: (oturum: BirebirOturum) => void;
  onDurumChange: (oturum: BirebirOturum, durum: string) => void;
  onOpenTelafi: (oturum: BirebirOturum) => void;
  onWaiveTelafi: (oturum: BirebirOturum) => void;
  onBulkApprove: (ids: number[]) => void;
  onGenerateSessions: () => void;
  onOpenCreateEkDers: () => void;
};

const MONTH_SHORT_TR = [
  '',
  'Oca',
  'Şub',
  'Mar',
  'Nis',
  'May',
  'Haz',
  'Tem',
  'Ağu',
  'Eyl',
  'Eki',
  'Kas',
  'Ara',
];

const MONTH_LONG_TR = [
  '',
  'Ocak',
  'Şubat',
  'Mart',
  'Nisan',
  'Mayıs',
  'Haziran',
  'Temmuz',
  'Ağustos',
  'Eylül',
  'Ekim',
  'Kasım',
  'Aralık',
];

const DAY_SHORT_TR = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

function formatFeedDay(iso: string): { day: string; sub: string; monthTitle: string } {
  const y = iso.slice(0, 4);
  const mIdx = Number(iso.slice(5, 7)) || 1;
  const dNum = iso.slice(8, 10);
  const wd = DAY_SHORT_TR[isoWeekday(iso)] || '';
  return {
    day: dNum,
    sub: `${MONTH_SHORT_TR[mIdx] || ''} · ${wd}`,
    monthTitle: `${MONTH_LONG_TR[mIdx] || ''} ${y}`,
  };
}

function subjectAccent(dersId: number): number {
  return Math.abs(dersId || 0) % 6;
}

const QUICK_FILTERS: { key: DersFilter; label: string }[] = [
  { key: 'all', label: 'Tümü' },
  { key: 'planlandi', label: 'Planlandı' },
  { key: 'islenen', label: 'İşlendi' },
  { key: 'telafi_bekliyor', label: 'Telafi Bekliyor' },
  { key: 'devamsiz', label: 'Devamsız' },
  { key: 'iptal', label: 'İptal' },
  { key: 'telafi', label: 'Telafi' },
  { key: 'ek', label: 'Ek Ders' },
];

function oturumBadge(o: BirebirOturum): { label: string; tone: BadgeTone; extra?: string } {
  if (o.oturum_turu === 'TELAFI') {
    const sub = o.durum !== 'PLANLANDI' ? ` · ${o.durum_display}` : '';
    return { label: `Telafi${sub}`, tone: 'info' };
  }
  if (o.telafi_durumu === 'BEKLENIYOR') {
    return {
      label: o.durum_display || 'Devamsız',
      tone: 'warning',
      extra: o.telafi_durumu_display || TELAFI_DURUM_LABEL.BEKLENIYOR,
    };
  }
  switch (o.durum) {
    case 'ISLENDI':
    case 'ONLINE':
      return { label: o.durum_display || 'İşlendi', tone: 'success' };
    case 'IPTAL':
      return { label: 'İptal', tone: 'danger' };
    case 'OGRENCI_GELMEDI':
    case 'OGRETMEN_GELMEDI':
      return { label: o.durum_display || 'Devamsız', tone: 'warning' };
    default:
      return { label: o.durum_display || 'Planlandı', tone: 'secondary' };
  }
}

function matchFilterKey(o: BirebirOturum, f: DersFilter): boolean {
  if (f === 'all') return true;
  if (f === 'telafi') return o.oturum_turu === 'TELAFI';
  if (f === 'telafi_bekliyor') return o.telafi_durumu === 'BEKLENIYOR';
  if (f === 'ek') return o.oturum_turu === 'EK';
  if (f === 'iptal') return o.durum === 'IPTAL';
  if (f === 'islenen') return o.durum === 'ISLENDI' || o.durum === 'ONLINE';
  if (f === 'planlandi') return o.durum === 'PLANLANDI';
  if (f === 'devamsiz') return o.durum === 'OGRENCI_GELMEDI' || o.durum === 'OGRETMEN_GELMEDI';
  return true;
}

const ACTION_LABEL: Record<string, { label: string; icon: (s: number) => React.ReactNode; tone: 'default' | 'primary' | 'danger' }> = {
  ISLENDI: { label: 'İşlendi', icon: (s) => <IconCheckCircle size={s} />, tone: 'primary' },
  OGRENCI_GELMEDI: { label: 'Öğrenci gelmedi', icon: (s) => <IconUser size={s} />, tone: 'default' },
  OGRETMEN_GELMEDI: { label: 'Öğretmen gelmedi', icon: (s) => <IconUsers size={s} />, tone: 'default' },
  IPTAL: { label: 'İptal et', icon: (s) => <IconXCircle size={s} />, tone: 'danger' },
  PLANLANDI: { label: 'Planlandıya al', icon: (s) => <IconRefresh size={s} />, tone: 'default' },
};

export default function OgrenciDerslerWorkspace({
  summary,
  oturumlar,
  filteredOturumlar,
  useKisaAd,
  dersFilter,
  dersQ,
  filterDersId,
  filterOgretmenId,
  filterFrom,
  filterTo,
  busyOturumId,
  bulkBusy,
  materializing,
  oturumHref,
  onDersFilterChange,
  onDersQChange,
  onFilterDersIdChange,
  onFilterOgretmenIdChange,
  onFilterFromChange,
  onFilterToChange,
  onClearFilters,
  onOpenDersDetay,
  onOpenOturum,
  onDurumChange,
  onOpenTelafi,
  onWaiveTelafi,
  onBulkApprove,
  onGenerateSessions,
  onOpenCreateEkDers,
}: Props) {
  const uid = useId();
  const searchId = `${uid}-ders-q`;
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  const filterCounts = useMemo(() => {
    const counts: Record<DersFilter, number> = {
      all: oturumlar.length,
      planlandi: 0,
      islenen: 0,
      iptal: 0,
      telafi: 0,
      telafi_bekliyor: 0,
      ek: 0,
      devamsiz: 0,
    };
    for (const o of oturumlar) {
      for (const k of QUICK_FILTERS) {
        if (k.key !== 'all' && matchFilterKey(o, k.key)) {
          counts[k.key] += 1;
        }
      }
    }
    return counts;
  }, [oturumlar]);

  const eligibleIds = useMemo(() => {
    const today = dayjs().format('YYYY-MM-DD');
    const nowHm = dayjs().format('HH:mm');
    return new Set(
      filteredOturumlar
        .filter(
          (o) =>
            o.durum === 'PLANLANDI' &&
            !isHakedisLocked(o) &&
            (!o.telafi_oturum || o.telafi_oturum.durum === 'IPTAL') &&
            (o.session_date < today ||
              (o.session_date === today && (o.end_time || '').slice(0, 5) <= nowHm)),
        )
        .map((o) => o.id),
    );
  }, [filteredOturumlar]);

  useEffect(() => {
    setSelectedIds((prev) => prev.filter((id) => eligibleIds.has(id)));
  }, [eligibleIds]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allEligibleSelected =
    eligibleIds.size > 0 && Array.from(eligibleIds).every((id) => selectedSet.has(id));

  function toggleRow(id: number) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function toggleAllEligible() {
    if (allEligibleSelected) setSelectedIds([]);
    else setSelectedIds(Array.from(eligibleIds));
  }

  const hasFilters = Boolean(
    filterFrom ||
      filterTo ||
      filterDersId ||
      filterOgretmenId ||
      dersQ ||
      dersFilter !== 'all',
  );

  const teacherOptions = useMemo(
    () =>
      Array.from(new Map(oturumlar.map((o) => [o.ogretmen, o.ogretmen_ad])).entries()).sort(
        (a, b) => a[1].localeCompare(b[1], 'tr'),
      ),
    [oturumlar],
  );

  const dersOptions = useMemo(
    () =>
      Array.from(
        new Map(
          oturumlar.map((o) => [
            o.ders,
            resolveDersLabel({ ders_ad: o.ders_ad, ders_kisa_ad: o.ders_kisa_ad }, useKisaAd),
          ]),
        ).entries(),
      ).sort((a, b) => a[1].localeCompare(b[1], 'tr')),
    [oturumlar, useKisaAd],
  );

  const monthGroups = useMemo(() => {
    const groups: {
      key: string;
      title: string;
      items: BirebirOturum[];
      doneCount: number;
      pendingCount: number;
    }[] = [];
    const byKey = new Map<string, (typeof groups)[number]>();
    for (const o of filteredOturumlar) {
      const key = (o.session_date || '').slice(0, 7) || 'unknown';
      let grp = byKey.get(key);
      if (!grp) {
        const title = o.session_date ? formatFeedDay(o.session_date).monthTitle : 'Diğer';
        grp = { key, title, items: [], doneCount: 0, pendingCount: 0 };
        byKey.set(key, grp);
        groups.push(grp);
      }
      grp.items.push(o);
      if (o.durum === 'ISLENDI' || o.durum === 'ONLINE') grp.doneCount += 1;
      else if (o.durum === 'PLANLANDI') grp.pendingCount += 1;
    }
    return groups;
  }, [filteredOturumlar]);

  const todayDate = todayIso();

  return (
    <div className="od-ders-ws">
      {summary && summary.dersler.length > 0 && (
        <section aria-label="Ders bazlı özet ve saat kotaları" className="od-ders-cards">
          {summary.dersler.map((d) => {
            const pct =
              d.planlanan_ders > 0
                ? Math.min(100, Math.round((d.islenen_ders / d.planlanan_ders) * 100))
                : 0;
            const selected = filterDersId === String(d.ders_id);
            const label = resolveDersLabel(
              { ders_ad: d.ders_ad, ders_kisa_ad: d.ders_kisa_ad },
              useKisaAd,
            );
            return (
              <div
                key={d.ders_id}
                className={`od-ders-card${selected ? ' is-selected' : ''}`}
              >
                <button
                  type="button"
                  className="od-ders-card-main"
                  aria-pressed={selected}
                  onClick={() =>
                    onFilterDersIdChange(selected ? '' : String(d.ders_id))
                  }
                  title={selected ? 'Ders filtresini kaldır' : `${label} dersine göre filtrele`}
                >
                  <div className="od-ders-card-head">
                    <strong>{label}</strong>
                    <span className="od-ders-card-ratio">
                      {d.islenen_ders}/{d.planlanan_ders} ders
                    </span>
                  </div>
                  <div className="od-ders-card-meter" aria-hidden="true">
                    <i style={{ width: `${pct}%` }} />
                  </div>
                  <div className="od-ders-card-stats">
                    <span>{d.kalan_ders} kalan</span>
                    {d.hedef_dakika ? (
                      <span>
                        {formatSaatFromDakika(d.kullanilan_dakika || 0) || '0'}/
                        {formatSaatFromDakika(d.hedef_dakika)} sa
                      </span>
                    ) : null}
                    {d.telafi_ders > 0 && <span>{d.telafi_ders} telafi</span>}
                    {d.ek_ders > 0 && <span>{d.ek_ders} ek</span>}
                    {d.iptal_ders > 0 && <span className="is-danger">{d.iptal_ders} iptal</span>}
                  </div>
                </button>
                <button
                  type="button"
                  className="od-ders-card-history"
                  onClick={() => onOpenDersDetay(d)}
                  title={`${label} tarihçesi, tatil kararları ve PDF`}
                >
                  <IconFileText size={13} />
                  <span>Tarihçe</span>
                </button>
              </div>
            );
          })}
        </section>
      )}

      <section className="od-ledger-panel" aria-label="Ders oturumu defteri">
        <div className="od-ledger-top">
          <div className="od-ledger-chips" role="group" aria-label="Durum filtreleri">
            {QUICK_FILTERS.map((f) => {
              const count = filterCounts[f.key];
              const active = dersFilter === f.key;
              if (f.key !== 'all' && count === 0 && !active) return null;
              return (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={active}
                  className={`od-ledger-chip${active ? ' is-active' : ''}${
                    f.key === 'telafi_bekliyor' && count > 0 ? ' is-warn' : ''
                  }`}
                  onClick={() => onDersFilterChange(f.key)}
                >
                  <span>{f.label}</span>
                  <em>{count}</em>
                </button>
              );
            })}
          </div>

          <div className="od-ledger-top-actions">
            <a className="od-btn od-btn-secondary od-btn-sm" href={oturumHref}>
              Tüm Oturumlar <IconChevronRight size={13} />
            </a>
            <button
              type="button"
              className="od-btn od-btn-primary od-btn-sm"
              onClick={onOpenCreateEkDers}
            >
              <IconPlus size={14} /> Ek Ders
            </button>
          </div>
        </div>

        <div className="od-ledger-filters">
          <div className="od-search od-ledger-search">
            <IconSearch size={14} aria-hidden="true" />
            <input
              id={searchId}
              aria-label="Dersler tablosunda ara"
              placeholder="Ders, öğretmen veya not ara…"
              value={dersQ}
              onChange={(e) => onDersQChange(e.target.value)}
            />
            {dersQ && (
              <button
                type="button"
                className="od-ledger-clear-x"
                aria-label="Aramayı temizle"
                onClick={() => onDersQChange('')}
              >
                <IconClose size={13} />
              </button>
            )}
          </div>

          <AuraSelect
            size="sm"
            ariaLabel="Ders filtresi"
            value={filterDersId}
            onChange={onFilterDersIdChange}
            options={[
              { value: '', label: 'Tüm dersler' },
              ...dersOptions.map(([id, ad]) => ({ value: String(id), label: ad })),
            ]}
          />

          <AuraSelect
            size="sm"
            ariaLabel="Öğretmen filtresi"
            value={filterOgretmenId}
            onChange={onFilterOgretmenIdChange}
            options={[
              { value: '', label: 'Tüm öğretmenler' },
              ...teacherOptions.map(([id, ad]) => ({ value: String(id), label: ad })),
            ]}
          />

          <AppDatePicker
            ariaLabel="Başlangıç tarihi filtresi"
            value={filterFrom}
            maxDate={filterTo || undefined}
            onChange={onFilterFromChange}
            placeholder="Başlangıç"
          />

          <AppDatePicker
            ariaLabel="Bitiş tarihi filtresi"
            value={filterTo}
            minDate={filterFrom || undefined}
            onChange={onFilterToChange}
            placeholder="Bitiş"
          />

          {hasFilters && (
            <button
              type="button"
              className="od-btn od-btn-ghost od-btn-sm"
              onClick={onClearFilters}
            >
              Temizle
            </button>
          )}
        </div>

        {eligibleIds.size > 0 && (
          <div className="od-ledger-bulk">
            <label className="od-ledger-bulk-check">
              <input
                type="checkbox"
                checked={allEligibleSelected}
                onChange={toggleAllEligible}
              />
              <span>
                {selectedIds.length > 0
                  ? `${selectedIds.length} oturum seçili`
                  : `Onay bekleyen ${eligibleIds.size} geçmiş/gün içi ders`}
              </span>
            </label>
            <div className="od-ledger-bulk-actions">
              {selectedIds.length === 0 ? (
                <button
                  type="button"
                  className="od-btn od-btn-primary od-btn-sm"
                  disabled={bulkBusy}
                  onClick={() => onBulkApprove(Array.from(eligibleIds))}
                >
                  <IconCheck size={14} />
                  {bulkBusy ? 'Onaylanıyor…' : `Bekleyenleri İşlendi Yap (${eligibleIds.size})`}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="od-btn od-btn-secondary od-btn-sm"
                    disabled={bulkBusy}
                    onClick={() => setSelectedIds([])}
                  >
                    Seçimi Bırak
                  </button>
                  <button
                    type="button"
                    className="od-btn od-btn-primary od-btn-sm"
                    disabled={bulkBusy}
                    onClick={() => onBulkApprove(selectedIds)}
                  >
                    <IconCheck size={14} />
                    {bulkBusy ? 'Onaylanıyor…' : `Seçilenleri İşlendi Yap (${selectedIds.length})`}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </section>

      {filteredOturumlar.length === 0 ? (
        <section className="od-feed-empty">
          {oturumlar.length === 0 ? (
            <EmptyState
              icon={<IconCalendar size={24} />}
              title="Henüz gerçekleşen veya planlanan ders bulunmuyor."
              description="Haftalık şablon hazırsa dönem ders kayıtlarını oluşturabilir veya tek seferlik ek ders ekleyebilirsiniz."
              action={
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="od-btn od-btn-primary od-btn-sm"
                    disabled={materializing}
                    onClick={onGenerateSessions}
                  >
                    <IconWand size={14} />{' '}
                    {materializing ? 'Oluşturuluyor…' : 'Dönem Derslerini Oluştur'}
                  </button>
                  <button
                    type="button"
                    className="od-btn od-btn-secondary od-btn-sm"
                    onClick={onOpenCreateEkDers}
                  >
                    <IconPlus size={14} /> Ek Ders Ekle
                  </button>
                </div>
              }
            />
          ) : (
            <EmptyState
              icon={<IconSearch size={24} />}
              title="Filtreye uyan ders bulunamadı."
              description="Filtreleri temizleyip tekrar deneyin."
              action={
                hasFilters ? (
                  <button
                    type="button"
                    className="od-btn od-btn-secondary od-btn-sm"
                    onClick={onClearFilters}
                  >
                    Filtreleri Temizle
                  </button>
                ) : undefined
              }
            />
          )}
        </section>
      ) : (
        <div className="od-feed" aria-label="Öğrenci ders oturumları listesi">
          {monthGroups.map((group) => (
            <section key={group.key} className="od-feed-group">
              <header className="od-feed-group-head">
                <div className="od-feed-group-title">
                  <h3>{group.title}</h3>
                  <span className="od-feed-group-count">{group.items.length} ders</span>
                </div>
                <div className="od-feed-group-meta">
                  {group.doneCount > 0 && (
                    <span className="is-done">{group.doneCount} işlendi</span>
                  )}
                  {group.pendingCount > 0 && (
                    <span className="is-wait">{group.pendingCount} planlı</span>
                  )}
                </div>
              </header>

              <div className="od-feed-list">
                {group.items.map((o) => {
                  const badge = oturumBadge(o);
                  const dk =
                    o.sure_dk ||
                    timeToMinutes(o.end_time) - timeToMinutes(o.start_time);
                  const busy = busyOturumId === o.id;
                  const canSelect = eligibleIds.has(o.id);
                  const allowed = yoklamaActionButtons(o);
                  const canQuickComplete = allowed.includes('ISLENDI') && o.durum === 'PLANLANDI';
                  const canTelafi =
                    o.telafi_durumu === 'BEKLENIYOR' && o.oturum_turu !== 'TELAFI';
                  const fee = o.has_hakedis || o.hakedis_durum ? feeStatus(o) : null;
                  const dayParts = formatFeedDay(o.session_date);
                  const isToday = o.session_date === todayDate;
                  const accent = subjectAccent(o.ders);

                  const menuItems: ActionMenuItem[] = allowed
                    .filter((d) => !(canQuickComplete && d === 'ISLENDI'))
                    .map((d) => {
                      const m = ACTION_LABEL[d] || {
                        label: d,
                        icon: (s: number) => <IconRefresh size={s} />,
                        tone: 'default' as const,
                      };
                      return {
                        key: `durum-${d}`,
                        label: m.label,
                        icon: m.icon(14),
                        tone: m.tone,
                        disabled: busy,
                        onSelect: () => onDurumChange(o, d),
                      };
                    });

                  if (canTelafi) {
                    menuItems.push(
                      {
                        key: 'telafi-create',
                        label: 'Telafi Dersi Oluştur',
                        icon: <IconRotateCcw size={14} />,
                        tone: 'primary',
                        disabled: busy,
                        onSelect: () => onOpenTelafi(o),
                      },
                      {
                        key: 'telafi-waive',
                        label: 'Telafiden Vazgeç',
                        icon: <IconXCircle size={14} />,
                        tone: 'danger',
                        disabled: busy,
                        onSelect: () => onWaiveTelafi(o),
                      },
                    );
                  }

                  menuItems.push({
                    key: 'open-detail',
                    label: 'Detay / Öğretmen Değiştir',
                    icon: <IconUser size={14} />,
                    onSelect: () => onOpenOturum(o),
                  });

                  return (
                    <div
                      key={o.id}
                      role="button"
                      tabIndex={0}
                      className={`od-ledger-row od-feed-item${selectedSet.has(o.id) ? ' is-checked' : ''}${
                        o.durum === 'IPTAL' ? ' is-cancel' : ''
                      }`}
                      onClick={() => onOpenOturum(o)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenOturum(o);
                        }
                      }}
                    >
                      <div className="od-feed-left">
                        {eligibleIds.size > 0 && (
                          <div
                            className="od-feed-check-slot"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {canSelect ? (
                              <input
                                type="checkbox"
                                className="od-feed-checkbox"
                                aria-label={`${formatDateTr(o.session_date)} ${resolveDersLabel(o, useKisaAd)} seç`}
                                checked={selectedSet.has(o.id)}
                                onChange={() => toggleRow(o.id)}
                              />
                            ) : (
                              <span className="od-feed-upcoming-dot" title="Henüz vakti gelmedi" />
                            )}
                          </div>
                        )}

                        <div className={`od-feed-date${isToday ? ' is-today' : ''}`}>
                          <strong>{dayParts.day}</strong>
                          <span>{dayParts.sub}</span>
                        </div>
                      </div>

                      <div className="od-feed-main">
                        <div className="od-feed-top-line">
                          <span className={`od-feed-dot accent-${accent}`} aria-hidden="true" />
                          <strong className="od-feed-subject">
                            {resolveDersLabel(o, useKisaAd)}
                          </strong>
                          <span className="od-feed-time">
                            {o.start_time?.slice(0, 5)}–{o.end_time?.slice(0, 5)} ·{' '}
                            {formatDurationDk(dk)}
                          </span>
                          {o.oturum_turu === 'EK' && <Badge tone="primary">Ek Ders</Badge>}
                          {o.oturum_turu === 'TELAFI' && <Badge tone="info">Telafi</Badge>}
                          {o.oda_ad && <span className="od-feed-room">{o.oda_ad}</span>}
                        </div>

                        <div className="od-feed-sub-line">
                          <span className="od-feed-teacher">
                            <span
                              className="od-feed-avatar"
                              style={{ background: avatarGradient(o.ogretmen || o.ogretmen_ad) }}
                              aria-hidden="true"
                            >
                              {initials(o.ogretmen_ad)}
                            </span>
                            {o.ogretmen_ad || 'Öğretmen atanmadı'}
                          </span>
                          {o.notes && <span className="od-feed-note">· {o.notes}</span>}
                        </div>
                      </div>

                      <div
                        className="od-feed-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="od-feed-badges">
                          <Badge tone={o.durum ? oturumDurumTone(o.durum) : badge.tone}>
                            {badge.label}
                          </Badge>
                          {badge.extra && (
                            <Badge tone={telafiDurumTone('BEKLENIYOR')}>{badge.extra}</Badge>
                          )}
                          {o.telafi_durumu &&
                            o.telafi_durumu !== 'GEREKMIYOR' &&
                            !badge.extra && (
                              <Badge tone={telafiDurumTone(o.telafi_durumu)}>
                                {o.telafi_durumu_display || TELAFI_DURUM_LABEL[o.telafi_durumu]}
                              </Badge>
                            )}
                          {fee && <Badge tone={fee.tone}>{fee.label}</Badge>}
                        </div>

                        <div className="od-feed-actions">
                          {canQuickComplete && (
                            <button
                              type="button"
                              className="od-feed-ok-btn"
                              disabled={busy}
                              onClick={() => onDurumChange(o, 'ISLENDI')}
                            >
                              <IconCheck size={13} />
                              <span>İşlendi</span>
                            </button>
                          )}
                          <ActionMenu
                            label={`${resolveDersLabel(o, useKisaAd)} oturum işlemleri`}
                            items={menuItems}
                            disabled={busy}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
