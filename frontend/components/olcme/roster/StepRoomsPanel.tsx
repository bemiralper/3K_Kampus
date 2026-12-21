'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  ChevronDown,
  Plus,
  Save,
  Settings2,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { examApi } from '../api';
import { SCHEDULE_PREFERENCES } from '../types';
import type { DenemeSalon, ExamRoomItem, PreviewStudent, SessionCreateForm } from '../types';
import PassiveSeatsField from './PassiveSeatsField';
import { candidateSeats, sameSalonReuseError, seatNumbers } from './seating';
import s from './stepRoomsPanel.module.css';

const normName = (v: string) => (v || '').trim().toLocaleLowerCase('tr');

function roomUsable(room: Pick<ExamRoomItem, 'capacity' | 'seat_start' | 'seat_gap' | 'inactive_seats'>): number {
  return seatNumbers(room).length;
}

function nextDefaultRoomName(rooms: ExamRoomItem[]): string {
  const used = new Set(rooms.map(r => normName(r.name)));
  let n = 1;
  while (used.has(`salon ${n}`)) n += 1;
  return `Salon ${n}`;
}

/** Backspace'te 1'e zıplamayan rahat sayı girişi. */
function SmoothNumInput({
  value,
  min,
  ariaLabel,
  className,
  onCommit,
}: {
  value: number;
  min: number;
  ariaLabel: string;
  className?: string;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) setDraft(String(value));
  }, [value]);

  const apply = (raw: string) => {
    setDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const num = Math.floor(Number(trimmed));
    if (Number.isFinite(num) && num >= min) onCommit(num);
  };

  return (
    <input
      type="number"
      min={min}
      inputMode="numeric"
      aria-label={ariaLabel}
      className={className}
      value={draft}
      onFocus={() => { focusedRef.current = true; }}
      onChange={e => apply(e.target.value)}
      onBlur={() => {
        focusedRef.current = false;
        const num = Math.floor(Number(draft));
        const clamped = Number.isFinite(num) ? Math.max(min, num) : Math.max(min, value);
        setDraft(String(clamped));
        onCommit(clamped);
      }}
    />
  );
}

export type StepRoomsPanelProps = {
  rooms: ExamRoomItem[];
  roomKeys: number[];
  salonlar: DenemeSalon[];
  sessions: SessionCreateForm[];
  roster: PreviewStudent[];
  onRoomsChange: (updater: (prev: ExamRoomItem[]) => ExamRoomItem[]) => void;
  onAddRoom: (room: ExamRoomItem) => void;
  onRemoveRoom: (index: number) => void;
  onToggleCatalogSalon: (salon: DenemeSalon) => void;
  onSalonlarChange: (updater: (prev: DenemeSalon[]) => DenemeSalon[]) => void;
  onError?: (msg: string) => void;
};

