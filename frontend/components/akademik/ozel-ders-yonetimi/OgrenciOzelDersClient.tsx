'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import dayjs from 'dayjs';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { AppDatePicker } from '@/components/ui';
import {
  changeOturumOgretmen,
  createOturum,
  createSlot,
  createTelafi,
  deleteSlot,
  downloadDersGecmisPdf,
  downloadDersOzetiPdf,
  downloadHaftalikProgramPdf,
  endSlotEarly,
  fetchDersGecmis,
  fetchOgrenciDonemOzeti,
  fetchOturumlar,
  fetchProgramlar,
  fetchSlots,
  fetchTeacherDayOccupancy,
  materializeProgram,
  previewDersGecmisWhatsApp,
  previewDersOzetWhatsApp,
  previewHaftalikProgramWhatsApp,
  resolveDersLabel,
  sendDersGecmisWhatsApp,
  sendDersOzetWhatsApp,
  sendHaftalikProgramWhatsApp,
  setDersTatilKarar,
  setOturumDurum,
  swapSlots,
  topluSetOturumDurum,
  updateProgram,
  updateSlot,
  vazgecTelafi,
  withWarningText,
  GUN_LABELS,
  type BirebirOturum,
  type BirebirProgram,
  type BirebirSlot,
  type DersGecmisPayload,
  type DersOzetKirilimi,
  type OgrenciDonemOzeti,
  type PaketDersi,
  type SetOturumDurumPayload,
  type TeacherOccupancyBlock,
} from '@/lib/ozel-ders-api';
import { formatOzelDersSaati, formatOzelDersTarihi } from '@/lib/ozel-ders-whatsapp-templates';
import { akademikTabHref, resolveAkademikBase } from '@/lib/akademik-routes';
import { useOzelDersMeta } from './useOzelDersMeta';
import { useOzelDersToast } from './OzelDersToast';
import { useDersDisplayPref } from './useDersDisplayPref';
import { useAkademikWrite } from '../AkademikAccessContext';
import SlotSureFields from './SlotSureFields';
import { EMPTY_SLOT_SURE, formatSaatFromDakika, slotSurePayload } from './slotSure';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  Badge,
  ConfirmDialog,
  DraftNumberInput,
  Drawer,
  EmptyState,
  QuickTimePicker,
  Segmented,
} from './ozelDersUi';
import HaftalikProgramNotifyDrawer from './HaftalikProgramNotifyDrawer';
import {
  ProgramAyarlarView,
  StudentPickerView,
  type AyarSection,
} from './OgrenciOzelDersPanels';
import OgrenciOzelDersHeader, {
  type DersFilter,
  type OpsTab,
} from './OgrenciOzelDersHeader';
import OgrenciProgramWorkspace from './OgrenciProgramWorkspace';
import OgrenciDerslerWorkspace from './OgrenciDerslerWorkspace';
import OgrenciOzelDersDetayDrawer from './OgrenciOzelDersDetayDrawer';
import YoklamaDurumDrawer from './YoklamaDurumDrawer';
import { filterTeachersForDers } from './teacherFilter';
import { yoklamaActionButtons, yoklamaNeedsDrawer } from './oturumDurum';
import {
  addDaysIso,
  buildPeriods,
  dateOnIsoWeek,
  durationBetween,
  formatDateTr,
  isoWeekday,
  movedLessonTimes,
  startOfIsoWeek,
  todayIso,
  type PeriodRow,
} from './haftalikGridUtils';
import SlotClockFields from './SlotClockFields';
import {
  IconBookOpen,
  IconCalendar,
  IconClock,
  IconClose,
  IconFileText,
  IconPlus,
  IconRotateCcw,
  IconSend,
} from './icons';
import './ozel-ders.css';
import './ozel-ders-ops.css';

type ConfirmAction =
  | { type: 'closeProgram' }
  | { type: 'closeSingleProgram'; program: BirebirProgram }
  | { type: 'endEarly'; slot: BirebirSlot; fromDate: string }
  | { type: 'deleteSlot'; slot: BirebirSlot }
  | { type: 'waiveTelafi'; oturum: BirebirOturum }
  | { type: 'bulkApprove'; ids: number[] };

const DERS_FILTER_VALUES: DersFilter[] = [
  'all',
  'planlandi',
  'islenen',
  'iptal',
  'telafi',
  'telafi_bekliyor',
  'ek',
  'devamsiz',
];

