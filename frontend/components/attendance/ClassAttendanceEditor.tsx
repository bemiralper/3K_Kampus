'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bell, Check, CheckCheck, Info, LogOut, MessageSquareText, Phone, Search, X } from 'lucide-react';
import {
  ensureClassPeriodAttendance,
  fetchClassPeriodStudentAttendance,
  saveClassPeriodStudentAttendance,
  type AttendanceRosterRow,
  type ClassPeriodSession,
  type LiveLessonInfo,
} from '@/lib/academic-api';
import AttendanceNotifySheet from './AttendanceNotifySheet';
import { STATUS_LABEL, STATUS_ORDER, formatLongDate, initials, nowHm, type Status } from './attendance-utils';
import styles from './Yoklama.module.css';

type Snapshot = Pick<AttendanceRosterRow, 'status' | 'note' | 'late_time' | 'exit_time'>;

const KEY_STATUS: Record<string, Status> = { '1': 'PRESENT', '2': 'LATE', '3': 'ABSENT', '4': 'EXCUSED' };

function canExit(status: Status) {
  return status === 'PRESENT' || status === 'LATE';
}

function snapshotOf(rows: AttendanceRosterRow[]) {
  return new Map<number, Snapshot>(rows.map((row) => [row.student_id, {
    status: row.status, note: row.note || '', late_time: row.late_time || null, exit_time: row.exit_time || null,
  }]));
}

function isChanged(row: AttendanceRosterRow, base?: Snapshot) {
  if (!base) return true;
  return base.status !== row.status
    || (base.note || '') !== (row.note || '')
    || (row.status === 'LATE' && (base.late_time || null) !== (row.late_time || null))
    || (base.exit_time || null) !== (row.exit_time || null);
}

function liveLine(info?: LiveLessonInfo | null) {
  if (!info?.derste) return '';
  return [info.ders_turu_label, info.ders_adi, info.saat].filter(Boolean).join(' · ');
}

function telHref(phone?: string | null) {
  const digits = (phone || '').replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : null;
}

