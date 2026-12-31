'use client';

import { useEffect, useMemo, useRef, useState, type WheelEvent } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CalendarPlus, Phone, Trash2, UserRound } from 'lucide-react';
import {
  downloadAttendanceCalendarPdf,
  fetchAttendanceStudentHistory,
  fetchStudentParents,
  previewAttendanceCalendarNotify,
  sendAttendanceCalendarNotify,
  type AttendanceNotifyRecipient,
  type AttendanceRangeParams,
  type AttendanceStudentHistory,
  type StudentParent,
} from '@/lib/coaching-api';
import { deleteIzin, fetchIzinler, type OgrenciIzin } from '@/lib/kutuphane-api';
import AppDatePicker from '@/components/ui/AppDatePicker';
import { useRestoreFocus } from '@/components/attendance/AttendanceNotifySheet';
import DevamIzinModal from '@/components/attendance/devam/DevamIzinModal';
import { studentMeta } from '@/components/attendance/devam/devamUtils';
import { istanbulToday } from './attendance-utils';
import { useModalScrollLock } from '@/hooks/useModalScrollLock';
import StudentDayLog from './StudentDayLog';
import './yoklama-student-drawer.css';

const IZIN_PREVIEW = 3;

function izinOverlaps(izin: OgrenciIzin, start: string, end: string) {
  if (!izin.aktif_mi) return false;
  if (end && izin.baslangic_tarihi > end) return false;
  return !izin.bitis_tarihi || !start || izin.bitis_tarihi >= start;
}

function izinWhen(izin: OgrenciIzin) {
  const start = dayParts(izin.baslangic_tarihi).date;
  const end = izin.bitis_tarihi ? dayParts(izin.bitis_tarihi).date : '';
  const span = !end ? `${start} itibarıyla` : start === end ? start : `${start} – ${end}`;
  const weekly = izin.tekrar_modu === 'WEEKLY' && izin.gun_adi ? `Her ${izin.gun_adi}` : '';
  return [weekly, izin.periyot_adi || 'Tüm gün', span, izin.library_adi].filter(Boolean).join(' · ');
}

function severityLabel(severity: string) {
  if (severity === 'alarm') return 'Alarm';
  if (severity === 'attention') return 'Dikkat';
  return 'Normal';
}

function shiftDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return localISO(d);
}

const RANGE_PRESETS: Array<{ key: string; label: string; make: (end: string) => AttendanceRangeParams }> = [
  { key: '14', label: 'Son 14 gün', make: (end) => ({ date: end, range: 'custom', start_date: shiftDays(end, -13), end_date: end }) },
  { key: 'month', label: 'Bu ay', make: (end) => ({ date: end, range: 'custom', start_date: `${end.slice(0, 8)}01`, end_date: end }) },
  { key: '90', label: 'Son 3 ay', make: (end) => ({ date: end, range: 'custom', start_date: shiftDays(end, -89), end_date: end }) },
  { key: 'term', label: 'Dönem', make: (end) => ({ date: end, range: 'term' }) },
];

function capitalizeTr(value: string) {
  if (!value) return value;
  return value.charAt(0).toLocaleUpperCase('tr-TR') + value.slice(1);
}

