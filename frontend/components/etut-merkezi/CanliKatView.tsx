'use client';

/**
 * Etüt Merkezi · Canlı Kat Planı & Akış (Spatial Live Floor Command)
 * Tablo/KPI kalıbından tamamen bağımsız, canlı kat haritası + bağlamsal aksiyon rayı.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import AppDatePicker from '@/components/ui/AppDatePicker';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import ProfilFotoUpload from '@/app/ogrenciler/[id]/components/ProfilFotoUpload';
import { formatPhoneDisplay, normalizeTrPhoneDigits, phoneDigits } from '@/lib/phone-format';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  Box,
  CalendarClock,
  Check,
  Clock,
  Download,
  ExternalLink,
  KeyRound,
  Keyboard,
  LayoutGrid,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  UserPlus,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  LOCKER_STATUS_LABELS,
  assignEtutLocker,
  assignEtutSeat,
  createEtutTempSeating,
  deleteEtutHall,
  deleteEtutSeat,
  downloadEtutExportFile,
  endEtutLockerAssignment,
  endEtutSeatAssignment,
  endEtutTempSeating,
  etutExportUrl,
  fetchEtutFloor,
  fetchEtutStudentResources,
  moveEtutSeat,
  patchEtutLocker,
  patchEtutSeat,
  todayIstanbulIso,
  toggleEtutLockerKey,
  type EtutHall,
  type EtutLocker,
  type EtutStudentResourceRow,
  type FloorData,
  type FloorSeat,
  type LockerStatus,
} from '@/lib/etut-merkezi-api';
import { EtutConfirmModal, EtutOverlay } from './EtutModalStack';
import { getEtutBasePath, isCoachEtutPath, student360Href } from '@/lib/etut-merkezi-routes';
import {
  AddHallModal,
  AddLockersModal,
  AddSeatsModal,
  EditHallModal,
  EditSeatModal,
  QuickExemptionModal,
} from './CanliKatModals';
import './canli-kat.css';

type SeatFilterKey = 'all' | 'occupied' | 'excused' | 'temp' | 'empty' | 'maintenance';
type LockerFilterKey = 'all' | 'assigned' | 'available' | 'key_given' | 'key_pending' | 'maintenance' | 'out_of_service';
type ExportSeatStatus = 'all' | 'occupied' | 'empty';
type ExportLockerStatus = 'all' | 'occupied' | 'empty' | 'key_pending';

function seatPlanState(seat: FloorSeat): Exclude<SeatFilterKey, 'all'> {
  if (seat.durum === 'MAINTENANCE' || seat.visual_state === 'maintenance') return 'maintenance';
  if (!seat.student) return 'empty';
  if (seat.temp_id) return 'temp';
  if (seat.exemption_periods && seat.exemption_periods.length > 0) return 'excused';
  return 'occupied';
}

const SEAT_FILTER_META: Array<{ key: SeatFilterKey; label: string; dot?: string; tone?: string; emptySwatch?: boolean }> = [
  { key: 'all', label: 'Tümü' },
  { key: 'occupied', label: 'Dolu', dot: 'color-mix(in srgb, var(--ekp-blue) 70%, var(--ekp-border))' },
  { key: 'excused', label: 'İzinli', dot: 'var(--ekp-blue)' },
  { key: 'temp', label: 'Geçici', dot: 'var(--ekp-coral)', tone: 'is-coral' },
  { key: 'empty', label: 'Boş', emptySwatch: true, tone: 'is-good' },
  { key: 'maintenance', label: 'Bakımda', dot: 'var(--ekp-muted)' },
];

const LOCKER_FILTER_META: Array<{ key: LockerFilterKey; label: string; dot?: string; tone?: string }> = [
  { key: 'all', label: 'Tümü' },
  { key: 'assigned', label: 'Dolu', dot: 'var(--ekp-blue)' },
  { key: 'available', label: 'Boş', dot: 'var(--ekp-good)', tone: 'is-good' },
  { key: 'key_given', label: 'Anahtar Teslim', dot: 'var(--ekp-good)', tone: 'is-good' },
  { key: 'key_pending', label: 'Anahtar Bekliyor', dot: 'var(--ekp-warn)', tone: 'is-warn' },
  { key: 'maintenance', label: 'Bakımda', dot: 'var(--ekp-warn)', tone: 'is-warn' },
  { key: 'out_of_service', label: 'Kullanım Dışı', dot: 'var(--ekp-bad)', tone: 'is-bad' },
];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr');
}

function telHref(raw: string): string {
  const tr = normalizeTrPhoneDigits(raw);
  if (tr.length === 10) return `tel:0${tr}`;
  const digits = phoneDigits(raw);
  return `tel:${digits}`;
}

export function CanliKatView() {
  const pathname = usePathname();
  const basePath = getEtutBasePath(pathname);
  const isCoachMode = isCoachEtutPath(pathname);

  const [date, setDate] = useState<string>(() => todayIstanbulIso());
  const [hallId, setHallId] = useState<string>('');
  const [layer, setLayer] = useState<'seats' | 'lockers'>('seats');

  const [floor, setFloor] = useState<FloorData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Seçim / bağlam rayı
  const [selectedSeatId, setSelectedSeatId] = useState<string | null>(null);
  const [selectedLockerId, setSelectedLockerId] = useState<string | null>(null);

  // Anlık etkileşim modları (sıfır modal yığını!)
  const [movingAssignment, setMovingAssignment] = useState<{ assignmentId: string; studentName: string; fromMasa: string } | null>(null);
  const [placingStudent, setPlacingStudent] = useState<{ ogrenci_id: number; ad_soyad: string; mode: 'permanent' | 'temp' } | null>(null);

  // Arama, filtreler & inline onay
  const [searchQ, setSearchQ] = useState('');
  const [seatFilter, setSeatFilter] = useState<SeatFilterKey>('all');
  const [lockerFilter, setLockerFilter] = useState<LockerFilterKey>('all');
  const [pickerQ, setPickerQ] = useState('');
  const [pickerMode, setPickerMode] = useState<'permanent' | 'temp'>('permanent');
  const [returnKeyChecked, setReturnKeyChecked] = useState(false);
  const [refundDepositChecked, setRefundDepositChecked] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ seat: FloorSeat; x: number; y: number } | null>(null);
  const ctxMenuRef = useRef<HTMLDivElement | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportSeatStatus, setExportSeatStatus] = useState<ExportSeatStatus>('all');
  const [exportLockerStatus, setExportLockerStatus] = useState<ExportLockerStatus>('all');
  const exportWrapRef = useRef<HTMLDivElement | null>(null);
  const [draggingSeat, setDraggingSeat] = useState<{ assignmentId: string; studentName: string; fromMasa: string } | null>(null);
  const [dropHoverSeatId, setDropHoverSeatId] = useState<string | null>(null);
  const [seatReleaseTarget, setSeatReleaseTarget] = useState<FloorSeat | null>(null);
  const [lockerReleaseTarget, setLockerReleaseTarget] = useState<EtutLocker | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Hızlı dolap atama ve öğrenci arama
  const [assignLockerId, setAssignLockerId] = useState('');
  const [assignLockerKeyGiven, setAssignLockerKeyGiven] = useState(false);
  const [lockerStuQ, setLockerStuQ] = useState('');
  const [lockerStuList, setLockerStuList] = useState<EtutStudentResourceRow[]>([]);
  const [lockerStuKeyGiven, setLockerStuKeyGiven] = useState(false);

  const [addHallOpen, setAddHallOpen] = useState(false);
  const [addSeatsOpen, setAddSeatsOpen] = useState(false);
  const [addLockersOpen, setAddLockersOpen] = useState(false);
  const [editingHall, setEditingHall] = useState<EtutHall | null>(null);
  const [deletingHall, setDeletingHall] = useState<EtutHall | null>(null);
  const [editingSeat, setEditingSeat] = useState<FloorSeat | null>(null);
  const [deletingSeat, setDeletingSeat] = useState<FloorSeat | null>(null);
  const [quickIzinTarget, setQuickIzinTarget] = useState<{ id: number; name: string } | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<{ studentId: number; name: string; sub: string; url: string } | null>(null);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [zoomPan, setZoomPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panOriginRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);

  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const canShow360 = useCallback(
    (stu?: { is_my_student?: boolean; can_view_360?: boolean } | null) => {
      if (!stu) return false;
      return isCoachMode ? Boolean(stu.is_my_student) : stu.can_view_360 !== false;
    },
    [isCoachMode],
  );

  const handlePhotoUpdated = useCallback(
    (studentId: number, newUrl: string | null) => {
      setFloor((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          seats: prev.seats.map((s) =>
            s.student?.id === studentId
              ? {
                  ...s,
                  student: {
                    ...s.student,
                    has_photo: Boolean(newUrl),
                    fotograf: newUrl || '',
                  },
                }
              : s,
          ),
          lockers: prev.lockers.map((lk) =>
            lk.aktif_atama?.ogrenci_id === studentId
              ? {
                  ...lk,
                  aktif_atama: {
                    ...lk.aktif_atama,
                    has_photo: Boolean(newUrl),
                    fotograf: newUrl || '',
                  },
                }
              : lk,
          ),
        };
      });
      setZoomPhoto((prev) => {
        if (!prev || prev.studentId !== studentId) return prev;
        if (!newUrl) return null;
        return { ...prev, url: newUrl };
      });
      notify('success', newUrl ? 'Profil fotoğrafı güncellendi.' : 'Profil fotoğrafı silindi.');
    },
    [notify],
  );

  useEffect(() => {
    setReturnKeyChecked(false);
    setRefundDepositChecked(false);
  }, [selectedLockerId]);

  useEffect(() => {
    if (zoomScale <= 1) setZoomPan({ x: 0, y: 0 });
  }, [zoomScale]);

  useEffect(() => {
    if (!ctxMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (ctxMenuRef.current && ctxMenuRef.current.contains(e.target as Node)) return;
      setCtxMenu(null);
    };
    const onScroll = () => setCtxMenu(null);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [ctxMenu]);

  useEffect(() => {
    if (!exportOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportWrapRef.current && exportWrapRef.current.contains(e.target as Node)) return;
      setExportOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [exportOpen]);

  useEffect(() => {
    if (!zoomPhoto) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomPhoto(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomPhoto]);

  const load = useCallback(async (opts?: { hall?: string }) => {
    setLoading(true);
    setError('');
    const targetHall = opts?.hall ?? hallId;
    const res = await fetchEtutFloor({
      hall_id: targetHall || undefined,
      tarih: date,
    });
    if (res.success && res.data) {
      setFloor(res.data);
      // İlk yüklemede en çok masası olan salonu seç (BOX gibi küçük 6 masalık yerine)
      if (!targetHall && res.data.halls.length > 0) {
        const biggest = [...res.data.halls].sort((a, b) => b.dolu_masa - a.dolu_masa)[0];
        if (biggest && biggest.id !== res.data.selected_hall?.id) {
          setHallId(biggest.id);
          const res2 = await fetchEtutFloor({ hall_id: biggest.id, tarih: date });
          if (res2.success && res2.data) setFloor(res2.data);
        } else if (res.data.selected_hall) {
          setHallId(res.data.selected_hall.id);
        }
      }
    } else {
      setError(res.error || 'Kat planı yüklenemedi.');
    }
    setLoading(false);
  }, [hallId, date]);

  useEffect(() => {
    void load();
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps

  const switchHall = (id: string) => {
    setHallId(id);
    setSelectedSeatId(null);
    setSelectedLockerId(null);
    void load({ hall: id });
  };

  const selectedSeat = useMemo(
    () => floor?.seats.find((s) => s.id === selectedSeatId) || null,
    [floor, selectedSeatId],
  );

  const selectedLocker = useMemo(
    () => floor?.lockers.find((l) => l.id === selectedLockerId) || null,
    [floor, selectedLockerId],
  );

  // Seçili masa değiştiğinde hızlı dolap atama alanlarını sıfırla
  useEffect(() => {
    setAssignLockerId('');
    setAssignLockerKeyGiven(false);
  }, [selectedSeat]);

  // Boş dolap seçiliyse yalnızca aktif Kütüphane hizmeti alan öğrencileri ara
  useEffect(() => {
    if (!selectedLocker || selectedLocker.aktif_atama) return;
    const t = setTimeout(() => {
      void fetchEtutStudentResources({ search: lockerStuQ, page_size: 15, hizmet: 'kutuphane' }).then((r) => {
        if (r.success && r.data) setLockerStuList(r.data.items);
      });
    }, 200);
    return () => clearTimeout(t);
  }, [selectedLocker, lockerStuQ]);

  const availableLockers = useMemo(
    () => (floor?.lockers || []).filter((l) => l.durum === 'AVAILABLE' && !l.aktif_atama),
    [floor],
  );

  const handleAssignLockerToStudent = async (ogrenciId: number, lockerId: string, keyGiven: boolean, studentName: string) => {
    if (!lockerId) {
      notify('error', 'Lütfen boş bir dolap seçin.');
      return;
    }
    setBusy(true);
    const r = await assignEtutLocker({
      ogrenci_id: ogrenciId,
      locker_id: lockerId,
      atama_tipi: 'PERMANENT',
      anahtar_durumu: keyGiven ? 'GIVEN' : 'PENDING',
    });
    setBusy(false);
    if (r.success) {
      notify('success', `${studentName} için dolap atandı.`);
      setAssignLockerId('');
      void load();
    } else {
      notify('error', r.error || 'Dolap atanamadı.');
    }
  };

  const seatCounts = useMemo(() => {
    const seats = floor?.seats || [];
    const c: Record<SeatFilterKey, number> = {
      all: seats.length,
      occupied: 0,
      excused: 0,
      temp: 0,
      empty: 0,
      maintenance: 0,
    };
    seats.forEach((s) => {
      c[seatPlanState(s)] += 1;
    });
    return c;
  }, [floor]);

  const lockerCounts = useMemo(() => {
    const lockers = floor?.lockers || [];
    const c: Record<LockerFilterKey, number> = {
      all: lockers.length,
      assigned: 0,
      available: 0,
      key_given: 0,
      key_pending: 0,
      maintenance: 0,
      out_of_service: 0,
    };
    lockers.forEach((l) => {
      if (l.durum === 'ASSIGNED' || l.aktif_atama) c.assigned += 1;
      else if (l.durum === 'AVAILABLE') c.available += 1;
      else if (l.durum === 'MAINTENANCE') c.maintenance += 1;
      else if (l.durum === 'OUT_OF_SERVICE') c.out_of_service += 1;
      if (l.aktif_atama?.anahtar_durumu === 'GIVEN') c.key_given += 1;
      if (l.aktif_atama?.anahtar_durumu === 'PENDING') c.key_pending += 1;
    });
    return c;
  }, [floor]);

  const zones = useMemo(() => {
    const map = new Map<string, FloorSeat[]>();
    const q = searchQ.trim().toLocaleLowerCase('tr');
    (floor?.seats || []).forEach((s) => {
      if (seatFilter !== 'all' && seatPlanState(s) !== seatFilter) return;
      if (q) {
        const match =
          s.masa_no.toLocaleLowerCase('tr').includes(q) ||
          (s.student?.ad_soyad || '').toLocaleLowerCase('tr').includes(q);
        if (!match) return;
      }
      const key = s.bolge || 'Ana Alan';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(s);
    });
    return Array.from(map.entries());
  }, [floor, searchQ, seatFilter]);

  const lockerBlocks = useMemo(() => {
    const map = new Map<string, EtutLocker[]>();
    const q = searchQ.trim().toLocaleLowerCase('tr');
    (floor?.lockers || []).forEach((l) => {
      if (lockerFilter === 'assigned' && !(l.durum === 'ASSIGNED' || l.aktif_atama)) return;
      if (lockerFilter === 'available' && !(l.durum === 'AVAILABLE' && !l.aktif_atama)) return;
      if (lockerFilter === 'key_given' && l.aktif_atama?.anahtar_durumu !== 'GIVEN') return;
      if (lockerFilter === 'key_pending' && l.aktif_atama?.anahtar_durumu !== 'PENDING') return;
      if (lockerFilter === 'maintenance' && l.durum !== 'MAINTENANCE') return;
      if (lockerFilter === 'out_of_service' && l.durum !== 'OUT_OF_SERVICE') return;
      if (q) {
        const match =
          l.dolap_no.toLocaleLowerCase('tr').includes(q) ||
          (l.aktif_atama?.ogrenci_adi || '').toLocaleLowerCase('tr').includes(q);
        if (!match) return;
      }
      const key = l.blok || 'Genel';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(l);
    });
    return Array.from(map.entries());
  }, [floor, searchQ, lockerFilter]);

  const filteredUnassigned = useMemo(() => {
    const list = floor?.inbox.unassigned_students || [];
    const q = pickerQ.trim().toLocaleLowerCase('tr');
    if (!q) return list;
    return list.filter((s) => s.ad_soyad.toLocaleLowerCase('tr').includes(q));
  }, [floor, pickerQ]);

  const handleSeatClick = async (seat: FloorSeat) => {
    setSelectedLockerId(null);

    // Move Mode aktifse ve hedef boş masa ise anında taşı!
    if (movingAssignment && seat.durum === 'AVAILABLE' && floor?.selected_hall) {
      setBusy(true);
      const r = await moveEtutSeat({
        assignment_id: movingAssignment.assignmentId,
        target_hall_id: floor.selected_hall.id,
        target_seat_id: seat.id,
      });
      setBusy(false);
      if (r.success) {
        notify('success', `${movingAssignment.studentName} → ${seat.masa_no} taşındı.`);
        setMovingAssignment(null);
        setSelectedSeatId(seat.id);
        void load();
      } else {
        notify('error', r.error || 'Masa taşınamadı.');
      }
      return;
    }

    // Place Mode aktifse ve boş masa ise anında yerleştir!
    if (placingStudent && seat.durum === 'AVAILABLE' && floor?.selected_hall) {
      setBusy(true);
      const r =
        placingStudent.mode === 'temp'
          ? await createEtutTempSeating({
              ogrenci_id: placingStudent.ogrenci_id,
              hall_id: floor.selected_hall.id,
              seat_id: seat.id,
              beklenen_bitis_zamani: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
            })
          : await assignEtutSeat({
              ogrenci_id: placingStudent.ogrenci_id,
              hall_id: floor.selected_hall.id,
              seat_id: seat.id,
              atama_tipi: 'PERMANENT',
            });
      setBusy(false);
      if (r.success) {
        notify('success', `${placingStudent.ad_soyad} → ${seat.masa_no} yerleştirildi.`);
        setPlacingStudent(null);
        setSelectedSeatId(seat.id);
        void load();
      } else {
        notify('error', r.error || 'Yerleştirilemedi.');
      }
      return;
    }

    setSelectedSeatId(seat.id);
  };

  const handleKeyToggle = async (assignmentId: string, current: string) => {
    if (busy) return;
    setBusy(true);
    const next = current === 'GIVEN' ? 'RETURNED' : 'GIVEN';
    const r = await toggleEtutLockerKey(assignmentId, next);
    setBusy(false);
    if (r.success) {
      notify('success', next === 'GIVEN' ? 'Anahtar teslim edildi.' : 'Anahtar iade alındı.');
      void load();
    } else {
      notify('error', r.error || 'Güncellenemedi.');
    }
  };

  const handleSeatUnassignedStudent = async (ogrenciId: number, adSoyad: string) => {
    if (!selectedSeat || !floor?.selected_hall) return;
    setBusy(true);
    const r =
      pickerMode === 'temp'
        ? await createEtutTempSeating({
            ogrenci_id: ogrenciId,
            hall_id: floor.selected_hall.id,
            seat_id: selectedSeat.id,
            beklenen_bitis_zamani: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
          })
        : await assignEtutSeat({
            ogrenci_id: ogrenciId,
            hall_id: floor.selected_hall.id,
            seat_id: selectedSeat.id,
            atama_tipi: 'PERMANENT',
          });
    setBusy(false);
    if (r.success) {
      notify('success', `${adSoyad} → ${selectedSeat.masa_no} yerleştirildi.`);
      void load();
    } else {
      notify('error', r.error || 'Yerleştirilemedi.');
    }
  };

  const handleReleaseSeat = async (seat: FloorSeat) => {
    setBusy(true);
    const r = seat.assignment_id
      ? await endEtutSeatAssignment(seat.assignment_id)
      : seat.temp_id
      ? await endEtutTempSeating(seat.temp_id)
      : null;
    setBusy(false);
    setSeatReleaseTarget(null);
    if (r?.success) {
      notify('success', `${seat.masa_no} boşaltıldı.`);
      void load();
    } else {
      notify('error', r?.error || 'Boşaltılamadı.');
    }
  };

  const handleLockerStatus = async (lk: EtutLocker, durum: LockerStatus) => {
    if (busy) return;
    setBusy(true);
    const r = await patchEtutLocker(lk.id, { durum });
    setBusy(false);
    if (r.success) {
      notify('success', `${lk.dolap_no} → ${LOCKER_STATUS_LABELS[durum]}`);
      void load();
    } else {
      notify('error', r.error || 'Güncellenemedi.');
    }
  };

  const handleReleaseLocker = async (lk: EtutLocker) => {
    if (!lk.aktif_atama) return;
    setBusy(true);
    const r = await endEtutLockerAssignment(lk.aktif_atama.id, {
      anahtar_iade_alindi: lk.aktif_atama.anahtar_durumu === 'GIVEN' ? returnKeyChecked : false,
      depozit_iade_edildi: Boolean(lk.aktif_atama.depozit_odendi && !lk.aktif_atama.depozit_iade_edildi && refundDepositChecked),
    });
    setBusy(false);
    setLockerReleaseTarget(null);
    setReturnKeyChecked(false);
    setRefundDepositChecked(false);
    if (r.success) {
      const warns = r.data?.warnings || [];
      if (warns.length > 0) {
        notify('error', `${lk.dolap_no} boşaltıldı — Uyarı: ${warns.join(' ')}`);
      } else {
        notify('success', `${lk.dolap_no} boşaltıldı.`);
      }
      void load();
    } else {
      notify('error', r.error || 'Dolap boşaltılamadı.');
    }
  };

  const handleDropOnSeat = async (targetSeat: FloorSeat) => {
    setDropHoverSeatId(null);
    if (!draggingSeat || !floor?.selected_hall) return;
    if (targetSeat.durum !== 'AVAILABLE') {
      notify('error', 'Sadece boş bir masaya bırakabilirsiniz.');
      setDraggingSeat(null);
      return;
    }
    const payload = draggingSeat;
    setDraggingSeat(null);
    setBusy(true);
    const r = await moveEtutSeat({
      assignment_id: payload.assignmentId,
      target_hall_id: floor.selected_hall.id,
      target_seat_id: targetSeat.id,
    });
    setBusy(false);
    if (r.success) {
      notify('success', `${payload.studentName} → ${targetSeat.masa_no} taşındı.`);
      setSelectedSeatId(targetSeat.id);
      void load();
    } else {
      notify('error', r.error || 'Masa taşınamadı.');
    }
  };

  const handleExportSeatingPlan = async (sort: 'seat' | 'student', format: 'csv' | 'xlsx' | 'pdf') => {
    setExporting(true);
    setExportOpen(false);
    try {
      const params: Record<string, string> = { sort, format, status: exportSeatStatus };
      if (floor?.selected_hall?.id) params.hall_id = floor.selected_hall.id;
      const url = etutExportUrl('seating-plan', params);
      await downloadEtutExportFile(url, `oturma_plani_${exportSeatStatus}_${sort}.${format}`);
      notify('success', `Oturma planı (${format.toUpperCase()}) indirildi.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Oturma planı indirilemedi.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportLockers = async (sort: 'locker' | 'student', format: 'csv' | 'xlsx' | 'pdf') => {
    setExporting(true);
    setExportOpen(false);
    try {
      const url = etutExportUrl('lockers', { sort, format, status: exportLockerStatus });
      await downloadEtutExportFile(url, `dolap_plani_${exportLockerStatus}_${sort}.${format}`);
      notify('success', `Dolap listesi (${format.toUpperCase()}) indirildi.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Dolap listesi indirilemedi.');
    } finally {
      setExporting(false);
    }
  };

  const handleSeatMaintenanceToggle = async (seat: FloorSeat, next: 'AVAILABLE' | 'MAINTENANCE') => {
    if (!floor?.selected_hall) return;
    setBusy(true);
    const r = await patchEtutSeat(floor.selected_hall.id, seat.id, { durum: next });
    setBusy(false);
    if (r.success) {
      notify('success', `${seat.masa_no} → ${next === 'MAINTENANCE' ? 'Bakıma alındı' : 'Müsait yapıldı'}.`);
      void load();
    } else {
      notify('error', r.error || 'Masa durumu güncellenemedi.');
    }
  };

  const handleConfirmDeleteHall = async () => {
    if (!deletingHall) return;
    setBusy(true);
    const r = await deleteEtutHall(deletingHall.id);
    setBusy(false);
    if (r.success) {
      const deletedName = deletingHall.ad;
      setDeletingHall(null);
      setHallId('');
      setSelectedSeatId(null);
      notify('success', `${deletedName} salonu silindi.`);
      void load({ hall: '' });
    } else {
      notify('error', r.error || 'Salon silinemedi.');
    }
  };

  const handleConfirmDeleteSeat = async () => {
    if (!deletingSeat || !floor?.selected_hall) return;
    setBusy(true);
    const r = await deleteEtutSeat(floor.selected_hall.id, deletingSeat.id);
    setBusy(false);
    if (r.success) {
      const deletedNo = deletingSeat.masa_no;
      setDeletingSeat(null);
      setSelectedSeatId((prev) => (prev === deletingSeat.id ? null : prev));
      notify('success', `Masa ${deletedNo} silindi.`);
      void load();
    } else {
      notify('error', r.error || 'Masa silinemedi.');
    }
  };

  // Klavye kısayolları (/, Esc, 1-5, T, İ/I, D, R, ?)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const inInput = tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (ctxMenu) { setCtxMenu(null); return; }
        if (exportOpen) { setExportOpen(false); return; }
        if (seatReleaseTarget) { setSeatReleaseTarget(null); return; }
        if (lockerReleaseTarget) { setLockerReleaseTarget(null); return; }
        if (shortcutsOpen) { setShortcutsOpen(false); return; }
        if (zoomPhoto) { setZoomPhoto(null); return; }
        if (movingAssignment) { setMovingAssignment(null); return; }
        if (placingStudent) { setPlacingStudent(null); return; }
        if (selectedSeatId || selectedLockerId) { setSelectedSeatId(null); setSelectedLockerId(null); }
        return;
      }

      if (inInput || addHallOpen || addSeatsOpen || addLockersOpen || quickIzinTarget || zoomPhoto) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      const lower = e.key.toLocaleLowerCase('tr');
      if (lower === 'd') {
        e.preventDefault();
        setLayer((prev) => (prev === 'lockers' ? 'seats' : 'lockers'));
        return;
      }
      if (lower === 'r') {
        e.preventDefault();
        void load();
        return;
      }
      if (selectedSeat && selectedSeat.student) {
        if (lower === 't' && selectedSeat.assignment_id) {
          e.preventDefault();
          setMovingAssignment({
            assignmentId: selectedSeat.assignment_id,
            studentName: selectedSeat.student.ad_soyad,
            fromMasa: selectedSeat.masa_no,
          });
          notify('success', `Taşıma modu: ${selectedSeat.student.ad_soyad} için boş bir masaya tıklayın.`);
          return;
        }
        if (lower === 'i' || lower === 'ı') {
          e.preventDefault();
          setQuickIzinTarget({ id: selectedSeat.student.id, name: selectedSeat.student.ad_soyad });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleDeskContextMenu = (e: React.MouseEvent, seat: FloorSeat) => {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 256;
    const menuH = seat.student ? 310 : 185;
    const x = Math.min(window.innerWidth - menuW - 8, Math.max(8, e.clientX));
    const y = Math.min(window.innerHeight - menuH - 8, Math.max(8, e.clientY));
    if (window.innerWidth >= 1180) {
      setSelectedLockerId(null);
      setSelectedSeatId(seat.id);
    }
    setCtxMenu({ seat, x, y });
  };

  const isTargetingMode = Boolean(movingAssignment || placingStudent);
  const inboxTotal =
    (floor?.inbox.temp_active.length ?? 0) +
    (floor?.inbox.pending_keys_total ?? 0);

  return (
    <div className="ekp-wrap">
      {/* ─── Üst İnce Komut Şeridi (Yalnızca 3 Odaklı Görünüm!) ─── */}
      <header className="ekp-topbar">
        <div className="ekp-brand">
          <div>
            <h1 className="ekp-brand-title">Salon &amp; Oturma Planı</h1>
            <div className="ekp-brand-sub">
              {layer === 'lockers'
                ? `Dolaplar · ${lockerCounts.assigned}/${lockerCounts.all} dolu (${lockerCounts.available} boş, ${lockerCounts.key_pending} anahtar bekliyor)`
                : floor?.selected_hall
                ? `${floor.selected_hall.ad} · ${floor.selected_hall.dolu_masa}/${floor.selected_hall.aktif_masa} dolu (%${floor.selected_hall.doluluk_orani})`
                : 'Etüt salonları gerçek zamanlı görünüm'}
            </div>
          </div>
        </div>

        <nav className="ekp-mode-seg" aria-label="Görünümler">
          <span className="ekp-mode-btn is-active">
            <LayoutGrid size={14} /> Salonlar
          </span>
          <Link href={`${basePath}/program-izin`} className="ekp-mode-btn">
            <CalendarClock size={14} /> Zaman & İzin
          </Link>
          <Link href={`${basePath}/raporlar`} className="ekp-mode-btn">
            <BarChart3 size={14} /> Analiz
          </Link>
        </nav>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', maxWidth: '100%' }}>
          <AppDatePicker
            size="small"
            style={{ width: 148 }}
            value={date}
            allowClear={false}
            onChange={(val) => val && setDate(val)}
          />
          {floor?.role.is_admin ? (
            <>
              <button
                type="button"
                className={`ekp-btn is-sm ${layer === 'seats' ? 'is-primary' : ''}`}
                onClick={() => setAddHallOpen(true)}
              >
                <Plus size={14} /> Salon
              </button>
              {layer === 'seats' && floor.selected_hall && (
                <>
                  <button type="button" className="ekp-btn is-sm" onClick={() => setAddSeatsOpen(true)}>
                    <Plus size={14} /> Masa
                  </button>
                  <button
                    type="button"
                    className="ekp-btn is-sm"
                    onClick={() => setEditingHall(floor.selected_hall)}
                    title="Seçili salonu düzenle veya sil"
                    aria-label="Salonu düzenle"
                  >
                    <Pencil size={14} />
                  </button>
                </>
              )}
              {layer === 'lockers' && (
                <button type="button" className="ekp-btn is-sm is-primary" onClick={() => setAddLockersOpen(true)}>
                  <Plus size={14} /> Dolap
                </button>
              )}
            </>
          ) : (
            <span className="ekp-chip" title="Salon, masa, dolap ve program saatlerini düzenlemek için Yönetici yetkisi gerekir.">
              Yönetici: Altyapı Düzenleme
            </span>
          )}
          <div className="ekp-export-wrap" ref={exportWrapRef}>
            <button
              type="button"
              className="ekp-btn is-sm"
              disabled={exporting}
              onClick={() => setExportOpen((v) => !v)}
              aria-expanded={exportOpen}
              title="Oturma planını indir"
            >
              <Download size={14} /> {exporting ? 'Hazırlanıyor…' : 'İndir'}
            </button>
            {exportOpen && (
              <div className="ekp-export-menu" role="menu">
                {layer === 'seats' ? (
                  <>
                    <div>
                      <div className="ekp-export-group-label">Masa Filtresi</div>
                      <div className="ekp-export-btns">
                        {([
                          ['all', 'Tümü'],
                          ['occupied', 'Dolu'],
                          ['empty', 'Boş'],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            className={`ekp-btn is-sm ${exportSeatStatus === key ? 'is-primary' : ''}`}
                            onClick={() => setExportSeatStatus(key)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="ekp-export-group-label">Masa Sırasına Göre</div>
                      <div className="ekp-export-btns">
                        <button type="button" className="ekp-btn is-sm" onClick={() => void handleExportSeatingPlan('seat', 'csv')}>CSV</button>
                        <button type="button" className="ekp-btn is-sm" onClick={() => void handleExportSeatingPlan('seat', 'xlsx')}>Excel</button>
                        <button type="button" className="ekp-btn is-sm is-primary" onClick={() => void handleExportSeatingPlan('seat', 'pdf')}>PDF</button>
                      </div>
                    </div>
                    <div>
                      <div className="ekp-export-group-label">Öğrenci Sırasına Göre</div>
                      <div className="ekp-export-btns">
                        <button type="button" className="ekp-btn is-sm" onClick={() => void handleExportSeatingPlan('student', 'csv')}>CSV</button>
                        <button type="button" className="ekp-btn is-sm" onClick={() => void handleExportSeatingPlan('student', 'xlsx')}>Excel</button>
                        <button type="button" className="ekp-btn is-sm is-primary" onClick={() => void handleExportSeatingPlan('student', 'pdf')}>PDF</button>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <div className="ekp-export-group-label">Dolap Filtresi</div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                        {([
                          ['all', 'Tümü'],
                          ['occupied', 'Sadece Dolu'],
                          ['empty', 'Sadece Boş'],
                          ['key_pending', 'Anahtar Bekleyen'],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            className={`ekp-btn is-sm ${exportLockerStatus === key ? 'is-primary' : ''}`}
                            onClick={() => setExportLockerStatus(key)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="ekp-export-group-label">Dolap Sırasına Göre</div>
                      <div className="ekp-export-btns">
                        <button type="button" className="ekp-btn is-sm" onClick={() => void handleExportLockers('locker', 'csv')}>CSV</button>
                        <button type="button" className="ekp-btn is-sm" onClick={() => void handleExportLockers('locker', 'xlsx')}>Excel</button>
                        <button type="button" className="ekp-btn is-sm is-primary" onClick={() => void handleExportLockers('locker', 'pdf')}>PDF</button>
                      </div>
                    </div>
                    <div>
                      <div className="ekp-export-group-label">Öğrenci Sırasına Göre</div>
                      <div className="ekp-export-btns">
                        <button type="button" className="ekp-btn is-sm" onClick={() => void handleExportLockers('student', 'csv')}>CSV</button>
                        <button type="button" className="ekp-btn is-sm" onClick={() => void handleExportLockers('student', 'xlsx')}>Excel</button>
                        <button type="button" className="ekp-btn is-sm is-primary" onClick={() => void handleExportLockers('student', 'pdf')}>PDF</button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            className="ekp-btn is-sm"
            onClick={() => setShortcutsOpen(true)}
            title="Klavye kısayolları (?)"
            aria-label="Klavye kısayolları"
          >
            <Keyboard size={14} />
          </button>
          <button type="button" className="ekp-btn is-sm" onClick={() => void load()} disabled={loading} aria-label="Yenile" title="Yenile (R)">
            <RefreshCw size={14} />
          </button>
        </div>
      </header>

      {/* ─── Birleşik Salonlar & Dolaplar Komut Paneli ─── */}
      <section className="ekp-command-deck" aria-label="Salon ve dolap seçimi">
        <div className="ekp-deck-halls">
          <div className="ekp-hall-scroll" role="tablist" aria-label="Etüt salonları">
            {floor?.halls.map((h) => {
              const active = layer === 'seats' && floor.selected_hall?.id === h.id;
              return (
                <button
                  key={h.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`ekp-hall-tab ${active ? 'is-active' : ''}`}
                  onClick={() => {
                    setLayer('seats');
                    switchHall(h.id);
                  }}
                >
                  <div className="ekp-hall-tab-top">
                    <span className="ekp-hall-tab-name">{h.ad}</span>
                    <span className="ekp-hall-tab-count">
                      {h.dolu_masa}/{h.aktif_masa}
                    </span>
                  </div>
                  <div className="ekp-hall-meter" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, Math.max(0, h.doluluk_orani))}%` }} />
                  </div>
                </button>
              );
            })}
          </div>

          <div className="ekp-deck-divider" aria-hidden="true" />

          <button
            type="button"
            className={`ekp-lockers-tab ${layer === 'lockers' ? 'is-active' : ''}`}
            aria-pressed={layer === 'lockers'}
            onClick={() => {
              setLayer('lockers');
              setSelectedSeatId(null);
            }}
          >
            <Box size={15} />
            <span>Dolaplar</span>
            <span className="ekp-hall-tab-count">{floor?.lockers.length ?? 0}</span>
          </button>
        </div>
      </section>

      {error && (
        <div className="ekp-confirm-inline" style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{error}</span>
          <button type="button" className="ekp-btn is-sm" onClick={() => void load()}>Yeniden Dene</button>
        </div>
      )}

      {/* ─── Ana Split Workspace ─── */}
      <div className="ekp-split">
        {/* SOL: Görsel Mimari Kat Planı */}
        <section className="ekp-canvas" aria-label="Kat planı">
          <div className="ekp-canvas-head">
            <div style={{ position: 'relative', flex: '1 1 200px', maxWidth: 260 }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--ekp-muted)' }} />
              <input
                ref={searchInputRef}
                className="ekp-input"
                style={{ paddingLeft: 32, minHeight: 34 }}
                placeholder={layer === 'seats' ? 'Masa veya öğrenci ara… (/)' : 'Dolap veya öğrenci ara… (/)'}
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  if (layer === 'seats') {
                    const flat = zones.flatMap(([, list]) => list);
                    if (flat.length === 1) {
                      e.preventDefault();
                      setSelectedLockerId(null);
                      setSelectedSeatId(flat[0].id);
                      searchInputRef.current?.blur();
                      notify('success', `Masa ${flat[0].masa_no} seçildi.`);
                    }
                  } else {
                    const flat = lockerBlocks.flatMap(([, list]) => list);
                    if (flat.length === 1) {
                      e.preventDefault();
                      setSelectedSeatId(null);
                      setSelectedLockerId(flat[0].id);
                      searchInputRef.current?.blur();
                      notify('success', `Dolap ${flat[0].dolap_no} seçildi.`);
                    }
                  }
                }}
              />
            </div>

            {layer === 'seats' ? (
              <div className="ekp-filter-row" role="group" aria-label="Masa durum filtreleri">
                {SEAT_FILTER_META.map((f) => {
                  const active = seatFilter === f.key;
                  const count = seatCounts[f.key];
                  return (
                    <button
                      key={f.key}
                      type="button"
                      aria-pressed={active}
                      className={`ekp-filter-chip ${f.tone || ''} ${active ? 'is-active' : ''}`}
                      onClick={() => setSeatFilter((prev) => (prev === f.key && f.key !== 'all' ? 'all' : f.key))}
                    >
                      {f.emptySwatch ? (
                        <i className="ekp-legend-dot ekp-legend-empty" />
                      ) : f.dot ? (
                        <i className="ekp-legend-dot" style={{ background: f.dot }} />
                      ) : null}
                      <span>{f.label}</span>
                      <span className="ekp-filter-count">{count}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="ekp-filter-row" role="group" aria-label="Dolap durum filtreleri">
                {LOCKER_FILTER_META.map((f) => {
                  const active = lockerFilter === f.key;
                  const count = lockerCounts[f.key];
                  return (
                    <button
                      key={f.key}
                      type="button"
                      aria-pressed={active}
                      className={`ekp-filter-chip ${f.tone || ''} ${active ? 'is-active' : ''}`}
                      onClick={() => setLockerFilter((prev) => (prev === f.key && f.key !== 'all' ? 'all' : f.key))}
                    >
                      {f.dot ? <i className="ekp-legend-dot" style={{ background: f.dot }} /> : null}
                      <span>{f.label}</span>
                      <span className="ekp-filter-count">{count}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {movingAssignment && (
            <div className="ekp-action-banner">
              <span>
                <ArrowLeftRight size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                {movingAssignment.studentName} ({movingAssignment.fromMasa}) için mavi yanıp sönen bir boş masaya tıklayın
              </span>
              <button type="button" className="ekp-btn is-sm" onClick={() => setMovingAssignment(null)}>İptal</button>
            </div>
          )}

          {placingStudent && (
            <div className="ekp-action-banner">
              <span>
                <UserPlus size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                {placingStudent.ad_soyad} ({placingStudent.mode === 'temp' ? 'Geçici' : 'Kalıcı'}) için boş bir masaya tıklayın
              </span>
              <button type="button" className="ekp-btn is-sm" onClick={() => setPlacingStudent(null)}>İptal</button>
            </div>
          )}

          {loading && !floor ? (
            <div className="ekp-zone" style={{ textAlign: 'center', color: 'var(--ekp-muted)', padding: 48 }}>
              Kat planı yükleniyor…
            </div>
          ) : layer === 'seats' ? (
            zones.length === 0 ? (
              <div className="ekp-zone" style={{ textAlign: 'center', color: 'var(--ekp-muted)', padding: 48 }}>
                Bu filtreyle eşleşen masa yok.
              </div>
            ) : (
              zones.map(([zoneName, list]) => (
                <div key={zoneName} className="ekp-zone">
                  <div className="ekp-zone-title">
                    <span>{zoneName}</span>
                    <span>{list.length} masa</span>
                  </div>
                  <div className="ekp-desk-grid">
                    {list.map((seat) => {
                      const isTarget = isTargetingMode && seat.durum === 'AVAILABLE';
                      const isDragSource = draggingSeat?.assignmentId && draggingSeat.assignmentId === seat.assignment_id;
                      const isDropHover = dropHoverSeatId === seat.id && seat.durum === 'AVAILABLE';
                      const canDrag = Boolean(seat.assignment_id && seat.student);
                      const pState = seatPlanState(seat);
                      const deskVisualClass = pState === 'occupied' ? 'is-assigned' : `is-${pState}`;
                      const classes = [
                        'ekp-desk',
                        deskVisualClass,
                        selectedSeatId === seat.id ? 'is-selected' : '',
                        isTarget ? 'is-target' : '',
                        isDragSource ? 'is-dragging' : '',
                        isDropHover ? 'is-drop-hover' : '',
                      ].filter(Boolean).join(' ');
                      return (
                        <button
                          key={seat.id}
                          type="button"
                          draggable={canDrag}
                          className={classes}
                          onClick={() => void handleSeatClick(seat)}
                          onContextMenu={(e) => handleDeskContextMenu(e, seat)}
                          onDragStart={(e) => {
                            if (!canDrag || !seat.assignment_id || !seat.student) return;
                            setDraggingSeat({
                              assignmentId: seat.assignment_id,
                              studentName: seat.student.ad_soyad,
                              fromMasa: seat.masa_no,
                            });
                            e.dataTransfer.effectAllowed = 'move';
                            try { e.dataTransfer.setData('text/plain', seat.assignment_id); } catch {}
                          }}
                          onDragEnd={() => {
                            setDraggingSeat(null);
                            setDropHoverSeatId(null);
                          }}
                          onDragOver={(e) => {
                            if (!draggingSeat || seat.durum !== 'AVAILABLE') return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dropHoverSeatId !== seat.id) setDropHoverSeatId(seat.id);
                          }}
                          onDragLeave={() => {
                            if (dropHoverSeatId === seat.id) setDropHoverSeatId(null);
                          }}
                          onDrop={(e) => {
                            if (!draggingSeat) return;
                            e.preventDefault();
                            void handleDropOnSeat(seat);
                          }}
                        >
                          <div className="ekp-desk-num">
                            <span>{seat.masa_no}</span>
                            {seat.locker && (
                              <KeyRound
                                size={11}
                                style={{
                                  color: seat.locker.anahtar_durumu === 'GIVEN' ? 'var(--ekp-good)' : 'var(--ekp-warn)',
                                }}
                              />
                            )}
                          </div>
                          {seat.student ? (
                            <>
                              <div className="ekp-avatar">
                                {seat.student.has_photo ? (
                                  <img src={seat.student.fotograf} alt={seat.student.ad_soyad} />
                                ) : (
                                  initials(seat.student.ad_soyad)
                                )}
                              </div>
                              <div className="ekp-desk-name" title={seat.student.ad_soyad}>
                                {seat.student.ad_soyad}
                              </div>
                            </>
                          ) : seat.visual_state === 'maintenance' ? (
                            <>
                              <Wrench size={18} style={{ color: 'var(--ekp-muted)', marginTop: 8 }} />
                              <div className="ekp-desk-name">Bakımda</div>
                            </>
                          ) : (
                            <>
                              <Plus size={18} style={{ marginTop: 10, opacity: 0.85 }} />
                              <div className="ekp-desk-name">{isTarget ? 'Buraya Koy' : 'Boş'}</div>
                            </>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )
          ) : (
            lockerBlocks.map(([block, list]) => (
              <div key={block} className="ekp-zone">
                <div className="ekp-zone-title">
                  <span>{block}</span>
                  <span>{list.length} dolap</span>
                </div>
                <div className="ekp-locker-grid">
                  {list.map((lk) => {
                    const cls =
                      lk.durum === 'AVAILABLE'
                        ? 'is-available'
                        : lk.durum === 'ASSIGNED'
                        ? 'is-assigned'
                        : lk.durum === 'MAINTENANCE'
                        ? 'is-maintenance'
                        : 'is-out';
                    return (
                      <button
                        key={lk.id}
                        type="button"
                        className={`ekp-locker ${cls} ${selectedLockerId === lk.id ? 'is-selected' : ''}`}
                        onClick={() => {
                          setSelectedSeatId(null);
                          setSelectedLockerId(lk.id);
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>{lk.dolap_no}</strong>
                          {lk.aktif_atama && (
                            <KeyRound
                              size={11}
                              style={{
                                color: lk.aktif_atama.anahtar_durumu === 'GIVEN' ? 'var(--ekp-good)' : 'var(--ekp-warn)',
                              }}
                            />
                          )}
                        </div>
                        <span
                          style={{ fontSize: 10.5, color: 'var(--ekp-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                          title={lk.aktif_atama ? lk.aktif_atama.ogrenci_adi : lk.durum_label}
                        >
                          {lk.aktif_atama ? lk.aktif_atama.ogrenci_adi : lk.durum_label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </section>

        {/* SAĞ: Canlı Bağlam Rayı (100% OPAK! Mobil/tablette alt sheet olarak açılır) */}
        {(selectedSeat || selectedLocker) && (
          <div
            className="ekp-rail-backdrop"
            aria-hidden="true"
            onClick={() => {
              setSelectedSeatId(null);
              setSelectedLockerId(null);
            }}
          />
        )}
        <aside
          className={`ekp-rail ${selectedSeat || selectedLocker ? 'is-sheet-open' : ''}`}
          aria-label="Canlı bağlam paneli"
        >
          <div className="ekp-sheet-grab" aria-hidden="true" />
          {/* 1) Seçili DOLU masa */}
          {selectedSeat && selectedSeat.student ? (
            <>
              <div className="ekp-rail-head">
                <h2 className="ekp-rail-title">Masa {selectedSeat.masa_no}</h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {floor?.role.is_admin && (
                    <button
                      type="button"
                      className="ekp-btn is-sm"
                      onClick={() => setEditingSeat(selectedSeat)}
                      aria-label="Masayı düzenle"
                      title="Masayı düzenle"
                    >
                      <Pencil size={14} />
                    </button>
                  )}
                  <button type="button" className="ekp-btn is-sm" onClick={() => setSelectedSeatId(null)} aria-label="Kapat">
                    <X size={14} />
                  </button>
                </div>
              </div>

              <div className="ekp-info-box" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <div className="ekp-avatar-wrap">
                  <button
                    type="button"
                    className={`ekp-avatar-zoom-btn ${selectedSeat.student.has_photo ? '' : 'no-photo'}`}
                    onClick={() => {
                      if (!selectedSeat.student?.has_photo) return;
                      setZoomScale(1);
                      setZoomPhoto({
                        studentId: selectedSeat.student.id,
                        name: selectedSeat.student.ad_soyad,
                        sub: `${floor?.selected_hall?.ad || 'Salon'} · Masa ${selectedSeat.masa_no}`,
                        url: selectedSeat.student.fotograf,
                      });
                    }}
                    title={selectedSeat.student.has_photo ? 'Fotoğrafı büyütmek için tıklayın' : 'Fotoğraf yok'}
                    aria-label={selectedSeat.student.has_photo ? `${selectedSeat.student.ad_soyad} fotoğrafını büyüt` : `${selectedSeat.student.ad_soyad} fotoğraf yok`}
                  >
                    {selectedSeat.student.has_photo ? (
                      <>
                        <img src={selectedSeat.student.fotograf} alt={selectedSeat.student.ad_soyad} />
                        <span className="ekp-avatar-zoom-hint" aria-hidden="true">
                          <ZoomIn size={18} />
                        </span>
                      </>
                    ) : (
                      initials(selectedSeat.student.ad_soyad)
                    )}
                  </button>
                  <div className="ekp-avatar-edit">
                    <ProfilFotoUpload
                      ogrenciId={selectedSeat.student.id}
                      currentPhoto={selectedSeat.student.has_photo ? selectedSeat.student.fotograf : null}
                      studentName={selectedSeat.student.ad_soyad}
                      variant="cell"
                      onSuccess={(url) => handlePhotoUpdated(selectedSeat.student!.id, url)}
                    />
                  </div>
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{selectedSeat.student.ad_soyad}</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    {selectedSeat.temp_id && <span className="ekp-chip is-coral">Geçici Oturma</span>}
                    {selectedSeat.exemption_periods && selectedSeat.exemption_periods.length > 0 && (
                      <span className="ekp-chip">İzinli: {selectedSeat.exemption_periods.join(', ')}</span>
                    )}
                    {!selectedSeat.temp_id && !(selectedSeat.exemption_periods && selectedSeat.exemption_periods.length > 0) && (
                      <span className="ekp-chip is-good">Kalıcı Masa</span>
                    )}
                  </div>
                </div>
              </div>

              {/* İletişim & Not Özeti (Masa/Dolap/İzin odaklı temiz görünüm) */}
              {(selectedSeat.student.telefon || selectedSeat.student.veli_ad_soyad || selectedSeat.student.veli_telefon) && (
                <div className="ekp-info-box" style={{ gap: 6 }}>
                  <div className="ekp-section-label" style={{ marginBottom: 0 }}>
                    <span>İletişim</span>
                  </div>
                  {selectedSeat.student.telefon && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, gap: 8 }}>
                      <span style={{ color: 'var(--ekp-muted)' }}>Öğrenci</span>
                      <a
                        href={telHref(selectedSeat.student.telefon)}
                        style={{ fontWeight: 600, color: 'var(--ekp-blue)', textDecoration: 'none', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                      >
                        {formatPhoneDisplay(selectedSeat.student.telefon)}
                      </a>
                    </div>
                  )}
                  {(selectedSeat.student.veli_ad_soyad || selectedSeat.student.veli_telefon) && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, gap: 8 }}>
                      <span style={{ color: 'var(--ekp-muted)' }}>
                        Veli{selectedSeat.student.veli_ad_soyad ? ` (${selectedSeat.student.veli_ad_soyad})` : ''}
                      </span>
                      {selectedSeat.student.veli_telefon && (
                        <a
                          href={telHref(selectedSeat.student.veli_telefon)}
                          style={{ fontWeight: 600, color: 'var(--ekp-blue)', textDecoration: 'none', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                        >
                          {formatPhoneDisplay(selectedSeat.student.veli_telefon)}
                        </a>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Dolap & Anahtar */}
              <div className="ekp-info-box">
                <div className="ekp-section-label" style={{ marginBottom: 0 }}>
                  <span>Dolap & Anahtar</span>
                </div>
                {selectedSeat.locker ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <strong>{selectedSeat.locker.dolap_no}</strong>
                      <div style={{ fontSize: 11.5, color: 'var(--ekp-muted)' }}>{selectedSeat.locker.blok}</div>
                    </div>
                    <button
                      type="button"
                      className={`ekp-btn is-sm ${selectedSeat.locker.anahtar_durumu === 'GIVEN' ? 'is-good' : 'is-warn'}`}
                      onClick={() => void handleKeyToggle(selectedSeat.locker!.assignment_id, selectedSeat.locker!.anahtar_durumu)}
                    >
                      <KeyRound size={13} />
                      {selectedSeat.locker.anahtar_durumu_label}
                    </button>
                  </div>
                ) : (
                  <>
                    <span style={{ fontSize: 12, color: 'var(--ekp-muted)' }}>Atanmış dolap yok — hızlı ata:</span>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <AuraSelect
                          size="sm"
                          value={assignLockerId}
                          placeholder={`Boş dolap seç (${availableLockers.length})`}
                          ariaLabel="Boş dolap seç"
                          options={[
                            { value: '', label: `Boş dolap seç (${availableLockers.length})` },
                            ...availableLockers.map((lk) => ({
                              value: lk.id,
                              label: `${lk.dolap_no} (${lk.boyut_label})`,
                            })),
                          ]}
                          onChange={(val) => setAssignLockerId(val)}
                        />
                      </div>
                      <button
                        type="button"
                        className="ekp-btn is-sm is-primary"
                        disabled={busy || !assignLockerId}
                        onClick={() =>
                          void handleAssignLockerToStudent(
                            selectedSeat.student!.id,
                            assignLockerId,
                            assignLockerKeyGiven,
                            selectedSeat.student!.ad_soyad,
                          )
                        }
                      >
                        Ata
                      </button>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ekp-muted)' }}>
                      <input type="checkbox" checked={assignLockerKeyGiven} onChange={(e) => setAssignLockerKeyGiven(e.target.checked)} />
                      Anahtar teslim edildi
                    </label>
                    {!assignLockerKeyGiven && (
                      <div className="ekp-key-warn">
                        <AlertTriangle size={14} />
                        <span>Anahtar teslimi işaretlenmedi — atama <strong>&ldquo;Bekliyor&rdquo;</strong> olarak kaydedilecek.</span>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Hızlı Aksiyonlar */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  className="ekp-btn"
                  onClick={() => setQuickIzinTarget({ id: selectedSeat.student!.id, name: selectedSeat.student!.ad_soyad })}
                >
                  <Plus size={14} /> İzin Ver
                </button>
                {selectedSeat.assignment_id && (
                  <button
                    type="button"
                    className="ekp-btn"
                    onClick={() => {
                      setMovingAssignment({
                        assignmentId: selectedSeat.assignment_id!,
                        studentName: selectedSeat.student!.ad_soyad,
                        fromMasa: selectedSeat.masa_no,
                      });
                    }}
                  >
                    <ArrowLeftRight size={14} /> Taşı
                  </button>
                )}
                {canShow360(selectedSeat.student) && (
                  <Link href={student360Href(isCoachMode, selectedSeat.student.id)} className="ekp-btn">
                    <ExternalLink size={14} /> 360° Profil
                  </Link>
                )}
                {selectedSeat.student.veli_telefon && (
                  <a href={telHref(selectedSeat.student.veli_telefon)} className="ekp-btn">
                    <Phone size={14} /> Veli Ara
                  </a>
                )}
                <button
                  type="button"
                  className="ekp-btn is-bad"
                  style={{ gridColumn: '1 / -1' }}
                  onClick={() => setSeatReleaseTarget(selectedSeat)}
                >
                  Masayı Bırak
                </button>
              </div>
            </>
          ) : selectedSeat ? (
            /* 2) Seçili BOŞ / BAKIMDA masa → Hızlı Öğrenci Yerleştir */
            <>
              <div className="ekp-rail-head">
                <h2 className="ekp-rail-title">
                  Masa {selectedSeat.masa_no} · {selectedSeat.visual_state === 'maintenance' ? 'Bakımda' : 'Boş'}
                </h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {floor?.role.is_admin && (
                    <button
                      type="button"
                      className="ekp-btn is-sm"
                      onClick={() => setEditingSeat(selectedSeat)}
                      aria-label="Masayı düzenle veya sil"
                      title="Masayı düzenle veya sil"
                    >
                      <Pencil size={14} />
                    </button>
                  )}
                  <button type="button" className="ekp-btn is-sm" onClick={() => setSelectedSeatId(null)} aria-label="Kapat">
                    <X size={14} />
                  </button>
                </div>
              </div>

              <div className="ekp-mode-seg" style={{ width: '100%' }}>
                <button type="button" className={`ekp-mode-btn ${pickerMode === 'permanent' ? 'is-active' : ''}`} style={{ flex: 1, justifyContent: 'center' }} onClick={() => setPickerMode('permanent')}>
                  Kalıcı
                </button>
                <button type="button" className={`ekp-mode-btn ${pickerMode === 'temp' ? 'is-active' : ''}`} style={{ flex: 1, justifyContent: 'center' }} onClick={() => setPickerMode('temp')}>
                  Geçici (2 sa)
                </button>
              </div>

              <input
                className="ekp-input"
                placeholder="Masası olmayan öğrenci ara…"
                value={pickerQ}
                onChange={(e) => setPickerQ(e.target.value)}
              />

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {filteredUnassigned.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--ekp-muted)', textAlign: 'center', padding: 16 }}>
                    Uygun öğrenci bulunamadı.
                  </div>
                ) : (
                  filteredUnassigned.slice(0, 25).map((st) => (
                    <button
                      key={st.ogrenci_id}
                      type="button"
                      className="ekp-item-row"
                      disabled={busy}
                      onClick={() => void handleSeatUnassignedStudent(st.ogrenci_id, st.ad_soyad)}
                    >
                      <span style={{ fontWeight: 600, fontSize: 13 }}>{st.ad_soyad}</span>
                      <span className="ekp-chip">Oturt</span>
                    </button>
                  ))
                )}
              </div>
            </>
          ) : selectedLocker ? (
            /* 3) Seçili DOLAP */
            <>
              <div className="ekp-rail-head">
                <h2 className="ekp-rail-title">Dolap {selectedLocker.dolap_no}</h2>
                <button type="button" className="ekp-btn is-sm" onClick={() => setSelectedLockerId(null)} aria-label="Kapat">
                  <X size={14} />
                </button>
              </div>

              <div className="ekp-info-box">
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span style={{ color: 'var(--ekp-muted)' }}>{selectedLocker.blok} · {selectedLocker.boyut_label}</span>
                  <span className="ekp-chip">{selectedLocker.durum_label}</span>
                </div>
                {selectedLocker.aktif_atama ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div className="ekp-avatar-wrap">
                        <button
                          type="button"
                          className={`ekp-avatar-zoom-btn ${selectedLocker.aktif_atama.has_photo && selectedLocker.aktif_atama.fotograf ? '' : 'no-photo'}`}
                          onClick={() => {
                            const att = selectedLocker.aktif_atama;
                            if (!att?.has_photo || !att.fotograf) return;
                            setZoomScale(1);
                            setZoomPhoto({
                              studentId: att.ogrenci_id,
                              name: att.ogrenci_adi,
                              sub: `Dolap ${selectedLocker.dolap_no}`,
                              url: att.fotograf,
                            });
                          }}
                          title={selectedLocker.aktif_atama.has_photo ? 'Fotoğrafı büyütmek için tıklayın' : 'Fotoğraf yok'}
                          aria-label={selectedLocker.aktif_atama.has_photo ? `${selectedLocker.aktif_atama.ogrenci_adi} fotoğrafını büyüt` : `${selectedLocker.aktif_atama.ogrenci_adi} fotoğraf yok`}
                        >
                          {selectedLocker.aktif_atama.has_photo && selectedLocker.aktif_atama.fotograf ? (
                            <>
                              <img src={selectedLocker.aktif_atama.fotograf} alt={selectedLocker.aktif_atama.ogrenci_adi} />
                              <span className="ekp-avatar-zoom-hint" aria-hidden="true">
                                <ZoomIn size={18} />
                              </span>
                            </>
                          ) : (
                            initials(selectedLocker.aktif_atama.ogrenci_adi)
                          )}
                        </button>
                        <div className="ekp-avatar-edit">
                          <ProfilFotoUpload
                            ogrenciId={selectedLocker.aktif_atama.ogrenci_id}
                            currentPhoto={selectedLocker.aktif_atama.has_photo ? selectedLocker.aktif_atama.fotograf : null}
                            studentName={selectedLocker.aktif_atama.ogrenci_adi}
                            variant="cell"
                            onSuccess={(url) => handlePhotoUpdated(selectedLocker.aktif_atama!.ogrenci_id, url)}
                          />
                        </div>
                      </div>
                      <strong style={{ fontSize: 14, minWidth: 0 }}>{selectedLocker.aktif_atama.ogrenci_adi}</strong>
                    </div>
                    {canShow360(selectedLocker.aktif_atama) && (
                      <Link href={student360Href(isCoachMode, selectedLocker.aktif_atama.ogrenci_id)} className="ekp-btn">
                        <ExternalLink size={14} /> 360° Profil
                      </Link>
                    )}
                    <button
                      type="button"
                      className={`ekp-btn ${selectedLocker.aktif_atama.anahtar_durumu === 'GIVEN' ? 'is-good' : 'is-warn'}`}
                      disabled={busy}
                      onClick={() => void handleKeyToggle(selectedLocker.aktif_atama!.id, selectedLocker.aktif_atama!.anahtar_durumu)}
                    >
                      <KeyRound size={14} />
                      Anahtar: {selectedLocker.aktif_atama.anahtar_durumu_label}
                    </button>
                    <button
                      type="button"
                      className="ekp-btn is-bad"
                      onClick={() => {
                        setReturnKeyChecked(false);
                        setRefundDepositChecked(false);
                        setLockerReleaseTarget(selectedLocker);
                      }}
                    >
                      Dolabı Bırak
                    </button>
                  </>
                ) : selectedLocker.durum === 'OUT_OF_SERVICE' || selectedLocker.durum === 'MAINTENANCE' ? (
                  <div className="ekp-key-warn" style={{ alignItems: 'flex-start' }}>
                    <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>
                      Bu dolap <strong>{LOCKER_STATUS_LABELS[selectedLocker.durum]}</strong> durumunda olduğu için öğrenci ataması yapılamaz.
                      {floor?.role.is_admin ? ' Atama yapmak için aşağıdan durumunu "Müsait" yapın.' : ''}
                    </span>
                  </div>
                ) : (
                  <>
                    <span style={{ fontSize: 12, color: 'var(--ekp-muted)' }}>Bu dolap boş — öğrenci ata:</span>
                    <input
                      className="ekp-input"
                      style={{ minHeight: 34 }}
                      placeholder="Öğrenci ara…"
                      value={lockerStuQ}
                      onChange={(e) => setLockerStuQ(e.target.value)}
                    />
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ekp-muted)' }}>
                      <input type="checkbox" checked={lockerStuKeyGiven} onChange={(e) => setLockerStuKeyGiven(e.target.checked)} />
                      Anahtar teslim edildi
                    </label>
                    {!lockerStuKeyGiven && (
                      <div className="ekp-key-warn">
                        <AlertTriangle size={14} />
                        <span>Anahtar teslimi işaretlenmedi — atama <strong>&ldquo;Bekliyor&rdquo;</strong> olarak kaydedilecek.</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 200, overflowY: 'auto' }}>
                      {lockerStuList.filter((s) => !s.locker).slice(0, 15).map((st) => (
                        <button
                          key={st.ogrenci_id}
                          type="button"
                          className="ekp-item-row"
                          disabled={busy}
                          onClick={() =>
                            void handleAssignLockerToStudent(st.ogrenci_id, selectedLocker.id, lockerStuKeyGiven, st.ad_soyad)
                          }
                        >
                          <span style={{ fontSize: 12.5, fontWeight: 600 }}>{st.ad_soyad}</span>
                          <span className="ekp-chip">Ata</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>

              {floor?.role.is_admin && (
                <div>
                  <div className="ekp-section-label"><span>Durum Değiştir</span></div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    {(['AVAILABLE', 'MAINTENANCE', 'OUT_OF_SERVICE'] as LockerStatus[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        className={`ekp-btn is-sm ${selectedLocker.durum === st ? 'is-primary' : ''}`}
                        disabled={busy}
                        onClick={() => void handleLockerStatus(selectedLocker, st)}
                      >
                        {LOCKER_STATUS_LABELS[st]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            /* 4) Varsayılan: "Şimdi İlgilen" Aksiyon Kuyruğu */
            <>
              <div className="ekp-rail-head">
                <h2 className="ekp-rail-title">Şimdi İlgilen</h2>
                <span className={`ekp-chip ${inboxTotal > 0 ? 'is-warn' : 'is-good'}`}>
                  {inboxTotal > 0 ? `${inboxTotal} iş` : 'Tertemiz'}
                </span>
              </div>

              {/* Anahtar Bekleyenler */}
              {(floor?.inbox.pending_keys.length ?? 0) > 0 && (
                <div>
                  <div className="ekp-section-label">
                    <span>Anahtar Bekleyenler</span>
                    <span>{floor?.inbox.pending_keys_total}</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {floor?.inbox.pending_keys.slice(0, 5).map((k) => (
                      <div key={k.assignment_id} className="ekp-item-row" style={{ cursor: 'default' }}>
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 12.5 }}>{k.ogrenci_adi}</div>
                          <div style={{ fontSize: 11, color: 'var(--ekp-muted)' }}>Dolap {k.dolap_no}</div>
                        </div>
                        <button
                          type="button"
                          className="ekp-btn is-sm is-good"
                          onClick={() => void handleKeyToggle(k.assignment_id, 'PENDING')}
                        >
                          <Check size={12} /> Teslim
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Geçici Oturmalar */}
              {(floor?.inbox.temp_active.length ?? 0) > 0 && (
                <div>
                  <div className="ekp-section-label">
                    <span>Geçici Oturmalar</span>
                    <span>{floor?.inbox.temp_active.length}</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {floor?.inbox.temp_active.slice(0, 5).map((t) => (
                      <div key={t.id} className="ekp-item-row" style={{ cursor: 'default' }}>
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 12.5 }}>{t.ogrenci_adi}</div>
                          <div style={{ fontSize: 11, color: 'var(--ekp-muted)' }}>
                            <Clock size={10} style={{ verticalAlign: 'middle' }} /> {t.hall_adi} · {t.masa_no}
                          </div>
                        </div>
                        <span className="ekp-chip is-coral">Aktif</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Masası Olmayan Mevcut Öğrenciler */}
              <div>
                <div className="ekp-section-label">
                  <span>Masası Olmayanlar</span>
                  <span>{floor?.inbox.unassigned_count ?? 0}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {(floor?.inbox.unassigned_students.slice(0, 8) || []).map((st) => (
                    <button
                      key={st.ogrenci_id}
                      type="button"
                      className="ekp-item-row"
                      onClick={() => {
                        setLayer('seats');
                        setPlacingStudent({ ogrenci_id: st.ogrenci_id, ad_soyad: st.ad_soyad, mode: 'permanent' });
                      }}
                    >
                      <span style={{ fontWeight: 600, fontSize: 12.5 }}>{st.ad_soyad}</span>
                      <span className="ekp-chip">Yerleştir</span>
                    </button>
                  ))}
                  {(floor?.inbox.unassigned_count ?? 0) === 0 && (
                    <span style={{ fontSize: 12.5, color: 'var(--ekp-muted)' }}>Tüm öğrencilerin masası var.</span>
                  )}
                </div>
              </div>
            </>
          )}
        </aside>
      </div>

      {toast && (
        <div className={`ekp-toast ${toast.type === 'error' ? 'is-error' : 'is-success'}`} role="status">
          {toast.msg}
        </div>
      )}

      <AddHallModal
        open={addHallOpen}
        onClose={() => setAddHallOpen(false)}
        onDone={(newId, msg) => {
          notify('success', msg);
          setHallId(newId);
          void load({ hall: newId });
        }}
        onError={(m) => notify('error', m)}
      />

      {floor?.selected_hall && (
        <AddSeatsModal
          open={addSeatsOpen}
          hallId={floor.selected_hall.id}
          hallName={floor.selected_hall.ad}
          suggestedStart={floor.seats.length + 1}
          onClose={() => setAddSeatsOpen(false)}
          onDone={(msg) => {
            notify('success', msg);
            void load();
          }}
          onError={(m) => notify('error', m)}
        />
      )}

      <EditHallModal
        open={Boolean(editingHall)}
        hall={editingHall}
        onClose={() => setEditingHall(null)}
        onDone={(msg) => {
          notify('success', msg);
          void load();
        }}
        onRequestDelete={(hall) => {
          setEditingHall(null);
          setDeletingHall(hall);
        }}
        onError={(m) => notify('error', m)}
      />

      <EditSeatModal
        open={Boolean(editingSeat)}
        hallId={floor?.selected_hall?.id || ''}
        seat={editingSeat}
        onClose={() => setEditingSeat(null)}
        onDone={(msg) => {
          notify('success', msg);
          void load();
        }}
        onRequestDelete={(seat) => {
          setEditingSeat(null);
          setDeletingSeat(seat);
        }}
        onError={(m) => notify('error', m)}
      />

      <EtutConfirmModal
        open={Boolean(deletingHall)}
        title="Salonu Sil"
        message={`"${deletingHall?.ad || ''}" salonunu silmek istediğinize emin misiniz? Bu işlem geri alınamaz.`}
        confirmLabel="Salonu Sil"
        danger
        loading={busy}
        onCancel={() => setDeletingHall(null)}
        onConfirm={() => void handleConfirmDeleteHall()}
      />

      <EtutConfirmModal
        open={Boolean(deletingSeat)}
        title="Masayı Sil"
        message={`"Masa ${deletingSeat?.masa_no || ''}" masasını silmek istediğinize emin misiniz?`}
        confirmLabel="Masayı Sil"
        danger
        loading={busy}
        onCancel={() => setDeletingSeat(null)}
        onConfirm={() => void handleConfirmDeleteSeat()}
      />

      <AddLockersModal
        open={addLockersOpen}
        suggestedStart={(floor?.lockers.length || 0) + 1}
        onClose={() => setAddLockersOpen(false)}
        onDone={(msg) => {
          notify('success', msg);
          void load();
        }}
        onError={(m) => notify('error', m)}
      />

      <QuickExemptionModal
        open={Boolean(quickIzinTarget)}
        studentId={quickIzinTarget?.id ?? null}
        studentName={quickIzinTarget?.name || ''}
        onClose={() => setQuickIzinTarget(null)}
        onDone={(msg) => {
          notify('success', msg);
          void load();
        }}
        onError={(m) => notify('error', m)}
      />

      {zoomPhoto &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="ekp-lightbox-overlay"
            role="dialog"
            aria-modal="true"
            aria-label={`${zoomPhoto.name} profil fotoğrafı`}
            onClick={() => setZoomPhoto(null)}
          >
            <div className="ekp-lightbox-card" onClick={(e) => e.stopPropagation()}>
              <div className="ekp-lightbox-head">
                <div>
                  <h3 className="ekp-lightbox-title">{zoomPhoto.name}</h3>
                  <div className="ekp-lightbox-sub">{zoomPhoto.sub}</div>
                </div>
                <button
                  type="button"
                  className="ekp-lb-btn"
                  onClick={() => setZoomPhoto(null)}
                  aria-label="Kapat"
                >
                  <X size={16} />
                </button>
              </div>
              <div
                className="ekp-lightbox-stage"
                onWheel={(e) => {
                  e.preventDefault();
                  const delta = e.deltaY < 0 ? 0.25 : -0.25;
                  setZoomScale((z) => {
                    const next = Math.min(3, Math.max(1, Number((z + delta).toFixed(2))));
                    if (next <= 1) setZoomPan({ x: 0, y: 0 });
                    return next;
                  });
                }}
              >
                <img
                  src={zoomPhoto.url}
                  alt={zoomPhoto.name}
                  draggable={false}
                  className={`ekp-lightbox-img ${zoomScale > 1 ? 'is-zoomed' : ''} ${isPanning ? 'is-dragging' : ''}`}
                  style={{ transform: `translate(${zoomPan.x}px, ${zoomPan.y}px) scale(${zoomScale})` }}
                  onDoubleClick={() => {
                    if (zoomScale > 1) {
                      setZoomScale(1);
                      setZoomPan({ x: 0, y: 0 });
                    } else {
                      setZoomScale(2);
                    }
                  }}
                  onPointerDown={(e) => {
                    if (zoomScale <= 1) return;
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setIsPanning(true);
                    panOriginRef.current = { px: e.clientX, py: e.clientY, ox: zoomPan.x, oy: zoomPan.y };
                  }}
                  onPointerMove={(e) => {
                    if (!isPanning || !panOriginRef.current) return;
                    const { px, py, ox, oy } = panOriginRef.current;
                    setZoomPan({ x: ox + (e.clientX - px), y: oy + (e.clientY - py) });
                  }}
                  onPointerUp={(e) => {
                    if (isPanning) {
                      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
                      setIsPanning(false);
                      panOriginRef.current = null;
                    }
                  }}
                  onPointerCancel={() => {
                    setIsPanning(false);
                    panOriginRef.current = null;
                  }}
                />
                <div className="ekp-lightbox-hint">
                  {zoomScale > 1
                    ? 'Fareyle sürükleyerek oynatın · Çift tık: sıfırla'
                    : 'Tekerlekle veya + ile yakınlaştırın · Çift tık: %200'}
                </div>
              </div>
              <div className="ekp-lightbox-foot">
                <div className="ekp-lightbox-controls">
                  <button
                    type="button"
                    className="ekp-lb-btn"
                    disabled={zoomScale <= 1}
                    onClick={() => {
                      setZoomScale((z) => {
                        const next = Math.max(1, Number((z - 0.5).toFixed(1)));
                        if (next <= 1) setZoomPan({ x: 0, y: 0 });
                        return next;
                      });
                    }}
                    aria-label="Uzaklaştır"
                  >
                    <ZoomOut size={14} />
                  </button>
                  <span style={{ fontSize: 12, fontWeight: 700, minWidth: 44, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                    {Math.round(zoomScale * 100)}%
                  </span>
                  <button
                    type="button"
                    className="ekp-lb-btn"
                    disabled={zoomScale >= 3}
                    onClick={() => setZoomScale((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
                    aria-label="Yakınlaştır"
                  >
                    <ZoomIn size={14} />
                  </button>
                  <button
                    type="button"
                    className="ekp-lb-btn"
                    disabled={zoomScale === 1 && zoomPan.x === 0 && zoomPan.y === 0}
                    onClick={() => {
                      setZoomScale(1);
                      setZoomPan({ x: 0, y: 0 });
                    }}
                    aria-label="Sıfırla"
                  >
                    <RotateCcw size={13} />
                  </button>
                </div>
                <div className="ekp-lb-upload-wrap">
                  <span aria-hidden="true" style={{ fontSize: 12, color: '#cbd5e1' }}>Fotoğrafı değiştir</span>
                  <div className="ekp-lb-upload-slot">
                    <ProfilFotoUpload
                      ogrenciId={zoomPhoto.studentId}
                      currentPhoto={zoomPhoto.url}
                      studentName={zoomPhoto.name}
                      variant="cell"
                      onSuccess={(url) => handlePhotoUpdated(zoomPhoto.studentId, url)}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* ─── Sağ-Tık (Context) Menü ─── */}
      {ctxMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={ctxMenuRef}
            className="ekp-ctx-menu"
            role="menu"
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="ekp-ctx-head">
              <div className="ekp-ctx-title">
                Masa {ctxMenu.seat.masa_no}
                {ctxMenu.seat.student ? ` · ${ctxMenu.seat.student.ad_soyad}` : ` · ${ctxMenu.seat.visual_state === 'maintenance' ? 'Bakımda' : 'Boş'}`}
              </div>
              <div className="ekp-ctx-sub">{floor?.selected_hall?.ad || 'Salon'}</div>
            </div>

            {ctxMenu.seat.student ? (
              <>
                <button
                  type="button"
                  className="ekp-ctx-item"
                  onClick={() => {
                    setQuickIzinTarget({ id: ctxMenu.seat.student!.id, name: ctxMenu.seat.student!.ad_soyad });
                    setCtxMenu(null);
                  }}
                >
                  <span className="ekp-ctx-item-left"><Plus size={14} /> İzin Ver</span>
                  <span className="ekp-kbd">İ</span>
                </button>
                {ctxMenu.seat.assignment_id && (
                  <button
                    type="button"
                    className="ekp-ctx-item"
                    onClick={() => {
                      setMovingAssignment({
                        assignmentId: ctxMenu.seat.assignment_id!,
                        studentName: ctxMenu.seat.student!.ad_soyad,
                        fromMasa: ctxMenu.seat.masa_no,
                      });
                      setCtxMenu(null);
                    }}
                  >
                    <span className="ekp-ctx-item-left"><ArrowLeftRight size={14} /> Başka Masaya Taşı</span>
                    <span className="ekp-kbd">T</span>
                  </button>
                )}
                {ctxMenu.seat.locker && (
                  <button
                    type="button"
                    className="ekp-ctx-item"
                    onClick={() => {
                      void handleKeyToggle(ctxMenu.seat.locker!.assignment_id, ctxMenu.seat.locker!.anahtar_durumu);
                      setCtxMenu(null);
                    }}
                  >
                    <span className="ekp-ctx-item-left">
                      <KeyRound size={14} />
                      {ctxMenu.seat.locker.anahtar_durumu === 'GIVEN' ? 'Anahtarı İade Al' : 'Anahtarı Teslim Et'}
                    </span>
                  </button>
                )}
                {canShow360(ctxMenu.seat.student) && (
                  <Link
                    href={student360Href(isCoachMode, ctxMenu.seat.student.id)}
                    className="ekp-ctx-item"
                    onClick={() => setCtxMenu(null)}
                  >
                    <span className="ekp-ctx-item-left"><ExternalLink size={14} /> 360° Profil</span>
                  </Link>
                )}
                <div className="ekp-ctx-sep" />
                {floor?.role.is_admin && (
                  <button
                    type="button"
                    className="ekp-ctx-item"
                    onClick={() => {
                      setEditingSeat(ctxMenu.seat);
                      setCtxMenu(null);
                    }}
                  >
                    <span className="ekp-ctx-item-left"><Pencil size={14} /> Masayı Düzenle</span>
                  </button>
                )}
                <button
                  type="button"
                  className="ekp-ctx-item is-danger"
                  onClick={() => {
                    const target = ctxMenu.seat;
                    setSelectedSeatId(target.id);
                    setSeatReleaseTarget(target);
                    setCtxMenu(null);
                  }}
                >
                  <span className="ekp-ctx-item-left"><X size={14} /> Masayı Bırak</span>
                </button>
              </>
            ) : ctxMenu.seat.visual_state === 'maintenance' ? (
              floor?.role.is_admin ? (
                <>
                  <button
                    type="button"
                    className="ekp-ctx-item"
                    onClick={() => {
                      void handleSeatMaintenanceToggle(ctxMenu.seat, 'AVAILABLE');
                      setCtxMenu(null);
                    }}
                  >
                    <span className="ekp-ctx-item-left"><Check size={14} /> Müsait Yap (Bakımdan Çıkar)</span>
                  </button>
                  <button
                    type="button"
                    className="ekp-ctx-item"
                    onClick={() => {
                      setEditingSeat(ctxMenu.seat);
                      setCtxMenu(null);
                    }}
                  >
                    <span className="ekp-ctx-item-left"><Pencil size={14} /> Masayı Düzenle</span>
                  </button>
                  <div className="ekp-ctx-sep" />
                  <button
                    type="button"
                    className="ekp-ctx-item is-danger"
                    onClick={() => {
                      setDeletingSeat(ctxMenu.seat);
                      setCtxMenu(null);
                    }}
                  >
                    <span className="ekp-ctx-item-left"><Trash2 size={14} /> Masayı Sil</span>
                  </button>
                </>
              ) : (
                <div style={{ padding: '6px 10px', fontSize: 12, color: 'var(--ekp-muted)' }}>Bakımdaki masa</div>
              )
            ) : (
              <>
                <button
                  type="button"
                  className="ekp-ctx-item"
                  onClick={() => {
                    setPickerMode('permanent');
                    setSelectedSeatId(ctxMenu.seat.id);
                    setCtxMenu(null);
                  }}
                >
                  <span className="ekp-ctx-item-left"><UserPlus size={14} /> Öğrenci Yerleştir (Kalıcı)</span>
                </button>
                <button
                  type="button"
                  className="ekp-ctx-item"
                  onClick={() => {
                    setPickerMode('temp');
                    setSelectedSeatId(ctxMenu.seat.id);
                    setCtxMenu(null);
                  }}
                >
                  <span className="ekp-ctx-item-left"><Clock size={14} /> Geçici Oturma (2 sa)</span>
                </button>
                {floor?.role.is_admin && (
                  <>
                    <div className="ekp-ctx-sep" />
                    <button
                      type="button"
                      className="ekp-ctx-item"
                      onClick={() => {
                        setEditingSeat(ctxMenu.seat);
                        setCtxMenu(null);
                      }}
                    >
                      <span className="ekp-ctx-item-left"><Pencil size={14} /> Masayı Düzenle</span>
                    </button>
                    <button
                      type="button"
                      className="ekp-ctx-item"
                      onClick={() => {
                        void handleSeatMaintenanceToggle(ctxMenu.seat, 'MAINTENANCE');
                        setCtxMenu(null);
                      }}
                    >
                      <span className="ekp-ctx-item-left"><Wrench size={14} /> Bakıma Al</span>
                    </button>
                    <button
                      type="button"
                      className="ekp-ctx-item is-danger"
                      onClick={() => {
                        setDeletingSeat(ctxMenu.seat);
                        setCtxMenu(null);
                      }}
                    >
                      <span className="ekp-ctx-item-left"><Trash2 size={14} /> Masayı Sil</span>
                    </button>
                  </>
                )}
              </>
            )}
          </div>,
          document.body,
        )}

      {/* ─── Klavye Kısayolları Rehberi Modalı ─── */}
      <EtutOverlay
        open={shortcutsOpen}
        title="Klavye Kısayolları"
        onClose={() => setShortcutsOpen(false)}
        footer={
          <button type="button" className="etut-btn is-primary" onClick={() => setShortcutsOpen(false)}>
            Tamam
          </button>
        }
      >
        <div className="ekp-shortcut-grid">
          <div className="ekp-shortcut-row"><span>Arama kutusuna odaklan</span><span className="ekp-kbd">/</span></div>
          <div className="ekp-shortcut-row"><span>Salonlar / Dolaplar geçişi</span><span className="ekp-kbd">D</span></div>
          <div className="ekp-shortcut-row"><span>Kat planını yenile</span><span className="ekp-kbd">R</span></div>
          <div className="ekp-shortcut-row"><span>Kısayol rehberini aç / kapat</span><span className="ekp-kbd">?</span></div>
          <div className="ekp-shortcut-row"><span>Aramada tek sonucu seç</span><span className="ekp-kbd">Enter</span></div>
          <div className="ekp-shortcut-row"><span>Masayı sürükleyip taşı</span><span className="ekp-kbd">Sürükle</span></div>
          <div className="ekp-shortcut-row"><span>Seçili öğrenciyi taşı</span><span className="ekp-kbd">T</span></div>
          <div className="ekp-shortcut-row"><span>Seçili öğrenciye izin ver</span><span className="ekp-kbd">İ</span></div>
          <div className="ekp-shortcut-row"><span>Kapat / seçimi temizle</span><span className="ekp-kbd">Esc</span></div>
          <div className="ekp-shortcut-row"><span>Hızlı masa işlemleri</span><span className="ekp-kbd">Sağ Tık</span></div>
        </div>
      </EtutOverlay>

      {/* ─── Ortada Belirgin Masa Bırakma Onay Penceresi ─── */}
      <EtutOverlay
        open={Boolean(seatReleaseTarget)}
        title="Masayı Bırak"
        onClose={() => setSeatReleaseTarget(null)}
        footer={
          <>
            <button type="button" className="etut-btn" onClick={() => setSeatReleaseTarget(null)}>
              Vazgeç
            </button>
            <button
              type="button"
              className="etut-btn is-danger"
              disabled={busy}
              onClick={() => seatReleaseTarget && void handleReleaseSeat(seatReleaseTarget)}
            >
              {busy ? 'İşleniyor…' : 'Evet, Masayı Bırak'}
            </button>
          </>
        }
      >
        {seatReleaseTarget && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 14 }}>
              <strong>{seatReleaseTarget.student?.ad_soyad || 'Öğrenci'}</strong>{' '}
              <strong>Masa {seatReleaseTarget.masa_no}</strong> atamasından kaldırılacak.
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--etut-muted)' }}>
              {seatReleaseTarget.temp_id
                ? 'Geçici oturma kaydı sonlandırılacak ve masa müsait olacak.'
                : 'Kalıcı masa ataması sonlandırılacak ve masa tekrar boş (yeşil) görünecek.'}
            </div>
          </div>
        )}
      </EtutOverlay>

      {/* ─── Ortada Belirgin Dolap Bırakma & Anahtar İade Penceresi ─── */}
      <EtutOverlay
        open={Boolean(lockerReleaseTarget)}
        title={lockerReleaseTarget ? `Dolap ${lockerReleaseTarget.dolap_no} · Bırak` : 'Dolabı Bırak'}
        onClose={() => {
          setLockerReleaseTarget(null);
          setReturnKeyChecked(false);
          setRefundDepositChecked(false);
        }}
        footer={
          <>
            <button
              type="button"
              className="etut-btn"
              onClick={() => {
                setLockerReleaseTarget(null);
                setReturnKeyChecked(false);
                setRefundDepositChecked(false);
              }}
            >
              Vazgeç
            </button>
            <button
              type="button"
              className="etut-btn is-danger"
              disabled={busy}
              onClick={() => lockerReleaseTarget && void handleReleaseLocker(lockerReleaseTarget)}
            >
              {lockerReleaseTarget?.aktif_atama?.anahtar_durumu === 'GIVEN' && returnKeyChecked
                ? 'Anahtarı Aldım & Bırak'
                : 'Evet, Dolabı Bırak'}
            </button>
          </>
        }
      >
        {lockerReleaseTarget && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 14 }}>
              <strong>{lockerReleaseTarget.aktif_atama?.ogrenci_adi}</strong> öğrencisinin{' '}
              <strong>Dolap {lockerReleaseTarget.dolap_no}</strong> ataması sonlandırılacak.
            </div>
            {lockerReleaseTarget.aktif_atama?.anahtar_durumu === 'GIVEN' && (
              <>
                <div className="ekp-key-danger">
                  <AlertTriangle size={16} />
                  <span>Anahtar öğrencide görünüyor! Dolabı bırakmadan önce anahtarı geri aldığınızdan emin olun.</span>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={returnKeyChecked}
                    onChange={(e) => setReturnKeyChecked(e.target.checked)}
                  />
                  Anahtarı teslim aldım (İade Edildi işaretle)
                </label>
              </>
            )}
            {Boolean(
              lockerReleaseTarget.aktif_atama?.depozit_odendi &&
              !lockerReleaseTarget.aktif_atama?.depozit_iade_edildi,
            ) && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={refundDepositChecked}
                  onChange={(e) => setRefundDepositChecked(e.target.checked)}
                />
                Depozit iade edildi ({lockerReleaseTarget.aktif_atama?.depozit_odendi} TL)
              </label>
            )}
          </div>
        )}
      </EtutOverlay>
    </div>
  );
}
