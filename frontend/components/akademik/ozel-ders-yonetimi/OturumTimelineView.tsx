'use client';

import { useMemo } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import { Lock, MapPin, Plus, Repeat2 } from 'lucide-react';
import { resolveDersLabel, type BirebirOturum, type OzelDersTatil } from '@/lib/ozel-ders-api';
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
  holidays: OzelDersTatil[];
  useKisaAd: boolean;
  selectedId: number | null;
  canWrite: boolean;
  onSelect: (r: BirebirOturum) => void;
  onCreateAt: (prefill: { session_date: string; start_time: string; end_time: string }) => void;
};

export default function OturumTimelineView({
  start,
  end,
  activeDate,
  onActiveDateChange,
  rows,
  holidays,
  useKisaAd,
  selectedId,
  canWrite,
  onSelect,
  onCreateAt,
}: Props) {
  const now = dayjs();
  const todayIso = now.format('YYYY-MM-DD');
  const currentHour = now.hour();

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

  const hours = useMemo(() => computeHourBounds(dayRows), [dayRows]);

  const byHour = useMemo(() => {
    const map = new Map<number, BirebirOturum[]>();
    for (const r of dayRows) {
      const h = hourOf(r.start_time);
      const list = map.get(h);
      if (list) list.push(r);
      else map.set(h, [r]);
    }
    return map;
  }, [dayRows]);

  const activeHoliday = holidays.find((h) => h.date === activeDate);

  return (
    <div className="owb-timeline">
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

      {activeHoliday && !activeHoliday.ozel_ders_aktif && (
        <div className="owb-global-nudge">
          <span className="owb-global-nudge-left">
            {dayjs(activeDate).format('D MMMM')} resmi tatil: <strong>{activeHoliday.title}</strong> — bu güne yeni ders eklenemez.
          </span>
        </div>
      )}

      {hours.map((h) => {
        const label = `${String(h).padStart(2, '0')}:00`;
        const endLabel = `${String(Math.min(h + 1, 23)).padStart(2, '0')}:00`;
        const items = byHour.get(h) || [];
        const isNowHour = activeDate === todayIso && h === currentHour;

        return (
          <div key={h} className={`owb-hour-row${isNowHour ? ' is-now' : ''}`}>
            <div className="owb-hour-label">
              {label}
              {items.length > 0 && <span>{items.length} ders</span>}
            </div>
            <div className="owb-hour-lanes">
              {items.map((r) => {
                const phase = getSessionPhase(r, now);
                return (
                  <button
                    key={r.id}
                    type="button"
                    className={`owb-block ${phaseBlockClass(phase, r.oturum_turu)}${selectedId === r.id ? ' is-selected' : ''}`}
                    onClick={() => onSelect(r)}
                  >
                    <div className="owb-block-top">
                      <span>
                        {(r.start_time || '').slice(0, 5)}–{(r.end_time || '').slice(0, 5)}
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {r.oturum_turu === 'TELAFI' && <Repeat2 size={11} strokeWidth={2} />}
                        {(r.hakedis_durum === 'ONAYLANDI' || r.hakedis_durum === 'BORDOYA_ISLENDI') && (
                          <Lock size={10} strokeWidth={2} />
                        )}
                        <OturumWaIcon oturum={r} compact />
                        <span className={`owb-dot ${phaseDotClass(phase, r.oturum_turu)}`} />
                      </span>
                    </div>
                    <div className="owb-block-name">{r.ogrenci_ad}</div>
                    <div className="owb-block-sub">
                      {resolveDersLabel(r, useKisaAd)}
                      {r.ogretmen_ad ? ` · ${r.ogretmen_ad}` : ''}
                      {r.oda_ad ? (
                        <>
                          {' '}· <MapPin size={10} strokeWidth={2} style={{ verticalAlign: -1 }} /> {r.oda_ad}
                        </>
                      ) : null}
                    </div>
                  </button>
                );
              })}

              {canWrite && !(activeHoliday && !activeHoliday.ozel_ders_aktif) && (
                <button
                  type="button"
                  className="owb-slot-empty"
                  onClick={() =>
                    onCreateAt({
                      session_date: activeDate,
                      start_time: label,
                      end_time: endLabel,
                    })
                  }
                >
                  <Plus size={12} strokeWidth={2.2} />
                  {items.length ? 'Bu saate ekle' : 'Ders ekle'}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
