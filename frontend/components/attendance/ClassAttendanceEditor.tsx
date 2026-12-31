'use client';

import { acquireScrollLock, releaseScrollLock } from '@/hooks/useModalScrollLock';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bell, Check, CheckCheck, Info, Search, X } from 'lucide-react';
import {
  ensureClassPeriodAttendance,
  fetchClassPeriodStudentAttendance,
  saveClassPeriodStudentAttendance,
  type AttendanceRosterRow,
  type ClassPeriodSession,
} from '@/lib/academic-api';
import AttendanceNotifySheet from './AttendanceNotifySheet';
import EditorCardGrid, { cleanStudentName } from './EditorCardGrid';
import EditorInspector from './EditorInspector';
import { STATUS_LABEL, STATUS_ORDER, formatLongDate, istanbulToday, nowHm, type Status } from './attendance-utils';
import styles from './Yoklama.module.css';

type Snapshot = Pick<AttendanceRosterRow, 'status' | 'note' | 'late_time' | 'exit_time'>;

const KEY_STATUS: Record<string, Status> = { '1': 'PRESENT', '2': 'LATE', '3': 'ABSENT', '4': 'EXCUSED' };

const FALLBACK_LATE_PRESETS: Record<string, string[]> = {
  MORNING: ['09:05', '09:10', '09:15', '09:30'],
  AFTERNOON: ['13:05', '13:10', '13:15', '13:30'],
  EVENING: ['17:05', '17:10', '17:15', '17:30'],
};

