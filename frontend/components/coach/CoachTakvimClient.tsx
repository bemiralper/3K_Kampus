'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import PortalSelect from '@/components/ui/PortalSelect';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin from '@fullcalendar/interaction';
import listPlugin from '@fullcalendar/list';
import trLocale from '@fullcalendar/core/locales/tr';
import type { EventClickArg, DateSelectArg, EventDropArg } from '@fullcalendar/core';
import type { DateClickArg, EventResizeDoneArg } from '@fullcalendar/interaction';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  RotateCcw,
  Search,
} from 'lucide-react';

import {
  fetchEventsCompact,
  fetchEventDetail,
  createEvent,
  updateEvent,
  deleteEvent,
  moveEvent,
  resizeEvent,
  fetchEventTypes,
  ensureResmiTatiller,
  EVENT_CATEGORY_LABELS,
  EVENT_STATUS_LABELS,
  type FCEvent,
  type CalendarEvent,
  type EventType,
  type EventFilters,
} from '@/lib/takvim-api';
import { fetchGorevTakvim } from '@/lib/gorev-api';
import { fetchCoachStudents } from '@/lib/coach-api';
import { fetchAssignments } from '@/lib/resources-api';
import { shortEventLabel } from '@/lib/calendar-event-label';

import CoachEventDetailModal from '@/components/coach/takvim/CoachEventDetailModal';
import CoachEventFormModal from '@/components/coach/takvim/CoachEventFormModal';
import './coach-takvim.css';

type ViewType = 'dayGridMonth' | 'timeGridWeek' | 'timeGridDay' | 'listWeek';

const VIEW_LABELS: { key: ViewType; label: string }[] = [
  { key: 'dayGridMonth', label: 'Ay' },
  { key: 'timeGridWeek', label: 'Hafta' },
  { key: 'timeGridDay', label: 'Gün' },
  { key: 'listWeek', label: 'Ajanda' },
];

const COACH_CATEGORIES = new Set([
  'ODEV', 'GORUSME', 'CALISMA', 'DENEME', 'GOREV', 'TATIL', 'ETUT', 'DERS',
]);

const COACH_TAKVIM_PREFS_KEY = '3k_coach_takvim_prefs';

const CATEGORY_COLORS: Record<string, string> = {
  ODEV: '#f97316',
  GORUSME: '#0262a7',
  CALISMA: '#0ea5e9',
  DENEME: '#ef4444',
  GOREV: '#16a34a',
  TATIL: '#8b5cf6',
  ETUT: '#14b8a6',
  DERS: '#6366f1',
};

type CoachTakvimPrefs = {
  typeIds: string[] | null;
  durum?: string;
  ogrenci_id?: number;
  search?: string;
};

function readCoachTakvimPrefs(): CoachTakvimPrefs {
  if (typeof window === 'undefined') return { typeIds: null };
  try {
    const raw = localStorage.getItem(COACH_TAKVIM_PREFS_KEY);
    if (!raw) return { typeIds: null };
    const parsed = JSON.parse(raw) as CoachTakvimPrefs;
    return {
      typeIds: Array.isArray(parsed.typeIds) ? parsed.typeIds.map(String) : null,
      durum: parsed.durum || undefined,
      ogrenci_id: parsed.ogrenci_id ? Number(parsed.ogrenci_id) : undefined,
      search: parsed.search || undefined,
    };
  } catch {
    return { typeIds: null };
  }
}

function writeCoachTakvimPrefs(prefs: CoachTakvimPrefs) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(COACH_TAKVIM_PREFS_KEY, JSON.stringify(prefs));
  } catch { /* ignore */ }
}