/** Adım 4 — Modern Salonlar & Kapasite Kontrol Paneli. */
export default function StepRoomsPanel({
  rooms,
  roomKeys,
  salonlar,
  sessions,
  roster,
  onRoomsChange,
  onAddRoom,
  onRemoveRoom,
  onToggleCatalogSalon,
  onSalonlarChange,
  onError,
}: StepRoomsPanelProps) {
  const [openRoom, setOpenRoom] = useState<number | null>(null);
  const [openSessMenu, setOpenSessMenu] = useState<number | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCap, setNewCap] = useState('40');
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogErr, setCatalogErr] = useState('');
  const [editingDrafts, setEditingDrafts] = useState<Record<number, { name: string; cap: string }>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [savingCatalogId, setSavingCatalogId] = useState<number | null>(null);
  const [savingRoomIdx, setSavingRoomIdx] = useState<number | null>(null);

  const menuRootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openSessMenu == null) return;
    const onDown = (e: MouseEvent) => {
      if (menuRootRef.current && !menuRootRef.current.contains(e.target as Node)) {
        setOpenSessMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenSessMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openSessMenu]);

  const activeRooms = useMemo(() => rooms.filter(rm => rm.name.trim()), [rooms]);
  const totalCap = useMemo(() => activeRooms.reduce((acc, rm) => acc + roomUsable(rm), 0), [activeRooms]);
  const reuseErr = useMemo(() => sameSalonReuseError(rooms, sessions), [rooms, sessions]);

  const catalogNameSet = useMemo(
    () => new Set(salonlar.map(sl => normName(sl.name))),
    [salonlar],
  );

  /* Çoklu oturum için ayrı kapasite özetleri */
  const sessionStats = useMemo(() => {
    if (sessions.length < 2) return [];
    return sessions.map((sess, si) => {
      const pref = sess.schedule_preference || 'FARKETMEZ';
      const prefLabel = SCHEDULE_PREFERENCES.find(p => p.value === pref)?.label || '';
      const needed = roster.filter(st => pref === 'FARKETMEZ' || (st.schedule_group || 'HAFTA_ICI') === pref).length;
      const cap = activeRooms
        .filter(rm => rm.session_index == null || rm.session_index === si)
        .reduce((acc, rm) => acc + roomUsable(rm), 0);
      return {
        si,
        name: sess.name || `${si + 1}. Oturum`,
        prefLabel,
        needed,
        cap,
        diff: cap - needed,
      };
    });
  }, [sessions, roster, activeRooms]);

  const singleDiff = totalCap - roster.length;
  const singlePct = roster.length > 0 ? Math.min(100, Math.round((totalCap / roster.length) * 100)) : (totalCap > 0 ? 100 : 0);

  const handleCreateCatalog = async () => {
    const label = newName.trim();
    if (!label) {
      setCatalogErr('Salon adı yazın.');
      return;
    }
    const cap = Math.max(1, Math.floor(Number(newCap) || 30));
    setCatalogBusy(true);
    setCatalogErr('');
    try {
      const saved = await examApi.saveDenemeSalon(label, cap);
      onSalonlarChange(prev => [...prev.filter(x => x.id !== saved.id), saved].sort(
        (a, b) => a.name.localeCompare(b.name, 'tr'),
      ));
      setNewName('');
      onToggleCatalogSalon(saved);
    } catch (err) {
      setCatalogErr(err instanceof Error ? err.message : 'Salon kaydedilemedi.');
    } finally {
      setCatalogBusy(false);
    }
  };

  const handleUpdateCatalog = async (salon: DenemeSalon) => {
    const draft = editingDrafts[salon.id];
    const nextName = (draft?.name ?? salon.name).trim();
    const nextCap = Math.max(1, Math.floor(Number(draft?.cap ?? salon.capacity) || salon.capacity));
    if (!nextName) {
      setCatalogErr('Salon adı boş olamaz.');
      return;
    }
    setSavingCatalogId(salon.id);
    setCatalogErr('');
    try {
      const updated = await examApi.updateDenemeSalon(salon.id, nextName, nextCap, salon.inactive_seats || []);
      onSalonlarChange(prev => prev.map(x => (x.id === updated.id ? updated : x)).sort(
        (a, b) => a.name.localeCompare(b.name, 'tr'),
      ));
      /* Sınavda bu katalog salonu ekliyse adını/kapasitesini güncelle */
      const oldKey = normName(salon.name);
      onRoomsChange(prev => prev.map(rm => (
        normName(rm.name) === oldKey
          ? { ...rm, name: updated.name, capacity: updated.capacity }
          : rm
      )));
      setEditingDrafts(prev => {
        const copy = { ...prev };
        delete copy[salon.id];
        return copy;
      });
    } catch (err) {
      setCatalogErr(err instanceof Error ? err.message : 'Salon güncellenemedi.');
    } finally {
      setSavingCatalogId(null);
    }
  };

  const handleDeleteCatalog = async (salon: DenemeSalon) => {
    setSavingCatalogId(salon.id);
    setCatalogErr('');
    try {
      await examApi.deleteDenemeSalon(salon.id);
      onSalonlarChange(prev => prev.filter(x => x.id !== salon.id));
      setConfirmDeleteId(null);
    } catch (err) {
      setCatalogErr(err instanceof Error ? err.message : 'Salon silinemedi.');
    } finally {
      setSavingCatalogId(null);
    }
  };

  const handleSaveRoomToCatalog = async (room: ExamRoomItem, idx: number) => {
    const label = room.name.trim();
    if (!label) return;
    setSavingRoomIdx(idx);
    try {
      const saved = await examApi.saveDenemeSalon(
        label,
        Math.max(1, Number(room.capacity) || 30),
        room.inactive_seats || [],
      );
      onSalonlarChange(prev => [...prev.filter(x => x.id !== saved.id), saved].sort(
        (a, b) => a.name.localeCompare(b.name, 'tr'),
      ));
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Salon kataloğa kaydedilemedi.');
    } finally {
      setSavingRoomIdx(null);
    }
  };

  const renderDeltaBadge = (needed: number, cap: number) => {
    if (needed === 0) {
      return <span className={`${s.statusPill} ${s.statusNeutral}`}>{cap} yer hazır</span>;
    }
    const diff = cap - needed;
    if (diff < 0) {
      return <span className={`${s.statusPill} ${s.statusDanger}`}>{Math.abs(diff)} yer eksik</span>;
    }
    if (diff === 0) {
      return <span className={`${s.statusPill} ${s.statusGood}`}>Tam eşleşti</span>;
    }
    return <span className={`${s.statusPill} ${s.statusGood}`}>{diff} boş yer</span>;
  };

  return (
    <div className={s.wrap} ref={menuRootRef}>
      {/* ── 1. Kapasite Durum Kartı (Tek Kaynak) ──────────────────────────── */}
      <section className={s.card}>
        {sessions.length < 2 ? (
          <>
            <div className={s.capTop}>
              <div className={s.capNumbers}>
                <span className={s.capBig}>{totalCap}</span>
                <span className={s.capSlash}>/ {roster.length} öğrenci yeri</span>
              </div>
              {renderDeltaBadge(roster.length, totalCap)}
            </div>
            <div className={s.barTrack} role="progressbar" aria-valuenow={singlePct} aria-valuemin={0} aria-valuemax={100}>
              <div
                className={`${s.barFill} ${
                  roster.length > 0 && singleDiff < 0
                    ? s.barFillDanger
                    : roster.length > 0 && singleDiff >= 0
                      ? s.barFillGood
                      : ''
                }`}
                style={{ width: `${singlePct}%` }}
              />
            </div>
          </>
        ) : (
          <div className={s.sessionBars}>
            {sessionStats.map(st => {
              const pct = st.needed > 0 ? Math.min(100, Math.round((st.cap / st.needed) * 100)) : (st.cap > 0 ? 100 : 0);
              return (
                <div key={st.si} className={s.sessionBarRow}>
                  <div className={s.sessionBarHead}>
                    <div>
                      <span className={s.sessionBarName}>{st.name}</span>
                      <span className={s.sessionBarMeta}>
                        {st.prefLabel ? `${st.prefLabel} · ` : ''}{st.cap} / {st.needed} yer
                      </span>
                    </div>
                    {renderDeltaBadge(st.needed, st.cap)}
                  </div>
                  <div className={s.barTrack}>
                    <div
                      className={`${s.barFill} ${
                        st.needed > 0 && st.diff < 0
                          ? s.barFillDanger
                          : st.needed > 0 && st.diff >= 0
                            ? s.barFillGood
                            : ''
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {reuseErr && (
          <div className={s.conflictBox} role="alert">
            <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{reuseErr}</span>
          </div>
        )}
      </section>

      {/* ── 2. Kayıtlı Salonlar Kütüphanesi ───────────────────────────────── */}
      <section className={s.card}>
        <div className={s.cardHead}>
          <div className={s.cardTitleWrap}>
            <h3 className={s.cardTitle}>Kayıtlı salonlar</h3>
            <span className={s.cardHint}>
              {sessions.length > 1
                ? 'Seçince diğer oturuma da eklenir'
                : 'Tek tıkla ekleyin veya çıkarın'}
            </span>
          </div>
          <button
            type="button"
            className={s.toggleBtn}
            aria-expanded={catalogOpen}
            onClick={() => { setCatalogOpen(v => !v); setCatalogErr(''); }}
          >
            <Settings2 size={13} />
            {catalogOpen ? 'Yönetimi kapat' : 'Kataloğu yönet'}
          </button>
        </div>

        {salonlar.length === 0 ? (
          <p className={s.emptyText}>Henüz kayıtlı salon yok. “Kataloğu yönet” üzerinden ekleyebilirsiniz.</p>
        ) : (
          <div className={s.chipGrid}>
            {salonlar.map(salon => {
              const key = normName(salon.name);
              const copies = rooms.filter(rm => normName(rm.name) === key);
              const added = copies.length > 0;
              const usable = roomUsable({
                capacity: salon.capacity,
                seat_start: 1,
                seat_gap: 0,
                inactive_seats: salon.inactive_seats || [],
              });
              const hasPassive = (salon.inactive_seats || []).length > 0;
              const badgeText = hasPassive
                ? `${usable}/${salon.capacity}`
                : `${usable} yer`;
              const sessSummary = sessions.length > 1 && copies.length > 0
                ? (copies.some(c => c.session_index == null)
                  ? 'Tüm oturumlar'
                  : copies
                    .map(c => (c.session_index != null ? (sessions[c.session_index]?.name || `${c.session_index + 1}. oturum`) : ''))
                    .filter(Boolean)
                    .join(', '))
                : '';
              return (
                <button
                  key={salon.id}
                  type="button"
                  aria-pressed={added}
                  className={`${s.salonChip} ${added ? s.salonChipOn : ''}`}
                  title={added
                    ? (sessions.length > 1
                      ? `${sessSummary || 'Seçili'} — diğer oturuma eklemek için tıklayın`
                      : 'Sınavdan çıkar')
                    : 'Sınava ekle'}
                  onClick={() => onToggleCatalogSalon(salon)}
                >
                  <span className={s.chipLeft}>
                    <span className={s.chipCheck} aria-hidden="true">
                      <Check size={11} strokeWidth={3} />
                    </span>
                    <span className={s.chipName}>{salon.name}</span>
                  </span>
                  <span className={s.chipBadge}>
                    {sessions.length > 1 && copies.length > 0 ? `${copies.length}/${sessions.length} · ` : ''}
                    {badgeText}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {catalogOpen && (
          <div className={s.catalogDrawer}>
            <div className={s.catalogForm}>
              <input
                type="text"
                className={s.input}
                aria-label="Yeni katalog salonu adı"
                placeholder="Yeni salon adı (örn. 2. Kat A)"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCreateCatalog();
                  }
                }}
              />
              <input
                type="number"
                min={1}
                inputMode="numeric"
                className={`${s.input} ${s.inputNum}`}
                aria-label="Yeni katalog salonu kapasitesi"
                placeholder="Kapasite"
                value={newCap}
                onChange={e => setNewCap(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCreateCatalog();
                  }
                }}
              />
              <button
                type="button"
                className={s.btnPrimary}
                disabled={catalogBusy}
                onClick={handleCreateCatalog}
              >
                <Plus size={14} />
                {catalogBusy ? 'Kaydediliyor…' : 'Ekle'}
              </button>
            </div>

            {catalogErr && <p className={s.feedback} role="alert">{catalogErr}</p>}

            {salonlar.length > 0 && (
              <div className={s.catalogRows}>
                {salonlar.map(salon => {
                  const draft = editingDrafts[salon.id];
                  const valName = draft?.name ?? salon.name;
                  const valCap = draft?.cap ?? String(salon.capacity);
                  const changed = valName.trim() !== salon.name || String(Math.floor(Number(valCap) || 0)) !== String(salon.capacity);
                  const busy = savingCatalogId === salon.id;
                  const passiveCnt = (salon.inactive_seats || []).length;
                  const confirming = confirmDeleteId === salon.id;
                  return (
                    <div key={salon.id} className={s.catalogRow}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <input
                          type="text"
                          className={s.input}
                          aria-label={`${salon.name} adı`}
                          value={valName}
                          onChange={e => setEditingDrafts(prev => ({
                            ...prev,
                            [salon.id]: { name: e.target.value, cap: valCap },
                          }))}
                        />
                        {passiveCnt > 0 && (
                          <span className={s.catalogPassiveTag}>{passiveCnt} pasif</span>
                        )}
                      </div>
                      <input
                        type="number"
                        min={1}
                        inputMode="numeric"
                        className={`${s.input} ${s.inputNum}`}
                        aria-label={`${salon.name} kapasitesi`}
                        value={valCap}
                        onChange={e => setEditingDrafts(prev => ({
                          ...prev,
                          [salon.id]: { name: valName, cap: e.target.value },
                        }))}
                      />
                      <div className={s.catalogRowActions}>
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              className={s.confirmDeleteBtn}
                              disabled={busy}
                              aria-label={`${salon.name} silmeyi onayla`}
                              onClick={() => handleDeleteCatalog(salon)}
                            >
                              Sil
                            </button>
                            <button
                              type="button"
                              className={s.confirmCancelBtn}
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              İptal
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={s.iconBtn}
                              disabled={!changed || busy}
                              title="Kataloğu güncelle"
                              aria-label={`${salon.name} güncelle`}
                              style={{ opacity: changed ? 1 : 0.45 }}
                              onClick={() => handleUpdateCatalog(salon)}
                            >
                              <Save size={14} />
                            </button>
                            <button
                              type="button"
                              className={`${s.iconBtn} ${s.iconBtnDanger}`}
                              disabled={busy}
                              title="Katalogdan sil"
                              aria-label={`${salon.name} sil`}
                              onClick={() => setConfirmDeleteId(salon.id)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* ── 3. Sınav Salonları ────────────────────────────────────────────── */}
      <section className={s.card}>
        <div className={s.cardHead}>
          <div className={s.cardTitleWrap}>
            <h3 className={s.cardTitle}>Bu sınavın salonları</h3>
            <span className={s.cardHint}>{activeRooms.length} salon</span>
          </div>
        </div>

        {rooms.length === 0 ? (
          <p className={s.emptyText}>
            Henüz salon eklenmedi. Üstteki kayıtlı salonlardan seçebilir veya aşağıdan özel salon ekleyebilirsiniz.
          </p>
        ) : (
          <div className={s.roomList}>
            {rooms.map((room, i) => {
              const open = openRoom === i;
              const usable = roomUsable(room);
              const totalSlots = candidateSeats(room).length;
              const passiveN = Math.max(0, totalSlots - usable);
              const tuned = passiveN > 0 || (room.seat_start ?? 1) !== 1 || (room.seat_gap ?? 0) !== 0;
              const isInCatalog = Boolean(room.name.trim()) && catalogNameSet.has(normName(room.name));
              const sessLabel = room.session_index == null
                ? 'Tüm oturumlar'
                : (sessions[room.session_index]?.name || `${room.session_index + 1}. oturum`);

              return (
                <div key={roomKeys[i] ?? `room-${i}`} className={`${s.roomCard} ${open ? s.roomCardOpen : ''}`}>
                  <div className={s.roomHead}>
                    <span className={s.roomIndex}>{i + 1}</span>

                    <div className={s.roomNameWrap}>
                      <input
                        type="text"
                        className={`${s.input} ${!room.name.trim() ? s.inputWarn : ''}`}
                        aria-label={`Salon ${i + 1} adı`}
                        placeholder="Salon adı"
                        value={room.name}
                        onChange={e => onRoomsChange(prev => prev.map((item, j) => (
                          j === i ? { ...item, name: e.target.value } : item
                        )))}
                      />
                      {!room.name.trim() && (
                        <span className={s.inlineWarn}>Ad boşsa bu salon kaydedilmez</span>
                      )}
                    </div>

                    <div className={s.capField}>
                      <SmoothNumInput
                        value={room.capacity}
                        min={1}
                        ariaLabel={`Salon ${i + 1} kapasitesi`}
                        className={`${s.input} ${s.roomCapInput}`}
                        onCommit={next => onRoomsChange(prev => prev.map((item, j) => (
                          j === i ? { ...item, capacity: next } : item
                        )))}
                      />
                      <span className={s.capSuffix}>yer</span>
                    </div>

                    <div className={s.roomMetaCol}>
                      {(passiveN > 0 || (room.seat_gap ?? 0) > 0 || usable === 0) && (
                        <span className={`${s.netBadge} ${usable === 0 ? s.netBadgeWarn : ''}`}>
                          {usable} kullanılabilir
                        </span>
                      )}
                      {passiveN > 0 && (
                        <span className={`${s.netBadge} ${s.netBadgeWarn}`}>{passiveN} pasif</span>
                      )}
                    </div>

                    <div className={s.roomActions}>
                      {sessions.length > 1 && (
                        <div className={s.sessMenuWrap}>
                          <button
                            type="button"
                            className={s.sessMenuBtn}
                            aria-expanded={openSessMenu === i}
                            onClick={() => setOpenSessMenu(curr => (curr === i ? null : i))}
                          >
                            <span>{sessLabel}</span>
                            <ChevronDown size={13} />
                          </button>
                          {openSessMenu === i && (
                            <div className={s.sessMenu} role="menu">
                              <button
                                type="button"
                                className={room.session_index == null ? s.sessItemOn : s.sessItem}
                                onClick={() => {
                                  onRoomsChange(prev => prev.map((item, j) => (
                                    j === i ? { ...item, session_index: null } : item
                                  )));
                                  setOpenSessMenu(null);
                                }}
                              >
                                Tüm oturumlar
                                {room.session_index == null && <Check size={13} />}
                              </button>
                              {sessions.map((sess, si) => (
                                <button
                                  key={si}
                                  type="button"
                                  className={room.session_index === si ? s.sessItemOn : s.sessItem}
                                  onClick={() => {
                                    onRoomsChange(prev => prev.map((item, j) => (
                                      j === i ? { ...item, session_index: si } : item
                                    )));
                                    setOpenSessMenu(null);
                                  }}
                                >
                                  {sess.name || `${si + 1}. oturum`}
                                  {room.session_index === si && <Check size={13} />}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        className={open || tuned ? s.tuneBtnOn : s.tuneBtn}
                        aria-expanded={open}
                        onClick={() => setOpenRoom(open ? null : i)}
                      >
                        <SlidersHorizontal size={13} />
                        {passiveN > 0 ? `Sıra (${passiveN})` : 'Sıra ayarı'}
                      </button>

                      {!isInCatalog && room.name.trim() && (
                        <button
                          type="button"
                          className={s.iconBtn}
                          disabled={savingRoomIdx === i}
                          title="Şube kataloğuna kaydet"
                          aria-label={`${room.name} şube kataloğuna kaydet`}
                          onClick={() => handleSaveRoomToCatalog(room, i)}
                        >
                          <BookmarkPlus size={14} />
                        </button>
                      )}

                      <button
                        type="button"
                        className={`${s.iconBtn} ${s.iconBtnDanger}`}
                        title="Bu sınavdan çıkar"
                        aria-label={`${room.name || 'Salon'} kaldır`}
                        onClick={() => {
                          if (openRoom === i) setOpenRoom(null);
                          else if (openRoom != null && openRoom > i) setOpenRoom(openRoom - 1);
                          onRemoveRoom(i);
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {open && (
                    <div className={s.roomBody}>
                      <div className={s.numGrid}>
                        <label className={s.field}>
                          <span>İlk sıra no</span>
                          <SmoothNumInput
                            value={room.seat_start ?? 1}
                            min={1}
                            ariaLabel={`${room.name || 'Salon'} ilk sıra`}
                            className={`${s.input} ${s.inputNum}`}
                            onCommit={next => onRoomsChange(prev => prev.map((item, j) => (
                              j === i ? { ...item, seat_start: next } : item
                            )))}
                          />
                        </label>
                        <label className={s.field}>
                          <span>Ara boşluk</span>
                          <SmoothNumInput
                            value={room.seat_gap ?? 0}
                            min={0}
                            ariaLabel={`${room.name || 'Salon'} ara boşluk`}
                            className={`${s.input} ${s.inputNum}`}
                            onCommit={next => onRoomsChange(prev => prev.map((item, j) => (
                              j === i ? { ...item, seat_gap: next } : item
                            )))}
                          />
                        </label>
                      </div>
                      <PassiveSeatsField
                        room={room}
                        onChange={seats => onRoomsChange(prev => prev.map((item, j) => (
                          j === i ? { ...item, inactive_seats: seats } : item
                        )))}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <button
          type="button"
          className={s.addRoomBtn}
          onClick={() => onAddRoom({
            name: nextDefaultRoomName(rooms),
            capacity: 30,
            seat_start: 1,
            seat_gap: 0,
            order: rooms.length,
          })}
        >
          <Plus size={15} />
          Sınav salonu ekle
        </button>
      </section>
    </div>
  );
}
