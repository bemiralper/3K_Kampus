'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  LayoutGrid,
  List,
  Plus,
  Search,
  X,
} from 'lucide-react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import UnsavedChangesModal from '@/components/UnsavedChangesModal';
import SinavDetailModal from '@/components/landing/SinavDetailModal';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { WEBSITE_IMAGE_GUIDELINES } from '@/lib/website-image-guidelines';
import { sinavTurBadge, sinavTurColor, sinavTurLabel } from '@/lib/landing-theme';
import {
  SINAV_TABS,
  defaultTurForTab,
  filterSinavByTab,
  sinavTabById,
  type SinavTabId,
} from '@/lib/sinav-takvim';
import type { SinavGorselArsiv, SinavTakvim, SinavTakvimWrite } from '@/lib/website-api';
import { resolveMediaUrl, websiteAdminApi } from '@/lib/website-api';
import ArchivePickerModal from './sinav-takvim/ArchivePickerModal';
import ConfirmActionModal from './sinav-takvim/ConfirmActionModal';
import ExamFormModal, { type FormState, type GunForm } from './sinav-takvim/ExamFormModal';
import { getExamRowWarnings } from './sinav-takvim/consistency';
import s from '@/components/olcme/deneme/denemeTakvim.module.css';

const MONTH_NAMES = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
];
const MONTH_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const WEEKDAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