function gorevMatchesDurum(rawDurum: string | undefined, durum?: string): boolean {
  if (!durum) return true;
  const g = String(rawDurum || '').toUpperCase();
  if (durum === 'SCHEDULED') return ['BEKLIYOR', 'BASLADI', 'SCHEDULED'].includes(g);
  if (durum === 'IN_PROGRESS') return ['DEVAM_EDIYOR', 'IN_PROGRESS', 'BASLADI'].includes(g);
  if (durum === 'COMPLETED') return ['TAMAMLANDI', 'COMPLETED'].includes(g);
  if (durum === 'CANCELLED') return ['IPTAL', 'CANCELLED', 'TAMAMLANMADI'].includes(g);
  return true;
}

function odevMatchesDurum(assignmentStatus: string | undefined, durum?: string): boolean {
  if (!durum) return true;
  const s = String(assignmentStatus || '').toUpperCase();
  if (durum === 'SCHEDULED') return ['ASSIGNED', 'OVERDUE'].includes(s);
  if (durum === 'IN_PROGRESS') return s === 'IN_PROGRESS';
  if (durum === 'COMPLETED') return s === 'COMPLETED';
  if (durum === 'CANCELLED') return s === 'CANCELLED';
  return true;
}

function odevCalendarDurum(assignmentStatus: string | undefined): string {
  const s = String(assignmentStatus || '').toUpperCase();
  if (s === 'IN_PROGRESS') return 'IN_PROGRESS';
  if (s === 'COMPLETED') return 'COMPLETED';
  if (s === 'CANCELLED') return 'CANCELLED';
  return 'SCHEDULED';
}

function localDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toDayKey(iso?: string | null): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return localDayKey(d);
}

/**
 * Bir etkinliğin seçili günü (YYYY-MM-DD) kapsayıp kapsamadığını döndürür.
 * FullCalendar tüm gün (allDay) etkinliklerinde `end` tarihini exclusive tutar;
 * ör. 21–25 Ara arası bir etkinlik için `end` = 2026-12-26 gelir.
 */
function eventCoversDay(ev: FCEvent, dayKey: string): boolean {
  const startKey = toDayKey(ev.start);
  if (!startKey) return false;
  const endKey = toDayKey(ev.end);
  if (!endKey || endKey <= startKey) return startKey === dayKey;
  if (ev.allDay) return startKey <= dayKey && dayKey < endKey;
  return startKey <= dayKey && dayKey <= endKey;
}

function formatDayHeading(iso: string): { title: string; subtitle: string } {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return { title: iso, subtitle: '' };
  const date = new Date(y, m - 1, d);
  const today = localDayKey(new Date());
  return {
    title: date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' }),
    subtitle: `${date.toLocaleDateString('tr-TR', { weekday: 'long' })}${iso === today ? ' · Bugün' : ''}`,
  };
}

function formatEventTime(ev: FCEvent): string {
  if (ev.allDay) return 'Tüm gün';
  if (!ev.start) return '';
  const start = new Date(ev.start).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  if (!ev.end) return start;
  const end = new Date(ev.end).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  return `${start} – ${end}`;
}

