'use client';

import { acquireScrollLock, releaseScrollLock } from '@/hooks/useModalScrollLock';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Phone,
  Search,
  X,
} from 'lucide-react';
import type { ExamParticipantRow, ExamSessionItem } from '../types';
import { resolveCoachPhotoUrl } from '@/lib/coach-media';
import { WsAvatar } from '../workspace/controls/WsControls';
import styles from '@/components/attendance/Yoklama.module.css';

export type YoklamaGroup = {
  name: string;
  rows: ExamParticipantRow[];
};

type Attendance = '' | 'present' | 'absent';
type StatusTone = 'PRESENT' | 'ABSENT' | 'PENDING';

type Props = {
  title: string;
  subtitle: string;
  groups: YoklamaGroup[];
  sessions?: ExamSessionItem[];
  activeSessionId?: number | null;
  onSelectSession?: (sessionId: number) => void;
  focusId: number | null;
  paused?: boolean;
  onClose: () => void;
  onMark: (id: number, attendance: Attendance) => Promise<void> | void;
  onAllPresent: () => void;
  onAllAbsent: () => void;
  marking?: boolean;
  onNotify: () => void;
};

const LABEL: Record<Attendance, string> = {
  present: 'Geldi',
  absent: 'Gelmedi',
  '': 'İşaretsiz',
};

const DATA_STATUS: Record<Attendance, string> = {
  present: 'PRESENT',
  absent: 'ABSENT',
  '': 'NOT_AT_DESK',
};

function matches(row: ExamParticipantRow, query: string) {
  if (!query) return true;
  const hay = [
    row.full_name,
    row.okul_no,
    row.sinif,
    row.sinif_seviyesi,
    row.room_name,
    row.seat_no ? String(row.seat_no) : '',
  ]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('tr');
  return hay.includes(query);
}

function telHref(phone?: string | null) {
  const digits = (phone || '').replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : null;
}

