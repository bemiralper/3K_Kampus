'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import { ChevronLeft, ChevronRight, Grid3X3, MapPin, Plus, Rows3, Users } from 'lucide-react';
import {
  fetchTeacherDayOccupancy,
  resolveDersLabel,
  type BirebirOturum,
  type OzelDersTatil,
  type TeacherOccupancyBlock,
} from '@/lib/ozel-ders-api';
import {
  computeHourBounds,
  getSessionPhase,
  hourOf,
  phaseBlockClass,
  phaseDotClass,
} from './oturumUtils';
import OturumWaIcon from './OturumWaIcon';

dayjs.locale('tr');

type Props = {
  start: string;
  end: string;
  activeDate: string;
  onActiveDateChange: (iso: string) => void;
  rows: BirebirOturum[];
  rangeTeachers: { id: number; name: string }[];
  holidays: OzelDersTatil[];
  useKisaAd: boolean;
  selectedId: number | null;
  canWrite: boolean;
  onSelect: (r: BirebirOturum) => void;
  onSelectMany: (ids: number[]) => void;
  onCreateAt: (prefill: {
    session_date: string;
    start_time: string;
    end_time: string;
    ogretmen_id: string;
  }) => void;
};

export default function OturumTeacherMatrixView({
  start,
  end,
  activeDate,
  onActiveDateChange,
  rows,
  rangeTeachers,
  holidays,
  useKisaAd,
  selectedId,
  canWrite,
  onSelect,
  onSelectMany,
  onCreateAt,
}: Props) {
  const now = dayjs();
  // Default: 'lanes' (sıfır sağa taşma; tüm öğretmenler tek bakışta!)
  const [layout, setLayout] = useState<'lanes' | 'grid'>('lanes');
  const [showAllTeachers, setShowAllTeachers] = useState(false);
  const [showClassBlocks, setShowClassBlocks] = useState(false);
  const [classBlocksByTeacher, setClassBlocksByTeacher] = useState<
    Record<number, TeacherOccupancyBlock[]>
  >({});
  const scrollRef = useRef<HTMLDivElement>(null);

  const days = useMemo(() => {
    const out: string[] = [];
    let cur = dayjs(start);
    const finish = dayjs(end);
    let guard = 0;
    while ((cur.isBefore(finish, 'day') || cur.isSame(finish, 'day')) && guard < 35) {
      out.push(cur.format('YYYY-MM-DD'));
      cur = cur.add(1, 'day');
      guard += 1;
    }
    return out;
  }, [start, end]);

  const countsByDay = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rows) {
      const k = r.session_date.slice(0, 10);
      map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }, [rows]);

  const dayRows = useMemo(
    () =>
      rows
        .filter((r) => r.session_date.slice(0, 10) === activeDate)
        .sort((a, b) => a.start_time.localeCompare(b.start_time)),
    [rows, activeDate],
  );

  const teacherColumns = useMemo(() => {
    const activeIds = new Set(dayRows.map((r) => r.ogretmen));
    const list: { id: number; name: string; count: number; plannedIds: number[]; items: BirebirOturum[] }[] = [];
    const seen = new Set<number>();

    for (const r of dayRows) {
      if (seen.has(r.ogretmen)) continue;
      seen.add(r.ogretmen);
      const tRows = dayRows.filter((x) => x.ogretmen === r.ogretmen);
      list.push({
        id: r.ogretmen,
        name: r.ogretmen_ad || `Öğretmen #${r.ogretmen}`,
        count: tRows.length,
        plannedIds: tRows.filter((x) => x.durum === 'PLANLANDI').map((x) => x.id),
        items: tRows,
      });
    }
    if (showAllTeachers) {
      for (const t of rangeTeachers) {
        if (seen.has(t.id) || activeIds.has(t.id)) continue;
        seen.add(t.id);
        list.push({ id: t.id, name: t.name, count: 0, plannedIds: [], items: [] });
      }
    }
    return list.sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name, 'tr'));
  }, [dayRows, showAllTeachers, rangeTeachers]);

  useEffect(() => {
    if (!showClassBlocks || !teacherColumns.length) return;
    let cancelled = false;
    const targets = teacherColumns.slice(0, 18);
    Promise.all(
      targets.map(async (t) => {
        try {
          const blocks = await fetchTeacherDayOccupancy({
            ogretmen_id: t.id,
            date: activeDate,
          });
          return [t.id, blocks.filter((b) => b.kind === 'sinif')] as const;
        } catch {
          return [t.id, [] as TeacherOccupancyBlock[]] as const;
        }
      }),
    ).then((entries) => {
      if (!cancelled) setClassBlocksByTeacher(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [showClassBlocks, activeDate, teacherColumns]);

  const hours = useMemo(() => computeHourBounds(dayRows), [dayRows]);
  const activeHoliday = holidays.find((h) => h.date === activeDate);
  const blockCreate = Boolean(activeHoliday && !activeHoliday.ozel_ders_aktif);

  const nudgeScroll = (dir: -1 | 1) => {
    scrollRef.current?.scrollBy({ left: dir * 320, behavior: 'smooth' });
  };

  return (
    <div>
      {days.length > 1 && (
        <div className="owb-daystrip" role="tablist" aria-label="Gün seçimi">
          {days.map((d) => {
            const cnt = countsByDay.get(d) || 0;
            const h = holidays.find((x) => x.date === d);
            return (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={activeDate === d}
                className={`owb-daypill${activeDate === d ? ' is-active' : ''}${h && !h.ozel_ders_aktif ? ' is-holiday' : ''}`}
                onClick={() => onActiveDateChange(d)}
              >
                {dayjs(d).format('ddd D MMM')}
                {cnt > 0 && <span className="owb-daypill-count">· {cnt}</span>}
              </button>
            );
          })}
        </div>
      )}

      <div className="owb-matrix-bar">
        <span>
          <strong>{dayjs(activeDate).format('D MMMM dddd')}</strong> · {teacherColumns.length} öğretmen, {dayRows.length} özel ders
        </span>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <div className="owb-mini-seg" role="tablist" aria-label="Öğretmen görünüm düzeni">
            <button
              type="button"
              role="tab"
              aria-selected={layout === 'lanes'}
              aria-controls="owb-teacher-panel"
              className={layout === 'lanes' ? 'is-active' : ''}
              onClick={() => setLayout('lanes')}
              title="Tüm öğretmenleri sağa taşmadan alt alta gösterir"
            >
              <Rows3 size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> Şerit
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={layout === 'grid'}
              aria-controls="owb-teacher-panel"
              className={layout === 'grid' ? 'is-active' : ''}
              onClick={() => setLayout('grid')}
              title="Saat × Öğretmen tablosu"
            >
              <Grid3X3 size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> Izgara
            </button>
          </div>

          <button
            type="button"
            className={`owb-filter-toggle${showClassBlocks ? ' is-active' : ''}`}
            style={{ height: 27, fontSize: '0.73rem' }}
            onClick={() => setShowClassBlocks((v) => !v)}
          >
            Sınıf dersleri
          </button>

          <button
            type="button"
            className={`owb-filter-toggle${showAllTeachers ? ' is-active' : ''}`}
            style={{ height: 27, fontSize: '0.73rem' }}
            onClick={() => setShowAllTeachers((v) => !v)}
          >
            <Users size={12} strokeWidth={2} /> Boş öğretmenler
          </button>

          {layout === 'grid' && teacherColumns.length > 4 && (
            <div style={{ display: 'inline-flex', gap: 2 }}>
              <button
                type="button"
                className="owb-btn owb-btn-sm owb-btn-icon"
                style={{ width: 27, height: 27 }}
                aria-label="Sola kaydır"
                onClick={() => nudgeScroll(-1)}
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                className="owb-btn owb-btn-sm owb-btn-icon"
                style={{ width: 27, height: 27 }}
                aria-label="Sağa kaydır"
                onClick={() => nudgeScroll(1)}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>
      </div>

      <div id="owb-teacher-panel" role="tabpanel" aria-label="Öğretmen programı">
      {teacherColumns.length === 0 ? (
        <div className="owb-empty">
          <Users size={22} strokeWidth={1.8} />
          <h4>Bu günde kayıtlı özel ders yok</h4>
          <p>Boş öğretmenler seçeneğiyle bu dönem dersi olan öğretmenleri görüp yeni ders ekleyebilirsiniz.</p>
          <button
            type="button"
            className="owb-btn owb-btn-sm"
            onClick={() => setShowAllTeachers(true)}
          >
            Boş öğretmenleri göster
          </button>
        </div>
      ) : layout === 'lanes' ? (
        <div className="owb-lanes">
          {teacherColumns.map((t) => {
            const sinifItems = showClassBlocks ? classBlocksByTeacher[t.id] || [] : [];
            return (
              <div key={t.id} className="owb-lane">
                <div className="owb-lane-head">
                  <div className="owb-teacher-head">
                    <span className="owb-teacher-name" title={t.name}>{t.name}</span>
                    {canWrite && t.plannedIds.length > 0 && (
                      <button
                        type="button"
                        className="owb-link-btn"
                        style={{ padding: '1px 5px', fontSize: '0.68rem', color: 'var(--owb-accent-ink)' }}
                        title="Planlı derslerini seçip toplu devret veya onayla"
                        onClick={() => onSelectMany(t.plannedIds)}
                      >
                        Seç
                      </button>
                    )}
                  </div>
                  <div className="owb-teacher-sub">{t.count} özel ders</div>
                </div>

                <div className="owb-lane-body">
                  {t.items.map((r) => {
                    const phase = getSessionPhase(r, now);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        className={`owb-block owb-lane-card ${phaseBlockClass(phase, r.oturum_turu)}${selectedId === r.id ? ' is-selected' : ''}`}
                        style={{ padding: '7px 9px' }}
                        onClick={() => onSelect(r)}
                      >
                        <div className="owb-block-top">
                          <span>
                            {(r.start_time || '').slice(0, 5)}–{(r.end_time || '').slice(0, 5)}
                          </span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <OturumWaIcon oturum={r} compact />
                            <span className={`owb-dot ${phaseDotClass(phase, r.oturum_turu)}`} />
                          </span>
                        </div>
                        <div className="owb-block-name" style={{ fontSize: '0.79rem' }}>
                          {r.ogrenci_ad}
                        </div>
                        <div className="owb-block-sub">
                          {resolveDersLabel(r, useKisaAd)}
                          {r.oda_ad ? (
                            <>
                              {' '}· <MapPin size={10} style={{ verticalAlign: -1 }} /> {r.oda_ad}
                            </>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}

                  {sinifItems.map((blk, i) => (
                    <div key={`${blk.start_time}-${i}`} className="owb-lane-class">
                      <strong style={{ fontSize: '0.7rem', color: 'var(--owb-ink-2)', fontVariantNumeric: 'tabular-nums' }}>
                        {blk.start_time}–{blk.end_time} · Sınıf
                      </strong>
                      <span>{blk.title}</span>
                    </div>
                  ))}

                  {canWrite && !blockCreate && (
                    <button
                      type="button"
                      className="owb-slot-empty"
                      style={{ height: 34 }}
                      onClick={() =>
                        onCreateAt({
                          session_date: activeDate,
                          start_time: '15:00',
                          end_time: '16:00',
                          ogretmen_id: String(t.id),
                        })
                      }
                    >
                      <Plus size={12} strokeWidth={2.2} /> Ders ekle
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="owb-matrix-scroll" ref={scrollRef}>
          <table className="owb-matrix-table">
            <thead>
              <tr>
                <th className="owb-matrix-time-col">Saat</th>
                {teacherColumns.map((t) => (
                  <th key={t.id}>
                    <div className="owb-teacher-head">
                      <span className="owb-teacher-name" title={t.name}>{t.name}</span>
                      {canWrite && t.plannedIds.length > 0 && (
                        <button
                          type="button"
                          className="owb-link-btn"
                          style={{ padding: '1px 5px', fontSize: '0.68rem', color: 'var(--owb-accent-ink)' }}
                          title="Bu öğretmenin planlı derslerini seçip toplu devret veya onayla"
                          onClick={() => onSelectMany(t.plannedIds)}
                        >
                          Seç
                        </button>
                      )}
                    </div>
                    <div className="owb-teacher-sub">{t.count} özel ders</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {hours.map((h) => {
                const startHm = `${String(h).padStart(2, '0')}:00`;
                const endHm = `${String(Math.min(h + 1, 23)).padStart(2, '0')}:00`;
                return (
                  <tr key={h}>
                    <td className="owb-matrix-time-cell">{startHm}</td>
                    {teacherColumns.map((t) => {
                      const items = dayRows.filter(
                        (r) => r.ogretmen === t.id && hourOf(r.start_time) === h,
                      );
                      const sinifItems = showClassBlocks
                        ? (classBlocksByTeacher[t.id] || []).filter(
                            (blk) => hourOf(blk.start_time) === h,
                          )
                        : [];

                      return (
                        <td key={t.id} className="owb-matrix-cell">
                          <div className="owb-matrix-cell-inner">
                            {items.map((r) => {
                              const phase = getSessionPhase(r, now);
                              return (
                                <button
                                  key={r.id}
                                  type="button"
                                  className={`owb-block ${phaseBlockClass(phase, r.oturum_turu)}${selectedId === r.id ? ' is-selected' : ''}`}
                                  style={{ padding: '6px 7px' }}
                                  onClick={() => onSelect(r)}
                                >
                                  <div className="owb-block-top">
                                    <span>
                                      {(r.start_time || '').slice(0, 5)}–{(r.end_time || '').slice(0, 5)}
                                    </span>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                      <OturumWaIcon oturum={r} compact />
                                      <span className={`owb-dot ${phaseDotClass(phase, r.oturum_turu)}`} />
                                    </span>
                                  </div>
                                  <div className="owb-block-name" style={{ fontSize: '0.76rem' }}>
                                    {r.ogrenci_ad}
                                  </div>
                                  <div className="owb-block-sub">{resolveDersLabel(r, useKisaAd)}</div>
                                </button>
                              );
                            })}

                            {sinifItems.map((blk, i) => (
                              <div key={`${blk.start_time}-${i}`} className="owb-block is-class" style={{ padding: '5px 7px' }}>
                                <div className="owb-block-top">
                                  <span>{blk.start_time}–{blk.end_time}</span>
                                  <span>Sınıf</span>
                                </div>
                                <div className="owb-block-sub" style={{ color: 'var(--owb-ink-2)' }}>
                                  {blk.title}
                                </div>
                              </div>
                            ))}

                            {items.length === 0 && sinifItems.length === 0 && canWrite && !blockCreate && (
                              <button
                                type="button"
                                className="owb-matrix-empty-btn"
                                aria-label={`${t.name} ${startHm} boş saatine ders ekle`}
                                onClick={() =>
                                  onCreateAt({
                                    session_date: activeDate,
                                    start_time: startHm,
                                    end_time: endHm,
                                    ogretmen_id: String(t.id),
                                  })
                                }
                              >
                                <Plus size={12} strokeWidth={2.2} /> Ekle
                              </button>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </div>
    </div>
  );
}
