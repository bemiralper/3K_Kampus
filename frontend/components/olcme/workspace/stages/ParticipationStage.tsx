'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  Armchair,
  ArrowLeftRight,
  Ban,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Download,
  Loader2,
  Lock,
  MoreVertical,
  Plus,
  Printer,
  Search,
  Send,
  Shuffle,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { resolveCoachPhotoUrl } from '@/lib/coach-media';
import { examApi } from '../../api';
import { useOlcmePermissions } from '../../useOlcmePath';
import type {
  DenemeSalon,
  ExamDetail,
  ExamParticipantRow,
  ExamRoomItem,
  ExamSessionItem,
  ParticipantSearchHit,
  SeatingMode,
} from '../../types';
import { candidateSeats, seatNumbers } from '../../roster/seating';
import RosterExportModal from '../../roster/RosterExportModal';
import OptikYazdirModal from '../../roster/OptikYazdirModal';
import SinavRosterNotifyModal from '../../roster/SinavRosterNotifyModal';
import ExamYoklamaScreen from '../../roster/ExamYoklamaScreen';
import RoomEditorPanel from './RoomEditorPanel';
import { SeatActionMenu, menuStyles as ms } from './SeatActionMenu';
import { WsAvatar, WsSegmented, WsSelect } from '../controls/WsControls';
import w from '../theme.module.css';
import s from './participation.module.css';

type SubView = 'liste' | 'salon' | 'yoklama';
type ListFilter = 'all' | 'present' | 'absent' | 'pending' | 'locked' | 'unassigned' | 'stale' | 'wa_failed';

const WA_LABEL: Record<string, string> = {
  READ: 'Okundu',
  DELIVERED: 'İletildi',
  SENT: 'Gönderildi',
  SENDING: 'Gönderiliyor',
  PENDING: 'Kuyrukta',
  FAILED: 'İletilemedi',
  CANCELLED: 'İptal',
};

function waTitle(row: ExamParticipantRow) {
  const ws = row.wa_status;
  const parts: string[] = [];
  if (row.seat_stale) {
    parts.push(`Yer değişti (Eski #${row.notified_seat_no ?? '?'} → #${row.seat_no ?? '?'})`);
  }
  if (ws) {
    const main = WA_LABEL[ws.status] || ws.status;
    const when = fmtNotifyShort(ws.at || row.notified_at);
    parts.push(when ? `${main} · ${when}` : main);
    const details: string[] = [];
    if (ws.veli_status) details.push(`Veli: ${WA_LABEL[ws.veli_status] || ws.veli_status}`);
    if (ws.ogrenci_status) details.push(`Öğrenci: ${WA_LABEL[ws.ogrenci_status] || ws.ogrenci_status}`);
    if (details.length) parts.push(details.join(', '));
    if (ws.has_failed && ws.failed_reason) parts.push(`Hata: ${ws.failed_reason}`);
  } else if (row.notified_at) {
    parts.push(`Gönderildi · ${fmtNotifyShort(row.notified_at)}`);
  } else {
    parts.push('WhatsApp mesajı gönderilmedi (tıklayıp gönderin)');
  }
  return parts.join(' — ');
}

type MissingStudent = {
  student_id: number;
  full_name: string;
  okul_no: string;
  sinif: string;
  sinif_seviyesi: string;
  deneme_paketi: string;
  profil_foto?: string | null;
};

function foldTr(value: string) {
  return value
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i');
}

function matchesQuery(row: ExamParticipantRow, query: string) {
  const tokens = foldTr(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const hay = foldTr(
    [row.full_name, row.okul_no, row.sinif, row.program_label, row.sinif_seviyesi, row.room_name, row.seat_no != null ? String(row.seat_no) : '']
      .filter(Boolean)
      .join(' '),
  );
  return tokens.every(t => hay.includes(t));
}

function isSeatLocked(row: ExamParticipantRow) {
  return Boolean(row.seat_locked && !row.seat_stale);
}

function fmtNotifyShort(iso?: string | null, withTime = true) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('tr-TR', withTime
    ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }
    : { day: '2-digit', month: 'short' });
}

const SEATING_MODES: readonly { value: SeatingMode; label: string }[] = [
  { value: 'shuffle', label: 'Karışık' },
  { value: 'cross', label: 'Çapraz' },
  { value: 'sequential', label: 'Sıralı' },
];

