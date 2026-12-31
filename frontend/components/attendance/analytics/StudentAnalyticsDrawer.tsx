'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, ExternalLink, FileDown, MessageCircle, Send, X } from 'lucide-react';
import { trapFocus, useRestoreFocus } from '@/components/attendance/AttendanceNotifySheet';
import DevamIzinModal from '@/components/attendance/devam/DevamIzinModal';
import {
  downloadAttendanceCalendarPdf,
  fetchAttendanceStudentHistory,
  previewAttendanceCalendarNotify,
  sendAttendanceCalendarNotify,
  type AttendanceAnalyticsStudent,
  type AttendanceNotifyPreview,
  type AttendanceStudentHistory,
} from '@/lib/coaching-api';
import {
  DAY_STATE_LABEL,
  SEVERITY_LABEL,
  fmtPct,
  formatDateTR,
  formatDateTimeTR,
  initials,
} from './utils';
import styles from './analytics.module.css';

const PERIOD_TR: Record<string, string> = {
  morning: 'Sabah',
  afternoon: 'Öğle',
  evening: 'Akşam',
};

const MONTH_NAMES_TR = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
];

const WEEKDAY_SHORT_TR = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

type CalendarDayCell = {
  date: string;
  dayNum: number;
  state: string;
  entry?: AttendanceStudentHistory['days'][number];
};

type CalendarMonthGroup = {
  key: string;
  label: string;
  leadingEmpty: number;
  days: CalendarDayCell[];
  absentCount: number;
  lateCount: number;
  presentCount: number;
};

function RateRing({ rate }: { rate: number | null }) {
  const val = Math.max(0, Math.min(100, rate ?? 0));
  const r = 34;
  const c = 2 * Math.PI * r;
  const offset = c - (val / 100) * c;
  const color = rate === null ? '#94a3b8' : rate < 80 ? '#ef4444' : rate < 90 ? '#f59e0b' : '#16a36a';
  return (
    <svg width="84" height="84" viewBox="0 0 84 84" aria-label={`Katılım ${fmtPct(rate)}`}>
      <circle cx="42" cy="42" r={r} fill="none" stroke="rgba(148,163,184,0.22)" strokeWidth="8" />
      <circle
        cx="42"
        cy="42"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="8"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
        transform="rotate(-90 42 42)"
      />
      <text x="42" y="46" textAnchor="middle" fontSize="15" fontWeight="750" fill="currentColor">
        {rate === null ? '—' : `%${Math.round(rate)}`}
      </text>
    </svg>
  );
}