function presetsForSession(session: ClassPeriodSession | null): string[] {
  const start = session?.first_lesson_start;
  if (start && /^\d{2}:\d{2}$/.test(start)) {
    const [h, m] = start.split(':').map(Number);
    const base = h * 60 + m;
    return [5, 10, 15, 30].map((offset) => {
      const total = ((base + offset) % 1440 + 1440) % 1440;
      return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    });
  }
  return FALLBACK_LATE_PRESETS[session?.period || 'MORNING'] || FALLBACK_LATE_PRESETS.MORNING;
}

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
  const [isNarrow, setIsNarrow] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [photo, setPhoto] = useState<AttendanceRosterRow | null>(null);
  const [confirmState, setConfirmState] = useState<{ title: string; body: string; confirmLabel: string; onConfirm: () => void } | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const sync = () => setIsNarrow(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const session = sessions.find((item) => item.id === sessionId) || null;
  const taken = Boolean(session?.taken);
  const changed = useMemo(
    () => roster.filter((row) => isChanged(row, baseline.get(row.student_id))),
    [baseline, roster],
  );
  const dirty = changed.length > 0;
  const latePresets = useMemo(() => presetsForSession(session), [session]);

  const loadSessionsSeq = useRef(0);
  const loadSessions = useCallback(async (keepSelection: boolean) => {
    const seq = ++loadSessionsSeq.current;
    setSessionsLoading(true);
    try {
      const data = await ensureClassPeriodAttendance({ term_id: termId, classroom_id: classroomId, date });
      if (seq !== loadSessionsSeq.current) return;
      const next = data.sessions || [];
      setSessions(next);
      setInfo(data.info || (next.length ? '' : 'Bu sınıfın seçilen günde dersi yok.'));
      setSessionId((previous) => {
        if (keepSelection && previous && next.some((item) => item.id === previous)) return previous;
        return next.find((item) => !item.taken)?.id ?? next[0]?.id ?? null;
      });
    } catch (reason) {
      if (seq !== loadSessionsSeq.current) return;
      setSessions([]);
      setSessionId(null);
      setInfo(reason instanceof Error ? reason.message : 'Günlük yoklama açılamadı.');
    } finally {
      if (seq === loadSessionsSeq.current) setSessionsLoading(false);
    }
  }, [classroomId, date, termId]);

  useEffect(() => { void loadSessions(false); }, [loadSessions]);

  useEffect(() => {
    if (!sessionId) {
      setRoster([]);
      setBaseline(new Map());
      return;
    }
    let activeFlag = true;
    setRosterLoading(true);
    setError('');
    fetchClassPeriodStudentAttendance(sessionId).then((data) => {
      if (!activeFlag) return;
      const rows = data.roster ?? [];
      setRoster(rows);
      setBaseline(snapshotOf(rows));
      setActiveId(rows[0]?.student_id ?? null);
    }).catch((reason) => {
      if (!activeFlag) return;
      setRoster([]);
      setError(reason instanceof Error ? reason.message : 'Öğrenci listesi yüklenemedi.');
    }).finally(() => { if (activeFlag) setRosterLoading(false); });
    return () => { activeFlag = false; };
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId || date !== istanbulToday()) return;
    let activeFlag = true;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      fetchClassPeriodStudentAttendance(sessionId).then((data) => {
        if (!activeFlag) return;
        const live = new Map((data.roster ?? []).map((row) => [row.student_id, row.canli_ders]));
        setRoster((previous) => previous.map((row) => (
          live.has(row.student_id) ? { ...row, canli_ders: live.get(row.student_id) } : row
        )));
      }).catch(() => undefined);
    }, 45000);
    return () => { activeFlag = false; window.clearInterval(timer); };
  }, [date, sessionId]);

  useEffect(() => {
        acquireScrollLock();
    return () => { releaseScrollLock(); };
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
      return !q || cleanStudentName(row.student_name).toLocaleLowerCase('tr').includes(q);
    });
  }, [query, roster, statusFilter, sticky]);

  const active = useMemo(
    () => visible.find((row) => row.student_id === activeId) || roster.find((row) => row.student_id === activeId) || visible[0] || null,
    [activeId, roster, visible],
  );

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
    const hasChanges = roster.some((row) => !row.izinli_mi && (row.status !== 'PRESENT' || row.exit_time));
    const applyAll = () => {
      setRoster((previous) => previous.map((row) => (row.izinli_mi ? row : {
        ...row, status: 'PRESENT', status_display: STATUS_LABEL.PRESENT, late_time: null, exit_time: null,
      })));
      setSticky(new Set());
    };
    if (hasChanges) {
      setConfirmState({
        title: 'Tümünü "Var" işaretle',
        body: 'İzinli olmayan tüm öğrenciler "Var" olarak işaretlenecek ve girilen çıkış saatleri temizlenecek.',
        confirmLabel: 'Hepsini var yap',
        onConfirm: applyAll,
      });
      return;
    }
    applyAll();
  };

  const exit = () => {
    if (dirty) {
      setConfirmState({
        title: 'Kaydedilmemiş değişiklikler',
        body: 'Kaydedilmemiş yoklama değişiklikleri var. Çıkarsanız bu değişiklikler kaybolacak.',
        confirmLabel: 'Vazgeç ve çık',
        onConfirm: onExit,
      });
      return;
    }
    onExit();
  };

  const selectSession = (id: number) => {
    if (id === sessionId) return;
    const switchTo = () => {
      setStatusFilter('');
      setSticky(new Set());
      setSessionId(id);
    };
    if (dirty) {
      setConfirmState({
        title: 'Kaydedilmemiş değişiklikler',
        body: 'Periyot değiştirirseniz kaydedilmemiş yoklama değişiklikleri kaybolacak.',
        confirmLabel: 'Değiştir',
        onConfirm: switchTo,
      });
      return;
    }
    switchTo();
  };

  const invalidExitIds = useMemo(() => new Set(
    roster
      .filter((row) => row.status === 'LATE' && row.late_time && row.exit_time && row.exit_time < row.late_time)
      .map((row) => row.student_id),
  ), [roster]);
  const hasValidationError = invalidExitIds.size > 0;
  const saveDisabled = !sessionId || !roster.length || saving || rosterLoading || hasValidationError || (taken && !dirty);

  const save = async (): Promise<boolean> => {
    if (saveDisabled || !sessionId) return false;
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
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Yoklama kaydedilemedi. Değişiklikler ekranda duruyor.');
      return false;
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
    const index = visible.findIndex((row) => row.student_id === active?.student_id);
    const next = visible[Math.min(visible.length - 1, Math.max(0, (index < 0 ? 0 : index) + step))];
    if (!next) return;
    setActiveId(next.student_id);
    document.getElementById(`yk-card-${next.student_id}`)?.scrollIntoView({ block: 'nearest' });
  }, [active?.student_id, visible]);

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
        if (confirmState) setConfirmState(null);
        else if (photo) setPhoto(null);
        else if (isNarrow && sheetOpen) setSheetOpen(false);
        else if (typing) target?.blur();
        else exitRef.current();
        return;
      }
      if (confirmState || photo) return;
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); moveActive(1); return; }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); moveActive(-1); return; }
      const status = KEY_STATUS[event.key];
      if (status && active) {
        event.preventDefault();
        if (active.izinli_mi) {
          setToast('İzinli öğrenciyi değiştirmek için detay panelinden seçim yapın.');
          return;
        }
        setStatus(active, status);
        moveActive(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, confirmState, isNarrow, moveActive, notifyOpen, photo, setStatus, sheetOpen]);

  const notifyCount = counts.ABSENT + counts.LATE;
  const activeIndex = active ? visible.findIndex((r) => r.student_id === active.student_id) : -1;
  const statusText = dirty
    ? <><strong>{changed.length} değişiklik</strong> henüz kaydedilmedi</>
    : taken ? <><strong>Kaydedildi</strong> · {roster.length} öğrenci</> : <><strong>Henüz kaydedilmedi</strong></>;

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="yk-editor-title">
      <header className={styles.ckHead}>
        <div className={styles.ckHeadLeft}>
          <button type="button" className={styles.iconBtn} onClick={exit} aria-label="Sınıf listesine dön">
            <ArrowLeft size={16} aria-hidden />
          </button>
          <div className={styles.edTitle}>
            <h2 id="yk-editor-title">{classroomName}</h2>
            <p>{formatLongDate(date)}{session ? ` · ${session.period_label}` : ''}</p>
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
        </div>
        {roster.length > 0 && (
          <div className={styles.ckMeters} role="group" aria-label="Duruma göre süz">
            {STATUS_ORDER.map((status) => (
              <button
                key={status}
                type="button"
                className={styles.ckMeter}
                data-tone={status}
                aria-pressed={statusFilter === status}
                onClick={() => { setStatusFilter(statusFilter === status ? '' : status); setSticky(new Set()); }}
              >
                <b>{counts[status]}</b>
                <span>{STATUS_LABEL[status]}</span>
              </button>
            ))}
          </div>
        )}
      </header>

      <div className={styles.ckStage}>
        <section className={styles.ckFloor} aria-label="Öğrenci kartları">
          {error && <div role="alert" className={styles.alert}><span>{error}</span></div>}
          {sessionsLoading && !sessions.length ? (
            <div className={styles.state} role="status">Program kontrol ediliyor…</div>
          ) : !sessionId ? (
            <div className={styles.state}>
              <h3>{date === istanbulToday() ? 'Bugün yoklama kapalı' : 'Bu gün yoklama kapalı'}</h3>
              <p>{info || 'Seçilen sınıfta bu gün sabah, öğle veya akşam dersi yok.'}</p>
            </div>
          ) : rosterLoading ? (
            <div className={styles.state} role="status">Öğrenci listesi yükleniyor…</div>
          ) : !roster.length ? (
            <div className={styles.state}><h3>Bu sınıfta öğrenci yok</h3></div>
          ) : (
            <>
              <div className={styles.ckFloorBar}>
                <label className={styles.search}>
                  <Search size={15} aria-hidden />
                  <input type="search" placeholder="Öğrenci ara" aria-label="Öğrenci ara" value={query}
                    onChange={(event) => setQuery(event.target.value)} />
                </label>
                {statusFilter && (
                  <button type="button" className={styles.btnGhost} onClick={() => { setStatusFilter(''); setSticky(new Set()); }}>
                    <X size={14} aria-hidden /> Tümü ({roster.length})
                  </button>
                )}
                <button type="button" className={styles.edAllBtn} onClick={markAllPresent}>
                  <CheckCheck size={15} aria-hidden /> Hepsi var
                </button>
              </div>
              {!taken && (
                <div className={styles.notice} style={{ marginBottom: 12 }}>
                  <Info size={16} aria-hidden />
                  <span>Bu periyodun yoklaması henüz kaydedilmedi. İzinli olmayan öğrenciler &quot;Var&quot; olarak açılır; değişiklikleri yapıp kaydedin.</span>
                </div>
              )}
              {!visible.length ? (
                <div className={styles.state}><p>Bu filtrede öğrenci yok.</p></div>
              ) : (
                <EditorCardGrid
                  rows={visible}
                  activeId={active?.student_id ?? null}
                  invalidIds={invalidExitIds}
                  isChangedRow={(row) => taken && isChanged(row, baseline.get(row.student_id))}
                  onSelect={(id) => {
                    setActiveId(id);
                    if (isNarrow) setSheetOpen(true);
                  }}
                />
              )}
            </>
          )}
        </section>

        {isNarrow && sheetOpen && <div className={styles.ckScrim} onClick={() => setSheetOpen(false)} />}
        <EditorInspector
          active={active}
          classroomName={classroomName}
          periodLabel={session?.period_label}
          latePresets={latePresets}
          changed={Boolean(active && taken && isChanged(active, baseline.get(active.student_id)))}
          invalidExit={Boolean(active && invalidExitIds.has(active.student_id))}
          activeIndex={activeIndex}
          totalVisible={visible.length}
          isNarrow={isNarrow}
          sheetOpen={sheetOpen}
          saveDisabled={saveDisabled}
          saving={saving}
          onCloseSheet={() => setSheetOpen(false)}
          onMove={moveActive}
          onStatus={setStatus}
          onPatch={patch}
          onPhoto={setPhoto}
          onSaveAndClose={() => { void save().then((ok) => { if (ok) setSheetOpen(false); }); }}
        />
      </div>

      <footer className={styles.edFoot}>
        <div className={styles.edStatus} data-tone={hasValidationError ? 'error' : dirty ? 'dirty' : undefined} role="status">
          {hasValidationError ? <><strong>Çıkış saatini kontrol edin</strong></> : statusText}
        </div>
        <span className={styles.edKeyHint}>←→ Gez · 1 Var · 2 Geç · 3 Yok · 4 İzin · ⌘S Kaydet</span>
        <div className={styles.edActions}>
          <button type="button" className={styles.btn} disabled={!taken || dirty || rosterLoading || !sessionId}
            onClick={() => setNotifyOpen(true)}
            title={!taken ? 'Önce yoklamayı kaydedin' : dirty ? 'Önce değişiklikleri kaydedin' : undefined}>
            <Bell size={15} aria-hidden /> Veli bildirimi{taken && notifyCount ? ` (${notifyCount})` : ''}
          </button>
          <button type="button" className={styles.btnPrimary} onClick={() => void save()} disabled={saveDisabled}>
            {saving ? 'Kaydediliyor…' : taken ? 'Kaydet' : 'Yoklamayı kaydet'}
          </button>
        </div>
      </footer>

      {toast && <div className={styles.toast} role="status">{toast}</div>}
      {confirmState && (
        <div className={styles.confirmOverlay} role="presentation" onClick={() => setConfirmState(null)}>
          <div className={styles.confirmBox} role="alertdialog" aria-modal="true" aria-labelledby="yk-confirm-title"
            onClick={(e) => e.stopPropagation()}>
            <h3 id="yk-confirm-title">{confirmState.title}</h3>
            <p>{confirmState.body}</p>
            <div className={styles.confirmActions}>
              <button type="button" className={styles.btn} onClick={() => setConfirmState(null)}>İptal</button>
              <button type="button" className={styles.btnPrimary} onClick={() => {
                const action = confirmState.onConfirm;
                setConfirmState(null);
                action();
              }}>{confirmState.confirmLabel}</button>
            </div>
          </div>
        </div>
      )}
      {photo?.profil_foto && (
        <button type="button" className={styles.photo} onClick={() => setPhoto(null)} aria-label="Fotoğrafı kapat">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.profil_foto} alt={cleanStudentName(photo.student_name)} />
          <span>{cleanStudentName(photo.student_name)}</span>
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