export default function ParticipationStage({
  exam,
  onExamChange,
}: {
  exam: ExamDetail;
  onExamChange: () => void;
}) {
  const { canWrite } = useOlcmePermissions();
  const locked = !canWrite || exam.is_locked;
  const [subView, setSubView] = useState<SubView>('liste');
  const [rows, setRows] = useState<ExamParticipantRow[]>([]);
  const [rooms, setRooms] = useState<ExamRoomItem[]>([]);
  const [salonlar, setSalonlar] = useState<DenemeSalon[]>([]);
  const [sessions, setSessions] = useState<ExamSessionItem[]>([]);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [missing, setMissing] = useState<MissingStudent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [toast, setToast] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ListFilter>('all');
  const [selected, setSelected] = useState<number[]>([]);

  /* Inline çekmeceler (sıfır window.confirm) */
  const [drawer, setDrawer] = useState<'none' | 'add' | 'missing' | 'editRooms'>('none');
  const [addQ, setAddQ] = useState('');
  const [addHits, setAddHits] = useState<ParticipantSearchHit[]>([]);
  const [missingQ, setMissingQ] = useState('');
  const [missingPick, setMissingPick] = useState<number[]>([]);
  const [missingTargetSession, setMissingTargetSession] = useState<string>('auto');
  const [roomDraft, setRoomDraft] = useState<ExamRoomItem[]>([]);
  const [confirmRemoveId, setConfirmRemoveId] = useState<number | null>(null);
  const [confirmBulkAbsent, setConfirmBulkAbsent] = useState(false);
  const [confirmReseat, setConfirmReseat] = useState(false);
  const [pendingRoomChange, setPendingRoomChange] = useState<{ participantId: number; roomVal: string; name: string } | null>(null);
  const [seatingMode, setSeatingMode] = useState<SeatingMode>('shuffle');
  const [seatTarget, setSeatTarget] = useState<{ roomId: number; seatNo: number; roomName: string } | null>(null);
  const [seatQ, setSeatQ] = useState('');
  const [seatHits, setSeatHits] = useState<ParticipantSearchHit[]>([]);
  const [swapPick, setSwapPick] = useState<ExamParticipantRow | null>(null);
  const [pendingLockedSwap, setPendingLockedSwap] = useState<{ first: ExamParticipantRow; second: ExamParticipantRow } | null>(null);
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [showPassive, setShowPassive] = useState(false);
  const [roomSearch, setRoomSearch] = useState('');
  const roomSearchRef = useRef<HTMLInputElement>(null);

  /* Modallar */
  const [exportOpen, setExportOpen] = useState(false);
  const [exportOverride, setExportOverride] = useState<{ rows: ExamParticipantRow[]; label: string } | null>(null);
  const [optikOpen, setOptikOpen] = useState(false);
  const [optikOverride, setOptikOverride] = useState<{ ids: number[]; label: string } | null>(null);
  const [waOpen, setWaOpen] = useState(false);
  const [actMenuOpen, setActMenuOpen] = useState(false);
  const actMenuRef = useRef<HTMLDivElement>(null);
  const [waEvent, setWaEvent] = useState<'sinav.hatirlatma' | 'sinav.yoklama'>('sinav.hatirlatma');
  const [waPreview, setWaPreview] = useState<Awaited<ReturnType<typeof examApi.hatirlatmaPreview>> | null>(null);
  const [ctxMenu, setCtxMenu] = useState<
    | null
    | { kind: 'student'; x: number; y: number; student: ExamParticipantRow }
    | { kind: 'empty'; x: number; y: number; roomId: number; seatNo: number; roomName: string }
    | { kind: 'room'; x: number; y: number; room: ExamRoomItem & { id: number } }
  >(null);
  const [ctxConfirmRemove, setCtxConfirmRemove] = useState(false);

  useEffect(() => {
    if (!actMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (actMenuRef.current && !actMenuRef.current.contains(e.target as Node)) setActMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setActMenuOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [actMenuOpen]);

  const showErr = (text: string) => setToast({ kind: 'err', text });
  const showOk = (text: string) => setToast({ kind: 'ok', text });

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await examApi.participants(exam.id);
      setRows(data.participants);
      setRooms(data.rooms);
      const sess = data.sessions || exam.exam_sessions || [];
      setSessions(sess);
      setSessionId(prev => (prev && sess.some(x => x.id === prev) ? prev : sess[0]?.id ?? null));
      try {
        const gap = await examApi.missingParticipants(exam.id);
        setMissing(gap.students);
      } catch {
        setMissing([]);
      }
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Katılımcı listesi yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [exam.id, exam.exam_sessions]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    examApi.denemeSalonlari().then(setSalonlar).catch(() => {});
  }, []);

  useEffect(() => {
    if (!toast || toast.kind === 'err') return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const visible = useMemo(() => {
    if (!sessionId || sessions.length < 2) return rows;
    return rows.filter(x => x.exam_session_id === sessionId);
  }, [rows, sessionId, sessions.length]);

  const roomsForView = useMemo(() => {
    if (sessions.length < 2 || sessionId == null) return rooms;
    return rooms.filter(rm => !rm.exam_session_id || rm.exam_session_id === sessionId);
  }, [rooms, sessions.length, sessionId]);

  const counts = useMemo(() => {
    let latestMs = 0;
    let latestIso: string | null = null;
    const staleIds: number[] = [];
    let locked = 0;
    let unlocked = 0;
    let present = 0;
    let absent = 0;
    let pending = 0;
    let unassigned = 0;
    let waFailed = 0;
    for (const x of visible) {
      if (x.attendance === 'present') present += 1;
      else if (x.attendance === 'absent') absent += 1;
      else pending += 1;
      if (!x.room_id) unassigned += 1;
      if (isSeatLocked(x)) locked += 1;
      else unlocked += 1;
      if (x.seat_stale) staleIds.push(x.id);
      if (x.wa_status?.has_failed) waFailed += 1;
      if (x.notified_at) {
        const ms = new Date(x.notified_at).getTime();
        if (!Number.isNaN(ms) && ms > latestMs) {
          latestMs = ms;
          latestIso = x.notified_at;
        }
      }
    }
    return {
      all: visible.length,
      present,
      absent,
      pending,
      unassigned,
      locked,
      unlocked,
      waFailed,
      stale: staleIds.length,
      staleIds,
      latestNotified: fmtNotifyShort(latestIso),
      cap: roomsForView.reduce((a, rm) => a + seatNumbers(rm).length, 0),
    };
  }, [visible, roomsForView]);

  useEffect(() => {
    if (filter === 'stale' && counts.stale === 0) setFilter('all');
    if (filter === 'locked' && counts.locked === 0) setFilter('all');
    if (filter === 'pending' && counts.pending === 0) setFilter('all');
    if (filter === 'wa_failed' && counts.waFailed === 0) setFilter('all');
  }, [filter, counts.stale, counts.locked, counts.pending, counts.waFailed]);

  const filtered = useMemo(() => {
    let list = visible;
    if (filter === 'present') list = list.filter(x => x.attendance === 'present');
    else if (filter === 'absent') list = list.filter(x => x.attendance === 'absent');
    else if (filter === 'pending') list = list.filter(x => !x.attendance);
    else if (filter === 'locked') list = list.filter(x => isSeatLocked(x));
    else if (filter === 'unassigned') list = list.filter(x => !x.room_id);
    else if (filter === 'stale') list = list.filter(x => Boolean(x.seat_stale));
    else if (filter === 'wa_failed') list = list.filter(x => Boolean(x.wa_status?.has_failed));
    if (query.trim()) list = list.filter(x => matchesQuery(x, query));
    return list;
  }, [visible, filter, query]);

  const filteredIds = useMemo(() => filtered.map(r => r.id), [filtered]);
  const allChecked = filteredIds.length > 0 && filteredIds.every(id => selected.includes(id));

  /* Arama (öğrenci ekle / koltuğa yerleştir) */
  const searchSeq = useRef(0);
  const runSearch = async (val: string, cb: (list: ParticipantSearchHit[]) => void) => {
    const seq = ++searchSeq.current;
    if (val.trim().length < 2) {
      cb([]);
      return;
    }
    try {
      const list = await examApi.searchParticipants(exam.id, val.trim(), sessionId);
      if (seq === searchSeq.current) cb(list);
    } catch {
      if (seq === searchSeq.current) cb([]);
    }
  };

  /* İşlemler */
  const addStudent = async (studentId: number, seat?: { room_id: number; seat_no: number }) => {
    setBusy('add');
    try {
      await examApi.addParticipant(exam.id, studentId, sessionId, seat);
      setAddQ('');
      setAddHits([]);
      setSeatTarget(null);
      setSeatQ('');
      setSeatHits([]);
      await load(true);
      onExamChange();
      showOk(seat ? `Öğrenci ${seat.seat_no}. sıraya yerleştirildi.` : 'Öğrenci listeye eklendi.');
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Öğrenci eklenemedi.');
    } finally {
      setBusy('');
    }
  };

  const addMissingStudents = async (ids: number[]) => {
    if (!ids.length) return;
    setBusy('missing');
    try {
      const targetSid =
        sessions.length > 1
          ? missingTargetSession === 'auto'
            ? null
            : Number(missingTargetSession)
          : sessionId;
      const res = await examApi.addMissingParticipants(exam.id, [...new Set(ids)], targetSid);
      setMissingPick([]);
      await load(true);
      onExamChange();
      if (res.errors[0]) setToast({ kind: 'warn', text: res.errors[0] });
      else showOk(`${res.added} öğrenci listeye eklendi.`);
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Öğrenciler eklenemedi.');
    } finally {
      setBusy('');
    }
  };

  const removeParticipant = async (id: number) => {
    try {
      await examApi.removeParticipant(exam.id, id);
      setConfirmRemoveId(null);
      setSelected(prev => prev.filter(x => x !== id));
      await load(true);
      onExamChange();
      showOk('Öğrenci listeden çıkarıldı.');
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Öğrenci çıkarılamadı.');
    }
  };

  const patchAtt = async (id: number, attendance: string) => {
    try {
      const updated = await examApi.patchParticipant(exam.id, id, { attendance });
      setRows(prev => prev.map(x => (x.id === id ? updated : x)));
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Yoklama kaydedilemedi.');
    }
  };

  const bulkAtt = async (attendance: 'present' | 'absent', ids: number[]) => {
    if (!ids.length) return;
    setBusy('bulk');
    setConfirmBulkAbsent(false);
    try {
      await examApi.bulkAttendance(exam.id, { attendance, participant_ids: ids, session_id: sessionId });
      await load(true);
      showOk(`${ids.length} öğrencinin yoklaması güncellendi.`);
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Toplu yoklama kaydedilemedi.');
    } finally {
      setBusy('');
    }
  };

  const commitAssignRoom = async (participantId: number, roomVal: string) => {
    setPendingRoomChange(null);
    try {
      const updated = await examApi.patchParticipant(exam.id, participantId, {
        room_id: roomVal === '' ? null : Number(roomVal),
      });
      setRows(prev => prev.map(x => (x.id === participantId ? updated : x)));
      showOk(roomVal ? 'Salon güncellendi.' : 'Salon kaldırıldı.');
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Salon atanamadı.');
    }
  };

  const assignRoom = (row: ExamParticipantRow, roomVal: string) => {
    const current = row.room_id ? String(row.room_id) : '';
    if (current === roomVal) return;
    if (isSeatLocked(row)) {
      setPendingRoomChange({ participantId: row.id, roomVal, name: row.full_name });
      return;
    }
    void commitAssignRoom(row.id, roomVal);
  };

  const moveOtherSessionToSeat = async (
    participantId: number,
    fullName: string,
    targetSessionId: number | null,
    roomId: number,
    seatNo: number,
    roomName: string,
  ) => {
    setBusy('swap');
    try {
      await examApi.patchParticipant(exam.id, participantId, {
        exam_session_id: targetSessionId,
        room_id: roomId,
        seat_no: seatNo,
      });
      setSeatTarget(null);
      setSeatQ('');
      setSeatHits([]);
      await load(true);
      onExamChange();
      showOk(`${fullName} bu oturuma taşındı ve ${roomName} #${seatNo} sırasına yerleştirildi.`);
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Öğrenci bu oturuma taşınamadı.');
    } finally {
      setBusy('');
    }
  };

  const runSeating = async (onlyUnassigned: boolean, includeLocked = false) => {
    if (!roomsForView.length) {
      showErr('Önce en az bir salon ekleyip kaydedin.');
      return;
    }
    if (!onlyUnassigned && counts.all > counts.cap) {
      showErr(`${counts.all} öğrenci için kapasite ${counts.cap}. Önce salon ekleyin.`);
      return;
    }
    setBusy('seat');
    setConfirmReseat(false);
    try {
      const res = await examApi.seating(exam.id, seatingMode, onlyUnassigned, sessionId, includeLocked);
      await load(true);
      if (res.unplaced) setToast({ kind: 'warn', text: `${res.unplaced} öğrenci yerleştirilemedi.` });
      else if (onlyUnassigned) showOk('Salonsuz öğrenciler yerleştirildi.');
      else if (includeLocked) showOk('Tüm oturma düzeni yeniden kuruldu. Yeri değişenlere yeni mesaj gönderebilirsiniz.');
      else if (counts.locked > 0) showOk('Kilitsiz öğrenciler dağıtıldı; kilitli sıralar korundu.');
      else showOk('Oturma düzeni kuruldu.');
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Oturma düzeni kurulamadı.');
    } finally {
      setBusy('');
    }
  };

  const performSwap = async (first: ExamParticipantRow, second: ExamParticipantRow, force = false) => {
    setBusy('swap');
    setPendingLockedSwap(null);
    try {
      await examApi.swapSeats(exam.id, first.id, second.id, force);
      setSwapPick(null);
      await load(true);
      showOk(`${first.full_name} ↔ ${second.full_name} yer değiştirdi.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Yer değiştirme yapılamadı.';
      showErr(msg);
      if (msg.toLocaleLowerCase('tr').includes('kilitli')) void load(true);
    } finally {
      setBusy('');
    }
  };

  const movePickedToEmpty = async (student: ExamParticipantRow, roomId: number, seatNo: number, roomName: string) => {
    setBusy('swap');
    try {
      await examApi.patchParticipant(exam.id, student.id, { room_id: roomId, seat_no: seatNo });
      setSwapPick(null);
      await load(true);
      showOk(`${student.full_name}, ${roomName} #${seatNo} sırasına taşındı.`);
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Taşıma yapılamadı.');
    } finally {
      setBusy('');
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmReseat) setConfirmReseat(false);
        else if (seatTarget) setSeatTarget(null);
        else if (swapPick) setSwapPick(null);
        return;
      }
      if (
        e.key === '/'
        && !e.ctrlKey
        && !e.metaKey
        && !e.altKey
        && subView === 'salon'
        && !seatTarget
        && !confirmReseat
        && !waOpen
        && !optikOpen
        && !exportOpen
        && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        window.setTimeout(() => roomSearchRef.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [seatTarget, swapPick, confirmReseat, subView, waOpen, optikOpen, exportOpen]);

  const unassignStudent = async (student: ExamParticipantRow) => {
    setBusy('swap');
    try {
      await examApi.patchParticipant(exam.id, student.id, { room_id: null, seat_no: null });
      setSwapPick(null);
      await load(true);
      showOk(`${student.full_name} boşa çıkarıldı (salonsuz).`);
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Öğrenci boşa çıkarılamadı.');
    } finally {
      setBusy('');
    }
  };

  const handleDropOnStudent = (target: ExamParticipantRow) => {
    const srcId = draggedId;
    setDraggedId(null);
    setDropKey(null);
    if (!srcId || srcId === target.id) return;
    const src = visible.find(x => x.id === srcId);
    if (!src) return;
    if (!src.room_id || !src.seat_no) {
      // Salonsuz havuzdan dolu sıraya bırakılırsa: öğrenciyi o sıraya taşıma yerine uyarı ver
      showErr('Salonsuz öğrenciyi yerleştirmek için boş bir sıraya bırakın.');
      return;
    }
    if (isSeatLocked(src) || isSeatLocked(target)) {
      setPendingLockedSwap({ first: src, second: target });
      return;
    }
    void performSwap(src, target, false);
  };

  const handleDropOnEmpty = (roomId: number, seatNo: number, roomName: string) => {
    const srcId = draggedId;
    setDraggedId(null);
    setDropKey(null);
    if (!srcId) return;
    const src = visible.find(x => x.id === srcId);
    if (!src) return;
    if (isSeatLocked(src)) {
      showErr(`${src.full_name} kilitli (mesaj gönderildi); taşımak için karta tıklayın.`);
      return;
    }
    void movePickedToEmpty(src, roomId, seatNo, roomName);
  };

  const handleDropOnPool = () => {
    const srcId = draggedId;
    setDraggedId(null);
    setDropKey(null);
    if (!srcId) return;
    const src = visible.find(x => x.id === srcId);
    if (!src || (!src.room_id && !src.seat_no)) return;
    if (isSeatLocked(src)) {
      showErr(`${src.full_name} kilitli (mesaj gönderildi); boşa çıkarmak için tıklayıp onaylayın.`);
      return;
    }
    void unassignStudent(src);
  };

  const handleSeatClick = (student: ExamParticipantRow) => {
    if (!swapPick) {
      setSwapPick(student);
      return;
    }
    if (swapPick.id === student.id) {
      setSwapPick(null);
      return;
    }
    if (isSeatLocked(swapPick) || isSeatLocked(student)) {
      setPendingLockedSwap({ first: swapPick, second: student });
      return;
    }
    void performSwap(swapPick, student, false);
  };

  const saveRooms = async () => {
    setBusy('rooms');
    try {
      // Çoklu oturumda diğer oturumların salonlarını koru (aksi hâlde replace_rooms
      // diğer oturumlardaki salonları silip öğrencilerin sıra bilgisini sıfırlar).
      const otherSessionRooms =
        sessions.length >= 2 && sessionId != null
          ? rooms.filter(rm => rm.exam_session_id != null && rm.exam_session_id !== sessionId)
          : [];
      const res = await examApi.saveRooms(exam.id, [...otherSessionRooms, ...roomDraft]);
      await load(true);
      setDrawer('none');
      if (res.warning) setToast({ kind: 'warn', text: res.warning });
      else showOk('Salonlar kaydedildi.');
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Salonlar kaydedilemedi.');
    } finally {
      setBusy('');
    }
  };

  const passivateSeat = async (roomId: number, seatNo: number, roomName: string) => {
    setBusy('rooms');
    try {
      const nextAll = rooms.map(rm =>
        rm.id === roomId
          ? { ...rm, inactive_seats: [...new Set([...(rm.inactive_seats || []), seatNo])].sort((a, b) => a - b) }
          : rm,
      );
      const res = await examApi.saveRooms(exam.id, nextAll);
      await load(true);
      if (res.warning) setToast({ kind: 'warn', text: res.warning });
      else showOk(`${roomName} #${seatNo} sırası pasifleştirildi.`);
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Sıra pasifleştirilemedi.');
    } finally {
      setBusy('');
    }
  };

  const moveToSession = async (student: ExamParticipantRow, targetSessionId: number, targetName: string) => {
    setBusy('swap');
    try {
      await examApi.patchParticipant(exam.id, student.id, { exam_session_id: targetSessionId });
      await load(true);
      showOk(`${student.full_name}, ${targetName} oturumuna taşındı.`);
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Oturum değiştirilemedi.');
    } finally {
      setBusy('');
    }
  };

  const openStudentMenu = (e: React.MouseEvent, student: ExamParticipantRow) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxConfirmRemove(false);
    setCtxMenu({ kind: 'student', x: e.clientX, y: e.clientY, student });
  };

  const openWa = async (eventKey: 'sinav.hatirlatma' | 'sinav.yoklama', explicitIds?: number[]) => {
    const eligible = eventKey === 'sinav.yoklama' ? visible.filter(x => x.attendance === 'absent') : visible;
    const targetIds = explicitIds?.length
      ? explicitIds
      : selected.length
        ? selected.filter(id => eligible.some(x => x.id === id))
        : eligible.map(x => x.id);
    if (!targetIds.length) {
      showErr(
        eventKey === 'sinav.yoklama'
          ? 'Yoklama bildirimi için önce öğrencileri Gelmedi işaretleyin.'
          : 'Gönderilecek katılımcı yok.',
      );
      return;
    }
    setBusy('wa');
    setWaEvent(eventKey);
    try {
      setWaPreview(await examApi.hatirlatmaPreview(exam.id, targetIds, eventKey));
      setWaOpen(true);
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'WhatsApp önizlemesi alınamadı.');
    } finally {
      setBusy('');
    }
  };

  const roomOptions = useMemo(
    () => [
      { value: '', label: 'Salonsuz' },
      ...roomsForView
        .filter((rm): rm is ExamRoomItem & { id: number } => !!rm.id)
        .map(rm => ({ value: String(rm.id), label: rm.name })),
    ],
    [roomsForView],
  );

  const roomBlocks = useMemo(() => {
    const saved = roomsForView.filter((rm): rm is ExamRoomItem & { id: number } => !!rm.id);
    const used = new Set<number>();
    const blocks = saved.map(room => {
      const inRoom = visible.filter(x => x.room_id === room.id);
      inRoom.forEach(x => used.add(x.id));
      const candidates = candidateSeats(room);
      const assignable = new Set(seatNumbers(room));
      const bySeat = new Map<number, ExamParticipantRow>();
      const extras: ExamParticipantRow[] = [];
      for (const r of inRoom) {
        if (r.seat_no && candidates.includes(r.seat_no) && !bySeat.has(r.seat_no)) bySeat.set(r.seat_no, r);
        else extras.push(r);
      }
      return {
        room,
        filled: inRoom.length,
        capacity: assignable.size,
        seats: candidates.map(num => ({
          num,
          passive: !assignable.has(num),
          student: bySeat.get(num) || null,
        })),
        extras,
      };
    });
    const leftover = visible.filter(x => !used.has(x.id));
    return { blocks, leftover };
  }, [roomsForView, visible]);

  const roomStats = useMemo(() => {
    const map = new Map<number, { count: number; locked: number }>();
    for (const r of visible) {
      if (!r.room_id) continue;
      const cur = map.get(r.room_id) || { count: 0, locked: 0 };
      cur.count += 1;
      if (isSeatLocked(r)) cur.locked += 1;
      map.set(r.room_id, cur);
    }
    return map;
  }, [visible]);

  const activeSessionName = useMemo(
    () => (sessions.length >= 2 ? sessions.find(ss => ss.id === sessionId)?.name : undefined),
    [sessions, sessionId],
  );

  const exportRows = useMemo(() => {
    if (!selected.length) return filtered;
    const set = new Set(selected);
    const picked = visible.filter(x => set.has(x.id));
    return picked.length ? picked : filtered;
  }, [selected, filtered, visible]);

  const shownMissing = useMemo(() => {
    const q = missingQ.trim().toLocaleLowerCase('tr');
    if (!q) return missing;
    return missing.filter(m =>
      [m.full_name, m.okul_no, m.sinif, m.sinif_seviyesi, m.deneme_paketi].join(' ').toLocaleLowerCase('tr').includes(q),
    );
  }, [missing, missingQ]);

  if (loading) {
    return (
      <div className={w.stateCard}>
        <Loader2 size={22} className="animate-spin" style={{ color: 'var(--ws-primary)' }} />
        <span>Katılımcı listesi yükleniyor…</span>
      </div>
    );
  }

  return (
    <div className={s.wrap}>
      {toast && (
        <div
          className={`${w.toast} mobile-above-nav ${toast.kind === 'ok' ? s.toastOk : toast.kind === 'warn' ? s.toastWarn : ''}`}
          role={toast.kind === 'err' ? 'alert' : 'status'}
        >
          {toast.kind === 'ok' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span style={{ flex: 1 }}>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Kapat"
            style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', display: 'inline-flex' }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Birleşik Modern Komut Kartı (Tek blok, temiz hiyerarşi) */}
      <div className={s.commandCard}>
        <div className={s.cmdTop}>
          <div className={s.cmdLeft}>
            <div className={s.viewSeg} role="tablist" aria-label="Katılım görünümü">
              <button
                type="button"
                role="tab"
                aria-selected={subView === 'liste'}
                className={`${s.viewBtn} ${subView === 'liste' ? s.viewBtnOn : ''}`}
                onClick={() => setSubView('liste')}
              >
                <Users size={13} />
                Liste
                <span className={s.fCount}>{counts.all}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subView === 'salon'}
                className={`${s.viewBtn} ${subView === 'salon' ? s.viewBtnOn : ''}`}
                onClick={() => setSubView('salon')}
              >
                <Armchair size={13} />
                Salon &amp; Oturma
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subView === 'yoklama'}
                className={`${s.viewBtn} ${subView === 'yoklama' ? s.viewBtnOn : ''}`}
                onClick={() => setSubView('yoklama')}
              >
                <ClipboardCheck size={13} />
                Yoklama
              </button>
            </div>

            {sessions.length >= 2 && (
              <>
                <span className={s.cmdDivider} aria-hidden />
                <div className={s.sessionSeg} role="group" aria-label="Oturum seçimi">
                  {sessions.map(ss => (
                    <button
                      key={ss.id}
                      type="button"
                      className={`${s.sessionBtn} ${sessionId === ss.id ? s.sessionBtnOn : ''}`}
                      onClick={() => {
                        setSessionId(ss.id);
                        setSelected([]);
                        if (drawer === 'editRooms') {
                          const nextRooms = rooms.filter(rm => !rm.exam_session_id || rm.exam_session_id === ss.id);
                          setRoomDraft(nextRooms.map(r => ({ ...r, inactive_seats: [...(r.inactive_seats || [])] })));
                        }
                      }}
                    >
                      {ss.name}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className={s.cmdActions}>
            <button
              type="button"
              className={`${w.btnPrimary} ${w.btnSm}`}
              disabled={locked}
              title={exam.is_locked ? 'Sınav kilitli — katılımcı eklenemez.' : !canWrite ? 'Salt okunur yetki — öğrenci eklenemez.' : undefined}
              onClick={() => setDrawer(d => (d === 'add' ? 'none' : 'add'))}
            >
              <UserPlus size={13} />
              Öğrenci ekle
            </button>

            <div ref={actMenuRef} className={s.menuWrap}>
              <button
                type="button"
                className={`${w.btn} ${w.btnSm}`}
                aria-haspopup="menu"
                aria-expanded={actMenuOpen}
                onClick={() => setActMenuOpen(v => !v)}
              >
                İşlemler
                <ChevronDown size={13} />
              </button>
              {actMenuOpen && (
                <div className={s.actMenu} role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className={s.actMenuItem}
                    onClick={() => { setActMenuOpen(false); setExportOpen(true); }}
                  >
                    <Download size={14} />
                    <span className={s.actMenuSub}>
                      Dışa aktar
                      <small>PDF veya Excel liste indir</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={s.actMenuItem}
                    disabled={!visible.length}
                    onClick={() => { setActMenuOpen(false); setOptikOpen(true); }}
                  >
                    <Printer size={14} />
                    <span className={s.actMenuSub}>
                      Optik yazdır
                      <small>Katılımcı optik formları</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={s.actMenuItem}
                    disabled={busy === 'wa' || !visible.length || !canWrite}
                    onClick={() => { setActMenuOpen(false); void openWa('sinav.hatirlatma'); }}
                  >
                    <Send size={14} />
                    <span className={s.actMenuSub}>
                      WA Sınav Bilgisi
                      <small>Salon ve sıra numarası gönder</small>
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {subView === 'liste' && (
          <div className={s.cmdBottom}>
            <div className={s.searchWrap}>
              <Search size={14} className={s.searchIcon} />
              <input
                className={s.searchInput}
                placeholder="Öğrenci, no, sınıf veya salon ara…"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
              {query && (
                <button type="button" className={s.searchClear} onClick={() => setQuery('')} aria-label="Temizle">
                  <X size={13} />
                </button>
              )}
            </div>

            <div className={s.filterRow}>
              <button
                type="button"
                className={`${s.fChip} ${filter === 'all' ? s.fChipOn : ''}`}
                onClick={() => setFilter('all')}
              >
                Tümü <span className={s.fCount}>{counts.all}</span>
              </button>
              <button
                type="button"
                className={`${s.fChip} ${filter === 'present' ? s.fChipOn : ''}`}
                onClick={() => setFilter('present')}
              >
                Geldi <span className={s.fCount}>{counts.present}</span>
              </button>
              <button
                type="button"
                className={`${s.fChip} ${filter === 'absent' ? s.fChipOn : ''}`}
                onClick={() => setFilter('absent')}
              >
                Gelmedi <span className={s.fCount}>{counts.absent}</span>
              </button>
              {counts.pending > 0 && (
                <button
                  type="button"
                  className={`${s.fChip} ${filter === 'pending' ? s.fChipOn : ''}`}
                  onClick={() => setFilter('pending')}
                >
                  İşaretsiz <span className={s.fCount}>{counts.pending}</span>
                </button>
              )}
              <button
                type="button"
                className={`${s.fChip} ${filter === 'unassigned' ? s.fChipOn : ''}`}
                onClick={() => setFilter('unassigned')}
              >
                Salonsuz <span className={s.fCount}>{counts.unassigned}</span>
              </button>
              {counts.locked > 0 && (
                <button
                  type="button"
                  className={`${s.fChip} ${filter === 'locked' ? s.fChipOn : ''}`}
                  onClick={() => setFilter('locked')}
                >
                  <Lock size={11} />
                  Kilitli <span className={s.fCount}>{counts.locked}</span>
                </button>
              )}
              {counts.stale > 0 && (
                <button
                  type="button"
                  className={`${s.fChip} ${filter === 'stale' ? s.fChipOn : s.fChipWarn}`}
                  onClick={() => setFilter('stale')}
                >
                  <AlertTriangle size={12} />
                  Yer değişti <span className={s.fCount}>{counts.stale}</span>
                </button>
              )}
              {counts.waFailed > 0 && (
                <button
                  type="button"
                  className={`${s.fChip} ${filter === 'wa_failed' ? s.fChipOn : s.fChipBad}`}
                  onClick={() => setFilter('wa_failed')}
                >
                  <AlertCircle size={12} />
                  İletilmedi <span className={s.fCount}>{counts.waFailed}</span>
                </button>
              )}
              {missing.length > 0 && (
                <button
                  type="button"
                  className={`${s.fChip} ${s.fChipWarn}`}
                  onClick={() => setDrawer(d => (d === 'missing' ? 'none' : 'missing'))}
                >
                  <AlertTriangle size={12} />
                  Eksik +{missing.length}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Satır İçi: Öğrenci Ekle Çekmecesi */}
      {drawer === 'add' && (
        <div className={s.drawerCard}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: 13.5 }}>Sınava öğrenci ekle</strong>
            <button type="button" className={w.btnGhostIcon} onClick={() => setDrawer('none')} aria-label="Kapat">
              <X size={15} />
            </button>
          </div>
          <div className={s.searchWrap} style={{ maxWidth: 'none' }}>
            <Search size={14} className={s.searchIcon} />
            <input
              className={s.searchInput}
              placeholder="Ad, soyad veya okul numarası yazın (en az 2 harf)…"
              value={addQ}
              onChange={e => {
                setAddQ(e.target.value);
                void runSearch(e.target.value, setAddHits);
              }}
              autoFocus
            />
          </div>
          {addHits.length > 0 && (
            <div className={s.hitList}>
              {addHits.map(hit => {
                const existing = hit.participant_id ? rows.find(r => r.id === hit.participant_id) : undefined;
                const lockedHere = existing ? isSeatLocked(existing) : false;
                return (
                  <div key={hit.id} className={s.hitRow}>
                    <div className={s.person}>
                      <WsAvatar src={resolveCoachPhotoUrl(hit.profil_foto)} name={hit.full_name} size={32} />
                      <div className={s.personText}>
                        <div className={s.personName}>{hit.full_name}</div>
                        <div className={s.personSub}>
                          {hit.sinif_seviyesi && <span>{hit.sinif_seviyesi}</span>}
                          {hit.on_list && hit.room_name ? (
                            <span className={`${s.hitBadge} ${lockedHere ? s.hitBadgeWarn : s.hitBadgeBlue}`}>
                              {lockedHere && <Lock size={9.5} />}
                              {hit.room_name}{hit.seat_no != null ? ` #${hit.seat_no}` : ''}{lockedHere ? ' · kilitli' : ''}
                            </span>
                          ) : hit.on_list ? (
                            <span className={`${s.hitBadge} ${s.hitBadgeGood}`}>Listede · salonsuz</span>
                          ) : hit.in_other_session && hit.other_session ? (
                            <span className={`${s.hitBadge} ${s.hitBadgeWarn}`}>
                              {hit.other_session.exam_session_name}
                              {hit.other_session.room_name ? ` · ${hit.other_session.room_name}${hit.other_session.seat_no != null ? ` #${hit.other_session.seat_no}` : ''}` : ''}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`${w.btnPrimary} ${w.btnSm}`}
                      disabled={busy === 'add' || Boolean(hit.on_list)}
                      onClick={() => addStudent(hit.id)}
                    >
                      <Plus size={13} />
                      {hit.on_list ? 'Eklendi' : hit.in_other_session ? 'Bu oturuma ekle' : 'Ekle'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Satır İçi: Eksik Öğrenciler Çekmecesi */}
      {drawer === 'missing' && (
        <div className={s.drawerCard}>
          <div className={s.missingHead}>
            <div className={s.missingTitleRow}>
              <span className={s.missingIconTile} aria-hidden>
                <AlertTriangle size={16} />
              </span>
              <div>
                <strong style={{ fontSize: 14 }}>Eksik öğrenciler ({missing.length})</strong>
                <div className={w.hint}>Kitle kuralına uyduğu halde bu sınavın listesinde bulunmayanlar.</div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`${w.btnPrimary} ${w.btnSm}`}
                disabled={busy === 'missing' || !shownMissing.length}
                onClick={() => addMissingStudents(missingPick.length ? missingPick : shownMissing.map(m => m.student_id))}
              >
                <Plus size={13} />
                {missingPick.length ? `Seçilenleri ekle (${missingPick.length})` : `Tümünü ekle (${shownMissing.length})`}
              </button>
              <button type="button" className={w.btnGhostIcon} onClick={() => setDrawer('none')} aria-label="Kapat">
                <X size={15} />
              </button>
            </div>
          </div>

          <div className={s.missingToolbar}>
            <label className={s.missingSelectAll}>
              <input
                type="checkbox"
                className={s.check}
                checked={shownMissing.length > 0 && shownMissing.every(m => missingPick.includes(m.student_id))}
                onChange={e => {
                  const visibleIds = shownMissing.map(m => m.student_id);
                  setMissingPick(prev =>
                    e.target.checked
                      ? [...new Set([...prev, ...visibleIds])]
                      : prev.filter(id => !visibleIds.includes(id)),
                  );
                }}
              />
              <span>Tümünü seç</span>
            </label>

            <div className={s.searchWrap}>
              <Search size={14} className={s.searchIcon} />
              <input
                className={s.searchInput}
                placeholder="Ad, no, sınıf veya paket ara…"
                value={missingQ}
                onChange={e => setMissingQ(e.target.value)}
              />
              {missingQ && (
                <button type="button" className={s.searchClear} onClick={() => setMissingQ('')} aria-label="Temizle">
                  <X size={13} />
                </button>
              )}
            </div>

            {sessions.length > 1 && (
              <div style={{ minWidth: 185 }}>
                <WsSelect
                  ariaLabel="Eklenecek oturum"
                  value={missingTargetSession}
                  options={[
                    { value: 'auto', label: 'Oturum: Otomatik grup' },
                    ...sessions.map(ss => ({ value: String(ss.id), label: `Oturum: ${ss.name}` })),
                  ]}
                  onChange={setMissingTargetSession}
                />
              </div>
            )}
          </div>

          {shownMissing.length === 0 ? (
            <div style={{ padding: '22px 12px', textAlign: 'center', color: 'var(--ws-muted)', fontSize: 13 }}>
              Aramayla eşleşen eksik öğrenci bulunamadı.
            </div>
          ) : (
            <div className={s.hitList}>
              {shownMissing.map(m => {
                const checked = missingPick.includes(m.student_id);
                return (
                  <div key={m.student_id} className={s.hitRow}>
                    <label className={s.person} style={{ cursor: 'pointer', flex: 1 }}>
                      <input
                        type="checkbox"
                        className={s.check}
                        checked={checked}
                        onChange={() =>
                          setMissingPick(prev =>
                            checked ? prev.filter(x => x !== m.student_id) : [...prev, m.student_id],
                          )
                        }
                      />
                      <WsAvatar src={resolveCoachPhotoUrl(m.profil_foto)} name={m.full_name} size={32} />
                      <div className={s.personText}>
                        <div className={s.personName}>{m.full_name}</div>
                        <div className={s.personSub}>
                          {m.okul_no && <span>#{m.okul_no}</span>}
                          {m.sinif && <span className={s.missingTag}>{m.sinif}</span>}
                          {!m.sinif && m.sinif_seviyesi && <span className={s.missingTag}>{m.sinif_seviyesi}</span>}
                          {m.deneme_paketi && <span className={`${s.missingTag} ${s.missingTagPkg}`}>{m.deneme_paketi}</span>}
                        </div>
                      </div>
                    </label>
                    <button
                      type="button"
                      className={`${w.btn} ${w.btnSm}`}
                      disabled={busy === 'missing'}
                      onClick={() => addMissingStudents([m.student_id])}
                    >
                      <Plus size={12} />
                      Ekle
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── GÖRÜNÜM 1: LİSTE ─────────────────────────────────────────────── */}
      {subView === 'liste' && (
        <>
          <section className={w.card} style={{ overflow: 'hidden' }}>
            <div className={s.listHead}>
              <input
                type="checkbox"
                className={s.check}
                checked={allChecked}
                onChange={() =>
                  setSelected(prev =>
                    allChecked ? prev.filter(id => !filteredIds.includes(id)) : [...new Set([...prev, ...filteredIds])],
                  )
                }
                aria-label="Tümünü seç"
              />
              <span>Öğrenci</span>
              <span>Salon &amp; Sıra</span>
              <span>Yoklama</span>
              <span style={{ textAlign: 'center' }} title="WhatsApp sınav bilgisi teslim durumu">Bildirim</span>
              <span style={{ textAlign: 'right' }}>İşlem</span>
            </div>

            {filtered.length === 0 ? (
              <div style={{ padding: '42px 18px', textAlign: 'center', color: 'var(--ws-muted)', fontSize: 13 }}>
                Bu filtrede öğrenci bulunamadı.
              </div>
            ) : (
              filtered.map(row => {
                const picked = selected.includes(row.id);
                return (
                  <div key={row.id} className={`${s.row} ${picked ? s.rowSelected : ''}`}>
                    <input
                      type="checkbox"
                      className={`${s.check} ${s.cellCheck}`}
                      checked={picked}
                      onChange={() =>
                        setSelected(prev => (picked ? prev.filter(x => x !== row.id) : [...prev, row.id]))
                      }
                      aria-label={`${row.full_name || 'Öğrenci'} seç`}
                    />

                    <div className={`${s.person} ${s.cellPerson}`}>
                      <WsAvatar src={resolveCoachPhotoUrl(row.profil_foto)} name={row.full_name} size={34} />
                      <div className={s.personText}>
                        <div className={s.personName}>{row.full_name}</div>
                        <div className={s.personSub}>
                          {row.okul_no && <span>#{row.okul_no}</span>}
                          {(row.sinif || row.program_label) && (
                            <span className={!row.sinif && row.program_label ? s.programChip : undefined}>
                              {row.sinif || row.program_label}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className={`${s.rowMeta} ${s.seatWrap} ${s.cellSeat}`}>
                      {pendingRoomChange?.participantId === row.id ? (
                        <div className={w.confirmBar}>
                          <span style={{ fontSize: 11.5, fontWeight: 600 }}>Kilitli sıra değişsin mi?</span>
                          <button
                            type="button"
                            className={w.confirmYes}
                            onClick={() => void commitAssignRoom(pendingRoomChange.participantId, pendingRoomChange.roomVal)}
                          >
                            Değiştir
                          </button>
                          <button type="button" className={w.confirmNo} onClick={() => setPendingRoomChange(null)}>
                            İptal
                          </button>
                        </div>
                      ) : (
                        <>
                          <div style={{ flex: '1 1 118px', minWidth: 108 }}>
                            <WsSelect
                              ariaLabel={`${row.full_name} salon`}
                              value={row.room_id ? String(row.room_id) : ''}
                              options={roomOptions}
                              onChange={val => assignRoom(row, val)}
                            />
                          </div>
                          {row.seat_no != null && (
                            <span className={`${w.chip} ${w.chipBlue}`}>
                              Sıra {row.seat_no}
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    <div className={`${s.rowMeta} ${s.cellAtt}`}>
                      <div className={s.attGroup}>
                        <button
                          type="button"
                          className={`${s.attBtn} ${row.attendance === 'present' ? s.attOk : ''}`}
                          disabled={locked}
                          onClick={() => patchAtt(row.id, row.attendance === 'present' ? '' : 'present')}
                        >
                          Geldi
                        </button>
                        <button
                          type="button"
                          className={`${s.attBtn} ${row.attendance === 'absent' ? s.attBad : ''}`}
                          disabled={locked}
                          onClick={() => patchAtt(row.id, row.attendance === 'absent' ? '' : 'absent')}
                        >
                          Gelmedi
                        </button>
                      </div>
                    </div>

                    <div className={`${s.rowMeta} ${s.waStatusCell} ${s.cellWa}`}>
                      <button
                        type="button"
                        className={`${s.waIconBtn} ${
                          row.seat_stale
                            ? s.waStale
                            : row.wa_status?.status === 'FAILED'
                              ? s.waFailed
                              : row.wa_status?.status === 'READ'
                                ? s.waRead
                                : row.wa_status?.status === 'DELIVERED'
                                  ? s.waDelivered
                                  : row.wa_status?.status === 'SENT'
                                    ? s.waSent
                                    : row.wa_status?.status === 'PENDING' || row.wa_status?.status === 'SENDING'
                                      ? s.waPending
                                      : ''
                        }`}
                        title={waTitle(row)}
                        aria-label={`${row.full_name} mesaj durumu: ${waTitle(row)}`}
                        disabled={busy === 'wa' || !canWrite}
                        onClick={() => void openWa('sinav.hatirlatma', [row.id])}
                      >
                        {row.seat_stale ? (
                          <AlertTriangle size={15} />
                        ) : row.wa_status?.status === 'FAILED' ? (
                          <AlertCircle size={15} />
                        ) : row.wa_status?.status === 'READ' ? (
                          <CheckCheck size={16} strokeWidth={2.3} />
                        ) : row.wa_status?.status === 'DELIVERED' ? (
                          <CheckCheck size={16} />
                        ) : row.wa_status?.status === 'SENT' ? (
                          <Check size={15} />
                        ) : row.wa_status?.status === 'PENDING' || row.wa_status?.status === 'SENDING' ? (
                          <Clock size={14} />
                        ) : row.notified_at ? (
                          <Check size={15} />
                        ) : (
                          <span className={s.waNone}>—</span>
                        )}
                        {!row.seat_stale && row.wa_status?.has_failed && row.wa_status.status !== 'FAILED' && (
                          <span className={s.waPartialDot} aria-hidden />
                        )}
                      </button>
                    </div>

                    <div className={`${s.rowActions} ${s.cellAct}`} style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      {confirmRemoveId === row.id ? (
                        <div className={w.confirmBar}>
                          <button type="button" className={w.confirmYes} onClick={() => removeParticipant(row.id)}>
                            Çıkar
                          </button>
                          <button type="button" className={w.confirmNo} onClick={() => setConfirmRemoveId(null)}>
                            İptal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className={w.btnGhostIcon}
                          disabled={locked}
                          aria-label={`${row.full_name || 'Öğrenci'} listeden çıkar`}
                          onClick={() => setConfirmRemoveId(row.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </section>

          {selected.length > 0 && (
            <div className={`${s.bulkBar} mobile-above-nav`}>
              <span style={{ fontSize: 13, fontWeight: 700 }}>{selected.length} öğrenci seçili</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <button
                  type="button"
                  className={`${w.btn} ${w.btnSm}`}
                  disabled={busy === 'bulk' || locked}
                  onClick={() => bulkAtt('present', selected)}
                >
                  <Check size={13} />
                  Geldi
                </button>
                {confirmBulkAbsent ? (
                  <div className={w.confirmBar}>
                    <button
                      type="button"
                      className={w.confirmYes}
                      disabled={busy === 'bulk' || locked}
                      onClick={() => bulkAtt('absent', selected)}
                    >
                      Gelmedi işaretle
                    </button>
                    <button type="button" className={w.confirmNo} onClick={() => setConfirmBulkAbsent(false)}>
                      İptal
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`${w.btnDanger} ${w.btnSm}`}
                    disabled={locked}
                    onClick={() => setConfirmBulkAbsent(true)}
                  >
                    Gelmedi
                  </button>
                )}
                <button type="button" className={`${w.btn} ${w.btnSm}`} disabled={!canWrite} onClick={() => openWa('sinav.yoklama')}>
                  <Send size={12} />
                  WA Yoklama
                </button>
                <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={() => setSelected([])}>
                  Temizle
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── GÖRÜNÜM 2: SALON & OTURMA ─────────────────────────────────────── */}
      {subView === 'salon' && (
        <>
          <section className={w.card}>
            <div className={w.cardBody} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>
                  Kapasite: {counts.all} / {counts.cap} öğrenci
                </div>
                <div className={s.capMetaRow}>
                  <span className={w.hint}>
                    {counts.unassigned > 0
                      ? `${counts.unassigned} öğrenci henüz bir salona yerleştirilmedi.`
                      : 'Tüm öğrenciler salonlara yerleştirildi.'}
                  </span>
                  {counts.locked > 0 && (
                    <span className={s.waMetaTag} title={counts.latestNotified ? `Son mesaj: ${counts.latestNotified}` : undefined}>
                      <Lock size={10} />
                      {counts.locked} kilitli{counts.latestNotified ? ` · Son WA ${counts.latestNotified}` : ''}
                    </span>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ width: 220 }}>
                  <WsSegmented
                    ariaLabel="Yerleştirme düzeni"
                    value={seatingMode}
                    options={SEATING_MODES}
                    onChange={setSeatingMode}
                  />
                </div>
                <button
                  type="button"
                  className={`${w.btn} ${w.btnSm}`}
                  disabled={locked}
                  onClick={() => {
                    setRoomDraft(roomsForView.map(r => ({ ...r, inactive_seats: [...(r.inactive_seats || [])] })));
                    setDrawer(d => (d === 'editRooms' ? 'none' : 'editRooms'));
                  }}
                >
                  Salonları düzenle
                </button>
                {counts.unassigned > 0 && (
                  <button
                    type="button"
                    className={`${w.btn} ${w.btnSm}`}
                    disabled={busy === 'seat' || locked}
                    onClick={() => runSeating(true)}
                  >
                    Boşlara yerleştir ({counts.unassigned})
                  </button>
                )}
                <button
                  type="button"
                  className={`${w.btnPrimary} ${w.btnSm}`}
                  disabled={busy === 'seat' || !roomsForView.length || locked}
                  onClick={() => setConfirmReseat(true)}
                >
                  <Shuffle size={13} />
                  Oturma planını kur
                </button>
              </div>
            </div>
          </section>

          {drawer === 'editRooms' && (
            <RoomEditorPanel
              roomDraft={roomDraft}
              onChangeDraft={setRoomDraft}
              salonlar={salonlar}
              onChangeSalonlar={setSalonlar}
              participantCount={counts.all}
              roomStats={roomStats}
              sessionName={activeSessionName}
              sessionId={sessionId}
              hasOtherSessions={sessions.length >= 2}
              seatingMode={seatingMode}
              busy={busy === 'rooms'}
              onSave={() => void saveRooms()}
              onClose={() => setDrawer('none')}
              onError={showErr}
              onNotice={showOk}
            />
          )}

          {counts.stale > 0 && (
            <div className={s.staleBanner} role="status">
              <div className={s.staleBannerText}>
                <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                <span>
                  {counts.stale} öğrencinin yeri son mesajdan sonra değişti. Yeni sıra bilgisini yeniden gönderin.
                </span>
              </div>
              <button
                type="button"
                className={`${w.btnPrimary} ${w.btnSm}`}
                disabled={busy === 'wa'}
                onClick={() => void openWa('sinav.hatirlatma', counts.staleIds)}
              >
                <Send size={13} />
                Yeri değişenlere mesaj gönder ({counts.stale})
              </button>
            </div>
          )}

          {roomBlocks.blocks.length === 0 ? (
            <div className={w.emptyBox}>
              Henüz salon tanımlanmamış. Yukarıdan <strong>Salonları düzenle</strong> ile salon ekleyin.
            </div>
          ) : (
            <>
              <div className={s.roomTools}>
                <div className={s.searchWrap} style={{ maxWidth: 320 }}>
                  <Search size={14} className={s.searchIcon} />
                  <input
                    ref={roomSearchRef}
                    className={s.searchInput}
                    placeholder="Salonda öğrenci veya sıra no ara… (/)"
                    value={roomSearch}
                    onChange={e => setRoomSearch(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && roomSearch.trim()) {
                        const hit = visible.find(x => x.room_id && matchesQuery(x, roomSearch));
                        if (hit) {
                          document.getElementById(`seat-card-${hit.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }
                      }
                    }}
                  />
                  {roomSearch && (
                    <button type="button" className={s.searchClear} onClick={() => setRoomSearch('')} aria-label="Temizle">
                      <X size={13} />
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <span className={w.hint} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <ArrowLeftRight size={13} />
                    Sürükle–bırak veya tıklayarak yer değiştirin / taşıyın
                  </span>
                  <button
                    type="button"
                    className={`${w.btn} ${w.btnSm}`}
                    onClick={() => setShowPassive(v => !v)}
                  >
                    {showPassive ? 'Pasif sıraları gizle' : 'Pasif sıraları göster'}
                  </button>
                </div>
              </div>

              {/* Yerleşmemiş / Boşa Çıkarma Havuzu (her zaman drop hedefi) */}
              {(roomBlocks.leftover.length > 0 || draggedId !== null || (swapPick && swapPick.room_id != null)) && (
                <div
                  className={`${s.unassignedPool} ${dropKey === 'pool' ? s.unassignedPoolOver : ''}`}
                  onDragOver={e => {
                    e.preventDefault();
                    if (dropKey !== 'pool') setDropKey('pool');
                  }}
                  onDragLeave={() => {
                    if (dropKey === 'pool') setDropKey(null);
                  }}
                  onDrop={e => {
                    e.preventDefault();
                    handleDropOnPool();
                  }}
                >
                  <div className={s.poolHead}>
                    <span className={s.poolTitle}>
                      <Users size={14} style={{ color: 'var(--ws-primary)' }} />
                      Salonsuz / Bekleyen Havuz ({roomBlocks.leftover.length})
                    </span>
                    <span className={w.hint}>
                      {draggedId !== null || (swapPick && swapPick.room_id != null)
                        ? 'Öğrenciyi boşa çıkarmak için buraya bırakın'
                        : 'Buradan tutup herhangi bir boş sıraya sürükleyin'}
                    </span>
                  </div>
                  {roomBlocks.leftover.length > 0 && (
                    <div className={s.poolChips}>
                      {roomBlocks.leftover.map(st => (
                        <button
                          key={st.id}
                          type="button"
                          draggable
                          onDragStart={e => {
                            setDraggedId(st.id);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', String(st.id));
                          }}
                          onDragEnd={() => {
                            setDraggedId(null);
                            setDropKey(null);
                          }}
                          onClick={() => setSwapPick(prev => (prev?.id === st.id ? null : st))}
                          className={`${s.poolChip} ${swapPick?.id === st.id ? s.poolChipSelected : ''}`}
                        >
                          <WsAvatar src={resolveCoachPhotoUrl(st.profil_foto)} name={st.full_name} size={22} />
                          <span>{st.full_name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className={`${s.roomGrid} ${roomBlocks.blocks.length === 1 ? s.roomGridSingle : ''}`}>
                {roomBlocks.blocks.map(({ room, filled, capacity, seats }) => {
                  const pct = capacity > 0 ? Math.min(100, Math.round((filled / capacity) * 100)) : 0;
                  const ringCirc = 2 * Math.PI * 17;
                  const ringOffset = ringCirc * (1 - pct / 100);
                  const emptyCount = Math.max(0, capacity - filled);
                  const passiveCount = seats.filter(sc => sc.passive).length;
                  const roomStale = seats.filter(sc => sc.student?.seat_stale).length;
                  const roomLocked = seats.filter(sc => sc.student && isSeatLocked(sc.student)).length;
                  const shownSeats = showPassive ? seats : seats.filter(sc => !sc.passive);
                  const hasSearch = roomSearch.trim().length > 0;
                  return (
                    <div key={room.id} className={s.roomCard}>
                      <div className={s.roomHead}>
                        <div className={s.roomIdentity}>
                          <span className={s.roomIconTile} aria-hidden>
                            <Armchair size={19} />
                          </span>
                          <div className={s.roomTitleBlock}>
                            <span className={s.roomName}>{room.name}</span>
                            <div className={s.roomSubMeta}>
                              <span>{emptyCount > 0 ? `${emptyCount} boş sıra` : 'Tamamı dolu'}</span>
                              {passiveCount > 0 && (
                                <>
                                  <span className={s.roomMetaDot} aria-hidden />
                                  <button
                                    type="button"
                                    className={s.roomMetaToggle}
                                    onClick={() => setShowPassive(v => !v)}
                                  >
                                    {showPassive ? `${passiveCount} pasif gizle` : `${passiveCount} pasif gizli`}
                                  </button>
                                </>
                              )}
                              {roomStale > 0 && (
                                <span className={`${s.roomMetaPill} ${s.roomMetaPillWarn}`}>
                                  <AlertTriangle size={10} />
                                  {roomStale} yer değişti
                                </span>
                              )}
                              {roomLocked > 0 && (
                                <span className={s.roomMetaPill}>
                                  <Lock size={9.5} />
                                  {roomLocked} kilitli
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className={s.roomStatsRight}>
                          <div className={s.roomKpiText}>
                            <span className={s.roomKpiNum}>
                              {filled}
                              <span className={s.roomKpiCap}> / {capacity}</span>
                            </span>
                            <span className={s.roomKpiLabel}>dolu sıra</span>
                          </div>
                          <div className={s.roomRingWrap} aria-label={`Doluluk oranı yüzde ${pct}`}>
                            <svg className={s.roomRingSvg} viewBox="0 0 44 44">
                              <circle className={s.roomRingTrack} cx={22} cy={22} r={17} />
                              <circle
                                className={`${s.roomRingFill} ${filled > capacity ? s.roomRingFillWarn : pct === 100 ? s.roomRingFillGood : ''}`}
                                cx={22}
                                cy={22}
                                r={17}
                                strokeDasharray={ringCirc}
                                strokeDashoffset={ringOffset}
                              />
                            </svg>
                            <span className={s.roomRingLabel}>%{pct}</span>
                          </div>
                          <button
                            type="button"
                            className={s.roomMoreBtn}
                            aria-label={`${room.name} salon işlemleri`}
                            title="Salon işlemleri"
                            onClick={e => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setCtxMenu({ kind: 'room', x: rect.left, y: rect.bottom + 6, room });
                            }}
                          >
                            <MoreVertical size={15} />
                          </button>
                        </div>
                      </div>

                      <div className={s.boardBar}>Tahta / Ön Sıra</div>

                      <div className={s.seatGrid}>
                        {shownSeats.map(sc => {
                          if (sc.passive) {
                            return (
                              <div key={sc.num} className={`${s.seatCard} ${s.seatCardPassive}`}>
                                <div className={s.seatBody}>
                                  <span className={s.seatMeta}>Pasif sıra</span>
                                </div>
                                <span className={s.seatBadge} style={{ background: 'transparent', color: 'var(--ws-muted)' }}>
                                  #{sc.num}
                                </span>
                              </div>
                            );
                          }
                          if (!sc.student) {
                            const emptyKey = `empty-${room.id}-${sc.num}`;
                            return (
                              <button
                                key={sc.num}
                                type="button"
                                className={`${s.seatCard} ${s.seatCardEmpty} ${hasSearch ? s.seatCardDim : ''} ${dropKey === emptyKey ? s.seatCardDropOver : ''}`}
                                disabled={busy === 'swap'}
                                onDragOver={e => {
                                  e.preventDefault();
                                  if (dropKey !== emptyKey) setDropKey(emptyKey);
                                }}
                                onDragLeave={() => {
                                  if (dropKey === emptyKey) setDropKey(null);
                                }}
                                onDrop={e => {
                                  e.preventDefault();
                                  handleDropOnEmpty(room.id, sc.num, room.name);
                                }}
                                onClick={() => {
                                  if (swapPick) {
                                    void movePickedToEmpty(swapPick, room.id, sc.num, room.name);
                                  } else {
                                    setSeatTarget({ roomId: room.id, seatNo: sc.num, roomName: room.name });
                                    setSeatQ('');
                                    setSeatHits([]);
                                  }
                                }}
                                onContextMenu={e => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setCtxMenu({ kind: 'empty', x: e.clientX, y: e.clientY, roomId: room.id, seatNo: sc.num, roomName: room.name });
                                }}
                              >
                                <span className={s.seatMeta} style={{ fontWeight: 600 }}>
                                  {swapPick || dropKey === emptyKey ? 'Buraya taşı' : '+ Boş sıra'}
                                </span>
                                <span className={s.seatBadge}>#{sc.num}</span>
                              </button>
                            );
                          }
                          const st = sc.student;
                          const isSelected = swapPick?.id === st.id;
                          const isDragging = draggedId === st.id;
                          const isDropOver = dropKey === `stu-${st.id}` && draggedId !== st.id;
                          const isMatch = hasSearch && matchesQuery(st, roomSearch);
                          const stLocked = isSeatLocked(st);
                          return (
                            <div key={sc.num} id={`seat-card-${st.id}`} className={s.seatCardOuter}>
                              <button
                                type="button"
                                disabled={busy === 'swap'}
                                draggable={!stLocked}
                                onDragStart={e => {
                                  if (stLocked) {
                                    e.preventDefault();
                                    return;
                                  }
                                  setDraggedId(st.id);
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', String(st.id));
                                }}
                                onDragEnd={() => {
                                  setDraggedId(null);
                                  setDropKey(null);
                                }}
                                onDragOver={e => {
                                  if (draggedId && draggedId !== st.id) {
                                    e.preventDefault();
                                    const key = `stu-${st.id}`;
                                    if (dropKey !== key) setDropKey(key);
                                  }
                                }}
                                onDragLeave={() => {
                                  if (dropKey === `stu-${st.id}`) setDropKey(null);
                                }}
                                onDrop={e => {
                                  e.preventDefault();
                                  handleDropOnStudent(st);
                                }}
                                onClick={() => handleSeatClick(st)}
                                onContextMenu={e => openStudentMenu(e, st)}
                                title={
                                  st.seat_stale
                                    ? `${st.full_name} — yeri değişti (Eski #${st.notified_seat_no ?? '?'}, mesaj: ${fmtNotifyShort(st.notified_at) || '—'}) · sürükleyin veya sağ tıklayın`
                                    : stLocked
                                      ? `${st.full_name} — mesaj gönderildi (${fmtNotifyShort(st.notified_at) || 'kilitli'}) · sağ tıklayın`
                                      : `${st.full_name} — sürükleyin, tıklayın veya sağ tıklayın`
                                }
                                className={`${s.seatCard} ${isSelected ? s.seatCardSelected : ''} ${st.seat_stale ? s.seatCardStale : stLocked ? s.seatCardLocked : ''} ${hasSearch && !isMatch ? s.seatCardDim : ''} ${isMatch ? s.seatCardMatch : ''} ${isDragging ? s.seatCardDragging : ''} ${isDropOver ? s.seatCardDropOver : ''}`}
                                style={!stLocked ? { cursor: 'grab' } : undefined}
                              >
                                <WsAvatar src={resolveCoachPhotoUrl(st.profil_foto)} name={st.full_name} size={32} />
                                <div className={s.seatBody}>
                                  <div className={s.seatTopLine}>
                                    <span className={s.seatName}>{st.full_name}</span>
                                    <span className={s.seatBadge}>#{sc.num}</span>
                                  </div>
                                  <div className={s.seatMeta} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                    {st.seat_stale ? (
                                      <span style={{ color: 'var(--ws-warn-text)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                        <AlertTriangle size={10} style={{ flexShrink: 0 }} />
                                        Yer değişti{st.notified_seat_no ? ` · Eski #${st.notified_seat_no}` : ''}
                                      </span>
                                    ) : (
                                      <>
                                        {st.seat_locked && (
                                          <Lock size={10} style={{ color: 'var(--ws-warn-text)', flexShrink: 0 }} />
                                        )}
                                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                          {st.sinif || st.program_label || (st.okul_no ? `#${st.okul_no}` : 'Sınıfsız')}
                                        </span>
                                        {st.notified_at && (
                                          <span style={{ marginLeft: 'auto', opacity: 0.8, fontSize: 10, whiteSpace: 'nowrap', flexShrink: 0 }}>
                                            {fmtNotifyShort(st.notified_at, false)}
                                          </span>
                                        )}
                                      </>
                                    )}
                                  </div>
                                </div>
                              </button>
                              <button
                                type="button"
                                className={s.seatMoreBtn}
                                aria-label={`${st.full_name} işlemler`}
                                title="Hızlı işlemler"
                                onClick={e => {
                                  e.stopPropagation();
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  setCtxConfirmRemove(false);
                                  setCtxMenu({ kind: 'student', x: rect.left, y: rect.bottom + 4, student: st });
                                }}
                              >
                                <MoreVertical size={12} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {(swapPick || pendingLockedSwap) && (
                <div className={`${s.swapBar} mobile-above-nav`} role="region" aria-label="Sıra değiştirme çubuğu">
                  {pendingLockedSwap ? (
                    <>
                      <span style={{ fontSize: 13, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 7, color: 'var(--ws-warn-text)' }}>
                        <Lock size={14} />
                        Mesaj gönderilmiş öğrenci yeri değişecek: {pendingLockedSwap.first.full_name} ↔ {pendingLockedSwap.second.full_name}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className={`${w.btnPrimary} ${w.btnSm}`}
                          disabled={busy === 'swap'}
                          onClick={() => performSwap(pendingLockedSwap.first, pendingLockedSwap.second, true)}
                        >
                          Yine de değiştir
                        </button>
                        <button
                          type="button"
                          className={`${w.btn} ${w.btnSm}`}
                          onClick={() => setPendingLockedSwap(null)}
                        >
                          İptal
                        </button>
                      </div>
                    </>
                  ) : swapPick ? (
                    <>
                      <span style={{ fontSize: 13, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <ArrowLeftRight size={15} style={{ color: 'var(--ws-primary)' }} />
                        <span>
                          <strong>{swapPick.full_name}</strong> seçili — yer değiştirmek için başka bir öğrenciye veya boş sıraya tıklayın
                        </span>
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {swapPick.room_id != null && !isSeatLocked(swapPick) && (
                          <button
                            type="button"
                            className={`${w.btnDanger} ${w.btnSm}`}
                            disabled={busy === 'swap'}
                            onClick={() => unassignStudent(swapPick)}
                          >
                            Boşa çıkar
                          </button>
                        )}
                        <button
                          type="button"
                          className={`${w.btn} ${w.btnSm}`}
                          onClick={() => setSwapPick(null)}
                        >
                          İptal
                        </button>
                      </div>
                    </>
                  ) : null}
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* ── GÖRÜNÜM 3: HIZLI YOKLAMA ─────────────────────────────────────── */}
      {subView === 'yoklama' && (
        <ExamYoklamaScreen
          title={exam.name}
          subtitle={sessions.length > 1 ? sessions.find(ss => ss.id === sessionId)?.name || 'Bu oturum' : 'Sınav Yoklaması'}
          groups={roomBlocks.blocks.map(b => ({
            name: b.room.name,
            rows: b.seats.flatMap(sc => (sc.student ? [sc.student] : [])).concat(b.extras),
          })).concat(roomBlocks.leftover.length ? [{ name: 'Salon atanmadı', rows: roomBlocks.leftover }] : []).filter(g => g.rows.length > 0)}
          sessions={sessions}
          activeSessionId={sessionId}
          onSelectSession={sid => {
            setSessionId(sid);
            setSelected([]);
          }}
          focusId={null}
          paused={waOpen}
          onClose={() => setSubView('liste')}
          onMark={patchAtt}
          onAllPresent={() => { void bulkAtt('present', visible.map(r => r.id)); }}
          onAllAbsent={() => { void bulkAtt('absent', visible.map(r => r.id)); }}
          marking={busy === 'bulk'}
          onNotify={() => { void openWa('sinav.yoklama'); }}
        />
      )}

      {/* Akıllı Oturma Planı Yeniden Kurulum Modalı */}
      {confirmReseat && typeof document !== 'undefined' && createPortal(
        <div
          className={s.modalBackdrop}
          onClick={e => { if (e.target === e.currentTarget) setConfirmReseat(false); }}
        >
          <div className={s.modalCard} role="dialog" aria-modal="true" aria-label="Oturma planını yeniden kur">
            <div className={s.modalHead}>
              <span className={s.modalTitle}>
                Oturma planını yeniden kur ({SEATING_MODES.find(m => m.value === seatingMode)?.label})
              </span>
              <button type="button" className={w.btnGhostIcon} onClick={() => setConfirmReseat(false)} aria-label="Kapat">
                <X size={15} />
              </button>
            </div>
            <div className={s.modalBody}>
              {counts.locked > 0 ? (
                <>
                  <div className={s.reseatAlert}>
                    <Lock size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                    <div>
                      <strong>
                        {counts.locked} / {counts.all} öğrenciye WhatsApp sınav bilgisi gönderilmiş (kilitli).
                      </strong>
                      {counts.latestNotified && (
                        <div style={{ marginTop: 2, opacity: 0.9 }}>
                          Son mesaj gönderimi: <strong>{counts.latestNotified}</strong>
                        </div>
                      )}
                      <div style={{ marginTop: 4 }}>
                        Tümünü yeniden kurarsanız mesaj geçmişi korunur; yeri değişenler otomatik{' '}
                        <strong>Yer değişti</strong> olarak işaretlenir ve tek tıkla yeniden mesaj gönderebilirsiniz.
                      </div>
                    </div>
                  </div>
                  <div className={s.reseatOptions}>
                    <button
                      type="button"
                      className={s.reseatOption}
                      disabled={busy === 'seat' || counts.unlocked === 0}
                      onClick={() => void runSeating(false, false)}
                    >
                      <Lock size={16} style={{ color: 'var(--ws-primary)', flexShrink: 0, marginTop: 2 }} />
                      <span className={s.reseatOptionBody}>
                        <span className={s.reseatOptionTitle}>
                          Sadece kilitsizleri dağıt ({counts.unlocked})
                        </span>
                        <span className={s.reseatOptionDesc}>
                          {counts.unlocked === 0
                            ? 'Bu oturumdaki tüm öğrenciler kilitli. Dağıtılacak kilitsiz öğrenci yok.'
                            : 'Mesaj gönderilen öğrencilerin yerleri sabit kalır; kalanlar boş sıralara dağıtılır.'}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`${s.reseatOption} ${s.reseatOptionWarn}`}
                      disabled={busy === 'seat'}
                      onClick={() => void runSeating(false, true)}
                    >
                      <Unlock size={16} style={{ color: 'var(--ws-warn-text)', flexShrink: 0, marginTop: 2 }} />
                      <span className={s.reseatOptionBody}>
                        <span className={s.reseatOptionTitle}>
                          Tümünü yeniden kur (kilitleri aç)
                        </span>
                        <span className={s.reseatOptionDesc}>
                          {counts.all} öğrencinin tamamı baştan dağıtılır. Eski sıra ve mesaj tarihleri korunur; yeri değişenlere tekrar mesaj atmanız gerekir.
                        </span>
                      </span>
                    </button>
                  </div>
                </>
              ) : (
                <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: 'var(--ws-text)' }}>
                  Bu oturumdaki <strong>{counts.all} öğrenci</strong>{' '}
                  <strong>{SEATING_MODES.find(m => m.value === seatingMode)?.label}</strong> düzeninde yeniden yerleştirilecek.
                  Henüz kimseye sınav bilgisi mesajı gönderilmediği için kilitli sıra bulunmuyor.
                </p>
              )}
            </div>
            <div className={s.modalFoot}>
              <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={() => setConfirmReseat(false)}>
                İptal
              </button>
              {counts.locked === 0 && (
                <button
                  type="button"
                  className={`${w.btnPrimary} ${w.btnSm}`}
                  disabled={busy === 'seat'}
                  onClick={() => void runSeating(false, false)}
                >
                  <Shuffle size={13} />
                  Oturma planını kur
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Ortalanmış Boş Sıra Öğrenci Yerleştirme Modalı (sayfa zıplaması yok!) */}
      {seatTarget && typeof document !== 'undefined' && createPortal(
        <div
          className={s.modalBackdrop}
          onClick={e => { if (e.target === e.currentTarget) setSeatTarget(null); }}
        >
          <div className={s.modalCard} role="dialog" aria-modal="true" aria-label="Sıraya öğrenci yerleştir">
            <div className={s.modalHead}>
              <span className={s.modalTitle}>
                {seatTarget.roomName} · #{seatTarget.seatNo} sırasına yerleştir
              </span>
              <button type="button" className={w.btnGhostIcon} onClick={() => setSeatTarget(null)} aria-label="Kapat">
                <X size={15} />
              </button>
            </div>
            <div className={s.modalBody}>
              <div className={s.modalSearch}>
                <Search size={15} className={s.searchIcon} />
                <input
                  className={s.modalSearchInput}
                  placeholder="Öğrenci adı veya numarası ara…"
                  value={seatQ}
                  onChange={e => {
                    setSeatQ(e.target.value);
                    void runSearch(e.target.value, setSeatHits);
                  }}
                  autoFocus
                />
              </div>

              {seatQ.trim().length >= 2 ? (
                seatHits.length === 0 ? (
                  <p className={w.hint}>Eşleşen öğrenci bulunamadı.</p>
                ) : (
                  <div className={s.hitList}>
                    {seatHits.map(hit => {
                      const existing = hit.participant_id ? rows.find(r => r.id === hit.participant_id) : undefined;
                      const isSeatedHere = Boolean(hit.on_list && hit.room_name && hit.seat_no != null);
                      const lockedHere = Boolean(isSeatedHere && existing && isSeatLocked(existing));
                      const staleHere = Boolean(isSeatedHere && existing?.seat_stale);
                      const isOtherSession = Boolean(hit.in_other_session && hit.other_session);
                      const isUnassignedHere = Boolean(hit.on_list && !isSeatedHere);

                      return (
                        <div key={hit.id} className={s.hitRow}>
                          <div className={s.person}>
                            <WsAvatar src={resolveCoachPhotoUrl(hit.profil_foto)} name={hit.full_name} size={30} />
                            <div className={s.personText}>
                              <div className={s.personName}>{hit.full_name}</div>
                              <div className={s.personSub}>
                                {hit.sinif_seviyesi && <span>{hit.sinif_seviyesi}</span>}
                                {isSeatedHere ? (
                                  <span className={`${s.hitBadge} ${lockedHere || staleHere ? s.hitBadgeWarn : s.hitBadgeBlue}`}>
                                    {lockedHere ? <Lock size={9.5} /> : staleHere ? <AlertTriangle size={9.5} /> : null}
                                    {hit.room_name} #{hit.seat_no}
                                    {lockedHere ? ' · Kilitli' : staleHere ? ' · Yer değişti' : ' · Yerleştirildi'}
                                  </span>
                                ) : isOtherSession && hit.other_session ? (
                                  <span className={`${s.hitBadge} ${s.hitBadgeWarn}`}>
                                    {hit.other_session.exam_session_name}
                                    {hit.other_session.room_name
                                      ? ` · ${hit.other_session.room_name}${hit.other_session.seat_no != null ? ` #${hit.other_session.seat_no}` : ''}`
                                      : ' · Salonsuz'}
                                  </span>
                                ) : isUnassignedHere ? (
                                  <span className={`${s.hitBadge} ${s.hitBadgeGood}`}>Listede · Salonsuz</span>
                                ) : null}
                              </div>
                            </div>
                          </div>

                          {lockedHere ? (
                            <button type="button" className={`${w.btn} ${w.btnSm}`} disabled>
                              <Lock size={12} />
                              Yerleştirildi
                            </button>
                          ) : isSeatedHere && existing ? (
                            <button
                              type="button"
                              className={`${w.btn} ${w.btnSm}`}
                              disabled={busy === 'swap'}
                              onClick={async () => {
                                await movePickedToEmpty(existing, seatTarget.roomId, seatTarget.seatNo, seatTarget.roomName);
                                setSeatTarget(null);
                              }}
                            >
                              <ArrowLeftRight size={12} />
                              Buraya taşı
                            </button>
                          ) : isUnassignedHere && existing ? (
                            <button
                              type="button"
                              className={`${w.btnPrimary} ${w.btnSm}`}
                              disabled={busy === 'swap'}
                              onClick={async () => {
                                await movePickedToEmpty(existing, seatTarget.roomId, seatTarget.seatNo, seatTarget.roomName);
                                setSeatTarget(null);
                              }}
                            >
                              Oturt
                            </button>
                          ) : isOtherSession && hit.other_session ? (
                            <button
                              type="button"
                              className={`${w.btnPrimary} ${w.btnSm}`}
                              disabled={busy === 'swap'}
                              onClick={() =>
                                void moveOtherSessionToSeat(
                                  hit.other_session!.participant_id,
                                  hit.full_name,
                                  sessionId,
                                  seatTarget.roomId,
                                  seatTarget.seatNo,
                                  seatTarget.roomName,
                                )
                              }
                            >
                              Bu oturuma taşı
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={`${w.btnPrimary} ${w.btnSm}`}
                              disabled={busy === 'add'}
                              onClick={() => addStudent(hit.id, { room_id: seatTarget.roomId, seat_no: seatTarget.seatNo })}
                            >
                              Ekle ve oturt
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              ) : roomBlocks.leftover.length > 0 ? (
                <>
                  <span className={s.modalSectionLabel}>Salonsuz öğrenciler ({roomBlocks.leftover.length})</span>
                  <div className={s.hitList}>
                    {roomBlocks.leftover.map(st => (
                      <div key={st.id} className={s.hitRow}>
                        <div className={s.person}>
                          <WsAvatar src={resolveCoachPhotoUrl(st.profil_foto)} name={st.full_name} size={30} />
                          <div className={s.personText}>
                            <div className={s.personName}>{st.full_name}</div>
                            <div className={s.personSub}>
                              {st.okul_no && <span>#{st.okul_no}</span>}
                              {st.sinif && <span>{st.sinif}</span>}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`${w.btnPrimary} ${w.btnSm}`}
                          disabled={busy === 'swap'}
                          onClick={async () => {
                            await movePickedToEmpty(st, seatTarget.roomId, seatTarget.seatNo, seatTarget.roomName);
                            setSeatTarget(null);
                          }}
                        >
                          Oturt
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className={w.hint}>
                  Salonsuz bekleyen öğrenci yok. Yukarıdan ad/numara yazarak sınava yeni öğrenci ekleyip doğrudan #{seatTarget.seatNo} sırasına oturtabilirsiniz.
                </p>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Sağ Tık & ⋯ Hızlı İşlem Menüsü (Öğrenci / Boş sıra / Salon) */}
      {ctxMenu?.kind === 'student' && (() => {
        const st = ctxMenu.student;
        const stLocked = isSeatLocked(st);
        const otherSessions = sessions.filter(ss => ss.id !== st.exam_session_id);
        return (
          <SeatActionMenu x={ctxMenu.x} y={ctxMenu.y} onClose={() => { setCtxMenu(null); setCtxConfirmRemove(false); }}>
            <div className={ms.header}>
              <span className={ms.title}>{st.full_name}</span>
              <span className={ms.subtitle}>
                <span>{st.room_name ? `${st.room_name} #${st.seat_no}` : 'Salonsuz'}</span>
                {st.seat_stale ? (
                  <span className={ms.badgeStale}>
                    <AlertTriangle size={9.5} />
                    Eski #{st.notified_seat_no ?? '?'} → #{st.seat_no ?? '?'}
                  </span>
                ) : st.notified_at ? (
                  <span className={ms.badgeWa}>
                    <Lock size={9} />
                    WA · {fmtNotifyShort(st.notified_at)}
                  </span>
                ) : null}
              </span>
            </div>

            <button
              type="button"
              className={`${ms.item} ${st.seat_stale ? ms.itemWarn : ms.itemPrimary}`}
              disabled={busy === 'wa'}
              onClick={() => {
                setCtxMenu(null);
                void openWa('sinav.hatirlatma', [st.id]);
              }}
            >
              <Send size={13.5} />
              {st.seat_stale ? 'Yeni sıra bilgisini gönder' : 'WA sınav bilgisi gönder'}
            </button>

            <span className={ms.sectionLabel}>Yoklama</span>
            <div className={ms.attRow}>
              <button
                type="button"
                className={`${ms.attPill} ${st.attendance === 'present' ? ms.attPillOk : ''}`}
                onClick={() => {
                  void patchAtt(st.id, st.attendance === 'present' ? '' : 'present');
                  setCtxMenu(null);
                }}
              >
                <Check size={12} />
                Geldi
              </button>
              <button
                type="button"
                className={`${ms.attPill} ${st.attendance === 'absent' ? ms.attPillBad : ''}`}
                onClick={() => {
                  void patchAtt(st.id, st.attendance === 'absent' ? '' : 'absent');
                  setCtxMenu(null);
                }}
              >
                <X size={12} />
                Gelmedi
              </button>
            </div>

            <div className={ms.sep} />

            <button
              type="button"
              className={ms.item}
              onClick={() => {
                setSwapPick(st);
                setCtxMenu(null);
              }}
            >
              <ArrowLeftRight size={13.5} />
              {stLocked ? 'Yer değiştir (onaylı)' : 'Yer değiştir'}
            </button>

            {st.room_id != null && !stLocked && (
              <button
                type="button"
                className={ms.item}
                onClick={() => {
                  setCtxMenu(null);
                  void unassignStudent(st);
                }}
              >
                <Users size={13.5} />
                Boşa çıkar (havuza al)
              </button>
            )}

            <button
              type="button"
              className={ms.item}
              onClick={() => {
                setCtxMenu(null);
                setOptikOverride({ ids: [st.id], label: st.full_name });
                setOptikOpen(true);
              }}
            >
              <Printer size={13.5} />
              Tekli optik yazdır
            </button>

            {otherSessions.length > 0 && (
              <>
                <div className={ms.sep} />
                <span className={ms.sectionLabel}>Oturuma taşı</span>
                {otherSessions.map(ss => (
                  <button
                    key={ss.id}
                    type="button"
                    className={ms.item}
                    onClick={() => {
                      setCtxMenu(null);
                      void moveToSession(st, ss.id, ss.name);
                    }}
                  >
                    <ArrowLeftRight size={13.5} />
                    {ss.name}
                  </button>
                ))}
              </>
            )}

            <div className={ms.sep} />

            {ctxConfirmRemove ? (
              <div className={ms.confirmBox}>
                <span>Sınavdan çıkarılsın mı?</span>
                <div className={ms.confirmBtns}>
                  <button
                    type="button"
                    className={ms.confirmYes}
                    onClick={() => {
                      setCtxMenu(null);
                      setCtxConfirmRemove(false);
                      void removeParticipant(st.id);
                    }}
                  >
                    Çıkar
                  </button>
                  <button type="button" className={ms.confirmNo} onClick={() => setCtxConfirmRemove(false)}>
                    İptal
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className={`${ms.item} ${ms.itemDanger}`}
                onClick={() => setCtxConfirmRemove(true)}
              >
                <Trash2 size={13.5} />
                Sınavdan çıkar
              </button>
            )}
          </SeatActionMenu>
        );
      })()}

      {ctxMenu?.kind === 'empty' && (
        <SeatActionMenu x={ctxMenu.x} y={ctxMenu.y} onClose={() => setCtxMenu(null)}>
          <div className={ms.header}>
            <span className={ms.title}>{ctxMenu.roomName} · #{ctxMenu.seatNo}</span>
            <span className={ms.subtitle}>Boş sıra</span>
          </div>
          <button
            type="button"
            className={`${ms.item} ${ms.itemPrimary}`}
            onClick={() => {
              const { roomId, seatNo, roomName } = ctxMenu;
              setCtxMenu(null);
              setSeatTarget({ roomId, seatNo, roomName });
              setSeatQ('');
              setSeatHits([]);
            }}
          >
            <UserPlus size={13.5} />
            Buraya öğrenci yerleştir
          </button>
          <button
            type="button"
            className={ms.item}
            disabled={busy === 'rooms'}
            onClick={() => {
              const { roomId, seatNo, roomName } = ctxMenu;
              setCtxMenu(null);
              void passivateSeat(roomId, seatNo, roomName);
            }}
          >
            <Ban size={13.5} />
            Bu sırayı pasifleştir
          </button>
        </SeatActionMenu>
      )}

      {ctxMenu?.kind === 'room' && (() => {
        const rm = ctxMenu.room;
        const roomRows = visible.filter(r => r.room_id === rm.id);
        const roomIds = roomRows.map(r => r.id);
        return (
          <SeatActionMenu x={ctxMenu.x} y={ctxMenu.y} onClose={() => setCtxMenu(null)}>
            <div className={ms.header}>
              <span className={ms.title}>{rm.name}</span>
              <span className={ms.subtitle}>{roomIds.length} öğrenci bu salonda</span>
            </div>
            <button
              type="button"
              className={`${ms.item} ${ms.itemPrimary}`}
              disabled={!roomIds.length || busy === 'wa'}
              onClick={() => {
                setCtxMenu(null);
                void openWa('sinav.hatirlatma', roomIds);
              }}
            >
              <Send size={13.5} />
              Bu salona WA bilgisi gönder
            </button>
            <button
              type="button"
              className={ms.item}
              disabled={!roomIds.length}
              onClick={() => {
                setCtxMenu(null);
                setOptikOverride({ ids: roomIds, label: `${rm.name} (${roomIds.length} öğrenci)` });
                setOptikOpen(true);
              }}
            >
              <Printer size={13.5} />
              Bu salonun optiklerini yazdır
            </button>
            <button
              type="button"
              className={ms.item}
              disabled={!roomIds.length}
              onClick={() => {
                setCtxMenu(null);
                setExportOverride({ rows: roomRows, label: rm.name });
                setExportOpen(true);
              }}
            >
              <Download size={13.5} />
              Bu salonu dışa aktar
            </button>
          </SeatActionMenu>
        );
      })()}

      {/* Modallar */}
      {exportOpen && (
        <RosterExportModal
          exam={exam}
          rows={exportOverride ? exportOverride.rows : exportRows}
          rooms={roomsForView}
          scopeLabel={exportOverride ? exportOverride.label : selected.length ? 'Seçilen' : ''}
          onClose={() => { setExportOpen(false); setExportOverride(null); }}
        />
      )}
      {optikOpen && (
        <OptikYazdirModal
          examId={exam.id}
          participantIds={optikOverride ? optikOverride.ids : selected.length ? selected : visible.map(r => r.id)}
          selectionLabel={optikOverride ? optikOverride.label : selected.length ? `Seçilen ${selected.length} öğrenci` : `Listedeki ${visible.length} öğrenci`}
          onClose={() => { setOptikOpen(false); setOptikOverride(null); }}
        />
      )}
      {waOpen && waPreview && (
        <SinavRosterNotifyModal
          examId={exam.id}
          examName={exam.name}
          eventKey={waEvent}
          preview={waPreview}
          onClose={() => setWaOpen(false)}
          onSent={() => {
            void load(true);
          }}
        />
      )}
    </div>
  );
}