function fmtDay(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${MONTH_SHORT[m - 1]} ${y}`;
}

function clock(value?: string | null) {
  return value ? value.slice(0, 5) : '';
}

type ToastOptions = {
  undoLabel?: string;
  onUndo?: () => void | Promise<void>;
};

type SinavCalendarAdminProps = {
  sinavlar: SinavTakvim[];
  canWrite?: boolean;
  onReload: () => void | Promise<void>;
  onMessage?: (msg: string, type?: 'success' | 'error', options?: ToastOptions) => void;
};

let gunSeq = 0;
function nextGunKey() {
  gunSeq += 1;
  return `gun-${gunSeq}`;
}

function blankGun(partial?: Partial<Pick<GunForm, 'tarih' | 'saat' | 'saat_bitis' | 'id'>>): GunForm {
  return {
    key: nextGunKey(),
    id: partial?.id,
    tarih: partial?.tarih || '',
    saat: partial?.saat || '',
    saat_bitis: partial?.saat_bitis || '',
  };
}

const EMPTY_FORM: FormState = {
  tur: 'LGS',
  kapsam: 'turkiye_geneli',
  baslik: '',
  yayin_adi: '',
  aciklama: '',
  aktif: true,
  gunler: [],
};

function formSnapshot(form: FormState, arsivId: number | null, imageTouched: boolean) {
  return JSON.stringify({
    ...form,
    _arsiv: arsivId ?? 0,
    _arsivTouch: imageTouched,
  });
}

function sameExam(exam: SinavTakvim, other: SinavTakvim) {
  return Boolean(exam.grup_id) && exam.grup_id === other.grup_id;
}

function examDays(exam: SinavTakvim, all: SinavTakvim[]) {
  const rows = exam.grup_id ? all.filter(item => sameExam(exam, item)) : [exam];
  const list = rows.length ? rows : [exam];
  return [...list].sort((a, b) => a.tarih.localeCompare(b.tarih) || (a.saat || '').localeCompare(b.saat || ''));
}

function examToForm(exam: SinavTakvim, all: SinavTakvim[]): FormState {
  return {
    tur: exam.tur,
    kapsam: exam.kapsam,
    baslik: exam.baslik,
    yayin_adi: exam.yayin_adi || '',
    aciklama: exam.aciklama || '',
    aktif: exam.aktif !== false,
    gunler: examDays(exam, all).map(day =>
      blankGun({
        id: day.id,
        tarih: day.tarih,
        saat: day.saat || '',
        saat_bitis: day.saat_bitis || '',
      }),
    ),
  };
}

type ConfirmState = {
  title: string;
  description: string;
  confirmLabel: string;
  action: () => Promise<void>;
} | null;

export default function SinavCalendarAdmin({
  sinavlar,
  canWrite = true,
  onReload,
  onMessage,
}: SinavCalendarAdminProps) {
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const [tab, setTab] = useState<SinavTabId>('yks');
  const [month, setMonth] = useState(today.getMonth());
  const [year, setYear] = useState(today.getFullYear());
  const [viewMode, setViewMode] = useState<'ay' | 'liste'>('ay');

  // Filtreler
  const [searchQuery, setSearchQuery] = useState('');
  const [kapsamFilter, setKapsamFilter] = useState<'all' | 'turkiye_geneli' | 'yerel'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'aktif' | 'taslak'>('all');
  const [yayinFilter, setYayinFilter] = useState<string>('all');
  const [showAllExams, setShowAllExams] = useState(false);

  // Form / modallar
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Drag & Drop
  const [dragExamId, setDragExamId] = useState<number | null>(null);
  const [dropDateKey, setDropDateKey] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<number | null>(null);

  // Görsel arşivi
  const [archive, setArchive] = useState<SinavGorselArsiv[]>([]);
  const [archiveQuery, setArchiveQuery] = useState('');
  const [selectedArsivId, setSelectedArsivId] = useState<number | null>(null);
  const [imageTouched, setImageTouched] = useState(false);
  const [showArchiveForm, setShowArchiveForm] = useState(false);
  const [archiveAd, setArchiveAd] = useState('');
  const [archiveEtiket, setArchiveEtiket] = useState('');
  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [editingArsivId, setEditingArsivId] = useState<number | null>(null);
  const [archiveSaving, setArchiveSaving] = useState(false);
  const [removingImage, setRemovingImage] = useState(false);
  const [removingLibraryId, setRemovingLibraryId] = useState<number | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [showPicker, setShowPicker] = useState(false);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const baselineRef = useRef('');
  const didLoadArchiveRef = useRef(false);

  const modalOpen = editId !== null;
  const dirty = modalOpen && formSnapshot(form, selectedArsivId, imageTouched) !== baselineRef.current;

  const { leaveDialogProps, requestNavigation } = useUnsavedChangesGuard({
    isDirty: dirty,
    title: 'Kaydedilmemiş değişiklik',
    message: 'Bu sınavdaki değişiklikler henüz kaydedilmedi. Çıkarsanız kaybolur.',
  });

  useEffect(() => {
    setShowAllExams(false);
    setYayinFilter('all');
  }, [tab]);

  const reloadArchive = useCallback(async () => {
    const res = await websiteAdminApi.listSinavGorseller();
    if (res.success && res.data) setArchive(res.data);
  }, []);

  useEffect(() => {
    if (didLoadArchiveRef.current) return;
    didLoadArchiveRef.current = true;
    void reloadArchive();
  }, [reloadArchive]);

  // Day-chooser dialog Escape support
  useEffect(() => {
    if (!selectedDate || editId !== null) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedDate(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedDate, editId]);

  const activeTab = sinavTabById(tab);
  const tabFiltered = useMemo(() => filterSinavByTab(sinavlar, tab), [sinavlar, tab]);

  const yayinOptions = useMemo(() => {
    const names = Array.from(
      new Set(tabFiltered.map(x => (x.yayin_adi || '').trim()).filter(Boolean)),
    ).sort((a, b) => a.localeCompare(b, 'tr'));
    return [{ value: 'all', label: 'Tüm yayınlar' }, ...names.map(n => ({ value: n, label: n }))];
  }, [tabFiltered]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr');
    return tabFiltered.filter(exam => {
      if (kapsamFilter !== 'all' && exam.kapsam !== kapsamFilter) return false;
      if (statusFilter === 'aktif' && exam.aktif === false) return false;
      if (statusFilter === 'taslak' && exam.aktif !== false) return false;
      if (yayinFilter !== 'all' && (exam.yayin_adi || '').trim() !== yayinFilter) return false;
      if (q) {
        const hay = `${exam.baslik} ${exam.yayin_adi || ''} ${exam.aciklama || ''}`.toLocaleLowerCase('tr');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tabFiltered, searchQuery, kapsamFilter, statusFilter, yayinFilter]);

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    kapsamFilter !== 'all' ||
    statusFilter !== 'all' ||
    yayinFilter !== 'all';

  const resetFilters = () => {
    setSearchQuery('');
    setKapsamFilter('all');
    setStatusFilter('all');
    setYayinFilter('all');
  };

  const counts = useMemo(() => {
    const map: Record<SinavTabId, number> = { yks: 0, sinif11: 0, lgs: 0, sinif7: 0 };
    SINAV_TABS.forEach(item => {
      map[item.id] = filterSinavByTab(sinavlar, item.id).length;
    });
    return map;
  }, [sinavlar]);

  const warningById = useMemo(() => {
    const map = new Map<number, number>();
    for (const exam of tabFiltered) {
      const count = getExamRowWarnings(exam, sinavlar).length;
      if (count > 0) map.set(exam.id, count);
    }
    return map;
  }, [tabFiltered, sinavlar]);

  const totalWarnings = warningById.size;
  const draftCount = useMemo(() => tabFiltered.filter(e => e.aktif === false).length, [tabFiltered]);

  const visibleArchive = useMemo(() => {
    const query = archiveQuery.trim().toLocaleLowerCase('tr');
    const current = form.yayin_adi.trim().toLocaleLowerCase('tr');
    const rows = query
      ? archive.filter(
          item =>
            item.ad.toLocaleLowerCase('tr').includes(query) ||
            item.etiketler.toLocaleLowerCase('tr').includes(query),
        )
      : archive;
    return [...rows].sort(
      (a, b) =>
        Number(b.ad.toLocaleLowerCase('tr') === current) -
          Number(a.ad.toLocaleLowerCase('tr') === current) || a.ad.localeCompare(b.ad, 'tr'),
    );
  }, [archive, archiveQuery, form.yayin_adi]);

  const byDate = useMemo(() => {
    const map: Record<string, SinavTakvim[]> = {};
    filtered.forEach(exam => {
      if (!map[exam.tarih]) map[exam.tarih] = [];
      map[exam.tarih].push(exam);
    });
    return map;
  }, [filtered]);

  const padDate = (d: number) =>
    `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  const firstDay = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  let startOffset = firstDay.getDay() - 1;
  if (startOffset < 0) startOffset = 6;

  const cells: (number | null)[] = [];
  for (let i = 0; i < startOffset; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);

  const openCreate = (dateKey: string) => {
    if (!canWrite) return;
    const nextForm: FormState = {
      ...EMPTY_FORM,
      tur: defaultTurForTab(tab),
      gunler: [blankGun({ tarih: dateKey })],
    };
    setEditId(0);
    setSelectedDate(dateKey);
    setSelectedArsivId(null);
    setImageTouched(false);
    setShowArchiveForm(false);
    setShowPreview(false);
    setShowPicker(false);
    setForm(nextForm);
    baselineRef.current = formSnapshot(nextForm, null, false);
  };

  const openEdit = (exam: SinavTakvim) => {
    const nextForm = examToForm(exam, sinavlar);
    const arsivId = exam.gorsel_arsiv_id ?? null;
    setEditId(exam.id);
    setSelectedDate(exam.tarih);
    setSelectedArsivId(arsivId);
    setImageTouched(false);
    setShowArchiveForm(false);
    setShowPreview(false);
    setShowPicker(false);
    setForm(nextForm);
    baselineRef.current = formSnapshot(nextForm, arsivId, false);
  };

  const closeForm = useCallback(() => {
    setEditId(null);
    setSelectedDate(null);
    setForm({ ...EMPTY_FORM, gunler: [] });
    setSelectedArsivId(null);
    setImageTouched(false);
    setShowArchiveForm(false);
    setShowPreview(false);
    setShowPicker(false);
    baselineRef.current = '';
  }, []);

  const updateGun = (key: string, patch: Partial<Pick<GunForm, 'tarih' | 'saat' | 'saat_bitis'>>) => {
    setForm(current => ({
      ...current,
      gunler: current.gunler.map(gun => (gun.key === key ? { ...gun, ...patch } : gun)),
    }));
  };

  const addGun = () => {
    setForm(current => {
      const last = current.gunler[current.gunler.length - 1];
      return {
        ...current,
        gunler: [...current.gunler, blankGun({ saat: last?.saat || '', saat_bitis: last?.saat_bitis || '' })],
      };
    });
  };

  const removeGun = (key: string) => {
    setForm(current => ({
      ...current,
      gunler: current.gunler.filter(gun => gun.key !== key),
    }));
  };

  const requestClose = useCallback(() => {
    if (saving || archiveSaving || removingImage || removingLibraryId !== null || copying) return;
    requestNavigation(() => closeForm());
  }, [saving, archiveSaving, removingImage, removingLibraryId, copying, requestNavigation, closeForm]);

  const requestTabChange = (next: SinavTabId) => {
    if (next === tab) return;
    requestNavigation(() => {
      closeForm();
      setTab(next);
    });
  };

  const save = async () => {
    if (!canWrite || saving) return;
    if (form.gunler.length === 0 || form.gunler.some(gun => !gun.tarih)) {
      onMessage?.('Her günün tarihi seçilmelidir', 'error');
      return;
    }
    const seen = new Set<string>();
    for (const gun of form.gunler) {
      if (gun.saat_bitis && !gun.saat) {
        onMessage?.('Bitiş saati için başlangıç saatini de seçin', 'error');
        return;
      }
      if (gun.saat && gun.saat_bitis && clock(gun.saat_bitis) <= clock(gun.saat)) {
        onMessage?.('Bitiş saati başlangıçtan sonra olmalıdır', 'error');
        return;
      }
      const key = `${gun.tarih}|${clock(gun.saat)}|${clock(gun.saat_bitis)}`;
      if (seen.has(key)) {
        onMessage?.('Aynı tarih ve saat iki kez yazılamaz', 'error');
        return;
      }
      seen.add(key);
    }

    const baslik = form.baslik.trim() || `${form.yayin_adi || form.tur} Deneme Sınavı`;
    const payload: SinavTakvimWrite = {
      tur: form.tur,
      kapsam: form.kapsam,
      baslik,
      yayin_adi: form.yayin_adi,
      aciklama: form.aciklama,
      aktif: form.aktif,
      ...(imageTouched ? { gorsel_arsiv_id: selectedArsivId } : {}),
      gunler: form.gunler.map(gun => ({
        ...(gun.id ? { id: gun.id } : {}),
        tarih: gun.tarih,
        saat: gun.saat || null,
        saat_bitis: gun.saat_bitis || null,
      })),
    };

    setSaving(true);
    try {
      const res =
        editId === 0
          ? await websiteAdminApi.saveSinavGroup(payload)
          : editId
            ? await websiteAdminApi.updateSinavGroup(editId, payload)
            : null;
      if (!res || !res.success || !res.data?.id) {
        onMessage?.(res?.error || 'Sınav kaydedilemedi', 'error');
        return;
      }
      baselineRef.current = formSnapshot(form, selectedArsivId, false);
      onMessage?.(editId === 0 ? 'Sınav eklendi' : 'Sınav güncellendi', 'success');
      await onReload();
      closeForm();
    } catch {
      onMessage?.('İşlem tamamlanamadı. Kaydı kontrol edip tekrar deneyin.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyToDate = async (targetDate: string) => {
    if (!canWrite || !editId || editId <= 0 || copying) return;
    setCopying(true);
    try {
      const res = await websiteAdminApi.copySinav(editId, { tarih: targetDate });
      if (!res.success || !res.data) {
        onMessage?.(res.error || 'Sınav kopyalanamadı', 'error');
        return;
      }
      await onReload();
      onMessage?.(`Sınav ${fmtDay(targetDate)} tarihine kopyalandı`, 'success');
      closeForm();
    } finally {
      setCopying(false);
    }
  };

  const runConfirm = async () => {
    if (!confirmState || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirmState.action();
      setConfirmState(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const requestDeleteExam = () => {
    if (!canWrite || !editId || editId <= 0 || saving) return;
    const editingExam = sinavlar.find(exam => exam.id === editId);
    const dayCount = editingExam ? examDays(editingExam, sinavlar).length : form.gunler.length;
    setConfirmState({
      title: 'Sınavı sil',
      description:
        dayCount > 1
          ? `Bu sınavın ${dayCount} günü birden kalıcı olarak silinecek. Devam edilsin mi?`
          : 'Bu sınav kaydı kalıcı olarak silinecek. Devam edilsin mi?',
      confirmLabel: dayCount > 1 ? `${dayCount} günü sil` : 'Sınavı sil',
      action: async () => {
        const res = await websiteAdminApi.removeSinavGroup(editId);
        if (!res.success) {
          onMessage?.(res.error || 'Silinemedi', 'error');
          return;
        }
        closeForm();
        onMessage?.('Sınav silindi', 'success');
        await onReload();
      },
    });
  };

  const requestRemoveSavedImage = () => {
    if (!canWrite || !editId || editId <= 0) return;
    const editingExam = sinavlar.find(exam => exam.id === editId);
    const dayCount = editingExam ? examDays(editingExam, sinavlar).length : 1;
    setConfirmState({
      title: 'Görseli sınavdan kaldır',
      description:
        dayCount > 1
          ? `Görsel bu sınavın ${dayCount} gününden de kaldırılacak. Arşivdeki dosya durur.`
          : 'Görsel bu sınavdan kaldırılacak. Arşivdeki dosya durur.',
      confirmLabel: 'Kaldır',
      action: async () => {
        setRemovingImage(true);
        try {
          const res = await websiteAdminApi.removeSinavImage(editId);
          if (!res.success) {
            onMessage?.(res.error || 'Görsel kaldırılamadı', 'error');
            return;
          }
          setSelectedArsivId(null);
          setImageTouched(false);
          baselineRef.current = formSnapshot(form, null, false);
          await onReload();
          onMessage?.('Görsel sınavdan kaldırıldı', 'success');
        } finally {
          setRemovingImage(false);
        }
      },
    });
  };

  const requestRemoveArchiveItem = (item: SinavGorselArsiv) => {
    if (!canWrite || removingLibraryId !== null) return;
    setConfirmState({
      title: 'Arşivden görsel sil',
      description:
        item.kullanim > 0
          ? `«${item.ad}» ${item.kullanim} sınavda kullanılıyor. Silinirse o sınavlardan da kalkar.`
          : `«${item.ad}» arşivden kalıcı olarak silinecek.`,
      confirmLabel: 'Arşivden sil',
      action: async () => {
        setRemovingLibraryId(item.id);
        try {
          const res = await websiteAdminApi.removeSinavGorsel(item.id);
          if (!res.success) {
            onMessage?.(res.error || 'Arşivden silinemedi', 'error');
            return;
          }
          if (selectedArsivId === item.id) {
            setSelectedArsivId(null);
            setImageTouched(true);
          }
          if (editingArsivId === item.id) resetArchiveForm();
          await reloadArchive();
          await onReload();
          onMessage?.('Görsel arşivden silindi', 'success');
        } finally {
          setRemovingLibraryId(null);
        }
      },
    });
  };

  // Drag & Drop handlers
  const handleDropOnDate = async (targetDate: string) => {
    setDropDateKey(null);
    if (!canWrite || dragExamId === null || movingId !== null) return;
    const exam = sinavlar.find(x => x.id === dragExamId);
    setDragExamId(null);
    if (!exam || exam.tarih === targetDate) return;

    const oldDate = exam.tarih;
    const clash = sinavlar.find(
      other =>
        other.id !== exam.id &&
        other.tarih === targetDate &&
        other.tur === exam.tur &&
        clock(other.saat) === clock(exam.saat),
    );
    if (clash) {
      onMessage?.(
        `${fmtDay(targetDate)} ${clock(exam.saat)} saatinde zaten "${clash.baslik}" var.`,
        'error',
      );
      return;
    }

    setMovingId(exam.id);
    try {
      const res = await websiteAdminApi.moveSinavDay(exam.id, targetDate);
      if (!res.success) {
        onMessage?.(res.error || 'Sınav taşınamadı', 'error');
        return;
      }
      await onReload();
      onMessage?.(`${exam.baslik} → ${fmtDay(targetDate)} tarihine taşındı`, 'success', {
        undoLabel: 'Geri al',
        onUndo: async () => {
          const undoRes = await websiteAdminApi.moveSinavDay(exam.id, oldDate);
          if (!undoRes.success) {
            onMessage?.(undoRes.error || 'Geri alma başarısız', 'error');
            return;
          }
          await onReload();
          onMessage?.(`${exam.baslik} tekrar ${fmtDay(oldDate)} tarihine alındı`, 'success');
        },
      });
    } finally {
      setMovingId(null);
    }
  };

  const resetArchiveForm = () => {
    setShowArchiveForm(false);
    setEditingArsivId(null);
    setArchiveAd('');
    setArchiveEtiket('');
    setArchiveFile(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const openArchiveForm = (item?: SinavGorselArsiv) => {
    setEditingArsivId(item?.id ?? null);
    setArchiveAd(item?.ad ?? form.yayin_adi.trim());
    setArchiveEtiket(item?.etiketler ?? form.tur);
    setArchiveFile(null);
    if (fileRef.current) fileRef.current.value = '';
    setShowArchiveForm(true);
  };

  const saveArchiveItem = async () => {
    if (archiveSaving) return;
    const g = WEBSITE_IMAGE_GUIDELINES.sinav;
    const ad = archiveAd.trim();
    if (!ad) {
      onMessage?.('Görsel adı yazın', 'error');
      return;
    }
    if (!editingArsivId && !archiveFile) {
      onMessage?.('Bir görsel dosyası seçin', 'error');
      return;
    }
    if (
      archiveFile &&
      (!['image/jpeg', 'image/png', 'image/webp'].includes(archiveFile.type) ||
        archiveFile.size > g.maxMb * 1024 * 1024)
    ) {
      onMessage?.(`JPEG, PNG veya WebP görsel seçin; en fazla ${g.maxMb} MB olabilir.`, 'error');
      return;
    }
    setArchiveSaving(true);
    try {
      const res = editingArsivId
        ? await websiteAdminApi.updateSinavGorsel(editingArsivId, { ad, etiketler: archiveEtiket })
        : await websiteAdminApi.createSinavGorsel(archiveFile as File, ad, archiveEtiket);
      if (!res.success || !res.data) {
        onMessage?.(res.error || 'Arşive kaydedilemedi', 'error');
        return;
      }
      await reloadArchive();
      if (!editingArsivId) {
        setSelectedArsivId(res.data.id);
        setImageTouched(true);
        setShowPicker(false);
      }
      resetArchiveForm();
      onMessage?.(editingArsivId ? 'Arşiv görseli güncellendi' : 'Görsel arşive eklendi', 'success');
    } finally {
      setArchiveSaving(false);
    }
  };

  const dayExams = selectedDate ? byDate[selectedDate] || [] : [];
  const editingExam = editId && editId > 0 ? sinavlar.find(exam => exam.id === editId) : null;
  const selectedArchive = selectedArsivId ? archive.find(item => item.id === selectedArsivId) : null;
  const displayImage =
    imageTouched && !selectedArsivId
      ? null
      : resolveMediaUrl(selectedArchive?.gorsel_url) ||
        (!imageTouched ? resolveMediaUrl(editingExam?.gorsel_url) : null);

  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  const monthExams = filtered.filter(exam => exam.tarih.startsWith(monthKey));
  const listedExams = showAllExams ? filtered : monthExams;
  const isCurrentMonth = month === today.getMonth() && year === today.getFullYear();

  const goToday = () => {
    setMonth(today.getMonth());
    setYear(today.getFullYear());
  };

  const prevMonth = () => {
    if (month === 0) {
      setMonth(11);
      setYear(y => y - 1);
    } else setMonth(m => m - 1);
  };

  const nextMonth = () => {
    if (month === 11) {
      setMonth(0);
      setYear(y => y + 1);
    } else setMonth(m => m + 1);
  };

  const examCount = new Set(filtered.map(item => item.grup_id || `id-${item.id}`)).size;
  const firstGun = form.gunler[0];
  const whenLabel =
    form.gunler.length > 1
      ? `${form.gunler.length} gün`
      : firstGun?.tarih
        ? `${fmtDay(firstGun.tarih)}${clock(firstGun.saat) ? ` · ${clock(firstGun.saat)}${firstGun.saat_bitis ? `–${clock(firstGun.saat_bitis)}` : ''}` : ''}`
        : 'Tarih seçin';

  const previewDay = [...form.gunler]
    .filter(gun => gun.tarih)
    .sort((a, b) => a.tarih.localeCompare(b.tarih) || (a.saat || '').localeCompare(b.saat || ''))[0];

  const previewSinav: SinavTakvim = {
    id: editId && editId > 0 ? editId : 0,
    tur: form.tur,
    tarih: previewDay?.tarih || '',
    saat: clock(previewDay?.saat) || null,
    saat_bitis: clock(previewDay?.saat_bitis) || null,
    kapsam: form.kapsam,
    baslik: form.baslik.trim() || `${form.yayin_adi || form.tur} Deneme Sınavı`,
    yayin_adi: form.yayin_adi,
    aciklama: form.aciklama,
    gorsel_url: displayImage,
    aktif: form.aktif,
  };

  return (
    <div className={s.page}>
      {/* Aura Soft Glass Üst Başlık */}
      <header className={s.hero}>
        <div className={s.heroTop}>
          <div className={s.heroMain}>
            <div className={s.heroIcon} aria-hidden="true">
              <CalendarDays size={22} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h1>Deneme Takvimi</h1>
            </div>
          </div>

          {canWrite && (
            <button type="button" className={s.primary} onClick={() => openCreate(todayKey)}>
              <Plus size={15} /> Yeni sınav
            </button>
          )}
        </div>

        <div className={s.metrics}>
          <div className={s.metric}>
            <b>{monthExams.length}</b>
            <span>Bu ay</span>
          </div>
          <div className={s.metric}>
            <b>{filtered.length}</b>
            <span>{activeTab.label} günü</span>
          </div>
          <div className={s.metric}>
            <b>{examCount}</b>
            <span>Farklı sınav</span>
          </div>
          <div className={s.metric}>
            <b className={totalWarnings > 0 ? s.metricWarn : undefined}>
              {totalWarnings > 0 ? totalWarnings : draftCount}
            </b>
            <span>{totalWarnings > 0 ? 'Tutarlılık uyarısı' : 'Taslak kayıt'}</span>
          </div>
        </div>
      </header>

      {/* Sekmeler */}
      <div className={s.tabs} role="tablist" aria-label="Sınav kategorileri">
        {SINAV_TABS.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? `${s.tab} ${s.tabOn}` : s.tab}
            onClick={() => requestTabChange(item.id)}
          >
            <span>{item.label}</span>
            <span className={s.count}>{counts[item.id]}</span>
          </button>
        ))}
      </div>

      {/* Arama & Filtre Araç Çubuğu */}
      <div className={s.toolbar}>
        <div className={s.searchWrap}>
          <Search size={14} className={s.searchIcon} aria-hidden="true" />
          <input
            type="search"
            className={s.searchInput}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Başlık, yayın veya not ara…"
            aria-label="Sınav takviminde ara"
          />
          {searchQuery && (
            <button
              type="button"
              className={s.searchClear}
              onClick={() => setSearchQuery('')}
              aria-label="Aramayı temizle"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className={s.filterControls}>
          <div className={s.filterSelect}>
            <AuraSelect
              size="sm"
              ariaLabel="Kapsam filtresi"
              value={kapsamFilter}
              options={[
                { value: 'all', label: 'Tüm kapsamlar' },
                { value: 'turkiye_geneli', label: 'Türkiye Geneli' },
                { value: 'yerel', label: 'Kurum İçi' },
              ]}
              onChange={v => setKapsamFilter(v as 'all' | 'turkiye_geneli' | 'yerel')}
            />
          </div>

          <div className={s.filterSelect}>
            <AuraSelect
              size="sm"
              ariaLabel="Yayın filtresi"
              value={yayinFilter}
              options={yayinOptions}
              onChange={setYayinFilter}
            />
          </div>

          <div className={s.filterSelect}>
            <AuraSelect
              size="sm"
              ariaLabel="Durum filtresi"
              value={statusFilter}
              options={[
                { value: 'all', label: 'Tüm durumlar' },
                { value: 'aktif', label: 'Yayında' },
                { value: 'taslak', label: 'Taslak' },
              ]}
              onChange={v => setStatusFilter(v as 'all' | 'aktif' | 'taslak')}
            />
          </div>

          {hasActiveFilters && (
            <button type="button" className={s.linkish} onClick={resetFilters}>
              Sıfırla
            </button>
          )}

          <div className={s.viewSwitch} role="group" aria-label="Görünüm modu">
            <button
              type="button"
              className={viewMode === 'ay' ? s.viewBtnOn : s.viewBtn}
              onClick={() => setViewMode('ay')}
              aria-pressed={viewMode === 'ay'}
            >
              <LayoutGrid size={13} /> Ay
            </button>
            <button
              type="button"
              className={viewMode === 'liste' ? s.viewBtnOn : s.viewBtn}
              onClick={() => setViewMode('liste')}
              aria-pressed={viewMode === 'liste'}
            >
              <List size={13} /> Liste
            </button>
          </div>
        </div>
      </div>

      {/* Ana Pano */}
      <div className={viewMode === 'liste' ? s.boardSingle : s.board}>
        {viewMode === 'ay' && (
          <section className={s.card}>
            <div className={s.calHead}>
              <div>
                <h2>
                  {MONTH_NAMES[month]} {year}
                </h2>
                <p>
                  {canWrite
                    ? 'Sınavı düzenlemek için tıklayın, gün değiştirmek için sürükleyin.'
                    : 'Detayları görmek için sınav veya gün seçin.'}
                </p>
              </div>
              <div className={s.nav}>
                <button type="button" className={s.iconBtn} onClick={prevMonth} aria-label="Önceki ay">
                  <ChevronLeft size={16} />
                </button>
                <button type="button" className={s.ghost} onClick={goToday} disabled={isCurrentMonth}>
                  Bugün
                </button>
                <button type="button" className={s.iconBtn} onClick={nextMonth} aria-label="Sonraki ay">
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>

            <div className={s.weekdays}>
              {WEEKDAYS.map(name => (
                <span key={name}>{name}</span>
              ))}
            </div>

            <div className={s.grid}>
              {cells.map((d, i) => {
                if (d === null) return <div key={`pad-${i}`} className={s.pad} />;
                const dateKey = padDate(d);
                const exams = byDate[dateKey] || [];
                const shown = exams.slice(0, 2);
                const extra = exams.length - shown.length;
                const isDropTarget = dropDateKey === dateKey;
                const classes = [
                  s.day,
                  exams.length ? s.dayHas : '',
                  dateKey === todayKey ? s.dayToday : '',
                  dateKey === selectedDate ? s.daySel : '',
                  isDropTarget ? s.dayDropTarget : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <div
                    key={dateKey}
                    className={classes}
                    role="button"
                    tabIndex={0}
                    aria-label={`${d} ${MONTH_NAMES[month]}${exams.length ? `, ${exams.length} sınav` : ', boş'}`}
                    onClick={() => {
                      if (exams.length === 1) openEdit(exams[0]);
                      else if (exams.length > 1) {
                        setEditId(null);
                        setSelectedDate(dateKey);
                      } else if (canWrite) openCreate(dateKey);
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (exams.length === 1) openEdit(exams[0]);
                        else if (exams.length > 1) {
                          setEditId(null);
                          setSelectedDate(dateKey);
                        } else if (canWrite) openCreate(dateKey);
                      }
                    }}
                    onDragOver={e => {
                      if (!canWrite || dragExamId === null) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dropDateKey !== dateKey) setDropDateKey(dateKey);
                    }}
                    onDragLeave={e => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        if (dropDateKey === dateKey) setDropDateKey(null);
                      }
                    }}
                    onDrop={e => {
                      e.preventDefault();
                      void handleDropOnDate(dateKey);
                    }}
                  >
                    <span className={s.num}>{d}</span>
                    {shown.map(exam => {
                      const isDraft = exam.aktif === false;
                      const warnCount = warningById.get(exam.id) ?? 0;
                      const isMoving = movingId === exam.id;
                      const isDragging = dragExamId === exam.id;
                      return (
                        <span
                          key={exam.id}
                          draggable={canWrite}
                          onDragStart={e => {
                            if (!canWrite) return;
                            e.stopPropagation();
                            setDragExamId(exam.id);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', String(exam.id));
                          }}
                          onDragEnd={() => {
                            setDragExamId(null);
                            setDropDateKey(null);
                          }}
                          onClick={e => {
                            e.stopPropagation();
                            openEdit(exam);
                          }}
                          title={`${exam.baslik}${isDraft ? ' (Taslak)' : ''}${warnCount ? ' · Tutarlılık uyarısı' : ''}${canWrite ? ' — taşımak için sürükleyin' : ''}`}
                          className={`${s.chip} ${isDraft ? s.chipDraft : ''} ${isDragging ? s.chipDragging : ''} ${isMoving ? s.chipMoving : ''}`}
                          style={{ background: sinavTurColor(exam.tur) }}
                        >
                          {exam.gorsel_url && (
                            <img
                              className={s.dayPoster}
                              src={resolveMediaUrl(exam.gorsel_url) || ''}
                              alt=""
                              loading="lazy"
                              draggable={false}
                            />
                          )}
                          <span className={s.chipLabel}>
                            {canWrite && <GripVertical size={10} className={s.gripIcon} aria-hidden="true" />}
                            <span className={s.chipTitle}>{exam.baslik}</span>
                            {warnCount > 0 && <AlertTriangle size={10} className={s.chipWarnIcon} aria-hidden="true" />}
                          </span>
                        </span>
                      );
                    })}
                    {extra > 0 && <span className={s.more}>+{extra}</span>}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section className={s.card}>
          <div className={s.listHead}>
            <div>
              <h2>{showAllExams || viewMode === 'liste' ? activeTab.listTitle : 'Bu ay'}</h2>
              <p>{(viewMode === 'liste' ? filtered : listedExams).length} gün</p>
            </div>
            {viewMode === 'ay' && (
              <button
                type="button"
                className={s.linkish}
                onClick={() => setShowAllExams(value => !value)}
              >
                {showAllExams ? 'Bu ay' : `Tümü (${filtered.length})`}
              </button>
            )}
          </div>

          {(viewMode === 'liste' ? filtered : listedExams).length === 0 ? (
            <p className={s.empty}>
              {hasActiveFilters ? 'Filtrelere uyan sınav bulunamadı.' : activeTab.emptyAdmin}
            </p>
          ) : (
            <div className={viewMode === 'liste' ? s.listWide : s.list}>
              {(viewMode === 'liste' ? filtered : listedExams).map(exam => {
                const days = examDays(exam, sinavlar);
                const range = [clock(exam.saat), clock(exam.saat_bitis)].filter(Boolean).join('–');
                const meta = [
                  fmtDay(exam.tarih),
                  range,
                  exam.yayin_adi,
                  exam.kapsam === 'turkiye_geneli' ? 'Türkiye Geneli' : 'Kurum İçi',
                  days.length > 1 ? `${days.length} gün` : '',
                ]
                  .filter(Boolean)
                  .join(' · ');
                const image = resolveMediaUrl(exam.gorsel_url);
                const warnCount = warningById.get(exam.id) ?? 0;

                return (
                  <button
                    key={exam.id}
                    type="button"
                    className={`${s.exam} ${exam.aktif === false ? s.examDraft : ''}`}
                    onClick={() => openEdit(exam)}
                  >
                    {image ? (
                      <img className={s.thumb} src={image} alt="" loading="lazy" />
                    ) : (
                      <span className={s.mark} style={{ background: sinavTurColor(exam.tur) }}>
                        {sinavTurBadge(exam.tur)}
                      </span>
                    )}
                    <span className={s.examBody}>
                      <span className={s.examTitleRow}>
                        <strong>{exam.baslik}</strong>
                        {exam.aktif === false && <span className={s.draftPill}>Taslak</span>}
                        {warnCount > 0 && (
                          <span className={s.warnPill} title="Tutarlılık uyarısı var">
                            <AlertTriangle size={11} aria-hidden="true" /> Kontrol et
                          </span>
                        )}
                      </span>
                      <small>
                        {sinavTurLabel(exam.tur)} · {meta}
                      </small>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Çoklu gün seçici modal */}
      {selectedDate && editId === null && dayExams.length > 1 && (
        <div className={s.backdrop} onClick={() => setSelectedDate(null)}>
          <div
            className={s.confirm}
            onClick={event => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="day-exams-title"
          >
            <h3 id="day-exams-title">{fmtDay(selectedDate)}</h3>
            <p>Bu günde {dayExams.length} sınav var. Düzenlemek istediğinizi seçin.</p>
            <div className={s.list} style={{ padding: '14px 0 0', maxHeight: 280 }}>
              {dayExams.map(exam => (
                <button key={exam.id} type="button" className={s.exam} onClick={() => openEdit(exam)}>
                  <span className={s.mark} style={{ background: sinavTurColor(exam.tur) }}>
                    {sinavTurBadge(exam.tur)}
                  </span>
                  <span className={s.examBody}>
                    <strong>{exam.baslik}</strong>
                    <small>{[clock(exam.saat), clock(exam.saat_bitis)].filter(Boolean).join('–') || 'Saat yok'}</small>
                  </span>
                </button>
              ))}
            </div>
            <div className={s.actions}>
              {canWrite && (
                <button type="button" className={s.primary} onClick={() => openCreate(selectedDate)}>
                  Yeni sınav
                </button>
              )}
              <button type="button" className={s.ghost} onClick={() => setSelectedDate(null)}>
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ekle / Düzenle Modalı */}
      <ExamFormModal
        open={modalOpen}
        editId={editId ?? 0}
        whenLabel={whenLabel}
        form={form}
        turOptions={activeTab.types}
        allExams={sinavlar}
        editingGrupId={editingExam?.grup_id ?? null}
        displayImage={displayImage}
        hasDraftImage={imageTouched}
        hasSavedImage={Boolean(!imageTouched && editingExam?.gorsel_url)}
        saving={saving}
        removingImage={removingImage}
        copying={copying}
        canWrite={canWrite}
        suppressEscape={showPicker || showPreview || Boolean(confirmState) || leaveDialogProps.open}
        onChange={patch => setForm(prev => ({ ...prev, ...patch }))}
        onUpdateGun={updateGun}
        onAddGun={addGun}
        onRemoveGun={removeGun}
        onOpenPicker={() => setShowPicker(true)}
        onOpenPreview={() => setShowPreview(true)}
        onClearDraftImage={() => {
          setSelectedArsivId(null);
          setImageTouched(true);
        }}
        onRequestRemoveSavedImage={requestRemoveSavedImage}
        onRequestDeleteExam={requestDeleteExam}
        onCopyToDate={date => void handleCopyToDate(date)}
        onSave={() => void save()}
        onRequestClose={requestClose}
      />

      {/* Görsel Arşivi Modalı */}
      <ArchivePickerModal
        open={showPicker}
        archive={archive}
        visibleArchive={visibleArchive}
        selectedArsivId={selectedArsivId}
        archiveQuery={archiveQuery}
        onQueryChange={setArchiveQuery}
        showArchiveForm={showArchiveForm}
        editingArsivId={editingArsivId}
        archiveAd={archiveAd}
        archiveEtiket={archiveEtiket}
        archiveSaving={archiveSaving}
        removingLibraryId={removingLibraryId}
        fileRef={fileRef}
        onAdChange={setArchiveAd}
        onEtiketChange={setArchiveEtiket}
        onFileChange={setArchiveFile}
        onOpenForm={openArchiveForm}
        onResetForm={resetArchiveForm}
        onSaveItem={() => void saveArchiveItem()}
        onSelect={id => {
          setSelectedArsivId(id);
          setImageTouched(true);
          setShowPicker(false);
        }}
        onRemoveItem={requestRemoveArchiveItem}
        onClose={() => setShowPicker(false)}
      />

      {/* Anasayfa Önizleme */}
      {showPreview && (
        <SinavDetailModal sinav={previewSinav} front onClose={() => setShowPreview(false)} />
      )}

      {/* Özel Silme / Kaldırma Onayı */}
      <ConfirmActionModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel}
        loading={confirmBusy}
        onConfirm={() => void runConfirm()}
        onCancel={() => {
          if (!confirmBusy) setConfirmState(null);
        }}
      />

      {/* Ortak Kaydedilmemiş Değişiklikler Uyarısı */}
      <UnsavedChangesModal
        {...leaveDialogProps}
        cancelLabel="Düzenlemeye Dön"
        confirmLabel="Kaydetmeden Çık"
      />
    </div>
  );
}