function localISO(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayParts(iso: string) {
  try {
    const d = new Date(`${iso}T00:00:00`);
    return {
      weekday: capitalizeTr(d.toLocaleDateString('tr-TR', { weekday: 'long' })),
      date: d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' }),
    };
  } catch {
    return { weekday: '', date: iso };
  }
}

function recipientKey(row: AttendanceNotifyRecipient) {
  if (row.recipient_type === 'ogrenci') return `ogrenci:${row.ogrenci_id}`;
  return `veli:${row.ogrenci_id}:${row.veli_id}`;
}

export default function YoklamaStudentDrawer({
  studentId,
  date,
  rangeParams,
  onClose,
  onChanged,
}: {
  studentId: number;
  date: string;
  rangeParams?: AttendanceRangeParams;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [history, setHistory] = useState<AttendanceStudentHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState<AttendanceRangeParams>(rangeParams || { date });
  const [preset, setPreset] = useState('');
  const [pdfStart, setPdfStart] = useState(rangeParams?.start_date || date);
  const [pdfEnd, setPdfEnd] = useState(rangeParams?.end_date || date);
  const [rangeError, setRangeError] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [notifyLoading, setNotifyLoading] = useState(false);
  const [notifySending, setNotifySending] = useState(false);
  const [notifyError, setNotifyError] = useState('');
  const [notifySuccess, setNotifySuccess] = useState('');
  const [recipients, setRecipients] = useState<AttendanceNotifyRecipient[]>([]);
  const [notifyCounts, setNotifyCounts] = useState({ absent: 0, late: 0 });
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [parents, setParents] = useState<StudentParent[]>([]);
  const [izinler, setIzinler] = useState<OgrenciIzin[] | null>(null);
  const [izinReload, setIzinReload] = useState(0);
  const [izinOpen, setIzinOpen] = useState(false);
  const [izinBusy, setIzinBusy] = useState('');
  const [confirmDeleteIzin, setConfirmDeleteIzin] = useState<OgrenciIzin | null>(null);
  const [izinAll, setIzinAll] = useState(false);
  const [info, setInfo] = useState('');
  const [izinError, setIzinError] = useState('');
  const pathname = usePathname() || '';
  const profileHref = pathname.startsWith('/coach') ? `/coach/ogrenciler/${studentId}` : `/ogrenciler/${studentId}`;
  const notifyOpenRef = useRef(false);
  notifyOpenRef.current = notifyOpen;
  const izinOpenRef = useRef(false);
  izinOpenRef.current = izinOpen;
  const confirmDeleteRef = useRef(false);
  confirmDeleteRef.current = Boolean(confirmDeleteIzin);

  useEffect(() => {
    let cancelled = false;
    setParents([]);
    fetchStudentParents(studentId)
      .then((res) => {
        if (!cancelled && res.success) setParents(res.data?.veliler || []);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [studentId]);

  useEffect(() => {
    let cancelled = false;
    fetchIzinler({ ogrenci_id: studentId })
      .then((res) => {
        if (!cancelled) setIzinler(res.success && Array.isArray(res.data) ? res.data : null);
      })
      .catch(() => { if (!cancelled) setIzinler(null); });
    return () => { cancelled = true; };
  }, [studentId, izinReload]);

  useEffect(() => { setIzinAll(false); }, [studentId, pdfStart, pdfEnd]);

  const rangeIzinler = useMemo(
    () => (izinler || [])
      .filter((izin) => izinOverlaps(izin, pdfStart, pdfEnd))
      .sort((a, b) => b.baslangic_tarihi.localeCompare(a.baslangic_tarihi)),
    [izinler, pdfEnd, pdfStart],
  );

  const refreshAll = () => {
    setIzinReload((n) => n + 1);
    setQuery((prev) => ({ ...prev }));
    onChanged?.();
  };

  const removeIzin = (izin: OgrenciIzin) => {
    setConfirmDeleteIzin(izin);
  };

  const confirmRemoveIzin = async () => {
    const izin = confirmDeleteIzin;
    if (!izin) return;
    setConfirmDeleteIzin(null);
    setIzinBusy(izin.id);
    setInfo('');
    setIzinError('');
    try {
      const res = await deleteIzin(izin.id);
      if (!res.success) throw new Error(res.error || 'İzin silinemedi.');
      setInfo('İzin silindi.');
      refreshAll();
    } catch (err) {
      setIzinError(err instanceof Error ? err.message : 'İzin silinemedi.');
    } finally {
      setIzinBusy('');
    }
  };

  useModalScrollLock(true);
  useRestoreFocus();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmDeleteRef.current) {
        setConfirmDeleteIzin(null);
        return;
      }
      if (izinOpenRef.current) return;
      if (notifyOpenRef.current) {
        setNotifyOpen(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  useEffect(() => {
    const next = rangeParams || { date };
    setQuery((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    setPreset('');
  }, [date, rangeParams]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchAttendanceStudentHistory(studentId, query)
      .then((res) => {
        if (cancelled) return;
        const next = res.success && res.data ? res.data : null;
        setHistory(next);
        if (next) {
          const end = next.end_date || query.end_date || date;
          setPdfStart(next.start_date || end);
          setPdfEnd(end);
        }
      })
      .catch(() => { if (!cancelled) setHistory(null); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [studentId, date, query]);

  const applyRange = (start: string, end: string) => {
    setPdfStart(start);
    setPdfEnd(end);
    if (!start || !end) return;
    if (start > end) {
      setRangeError('Başlangıç, bitişten sonra olamaz.');
      return;
    }
    setRangeError('');
    setPreset('');
    setQuery({ date: end, range: 'custom', start_date: start, end_date: end });
  };

  const pickPreset = (key: string) => {
    const item = RANGE_PRESETS.find((p) => p.key === key);
    if (!item) return;
    const today = istanbulToday();
    setRangeError('');
    setPreset(key);
    setQuery(item.make(date && date < today ? date : today));
  };

  useEffect(() => {
    if (!notifyOpen) return undefined;
    let cancelled = false;
    setNotifyLoading(true);
    setNotifyError('');
    setNotifySuccess('');
    previewAttendanceCalendarNotify(studentId, { start_date: pdfStart, end_date: pdfEnd })
      .then((res) => {
        if (cancelled) return;
        if (!res.success || !res.data) {
          setRecipients([]);
          setNotifyError(res.error || 'Alıcılar yüklenemedi.');
          return;
        }
        setRecipients(res.data.recipients || []);
        setNotifyCounts({
          absent: res.data.gelmedigi_gun_sayisi,
          late: res.data.gec_geldigi_gun_sayisi,
        });
        setExcluded(new Set(
          (res.data.recipients || []).filter((row) => row.skip_reason).map(recipientKey),
        ));
      })
      .catch(() => {
        if (!cancelled) setNotifyError('Alıcılar yüklenemedi.');
      })
      .finally(() => {
        if (!cancelled) setNotifyLoading(false);
      });
    return () => { cancelled = true; };
  }, [notifyOpen, studentId, pdfStart, pdfEnd]);

  const downloadPdf = async () => {
    if (!pdfStart || !pdfEnd) {
      setPdfError('Tarih aralığı seçin.');
      return;
    }
    setPdfBusy(true);
    setPdfError('');
    try {
      await downloadAttendanceCalendarPdf(
        studentId,
        { date: pdfEnd, start_date: pdfStart, end_date: pdfEnd },
        'devamsizlik.pdf',
      );
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'PDF indirilemedi.');
    } finally {
      setPdfBusy(false);
    }
  };

  const sendable = recipients.filter((row) => !row.skip_reason && !excluded.has(recipientKey(row)));

  const toggleRecipient = (row: AttendanceNotifyRecipient) => {
    if (row.skip_reason) return;
    const key = recipientKey(row);
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const sendWhatsapp = async () => {
    if (!pdfStart || !pdfEnd || sendable.length === 0) return;
    setNotifySending(true);
    setNotifyError('');
    setNotifySuccess('');
    try {
      const res = await sendAttendanceCalendarNotify(studentId, {
        start_date: pdfStart,
        end_date: pdfEnd,
        veli_ids: sendable
          .filter((row) => row.recipient_type === 'veli' && row.veli_id)
          .map((row) => row.veli_id as number),
        include_student: sendable.some((row) => row.recipient_type === 'ogrenci'),
      });
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Gönderim başarısız.');
      }
      if (res.data.sent === 0) {
        throw new Error(res.data.errors?.[0] || 'Hiçbir alıcıya gönderilemedi.');
      }
      const extra = res.data.skipped > 0 && res.data.errors?.[0] ? ` ${res.data.errors[0]}` : '';
      setNotifySuccess(`${res.data.sent} kişiye WhatsApp ile gönderildi.${extra}`);
    } catch (err) {
      setNotifyError(err instanceof Error ? err.message : 'Gönderim başarısız.');
    } finally {
      setNotifySending(false);
    }
  };

  return (
    <div className="ysd" role="dialog" aria-modal="true" aria-labelledby="ysd-title">
      <button type="button" tabIndex={-1} className="ysd-back" aria-label="Kapat" onClick={onClose} />
      <aside
        className="ysd-panel"
        onWheel={(e: WheelEvent<HTMLElement>) => e.stopPropagation()}
      >
        <header className="ysd-head">
          <button type="button" className="ysd-x" onClick={onClose}>Kapat</button>
          <h2 id="ysd-title">{history?.student_name || 'Öğrenci'}</h2>
          <p>{studentMeta(history || {})}</p>
          <div className="ysd-actions">
            <button type="button" onClick={() => { setInfo(''); setIzinOpen(true); }}>
              <CalendarPlus size={15} aria-hidden /> İzin ver
            </button>
            <Link href={profileHref}>
              <UserRound size={15} aria-hidden /> Profil
            </Link>
          </div>
          {parents.length ? (
            <ul className="ysd-parents" aria-label="Veliler">
              {parents.map((p) => (
                <li key={p.id}>
                  <span>
                    <strong>{p.tam_ad}</strong>
                    <small>{p.veli_turu_display || 'Veli'}{p.varsayilan ? ' · birincil' : ''}</small>
                  </span>
                  {p.telefon ? (
                    <a href={`tel:${p.telefon.replace(/\s+/g, '')}`} aria-label={`${p.tam_ad} ara`}>
                      <Phone size={14} aria-hidden /> {p.telefon}
                    </a>
                  ) : <small>Telefon yok</small>}
                </li>
              ))}
            </ul>
          ) : null}
        </header>
        <div
          ref={bodyRef}
          className="ysd-body"
          onWheel={(e) => {
            const el = bodyRef.current;
            if (!el) return;
            const atTop = el.scrollTop <= 0 && e.deltaY < 0;
            const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && e.deltaY > 0;
            if (atTop || atBottom) e.preventDefault();
            e.stopPropagation();
          }}
        >
          <section className="ysd-range" aria-label="Tarih aralığı">
            <div className="ysd-presets" role="group" aria-label="Hazır aralık">
              {RANGE_PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  className={preset === p.key ? 'is-on' : ''}
                  aria-pressed={preset === p.key}
                  onClick={() => pickPreset(p.key)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="ysd-pdf-range">
              <AppDatePicker
                size="small"
                ariaLabel="Başlangıç tarihi"
                allowClear={false}
                maxDate={pdfEnd || undefined}
                value={pdfStart}
                onChange={(iso) => { if (iso) applyRange(iso, pdfEnd); }}
              />
              <span>—</span>
              <AppDatePicker
                size="small"
                ariaLabel="Bitiş tarihi"
                allowClear={false}
                minDate={pdfStart || undefined}
                value={pdfEnd}
                onChange={(iso) => { if (iso) applyRange(pdfStart, iso); }}
              />
            </div>
            {rangeError ? <p className="ysd-pdf-error">{rangeError}</p> : null}
          </section>
          {loading && !history ? (
            <p className="ysd-hint">Yükleniyor…</p>
          ) : !history ? (
            <p className="ysd-hint">Öğrenci geçmişi bulunamadı.</p>
          ) : (() => {
            const safeDays = Array.isArray(history.days) ? history.days : [];
            const absentSources = Array.isArray(history.absent_sources) ? history.absent_sources : [];
            return (
            <div className="ysd-content" aria-busy={loading}>
              {info ? <p className="ysd-info" role="status">{info}</p> : null}
              {izinError ? <p className="ysd-pdf-error" role="alert">{izinError}</p> : null}
              <div className="ysd-meters">
                <div className="rate">
                  <b>{safeDays.length ? `%${Math.max(0, Math.round(((safeDays.length - (history.absent_days || 0)) / safeDays.length) * 100))}` : '–'}</b>
                  <span>Devam · {safeDays.length} gün</span>
                </div>
                <div className="absent"><b>{history.absent_days}</b><span>Gelmedi</span></div>
                {history.partial_absent_days ? (
                  <div className="partial"><b>{history.partial_absent_days}</b><span>Kısmi</span></div>
                ) : null}
                <div><b>{history.excused_days || 0}</b><span>İzinli</span></div>
                <div className="late">
                  <b>{history.late_days}</b>
                  <span>Geç{history.late_days && history.last_late_time ? ` · son ${history.last_late_time}` : ''}</span>
                </div>
                <div><b>{history.exit_days}</b><span>Çıkış</span></div>
                <div><b>{history.consecutive_absent}</b><span>Ardışık</span></div>
              </div>
              {izinler !== null ? (
                <section className="ysd-izin" aria-label="İzinler">
                  <div className="ysd-pdf-head">
                    <h3>İzinler</h3>
                    <small>{rangeIzinler.length ? `${rangeIzinler.length} izin bu aralıkta` : 'Bu aralıkta izin yok'}</small>
                  </div>
                  {rangeIzinler.length ? (
                    <ul className={izinAll ? 'open' : undefined}>
                      {(izinAll ? rangeIzinler : rangeIzinler.slice(0, IZIN_PREVIEW)).map((izin) => (
                        <li key={izin.id}>
                          <span>
                            <strong>{izin.sebep_label || izin.sebep || 'İzin'}{izin.sebep_label && izin.sebep ? ` · ${izin.sebep}` : ''}</strong>
                            <small>{izinWhen(izin)}</small>
                          </span>
                          <button
                            type="button"
                            className="ysd-icon"
                            onClick={() => removeIzin(izin)}
                            disabled={izinBusy === izin.id}
                            aria-label="İzni sil"
                            title="İzni sil"
                          >
                            <Trash2 size={15} aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {rangeIzinler.length > IZIN_PREVIEW ? (
                    <button
                      type="button"
                      className="ysd-more"
                      aria-expanded={izinAll}
                      onClick={() => setIzinAll((v) => !v)}
                    >
                      {izinAll ? 'Daha az göster' : `Tümünü göster (${rangeIzinler.length})`}
                    </button>
                  ) : null}
                </section>
              ) : null}
              <section className="ysd-pdf">
                <div className="ysd-pdf-head">
                  <h3>Takvim PDF</h3>
                  <small>{dayParts(pdfStart).date} – {dayParts(pdfEnd).date}</small>
                </div>
                <div className="ysd-pdf-actions">
                  <button type="button" onClick={downloadPdf} disabled={pdfBusy || Boolean(rangeError)}>
                    {pdfBusy ? 'Hazırlanıyor…' : 'PDF indir'}
                  </button>
                  <button
                    type="button"
                    className="ysd-wa-open"
                    onClick={() => setNotifyOpen((open) => !open)}
                    aria-expanded={notifyOpen}
                  >
                    WhatsApp
                  </button>
                </div>
                <p className="ysd-pdf-hint">Devamsızlık, geç kalma ve çıkış saatleri takvimde ilgili günde görünür.</p>
                {pdfError ? <p className="ysd-pdf-error">{pdfError}</p> : null}
                {notifyOpen ? (
                  <div className="ysd-wa">
                    {notifyLoading ? <p className="ysd-pdf-hint">Alıcılar yükleniyor…</p> : null}
                    {notifySuccess ? <p className="ysd-wa-ok">{notifySuccess}</p> : null}
                    {notifyError ? <p className="ysd-pdf-error">{notifyError}</p> : null}
                    {!notifyLoading && !notifySuccess ? (
                      <>
                        <p className="ysd-pdf-hint">
                          {notifyCounts.late} geç · {notifyCounts.absent} gelmedi. Ayrıntı ekteki PDF’te.
                        </p>
                        {recipients.map((row) => {
                          const key = recipientKey(row);
                          const checked = !row.skip_reason && !excluded.has(key);
                          return (
                            <label key={key} className={`ysd-wa-person${row.skip_reason ? ' is-skipped' : ''}`}>
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={Boolean(row.skip_reason) || notifySending}
                                onChange={() => toggleRecipient(row)}
                              />
                              <span>
                                <strong>
                                  {row.recipient_type === 'veli' ? 'Veli' : 'Öğrenci'}
                                  {row.display_name ? ` · ${row.display_name}` : ''}
                                </strong>
                                <small>
                                  {row.skip_reason || row.telefon || 'Telefon yok'}
                                </small>
                                {row.body ? <span className="ysd-wa-body">{row.body}</span> : null}
                              </span>
                            </label>
                          );
                        })}
                        <button
                          type="button"
                          className="ysd-wa-send"
                          onClick={sendWhatsapp}
                          disabled={notifySending || sendable.length === 0}
                        >
                          {notifySending ? 'Gönderiliyor…' : `WhatsApp ile gönder (${sendable.length})`}
                        </button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </section>
              <div className="ysd-meta">
                <span className={`ysd-pill ysd-pill--${history.severity}`}>{severityLabel(history.severity)}</span>
                {history.last_absent_date ? <span>Son devamsızlık: {dayParts(history.last_absent_date).date}</span> : null}
                {absentSources.length ? <span>{absentSources.join(', ')}</span> : null}
                {history.threshold_label ? <span>{history.threshold_label}</span> : null}
                {history.recommended_action ? <span>{history.recommended_action}</span> : null}
              </div>
              <StudentDayLog key={`${pdfStart}:${pdfEnd}`} days={safeDays} />
            </div>
            );
          })()}
        </div>
      </aside>
      {confirmDeleteIzin ? (
        <div className="ysd-confirm-back" role="presentation" onClick={() => setConfirmDeleteIzin(null)}>
          <div className="ysd-confirm" role="alertdialog" aria-modal="true" aria-labelledby="ysd-confirm-title"
            onClick={(e) => e.stopPropagation()}>
            <h4 id="ysd-confirm-title">İzni sil</h4>
            <p>Bu izin silinsin mi? Daha önce kaydedilmiş yoklamalardaki &quot;İzinli&quot; durumu kendiliğinden değişmez.</p>
            <div className="ysd-confirm-actions">
              <button type="button" onClick={() => setConfirmDeleteIzin(null)}>Vazgeç</button>
              <button type="button" className="is-danger" onClick={() => void confirmRemoveIzin()}>İzni sil</button>
            </div>
          </div>
        </div>
      ) : null}
      {izinOpen ? (
        <DevamIzinModal
          students={[{ id: studentId, name: history?.student_name || 'Öğrenci', sinif: history?.sinif_name || history?.library_name || undefined }]}
          initialStudentId={studentId}
          initialDate={istanbulToday()}
          onClose={() => setIzinOpen(false)}
          onSaved={(message) => {
            setIzinOpen(false);
            setInfo(message);
            refreshAll();
          }}
        />
      ) : null}
    </div>
  );
}