export default function StudentAnalyticsDrawer({
  student,
  startDate,
  endDate,
  portal,
  onClose,
  onNotified,
  onToast,
}: {
  student: AttendanceAnalyticsStudent;
  startDate: string;
  endDate: string;
  portal: 'admin' | 'coach';
  onClose: () => void;
  onNotified: () => void;
  onToast: (msg: string) => void;
}) {
  const [history, setHistory] = useState<AttendanceStudentHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [selectedDay, setSelectedDay] = useState<string>('');
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [preview, setPreview] = useState<AttendanceNotifyPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [veliIds, setVeliIds] = useState<number[]>([]);
  const [includeStudent, setIncludeStudent] = useState(false);
  const [sendBusy, setSendBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [notifyError, setNotifyError] = useState('');
  const [izinOpen, setIzinOpen] = useState(false);

  useRestoreFocus();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !izinOpen && !sendBusy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [izinOpen, sendBusy, onClose]);

  const histSeq = useRef(0);
  const notifySeq = useRef(0);

  const loadHistory = useCallback(async () => {
    const seq = ++histSeq.current;
    setLoading(true);
    setHistoryError('');
    setSelectedDay('');
    try {
      const res = await fetchAttendanceStudentHistory(student.student_id, {
        start_date: startDate,
        end_date: endDate,
        date: endDate,
      });
      if (seq !== histSeq.current) return;
      if (!res.success || !res.data) {
        setHistoryError(res.error || 'Yoklama geçmişi yüklenemedi.');
        return;
      }
      setHistory(res.data);
      const safeDays = Array.isArray(res.data.days) ? res.data.days : [];
      const firstIssue = safeDays.slice().reverse().find((d) => d.state === 'absent' || d.state === 'late' || d.state === 'partial');
      if (firstIssue) setSelectedDay(firstIssue.date);
      else if (safeDays.length) setSelectedDay(safeDays[safeDays.length - 1].date);
    } catch {
      if (seq === histSeq.current) setHistoryError('Yoklama geçmişi yüklenemedi.');
    } finally {
      if (seq === histSeq.current) setLoading(false);
    }
  }, [endDate, startDate, student.student_id]);

  useEffect(() => {
    setNotifyOpen(false);
    setPreview(null);
    void loadHistory();
  }, [loadHistory]);

  const calendarMonths = useMemo<CalendarMonthGroup[]>(() => {
    const map = new Map<string, AttendanceStudentHistory['days'][number]>();
    (history?.days ?? []).forEach((d) => map.set(d.date, d));
    const grouped = new Map<string, CalendarMonthGroup>();
    const cur = new Date(`${startDate}T00:00:00Z`);
    const end = new Date(`${endDate}T00:00:00Z`);
    const guard = 400;
    let i = 0;
    while (cur <= end && i < guard) {
      const iso = cur.toISOString().slice(0, 10);
      const y = cur.getUTCFullYear();
      const m = cur.getUTCMonth();
      const key = `${y}-${String(m + 1).padStart(2, '0')}`;
      let group = grouped.get(key);
      if (!group) {
        // Haftanın günü (Pzt=0 .. Paz=6)
        const dow = (cur.getUTCDay() + 6) % 7;
        group = {
          key,
          label: `${MONTH_NAMES_TR[m]} ${y}`,
          leadingEmpty: dow,
          days: [],
          absentCount: 0,
          lateCount: 0,
          presentCount: 0,
        };
        grouped.set(key, group);
      }
      const entry = map.get(iso);
      const state = entry?.state || 'none';
      if (state === 'absent') group.absentCount += 1;
      else if (state === 'partial') { group.absentCount += 1; }
      else if (state === 'late') { group.lateCount += 1; group.presentCount += 1; }
      else if (state === 'present' || state === 'exit') group.presentCount += 1;
      group.days.push({ date: iso, dayNum: cur.getUTCDate(), state, entry });
      cur.setUTCDate(cur.getUTCDate() + 1);
      i += 1;
    }
    return [...grouped.values()].reverse();
  }, [endDate, history?.days, startDate]);

  const activeDayEntry = useMemo(
    () => (history?.days ?? []).find((d) => d.date === selectedDay),
    [history?.days, selectedDay],
  );

  const openNotify = async () => {
    const seq = ++notifySeq.current;
    setNotifyOpen(true);
    setPreviewBusy(true);
    setNotifyError('');
    try {
      const res = await previewAttendanceCalendarNotify(student.student_id, {
        start_date: startDate,
        end_date: endDate,
      });
      if (seq !== notifySeq.current) return;
      if (!res.success || !res.data) {
        setNotifyError(res.error || 'Bildirim önizlemesi alınamadı.');
        return;
      }
      setPreview(res.data);
      const validVelis = (res.data.recipients || [])
        .filter((r) => r.recipient_type === 'veli' && r.veli_id && !r.skip_reason)
        .map((r) => r.veli_id as number);
      setVeliIds(validVelis);
      setIncludeStudent(false);
    } catch {
      if (seq === notifySeq.current) setNotifyError('Bildirim önizlemesi alınamadı.');
    } finally {
      if (seq === notifySeq.current) setPreviewBusy(false);
    }
  };

  const handleSend = async () => {
    if (!veliIds.length && !includeStudent) return;
    setSendBusy(true);
    setNotifyError('');
    try {
      const res = await sendAttendanceCalendarNotify(student.student_id, {
        start_date: startDate,
        end_date: endDate,
        veli_ids: veliIds,
        include_student: includeStudent,
      });
      if (!res.success || !res.data) {
        setNotifyError(res.error || 'Bildirim gönderilemedi.');
        return;
      }
      if ((res.data.sent ?? 0) === 0) {
        setNotifyError(res.data.errors?.[0] || 'Hiçbir alıcıya gönderilemedi.');
        return;
      }
      const extra = res.data.skipped > 0 && res.data.errors?.[0] ? ` ${res.data.errors[0]}` : '';
      onToast(`${student.student_name}: ${res.data.sent} bildirim sıraya alındı.${extra}`);
      setNotifyOpen(false);
      onNotified();
    } catch {
      setNotifyError('Bildirim gönderilemedi.');
    } finally {
      setSendBusy(false);
    }
  };

  const handlePdf = async () => {
    setPdfBusy(true);
    try {
      await downloadAttendanceCalendarPdf(
        student.student_id,
        { start_date: startDate, end_date: endDate, date: endDate },
        `devamsizlik_${student.student_id}.pdf`,
      );
      onToast('PDF indirildi.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'PDF indirilemedi.');
    } finally {
      setPdfBusy(false);
    }
  };

  const profileHref = portal === 'admin'
    ? `/ogrenciler/${student.student_id}`
    : `/coach/ogrenciler/${student.student_id}`;

  return (
    <>
      <button type="button" tabIndex={-1} className={styles.drawerBackdrop} aria-label="Kapat" onClick={() => { if (!sendBusy) onClose(); }} />
      <aside
        className={styles.drawer}
        role="dialog"
        aria-modal="true"
        aria-label={`${student.student_name} analiz detayı`}
        onKeyDown={trapFocus}
      >
        <header className={styles.drawerHead}>
          <div className={styles.drawerWho}>
            <span className={styles.drawerAvatar}>
              {student.photo_url ? <img src={student.photo_url} alt="" /> : initials(student.student_name)}
            </span>
            <div>
              <h3>{student.student_name}</h3>
              <p>
                {[
                  student.sinif_name,
                  student.library_name ? (student.library_seat ? `${student.library_name} · ${student.library_seat}` : student.library_name) : '',
                  student.coach_name,
                ].filter(Boolean).join(' · ')}
              </p>
              <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span className={styles.sevBadge} data-sev={student.severity}>{SEVERITY_LABEL[student.severity]}</span>
                {student.last_notification && (
                  <span className={styles.notifBadge} data-status={student.last_notification.status}>
                    {student.last_notification.status_label} · {formatDateTimeTR(student.last_notification.sent_at)}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Kapat" autoFocus>
            <X size={17} aria-hidden />
          </button>
        </header>

        <div className={styles.drawerBody}>
          <div className={styles.ringCard}>
            <RateRing rate={student.attendance_rate} />
            <div className={styles.ringStats}>
              <div className={styles.ringStat}><b>{student.absent_days}</b><span>Devamsız gün</span></div>
              <div className={styles.ringStat}><b>{student.late_days}</b><span>Geç gün</span></div>
              <div className={styles.ringStat}><b>{student.exit_days}</b><span>Erken çıkış</span></div>
              <div className={styles.ringStat}><b>{student.consecutive_absent}</b><span>Ardışık</span></div>
            </div>
          </div>

          <section className={styles.drawerSection}>
            <h4>Sınıf vs Kütüphane katılımı</h4>
            <div className={styles.compareRow}>
              <div className={styles.compareHead}>
                <span>Sınıf yoklaması</span>
                <strong>{fmtPct(student.class_rate)}</strong>
              </div>
              <div className={styles.compareTrack}>
                <div className={styles.compareFill} style={{ width: `${student.class_rate ?? 0}%`, background: '#0061a6' }} />
              </div>
            </div>
            <div className={styles.compareRow}>
              <div className={styles.compareHead}>
                <span>Kütüphane yoklaması</span>
                <strong>{fmtPct(student.library_rate)}</strong>
              </div>
              <div className={styles.compareTrack}>
                <div className={styles.compareFill} style={{ width: `${student.library_rate ?? 0}%`, background: '#7c3aed' }} />
              </div>
            </div>
          </section>

          <section className={styles.drawerSection}>
            <h4>Yoklama takvimi ({formatDateTR(startDate)} – {formatDateTR(endDate)})</h4>
            {loading ? (
              <div className={styles.skeleton} style={{ height: 120 }} />
            ) : historyError ? (
              <div role="alert" className={styles.alert}>
                <span>{historyError}</span>
                <button type="button" className={styles.btn} onClick={() => void loadHistory()}>Tekrar dene</button>
              </div>
            ) : (
              <div className={styles.calMonths}>
                <div className={styles.calLegend}>
                  <span><i className={styles.calSwatch} data-state="present" />Var</span>
                  <span><i className={styles.calSwatch} data-state="late" />Geç</span>
                  <span><i className={styles.calSwatch} data-state="absent" />Yok</span>
                  <span><i className={styles.calSwatch} data-state="partial" />Kısmi</span>
                  <span><i className={styles.calSwatch} data-state="excused" />İzinli</span>
                  <span><i className={styles.calSwatch} data-state="exit" />Çıkış</span>
                  <span><i className={styles.calSwatch} data-state="not_at_desk" />Masada Değil</span>
                </div>
                {calendarMonths.map((month) => {
                  const activeInMonth = activeDayEntry && activeDayEntry.date.startsWith(month.key);
                  return (
                    <div key={month.key} className={styles.calMonthCard}>
                      <div className={styles.calMonthHead}>
                        <strong>{month.label}</strong>
                        <div className={styles.calMonthStats}>
                          {month.absentCount > 0 && <span data-tone="absent">{month.absentCount} yok/kısmi</span>}
                          {month.lateCount > 0 && <span data-tone="late">{month.lateCount} geç</span>}
                          {month.presentCount > 0 && <span data-tone="present">{month.presentCount} var</span>}
                        </div>
                      </div>
                      <div className={styles.calWeekHeads}>
                        {WEEKDAY_SHORT_TR.map((wd) => (
                          <span key={wd}>{wd}</span>
                        ))}
                      </div>
                      <div className={styles.calGrid}>
                        {Array.from({ length: month.leadingEmpty }).map((_, idx) => (
                          <span key={`empty-${idx}`} className={styles.calSpacer} aria-hidden />
                        ))}
                        {month.days.map((cell) => (
                          <button
                            key={cell.date}
                            type="button"
                            className={styles.calCell}
                            data-state={cell.state}
                            data-clickable={Boolean(cell.entry)}
                            data-selected={selectedDay === cell.date}
                            disabled={!cell.entry}
                            onClick={() => setSelectedDay(cell.date)}
                            title={`${formatDateTR(cell.date)} · ${DAY_STATE_LABEL[cell.state] || cell.state}`}
                          >
                            {cell.dayNum}
                          </button>
                        ))}
                      </div>
                      {activeInMonth && activeDayEntry && (
                        <div className={styles.calDetail}>
                          <strong>{formatDateTR(activeDayEntry.date)} · {DAY_STATE_LABEL[activeDayEntry.state || 'none'] || activeDayEntry.state || 'Kayıt yok'}</strong>
                          {(activeDayEntry.periods ?? []).map((p, idx) => (
                            <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, color: 'var(--a-mute)' }}>
                              <span>
                                {p.source === 'library' ? 'Kütüphane' : 'Sınıf'}
                                {p.place ? ` · ${p.place}` : ''}
                                {p.period ? ` · ${PERIOD_TR[p.period] || p.period}` : ''}
                              </span>
                              <strong style={{ color: 'var(--a-ink)' }}>
                                {DAY_STATE_LABEL[p.status] || p.status}
                                {p.entry_time ? ` · ${p.entry_time}` : ''}
                                {p.exit_time ? ` (çıkış ${p.exit_time})` : ''}
                              </strong>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {notifyOpen && (
            <section className={styles.notifyBox} aria-label="Veli bildirimi">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13.5 }}>Veliye takvim raporu gönder (WhatsApp)</strong>
                <button type="button" className={styles.btnGhost} onClick={() => setNotifyOpen(false)}>Kapat</button>
              </div>
              {previewBusy ? (
                <div className={styles.skeleton} style={{ height: 64 }} />
              ) : preview ? (
                <>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--a-mute)' }}>
                    {preview.gelmedigi_gun_sayisi} devamsız gün · {preview.gec_geldigi_gun_sayisi} geç gün
                  </p>
                  {preview.recipients.map((rec, i) => {
                    const isVeli = rec.recipient_type === 'veli';
                    const disabled = Boolean(rec.skip_reason) || (isVeli && !rec.veli_id);
                    const checked = isVeli
                      ? Boolean(rec.veli_id && veliIds.includes(rec.veli_id))
                      : includeStudent;
                    return (
                      <label key={i} className={styles.recipRow} style={{ opacity: disabled ? 0.6 : 1 }}>
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={checked}
                          onChange={(e) => {
                            if (isVeli && rec.veli_id) {
                              setVeliIds((prev) => e.target.checked ? [...prev, rec.veli_id!] : prev.filter((id) => id !== rec.veli_id));
                            } else {
                              setIncludeStudent(e.target.checked);
                            }
                          }}
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <strong>{rec.display_name || (isVeli ? 'Veli' : 'Öğrenci')}</strong>
                          <span style={{ marginLeft: 6, color: 'var(--a-mute)', fontSize: 11.5 }}>{rec.telefon}</span>
                          {rec.skip_reason && <div style={{ color: 'var(--a-bad)', fontSize: 11.5 }}>{rec.skip_reason}</div>}
                        </div>
                      </label>
                    );
                  })}
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    disabled={sendBusy || (!veliIds.length && !includeStudent)}
                    onClick={() => void handleSend()}
                  >
                    <Send size={14} aria-hidden />
                    {sendBusy ? 'Gönderiliyor…' : `Gönder (${veliIds.length + (includeStudent ? 1 : 0)})`}
                  </button>
                </>
              ) : null}
              {notifyError && <p style={{ margin: 0, color: 'var(--a-bad)', fontSize: 12.5 }}>{notifyError}</p>}
            </section>
          )}
        </div>

        <footer className={styles.drawerFoot}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className={styles.btn} onClick={() => setIzinOpen(true)}>
              <CalendarPlus size={15} aria-hidden /> İzin ekle
            </button>
            <button type="button" className={styles.btn} onClick={() => void handlePdf()} disabled={pdfBusy}>
              <FileDown size={15} aria-hidden /> {pdfBusy ? 'Hazırlanıyor…' : 'PDF'}
            </button>
            <button type="button" className={styles.btnPrimary} onClick={() => void openNotify()}>
              <MessageCircle size={15} aria-hidden /> Veliye gönder
            </button>
          </div>
          <Link href={profileHref} className={styles.btnGhost}>
            Öğrenci 360 <ExternalLink size={13} aria-hidden />
          </Link>
        </footer>
      </aside>
      {izinOpen && (
        <DevamIzinModal
          students={[{ id: student.student_id, name: student.student_name, sinif: student.sinif_name }]}
          initialStudentId={student.student_id}
          initialDate={selectedDay || endDate}
          onClose={() => setIzinOpen(false)}
          onSaved={(message) => {
            setIzinOpen(false);
            onToast(message || 'İzin kaydedildi.');
            void loadHistory();
            onNotified();
          }}
        />
      )}
    </>
  );
}