export default function ExamYoklamaScreen({
  title,
  subtitle,
  groups,
  sessions = [],
  activeSessionId,
  onSelectSession,
  focusId,
  paused,
  onClose,
  onMark,
  onAllPresent,
  onAllAbsent,
  marking,
  onNotify,
}: Props) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<Attendance | 'ALL'>('ALL');
  const [activeId, setActiveId] = useState<number | null>(focusId);
  const [isNarrow, setIsNarrow] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => { setRoot(document.body); }, []);
  useEffect(() => { if (focusId) setActiveId(focusId); }, [focusId]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const sync = () => setIsNarrow(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const all = useMemo(() => groups.flatMap(g => g.rows), [groups]);
  const q = query.trim().toLocaleLowerCase('tr');

  const visibleGroups = useMemo(
    () =>
      groups
        .map(group => ({
          ...group,
          rows: group.rows.filter(row => {
            if (statusFilter !== 'ALL' && row.attendance !== statusFilter) return false;
            return matches(row, q);
          }),
        }))
        .filter(group => group.rows.length > 0),
    [groups, q, statusFilter],
  );

  const nav = useMemo(() => visibleGroups.flatMap(g => g.rows), [visibleGroups]);
  const active = nav.find(r => r.id === activeId) || nav[0] || null;
  const activeIndex = active ? nav.findIndex(r => r.id === active.id) : -1;

  useEffect(() => {
    if (!nav.length) return;
    if (activeId == null || !nav.some(r => r.id === activeId)) {
      setActiveId(nav[0].id);
    }
  }, [activeId, nav]);

  useEffect(() => {
    if (!activeId) return;
    document.getElementById(`exam-yok-card-${activeId}`)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  useEffect(() => {
        acquireScrollLock();
    return () => { releaseScrollLock(); };
  }, []);

  const counts = useMemo(() => {
    let present = 0;
    let absent = 0;
    let pending = 0;
    for (const r of all) {
      if (r.attendance === 'present') present += 1;
      else if (r.attendance === 'absent') absent += 1;
      else pending += 1;
    }
    return { present, absent, pending };
  }, [all]);

  const mark = async (attendance: Attendance) => {
    if (!active) return;
    const next: Attendance = active.attendance === attendance ? '' : attendance;
    await onMark(active.id, next);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1400);
  };

  const step = (dir: -1 | 1) => {
    if (!active) return;
    const i = nav.findIndex(row => row.id === active.id);
    const next = nav[Math.min(nav.length - 1, Math.max(0, i + dir))];
    if (next) setActiveId(next.id);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (paused) return;
      if (event.key === 'Escape') {
        if (isNarrow && sheetOpen) { setSheetOpen(false); return; }
        onClose();
        return;
      }
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.repeat) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); step(1); return; }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); step(-1); return; }
      if (event.key === '1') { event.preventDefault(); void mark('present'); }
      if (event.key === '2') { event.preventDefault(); void mark('absent'); }
      if (event.key === '0' || event.key === 'Backspace') {
        if (active?.attendance) {
          event.preventDefault();
          void mark(active.attendance);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const call = active ? telHref(active.veli_telefon) : null;
  const meterItems: { key: Attendance; tone: StatusTone; label: string; count: number }[] = [
    { key: 'present', tone: 'PRESENT', label: 'Geldi', count: counts.present },
    { key: 'absent', tone: 'ABSENT', label: 'Gelmedi', count: counts.absent },
    { key: '', tone: 'PENDING', label: 'İşaretsiz', count: counts.pending },
  ];

  if (!root) return null;

  return createPortal(
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="exam-yoklama-title">
      <header className={styles.ckHead}>
        <div className={styles.ckHeadLeft}>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={onClose}
            aria-label="Katılımcı listesine dön"
          >
            <ArrowLeft size={16} aria-hidden />
          </button>
          <div className={styles.edTitle}>
            <h2 id="exam-yoklama-title">{title}</h2>
            <p>{subtitle} · {all.length} öğrenci</p>
          </div>
          {sessions.length > 1 && onSelectSession && (
            <div className={styles.edPeriods} role="tablist" aria-label="Oturumlar">
              {sessions.map(ss => (
                <button
                  key={ss.id}
                  type="button"
                  role="tab"
                  className={styles.edPeriod}
                  aria-selected={ss.id === activeSessionId}
                  onClick={() => {
                    setStatusFilter('ALL');
                    onSelectSession(ss.id);
                  }}
                >
                  {ss.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {all.length > 0 && (
          <div className={styles.ckMeters} role="group" aria-label="Duruma göre süz">
            {meterItems.map(item => (
              <button
                key={item.tone}
                type="button"
                className={styles.ckMeter}
                data-tone={item.tone === 'PENDING' ? 'EXCUSED' : item.tone}
                aria-pressed={statusFilter === item.key}
                onClick={() => setStatusFilter(prev => (prev === item.key ? 'ALL' : item.key))}
              >
                <b>{item.count}</b>
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        )}
      </header>

      <div className={styles.ckStage}>
        <section className={styles.ckFloor} aria-label="Öğrenci kartları">
          <div className={styles.ckFloorBar}>
            <label className={styles.search}>
              <Search size={15} aria-hidden />
              <input
                type="search"
                placeholder="Öğrenci, no veya sıra ara"
                aria-label="Öğrenci, no veya sıra ara"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </label>
            {statusFilter !== 'ALL' && (
              <button type="button" className={styles.btnGhost} onClick={() => setStatusFilter('ALL')}>
                <X size={14} aria-hidden /> Tümü ({all.length})
              </button>
            )}
            {all.length > 0 && (
              <button
                type="button"
                className={styles.edAllBtn}
                disabled={marking}
                onClick={onAllPresent}
              >
                <CheckCheck size={15} aria-hidden /> Hepsi geldi
              </button>
            )}
          </div>

          {!all.length ? (
            <div className={styles.state}><h3>Bu oturumda öğrenci yok</h3></div>
          ) : !visibleGroups.length ? (
            <div className={styles.state}><p>Bu filtrede öğrenci yok.</p></div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
              {visibleGroups.map(group => (
                <div key={group.name} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {visibleGroups.length > 1 || group.name ? (
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        letterSpacing: '0.06em',
                        textTransform: 'uppercase',
                        color: 'var(--y-muted, #64748b)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span>{group.name}</span>
                      <span>{group.rows.length} öğrenci</span>
                    </div>
                  ) : null}
                  <div className={styles.ckGrid}>
                    {group.rows.map(r => {
                      const selected = active?.id === r.id;
                      return (
                        <button
                          key={r.id}
                          id={`exam-yok-card-${r.id}`}
                          type="button"
                          className={styles.ckCard}
                          data-status={DATA_STATUS[r.attendance]}
                          data-selected={selected || undefined}
                          onClick={() => {
                            setActiveId(r.id);
                            if (isNarrow) setSheetOpen(true);
                          }}
                        >
                          <div className={styles.ckCardTop}>
                            <WsAvatar
                              src={resolveCoachPhotoUrl(r.profil_foto)}
                              name={r.full_name}
                              size={34}
                            />
                            <span className={styles.ckStatusBadge} data-status={DATA_STATUS[r.attendance]}>
                              {LABEL[r.attendance] || 'İşaretsiz'}
                            </span>
                          </div>
                          <strong className={styles.ckCardName}>{r.full_name}</strong>
                          <div className={styles.ckCardMeta}>
                            {r.seat_no != null ? (
                              <span className={styles.ckDeskTag}>Sıra {r.seat_no}</span>
                            ) : (
                              <span className={styles.ckMutedMeta}>Salonsuz</span>
                            )}
                            {(r.sinif || r.program_label) && (
                              <span className={styles.ckMiniTag}>{r.sinif || r.program_label}</span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {isNarrow && sheetOpen && <div className={styles.ckScrim} onClick={() => setSheetOpen(false)} />}
        <aside
          className={`${styles.ckInspect} ${isNarrow ? styles.ckInspectSheet : ''} ${isNarrow && sheetOpen ? styles.ckInspectOpen : ''}`}
          aria-label="Öğrenci detayı"
        >
          {isNarrow && (
            <div className={styles.ckSheetTop}>
              <button type="button" className={styles.ckSheetGrip} onClick={() => setSheetOpen(false)} aria-label="Kapat">
                <i />
              </button>
              <button type="button" className={styles.ckSheetClose} onClick={() => setSheetOpen(false)} aria-label="Detayı kapat">
                <X size={16} aria-hidden />
              </button>
            </div>
          )}

          {!active ? (
            <div className={styles.state}><p>Soldan bir öğrenci kartı seçin.</p></div>
          ) : (
            <div className={styles.ckInspectBody}>
              <div className={styles.ckInspectHead}>
                <WsAvatar
                  src={resolveCoachPhotoUrl(active.profil_foto)}
                  name={active.full_name}
                  size={56}
                />
                <div className={styles.ckInspectWho}>
                  <span className={styles.ckInspectEyebrow}>
                    {active.seat_no != null ? `Sıra ${active.seat_no}` : 'Salonsuz'}
                    {active.room_name ? ` · ${active.room_name}` : ''}
                  </span>
                  <h3>{active.full_name}</h3>
                  <div className={styles.whoMeta}>
                    <span className={styles.tag}>
                      {[active.okul_no ? `#${active.okul_no}` : '', active.sinif || active.program_label || active.sinif_seviyesi || '']
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </span>
                  </div>
                </div>
                <div className={styles.ckStepper}>
                  <button
                    type="button"
                    aria-label="Önceki öğrenci"
                    disabled={activeIndex <= 0}
                    onClick={() => step(-1)}
                  >
                    <ChevronLeft size={16} aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-label="Sonraki öğrenci"
                    disabled={activeIndex < 0 || activeIndex >= nav.length - 1}
                    onClick={() => step(1)}
                  >
                    <ChevronRight size={16} aria-hidden />
                  </button>
                </div>
              </div>

              <div className={styles.ckKeys} role="radiogroup" aria-label={`${active.full_name} yoklama durumu`}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={active.attendance === 'present'}
                  className={styles.ckKey}
                  data-status="PRESENT"
                  onClick={() => void mark('present')}
                >
                  <small>1</small>
                  <b>Geldi</b>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={active.attendance === 'absent'}
                  className={styles.ckKey}
                  data-status="ABSENT"
                  onClick={() => void mark('absent')}
                >
                  <small>2</small>
                  <b>Gelmedi</b>
                </button>
              </div>

              <div className={styles.ckMetaActions}>
                {call ? (
                  <a className={styles.ckVeli} href={call}>
                    <Phone size={15} aria-hidden />
                    <span>
                      <em>Veliyi ara</em>
                      <b>{active.veli_ad_soyad || active.veli_telefon}</b>
                    </span>
                  </a>
                ) : (
                  <span className={styles.ckVeliEmpty}>Veli telefonu yok</span>
                )}
              </div>

              {isNarrow && (
                <div className={styles.ckSheetFoot}>
                  <button type="button" className={styles.btnPrimary} onClick={() => setSheetOpen(false)}>
                    <Check size={15} aria-hidden /> Tamam
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      <footer className={styles.edFoot}>
        <div className={styles.edStatus} role="status">
          {saved ? <strong>Kaydedildi</strong> : <><strong>Anlık kayıt</strong> · {all.length} öğrenci</>}
        </div>
        <span className={styles.edKeyHint}>←→ Gez · 1 Geldi · 2 Gelmedi · 0 Temizle · Esc Çık</span>
        <div className={styles.edActions}>
          <button
            type="button"
            className={styles.btn}
            disabled={marking || !all.length}
            onClick={onAllAbsent}
          >
            Tümü gelmedi
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={counts.absent === 0}
            onClick={onNotify}
          >
            <Bell size={15} aria-hidden /> Veli bildirimi{counts.absent ? ` (${counts.absent})` : ''}
          </button>
          <button type="button" className={styles.btnPrimary} onClick={onClose}>
            Tamam
          </button>
        </div>
      </footer>
    </div>,
    root,
  );
}