function mergePaketDersleri(programs: BirebirProgram[]): PaketDersi[] {
  const map = new Map<number, PaketDersi>();
  for (const p of programs) {
    for (const d of p.paket_dersleri || []) {
      const prev = map.get(d.id);
      if (!prev) map.set(d.id, { ...d });
      else if ((d.haftalik_adet || 0) > (prev.haftalik_adet || 0)) {
        map.set(d.id, { ...prev, haftalik_adet: d.haftalik_adet });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
}

function resolveProgramIdForDers(
  programs: BirebirProgram[],
  dersId: number,
  lessons: BirebirSlot[],
  mode: 'template' | 'ek',
): number | null {
  const matches = programs.filter((p) => (p.paket_dersleri || []).some((d) => d.id === dersId));
  if (matches.length === 1) return matches[0].id;
  if (matches.length > 1) {
    const existing = lessons.find(
      (s) => s.aktif !== false && s.ders === dersId && matches.some((m) => m.id === s.program),
    );
    if (existing) return existing.program;
    return [...matches].sort((a, b) => (a.slot_count || 0) - (b.slot_count || 0))[0].id;
  }
  const manualProgram = programs.find((p) => !(p.paket_dersleri && p.paket_dersleri.length));
  if (manualProgram) return manualProgram.id;
  if (mode === 'ek') return null;
  const existing = lessons.find((s) => s.aktif !== false && s.ders === dersId);
  if (existing) return existing.program;
  return programs[0]?.id ?? null;
}

function sortOturumlar(list: BirebirOturum[]): BirebirOturum[] {
  return [...list].sort((a, b) =>
    `${a.session_date}${a.start_time}` < `${b.session_date}${b.start_time}` ? 1 : -1,
  );
}

function mergeOturumlar(
  prev: BirebirOturum[],
  incoming: BirebirOturum[],
  start: string,
  end: string,
): BirebirOturum[] {
  const byId = new Map<number, BirebirOturum>();
  for (const o of prev) {
    if (o.session_date < start || o.session_date > end) {
      byId.set(o.id, o);
    }
  }
  for (const o of incoming) {
    byId.set(o.id, o);
  }
  return sortOturumlar(Array.from(byId.values()));
}

function matchesDersFilter(o: BirebirOturum, f: DersFilter): boolean {
  if (f === 'all') return true;
  if (f === 'telafi') return o.oturum_turu === 'TELAFI';
  if (f === 'telafi_bekliyor') return o.telafi_durumu === 'BEKLENIYOR';
  if (f === 'ek') return o.oturum_turu === 'EK';
  if (f === 'iptal') return o.durum === 'IPTAL';
  if (f === 'islenen') return o.durum === 'ISLENDI' || o.durum === 'ONLINE';
  if (f === 'planlandi') return o.durum === 'PLANLANDI';
  if (f === 'devamsiz') {
    return o.durum === 'OGRENCI_GELMEDI' || o.durum === 'OGRETMEN_GELMEDI';
  }
  return true;
}

function rowActionsFor(o: BirebirOturum): {
  canComplete: boolean;
  canCancel: boolean;
  canTelafi: boolean;
  canReopen: boolean;
} {
  const allowed = new Set(yoklamaActionButtons(o));
  return {
    canComplete: ['PLANLANDI', 'ONLINE'].includes(o.durum) && allowed.has('ISLENDI'),
    canCancel: ['PLANLANDI', 'ONLINE'].includes(o.durum) && allowed.has('IPTAL'),
    canTelafi: o.telafi_durumu === 'BEKLENIYOR' && o.oturum_turu !== 'TELAFI',
    canReopen: ['ISLENDI', 'IPTAL'].includes(o.durum) && allowed.has('PLANLANDI'),
  };
}

function donemViewEnd(bas: string, bit: string): string {
  if (bit) return bit;
  const fromStart = dayjs(bas).add(4, 'month');
  const fromToday = dayjs().add(2, 'month');
  return (fromStart.isAfter(fromToday) ? fromStart : fromToday).format('YYYY-MM-DD');
}

export default function OgrenciOzelDersClient() {
  const pathname = usePathname();
  const basePath = resolveAkademikBase(pathname);
  const canWrite = useAkademikWrite();
  const router = useRouter();
  const searchParams = useSearchParams();
  const ogrenciId = Number(searchParams.get('ogrenci_id') || 0) || null;
  const urlTab = searchParams.get('tab') as OpsTab | null;
  const urlFilter = searchParams.get('filter') as DersFilter | null;

  const { meta, ready, egitimYiliId, error: metaError } = useOzelDersMeta();
  const { show, node: toastNode } = useOzelDersToast();
  const { useKisaAd, setUseKisaAd } = useDersDisplayPref();

  const uid = useId();
  const configStartId = `${uid}-cfg-start`;
  const configSureId = `${uid}-cfg-sure`;
  const configAraId = `${uid}-cfg-ara`;
  const configAdetId = `${uid}-cfg-adet`;
  const telafiDateId = `${uid}-tel-date`;
  const telafiStartId = `${uid}-tel-start`;
  const telafiEndId = `${uid}-tel-end`;
  const telafiTeacherId = `${uid}-tel-teacher`;
  const ekDateId = `${uid}-ek-date`;
  const ekNotesId = `${uid}-ek-notes`;

  const [tab, setTab] = useState<OpsTab>(
    urlTab && ['program', 'dersler', 'ayarlar'].includes(urlTab) ? urlTab : 'program',
  );
  const [ayarSection, setAyarSection] = useState<AyarSection>('packages');
  const [dersFilter, setDersFilter] = useState<DersFilter>(
    urlFilter && DERS_FILTER_VALUES.includes(urlFilter) ? urlFilter : 'all',
  );
  const [programs, setPrograms] = useState<BirebirProgram[]>([]);
  const [lessons, setLessons] = useState<BirebirSlot[]>([]);
  const [oturumlar, setOturumlar] = useState<BirebirOturum[]>([]);
  const [summary, setSummary] = useState<OgrenciDonemOzeti | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [donem, setDonem] = useState({ baslangic: '', bitis: '' });
  const [savingDonem, setSavingDonem] = useState(false);
  const [savingProgramNote, setSavingProgramNote] = useState(false);
  const [zamanOpen, setZamanOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherQ, setSwitcherQ] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [shareNotifyMode, setShareNotifyMode] = useState<'weekly' | 'summary' | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const switcherSearchRef = useRef<HTMLInputElement | null>(null);
  const pickerYearRef = useRef<string | null>(null);
  const [closingProgram, setClosingProgram] = useState(false);
  const [config, setConfig] = useState({
    startTime: '09:00',
    sureDk: 50,
    araDk: 10,
    dersAdet: 8,
  });
  const zamanTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rematerializedWeeks = useRef(new Set<string>());
  const donemLoadedRef = useRef({ baslangic: '', bitis: '' });
  const oturumEpoch = useRef(0);
  const loadSeq = useRef(0);
  const oturumlarRef = useRef<BirebirOturum[]>([]);
  const [weekStart, setWeekStart] = useState(() => startOfIsoWeek());
  const weekStartRef = useRef(weekStart);
  weekStartRef.current = weekStart;
  const weekFetchGen = useRef(0);
  const [weekLoading, setWeekLoading] = useState(false);
  const [weekMoving, setWeekMoving] = useState(false);
  const [weekPdfBusy, setWeekPdfBusy] = useState(false);
  const [detailOturum, setDetailOturum] = useState<BirebirOturum | null>(null);
  oturumlarRef.current = oturumlar;

  const [createOpen, setCreateOpen] = useState(false);
  const [createMode, setCreateMode] = useState<'template' | 'ek'>('template');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    gun: '1',
    session_date: todayIso(),
    baslangic: '09:00',
    bitis: '09:50',
    sure_dk: '50',
    ders_id: '',
    ogretmen_id: '',
    notes: '',
    ...EMPTY_SLOT_SURE,
  });
  const [detailLesson, setDetailLesson] = useState<BirebirSlot | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [endingEarly, setEndingEarly] = useState(false);

  const [dersQ, setDersQ] = useState('');
  const [filterDersId, setFilterDersId] = useState('');
  const [filterOgretmenId, setFilterOgretmenId] = useState('');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');

  const [materializing, setMaterializing] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [busyOturumId, setBusyOturumId] = useState<number | null>(null);

  const [telafiFor, setTelafiFor] = useState<BirebirOturum | null>(null);
  const [telafiForm, setTelafiForm] = useState({
    session_date: '',
    start_time: '',
    end_time: '',
    ogretmen_id: '',
  });
  const [savingTelafi, setSavingTelafi] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [pickerRows, setPickerRows] = useState<BirebirProgram[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerLoaded, setPickerLoaded] = useState(false);
  const [pickerQ, setPickerQ] = useState('');
  const [createTeacherBusy, setCreateTeacherBusy] = useState<TeacherOccupancyBlock[]>([]);
  const [createTeacherBusyLoading, setCreateTeacherBusyLoading] = useState(false);
  const [showAllCreateTeachers, setShowAllCreateTeachers] = useState(false);

  const [yoklamaTarget, setYoklamaTarget] = useState<{
    oturum: BirebirOturum;
    durum: string;
  } | null>(null);
  const [dersDetay, setDersDetay] = useState<DersOzetKirilimi | null>(null);
  const [dersGecmis, setDersGecmis] = useState<DersGecmisPayload | null>(null);
  const [dersGecmisLoading, setDersGecmisLoading] = useState(false);
  const [dersGecmisBusy, setDersGecmisBusy] = useState(false);
  const [dersGecmisNotifyOpen, setDersGecmisNotifyOpen] = useState(false);
  const [tatilBusyKey, setTatilBusyKey] = useState<string | null>(null);
  const [tatilDrawerOpen, setTatilDrawerOpen] = useState(false);

  const listHref = akademikTabHref('ozel-ders-yonetimi', 'ogrenci-programlari', basePath);
  const oturumHref = akademikTabHref('ozel-ders-yonetimi', 'birebir-ders-oturumlari', basePath);

  function openStudent(id: number) {
    const next = new URLSearchParams(searchParams.toString());
    next.set('ogrenci_id', String(id));
    router.push(`${pathname}?${next.toString()}`);
  }

  function clearStudent() {
    const next = new URLSearchParams(searchParams.toString());
    next.delete('ogrenci_id');
    const q = next.toString();
    router.push(q ? `${pathname}?${q}` : pathname);
  }

  useEffect(() => {
    if (!ready || (ogrenciId && !switcherOpen)) return;
    const yearKey = String(egitimYiliId || '');
    if (pickerLoaded && pickerYearRef.current === yearKey) return;
    let cancelled = false;
    setPickerLoading(true);
    fetchProgramlar({
      egitim_yili_id: egitimYiliId || undefined,
      durum: 'AKTIF',
    })
      .then((rows) => {
        if (!cancelled) {
          pickerYearRef.current = yearKey;
          setPickerRows(rows);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Liste yüklenemedi');
      })
      .finally(() => {
        if (!cancelled) {
          setPickerLoading(false);
          setPickerLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [ready, ogrenciId, switcherOpen, pickerLoaded, egitimYiliId]);

  useEffect(() => {
    if (!switcherOpen) return;
    const raf = window.requestAnimationFrame(() => switcherSearchRef.current?.focus());
    const onOutside = (e: MouseEvent) => {
      if (!switcherRef.current?.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSwitcherOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [switcherOpen]);

  useEffect(() => {
    if (!createOpen || !form.ogretmen_id) {
      setCreateTeacherBusy([]);
      return;
    }
    if (createMode === 'template' && !form.gun) {
      setCreateTeacherBusy([]);
      return;
    }
    if (createMode === 'ek' && !form.session_date) {
      setCreateTeacherBusy([]);
      return;
    }
    let cancelled = false;
    setCreateTeacherBusyLoading(true);
    fetchTeacherDayOccupancy(
      createMode === 'ek'
        ? { ogretmen_id: Number(form.ogretmen_id), date: form.session_date }
        : { ogretmen_id: Number(form.ogretmen_id), gun: Number(form.gun) },
    )
      .then((blocks) => {
        if (!cancelled) setCreateTeacherBusy(blocks);
      })
      .catch(() => {
        if (!cancelled) setCreateTeacherBusy([]);
      })
      .finally(() => {
        if (!cancelled) setCreateTeacherBusyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [createOpen, createMode, form.ogretmen_id, form.gun, form.session_date]);

  const allPickerGroups = useMemo(() => {
    const by = new Map<number, BirebirProgram[]>();
    for (const p of pickerRows) {
      const list = by.get(p.ogrenci) || [];
      list.push(p);
      by.set(p.ogrenci, list);
    }
    return [...by.entries()]
      .map(([id, list]) => {
        const primary = [...list].sort((a, b) => (b.slot_count || 0) - (a.slot_count || 0))[0];
        const paketAds = Array.from(
          new Set(
            list
              .map((p) => p.premium_paket_ad || p.ozel_ders_paket_ad)
              .filter(Boolean) as string[],
          ),
        );
        return {
          ogrenci: id,
          ogrenci_ad: primary.ogrenci_ad,
          paketAds,
          slotCount: list.reduce((n, p) => n + (p.slot_count || 0), 0),
        };
      })
      .sort((a, b) => (a.ogrenci_ad || '').localeCompare(b.ogrenci_ad || '', 'tr'));
  }, [pickerRows]);

  const pickerGroups = useMemo(() => {
    const q = pickerQ.trim().toLocaleLowerCase('tr');
    if (!q) return allPickerGroups;
    return allPickerGroups.filter((g) => {
      const hay = `${g.ogrenci_ad} ${g.paketAds.join(' ')}`.toLocaleLowerCase('tr');
      return hay.includes(q);
    });
  }, [allPickerGroups, pickerQ]);

  const switcherGroups = useMemo(() => {
    const q = switcherQ.trim().toLocaleLowerCase('tr');
    if (!q) return allPickerGroups;
    return allPickerGroups.filter((g) => {
      const hay = `${g.ogrenci_ad} ${g.paketAds.join(' ')}`.toLocaleLowerCase('tr');
      return hay.includes(q);
    });
  }, [allPickerGroups, switcherQ]);

  const periods = useMemo(
    () => buildPeriods(config.startTime, config.sureDk, config.araDk, config.dersAdet),
    [config],
  );
  const slotStarts = useMemo(
    () => lessons.filter((s) => s.aktif !== false).map((s) => s.baslangic),
    [lessons],
  );
  const paketDersleri = useMemo(() => mergePaketDersleri(programs), [programs]);
  const donemEnd = donem.baslangic ? donemViewEnd(donem.baslangic, donem.bitis) : donem.bitis;
  const primary = programs[0] || null;

  const missingQuotaCount = useMemo(() => {
    const today = todayIso();
    const assigned = new Map<number, number>();
    for (const s of lessons) {
      if (s.aktif === false) continue;
      if (s.bitis_tarihi && s.bitis_tarihi < today) continue;
      assigned.set(s.ders, (assigned.get(s.ders) || 0) + 1);
    }
    return paketDersleri.reduce(
      (sum, d) => sum + Math.max((d.haftalik_adet || 1) - (assigned.get(d.id) || 0), 0),
      0,
    );
  }, [lessons, paketDersleri]);

  const loadAll = useCallback(async () => {
    if (!ready || !ogrenciId) {
      setLoading(false);
      return;
    }
    const seq = ++loadSeq.current;
    oturumEpoch.current += 1;
    setLoading(true);
    setError('');
    rematerializedWeeks.current.clear();
    try {
      const progs = await fetchProgramlar({
        egitim_yili_id: egitimYiliId || undefined,
        ogrenci_id: ogrenciId,
        durum: 'AKTIF',
      });
      if (seq !== loadSeq.current) return;
      const sorted = [...progs].sort((a, b) => {
        if (a.durum !== b.durum) return a.durum === 'AKTIF' ? -1 : 1;
        return (b.slot_count || 0) - (a.slot_count || 0);
      });
      setPrograms(sorted);

      const bas =
        sorted.map((p) => p.baslangic_tarihi).sort()[0] || dayjs().format('YYYY-MM-DD');
      const realBit =
        sorted.length && sorted.every((p) => p.bitis_tarihi)
          ? sorted.map((p) => p.bitis_tarihi!).sort().slice(-1)[0]
          : '';
      const bit = donemViewEnd(bas, realBit);
      donemLoadedRef.current = { baslangic: bas, bitis: realBit };
      setDonem({ baslangic: bas, bitis: realBit });

      const p0 = sorted[0];
      if (p0) {
        setConfig({
          startTime: p0.zaman_baslangic || '09:00',
          sureDk: p0.zaman_sure_dk || 50,
          araDk: p0.zaman_ara_dk ?? 10,
          dersAdet: p0.zaman_ders_adet || 8,
        });
      }

      const slotPromise = sorted.length
        ? Promise.all(sorted.map((p) => fetchSlots(p.id)))
        : Promise.resolve([] as BirebirSlot[][]);
      const sumPromise = fetchOgrenciDonemOzeti(ogrenciId, bas, bit).catch((e) => {
        console.error(e);
        return null;
      });
      const thisWeekStart = startOfIsoWeek();
      const thisWeekEnd = addDaysIso(thisWeekStart, 6);
      rematerializedWeeks.current.add(thisWeekStart);
      const weekPromise = sorted.length
        ? fetchOturumlar({
            ogrenci_id: ogrenciId,
            start_date: thisWeekStart,
            end_date: thisWeekEnd,
          }).catch((e) => {
            console.error(e);
            return [] as BirebirOturum[];
          })
        : Promise.resolve([] as BirebirOturum[]);

      const [slotLists, sum, weekList] = await Promise.all([
        slotPromise,
        sumPromise,
        weekPromise,
      ]);
      if (seq !== loadSeq.current) return;
      setLessons(slotLists.flat().filter((s) => s.aktif !== false));
      if (sum) setSummary(sum);
      setOturumlar(sortOturumlar(weekList));

      const yearEnd = bit;
      const epoch = oturumEpoch.current;
      const weekGenAtStart = weekFetchGen.current;
      void fetchOturumlar({
        ogrenci_id: ogrenciId,
        start_date: bas,
        end_date: yearEnd,
        skip_materialize: 1,
      })
        .then((yearList) => {
          if (seq !== loadSeq.current || epoch !== oturumEpoch.current) return;
          setOturumlar((prev) => {
            const merged = mergeOturumlar(prev, yearList, bas, yearEnd);
            if (weekGenAtStart === weekFetchGen.current) return merged;
            const openWeek = weekStartRef.current;
            const openEnd = addDaysIso(openWeek, 6);
            const freshWeek = prev.filter(
              (o) => o.session_date >= openWeek && o.session_date <= openEnd,
            );
            return mergeOturumlar(merged, freshWeek, openWeek, openEnd);
          });
        })
        .catch((e) => console.error(e));
    } catch (e) {
      if (seq === loadSeq.current) setError(e instanceof Error ? e.message : 'Yüklenemedi');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [ready, ogrenciId, egitimYiliId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const refreshSummary = useCallback(
    async (bas: string, bit: string) => {
      if (!ogrenciId || !bas) return;
      const seq = loadSeq.current;
      const epoch = ++oturumEpoch.current;
      const weekGenAtStart = weekFetchGen.current;
      try {
        const end = donemViewEnd(bas, bit);
        const sum = await fetchOgrenciDonemOzeti(ogrenciId, bas, end);
        if (seq !== loadSeq.current) return;
        setSummary(sum);
        const openWeek = weekStartRef.current;
        const weekEnd = addDaysIso(openWeek, 6);
        const oturumList = await fetchOturumlar({
          ogrenci_id: ogrenciId,
          start_date: bas,
          end_date: end,
          skip_materialize: 1,
        });
        if (seq !== loadSeq.current || epoch !== oturumEpoch.current) return;
        setOturumlar((prev) => {
          const merged = mergeOturumlar(prev, oturumList, bas, end);
          if (weekGenAtStart === weekFetchGen.current) return merged;
          const freshWeek = prev.filter(
            (o) => o.session_date >= openWeek && o.session_date <= weekEnd,
          );
          return mergeOturumlar(merged, freshWeek, openWeek, weekEnd);
        });
      } catch (e) {
        if (seq !== loadSeq.current) return;
        show(e instanceof Error ? e.message : 'Özet güncellenemedi', 'error');
      }
    },
    [ogrenciId, show],
  );

  const loadWeek = useCallback(
    async (start: string, opts?: { rematerialize?: boolean }) => {
      if (!ogrenciId) return;
      const end = addDaysIso(start, 6);
      const rematerialize = Boolean(opts?.rematerialize);
      if (rematerialize) {
        rematerializedWeeks.current.add(start);
        setWeekLoading(true);
      }
      const seq = loadSeq.current;
      const gen = ++weekFetchGen.current;
      try {
        const list = await fetchOturumlar({
          ogrenci_id: ogrenciId,
          start_date: start,
          end_date: end,
          ...(rematerialize ? {} : { skip_materialize: 1 }),
        });
        if (seq !== loadSeq.current || gen !== weekFetchGen.current) return;
        setOturumlar((prev) => mergeOturumlar(prev, list, start, end));
      } catch (e) {
        show(e instanceof Error ? e.message : 'Hafta yüklenemedi', 'error');
      } finally {
        if (rematerialize) setWeekLoading(false);
      }
    },
    [ogrenciId, show],
  );

  useEffect(() => {
    if (!ready || !ogrenciId || programs.length === 0) return;
    if (rematerializedWeeks.current.has(weekStart)) return;
    const weekEnd = addDaysIso(weekStart, 6);
    const hasSlot = lessons.some((s) => s.aktif !== false);
    if (
      !hasSlot ||
      oturumlarRef.current.some(
        (o) =>
          o.session_date >= weekStart &&
          o.session_date <= weekEnd &&
          Boolean(o.source_slot),
      )
    ) {
      rematerializedWeeks.current.add(weekStart);
      return;
    }
    rematerializedWeeks.current.add(weekStart);
    void loadWeek(weekStart, { rematerialize: true });
  }, [ready, ogrenciId, programs.length, lessons, weekStart, loadWeek]);

  async function saveDonem() {
    if (!programs.length || !donem.baslangic) return;
    if (donem.bitis && donem.bitis < donem.baslangic) {
      show('Bitiş tarihi başlangıçtan önce olamaz.', 'error');
      return;
    }
    const basChanged = donem.baslangic !== donemLoadedRef.current.baslangic;
    const bitChanged = donem.bitis !== donemLoadedRef.current.bitis;
    setSavingDonem(true);
    try {
      const nextDatesById = new Map<number, { baslangic_tarihi: string; bitis_tarihi: string | null }>();
      await Promise.all(
        programs.map((p) => {
          const nextBas =
            programs.length === 1 || basChanged || p.baslangic_tarihi < donem.baslangic
              ? donem.baslangic
              : p.baslangic_tarihi;
          const nextBit =
            programs.length === 1 || bitChanged ? donem.bitis || null : p.bitis_tarihi ?? null;
          nextDatesById.set(p.id, { baslangic_tarihi: nextBas, bitis_tarihi: nextBit });
          return updateProgram(p.id, {
            baslangic_tarihi: nextBas,
            bitis_tarihi: nextBit,
          });
        }),
      );
      donemLoadedRef.current = { baslangic: donem.baslangic, bitis: donem.bitis };
      setPrograms((prev) =>
        prev.map((p) => ({
          ...p,
          ...(nextDatesById.get(p.id) || {}),
        })),
      );
      rematerializedWeeks.current.clear();
      show('Program dönemi güncellendi.');
      await Promise.all([
        refreshSummary(donem.baslangic, donem.bitis),
        loadWeek(weekStart, { rematerialize: true }),
      ]);
    } catch (e) {
      show(e instanceof Error ? e.message : 'Dönem kaydedilemedi', 'error');
    } finally {
      setSavingDonem(false);
    }
  }

  async function saveProgramNote(note: string) {
    if (!primary) return;
    setSavingProgramNote(true);
    try {
      const updated = await updateProgram(primary.id, { notlar: note });
      setPrograms((prev) =>
        prev.map((p) => (p.id === primary.id ? { ...p, notlar: updated.notlar } : p)),
      );
      show('Program notu kaydedildi.');
    } catch (e) {
      show(e instanceof Error ? e.message : 'Program notu kaydedilemedi', 'error');
    } finally {
      setSavingProgramNote(false);
    }
  }

  async function executeConfirmedAction() {
    if (!confirmAction) return;
    if (confirmAction.type === 'closeProgram') {
      const active = programs.filter((p) => p.durum === 'AKTIF');
      if (!active.length || closingProgram) return;
      const today = dayjs().format('YYYY-MM-DD');
      setClosingProgram(true);
      try {
        await Promise.all(
          active.map((p) =>
            updateProgram(p.id, {
              durum: 'PASIF',
              bitis_tarihi: p.bitis_tarihi && p.bitis_tarihi < today ? p.bitis_tarihi : today,
            }),
          ),
        );
        setConfirmAction(null);
        show('Program kapatıldı.');
        router.push(listHref);
      } catch (e) {
        show(e instanceof Error ? e.message : 'Program kapatılamadı', 'error');
      } finally {
        setClosingProgram(false);
      }
      return;
    }

    if (confirmAction.type === 'closeSingleProgram') {
      const p = confirmAction.program;
      if (closingProgram) return;
      const today = dayjs().format('YYYY-MM-DD');
      setClosingProgram(true);
      try {
        await updateProgram(p.id, {
          durum: 'PASIF',
          bitis_tarihi: p.bitis_tarihi && p.bitis_tarihi < today ? p.bitis_tarihi : today,
        });
        setConfirmAction(null);
        const remaining = programs.filter((item) => item.id !== p.id && item.durum === 'AKTIF');
        show('Paket programı kapatıldı.');
        if (remaining.length === 0) {
          router.push(listHref);
        } else {
          await loadAll();
        }
      } catch (e) {
        show(e instanceof Error ? e.message : 'Paket kapatılamadı', 'error');
      } finally {
        setClosingProgram(false);
      }
      return;
    }

    if (confirmAction.type === 'endEarly') {
      const { slot, fromDate } = confirmAction;
      setEndingEarly(true);
      try {
        await endSlotEarly(slot.id, fromDate);
        setConfirmAction(null);
        show('Ders sonlandırıldı. Seçilen ders ve sonraki planlı oturumlar kapatıldı.');
        setDetailLesson(null);
        setDetailOturum(null);
        await reloadLessons();
        await loadWeek(weekStart);
      } catch (err) {
        show(err instanceof Error ? err.message : 'Erken bitirme başarısız.', 'error');
      } finally {
        setEndingEarly(false);
      }
      return;
    }

    if (confirmAction.type === 'deleteSlot') {
      const slotId = confirmAction.slot.id;
      setDeleting(true);
      const prevLessons = lessons;
      const prevOturumlar = oturumlar;
      const prevDetail = detailLesson;
      oturumEpoch.current += 1;
      setLessons((prev) => prev.filter((l) => l.id !== slotId));
      setOturumlar((prev) =>
        prev.filter((o) => o.source_slot !== slotId || o.durum !== 'PLANLANDI'),
      );
      setDetailLesson(null);
      setDetailOturum(null);
      try {
        await deleteSlot(slotId);
        setConfirmAction(null);
        show('Ders pasifleştirildi. İşlenmiş oturumlar değişmedi.');
        await reloadSlots();
        await loadWeek(weekStart);
        void refreshSummary(donem.baslangic, donem.bitis);
      } catch (err) {
        setLessons(prevLessons);
        setOturumlar(prevOturumlar);
        setDetailLesson(prevDetail);
        show(err instanceof Error ? err.message : 'Silinemedi', 'error');
      } finally {
        setDeleting(false);
      }
      return;
    }

    if (confirmAction.type === 'waiveTelafi') {
      const o = confirmAction.oturum;
      setBusyOturumId(o.id);
      try {
        const updated = await vazgecTelafi(o.id);
        setConfirmAction(null);
        setOturumlar((prev) => prev.map((x) => (x.id === o.id ? updated : x)));
        setDetailOturum((cur) => (cur && cur.id === o.id ? updated : cur));
        show('Telafiden vazgeçildi.');
        await refreshSummary(donem.baslangic, donem.bitis);
      } catch (err) {
        show(err instanceof Error ? err.message : 'Vazgeçilemedi.', 'error');
      } finally {
        setBusyOturumId(null);
      }
      return;
    }

    if (confirmAction.type === 'bulkApprove') {
      const { ids } = confirmAction;
      if (!ids.length || bulkBusy) return;
      setBulkBusy(true);
      try {
        const res = await topluSetOturumDurum(ids, 'ISLENDI');
        const byId = new Map(res.sessions.map((s) => [s.id, s]));
        setOturumlar((prev) => prev.map((x) => (byId.has(x.id) ? { ...x, ...byId.get(x.id)! } : x)));
        setConfirmAction(null);
        show(`${res.updated_count} oturum işlendi olarak onaylandı.`);
        await refreshSummary(donem.baslangic, donem.bitis);
      } catch (err) {
        show(err instanceof Error ? err.message : 'Toplu onay başarısız.', 'error');
      } finally {
        setBulkBusy(false);
      }
    }
  }

  function persistZaman(next: typeof config) {
    if (!programs.length) return;
    if (zamanTimer.current) clearTimeout(zamanTimer.current);
    zamanTimer.current = setTimeout(async () => {
      const payload = {
        zaman_baslangic: next.startTime,
        zaman_sure_dk: next.sureDk,
        zaman_ara_dk: next.araDk,
        zaman_ders_adet: next.dersAdet,
      };
      try {
        await Promise.all(programs.map((p) => updateProgram(p.id, payload)));
        setPrograms((prev) => prev.map((p) => ({ ...p, ...payload })));
      } catch (e) {
        show(e instanceof Error ? e.message : 'Zaman ayarları kaydedilemedi', 'error');
      }
    }, 400);
  }

  async function reloadSlots() {
    rematerializedWeeks.current.clear();
    if (!programs.length) {
      setLessons([]);
      return;
    }
    const results = await Promise.all(programs.map((p) => fetchSlots(p.id)));
    setLessons(results.flat().filter((s) => s.aktif !== false));
  }

  async function reloadLessons() {
    await reloadSlots();
    void refreshSummary(donem.baslangic, donem.bitis);
  }

  function openCreateDrawer(opts?: {
    mode?: 'template' | 'ek';
    date?: string;
    period?: PeriodRow;
    dersId?: number;
  }) {
    if (!canWrite) {
      show('Bu işlem için yazma yetkisi gerekir.', 'error');
      return;
    }
    const mode = opts?.mode || 'template';
    const date = opts?.date || todayIso();
    const slot = opts?.period || periods.find((p) => !p.isBreak) || periods[0];
    const start = slot?.baslangic || config.startTime || '09:00';
    const end = slot?.bitis || '09:50';
    const dersId = opts?.dersId
      ? String(opts.dersId)
      : paketDersleri[0]
        ? String(paketDersleri[0].id)
        : '';
    setCreateMode(mode);
    setForm({
      gun: String(isoWeekday(date)),
      session_date: date,
      baslangic: start,
      bitis: end,
      sure_dk: String(config.sureDk),
      ders_id: dersId,
      ogretmen_id: '',
      notes: '',
      ...EMPTY_SLOT_SURE,
    });
    setShowAllCreateTeachers(false);
    setCreateOpen(true);
  }

  function openCreateOnDate(date: string, period?: PeriodRow) {
    openCreateDrawer({ mode: 'template', date, period });
  }

  function slotForOturum(o: BirebirOturum): BirebirSlot | undefined {
    if (!o.source_slot) return undefined;
    return lessons.find((l) => l.id === o.source_slot);
  }

  async function moveOturum(o: BirebirOturum, date: string, period: PeriodRow) {
    const slot = slotForOturum(o);
    if (!slot) {
      show('Bu ders şablona bağlı değil, sürüklenemez.', 'error');
      return;
    }
    if (weekMoving) return;
    const times = movedLessonTimes(slot, period.baslangic);
    if (!times) {
      show('Ders bu saate taşınırsa gün sonunu aşıyor.', 'error');
      return;
    }
    const prevOturumlar = oturumlar;
    const prevLessons = lessons;
    oturumEpoch.current += 1;
    const gun = isoWeekday(date);
    setOturumlar((prev) =>
      sortOturumlar(
        prev.map((x) =>
          x.id === o.id
            ? { ...x, session_date: date, start_time: times.baslangic, end_time: times.bitis }
            : x,
        ),
      ),
    );
    setLessons((prev) =>
      prev.map((s) => (s.id === slot.id ? { ...s, gun, ...times } : s)),
    );
    setWeekMoving(true);
    try {
      await updateSlot(slot.id, { gun, ...times });
      show('Ders taşındı. İşlenmemiş oturumlar güncellendi.');
      await Promise.all([reloadSlots(), loadWeek(weekStart, { rematerialize: true })]);
      void refreshSummary(donem.baslangic, donem.bitis);
    } catch (err) {
      setOturumlar(prevOturumlar);
      setLessons(prevLessons);
      show(err instanceof Error ? err.message : 'Taşıma başarısız — çakışma olabilir.', 'error');
    } finally {
      setWeekMoving(false);
    }
  }

  async function swapOturum(a: BirebirOturum, b: BirebirOturum) {
    if (!a.source_slot || !b.source_slot) {
      show('Yalnızca programdaki dersler yer değiştirebilir.', 'error');
      return;
    }
    if (weekMoving) return;
    const prevOturumlar = oturumlar;
    const prevLessons = lessons;
    oturumEpoch.current += 1;
    const slotA = lessons.find((l) => l.id === a.source_slot);
    const slotB = lessons.find((l) => l.id === b.source_slot);
    setOturumlar((prev) =>
      sortOturumlar(
        prev.map((x) => {
          if (x.id === a.id) {
            return {
              ...x,
              session_date: b.session_date,
              start_time: b.start_time,
              end_time: b.end_time,
            };
          }
          if (x.id === b.id) {
            return {
              ...x,
              session_date: a.session_date,
              start_time: a.start_time,
              end_time: a.end_time,
            };
          }
          return x;
        }),
      ),
    );
    if (slotA && slotB) {
      setLessons((prev) =>
        prev.map((s) => {
          if (s.id === slotA.id) {
            return { ...s, gun: slotB.gun, baslangic: slotB.baslangic, bitis: slotB.bitis };
          }
          if (s.id === slotB.id) {
            return { ...s, gun: slotA.gun, baslangic: slotA.baslangic, bitis: slotA.bitis };
          }
          return s;
        }),
      );
    }
    setWeekMoving(true);
    try {
      await swapSlots(a.source_slot, b.source_slot);
      show('Dersler yer değiştirdi.');
      await Promise.all([reloadSlots(), loadWeek(weekStart, { rematerialize: true })]);
      void refreshSummary(donem.baslangic, donem.bitis);
    } catch (err) {
      setOturumlar(prevOturumlar);
      setLessons(prevLessons);
      show(err instanceof Error ? err.message : 'Yer değiştirme başarısız.', 'error');
    } finally {
      setWeekMoving(false);
    }
  }

  async function downloadWeekPdf() {
    if (!ogrenciId || weekPdfBusy || exportBusy) return;
    setWeekPdfBusy(true);
    try {
      await downloadHaftalikProgramPdf(ogrenciId, weekStart, addDaysIso(weekStart, 6));
      show('Seçili haftanın PDF çıktısı indirildi.');
    } catch (err) {
      show(err instanceof Error ? err.message : 'PDF indirilemedi', 'error');
    } finally {
      setWeekPdfBusy(false);
    }
  }

  async function downloadTemplatePdf() {
    if (!ogrenciId || exportBusy) return;
    setExportBusy(true);
    try {
      await downloadHaftalikProgramPdf(ogrenciId);
      show('Genel haftalık şablon PDF indirildi.');
    } catch (err) {
      show(err instanceof Error ? err.message : 'PDF indirilemedi', 'error');
    } finally {
      setExportBusy(false);
    }
  }

  async function downloadSummaryPdf() {
    if (!ogrenciId || exportBusy) return;
    setExportBusy(true);
    try {
      await downloadDersOzetiPdf(ogrenciId, donem.baslangic, donem.bitis);
      show('Dönem ders özeti PDF indirildi.');
    } catch (err) {
      show(err instanceof Error ? err.message : 'PDF indirilemedi', 'error');
    } finally {
      setExportBusy(false);
    }
  }

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!ogrenciId) return;
    const dersId = Number(form.ders_id);
    if (!dersId) {
      show('Ders seçin.', 'error');
      return;
    }
    if (!form.ogretmen_id) {
      show('Öğretmen seçin.', 'error');
      return;
    }
    if (durationBetween(form.baslangic, form.bitis) == null) {
      show('Bitiş saati başlangıçtan sonra olmalı.', 'error');
      return;
    }
    setSaving(true);
    try {
      if (createMode === 'ek') {
        if (!form.session_date) {
          show('Tarih seçin.', 'error');
          setSaving(false);
          return;
        }
        const targetProgramId = resolveProgramIdForDers(programs, dersId, lessons, 'ek');
        const created = await createOturum({
          session_date: form.session_date,
          start_time: form.baslangic,
          end_time: form.bitis,
          ogrenci_id: ogrenciId,
          ders_id: dersId,
          ogretmen_id: Number(form.ogretmen_id),
          program_id: targetProgramId || undefined,
          oturum_turu: 'EK',
          notes: form.notes.trim() || undefined,
          egitim_yili_id: egitimYiliId,
        });
        setCreateOpen(false);
        show(withWarningText('Tek seferlik ek ders eklendi.', created));
        await Promise.all([
          refreshSummary(donem.baslangic, donem.bitis),
          loadWeek(weekStart, { rematerialize: false }),
        ]);
      } else {
        const targetProgramId = resolveProgramIdForDers(programs, dersId, lessons, 'template');
        if (!targetProgramId) {
          setSaving(false);
          return;
        }
        await createSlot(targetProgramId, {
          gun: Number(form.gun),
          baslangic: form.baslangic,
          bitis: form.bitis,
          sure_dk: Number(form.sure_dk || config.sureDk),
          ders_id: dersId,
          ogretmen_id: Number(form.ogretmen_id),
          ...slotSurePayload(form),
        });
        setCreateOpen(false);
        show('Ders haftalık şablona eklendi.');
        await reloadLessons();
        await loadWeek(weekStart, { rematerialize: true });
      }
    } catch (err) {
      show(err instanceof Error ? err.message : 'Kayıt başarısız — çakışma olabilir.', 'error');
    } finally {
      setSaving(false);
    }
  }

  function openOturumDrawer(o: BirebirOturum) {
    setDetailLesson(null);
    setDetailOturum(o);
  }

  function openSlotDrawer(lesson: BirebirSlot) {
    setDetailOturum(null);
    setDetailLesson(lesson);
  }

  async function handleSaveSlotInline(slotId: number, payload: Record<string, unknown>) {
    setSavingEdit(true);
    try {
      await updateSlot(slotId, payload);
      show('Şablon dersi güncellendi.');
      setDetailLesson(null);
      setDetailOturum(null);
      await reloadLessons();
      await loadWeek(weekStart, { rematerialize: true });
    } catch (err) {
      show(err instanceof Error ? err.message : 'Güncelleme başarısız.', 'error');
    } finally {
      setSavingEdit(false);
    }
  }

  function goTab(next: OpsTab, filter?: DersFilter) {
    setTab(next);
    if (filter) setDersFilter(filter);
    if (typeof window !== 'undefined' && ogrenciId) {
      const qs = new URLSearchParams();
      qs.set('ogrenci_id', String(ogrenciId));
      qs.set('tab', next);
      const f = filter ?? dersFilter;
      if (f && f !== 'all' && next === 'dersler') qs.set('filter', f);
      window.history.replaceState(null, '', `${window.location.pathname}?${qs.toString()}`);
    }
  }

  async function openDersDetay(ders: DersOzetKirilimi) {
    if (!ogrenciId) return;
    setDersDetay(ders);
    setDersGecmis(null);
    setDersGecmisLoading(true);
    try {
      const data = await fetchDersGecmis(ogrenciId, ders.ders_id, donem.baslangic, donemEnd);
      setDersGecmis(data);
    } catch (err) {
      show(err instanceof Error ? err.message : 'Ders geçmişi yüklenemedi', 'error');
    } finally {
      setDersGecmisLoading(false);
    }
  }

  async function downloadDersDetayPdf() {
    if (!ogrenciId || !dersDetay) return;
    setDersGecmisBusy(true);
    try {
      await downloadDersGecmisPdf(ogrenciId, dersDetay.ders_id, donem.baslangic, donemEnd);
      show('Ders geçmişi PDF indirildi.');
    } catch (err) {
      show(err instanceof Error ? err.message : 'PDF indirilemedi', 'error');
    } finally {
      setDersGecmisBusy(false);
    }
  }

  async function applyDersTatil(dersId: number, tarih: string, mode: 'tatil' | 'devam') {
    if (!ogrenciId) return;
    const key = `${dersId}:${tarih}`;
    setTatilBusyKey(key);
    try {
      const res = await setDersTatilKarar(ogrenciId, dersId, { date: tarih, mode });
      show(res.message || (mode === 'devam' ? 'Ders devam edecek' : 'Ders tatil yapıldı'));
      await refreshSummary(donem.baslangic, donem.bitis);
      if (dersDetay && dersDetay.ders_id === dersId) {
        const data = await fetchDersGecmis(ogrenciId, dersId, donem.baslangic, donemEnd);
        setDersGecmis(data);
      }
    } catch (err) {
      show(err instanceof Error ? err.message : 'Tatil kararı kaydedilemedi', 'error');
    } finally {
      setTatilBusyKey(null);
    }
  }

  async function generateSessions() {
    if (!canWrite) {
      show('Bu işlem için yazma yetkisi gerekir.', 'error');
      return;
    }
    if (!programs.length || !donem.baslangic || materializing) return;
    setMaterializing(true);
    try {
      const targetEnd = donemViewEnd(donem.baslangic, donem.bitis);
      const chunks: Array<[string, string]> = [];
      let cursor = donem.baslangic;
      while (cursor <= targetEnd) {
        const chunkEnd = dayjs(cursor).add(360, 'day').format('YYYY-MM-DD');
        const boundedEnd = chunkEnd < targetEnd ? chunkEnd : targetEnd;
        chunks.push([cursor, boundedEnd]);
        if (boundedEnd >= targetEnd) break;
        cursor = dayjs(boundedEnd).add(1, 'day').format('YYYY-MM-DD');
      }
      const results = [];
      for (const p of programs) {
        const pStart = p.baslangic_tarihi || donem.baslangic;
        const pEnd = p.bitis_tarihi || targetEnd;
        for (const [cStart, cEnd] of chunks) {
          const s = cStart > pStart ? cStart : pStart;
          const e = cEnd < pEnd ? cEnd : pEnd;
          if (e >= s) {
            results.push(await materializeProgram(p.id, s, e));
          }
        }
      }
      const created = results.reduce((a, r) => a + r.created, 0);
      const skippedHoliday = results.reduce((a, r) => a + r.skipped_holiday, 0);
      const skippedExisting = results.reduce((a, r) => a + r.skipped_existing, 0);
      const parts = [`${created} oturum oluşturuldu`];
      if (skippedHoliday) parts.push(`${skippedHoliday} tatil nedeniyle atlandı`);
      if (skippedExisting) parts.push(`${skippedExisting} zaten vardı`);
      show(parts.join(' · '));
      rematerializedWeeks.current.clear();
      await Promise.all([
        refreshSummary(donem.baslangic, donem.bitis),
        loadWeek(weekStart, { rematerialize: false }),
      ]);
    } catch (err) {
      show(err instanceof Error ? err.message : 'Oturumlar üretilemedi.', 'error');
    } finally {
      setMaterializing(false);
    }
  }

  async function handleDurumChange(o: BirebirOturum, durum: string) {
    if (!canWrite) {
      show('Bu işlem için yazma yetkisi gerekir.', 'error');
      return;
    }
    if (busyOturumId) return;
    if (yoklamaNeedsDrawer(durum)) {
      setYoklamaTarget({ oturum: o, durum });
      return;
    }
    await applyDurumChange(o.id, { durum });
  }

  async function applyDurumChange(oturumId: number, payload: SetOturumDurumPayload) {
    if (!canWrite) {
      show('Bu işlem için yazma yetkisi gerekir.', 'error');
      return;
    }
    if (busyOturumId) return;
    setBusyOturumId(oturumId);
    const snapshot = oturumlar;
    setOturumlar((prev) =>
      prev.map((x) => (x.id === oturumId ? { ...x, durum: payload.durum } : x)),
    );
    try {
      const updated = await setOturumDurum(oturumId, payload);
      setOturumlar((prev) => prev.map((x) => (x.id === oturumId ? updated : x)));
      setDetailOturum((cur) => (cur && cur.id === oturumId ? updated : cur));
      show('Durum güncellendi.');
      setYoklamaTarget(null);
      await refreshSummary(donem.baslangic, donem.bitis);
    } catch (err) {
      setOturumlar(snapshot);
      show(err instanceof Error ? err.message : 'Durum güncellenemedi.', 'error');
    } finally {
      setBusyOturumId(null);
    }
  }

  async function handleDetailTeacherSave(o: BirebirOturum, nextTeacherId: number) {
    if (!nextTeacherId || nextTeacherId === o.ogretmen) return;
    try {
      const updated = await changeOturumOgretmen(o.id, nextTeacherId);
      setDetailOturum((cur) => (cur && cur.id === updated.id ? updated : cur));
      setOturumlar((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      show(withWarningText('Oturum öğretmeni güncellendi.', updated));
      await refreshSummary(donem.baslangic, donem.bitis);
    } catch (err) {
      show(err instanceof Error ? err.message : 'Öğretmen değiştirilemedi.', 'error');
    }
  }

  async function handleSaveSessionNote(o: BirebirOturum, notes: string) {
    const payload: SetOturumDurumPayload = {
      durum: o.durum,
      notes,
      send_whatsapp: false,
    };
    if (['OGRETMEN_GELMEDI', 'OGRENCI_GELMEDI', 'IPTAL'].includes(o.durum)) {
      if (o.sebep_kodu) payload.sebep_kodu = o.sebep_kodu;
      if (o.sebep_aciklama) payload.sebep_aciklama = o.sebep_aciklama;
      if (o.telafi_durumu === 'BEKLENIYOR' || o.telafi_durumu === 'GEREKMIYOR') {
        payload.telafi_durumu = o.telafi_durumu;
      }
    }
    try {
      const updated = await setOturumDurum(o.id, payload);
      setDetailOturum((cur) => (cur && cur.id === updated.id ? updated : cur));
      setOturumlar((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      show('Oturum notu kaydedildi.');
    } catch (err) {
      show(err instanceof Error ? err.message : 'Not kaydedilemedi.', 'error');
    }
  }

  function openTelafi(o: BirebirOturum) {
    setTelafiFor(o);
    setTelafiForm({
      session_date: dayjs().add(1, 'day').format('YYYY-MM-DD'),
      start_time: o.start_time.slice(0, 5),
      end_time: o.end_time.slice(0, 5),
      ogretmen_id: String(o.ogretmen),
    });
  }

  async function onCreateTelafi(e: React.FormEvent) {
    e.preventDefault();
    if (!telafiFor) return;
    setSavingTelafi(true);
    try {
      const created = await createTelafi(telafiFor.id, {
        session_date: telafiForm.session_date,
        start_time: telafiForm.start_time,
        end_time: telafiForm.end_time,
      });
      show(withWarningText('Telafi dersi oluşturuldu.', created));
      setTelafiFor(null);
      await Promise.all([
        refreshSummary(donem.baslangic, donem.bitis),
        loadWeek(weekStart, { rematerialize: false }),
      ]);
    } catch (err) {
      show(err instanceof Error ? err.message : 'Telafi oluşturulamadı.', 'error');
    } finally {
      setSavingTelafi(false);
    }
  }

  const filteredOturumlar = useMemo(() => {
    const q = dersQ.trim().toLocaleLowerCase('tr');
    return oturumlar.filter((o) => {
      if (!matchesDersFilter(o, dersFilter)) return false;
      if (filterDersId && String(o.ders) !== filterDersId) return false;
      if (filterOgretmenId && String(o.ogretmen) !== filterOgretmenId) return false;
      if (filterFrom && o.session_date < filterFrom) return false;
      if (filterTo && o.session_date > filterTo) return false;
      if (!q) return true;
      const hay = `${o.ders_ad} ${resolveDersLabel(o, useKisaAd)} ${o.ogretmen_ad} ${o.durum_display} ${o.oturum_turu_display} ${o.notes || ''} ${o.oda_ad || ''}`.toLocaleLowerCase('tr');
      return hay.includes(q);
    });
  }, [oturumlar, dersFilter, filterDersId, filterOgretmenId, filterFrom, filterTo, dersQ, useKisaAd]);

  const dersOptions = useMemo(() => {
    if (paketDersleri.length) {
      return paketDersleri.map((d) => ({ id: d.id, ad: d.ad, kisa_ad: d.kisa_ad }));
    }
    return (meta?.dersler || []).map((d) => ({ id: d.id, ad: d.ad, kisa_ad: d.kisa_ad }));
  }, [paketDersleri, meta]);

  const todayDate = todayIso();
  const todayPending = useMemo(
    () => oturumlar.filter((o) => o.session_date === todayDate && rowActionsFor(o).canComplete),
    [oturumlar, todayDate],
  );
  const telafiPendingCount = useMemo(
    () =>
      oturumlar.filter(
        (o) => o.telafi_durumu === 'BEKLENIYOR' && o.oturum_turu !== 'TELAFI',
      ).length,
    [oturumlar],
  );

  const ogrenciAd = summary?.ogrenci_ad || primary?.ogrenci_ad || `Öğrenci #${ogrenciId}`;

  const createTeacherChoices = useMemo(
    () =>
      filterTeachersForDers(meta?.teachers || [], form.ders_id, {
        showAll: showAllCreateTeachers,
        emptyLabel: 'Seçin',
      }),
    [meta?.teachers, form.ders_id, showAllCreateTeachers],
  );

  if (!ogrenciId) {
    return (
      <StudentPickerView
        toastNode={toastNode}
        metaError={metaError}
        error={error}
        pickerQ={pickerQ}
        onSearchChange={setPickerQ}
        listHref={listHref}
        pickerPending={!ready || pickerLoading || !pickerLoaded}
        pickerGroups={pickerGroups}
        onSelectStudent={openStudent}
      />
    );
  }

  const mevcutSablonlar = form.ders_id
    ? lessons.filter((s) => s.aktif !== false && String(s.ders) === form.ders_id)
    : [];

  return (
    <div className="od-scope od-ops od-ws">
      {toastNode}

      <OgrenciOzelDersHeader
        ogrenciId={ogrenciId}
        ogrenciAd={ogrenciAd}
        listHref={listHref}
        summary={summary}
        donem={donem}
        tab={tab}
        programCount={programs.length}
        slotCount={lessons.filter((s) => s.aktif !== false).length}
        sessionCount={oturumlar.length}
        missingQuotaCount={missingQuotaCount}
        todayPending={todayPending}
        telafiPendingCount={telafiPendingCount}
        useKisaAd={useKisaAd}
        weekStart={weekStart}
        hasPrograms={programs.length > 0}
        canWrite={canWrite}
        loading={loading}
        materializing={materializing}
        weekPdfBusy={weekPdfBusy}
        exportBusy={exportBusy}
        busyOturumId={busyOturumId}
        switcherOpen={switcherOpen}
        switcherQ={switcherQ}
        switcherGroups={switcherGroups}
        pickerLoading={pickerLoading}
        pickerLoaded={pickerLoaded}
        switcherRef={switcherRef}
        switcherSearchRef={switcherSearchRef}
        onToggleSwitcher={() => {
          setSwitcherOpen((v) => !v);
          setSwitcherQ('');
        }}
        onCloseSwitcher={() => {
          setSwitcherOpen(false);
          setSwitcherQ('');
        }}
        onSwitcherSearchChange={setSwitcherQ}
        onSelectStudent={openStudent}
        onOpenPeriodSettings={() => {
          setAyarSection('packages');
          goTab('ayarlar');
        }}
        onOpenHolidays={() => setTatilDrawerOpen(true)}
        onOpenCreate={(mode) => openCreateDrawer({ mode: mode || 'template' })}
        onDownloadWeekPdf={() => void downloadWeekPdf()}
        onDownloadTemplatePdf={() => void downloadTemplatePdf()}
        onDownloadSummaryPdf={() => void downloadSummaryPdf()}
        onShareWhatsApp={(mode) => setShareNotifyMode(mode)}
        onToggleKisaAd={() => setUseKisaAd(!useKisaAd)}
        onMaterialize={() => void generateSessions()}
        onRefresh={() => void loadAll()}
        onClearStudent={clearStudent}
        onQuickApproveToday={(id) => void applyDurumChange(id, { durum: 'ISLENDI' })}
        onSelectTab={goTab}
      />

      {(error || metaError) && <div className="od-banner-error">{error || metaError}</div>}

      {loading && programs.length === 0 ? (
        <PageLoadingCard label="Özel ders programları yükleniyor…" />
      ) : null}

      {!loading && programs.length === 0 ? (
        <EmptyState
          icon={<IconBookOpen size={28} />}
          title="Bu öğrenci için henüz özel ders programı oluşturulmamış."
          description="Öğrenci Planları sayfasından eşitleyin veya yeni program oluşturun."
          action={
            <Link className="od-btn od-btn-primary od-btn-sm" href={listHref}>
              Öğrenci Planlarına Dön
            </Link>
          }
        />
      ) : null}

      {programs.length > 0 && (
        <div className="od-ws-panels">
          <div
            className="od-ws-panel"
            role="tabpanel"
            aria-labelledby="od-ws-tab-program"
            hidden={tab !== 'program'}
          >
            <OgrenciProgramWorkspace
              active={tab === 'program'}
              weekStart={weekStart}
              periods={periods}
              oturumlar={oturumlar.filter(
                (o) =>
                  o.session_date >= weekStart && o.session_date <= addDaysIso(weekStart, 6),
              )}
              slotStarts={slotStarts}
              holidays={summary?.tatiller}
              lessons={lessons}
              programs={programs}
              paketDersleri={paketDersleri}
              useKisaAd={useKisaAd}
              weekLoading={weekLoading}
              weekMoving={weekMoving}
              zamanSummary={`${config.startTime} · ${config.sureDk} dk`}
              zamanOpen={zamanOpen}
              onToggleZaman={() => setZamanOpen((v) => !v)}
              zamanPanel={
                <div className="od-week-zaman-inner">
                  <div className="od-week-zaman-head">
                    <div>
                      <strong>Takvim Saat Izgarası</strong>
                      <span>Değişiklikler anında takvime ve haftalık görünüme yansır.</span>
                    </div>
                    <button
                      type="button"
                      className="od-btn od-btn-ghost od-btn-sm"
                      aria-label="Saat ızgarası ayarlarını kapat"
                      onClick={() => setZamanOpen(false)}
                    >
                      <IconClose size={14} /> Kapat
                    </button>
                  </div>
                  <div className="od-week-zaman-fields">
                    <div className="od-filter-field">
                      <label htmlFor={configStartId}>Başlangıç</label>
                      <QuickTimePicker
                        id={configStartId}
                        ariaLabel="Takvim başlangıç saati"
                        value={config.startTime}
                        onChange={(val) => {
                          const next = { ...config, startTime: val || '09:00' };
                          setConfig(next);
                          persistZaman(next);
                        }}
                      />
                    </div>
                    <div className="od-filter-field">
                      <label htmlFor={configSureId}>Ders (dk)</label>
                      <DraftNumberInput
                        id={configSureId}
                        min={15}
                        max={180}
                        fallback={50}
                        ariaLabel="Ders süresi dakika"
                        value={config.sureDk}
                        onCommit={(n) => {
                          const next = { ...config, sureDk: n };
                          setConfig(next);
                          persistZaman(next);
                        }}
                        style={{ width: 76 }}
                      />
                    </div>
                    <div className="od-filter-field">
                      <label htmlFor={configAraId}>Ara (dk)</label>
                      <DraftNumberInput
                        id={configAraId}
                        min={0}
                        max={60}
                        fallback={0}
                        ariaLabel="Teneffüs süresi dakika"
                        value={config.araDk}
                        onCommit={(n) => {
                          const next = { ...config, araDk: n };
                          setConfig(next);
                          persistZaman(next);
                        }}
                        style={{ width: 76 }}
                      />
                    </div>
                    <div className="od-filter-field">
                      <label htmlFor={configAdetId}>Adet</label>
                      <DraftNumberInput
                        id={configAdetId}
                        min={1}
                        max={16}
                        fallback={8}
                        ariaLabel="Günlük ders dilimi sayısı"
                        value={config.dersAdet}
                        onCommit={(n) => {
                          const next = { ...config, dersAdet: n };
                          setConfig(next);
                          persistZaman(next);
                        }}
                        style={{ width: 76 }}
                      />
                    </div>
                  </div>
                </div>
              }
              onPrevWeek={() => setWeekStart((w) => addDaysIso(w, -7))}
              onNextWeek={() => setWeekStart((w) => addDaysIso(w, 7))}
              onThisWeek={() => setWeekStart(startOfIsoWeek())}
              onAddAt={openCreateOnDate}
              onOpenOturum={openOturumDrawer}
              onQuickApprove={canWrite ? (o) => void handleDurumChange(o, 'ISLENDI') : undefined}
              onMove={(o, date, period) => void moveOturum(o, date, period)}
              onSwap={(a, b) => void swapOturum(a, b)}
              onOpenLesson={openSlotDrawer}
              onCreateTemplateForDers={(dersId) =>
                openCreateDrawer({ mode: 'template', dersId })
              }
              onCreateEkDers={() => openCreateDrawer({ mode: 'ek' })}
            />
          </div>

          <div
            className="od-ws-panel"
            role="tabpanel"
            aria-labelledby="od-ws-tab-dersler"
            hidden={tab !== 'dersler'}
          >
            <OgrenciDerslerWorkspace
              summary={summary}
              oturumlar={oturumlar}
              filteredOturumlar={filteredOturumlar}
              useKisaAd={useKisaAd}
              dersFilter={dersFilter}
              dersQ={dersQ}
              filterDersId={filterDersId}
              filterOgretmenId={filterOgretmenId}
              filterFrom={filterFrom}
              filterTo={filterTo}
              busyOturumId={busyOturumId}
              bulkBusy={bulkBusy}
              materializing={materializing}
              oturumHref={oturumHref}
              onDersFilterChange={setDersFilter}
              onDersQChange={setDersQ}
              onFilterDersIdChange={setFilterDersId}
              onFilterOgretmenIdChange={setFilterOgretmenId}
              onFilterFromChange={setFilterFrom}
              onFilterToChange={setFilterTo}
              onClearFilters={() => {
                setFilterFrom('');
                setFilterTo('');
                setFilterDersId('');
                setFilterOgretmenId('');
                setDersQ('');
                setDersFilter('all');
              }}
              onOpenDersDetay={(d) => void openDersDetay(d)}
              onOpenOturum={openOturumDrawer}
              onDurumChange={(o, d) => void handleDurumChange(o, d)}
              onOpenTelafi={openTelafi}
              onWaiveTelafi={(o) => setConfirmAction({ type: 'waiveTelafi', oturum: o })}
              onBulkApprove={(ids) => setConfirmAction({ type: 'bulkApprove', ids })}
              onGenerateSessions={() => void generateSessions()}
              onOpenCreateEkDers={() => openCreateDrawer({ mode: 'ek' })}
            />
          </div>

          <div
            className="od-ws-panel"
            role="tabpanel"
            aria-labelledby="od-ws-tab-ayarlar"
            hidden={tab !== 'ayarlar'}
          >
            <ProgramAyarlarView
              ogrenciId={ogrenciId}
              section={ayarSection}
              onSectionChange={setAyarSection}
              donem={donem}
              onChangeDonem={setDonem}
              onSaveDonem={() => void saveDonem()}
              savingDonem={savingDonem}
              config={config}
              onChangeConfig={(next) => {
                setConfig(next);
                persistZaman(next);
              }}
              useKisaAd={useKisaAd}
              onChangeUseKisaAd={setUseKisaAd}
              programs={programs}
              programNote={primary?.notlar || ''}
              savingProgramNote={savingProgramNote}
              onSaveProgramNote={(note) => void saveProgramNote(note)}
              tatiller={summary?.tatiller || []}
              tatilCarpmalari={summary?.tatil_carpmalari || []}
              tatilBusyKey={tatilBusyKey}
              onApplyDersTatil={(dersId, tarih, mode) =>
                void applyDersTatil(dersId, tarih, mode)
              }
              closingProgram={closingProgram}
              onClosePrograms={() => {
                if (programs.some((p) => p.durum === 'AKTIF')) {
                  setConfirmAction({ type: 'closeProgram' });
                }
              }}
              onCloseSingleProgram={(program) =>
                setConfirmAction({ type: 'closeSingleProgram', program })
              }
              onCreateTemplateForDers={(dersId) =>
                openCreateDrawer({ mode: 'template', dersId })
              }
              isMuhasebe={pathname.startsWith('/muhasebe')}
            />
          </div>
        </div>
      )}

      <Drawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        icon={<IconPlus size={19} />}
        title={createMode === 'ek' ? 'Tek Seferlik Ek Ders Ekle' : 'Programa Ders Ekle'}
        description={
          createMode === 'ek'
            ? ogrenciAd
              ? `${ogrenciAd} · yalnızca seçilen tarihe eklenir`
              : 'Yalnızca seçilen tarihe eklenir'
            : ogrenciAd
              ? `${ogrenciAd} · her hafta tekrarlanır`
              : 'Her hafta aynı gün ve saatte tekrarlanır'
        }
        footer={
          <>
            <button
              type="button"
              className="od-btn od-btn-secondary"
              onClick={() => setCreateOpen(false)}
            >
              Vazgeç
            </button>
            <button
              type="submit"
              form="od-ops-create"
              className="od-btn od-btn-primary"
              disabled={saving}
            >
              {saving
                ? 'Kaydediliyor…'
                : createMode === 'ek'
                  ? 'Ek Ders Ekle'
                  : 'Şablona Ekle'}
            </button>
          </>
        }
      >
        <form id="od-ops-create" className="od-drw-stack" onSubmit={onCreate}>
          <section className="od-drw-card">
            <div className="od-drw-card-head">
              <h3>
                <IconCalendar size={14} /> Kayıt Türü & Zaman
              </h3>
            </div>
            <div className="od-form">
              <div className="od-form-group">
                <label>Kayıt Türü</label>
                <Segmented
                  value={createMode}
                  onChange={(v) => setCreateMode(v as 'template' | 'ek')}
                  options={[
                    { value: 'template', label: 'Haftalık Şablon' },
                    { value: 'ek', label: 'Tek Seferlik Ek Ders' },
                  ]}
                />
              </div>

              {createMode === 'template' ? (
                <div className="od-form-group">
                  <label>Gün</label>
                  <AuraSelect
                    ariaLabel="Gün"
                    value={form.gun}
                    onChange={(val) => setForm((f) => ({ ...f, gun: val }))}
                    options={GUN_LABELS.slice(1).map((g, i) => ({ value: String(i + 1), label: g }))}
                  />
                </div>
              ) : (
                <div className="od-form-group">
                  <label htmlFor={ekDateId}>
                    Tarih <span className="req">*</span>
                  </label>
                  <AppDatePicker
                    id={ekDateId}
                    ariaLabel="Ek ders tarihi"
                    allowClear={false}
                    value={form.session_date}
                    onChange={(iso) => setForm((f) => ({ ...f, session_date: iso }))}
                  />
                </div>
              )}

              <SlotClockFields
                value={form}
                onChange={(next) => setForm((f) => ({ ...f, ...next }))}
                periods={periods}
                defaultSureDk={config.sureDk}
              />
            </div>
          </section>

          <section className="od-drw-card">
            <div className="od-drw-card-head">
              <h3>
                <IconBookOpen size={14} /> Ders & Öğretmen
              </h3>
            </div>
            <div className="od-form">
              <div className="od-form-group">
                <label>
                  Ders <span className="req">*</span>
                </label>
                <AuraSelect
                  ariaLabel="Ders"
                  placeholder="Seçin"
                  value={form.ders_id}
                  onChange={(val) => {
                    setShowAllCreateTeachers(false);
                    const nextChoice = filterTeachersForDers(meta?.teachers || [], val);
                    setForm((f) => ({
                      ...f,
                      ders_id: val,
                      ogretmen_id:
                        f.ogretmen_id && nextChoice.options.some((o) => o.value === f.ogretmen_id)
                          ? f.ogretmen_id
                          : '',
                    }));
                  }}
                  options={[
                    { value: '', label: 'Seçin' },
                    ...dersOptions.map((d) => ({
                      value: String(d.id),
                      label: resolveDersLabel({ ders_ad: d.ad, ders_kisa_ad: d.kisa_ad }, useKisaAd),
                    })),
                  ]}
                />
                {createMode === 'template' && mevcutSablonlar.length > 0 && (
                  <p className="od-form-hint">
                    Bu dersin haftada {mevcutSablonlar.length} şablonu var (
                    {mevcutSablonlar
                      .map((s) => `${GUN_LABELS[s.gun] || ''} ${s.baslangic.slice(0, 5)}`.trim())
                      .join(', ')}
                    ). Yeni kayıt eskilerini silmez.
                  </p>
                )}
              </div>

              <div className="od-form-group">
                <div className="od-field-label-row">
                  <label>
                    Öğretmen <span className="req">*</span>
                  </label>
                  {createTeacherChoices.hasCatalog && form.ders_id && (
                    <div className="od-teacher-scope-hint">
                      <span>
                        {showAllCreateTeachers
                          ? `Tüm personel (${createTeacherChoices.totalCount})`
                          : createTeacherChoices.matchCount > 0
                            ? `Branştan ${createTeacherChoices.matchCount} kişi`
                            : 'Eşleşen öğretmen yok'}
                      </span>
                      {createTeacherChoices.totalCount > createTeacherChoices.matchCount && (
                        <button
                          type="button"
                          className="od-teacher-scope-btn"
                          onClick={() => setShowAllCreateTeachers((v) => !v)}
                        >
                          {showAllCreateTeachers ? 'Sadece branş' : 'Tüm personeli göster'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <AuraSelect
                  ariaLabel="Öğretmen"
                  placeholder="Seçin"
                  value={form.ogretmen_id}
                  onChange={(val) => setForm((f) => ({ ...f, ogretmen_id: val }))}
                  options={createTeacherChoices.options}
                />
                {form.ogretmen_id && (createMode === 'ek' ? form.session_date : form.gun) && (
                  <div className="os-occupancy-strip">
                    <strong>
                      {createMode === 'ek'
                        ? `${formatDateTr(form.session_date)} Öğretmen Doluluğu`
                        : `${GUN_LABELS[Number(form.gun)] || ''} Günü Öğretmen Doluluğu`}
                    </strong>
                    {createTeacherBusyLoading ? (
                      <span className="od-cell-muted">Doluluk kontrol ediliyor…</span>
                    ) : createTeacherBusy.length === 0 ? (
                      <span className="od-cell-muted">Çakışan aktif ders görünmüyor.</span>
                    ) : (
                      <div className="os-occupancy-pills">
                        {createTeacherBusy.map((blk, i) => (
                          <span
                            key={`${blk.start_time}-${i}`}
                            className={`os-occupancy-pill${blk.kind === 'sinif' ? ' is-sinif' : ''}`}
                          >
                            {blk.start_time}–{blk.end_time} ·{' '}
                            {blk.kind === 'sinif' ? 'Sınıf' : 'Özel'}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="od-drw-card">
            <div className="od-drw-card-head">
              <h3>
                <IconClock size={14} /> {createMode === 'template' ? 'Süre & Kota' : 'Oturum Notu'}
              </h3>
            </div>
            <div className="od-form">
              {createMode === 'template' ? (
                <SlotSureFields
                  value={form}
                  onChange={(next) => setForm((f) => ({ ...f, ...next }))}
                  programStart={donem.baslangic || primary?.baslangic_tarihi}
                  programEnd={donem.bitis || primary?.bitis_tarihi}
                  gunLabel={GUN_LABELS[Number(form.gun)] || ''}
                  saatLabel={`${form.baslangic}–${form.bitis}`}
                />
              ) : (
                <div className="od-form-group">
                  <label htmlFor={ekNotesId}>Not (opsiyonel)</label>
                  <textarea
                    id={ekNotesId}
                    className="od-drw-textarea"
                    rows={2}
                    value={form.notes}
                    onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                    placeholder="Ek ders açıklaması…"
                  />
                </div>
              )}
            </div>
          </section>
        </form>
      </Drawer>

      <OgrenciOzelDersDetayDrawer
        oturum={detailOturum}
        linkedSlot={detailOturum ? slotForOturum(detailOturum) : undefined}
        directTemplate={detailLesson}
        useKisaAd={useKisaAd}
        teachers={meta?.teachers || []}
        dersOptions={dersOptions}
        periods={periods}
        defaultSureDk={config.sureDk}
        programStart={donem.baslangic || primary?.baslangic_tarihi}
        programEnd={donem.bitis || primary?.bitis_tarihi}
        busyOturumId={busyOturumId}
        savingEdit={savingEdit}
        deleting={deleting}
        endingEarly={endingEarly}
        onClose={() => {
          setDetailOturum(null);
          setDetailLesson(null);
        }}
        onDurumChange={(o, durum) => void handleDurumChange(o, durum)}
        onChangeTeacher={handleDetailTeacherSave}
        onSaveNote={handleSaveSessionNote}
        onOpenTelafi={(o) => {
          setDetailOturum(null);
          setDetailLesson(null);
          openTelafi(o);
        }}
        onWaiveTelafi={(o) => setConfirmAction({ type: 'waiveTelafi', oturum: o })}
        onSaveSlot={handleSaveSlotInline}
        onEndSlotEarly={(slot, fromDate) =>
          setConfirmAction({
            type: 'endEarly',
            slot,
            fromDate: fromDate || dateOnIsoWeek(weekStart, slot.gun),
          })
        }
        onDeleteSlot={(slot) => setConfirmAction({ type: 'deleteSlot', slot })}
      />

      <Drawer
        open={Boolean(telafiFor)}
        onClose={() => setTelafiFor(null)}
        icon={<IconRotateCcw size={19} />}
        title="Telafi Dersi Oluştur"
        description={
          telafiFor
            ? `${formatDateTr(telafiFor.session_date)} · ${resolveDersLabel(telafiFor, useKisaAd)}`
            : ''
        }
        footer={
          <>
            <button
              type="button"
              className="od-btn od-btn-secondary"
              onClick={() => setTelafiFor(null)}
            >
              Vazgeç
            </button>
            <button
              type="submit"
              form="od-ops-telafi"
              className="od-btn od-btn-primary"
              disabled={savingTelafi}
            >
              {savingTelafi ? 'Kaydediliyor…' : 'Telafi Oluştur'}
            </button>
          </>
        }
      >
        {telafiFor && (
          <form id="od-ops-telafi" className="od-drw-stack" onSubmit={onCreateTelafi}>
            <section className="od-drw-card">
              <div className="od-drw-card-head">
                <h3>
                  <IconCalendar size={14} /> Tarih & Saat
                </h3>
              </div>
              <div className="od-form">
                <div className="od-form-group">
                  <label htmlFor={telafiDateId}>Tarih</label>
                  <AppDatePicker
                    id={telafiDateId}
                    ariaLabel="Telafi tarihi"
                    allowClear={false}
                    value={telafiForm.session_date}
                    onChange={(iso) => setTelafiForm((f) => ({ ...f, session_date: iso }))}
                  />
                </div>
                <div className="od-form-row">
                  <div className="od-form-group">
                    <label htmlFor={telafiStartId}>Başlangıç</label>
                    <QuickTimePicker
                      id={telafiStartId}
                      ariaLabel="Telafi başlangıç saati"
                      required
                      value={telafiForm.start_time}
                      onChange={(val) => setTelafiForm((f) => ({ ...f, start_time: val }))}
                    />
                  </div>
                  <div className="od-form-group">
                    <label htmlFor={telafiEndId}>Bitiş</label>
                    <QuickTimePicker
                      id={telafiEndId}
                      ariaLabel="Telafi bitiş saati"
                      required
                      value={telafiForm.end_time}
                      onChange={(val) => setTelafiForm((f) => ({ ...f, end_time: val }))}
                    />
                  </div>
                </div>
                <div className="od-form-group">
                  <label htmlFor={telafiTeacherId}>Öğretmen</label>
                  <input
                    id={telafiTeacherId}
                    readOnly
                    value={telafiFor.ogretmen_ad}
                    className="od-input"
                  />
                  <span className="od-form-hint">Kaynak oturumdan otomatik devralınır.</span>
                </div>
              </div>
            </section>
          </form>
        )}
      </Drawer>

      <Drawer
        open={Boolean(dersDetay)}
        onClose={() => {
          setDersDetay(null);
          setDersGecmis(null);
        }}
        wide
        icon={<IconFileText size={19} />}
        title={
          dersDetay
            ? resolveDersLabel(
                { ders_ad: dersDetay.ders_ad, ders_kisa_ad: dersDetay.ders_kisa_ad },
                useKisaAd,
              )
            : 'Ders geçmişi'
        }
        description={
          dersGecmis
            ? `${dersGecmis.donem_label} · ${dersGecmis.kayitlar.length} kayıt`
            : 'Tarih tarih işlenen, iptal ve telafi kayıtları'
        }
        footer={
          <>
            <button
              type="button"
              className="od-btn od-btn-secondary"
              onClick={() => {
                setDersDetay(null);
                setDersGecmis(null);
              }}
            >
              Kapat
            </button>
            <button
              type="button"
              className="od-btn od-btn-secondary"
              disabled={!dersDetay || dersGecmisBusy}
              onClick={() => void downloadDersDetayPdf()}
            >
              <IconFileText size={14} />
              {dersGecmisBusy ? 'İndiriliyor…' : 'PDF indir'}
            </button>
            <button
              type="button"
              className="od-btn od-btn-primary"
              disabled={!dersDetay || !dersGecmis || dersGecmis.kayitlar.length === 0}
              onClick={() => setDersGecmisNotifyOpen(true)}
            >
              <IconSend size={14} />
              WhatsApp
            </button>
          </>
        }
      >
        {dersGecmisLoading ? (
          <p className="od-cell-muted">Kayıtlar yükleniyor…</p>
        ) : !dersGecmis || dersGecmis.kayitlar.length === 0 ? (
          <p className="od-cell-muted">
            Bu dönemde bu ders için kayıt yok. Gerekirse dönem derslerini oluşturun.
          </p>
        ) : (
          <ul className="od-ders-timeline">
            {dersGecmis.kayitlar.map((row) => {
              const busy = tatilBusyKey === `${dersDetay?.ders_id}:${row.tarih}`;
              const isFuture = row.durum_kod === 'PLANLANDI' && row.tarih > todayIso();
              return (
                <li
                  key={row.id}
                  className={`od-ders-timeline-item tone-${row.durum_kod.toLowerCase()}${
                    row.tatil_gun ? ' is-tatil' : ''
                  }${isFuture ? ' is-future' : ''}`}
                >
                  <div className="od-ders-timeline-when">
                    <strong>{row.tarih_label}</strong>
                    <span>{row.saat}</span>
                  </div>
                  <div className="od-ders-timeline-body">
                    <div className="od-ders-timeline-tags">
                      <Badge
                        tone={
                          row.durum_kod === 'ISLENDI' || row.durum_kod === 'ONLINE'
                            ? 'success'
                            : row.durum_kod === 'IPTAL' || row.durum_kod === 'TATIL'
                              ? 'danger'
                              : row.durum_kod === 'OGRENCI_GELMEDI' ||
                                  row.durum_kod === 'OGRETMEN_GELMEDI'
                                ? 'warning'
                                : 'secondary'
                        }
                      >
                        {isFuture ? 'Yaklaşan' : row.durum}
                      </Badge>
                      <Badge
                        tone={
                          row.tur_kod === 'TELAFI'
                            ? 'warning'
                            : row.tur_kod === 'EK'
                              ? 'primary'
                              : 'secondary'
                        }
                      >
                        {row.tur}
                      </Badge>
                      {row.tatil_gun ? (
                        <Badge tone={row.tatil_mode === 'devam' ? 'warning' : 'danger'}>
                          {row.tatil_baslik || 'Tatil'}
                          {row.tatil_mode === 'devam' ? ' · devam' : ''}
                        </Badge>
                      ) : null}
                      {row.telafi_durumu ? (
                        <Badge tone="warning">{row.telafi_durumu}</Badge>
                      ) : null}
                    </div>
                    <p className="od-ders-timeline-meta">
                      {row.ogretmen_ad || 'Öğretmen yok'}
                      {row.oda_ad ? ` · ${row.oda_ad}` : ''}
                    </p>
                    {row.aciklama && row.aciklama !== row.tatil_baslik ? (
                      <p className="od-ders-timeline-note">{row.aciklama}</p>
                    ) : null}
                    {row.can_toggle_tatil && dersDetay ? (
                      <div className="od-tatil-hits-actions" style={{ marginTop: 8 }}>
                        <button
                          type="button"
                          className={`od-btn od-btn-sm ${
                            row.tatil_mode === 'tatil' ? 'od-btn-primary' : 'od-btn-secondary'
                          }`}
                          disabled={busy}
                          onClick={() =>
                            void applyDersTatil(dersDetay.ders_id, row.tarih, 'tatil')
                          }
                        >
                          Tatil
                        </button>
                        <button
                          type="button"
                          className={`od-btn od-btn-sm ${
                            row.tatil_mode === 'devam' ? 'od-btn-primary' : 'od-btn-secondary'
                          }`}
                          disabled={busy}
                          onClick={() =>
                            void applyDersTatil(dersDetay.ders_id, row.tarih, 'devam')
                          }
                        >
                          Devam
                        </button>
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Drawer>

      <Drawer
        open={tatilDrawerOpen}
        onClose={() => setTatilDrawerOpen(false)}
        wide
        icon={<IconCalendar size={19} />}
        title="Tatil günleri"
        description={
          donem.baslangic
            ? `${formatDateTr(donem.baslangic)} – ${
                donem.bitis ? formatDateTr(donem.bitis) : 'süresiz'
              }`
            : 'Öğrencinin ders dönemi'
        }
      >
        {(summary?.tatiller || []).length === 0 ? (
          <p className="od-cell-muted">Bu dönemde resmi tatil yok.</p>
        ) : (
          <ul className="od-tatil-hits-list">
            {(summary?.tatiller || []).map((g) => (
              <li key={`${g.holiday_key}:${g.date}`} className="od-tatil-hits-item">
                <div>
                  <strong>{formatDateTr(g.date)}</strong>
                  <p>{g.title}</p>
                </div>
                <Badge tone={g.ozel_ders_aktif ? 'warning' : 'danger'}>
                  {g.ozel_ders_aktif ? 'Devam' : 'Tatil'}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {(summary?.tatil_carpmalari || []).length > 0 && (
          <div className="od-tatil-hits" style={{ marginTop: 18 }}>
            <h4 className="od-tatil-hits-title">Tatile denk dersler</h4>
            <p className="od-cell-muted" style={{ margin: '0 0 10px' }}>
              Bu öğrencinin şablonuna düşenler. Tatil bırakabilir veya o gün dersi işletebilirsiniz.
            </p>
            <ul className="od-tatil-hits-list">
              {(summary?.tatil_carpmalari || []).map((hit) => {
                const busy = tatilBusyKey === `${hit.ders_id}:${hit.tarih}`;
                return (
                  <li key={`${hit.slot_id}-${hit.tarih}`} className="od-tatil-hits-item">
                    <div>
                      <strong>{hit.tarih_label}</strong>
                      <span>{hit.saat}</span>
                      <p>
                        {resolveDersLabel({ ders_ad: hit.ders_ad }, useKisaAd)}
                        {hit.ogretmen_ad ? ` · ${hit.ogretmen_ad}` : ''}
                      </p>
                      <p className="od-cell-muted">{hit.tatil_baslik}</p>
                    </div>
                    <div className="od-tatil-hits-actions">
                      <button
                        type="button"
                        className={`od-btn od-btn-sm ${
                          hit.tatil_mode === 'tatil' ? 'od-btn-primary' : 'od-btn-secondary'
                        }`}
                        disabled={!hit.can_toggle_tatil || busy}
                        onClick={() => void applyDersTatil(hit.ders_id, hit.tarih, 'tatil')}
                      >
                        Tatil
                      </button>
                      <button
                        type="button"
                        className={`od-btn od-btn-sm ${
                          hit.tatil_mode === 'devam' ? 'od-btn-primary' : 'od-btn-secondary'
                        }`}
                        disabled={!hit.can_toggle_tatil || busy}
                        onClick={() => void applyDersTatil(hit.ders_id, hit.tarih, 'devam')}
                      >
                        Devam
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Drawer>

      {ogrenciId && shareNotifyMode ? (
        <HaftalikProgramNotifyDrawer
          open
          ogrenciId={ogrenciId}
          ogrenciAd={ogrenciAd}
          title={
            shareNotifyMode === 'summary'
              ? 'WhatsApp — Ders özeti'
              : 'WhatsApp — Haftalık program'
          }
          emptyMessage={
            shareNotifyMode === 'summary'
              ? 'Bu dönemde gönderilecek ders özeti yok.'
              : 'Aktif haftalık şablon yok — önce ders ekleyin.'
          }
          loadPreview={
            shareNotifyMode === 'summary'
              ? () => previewDersOzetWhatsApp(ogrenciId, donem.baslangic, donem.bitis)
              : () => previewHaftalikProgramWhatsApp(ogrenciId)
          }
          send={
            shareNotifyMode === 'summary'
              ? (opts) =>
                  sendDersOzetWhatsApp(ogrenciId, {
                    ...opts,
                    start_date: donem.baslangic,
                    end_date: donem.bitis,
                  })
              : (opts) => sendHaftalikProgramWhatsApp(ogrenciId, opts)
          }
          onClose={() => setShareNotifyMode(null)}
          onToast={(msg, tone) => show(msg, tone === 'error' ? 'error' : 'success')}
        />
      ) : null}

      {ogrenciId && dersDetay ? (
        <HaftalikProgramNotifyDrawer
          open={dersGecmisNotifyOpen}
          ogrenciId={ogrenciId}
          ogrenciAd={ogrenciAd}
          title="WhatsApp — Ders geçmişi"
          emptyMessage="Bu dönemde gönderilecek ders kaydı yok."
          loadPreview={() =>
            previewDersGecmisWhatsApp(ogrenciId, dersDetay.ders_id, donem.baslangic, donemEnd)
          }
          send={(opts) =>
            sendDersGecmisWhatsApp(ogrenciId, dersDetay.ders_id, {
              ...opts,
              start_date: donem.baslangic,
              end_date: donemEnd,
            })
          }
          onClose={() => setDersGecmisNotifyOpen(false)}
          onToast={(msg, tone) => show(msg, tone === 'error' ? 'error' : 'success')}
        />
      ) : null}

      <YoklamaDurumDrawer
        open={Boolean(yoklamaTarget)}
        onClose={() => setYoklamaTarget(null)}
        durum={yoklamaTarget?.durum || ''}
        description={
          yoklamaTarget
            ? `${formatDateTr(yoklamaTarget.oturum.session_date)} · ${resolveDersLabel(
                yoklamaTarget.oturum,
                useKisaAd,
              )}`
            : ''
        }
        notes={yoklamaTarget?.oturum.notes}
        preview={
          yoklamaTarget
            ? {
                ogrenci_ad: yoklamaTarget.oturum.ogrenci_ad,
                ders_tarihi: formatOzelDersTarihi(yoklamaTarget.oturum.session_date),
                ders_saati: formatOzelDersSaati(yoklamaTarget.oturum.start_time),
                ders_adi: resolveDersLabel(yoklamaTarget.oturum, useKisaAd),
                ogretmen_ad: yoklamaTarget.oturum.ogretmen_ad,
              }
            : undefined
        }
        busy={busyOturumId != null}
        onConfirm={(payload) =>
          yoklamaTarget
            ? applyDurumChange(yoklamaTarget.oturum.id, payload)
            : Promise.resolve()
        }
      />

      <ConfirmDialog
        open={Boolean(confirmAction)}
        danger={confirmAction?.type !== 'bulkApprove'}
        busy={closingProgram || endingEarly || deleting || bulkBusy || busyOturumId != null}
        title={
          confirmAction?.type === 'closeProgram'
            ? 'Programı kapat'
            : confirmAction?.type === 'closeSingleProgram'
              ? 'Paketi kapat'
              : confirmAction?.type === 'endEarly'
                ? 'Dersi erken bitir'
                : confirmAction?.type === 'deleteSlot'
                  ? 'Dersi pasifleştir'
                  : confirmAction?.type === 'waiveTelafi'
                    ? 'Telafiden vazgeç'
                    : confirmAction?.type === 'bulkApprove'
                      ? 'Toplu yoklama onayı'
                      : ''
        }
        confirmLabel={
          confirmAction?.type === 'closeProgram'
            ? 'Programı Kapat'
            : confirmAction?.type === 'closeSingleProgram'
              ? 'Paketi Kapat'
              : confirmAction?.type === 'endEarly'
                ? 'Erken Bitir'
                : confirmAction?.type === 'deleteSlot'
                  ? 'Pasifleştir'
                  : confirmAction?.type === 'bulkApprove'
                    ? `${confirmAction.ids.length} Dersi İşlendi Yap`
                    : 'Vazgeç'
        }
        cancelLabel="İptal"
        description={
          confirmAction?.type === 'closeProgram'
            ? programs.some((p) => (p.slot_count || 0) > 0) || lessons.length > 0
              ? 'Program kapatılacak. İşlenmiş dersler korunur; bugünden sonraki planlı dersler kapanır.'
              : 'Bu boş program kapatılacak ve öğrenci aktif listeden çıkacak.'
            : confirmAction?.type === 'closeSingleProgram'
              ? `"${
                  confirmAction.program.premium_paket_ad ||
                  confirmAction.program.ozel_ders_paket_ad ||
                  `Program #${confirmAction.program.id}`
                }" pasife çekilecek. İşlenmiş dersler korunur; bugünden sonraki planlı dersler kapanır.`
              : confirmAction?.type === 'endEarly'
                ? `Bu dersi ${formatDateTr(confirmAction.fromDate)} ve sonrasında kapatmak istediğinize emin misiniz? İşlenen oturumlar korunur; seçilen ve sonraki planlı dersler kapanır.`
                : confirmAction?.type === 'deleteSlot'
                  ? 'Bu haftalık şablon dersini pasifleştirmek istediğinize emin misiniz? İşlenmiş oturumlar değişmez.'
                  : confirmAction?.type === 'waiveTelafi'
                    ? `${confirmAction.oturum.ogrenci_ad} · ${resolveDersLabel(
                        confirmAction.oturum,
                        useKisaAd,
                      )} için telafi kapanacak; yoklama kaydı durur.`
                    : confirmAction?.type === 'bulkApprove'
                      ? `Seçili ${confirmAction.ids.length} ders oturumu "İşlendi" olarak kaydedilecek.`
                      : ''
        }
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => void executeConfirmedAction()}
      />
    </div>
  );
}
