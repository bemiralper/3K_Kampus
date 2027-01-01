'use client';

import { Fragment, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import {
  Check,
  CheckCheck,
  ChevronDown,
  Lock,
  MapPin,
  Repeat2,
  X,
  Zap,
} from 'lucide-react';
import { resolveDersLabel, type BirebirOturum, type OzelDersTatil } from '@/lib/ozel-ders-api';
import { TELAFI_DURUM_LABEL, isHakedisLocked } from './oturumDurum';
import {
  getSessionPhase,
  isAttendanceAllowedNow,
  phaseDotClass,
  shortDayLabel,
  type GroupByMode,
} from './oturumUtils';
import OturumWaIcon from './OturumWaIcon';

dayjs.locale('tr');

type Props = {
  rows: BirebirOturum[];
  groupBy: GroupByMode;
  useKisaAd: boolean;
  holidays: OzelDersTatil[];
  selectedId: number | null;
  focusedId: number | null;
  checkedIds: Set<number>;
  canWrite: boolean;
  busyId: number | null;
  onSelect: (r: BirebirOturum) => void;
  onToggleCheck: (id: number) => void;
  onCheckMany: (ids: number[], checked: boolean) => void;
  onQuickApprove: (r: BirebirOturum) => void;
  onQuickAbsent: (r: BirebirOturum) => void;
  onOpenQuickClose: () => void;
};

type SectionGroup = {
  key: string;
  title: string;
  tone: 'overdue' | 'today' | 'normal';
  showDateInRow: boolean;
  showNowMarker: boolean;
  rows: BirebirOturum[];
};

export default function OturumAgendaView({
  rows,
  groupBy,
  useKisaAd,
  holidays,
  selectedId,
  focusedId,
  checkedIds,
  canWrite,
  busyId,
  onSelect,
  onToggleCheck,
  onCheckMany,
  onQuickApprove,
  onQuickAbsent,
  onOpenQuickClose,
}: Props) {
  const now = dayjs();
  const todayIso = now.format('YYYY-MM-DD');
  const nowHm = now.format('HH:mm');
  const SECTION_STEP = 25;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [limits, setLimits] = useState<Record<string, number>>({});

  const toggleCollapse = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const sections = useMemo<SectionGroup[]>(() => {
    if (groupBy === 'ogretmen') {
      const map = new Map<string, BirebirOturum[]>();
      for (const r of rows) {
        const k = r.ogretmen_ad || 'Öğretmen yok';
        const bucket = map.get(k);
        if (bucket) bucket.push(r);
        else map.set(k, [r]);
      }
      return [...map.entries()]
        .sort((a, b) => a[0].localeCompare(b[0], 'tr'))
        .map(([name, list]) => ({
          key: `t-${name}`,
          title: name,
          tone: 'normal' as const,
          showDateInRow: true,
          showNowMarker: false,
          rows: list,
        }));
    }

    if (groupBy === 'ogrenci') {
      const map = new Map<string, BirebirOturum[]>();
      for (const r of rows) {
        const k = r.ogrenci_ad || 'Öğrenci';
        const bucket = map.get(k);
        if (bucket) bucket.push(r);
        else map.set(k, [r]);
      }
      return [...map.entries()]
        .sort((a, b) => a[0].localeCompare(b[0], 'tr'))
        .map(([name, list]) => ({
          key: `s-${name}`,
          title: name,
          tone: 'normal' as const,
          showDateInRow: true,
          showNowMarker: false,
          rows: list,
        }));
    }

    // Default: Akıllı Gün gruplaması (Gecikmiş Onay → Bugün → Günler)
    const overdue: BirebirOturum[] = [];
    const byDay = new Map<string, BirebirOturum[]>();

    for (const r of rows) {
      const phase = getSessionPhase(r, now);
      if (phase === 'overdue') {
        overdue.push(r);
        continue;
      }
      const d = r.session_date.slice(0, 10);
      const bucket = byDay.get(d);
      if (bucket) bucket.push(r);
      else byDay.set(d, [r]);
    }

    const out: SectionGroup[] = [];
    if (overdue.length > 0) {
      out.push({
        key: 'overdue',
        title: 'Gecikmiş Onay',
        tone: 'overdue',
        showDateInRow: true,
        showNowMarker: false,
        rows: overdue,
      });
    }

    for (const [d, list] of [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      out.push({
        key: d,
        title: shortDayLabel(d),
        tone: d === todayIso ? 'today' : 'normal',
        showDateInRow: false,
        showNowMarker: d === todayIso,
        rows: list,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, groupBy, todayIso]);

  function renderTags(r: BirebirOturum) {
    const phase = getSessionPhase(r, now);
    const locked = isHakedisLocked(r);
    const hasLink = Boolean(r.kaynak_oturum || r.telafi_oturum);

    const chips: React.ReactNode[] = [];
    if (phase === 'done') {
      chips.push(
        <span key="done" className="owb-tag is-done">
          <CheckCheck size={11} strokeWidth={2.3} /> {r.durum === 'ONLINE' ? 'Online' : 'İşlendi'}
        </span>,
      );
    } else if (phase === 'miss') {
      chips.push(
        <span key="miss" className="owb-tag is-miss">
          {r.durum === 'OGRENCI_GELMEDI' ? 'Öğrenci gelmedi' : 'Öğretmen gelmedi'}
        </span>,
      );
    } else if (phase === 'cancel') {
      chips.push(
        <span key="cancel" className="owb-tag is-cancel">
          İptal
        </span>,
      );
    } else if (phase === 'live') {
      chips.push(
        <span key="live" className="owb-tag is-live">
          Şu an
        </span>,
      );
    }

    if (r.oturum_turu === 'TELAFI') {
      chips.push(
        <span key="tur" className="owb-tag is-makeup">
          <Repeat2 size={11} strokeWidth={2} /> Telafi
        </span>,
      );
    } else if (r.oturum_turu === 'EK') {
      chips.push(
        <span key="tur" className="owb-tag">
          Ek
        </span>,
      );
    } else if (r.oturum_turu === 'ETUT') {
      chips.push(
        <span key="tur" className="owb-tag">
          Etüt
        </span>,
      );
    }

    if (r.telafi_durumu && r.telafi_durumu !== 'GEREKMIYOR') {
      chips.push(
        <span
          key="telafi"
          className={`owb-tag${r.telafi_durumu === 'BEKLENIYOR' ? ' is-overdue' : r.telafi_durumu === 'EDILDI' ? ' is-done' : ' is-makeup'}`}
        >
          {r.telafi_durumu_display || TELAFI_DURUM_LABEL[r.telafi_durumu]}
        </span>,
      );
    }

    if (locked) {
      chips.push(
        <span key="lock" className="owb-tag" title="Hakediş onaylı veya bordroya işlenmiş">
          <Lock size={10} strokeWidth={2.2} /> Kilitli
        </span>,
      );
    }

    if (hasLink && r.oturum_turu !== 'TELAFI') {
      chips.push(
        <span key="lnk" className="owb-tag is-makeup" title="Bağlı telafi dersi mevcut">
          <Repeat2 size={10} strokeWidth={2} />
        </span>,
      );
    }

    return chips;
  }

  return (
    <div>
      {sections.map((section) => {
        const ids = section.rows.map((r) => r.id);
        const allChecked = ids.length > 0 && ids.every((id) => checkedIds.has(id));
        const dayHoliday =
          groupBy === 'gun' && section.tone !== 'overdue'
            ? holidays.find((h) => h.date === section.key)
            : undefined;

        let nowLinePlaced = false;
        const isCollapsed = collapsed.has(section.key);
        const defaultLimit = section.rows.length > 35 ? SECTION_STEP : section.rows.length;
        const limit = limits[section.key] ?? defaultLimit;
        const visibleSectionRows = isCollapsed ? [] : section.rows.slice(0, limit);
        const remaining = section.rows.length - visibleSectionRows.length;

        return (
          <section className="owb-group" key={section.key}>
            <div
              className={`owb-group-head${section.tone === 'overdue' ? ' is-overdue' : section.tone === 'today' ? ' is-today' : ''}`}
            >
              <div className="owb-group-title-wrap">
                <input
                  type="checkbox"
                  className="owb-check"
                  checked={allChecked}
                  aria-label={`${section.title} grubundaki tüm oturumları seç`}
                  onChange={(e) => onCheckMany(ids, e.target.checked)}
                />
                <button
                  type="button"
                  className="owb-link-btn"
                  style={{ padding: '2px 4px', gap: 5 }}
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleCollapse(section.key)}
                >
                  <span className={`owb-chevron${isCollapsed ? ' is-collapsed' : ''}`}>
                    <ChevronDown size={14} strokeWidth={2.2} />
                  </span>
                  <h2 className="owb-group-title">{section.title}</h2>
                </button>
                <span className="owb-group-count">{section.rows.length} ders</span>
                {dayHoliday && (
                  <span className={`owb-tag${dayHoliday.ozel_ders_aktif ? ' is-done' : ' is-overdue'}`}>
                    {dayHoliday.title}
                  </span>
                )}
              </div>

              {section.tone === 'overdue' && canWrite && (
                <div className="owb-group-actions">
                  <button
                    type="button"
                    className="owb-link-btn"
                    onClick={onOpenQuickClose}
                  >
                    <Zap size={12} strokeWidth={2.2} /> Hızlı Kapat
                  </button>
                </div>
              )}
            </div>

            {visibleSectionRows.map((r) => {
              const phase = getSessionPhase(r, now);
              const isSelected = selectedId === r.id;
              const isFocused = focusedId === r.id;
              const isChecked = checkedIds.has(r.id);
              const canAttend = canWrite && isAttendanceAllowedNow(r, now);
              const startHm = (r.start_time || '').slice(0, 5);
              const endHm = (r.end_time || '').slice(0, 5);
              const showNowBefore =
                section.showNowMarker && !nowLinePlaced && startHm >= nowHm;
              if (showNowBefore) nowLinePlaced = true;

              const tags = renderTags(r);

              return (
                <Fragment key={r.id}>
                  {showNowBefore && (
                    <div className="owb-now-line" aria-hidden="true">
                      <span className="owb-now-pill">
                        <span className="owb-dot is-live" /> ŞU AN · {nowHm}
                      </span>
                      <span className="owb-now-rule" />
                    </div>
                  )}
                  <div
                    data-owb-row-id={r.id}
                    data-selected={isSelected ? 'true' : undefined}
                    tabIndex={0}
                    className={`owb-row${isSelected ? ' is-selected' : ''}${isFocused ? ' is-focused' : ''}${phase === 'future' || phase === 'cancel' ? ' is-muted' : ''}`}
                    onClick={() => onSelect(r)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && e.target === e.currentTarget) {
                        e.preventDefault();
                        onSelect(r);
                      }
                    }}
                  >
                    <input
                      type="checkbox"
                      className="owb-check"
                      checked={isChecked}
                      aria-label={`${r.ogrenci_ad} ${startHm} oturumunu seç`}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => onToggleCheck(r.id)}
                    />

                    <div className="owb-row-time">
                      {section.showDateInRow && (
                        <span className="owb-row-date-sub">
                          {dayjs(r.session_date).format('D MMM')}
                        </span>
                      )}
                      <strong>{startHm}</strong>
                      <span>{endHm}</span>
                    </div>

                    <span
                      className={`owb-dot ${phaseDotClass(phase, r.oturum_turu)}`}
                      title={r.durum_display}
                      aria-hidden="true"
                    />

                    <div className="owb-row-main">
                      <span className="owb-row-student">{r.ogrenci_ad}</span>
                      <span className="owb-row-meta">
                        <span className="owb-row-meta-item">
                          {resolveDersLabel(r, useKisaAd)}
                        </span>
                        {groupBy !== 'ogretmen' && r.ogretmen_ad && (
                          <span className="owb-row-meta-item">· {r.ogretmen_ad}</span>
                        )}
                        {r.oda_ad && (
                          <span className="owb-row-meta-item">
                            <MapPin size={11} strokeWidth={2} /> {r.oda_ad}
                          </span>
                        )}
                      </span>
                    </div>

                    <div className="owb-row-tags">{tags}</div>

                    <OturumWaIcon oturum={r} onClick={() => onSelect(r)} />

                    <div
                      className="owb-row-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {canAttend ? (
                        <>
                          <button
                            type="button"
                            className="owb-act is-approve"
                            disabled={busyId === r.id}
                            aria-label={`İşlendi yap — ${r.ogrenci_ad}`}
                            title="Tek tıkla İşlendi yap (5 sn Geri Al)"
                            onClick={() => onQuickApprove(r)}
                          >
                            <Check size={13} strokeWidth={2.5} /> İşlendi yap
                          </button>
                          <button
                            type="button"
                            className="owb-act owb-act-icon is-absent"
                            disabled={busyId === r.id}
                            aria-label={`${r.ogrenci_ad} gelmedi veya iptal gir`}
                            title="Gelmedi / İptal"
                            onClick={() => onQuickAbsent(r)}
                          >
                            <X size={13} strokeWidth={2.2} />
                          </button>
                        </>
                      ) : phase === 'future' && r.durum === 'PLANLANDI' ? (
                        <span
                          className="owb-tag is-future"
                          title="Henüz gerçekleşmemiş derslerde yoklama günü gelince açılır"
                        >
                          <Lock size={10} strokeWidth={2} /> Gelecek
                        </span>
                      ) : null}
                    </div>
                  </div>
                </Fragment>
              );
            })}

            {!isCollapsed && section.rows.length > SECTION_STEP && (
              <div className="owb-more-bar">
                <span className="owb-tnum">
                  {visibleSectionRows.length} / {section.rows.length} ders gösteriliyor
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {remaining > 0 && (
                    <>
                      <button
                        type="button"
                        className="owb-btn owb-btn-sm"
                        onClick={() =>
                          setLimits((prev) => ({
                            ...prev,
                            [section.key]: visibleSectionRows.length + 30,
                          }))
                        }
                      >
                        +{Math.min(30, remaining)} daha göster
                      </button>
                      <button
                        type="button"
                        className="owb-btn owb-btn-sm owb-btn-ghost"
                        onClick={() =>
                          setLimits((prev) => ({
                            ...prev,
                            [section.key]: section.rows.length,
                          }))
                        }
                      >
                        Tümünü aç ({section.rows.length})
                      </button>
                    </>
                  )}
                  {visibleSectionRows.length > SECTION_STEP && (
                    <button
                      type="button"
                      className="owb-btn owb-btn-sm owb-btn-ghost"
                      onClick={() =>
                        setLimits((prev) => ({
                          ...prev,
                          [section.key]: SECTION_STEP,
                        }))
                      }
                    >
                      Daralt
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
