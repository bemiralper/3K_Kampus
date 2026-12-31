'use client';

import { useMemo, useState } from 'react';
import type { AttendanceDayFlag, AttendanceDayState, AttendancePeriodRow } from '@/lib/coaching-api';
import { PERIOD_STATUS_LABEL, STATE_LABEL, localISO, mondayOf, parseISO, shiftISO } from '@/components/attendance/devam/devamUtils';
import styles from './StudentDayLog.module.css';

type View = 'list' | 'calendar';

const ISSUE_STATES = new Set<string>(['absent', 'partial', 'late', 'exit', 'excused']);
const SLOT_ORDER = ['morning', 'afternoon', 'evening', ''];
const SLOT_LABEL: Record<string, string> = { morning: 'Sabah', afternoon: 'Öğle', evening: 'Akşam', '': 'Ders' };
const STATUS_RANK: Record<string, number> = { absent: 0, not_at_desk: 1, late: 2, excused: 3, present: 4 };
const WEEKDAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

type Slot = { status: string; time: string; exit: string; detail: string };

function dayState(day: AttendanceDayFlag): AttendanceDayState {
  if (day.state) return day.state;
  if (day.absent) return 'absent';
  if (day.partial) return 'partial';
  if (day.late) return 'late';
  if (day.exit) return 'exit';
  if (day.attended) return 'present';
  if (day.excused) return 'excused';
  return 'none';
}

function slotsOf(day: AttendanceDayFlag, multiPlace: boolean): Record<string, Slot> {
  const out: Record<string, Slot> = {};
  const grouped: Record<string, AttendancePeriodRow[]> = {};
  for (const p of day.periods || []) (grouped[p.period || ''] ||= []).push(p);
  for (const [key, rows] of Object.entries(grouped)) {
    const worst = rows.reduce((a, b) => ((STATUS_RANK[b.status] ?? 9) < (STATUS_RANK[a.status] ?? 9) ? b : a));
    const detail = rows
      .map((p) => [multiPlace ? p.place : '', PERIOD_STATUS_LABEL[p.status] || p.status, p.entry_time, p.exit_time && `çıkış ${p.exit_time}`]
        .filter(Boolean).join(' '))
      .join(' · ');
    out[key] = {
      status: worst.status,
      time: rows.find((p) => p.entry_time && p.status === 'late')?.entry_time || '',
      exit: rows.find((p) => p.exit_time)?.exit_time || '',
      detail,
    };
  }
  return out;
}