export default function ClassAttendanceEditor({
  classroomId,
  classroomName,
  termId,
  date,
  onExit,
  onSaved,
}: {
  classroomId: number;
  classroomName: string;
  termId: number;
  date: string;
  onExit: () => void;
  onSaved: () => void;
}) {
  const [sessions, setSessions] = useState<ClassPeriodSession[]>([]);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [info, setInfo] = useState('');
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [roster, setRoster] = useState<AttendanceRosterRow[]>([]);
  const [baseline, setBaseline] = useState<Map<number, Snapshot>>(new Map());
  const [rosterLoading, setRosterLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<Status | ''>('');
  const [sticky, setSticky] = useState<Set<number>>(new Set());
  const [activeId, setActiveId] = useState<number | null>(null);
  const [openNotes, setOpenNotes] = useState<Set<number>>(new Set());
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [photo, setPhoto] = useState<AttendanceRosterRow | null>(null);
  const backButton = useRef<HTMLButtonElement>(null);

  const session = sessions.find((item) => item.id === sessionId) || null;
  const taken = Boolean(session?.taken);
  const changed = useMemo(
    () => roster.filter((row) => isChanged(row, baseline.get(row.student_id))),
    [baseline, roster],
  );
  const dirty = changed.length > 0;

  const loadSessions = useCallback(async (keepSelection: boolean) => {
    setSessionsLoading(true);
    try {
      const data = await ensureClassPeriodAttendance({ term_id: termId, classroom_id: classroomId, date });
      const next = data.sessions || [];
      setSessions(next);
      setInfo(data.info || (next.length ? '' : 'Bu sınıfın seçilen günde dersi yok.'));
      setSessionId((previous) => {
        if (keepSelection && previous && next.some((item) => item.id === previous)) return previous;
        return next.find((item) => !item.taken)?.id ?? next[0]?.id ?? null;
      });
    } catch (reason) {
      setSessions([]);
      setSessionId(null);
      setInfo(reason instanceof Error ? reason.message : 'Günlük yoklama açılamadı.');
    } finally {
      setSessionsLoading(false);
    }
  }, [classroomId, date, termId]);

  useEffect(() => { void loadSessions(false); }, [loadSessions]);

  useEffect(() => {
    if (!sessionId) {
      setRoster([]);
      setBaseline(new Map());
      return;
    }
    let active = true;
    setRosterLoading(true);
    setError('');
    fetchClassPeriodStudentAttendance(sessionId).then((data) => {
      if (!active) return;
      const rows = data.roster ?? [];
      setRoster(rows);
      setBaseline(snapshotOf(rows));
      setActiveId(rows[0]?.student_id ?? null);
      setOpenNotes(new Set());
    }).catch((reason) => {
      if (!active) return;
      setRoster([]);
      setError(reason instanceof Error ? reason.message : 'Öğrenci listesi yüklenemedi.');
    }).finally(() => { if (active) setRosterLoading(false); });
    return () => { active = false; };
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    const timer = window.setInterval(() => {
      fetchClassPeriodStudentAttendance(sessionId).then((data) => {
        const live = new Map((data.roster ?? []).map((row) => [row.student_id, row.canli_ders]));
        setRoster((previous) => previous.map((row) => (
          live.has(row.student_id) ? { ...row, canli_ders: live.get(row.student_id) } : row
        )));
      }).catch(() => undefined);
    }, 45000);
    return () => window.clearInterval(timer);
  }, [sessionId]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    backButton.current?.focus();
    return () => { document.body.style.overflow = previous; };
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr');
    return roster.filter((row) => {
      if (statusFilter && row.status !== statusFilter && !sticky.has(row.student_id)) return false;
      return !q || row.student_name.toLocaleLowerCase('tr').includes(q);
    });
  }, [query, roster, statusFilter, sticky]);

  const counts = useMemo(() => {
    const value: Record<Status, number> = { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0 };
    roster.forEach((row) => { value[row.status as Status] += 1; });
    return value;
  }, [roster]);

  const patch = useCallback((studentId: number, next: Partial<AttendanceRosterRow>) => {
    setRoster((previous) => previous.map((row) => (row.student_id === studentId ? { ...row, ...next } : row)));
    setSticky((previous) => (previous.has(studentId) ? previous : new Set(previous).add(studentId)));
  }, []);

  const setStatus = useCallback((row: AttendanceRosterRow, status: Status) => {
    patch(row.student_id, {
      status,
      status_display: STATUS_LABEL[status],
      late_time: status === 'LATE' ? row.late_time || nowHm() : null,
      exit_time: canExit(status) ? row.exit_time || null : null,
    });
  }, [patch]);

  const markAllPresent = () => {
    setRoster((previous) => previous.map((row) => (row.izinli_mi ? row : {
      ...row, status: 'PRESENT', status_display: STATUS_LABEL.PRESENT, late_time: null,
    })));
  };

  const confirmDiscard = () => !dirty || window.confirm('Kaydedilmemiş yoklama değişiklikleri var. Vazgeçilsin mi?');

  const exit = () => {
    if (confirmDiscard()) onExit();
  };

  const selectSession = (id: number) => {
    if (id === sessionId || !confirmDiscard()) return;
    setStatusFilter('');
    setSticky(new Set());
    setSessionId(id);
  };

  const save = async () => {
    if (!sessionId || saving || (taken && !dirty)) return;
    setSaving(true);
    setError('');
    try {
      const result = await saveClassPeriodStudentAttendance(sessionId, roster.map((row) => ({
        student_id: row.student_id,
        status: row.status,
        note: row.note,
        late_time: row.status === 'LATE' ? row.late_time || null : null,
        exit_time: canExit(row.status) ? row.exit_time || null : null,
      })));
      setRoster(result.roster);
      setBaseline(snapshotOf(result.roster));
      setSticky(new Set());
      setToast('Yoklama kaydedildi');
      onSaved();
      await loadSessions(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Yoklama kaydedilemedi. Değişiklikler ekranda duruyor.');
    } finally {
      setSaving(false);
    }
  };

  const saveRef = useRef(save);
  saveRef.current = save;
  const exitRef = useRef(exit);
  exitRef.current = exit;

  const moveActive = useCallback((step: number) => {
    if (!visible.length) return;
    const index = visible.findIndex((row) => row.student_id === activeId);
    const next = visible[Math.min(visible.length - 1, Math.max(0, index + step))];
    if (!next) return;
    setActiveId(next.student_id);
    document.getElementById(`yk-row-${next.student_id}`)?.scrollIntoView({ block: 'nearest' });
  }, [activeId, visible]);

  useEffect(() => {
    if (notifyOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveRef.current();
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target?.closest('input, textarea, select, [contenteditable="true"]'));
      if (event.key === 'Escape') {
        if (photo) setPhoto(null);
        else if (typing) target?.blur();
        else exitRef.current();
        return;
      }
      if (typing) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'ArrowDown') { event.preventDefault(); moveActive(1); return; }
      if (event.key === 'ArrowUp') { event.preventDefault(); moveActive(-1); return; }
      const status = KEY_STATUS[event.key];
      const row = roster.find((item) => item.student_id === activeId);
      if (status && row) {
        event.preventDefault();
        setStatus(row, status);
        moveActive(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeId, moveActive, notifyOpen, photo, roster, setStatus]);

  const notifyCount = counts.ABSENT + counts.LATE;
  const statusText = dirty
    ? <><strong>{changed.length} değişiklik</strong> henüz kaydedilmedi</>
    : taken ? <><strong>Kaydedildi</strong> · {roster.length} öğrenci</> : <><strong>Henüz kaydedilmedi</strong></>;

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="yk-editor-title">
      <header className={styles.edHead}>
        <div className={styles.edTop}>
          <button ref={backButton} type="button" className={styles.iconBtn} onClick={exit} aria-label="Sınıf listesine dön">
            <ArrowLeft size={18} aria-hidden />
          </button>
          <div className={styles.edTitle}>
            <h2 id="yk-editor-title">{classroomName}</h2>
            <p>{formatLongDate(date)}{session ? ` · ${session.period_label}` : ''}</p>
          </div>
          {roster.length > 0 && (
            <div className={styles.edMeters} aria-label="Yoklama özeti">
              {STATUS_ORDER.map((status) => (
                <div key={status} className={styles.meter} data-tone={status}>
                  <b>{counts[status]}</b><span>{STATUS_LABEL[status]}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        {sessions.length > 1 && (
          <div className={styles.edPeriods} role="tablist" aria-label="Periyot">
            {sessions.map((item) => (
              <button key={item.id} type="button" role="tab" className={styles.edPeriod}
                aria-selected={item.id === sessionId} onClick={() => selectSession(item.id)}>
                {item.taken && <Check aria-label="alındı" />}
                {item.period_label}
              </button>
            ))}
          </div>
        )}
        {roster.length > 0 && (
          <div className={styles.edTools}>
            <label className={styles.search}>
              <Search size={16} aria-hidden />
              <input type="search" placeholder="Öğrenci ara" aria-label="Öğrenci ara" value={query}
                onChange={(event) => setQuery(event.target.value)} />
            </label>
            <div className={`${styles.chips} ${styles.chipsScroll}`} role="group" aria-label="Duruma göre süz">
              <button type="button" className={styles.chip} aria-pressed={!statusFilter}
                onClick={() => { setStatusFilter(''); setSticky(new Set()); }}>Tümü <b>{roster.length}</b></button>
              {STATUS_ORDER.map((status) => (
                <button key={status} type="button" className={styles.chip} data-tone={status}
                  aria-pressed={statusFilter === status}
                  onClick={() => { setStatusFilter(statusFilter === status ? '' : status); setSticky(new Set()); }}>
                  {STATUS_LABEL[status]} <b>{counts[status]}</b>
                </button>
              ))}
            </div>
            <button type="button" className={styles.btn} onClick={markAllPresent}>
              <CheckCheck size={16} aria-hidden /> Hepsi var
            </button>
            <span className={styles.hint}>↑↓ ile gez · 1 Var · 2 Geç · 3 Yok · 4 İzin</span>
          </div>
        )}
      </header>

      <div className={styles.edBody}>
        <div className={styles.edInner}>
          {error && <div role="alert" className={styles.alert}><span>{error}</span></div>}
          {sessionsLoading && !sessions.length ? (
            <div className={styles.state} role="status">Program kontrol ediliyor…</div>
          ) : !sessionId ? (
            <div className={styles.state}>
              <h3>Bu gün yoklama kapalı</h3>
              <p>{info || 'Seçilen sınıfta bu gün sabah, öğle veya akşam dersi yok.'}</p>
            </div>
          ) : rosterLoading ? (
            <div className={styles.state} role="status">Öğrenci listesi yükleniyor…</div>
          ) : !roster.length ? (
            <div className={styles.state}><h3>Bu sınıfta öğrenci yok</h3></div>
          ) : (
            <>
              {!taken && (
                <div className={styles.notice}>
                  <Info size={17} aria-hidden />
                  <span>Bu periyodun yoklaması henüz kaydedilmedi. Liste herkes &quot;Var&quot; olarak açılır; gelmeyenleri işaretleyip kaydedin.</span>
                </div>
              )}
              {!visible.length && <div className={styles.state}><p>Bu filtrede öğrenci yok.</p></div>}
              <ul className={styles.roster}>
                {visible.map((row) => {
                  const call = telHref(row.veli_telefon);
                  const showExtra = row.status === 'LATE' || openNotes.has(row.student_id) || Boolean(row.note)
                    || Boolean(row.exit_time);
                  const live = liveLine(row.canli_ders);
                  return (
                    <li key={row.student_id} id={`yk-row-${row.student_id}`} className={styles.student}
                      data-status={row.status} data-active={row.student_id === activeId}
                      onPointerDown={() => setActiveId(row.student_id)}
                      onFocus={() => setActiveId(row.student_id)}>
                      {row.profil_foto ? (
                        <button type="button" className={styles.avatar} onClick={() => setPhoto(row)}
                          aria-label={`${row.student_name} fotoğrafını büyüt`}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={row.profil_foto} alt="" />
                        </button>
                      ) : <span className={styles.avatar} aria-hidden>{initials(row.student_name)}</span>}
                      <div className={styles.who}>
                        <strong>{row.student_name}</strong>
                        <div className={styles.whoMeta}>
                          {row.izinli_mi && <span className={`${styles.tag} ${styles.tagIzin}`}>İzinli{row.izin_sebep ? ` · ${row.izin_sebep}` : ''}</span>}
                          {live && <span className={`${styles.tag} ${styles.tagLive}`} title={live}>Derste · {live}</span>}
                          {isChanged(row, baseline.get(row.student_id)) && taken && <span className={`${styles.tag} ${styles.tagChanged}`}>Değişti</span>}
                          {call && (
                            <a className={styles.phone} href={call}>
                              <Phone size={12} aria-hidden /> {row.veli_ad || 'Veliyi ara'}
                            </a>
                          )}
                          {canExit(row.status) && !row.exit_time && (
                            <button type="button" className={styles.exitLink}
                              onClick={() => patch(row.student_id, { exit_time: nowHm() })}>
                              <LogOut size={12} aria-hidden /> Çıkış ekle
                            </button>
                          )}
                        </div>
                      </div>
                      <div className={styles.seg} role="radiogroup" aria-label={`${row.student_name} yoklama durumu`}>
                        {STATUS_ORDER.map((status) => (
                          <button key={status} type="button" role="radio" className={styles.segBtn} data-status={status}
                            aria-checked={row.status === status} onClick={() => setStatus(row, status)}>
                            {STATUS_LABEL[status]}
                          </button>
                        ))}
                      </div>
                      <button type="button" className={`${styles.iconBtn} ${styles.noteBtn}`} data-has={Boolean(row.note)}
                        aria-label={`${row.student_name} için not`} aria-expanded={showExtra}
                        onClick={() => setOpenNotes((previous) => {
                          const next = new Set(previous);
                          if (next.has(row.student_id)) next.delete(row.student_id);
                          else next.add(row.student_id);
                          return next;
                        })}>
                        <MessageSquareText size={17} aria-hidden />
                      </button>
                      {showExtra && (
                        <div className={styles.extra}>
                          {row.status === 'LATE' && (
                            <label>
                              Geliş saati
                              <input type="time" value={row.late_time || ''}
                                onChange={(event) => patch(row.student_id, { late_time: event.target.value })} />
                            </label>
                          )}
                          {row.exit_time && (
                            <label>
                              Çıkış saati
                              <input type="time" value={row.exit_time}
                                onChange={(event) => { if (event.target.value) patch(row.student_id, { exit_time: event.target.value }); }} />
                              <button type="button" className={styles.iconBtn} aria-label="Çıkışı kaldır"
                                onClick={() => patch(row.student_id, { exit_time: null })}>
                                <X size={15} aria-hidden />
                              </button>
                            </label>
                          )}
                          {(openNotes.has(row.student_id) || row.note) && (
                            <textarea aria-label={`${row.student_name} notu`} placeholder="Not ekleyin" value={row.note || ''}
                              onChange={(event) => patch(row.student_id, { note: event.target.value })} />
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </div>

      <footer className={styles.edFoot}>
        <div className={styles.edStatus} data-tone={dirty ? 'dirty' : undefined} role="status">{statusText}</div>
        <div className={styles.edActions}>
          <button type="button" className={styles.btn} disabled={!taken || dirty || rosterLoading || !sessionId}
            onClick={() => setNotifyOpen(true)}
            title={!taken ? 'Önce yoklamayı kaydedin' : dirty ? 'Önce değişiklikleri kaydedin' : undefined}>
            <Bell size={16} aria-hidden /> Veli bildirimi{taken && notifyCount ? ` (${notifyCount})` : ''}
          </button>
          <button type="button" className={styles.btnPrimary} onClick={() => void save()}
            disabled={!sessionId || !roster.length || saving || rosterLoading || (taken && !dirty)}>
            {saving ? 'Kaydediliyor…' : taken ? 'Kaydet' : 'Yoklamayı kaydet'}
          </button>
        </div>
      </footer>

      {toast && <div className={styles.toast} role="status">{toast}</div>}
      {photo?.profil_foto && (
        <button type="button" className={styles.photo} onClick={() => setPhoto(null)} aria-label="Fotoğrafı kapat">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.profil_foto} alt={photo.student_name} />
          <span>{photo.student_name}</span>
        </button>
      )}
      {notifyOpen && sessionId && (
        <AttendanceNotifySheet
          key={sessionId}
          sourceId={sessionId}
          title={session ? `${session.period_label} bildirimi` : 'Yoklama bildirimi'}
          onClose={() => setNotifyOpen(false)}
          onSent={(sent) => {
            setNotifyOpen(false);
            setToast(`${sent} bildirim kuyruğa alındı`);
          }}
        />
      )}
    </div>
  );
}