export default function CoachTakvimClient() {
  const router = useRouter();
  const calRef = useRef<FullCalendar>(null);
  const typesHydratedRef = useRef(false);

  const [events, setEvents] = useState<FCEvent[]>([]);
  const [eventTypes, setEventTypes] = useState<EventType[]>([]);
  const [students, setStudents] = useState<{ id: number; ad: string }[]>([]);
  const [loading, setLoading] = useState(true);

  const [filters, setFilters] = useState<EventFilters>(() => {
    const prefs = readCoachTakvimPrefs();
    return {
      coach_scope: true,
      durum: prefs.durum,
      ogrenci_id: prefs.ogrenci_id,
      search: prefs.search,
    };
  });
  const [activeFilters, setActiveFilters] = useState<Set<string>>(new Set());
  const [currentView, setCurrentView] = useState<ViewType>('dayGridMonth');
  const [calTitle, setCalTitle] = useState('');
  const [selectedDay, setSelectedDay] = useState<string>(() => localDayKey(new Date()));

  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create');
  const [formDefaults, setFormDefaults] = useState<Partial<CalendarEvent>>({});

  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 2800);
  };

  const loadEvents = useCallback(async (start?: string, end?: string) => {
    setLoading(true);
    try {
      const f: EventFilters = { ...filters, coach_scope: true };
      if (start) f.baslangic = start;
      if (end) f.bitis = end;

      const gorevParams: Record<string, string> = {};
      if (start) gorevParams.baslangic = start;
      if (end) gorevParams.bitis = end;

      const dueFrom = start ? toDayKey(start) : undefined;
      const dueTo = end ? toDayKey(end) : undefined;

      const [takvimRes, gorevRes, odevRes] = await Promise.all([
        fetchEventsCompact(f),
        fetchGorevTakvim(gorevParams),
        fetchAssignments({
          due_from: dueFrom,
          due_to: dueTo,
          student_id: filters.ogrenci_id,
        }),
      ]);

      const takvimData = takvimRes.success && takvimRes.data ? takvimRes.data : [];
      const gorevData = gorevRes.success && gorevRes.data ? gorevRes.data : [];
      const odevList = odevRes.success && Array.isArray(odevRes.data) ? odevRes.data : [];

      const syncedAtamaIds = new Set(
        takvimData
          .filter(e => e.extendedProps?.kaynak_modul === 'gorev')
          .map(e => String(e.extendedProps?.kaynak_id || e.extendedProps?.atama_id || ''))
          .filter(Boolean),
      );
      const searchQ = (filters.search || '').trim().toLowerCase();
      const studentId = filters.ogrenci_id;
      const odevTypeId = eventTypes.find(t => t.kategori === 'ODEV')?.id;

      const merged: FCEvent[] = takvimData.filter(
        e => e.extendedProps?.kaynak_modul !== 'odev' && e.extendedProps?.kategori !== 'ODEV',
      );

      for (const g of gorevData) {
        if (syncedAtamaIds.has(String(g.id))) continue;
        if (studentId) continue;
        if (searchQ && !(g.title || '').toLowerCase().includes(searchQ)) continue;
        if (!gorevMatchesDurum(g.extendedProps?.durum as string | undefined, filters.durum)) continue;
        merged.push({
          ...g,
          color: g.color || CATEGORY_COLORS.GOREV,
          extendedProps: {
            ...g.extendedProps,
            kaynak: 'gorev',
            kaynak_modul: 'gorev',
            atama_id: g.id,
            kategori: 'GOREV',
          },
        });
      }

      for (const a of odevList) {
        if (!a?.id || !a.due_date) continue;
        if (['DRAFT', 'CANCELLED', 'COMPLETED'].includes(String(a.status || '').toUpperCase())) continue;
        if (studentId && a.student !== studentId) continue;
        if (!odevMatchesDurum(a.status, filters.durum)) continue;
        const studentName = (a.student_name || '').trim() || 'Öğrenci';
        const title = `${studentName} · Ödev kontrol`;
        if (
          searchQ &&
          !title.toLowerCase().includes(searchQ) &&
          !studentName.toLowerCase().includes(searchQ)
        ) {
          continue;
        }
        const day = toDayKey(a.due_date);
        if (!day) continue;

        merged.push({
          id: `odev-virt-${a.id}`,
          title,
          start: day,
          end: day,
          allDay: true,
          color: CATEGORY_COLORS.ODEV,
          extendedProps: {
            kaynak: 'odev',
            kaynak_modul: 'odev',
            kaynak_id: String(a.id),
            assignment_id: a.id,
            ogrenci_ids: a.student ? [a.student] : [],
            event_type_id: odevTypeId,
            kategori: 'ODEV',
            durum: odevCalendarDurum(a.status),
          },
        });
      }

      setEvents(merged);
    } catch { /* ignore */ }
    setLoading(false);
  }, [filters, eventTypes]);

  const loadEventTypes = useCallback(async () => {
    const res = await fetchEventTypes();
    if (res.success && res.data) {
      const coachTypes = res.data.filter(t => COACH_CATEGORIES.has(t.kategori));
      setEventTypes(coachTypes);
      if (typesHydratedRef.current) return;
      typesHydratedRef.current = true;

      const prefs = readCoachTakvimPrefs();
      const availableIds = coachTypes.map(t => t.id);
      if (prefs.typeIds === null) {
        // İlk açılışta sakin görünüm: Çalışma Programı (çok günlük toplu şeritler) varsayılan kapalı
        const defaultIds = coachTypes
          .filter(t => t.kategori !== 'CALISMA')
          .map(t => t.id);
        setActiveFilters(new Set(defaultIds.length > 0 ? defaultIds : availableIds));
      } else {
        const restored = prefs.typeIds.filter(id => availableIds.includes(id));
        setActiveFilters(restored.length > 0 ? new Set(restored) : new Set(availableIds));
      }
    }
  }, []);

  const loadStudents = useCallback(async () => {
    const res = await fetchCoachStudents();
    if (res.success && res.data) {
      setStudents(
        res.data.map(s => ({
          id: s.student_id ?? s.id,
          ad: s.tam_ad || `${s.ad} ${s.soyad}`.trim(),
        })),
      );
    }
  }, []);

  useEffect(() => {
    if (!typesHydratedRef.current) return;
    writeCoachTakvimPrefs({
      typeIds: Array.from(activeFilters),
      durum: filters.durum,
      ogrenci_id: filters.ogrenci_id,
      search: filters.search,
    });
  }, [activeFilters, filters.durum, filters.ogrenci_id, filters.search]);

  useEffect(() => {
    void loadEventTypes();
    void loadStudents();
  }, [loadEventTypes, loadStudents]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await ensureResmiTatiller();
        if (cancelled || !res.success || !res.data || res.data.skipped) return;
        const api = calRef.current?.getApi();
        if (api) {
          await loadEvents(api.view.activeStart.toISOString(), api.view.activeEnd.toISOString());
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const api = calRef.current?.getApi();
    if (api) {
      void loadEvents(api.view.activeStart.toISOString(), api.view.activeEnd.toISOString());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  const eventTypesWithCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const gorevTypeId = eventTypes.find(t => t.kategori === 'GOREV')?.id;
    const odevTypeId = eventTypes.find(t => t.kategori === 'ODEV')?.id;
    for (const e of events) {
      const ep = e.extendedProps || {};
      const typeId = ep.event_type_id as string | undefined;
      const kat = ep.kategori as string | undefined;
      if (typeId) {
        counts.set(typeId, (counts.get(typeId) || 0) + 1);
      } else if ((ep.kaynak === 'gorev' || ep.kaynak_modul === 'gorev' || kat === 'GOREV') && gorevTypeId) {
        counts.set(gorevTypeId, (counts.get(gorevTypeId) || 0) + 1);
      } else if ((ep.kaynak === 'odev' || ep.kaynak_modul === 'odev' || kat === 'ODEV') && odevTypeId) {
        counts.set(odevTypeId, (counts.get(odevTypeId) || 0) + 1);
      }
    }
    return eventTypes.map(t => ({
      ...t,
      color: t.renk || CATEGORY_COLORS[t.kategori] || '#0262a7',
      count: counts.get(t.id) || 0,
    }));
  }, [events, eventTypes]);

  const filteredEvents = useMemo(() =>
    events.filter(e => {
      const ep = e.extendedProps || {};
      const kat = ep.kategori as string | undefined;
      const typeId = ep.event_type_id as string | undefined;

      if (ep.kaynak === 'gorev' || ep.kaynak_modul === 'gorev' || kat === 'GOREV') {
        const gorevType = eventTypes.find(t => t.kategori === 'GOREV');
        if (!gorevType) return true;
        return activeFilters.has(gorevType.id);
      }
      if (ep.kaynak === 'odev' || ep.kaynak_modul === 'odev' || kat === 'ODEV') {
        const odevType = eventTypes.find(t => t.kategori === 'ODEV');
        if (!odevType) return true;
        return activeFilters.has(odevType.id);
      }
      if (!typeId) return true;
      return activeFilters.has(typeId);
    }),
    [events, activeFilters, eventTypes],
  );

  const hiddenCount = Math.max(0, events.length - filteredEvents.length);
  const allTypesSelected =
    eventTypes.length > 0 && eventTypes.every(t => activeFilters.has(t.id));

  const selectedDayEvents = useMemo(() => {
    return filteredEvents
      .filter(e => eventCoversDay(e, selectedDay))
      .sort((a, b) => {
        if (Boolean(a.allDay) !== Boolean(b.allDay)) return a.allDay ? 1 : -1;
        return (a.start || '').localeCompare(b.start || '');
      });
  }, [filteredEvents, selectedDay]);

  const groupedDayEvents = useMemo(() => {
    const map = new Map<string, { key: string; label: string; color: string; items: FCEvent[] }>();
    for (const ev of selectedDayEvents) {
      const ep = ev.extendedProps || {};
      const kat = (ep.kategori as string) || 'DIGER';
      const label = (EVENT_CATEGORY_LABELS as Record<string, string>)[kat] || 'Etkinlik';
      const color = ev.color || CATEGORY_COLORS[kat] || '#0262a7';
      const existing = map.get(kat);
      if (existing) existing.items.push(ev);
      else map.set(kat, { key: kat, label, color, items: [ev] });
    }
    return Array.from(map.values());
  }, [selectedDayEvents]);

  // Mobil genişlikte ilk açılışta otomatik Ajanda (listWeek) görünümü
  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    setCurrentView('listWeek');
    calRef.current?.getApi().changeView('listWeek');
  }, []);

  const selectedHeading = useMemo(() => formatDayHeading(selectedDay), [selectedDay]);

  const toggleType = (id: string) => {
    setActiveFilters(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const showAllTypes = () => {
    setActiveFilters(new Set(eventTypes.map(t => t.id)));
  };

  const openItem = useCallback(async (ev: FCEvent) => {
    const ep = ev.extendedProps || {};
    if (ep.kaynak === 'gorev' || ep.kaynak_modul === 'gorev') {
      router.push('/coach/gorevler');
      return;
    }
    if (ep.kaynak === 'odev' || ep.kaynak_modul === 'odev') {
      const aid = ep.assignment_id || ep.kaynak_id;
      router.push(aid ? `/coach/odev/kontrol/${aid}` : '/coach/odev/kontrol');
      return;
    }
    try {
      const res = await fetchEventDetail(String(ev.id));
      if (res.success && res.data) {
        setSelectedEvent(res.data);
        setShowDetail(true);
      }
    } catch { /* ignore */ }
  }, [router]);

  const handleEventClick = useCallback(async (arg: EventClickArg) => {
    const ep = arg.event.extendedProps || {};
    await openItem({
      id: arg.event.id,
      title: arg.event.title,
      start: arg.event.startStr,
      end: arg.event.endStr,
      allDay: arg.event.allDay,
      color: arg.event.backgroundColor || '',
      extendedProps: ep,
    });
  }, [openItem]);

  const handleDateClick = useCallback((arg: DateClickArg) => {
    setSelectedDay(arg.dateStr.slice(0, 10));
  }, []);

  const handleDateSelect = useCallback((arg: DateSelectArg) => {
    setSelectedDay(arg.startStr.slice(0, 10));
    const diffMs = arg.end.getTime() - arg.start.getTime();
    const isSingleClick = arg.allDay
      ? diffMs <= 24 * 60 * 60 * 1000
      : diffMs <= 30 * 60 * 1000;
    if (isSingleClick) return;
    setFormMode('create');
    setFormDefaults({ baslangic: arg.startStr, bitis: arg.endStr, tum_gun: arg.allDay });
    setShowForm(true);
  }, []);

  const handleEventDrop = useCallback(async (arg: EventDropArg) => {
    const ep = arg.event.extendedProps || {};
    if (
      ep.kaynak === 'gorev' || ep.kaynak_modul === 'gorev' ||
      ep.kaynak === 'odev' || ep.kaynak_modul === 'odev' ||
      String(arg.event.id || '').startsWith('odev-virt-')
    ) {
      arg.revert();
      return;
    }
    try {
      const res = await moveEvent(arg.event.id, arg.event.startStr, arg.event.endStr || arg.event.startStr);
      if (!res.success) { arg.revert(); showToast('error', res.error || 'Taşıma başarısız'); }
      else showToast('success', 'Etkinlik taşındı');
    } catch { arg.revert(); }
  }, []);

  const handleEventResize = useCallback(async (arg: EventResizeDoneArg) => {
    const ep = arg.event.extendedProps || {};
    if (
      ep.kaynak === 'gorev' || ep.kaynak_modul === 'gorev' ||
      ep.kaynak === 'odev' || ep.kaynak_modul === 'odev' ||
      String(arg.event.id || '').startsWith('odev-virt-')
    ) {
      arg.revert();
      return;
    }
    try {
      const res = await resizeEvent(arg.event.id, arg.event.endStr);
      if (!res.success) { arg.revert(); showToast('error', res.error || 'Boyutlandırma başarısız'); }
      else showToast('success', 'Süre güncellendi');
    } catch { arg.revert(); }
  }, []);

  const handleCreateForDay = (dayIso?: string) => {
    setFormMode('create');
    setFormDefaults(
      dayIso ? { baslangic: dayIso, bitis: dayIso, tum_gun: true } : {},
    );
    setShowForm(true);
  };

  const handleEditEvent = useCallback((evt?: CalendarEvent) => {
    const ev = evt || selectedEvent;
    if (ev) {
      setFormMode('edit');
      setFormDefaults(ev);
      setShowDetail(false);
      setShowForm(true);
    }
  }, [selectedEvent]);

  const handleDeleteEvent = useCallback(async (eventId?: string) => {
    const id = eventId || selectedEvent?.id;
    if (!id) return;
    try {
      const res = await deleteEvent(id);
      if (res.success) {
        showToast('success', 'Etkinlik silindi');
        setShowDetail(false);
        setSelectedEvent(null);
        const api = calRef.current?.getApi();
        void loadEvents(api?.view.activeStart.toISOString(), api?.view.activeEnd.toISOString());
      } else showToast('error', res.error || 'Silinemedi');
    } catch { showToast('error', 'Hata oluştu'); }
  }, [selectedEvent, loadEvents]);

  const handleFormSave = useCallback(async (data: Partial<CalendarEvent>) => {
    try {
      const res = formMode === 'edit' && selectedEvent
        ? await updateEvent(selectedEvent.id, data)
        : await createEvent(data);
      if (res.success) {
        showToast('success', formMode === 'edit' ? 'Etkinlik güncellendi' : 'Etkinlik oluşturuldu');
        setShowForm(false);
        const api = calRef.current?.getApi();
        void loadEvents(api?.view.activeStart.toISOString(), api?.view.activeEnd.toISOString());
      } else {
        showToast('error', res.error || 'Kaydedilemedi');
      }
    } catch { showToast('error', 'Hata oluştu'); }
  }, [formMode, selectedEvent, loadEvents]);

  const changeView = (view: ViewType) => {
    setCurrentView(view);
    calRef.current?.getApi().changeView(view);
  };

  return (
    <div className="ctk-root">
      {/* ─── 1. Üst Komut Çubuğu ─── */}
      <header className="ctk-topbar">
        <div className="ctk-nav-group">
          <button
            type="button"
            className="ctk-icon-btn"
            aria-label="Önceki"
            onClick={() => calRef.current?.getApi().prev()}
          >
            <ChevronLeft size={16} strokeWidth={2.1} />
          </button>
          <h2 className="ctk-title">{calTitle || 'Takvim'}</h2>
          <button
            type="button"
            className="ctk-icon-btn"
            aria-label="Sonraki"
            onClick={() => calRef.current?.getApi().next()}
          >
            <ChevronRight size={16} strokeWidth={2.1} />
          </button>
          <button
            type="button"
            className="ctk-btn"
            onClick={() => {
              calRef.current?.getApi().today();
              setSelectedDay(localDayKey(new Date()));
            }}
          >
            Bugün
          </button>
        </div>

        <div className="ctk-controls-right">
          <div className="ctk-seg" role="group" aria-label="Takvim görünümü">
            {VIEW_LABELS.map(v => (
              <button
                key={v.key}
                type="button"
                className={`ctk-seg-btn${currentView === v.key ? ' is-active' : ''}`}
                onClick={() => changeView(v.key)}
              >
                {v.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="ctk-btn ctk-btn-primary"
            onClick={() => handleCreateForDay(selectedDay)}
          >
            <Plus size={15} strokeWidth={2.2} />
            <span>Etkinlik</span>
          </button>
        </div>
      </header>

      {/* ─── 2. Renkli Tür Hapları + Arama / Öğrenci Filtresi ─── */}
      <div className="ctk-filter-row">
        <div className="ctk-type-pills" role="group" aria-label="Etkinlik türleri">
          <button
            type="button"
            className={`ctk-type-pill ctk-type-pill--all${allTypesSelected ? ' is-active' : ''}`}
            onClick={showAllTypes}
          >
            <RotateCcw size={12} />
            <span>Tümü</span>
            <span className="ctk-pill-cnt">{events.length}</span>
          </button>
          {eventTypesWithCounts.map(t => {
            const active = activeFilters.has(t.id);
            const isEmpty = t.count === 0;
            return (
              <button
                key={t.id}
                type="button"
                className={`ctk-type-pill${active ? ' is-active' : ''}${isEmpty ? ' is-zero' : ''}`}
                style={{ '--pill-color': t.color } as React.CSSProperties}
                onClick={() => toggleType(t.id)}
              >
                <span className="ctk-dot" style={{ background: t.color }} aria-hidden />
                <span>{t.ad}</span>
                {t.count > 0 && <span className="ctk-pill-cnt">{t.count}</span>}
              </button>
            );
          })}
        </div>

        <div className="ctk-filter-inputs">
          <div className="ctk-search-wrap">
            <span className="ctk-search-icon" aria-hidden>
              <Search size={14} />
            </span>
            <input
              type="search"
              className="ctk-search"
              placeholder="Etkinlik ara…"
              value={filters.search || ''}
              onChange={e => setFilters(prev => ({ ...prev, search: e.target.value || undefined }))}
            />
          </div>
          <PortalSelect
            ariaLabel="Öğrenci filtresi"
            align="right"
            value={String(filters.ogrenci_id || '')}
            onChange={(val) =>
              setFilters(prev => ({
                ...prev,
                ogrenci_id: val ? Number(val) : undefined,
              }))
            }
            options={[
              { value: '', label: 'Tüm öğrencilerim' },
              ...students.map(s => ({ value: String(s.id), label: s.ad })),
            ]}
          />
        </div>
      </div>

      {/* ─── Filtre Nedeniyle Gizli Kayıt Uyarısı ─── */}
      {hiddenCount > 0 && filteredEvents.length === 0 && (
        <div className="ctk-hidden-banner" role="status">
          <span>{hiddenCount} etkinlik seçili tür filtresi nedeniyle gizli.</span>
          <button type="button" onClick={showAllTypes}>Tümünü göster</button>
        </div>
      )}

      {/* ─── 3. Ana Takvim + Sağ Günlük Ajanda ─── */}
      <div className="ctk-workspace">
        <div className="ctk-cal-card">
          {loading && <div className="ctk-loading-bar" aria-hidden />}
          <FullCalendar
            ref={calRef}
            plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin, listPlugin]}
            initialView="dayGridMonth"
            locale={trLocale}
            firstDay={1}
            allDayText="Tüm gün"
            noEventsText="Bu aralıkta etkinlik yok"
            headerToolbar={false}
            events={filteredEvents}
            editable
            selectable
            selectMirror
            dayMaxEvents={2}
            moreLinkText={n => `+${n} daha`}
            height="auto"
            dayCellClassNames={arg =>
              localDayKey(arg.date) === selectedDay ? ['ctk-selected-day'] : []
            }
            eventContent={arg => {
              const dotColor = arg.event.backgroundColor || '#0262a7';
              const safeTitle = shortEventLabel(arg.event.title);
              return (
                <span className="ctk-ev-chip" title={arg.event.title}>
                  <i className="ctk-ev-dot" style={{ background: dotColor }} aria-hidden />
                  <span className="ctk-ev-txt">{safeTitle}</span>
                </span>
              );
            }}
            datesSet={arg => {
              setCalTitle(arg.view.title);
              void loadEvents(arg.startStr, arg.endStr);
            }}
            dateClick={handleDateClick}
            select={handleDateSelect}
            eventClick={handleEventClick}
            eventDrop={handleEventDrop}
            eventResize={handleEventResize}
          />
        </div>

        {/* Sağ: Seçili Günün Canlı Ajandası */}
        <aside className="ctk-agenda" aria-label="Seçili günün ajandası">
          <div className="ctk-agenda-head">
            <div>
              <h3>{selectedHeading.title}</h3>
              <p>
                {selectedHeading.subtitle} · {selectedDayEvents.length} kayıt
              </p>
            </div>
            <button
              type="button"
              className="ctk-agenda-add"
              onClick={() => handleCreateForDay(selectedDay)}
              title={`${selectedHeading.title} için etkinlik ekle`}
              aria-label="Bu güne etkinlik ekle"
            >
              <Plus size={14} strokeWidth={2.4} />
            </button>
          </div>

          {selectedDayEvents.length === 0 ? (
            <div className="ctk-agenda-empty">
              <CalendarIcon size={26} strokeWidth={1.6} aria-hidden />
              <span>Bu günde kayıtlı etkinlik yok.</span>
            </div>
          ) : (
            <div className="ctk-agenda-groups">
              {groupedDayEvents.map(group => (
                <div key={group.key} className="ctk-agenda-group">
                  <div className="ctk-agenda-group-head">
                    <span className="ctk-agenda-group-label">
                      <i className="ctk-dot" style={{ background: group.color, opacity: 1 }} aria-hidden />
                      {group.label}
                    </span>
                    <span className="ctk-pill-cnt">{group.items.length}</span>
                  </div>
                  <div className="ctk-agenda-list">
                    {group.items.map(ev => {
                      const ep = ev.extendedProps || {};
                      const durumLabel =
                        (EVENT_STATUS_LABELS as Record<string, { label: string }>)[ep.durum as string]
                          ?.label || '';
                      return (
                        <button
                          key={String(ev.id)}
                          type="button"
                          className="ctk-agenda-item"
                          onClick={() => void openItem(ev)}
                        >
                          <span className="ctk-agenda-bar" style={{ background: group.color }} aria-hidden />
                          <div className="ctk-agenda-copy">
                            <strong>{ev.title}</strong>
                            <span>
                              <Clock size={11} />
                              {formatEventTime(ev)}
                              {durumLabel ? ` · ${durumLabel}` : ''}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {showDetail && selectedEvent && (
        <CoachEventDetailModal
          event={selectedEvent}
          onClose={() => { setShowDetail(false); setSelectedEvent(null); }}
          onEdit={() => handleEditEvent(selectedEvent)}
          onDelete={() => handleDeleteEvent(selectedEvent.id)}
        />
      )}

      {showForm && (
        <CoachEventFormModal
          mode={formMode}
          eventTypes={eventTypes}
          defaults={formDefaults}
          onClose={() => setShowForm(false)}
          onSave={handleFormSave}
        />
      )}

      {toast && (
        <div className={`ctk-toast is-${toast.type}`} role="status">
          {toast.msg}
        </div>
      )}
    </div>
  );
}