function shortDate(iso: string) {
  return parseISO(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

function weekday(iso: string) {
  return parseISO(iso).toLocaleDateString('tr-TR', { weekday: 'short' });
}

function monthTitle(iso: string) {
  const text = parseISO(iso).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
  return text.charAt(0).toLocaleUpperCase('tr-TR') + text.slice(1);
}

export default function StudentDayLog({ days }: { days: AttendanceDayFlag[] }) {
  const [view, setView] = useState<View>('list');
  const [onlyIssues, setOnlyIssues] = useState(false);

  const places = useMemo(() => new Set(days.flatMap((d) => (d.periods || []).map((p) => p.place || p.source))), [days]);
  const multiPlace = places.size > 1;
  const slotKeys = useMemo(() => {
    const used = new Set<string>(days.flatMap((d) => (d.periods || []).map((p) => p.period || '')));
    return SLOT_ORDER.filter((k) => used.has(k));
  }, [days]);
  const issueCount = days.filter((d) => ISSUE_STATES.has(dayState(d))).length;

  const weeks = useMemo(() => {
    const map = new Map<string, AttendanceDayFlag[]>();
    for (const day of [...days].sort((a, b) => b.date.localeCompare(a.date))) {
      if (onlyIssues && !ISSUE_STATES.has(dayState(day))) continue;
      const key = mondayOf(day.date);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(day);
    }
    return [...map.entries()];
  }, [days, onlyIssues]);

  const months = useMemo(() => {
    const byDate = new Map(days.map((d) => [d.date, d]));
    const keys = [...new Set(days.map((d) => d.date.slice(0, 7)))].sort().reverse();
    return keys.map((ym) => {
      const first = `${ym}-01`;
      const start = mondayOf(first);
      const last = new Date(parseISO(first).getFullYear(), parseISO(first).getMonth() + 1, 0);
      const cells: Array<{ iso: string; inMonth: boolean; day?: AttendanceDayFlag }> = [];
      for (let iso = start; iso <= localISO(last) || cells.length % 7; iso = shiftISO(iso, 1)) {
        cells.push({ iso, inMonth: iso.startsWith(ym), day: byDate.get(iso) });
      }
      return { ym, cells };
    });
  }, [days]);

  if (!days.length) return <p className={styles.empty}>Bu aralıkta yoklama kaydı yok.</p>;

  return (
    <section className={styles.log} aria-label="Gün gün">
      <div className={styles.head}>
        <h3>Gün gün</h3>
        <div className={styles.seg} role="group" aria-label="Görünüm">
          <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>Liste</button>
          <button type="button" aria-pressed={view === 'calendar'} onClick={() => setView('calendar')}>Takvim</button>
        </div>
      </div>

      {view === 'list' ? (
        <>
          <div className={styles.seg} role="group" aria-label="Gün süzgeci">
            <button type="button" aria-pressed={!onlyIssues} onClick={() => setOnlyIssues(false)}>Tümü ({days.length})</button>
            <button type="button" aria-pressed={onlyIssues} onClick={() => setOnlyIssues(true)}>Sorunlu ({issueCount})</button>
          </div>
          {!weeks.length ? <p className={styles.empty}>Bu aralıkta sorunlu gün yok.</p> : null}
          {weeks.map(([monday, rows]) => {
            const absent = rows.filter((d) => dayState(d) === 'absent').length;
            const partial = rows.filter((d) => dayState(d) === 'partial').length;
            const late = rows.filter((d) => d.late).length;
            const summary = [absent && `${absent} gelmedi`, partial && `${partial} kısmi`, late && `${late} geç`].filter(Boolean).join(' · ');
            return (
              <div key={monday} className={styles.week}>
                <div className={styles.weekHead}>
                  <strong>{shortDate(monday)} – {shortDate(shiftISO(monday, 6))}</strong>
                  <span>{summary || 'Sorun yok'}</span>
                </div>
                <ul>
                  {rows.map((day) => {
                    const state = dayState(day);
                    const slots = slotsOf(day, multiPlace);
                    return (
                      <li key={day.date} className={styles.row} data-state={state}>
                        <span className={styles.when}>
                          <strong>{shortDate(day.date)}</strong>
                          <small>{weekday(day.date)}</small>
                        </span>
                        <span className={styles.state}>{STATE_LABEL[state]}</span>
                        <span className={styles.slots}>
                          {slotKeys.map((key) => {
                            const slot = slots[key];
                            const label = `${SLOT_LABEL[key]}: ${slot ? slot.detail : 'kayıt yok'}`;
                            return (
                              <span key={key} className={styles.slot} data-status={slot?.status || 'none'} title={label} aria-label={label}>
                                <b>{SLOT_LABEL[key]}</b>
                                <small>{slot?.exit ? `↦ ${slot.exit}` : slot?.time || (slot ? PERIOD_STATUS_LABEL[slot.status] || '' : '–')}</small>
                              </span>
                            );
                          })}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </>
      ) : (
        <>
          {months.map(({ ym, cells }) => (
            <div key={ym} className={styles.month}>
              <strong>{monthTitle(`${ym}-01`)}</strong>
              <div className={styles.grid} role="grid" aria-label={monthTitle(`${ym}-01`)}>
                <div className={styles.gridRow} role="row">
                  {WEEKDAYS.map((w) => <span key={w} role="columnheader" className={styles.dow}>{w}</span>)}
                </div>
                {Array.from({ length: Math.ceil(cells.length / 7) }, (_, weekIdx) => (
                  <div key={`${ym}-w${weekIdx}`} className={styles.gridRow} role="row">
                    {cells.slice(weekIdx * 7, weekIdx * 7 + 7).map(({ iso, inMonth, day }) => {
                      const state = day ? dayState(day) : 'none';
                      const label = `${shortDate(iso)}: ${day ? (STATE_LABEL[state] || state) : 'Kayıt yok'}`;
                      return (
                        <span
                          key={iso}
                          role="gridcell"
                          className={styles.cell}
                          data-state={inMonth ? state : 'out'}
                          title={label}
                          aria-label={label}
                        >
                          {inMonth ? Number(iso.slice(8)) : ''}
                        </span>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className={styles.legend}>
            {(['absent', 'partial', 'late', 'exit', 'excused', 'present'] as AttendanceDayState[]).map((s) => (
              <span key={s}><i data-state={s} />{STATE_LABEL[s]}</span>
            ))}
            <span><i data-state="not_at_desk" />Masada yok</span>
          </div>
        </>
      )}
    </section>
  );
}
