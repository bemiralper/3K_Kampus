'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { AppDatePicker } from '@/components/ui';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import {
  changeOturumOgretmen,
  createOturum,
  createTelafi,
  ensureOturumlar,
  fetchOturum,
  withWarningText,
  fetchOturumlar,
  fetchProgramlar,
  fetchTatiller,
  fetchTeacherDayOccupancy,
  resolveDersLabel,
  setOturumDurum,
  topluSetOturumDurum,
  type BirebirOturum,
  type OzelDersTatil,
  type PaketDersi,
  type SetOturumDurumPayload,
  type TeacherOccupancyBlock,
} from '@/lib/ozel-ders-api';
import { trIncludes } from '@/lib/text-format';
import { formatOzelDersSaati, formatOzelDersTarihi } from '@/lib/ozel-ders-whatsapp-templates';
import { exportOzelDersYoklamaPdf } from '@/lib/ozel-ders-yoklama-pdf';
import { useKurum } from '@/lib/contexts/KurumContext';
import { brandingFromContext, getPdfHeaderLogo } from '@/lib/kurum-branding';
import { fetchEtkilenenDersler } from '@/lib/takvim-api';
import { searchKutuphaneStudents, type KutuphaneStudentOption } from '@/lib/kutuphane-student-search';
import { useOzelDersMeta } from './useOzelDersMeta';
import { useOzelDersToast } from './OzelDersToast';
import { useDersDisplayPref } from './useDersDisplayPref';
import { useAkademikWrite } from '../AkademikAccessContext';
import {
  OTURUM_DURUM_LABELS,
  TELAFI_DURUM_LABEL,
  yoklamaActionButtons,
  yoklamaNeedsDrawer,
} from './oturumDurum';
import EtkilenenDerslerDrawer from './EtkilenenDerslerDrawer';
import YoklamaDurumDrawer from './YoklamaDurumDrawer';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  ActionMenu,
  Badge,
  ConfirmDialog,
  Drawer,
  EmptyState,
  QuickTimePicker,
  Segmented,
  feeStatus,
  oturumDurumTone,
  telafiDurumTone,
  type ActionMenuItem,
  type BadgeTone,
} from './ozelDersUi';
import {
  IconAlertTriangle,
  IconCalendar,
  IconCheckCircle,
  IconChevronRight,
  IconClipboard,
  IconClock,
  IconClose,
  IconFileText,
  IconPlus,
  IconRefresh,
  IconRotateCcw,
  IconSearch,
  IconUser,
  IconUsers,
  IconXCircle,
} from './icons';
import './ozel-ders.css';
import './oturum-listesi.css';

dayjs.locale('tr');

const ACTION_META: Record<
  string,
  { label: string; icon: (s: number) => React.ReactNode; tone: 'default' | 'primary' | 'danger' }
> = {
  ISLENDI: { label: 'İşlendi', icon: (s) => <IconCheckCircle size={s} />, tone: 'primary' },
  OGRENCI_GELMEDI: { label: 'Öğrenci gelmedi', icon: (s) => <IconUser size={s} />, tone: 'default' },
  OGRETMEN_GELMEDI: { label: 'Öğretmen gelmedi', icon: (s) => <IconUsers size={s} />, tone: 'default' },
  IPTAL: { label: 'İptal', icon: (s) => <IconXCircle size={s} />, tone: 'danger' },
  PLANLANDI: { label: 'Planlandıya al', icon: (s) => <IconClock size={s} />, tone: 'default' },
};

const DATE_PRESETS: { key: string; label: string; start: () => string; end: () => string }[] = [
  { key: 'today', label: 'Bugün', start: () => dayjs().format('YYYY-MM-DD'), end: () => dayjs().format('YYYY-MM-DD') },
  {
    key: 'week',
    label: 'Bu Hafta',
    start: () => dayjs().startOf('week').format('YYYY-MM-DD'),
    end: () => dayjs().endOf('week').format('YYYY-MM-DD'),
  },
  {
    key: 'month',
    label: 'Bu Ay',
    start: () => dayjs().startOf('month').format('YYYY-MM-DD'),
    end: () => dayjs().endOf('month').format('YYYY-MM-DD'),
  },
];

function emptyCreateForm() {
  return {
    ders_turu: 'NORMAL' as 'NORMAL' | 'TELAFI',
    telafi_kaynak_id: '',
    session_date: dayjs().format('YYYY-MM-DD'),
    start_time: '18:00',
    end_time: '19:00',
    ogrenci_id: '',
    ogrenci_ad: '',
    ders_id: '',
    ogretmen_id: '',
    oturum_turu: 'OZEL',
    notes: '',
  };
}

export default function BirebirOturumlarClient() {
  const searchParams = useSearchParams();
  const canWrite = useAkademikWrite();
  const { meta, ready, egitimYiliId, error: metaError } = useOzelDersMeta();
  const { activeKurum, activeSube } = useKurum();
  const { show, node: toastNode } = useOzelDersToast();
  const { useKisaAd, setUseKisaAd } = useDersDisplayPref();

  const uid = useId();
  const filterStartId = `${uid}-f-start`;
  const filterEndId = `${uid}-f-end`;
  const filterSearchId = `${uid}-f-search`;
  const createDateId = `${uid}-c-date`;
  const createStartId = `${uid}-c-start`;
  const createEndId = `${uid}-c-end`;
  const createStudentId = `${uid}-c-student`;
  const createNotesId = `${uid}-c-notes`;
  const detailNotesId = `${uid}-d-notes`;

  const urlDate = searchParams.get('date') || '';
  const urlOturumId = Number(searchParams.get('oturum_id') || 0) || null;
  const urlProgramId = Number(searchParams.get('program_id') || 0) || null;
  const urlOgrenciId = Number(searchParams.get('ogrenci_id') || 0) || null;

  const [rows, setRows] = useState<BirebirOturum[]>([]);
  const [holidays, setHolidays] = useState<OzelDersTatil[]>([]);
  const [holidayCounts, setHolidayCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [start, setStart] = useState(() =>
    urlDate || dayjs().startOf('week').format('YYYY-MM-DD'),
  );
  const [end, setEnd] = useState(() =>
    urlDate || dayjs().endOf('week').format('YYYY-MM-DD'),
  );
  const [activePreset, setActivePreset] = useState(urlDate ? 'custom' : 'week');
  const [durumFilter, setDurumFilter] = useState('');
  const [telafiFilter, setTelafiFilter] = useState('');
  const [search, setSearch] = useState('');
  const [createHoliday, setCreateHoliday] = useState<OzelDersTatil | null>(null);
  const [etkilenenDay, setEtkilenenDay] = useState<OzelDersTatil | null>(null);
  const [deeplinkApplied, setDeeplinkApplied] = useState(false);
  const [listLoaded, setListLoaded] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [studentQ, setStudentQ] = useState('');
  const [students, setStudents] = useState<KutuphaneStudentOption[]>([]);
  const [studentDersler, setStudentDersler] = useState<PaketDersi[]>([]);
  const [telafiCandidates, setTelafiCandidates] = useState<BirebirOturum[]>([]);
  const [form, setForm] = useState(emptyCreateForm);

  const [yoklamaTarget, setYoklamaTarget] = useState<{
    oturumId: number;
    durum: string;
    notes?: string;
    description?: string;
    oturum?: BirebirOturum;
    onDone?: (updated: BirebirOturum) => void;
  } | null>(null);

  const [detail, setDetail] = useState<BirebirOturum | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailTeacher, setDetailTeacher] = useState('');
  const [detailNotes, setDetailNotes] = useState('');

  const [todayOpen, setTodayOpen] = useState(false);
  const [todayRows, setTodayRows] = useState<BirebirOturum[]>([]);
  const [todayHoliday, setTodayHoliday] = useState<OzelDersTatil | null>(null);
  const [todayLoading, setTodayLoading] = useState(false);
  const [todayBusyId, setTodayBusyId] = useState<number | null>(null);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [teacherBusy, setTeacherBusy] = useState<TeacherOccupancyBlock[]>([]);
  const [teacherBusyLoading, setTeacherBusyLoading] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const loadSeq = useRef(0);

  useEffect(() => {
    if (!createOpen || !form.ogretmen_id || !form.session_date) {
      setTeacherBusy([]);
      return;
    }
    let cancelled = false;
    setTeacherBusyLoading(true);
    fetchTeacherDayOccupancy({
      ogretmen_id: Number(form.ogretmen_id),
      date: form.session_date,
    })
      .then((blocks) => {
        if (!cancelled) setTeacherBusy(blocks);
      })
      .catch(() => {
        if (!cancelled) setTeacherBusy([]);
      })
      .finally(() => {
        if (!cancelled) setTeacherBusyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [createOpen, form.ogretmen_id, form.session_date]);

  useEffect(() => {
    if (!urlDate) return;
    setStart(urlDate);
    setEnd(urlDate);
    setActivePreset('custom');
  }, [urlDate]);

  const load = useCallback(async () => {
    if (!ready) return;
    const seq = ++loadSeq.current;
    const listParams = {
      start_date: start,
      end_date: end,
      durum: durumFilter || undefined,
      telafi_durumu: telafiFilter || undefined,
      program_id: urlProgramId || undefined,
      ogrenci_id: urlOgrenciId || undefined,
      skip_materialize: 1,
    };
    setLoading(true);
    try {
      const [oturumlar, tatiller] = await Promise.all([
        fetchOturumlar(listParams),
        fetchTatiller(start, end).catch(() => [] as OzelDersTatil[]),
      ]);
      if (seq !== loadSeq.current) return;
      setRows(oturumlar);
      setHolidays(tatiller);
      setLoading(false);
      setListLoaded(true);
      if (tatiller.length) {
        const entries = await Promise.all(
          tatiller.map(async (h) => {
            try {
              const res = await fetchEtkilenenDersler(h.date);
              return [h.date, res.success && res.data ? res.data.count : 0] as const;
            } catch {
              return [h.date, 0] as const;
            }
          }),
        );
        if (seq === loadSeq.current) setHolidayCounts(Object.fromEntries(entries));
      } else {
        setHolidayCounts({});
      }
      if (canWrite && !durumFilter && !telafiFilter) {
        try {
          const ensured = await ensureOturumlar(start, end, urlOgrenciId || undefined);
          if (seq !== loadSeq.current) return;
          if ((ensured.created || 0) + (ensured.updated || 0) > 0) {
            const fresh = await fetchOturumlar(listParams);
            if (seq === loadSeq.current) setRows(fresh);
          }
        } catch {
          /* opsiyonel */
        }
      }
    } catch (e) {
      if (seq === loadSeq.current) show(e instanceof Error ? e.message : 'Yüklenemedi', 'error');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [ready, canWrite, start, end, durumFilter, telafiFilter, urlProgramId, urlOgrenciId, show]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadToday = useCallback(async () => {
    if (!ready) return;
    const today = dayjs().format('YYYY-MM-DD');
    setTodayLoading(true);
    try {
      const [data, tatiller] = await Promise.all([
        fetchOturumlar({ start_date: today, end_date: today, skip_materialize: 1 }),
        fetchTatiller(today, today).catch(() => [] as OzelDersTatil[]),
      ]);
      setTodayRows(data.sort((a, b) => a.start_time.localeCompare(b.start_time)));
      setTodayHoliday(tatiller[0] || null);
    } catch (e) {
      show(e instanceof Error ? e.message : 'Bugünün dersleri yüklenemedi', 'error');
    } finally {
      setTodayLoading(false);
    }
  }, [ready, show]);

  useEffect(() => {
    if (!form.ogrenci_id) {
      setStudentDersler([]);
      return;
    }
    let cancelled = false;
    fetchProgramlar({ ogrenci_id: Number(form.ogrenci_id), durum: 'AKTIF' })
      .then((progs) => {
        if (cancelled) return;
        const map = new Map<number, PaketDersi>();
        for (const p of progs) {
          for (const d of p.paket_dersleri || []) map.set(d.id, d);
        }
        setStudentDersler(Array.from(map.values()));
      })
      .catch(() => {
        if (!cancelled) setStudentDersler([]);
      });
    return () => {
      cancelled = true;
    };
  }, [form.ogrenci_id]);

  const createDersOptions = useMemo(() => {
    if (studentDersler.length) {
      return studentDersler.map((d) => ({
        id: d.id,
        ad: d.ad,
        kisa_ad: d.kisa_ad,
      }));
    }
    return meta?.dersler || [];
  }, [studentDersler, meta?.dersler]);

  useEffect(() => {
    if (studentQ.trim().length < 2 || (form.ogrenci_id && studentQ === form.ogrenci_ad)) {
      setStudents([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      searchKutuphaneStudents(studentQ)
        .then((list) => {
          if (!cancelled) setStudents(list);
        })
        .catch(() => {
          if (!cancelled) setStudents([]);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [studentQ, form.ogrenci_id, form.ogrenci_ad]);

  useEffect(() => {
    if (!createOpen || !ready || !form.session_date) {
      setCreateHoliday(null);
      return;
    }
    let cancelled = false;
    fetchTatiller(form.session_date, form.session_date)
      .then((list) => {
        if (!cancelled) setCreateHoliday(list[0] || null);
      })
      .catch(() => {
        if (!cancelled) setCreateHoliday(null);
      });
    return () => {
      cancelled = true;
    };
  }, [createOpen, ready, form.session_date]);

  useEffect(() => {
    if (!createOpen || !ready || form.ders_turu !== 'TELAFI') {
      setTelafiCandidates([]);
      return;
    }
    let cancelled = false;
    fetchOturumlar({
      telafi_durumu: 'BEKLENIYOR',
      start_date: dayjs().subtract(90, 'day').format('YYYY-MM-DD'),
      end_date: dayjs().add(30, 'day').format('YYYY-MM-DD'),
      ogrenci_id: urlOgrenciId || undefined,
    })
      .then((list) => {
        if (!cancelled) setTelafiCandidates(list);
      })
      .catch(() => {
        if (!cancelled) setTelafiCandidates([]);
      });
    return () => {
      cancelled = true;
    };
  }, [createOpen, ready, form.ders_turu, urlOgrenciId]);

  const filteredRows = useMemo(() => {
    const q = search.trim();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.ogrenci_ad, resolveDersLabel(r, useKisaAd), r.ders_ad, r.ogretmen_ad]
        .filter(Boolean)
        .some((v) => trIncludes(v, q)),
    );
  }, [rows, search, useKisaAd]);

  const summary = useMemo(() => {
    const islendi = rows.filter((r) => ['ISLENDI', 'ONLINE'].includes(r.durum)).length;
    const planlandi = rows.filter((r) => r.durum === 'PLANLANDI').length;
    const hakedisli = rows.filter((r) => r.has_hakedis).length;
    return { total: rows.length, islendi, planlandi, hakedisli };
  }, [rows]);

  const dayGroups = useMemo(() => {
    const groups: { date: string; rows: BirebirOturum[] }[] = [];
    for (const r of filteredRows) {
      const last = groups[groups.length - 1];
      if (last && last.date === r.session_date) {
        last.rows.push(r);
      } else {
        groups.push({ date: r.session_date, rows: [r] });
      }
    }
    return groups;
  }, [filteredRows]);

  function applyPreset(preset: (typeof DATE_PRESETS)[number]) {
    setActivePreset(preset.key);
    setStart(preset.start());
    setEnd(preset.end());
  }

  async function exportYoklamaPdf(sessions: BirebirOturum[]) {
    if (pdfBusy) return;
    if (!sessions.length) {
      show('Yoklama listesi için oturum yok.', 'error');
      return;
    }
    setPdfBusy(true);
    try {
      const branding = brandingFromContext(activeKurum, activeSube);
      await exportOzelDersYoklamaPdf({
        sessions,
        useKisaAd,
        branding: {
          kurumAd: branding.gorunen_ad || activeKurum?.ad || 'Kurum',
          subeAd: activeSube?.ad,
          logoUrl: getPdfHeaderLogo(branding),
          temaRengi: branding.tema_rengi,
        },
      });
    } catch (e) {
      show(e instanceof Error ? e.message : 'PDF oluşturulamadı', 'error');
    } finally {
      setPdfBusy(false);
    }
  }

  function openDetail(r: BirebirOturum) {
    setDetail(r);
    setDetailTeacher(String(r.ogretmen));
    setDetailNotes(r.notes || '');
  }

  useEffect(() => {
    if (!ready || deeplinkApplied || !urlOturumId || loading || !listLoaded) return;
    setDeeplinkApplied(true);
    const hit = rows.find((r) => r.id === urlOturumId);
    if (hit) {
      openDetail(hit);
      return;
    }
    fetchOturum(urlOturumId)
      .then((o) => openDetail(o))
      .catch(() => show('Bağlantıdaki ders bulunamadı.', 'error'));
  }, [ready, deeplinkApplied, urlOturumId, rows, loading, listLoaded, show]);

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!form.session_date) {
      show('Tarih seçin.', 'error');
      return;
    }
    if (form.start_time && form.end_time && form.end_time <= form.start_time) {
      show('Bitiş saati başlangıçtan sonra olmalıdır.', 'error');
      return;
    }
    if (createHoliday && !createHoliday.ozel_ders_aktif) {
      show(
        `Seçilen tarih tatil günü (${createHoliday.title}). Devam için Resmi Tatiller’den karar verin veya başka tarih seçin.`,
        'error',
      );
      return;
    }
    setSaving(true);
    try {
      if (form.ders_turu === 'TELAFI') {
        if (!form.telafi_kaynak_id) {
          show('Telafi için kaynak ders seçin.', 'error');
          return;
        }
        const created = await createTelafi(Number(form.telafi_kaynak_id), {
          session_date: form.session_date,
          start_time: form.start_time,
          end_time: form.end_time,
        });
        show(withWarningText('Telafi dersi oluşturuldu.', created));
      } else {
        const created = await createOturum({
          session_date: form.session_date,
          start_time: form.start_time,
          end_time: form.end_time,
          ogrenci_id: Number(form.ogrenci_id),
          ders_id: Number(form.ders_id),
          ogretmen_id: Number(form.ogretmen_id),
          oturum_turu: form.oturum_turu,
          notes: form.notes || undefined,
          egitim_yili_id: egitimYiliId,
        });
        show(withWarningText('Tek seferlik ders oluşturuldu.', created));
      }
      setCreateOpen(false);
      setForm(emptyCreateForm());
      setStudentQ('');
      setStudents([]);
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kayıt başarısız';
      show(msg, 'error');
    } finally {
      setSaving(false);
    }
  }

  function requestDurumChange(
    oturumId: number,
    durum: string,
    opts?: {
      notes?: string;
      description?: string;
      oturum?: BirebirOturum;
      onDone?: (updated: BirebirOturum) => void;
    },
  ) {
    if (yoklamaNeedsDrawer(durum)) {
      setYoklamaTarget({
        oturumId,
        durum,
        notes: opts?.notes,
        description: opts?.description,
        oturum: opts?.oturum,
        onDone: opts?.onDone,
      });
      return;
    }
    void applyDurumChange(oturumId, { durum, notes: opts?.notes }, opts?.onDone);
  }

  async function applyDurumChange(
    oturumId: number,
    payload: SetOturumDurumPayload,
    onDone?: (updated: BirebirOturum) => void,
  ) {
    setDetailBusy(true);
    setTodayBusyId(oturumId);
    try {
      const updated = await setOturumDurum(oturumId, payload);
      if (detail?.id === updated.id) setDetail(updated);
      setRows((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)));
      setTodayRows((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)));
      onDone?.(updated);
      show(`Durum: ${OTURUM_DURUM_LABELS[payload.durum] || payload.durum}`);
      setYoklamaTarget(null);
    } catch (e) {
      show(e instanceof Error ? e.message : 'Durum güncellenemedi', 'error');
    } finally {
      setDetailBusy(false);
      setTodayBusyId(null);
    }
  }

  async function onSetDurum(durum: string) {
    if (!detail) return;
    requestDurumChange(detail.id, durum, { notes: detailNotes || undefined, oturum: detail });
  }

  async function onChangeTeacher() {
    if (!detail || !detailTeacher) return;
    setDetailBusy(true);
    try {
      const updated = await changeOturumOgretmen(detail.id, Number(detailTeacher));
      setDetail(updated);
      setRows((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)));
      show(withWarningText('Öğretmen güncellendi.', updated));
    } catch (e) {
      show(e instanceof Error ? e.message : 'Öğretmen değiştirilemedi', 'error');
    } finally {
      setDetailBusy(false);
    }
  }

  const { todayPending, todayDone } = useMemo(() => {
    const pending = todayRows.filter((r) => r.durum === 'PLANLANDI');
    const done = todayRows.filter((r) => r.durum !== 'PLANLANDI');
    return { todayPending: pending, todayDone: done };
  }, [todayRows]);

  function buildRowMenuItems(r: BirebirOturum, secondaryActions: string[]): ActionMenuItem[] {
    const items: ActionMenuItem[] = (canWrite ? secondaryActions : [])
      .filter((durum) => ACTION_META[durum])
      .map((durum) => {
        const metaAction = ACTION_META[durum];
        return {
          key: durum,
          label: OTURUM_DURUM_LABELS[durum] || metaAction.label,
          icon: metaAction.icon(14),
          tone: metaAction.tone,
          disabled: todayBusyId === r.id,
          onSelect: () =>
            requestDurumChange(r.id, durum, {
              description: `${r.ogrenci_ad} · ${resolveDersLabel(r, useKisaAd)}`,
              oturum: r,
            }),
        };
      });
    items.push({
      key: 'detail',
      label: 'Detay & Öğretmen',
      icon: <IconChevronRight size={14} />,
      onSelect: () => openDetail(r),
    });
    return items;
  }

  function renderTodayCard(r: BirebirOturum) {
    const fee = feeStatus(r);
    const actions = yoklamaActionButtons(r);
    const hasPrimaryApprove = r.durum === 'PLANLANDI' && actions.includes('ISLENDI');
    const menuActions = hasPrimaryApprove ? actions.filter((a) => a !== 'ISLENDI') : actions;
    return (
      <div className="od-attend-card" key={r.id}>
        <div className="od-attend-time">
          {r.start_time.slice(0, 5)}
          <span>{r.end_time.slice(0, 5)}</span>
        </div>
        <div className="od-attend-info">
          <strong>{r.ogrenci_ad}</strong>
          <span>
            {resolveDersLabel(r, useKisaAd)} · {r.ogretmen_ad}
            {r.oda_ad ? ` · ${r.oda_ad}` : ''}
          </span>
          <div className="od-attend-tags">
            <Badge tone={fee.tone}>{fee.label}</Badge>
            {r.durum !== 'PLANLANDI' && <Badge tone="secondary">{r.durum_display}</Badge>}
            {r.telafi_durumu && r.telafi_durumu !== 'GEREKMIYOR' && (
              <Badge tone={telafiDurumTone(r.telafi_durumu)}>
                {r.telafi_durumu_display || TELAFI_DURUM_LABEL[r.telafi_durumu]}
              </Badge>
            )}
            {r.oturum_turu === 'TELAFI' && <Badge tone="warning">Telafi</Badge>}
          </div>
        </div>
        <div className="os-row-controls">
          {hasPrimaryApprove && (
            <button
              type="button"
              className="os-approve-btn"
              disabled={todayBusyId === r.id}
              onClick={() =>
                requestDurumChange(r.id, 'ISLENDI', {
                  description: `${r.ogrenci_ad} · ${resolveDersLabel(r, useKisaAd)}`,
                  oturum: r,
                })
              }
            >
              <IconCheckCircle size={14} /> İşlendi
            </button>
          )}
          <ActionMenu
            label={`${r.ogrenci_ad} bugünkü oturum seçenekleri`}
            items={buildRowMenuItems(r, menuActions)}
          />
        </div>
      </div>
    );
  }

  function sessionChips(r: BirebirOturum): { key: string; label: string; tone: BadgeTone }[] {
    const chips: { key: string; label: string; tone: BadgeTone }[] = [];
    if (r.oturum_turu === 'TELAFI') chips.push({ key: 'tur', label: 'Telafi dersi', tone: 'warning' });
    if (r.durum === 'ONLINE') chips.push({ key: 'online', label: 'Online', tone: 'info' });
    if (r.telafi_durumu && r.telafi_durumu !== 'GEREKMIYOR') {
      chips.push({
        key: 'telafi',
        label: r.telafi_durumu_display || TELAFI_DURUM_LABEL[r.telafi_durumu] || 'Telafi',
        tone: telafiDurumTone(r.telafi_durumu),
      });
    }
    const fee = feeStatus(r);
    if (!(r.durum === 'PLANLANDI' && fee.label === 'Planlandı')) {
      chips.push({ key: 'fee', label: fee.label, tone: fee.tone });
    }
    return chips;
  }

  const nextDurumlar = detail ? yoklamaActionButtons(detail) : [];
  const canChangeTeacher = detail ? detail.durum === 'PLANLANDI' : false;
  const telafiKaynak = telafiCandidates.find((c) => String(c.id) === form.telafi_kaynak_id) || null;

  const bulkEligibleSessions = useMemo(() => {
    const today = dayjs().format('YYYY-MM-DD');
    const nowHm = dayjs().format('HH:mm');
    return filteredRows.filter(
      (r) =>
        r.durum === 'PLANLANDI' &&
        (r.session_date < today ||
          (r.session_date === today && (r.end_time || '').slice(0, 5) <= nowHm)),
    );
  }, [filteredRows]);

  async function executeBulkConfirmPresent() {
    if (!bulkEligibleSessions.length || bulkBusy) return;
    setBulkBusy(true);
    try {
      const res = await topluSetOturumDurum(
        bulkEligibleSessions.map((r) => r.id),
        'ISLENDI',
      );
      const byId = new Map(res.sessions.map((s) => [s.id, s]));
      setRows((prev) => prev.map((r) => (byId.has(r.id) ? { ...r, ...byId.get(r.id)! } : r)));
      setTodayRows((prev) =>
        prev.map((r) => (byId.has(r.id) ? { ...r, ...byId.get(r.id)! } : r)),
      );
      setBulkModalOpen(false);
      show(`${res.updated_count} oturum işlendi olarak onaylandı.`);
    } catch (e) {
      show(e instanceof Error ? e.message : 'Toplu onay başarısız', 'error');
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <div className="od-scope">
      {toastNode}

      {metaError && <div className="od-banner-error">{metaError}</div>}

      <section className="os-command-bar" aria-label="Oturum özeti ve filtreler">
        <div className="os-command-top">
          <div className="os-summary" aria-label="Aralık özeti">
            <span><strong>{summary.total}</strong> oturum</span>
            <span><strong>{summary.planlandi}</strong> planlandı</span>
            <span><strong>{summary.islendi}</strong> işlendi</span>
            <span><strong>{summary.hakedisli}</strong> hakediş</span>
          </div>

          <div className="os-command-actions">
            <button
              type="button"
              className="od-btn od-btn-secondary od-btn-sm"
              onClick={() => {
                setTodayOpen(true);
                void loadToday();
              }}
            >
              <IconClipboard size={15} /> Bugünün Yoklaması
              {todayPending.length > 0 ? ` (${todayPending.length})` : ''}
            </button>
            <button
              type="button"
              className="od-btn od-btn-secondary od-btn-sm"
              disabled={pdfBusy || filteredRows.length === 0}
              title={
                filteredRows.length === 0
                  ? 'Filtrelenen aralıkta oturum yok'
                  : 'Filtrelenen aralıktaki dersler için imzalı yoklama PDF listesini indirir'
              }
              onClick={() => void exportYoklamaPdf(filteredRows)}
            >
              <IconFileText size={15} /> {pdfBusy ? 'PDF hazırlanıyor…' : 'Yoklama Listesi'}
            </button>
            <button
              type="button"
              className="od-btn od-btn-primary od-btn-sm"
              disabled={!canWrite}
              title={!canWrite ? 'Salt okuma yetkisi' : undefined}
              onClick={() => setCreateOpen(true)}
            >
              <IconPlus size={15} /> Tek Seferlik Ders
            </button>
          </div>
        </div>

        <div className="os-filters">
          <Segmented
            value={activePreset}
            onChange={(k) => {
              const preset = DATE_PRESETS.find((p) => p.key === k);
              if (preset) applyPreset(preset);
            }}
            options={DATE_PRESETS.map((p) => ({ value: p.key, label: p.label }))}
          />
          <div className="od-filter-field">
            <label htmlFor={filterStartId}>Başlangıç</label>
            <AppDatePicker
              id={filterStartId}
              ariaLabel="Başlangıç tarihi"
              allowClear={false}
              value={start}
              onChange={(iso) => {
                setActivePreset('');
                setStart(iso);
              }}
            />
          </div>
          <div className="od-filter-field">
            <label htmlFor={filterEndId}>Bitiş</label>
            <AppDatePicker
              id={filterEndId}
              ariaLabel="Bitiş tarihi"
              allowClear={false}
              value={end}
              minDate={start || undefined}
              onChange={(iso) => {
                setActivePreset('');
                setEnd(iso);
              }}
            />
          </div>
          <div className="od-filter-field">
            <label>Durum</label>
            <AuraSelect
              size="sm"
              ariaLabel="Durum filtresi"
              value={durumFilter}
              onChange={setDurumFilter}
              options={[
                { value: '', label: 'Tüm durumlar' },
                ...Object.entries(OTURUM_DURUM_LABELS)
                  .filter(
                    ([k]) =>
                      k !== 'ONLINE' ||
                      durumFilter === 'ONLINE' ||
                      rows.some((r) => r.durum === 'ONLINE'),
                  )
                  .map(([k, v]) => ({ value: k, label: v })),
              ]}
            />
          </div>
          <div className="od-filter-field">
            <label>Telafi</label>
            <AuraSelect
              size="sm"
              ariaLabel="Telafi durumu filtresi"
              value={telafiFilter}
              onChange={setTelafiFilter}
              options={[
                { value: '', label: 'Tümü' },
                ...Object.entries(TELAFI_DURUM_LABEL).map(([k, v]) => ({ value: k, label: v })),
              ]}
            />
          </div>
          <button
            type="button"
            className={`od-btn od-btn-secondary od-btn-sm${telafiFilter === 'BEKLENIYOR' ? ' is-active-pref' : ''}`}
            onClick={() => setTelafiFilter((v) => (v === 'BEKLENIYOR' ? '' : 'BEKLENIYOR'))}
          >
            <IconRotateCcw size={14} /> Telafi Bekleyenler
          </button>
          <div className="od-search os-search">
            <IconSearch size={16} aria-hidden="true" />
            <input
              id={filterSearchId}
              aria-label="Oturum listesinde öğrenci, ders veya öğretmen ara"
              placeholder="Öğrenci, ders, öğretmen…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                className="os-search-clear"
                aria-label="Aramayı temizle"
                onClick={() => setSearch('')}
              >
                <IconClose size={14} />
              </button>
            )}
          </div>
          <button
            type="button"
            className={`od-btn od-btn-secondary od-btn-sm${useKisaAd ? ' is-active-pref' : ''}`}
            onClick={() => setUseKisaAd(!useKisaAd)}
            aria-pressed={useKisaAd}
            title="Kısa ad göster (Fizik-1 → Fizik)"
          >
            {useKisaAd ? 'Kısa ad' : 'Uzun ad'}
          </button>
          <button
            type="button"
            className="od-btn od-btn-secondary od-btn-icon"
            onClick={load}
            disabled={loading}
            aria-label="Listeyi yenile"
            title="Yenile"
          >
            <IconRefresh size={15} />
          </button>
        </div>
      </section>

      {holidays.length > 0 && (
        <div className="od-holiday-strip" role="status">
          <span className="od-holiday-strip-label">
            <IconCalendar size={14} /> Tatiller
          </span>
          <div className="od-holiday-chips">
            {holidays.map((h) => {
              const count = holidayCounts[h.date] ?? 0;
              return (
                <button
                  key={h.date}
                  type="button"
                  className="od-holiday-chip"
                  title={`${h.title} — ${count} etkilenen ders`}
                  onClick={() => {
                    setStart(h.date);
                    setEnd(h.date);
                    setActivePreset('custom');
                    setEtkilenenDay(h);
                  }}
                >
                  <Badge tone={h.ozel_ders_aktif ? 'success' : 'secondary'}>
                    {h.ozel_ders_aktif ? 'Devam' : 'Tatil'}
                  </Badge>
                  <strong>{dayjs(h.date).format('DD.MM')}</strong>
                  <span>{h.title}</span>
                  <Badge tone={count > 0 && !h.ozel_ders_aktif ? 'warning' : 'secondary'}>
                    {count} ders
                  </Badge>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {loading ? (
        <PageLoadingCard label="Oturumlar yükleniyor…" />
      ) : filteredRows.length === 0 ? (
        <div className="od-card">
          <EmptyState
            icon={<IconCalendar size={24} />}
            title="Bu aralıkta oturum yok"
            description={
              holidays.length
                ? `Aralıkta ${holidays.length} tatil günü var. Haftalık planı olan programların dersleri otomatik üretilir; planı olmayanlar için tek seferlik ders ekleyin.`
                : 'Haftalık planı olan programların dersleri bu aralıkta otomatik üretilir. Planı yoksa Öğrenci Planları’ndan saat/öğretmen atayın veya tek seferlik ders ekleyin.'
            }
          />
        </div>
      ) : (
        <div className="os-list">
          {canWrite && bulkEligibleSessions.length > 0 && (
            <section className="os-bulk-bar" aria-label="Toplu Yoklama Onay Çubuğu">
              <div className="os-bulk-copy">
                <span className="os-bulk-ico" aria-hidden="true">
                  <IconCheckCircle size={17} />
                </span>
                <div>
                  <strong>Saati geçmiş {bulkEligibleSessions.length} bekleyen oturum</strong>
                  <span>Tek tıkla tüm bekleyen dersleri işlendi olarak onaylayabilirsiniz.</span>
                </div>
              </div>
              <button
                type="button"
                className="od-btn od-btn-primary od-btn-sm"
                onClick={() => setBulkModalOpen(true)}
              >
                <IconCheckCircle size={14} /> Kalanları Onayla ({bulkEligibleSessions.length})
              </button>
            </section>
          )}

          {dayGroups.map(({ date, rows: dayRows }) => {
            const dayHoliday = holidays.find((h) => h.date === date);
            return (
              <section className="os-day" key={date}>
                <div className="os-day-head">
                  <h3>{dayjs(date).format('D MMMM YYYY, dddd')}</h3>
                  {dayHoliday && (
                    <Badge tone={dayHoliday.ozel_ders_aktif ? 'success' : 'warning'}>
                      {dayHoliday.title}
                    </Badge>
                  )}
                  <span className="os-day-count">{dayRows.length} oturum</span>
                </div>
                <div className="os-rows">
                  {dayRows.map((r) => {
                    const rowActions = yoklamaActionButtons(r);
                    const hasPrimaryApprove = canWrite && r.durum === 'PLANLANDI' && rowActions.includes('ISLENDI');
                    const overflowActions = hasPrimaryApprove
                      ? rowActions.filter((a) => a !== 'ISLENDI')
                      : rowActions;
                    const menuItems = buildRowMenuItems(r, overflowActions);

                    return (
                      <div className="os-row-wrap" key={r.id}>
                        <button
                          type="button"
                          className="os-row-body"
                          onClick={() => openDetail(r)}
                        >
                          <span className="os-time">
                            {r.start_time.slice(0, 5)}
                            <span>{r.end_time.slice(0, 5)}</span>
                          </span>
                          <span className="os-main">
                            <span className="os-name">{r.ogrenci_ad}</span>
                            <span className="os-sub">
                              {resolveDersLabel(r, useKisaAd)}
                              {r.ogretmen_ad ? ` · ${r.ogretmen_ad}` : ''}
                              {r.oda_ad ? ` · ${r.oda_ad}` : ''}
                            </span>
                          </span>
                          <span className="os-badges">
                            <Badge tone={oturumDurumTone(r.durum)}>{r.durum_display}</Badge>
                            {sessionChips(r).map((chip) => (
                              <Badge key={chip.key} tone={chip.tone}>{chip.label}</Badge>
                            ))}
                          </span>
                        </button>

                        <div className="os-row-controls">
                          {hasPrimaryApprove && (
                            <button
                              type="button"
                              className="os-approve-btn"
                              disabled={todayBusyId === r.id}
                              aria-label={`${r.ogrenci_ad} ${r.start_time.slice(0, 5)} dersini işlendi onayla`}
                              onClick={() =>
                                requestDurumChange(r.id, 'ISLENDI', {
                                  description: `${r.ogrenci_ad} · ${resolveDersLabel(r, useKisaAd)}`,
                                  oturum: r,
                                })
                              }
                            >
                              <IconCheckCircle size={14} /> İşlendi
                            </button>
                          )}
                          <ActionMenu
                            label={`${r.ogrenci_ad} oturum seçenekleri`}
                            items={menuItems}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <Drawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Tek Seferlik Ders"
        description="Haftalık şablona bağlı olmayan tek seferlik birebir ders oluşturun."
        footer={
          <>
            <button type="button" className="od-btn od-btn-secondary" onClick={() => setCreateOpen(false)}>
              Vazgeç
            </button>
            <button
              type="submit"
              form="od-oturum-create-form"
              className="od-btn od-btn-primary"
              disabled={
                saving ||
                Boolean(createHoliday && !createHoliday.ozel_ders_aktif) ||
                (form.ders_turu === 'TELAFI'
                  ? !form.telafi_kaynak_id
                  : !form.ogrenci_id || !form.ders_id || !form.ogretmen_id)
              }
            >
              {saving ? 'Kaydediliyor…' : 'Dersi Oluştur'}
            </button>
          </>
        }
      >
        <form id="od-oturum-create-form" className="od-form" onSubmit={onCreate}>
          <div className="od-form-row">
            <div className="od-form-group">
              <label htmlFor={createDateId}>
                Tarih <span className="req">*</span>
              </label>
              <AppDatePicker
                id={createDateId}
                ariaLabel="Ders tarihi"
                value={form.session_date}
                onChange={(iso) => setForm((f) => ({ ...f, session_date: iso }))}
              />
            </div>
            <div className="od-form-group">
              <label>Ders Türü</label>
              <AuraSelect
                ariaLabel="Ders Türü"
                value={form.ders_turu}
                onChange={(val) => {
                  const ders_turu = val as 'NORMAL' | 'TELAFI';
                  setForm((f) => ({
                    ...f,
                    ders_turu,
                    telafi_kaynak_id: '',
                    ogrenci_id: '',
                    ogrenci_ad: '',
                    ders_id: '',
                    ogretmen_id: '',
                  }));
                  setStudentQ('');
                }}
                options={[
                  { value: 'NORMAL', label: 'Normal' },
                  { value: 'TELAFI', label: 'Telafi' },
                ]}
              />
            </div>
            {form.ders_turu === 'NORMAL' ? (
              <div className="od-form-group">
                <label>Tür</label>
                <AuraSelect
                  ariaLabel="Tür"
                  value={form.oturum_turu}
                  onChange={(val) => setForm((f) => ({ ...f, oturum_turu: val }))}
                  options={[
                    { value: 'OZEL', label: 'Özel Ders' },
                    { value: 'EK', label: 'Ek Ders' },
                    { value: 'ETUT', label: 'Etüt' },
                  ]}
                />
              </div>
            ) : null}
          </div>
          {createHoliday && !createHoliday.ozel_ders_aktif && (
            <div className="od-banner-warning">
              <IconAlertTriangle size={15} />
              Bu gün tatil: <strong>{createHoliday.title}</strong>. Tatil gününe tek seferlik ders
              eklenemez — Resmi Tatiller’den “Devam” seçin veya başka tarih kullanın.
            </div>
          )}
          {createHoliday?.ozel_ders_aktif && (
            <div className="od-banner-success">
              <IconCheckCircle size={15} />
              Resmi tatil ({createHoliday.title}) — kurum kararıyla özel ders devam ediyor.
            </div>
          )}

          <div className="od-form-row">
            <div className="od-form-group">
              <label htmlFor={createStartId}>
                Başlangıç <span className="req">*</span>
              </label>
              <QuickTimePicker
                id={createStartId}
                ariaLabel="Ders başlangıç saati"
                required
                value={form.start_time}
                onChange={(val) => setForm((f) => ({ ...f, start_time: val }))}
              />
            </div>
            <div className="od-form-group">
              <label htmlFor={createEndId}>
                Bitiş <span className="req">*</span>
              </label>
              <QuickTimePicker
                id={createEndId}
                ariaLabel="Ders bitiş saati"
                required
                value={form.end_time}
                onChange={(val) => setForm((f) => ({ ...f, end_time: val }))}
              />
            </div>
          </div>

          <div className="od-form-group">
            {form.ders_turu === 'TELAFI' ? (
              <>
                <label>
                  Telafi Kaynağı <span className="req">*</span>
                </label>
                <AuraSelect
                  ariaLabel="Telafi Kaynağı"
                  placeholder="Telafi bekleyen ders seçin"
                  value={form.telafi_kaynak_id}
                  onChange={(val) => {
                    const src = telafiCandidates.find((c) => String(c.id) === val);
                    setForm((f) => ({
                      ...f,
                      telafi_kaynak_id: val,
                      ogrenci_id: src ? String(src.ogrenci) : '',
                      ogrenci_ad: src?.ogrenci_ad || '',
                      ders_id: src ? String(src.ders) : '',
                      ogretmen_id: src ? String(src.ogretmen) : '',
                      start_time: src?.start_time.slice(0, 5) || f.start_time,
                      end_time: src?.end_time.slice(0, 5) || f.end_time,
                    }));
                  }}
                  options={[
                    { value: '', label: 'Telafi bekleyen ders seçin' },
                    ...telafiCandidates.map((c) => ({
                      value: String(c.id),
                      label: `${dayjs(c.session_date).format('DD.MM.YYYY')} · ${c.ogrenci_ad} · ${resolveDersLabel(c, useKisaAd)}`,
                    })),
                  ]}
                />
                {telafiKaynak && (
                  <span className="od-form-hint">
                    {telafiKaynak.ogrenci_ad} · {resolveDersLabel(telafiKaynak, useKisaAd)} ·{' '}
                    {telafiKaynak.ogretmen_ad}
                  </span>
                )}
              </>
            ) : (
              <>
                <label htmlFor={createStudentId}>
                  Öğrenci <span className="req">*</span>
                </label>
                <input
                  id={createStudentId}
                  data-autofocus
                  placeholder="Ad soyad ile arayın"
                  value={studentQ}
                  onChange={(e) => {
                    setStudentQ(e.target.value);
                    setForm((f) =>
                      f.ogrenci_id ? { ...f, ogrenci_id: '', ogrenci_ad: '', ders_id: '' } : f,
                    );
                  }}
                />
              </>
            )}
          </div>
          {form.ders_turu === 'NORMAL' && students.length > 0 && (
            <div className="od-panel-list" role="listbox" aria-label="Öğrenci sonuçları">
              {students.map((s) => (
                <button
                  type="button"
                  key={s.id}
                  className="od-panel-list-item"
                  style={{ width: '100%', textAlign: 'left', border: 'none', cursor: 'pointer' }}
                  onClick={() => {
                    const name = s.tam_ad || `${s.ad} ${s.soyad}`;
                    setForm((f) => ({
                      ...f,
                      ogrenci_id: String(s.id),
                      ogrenci_ad: name,
                    }));
                    setStudentQ(name);
                    setStudents([]);
                  }}
                >
                  <span>{s.tam_ad || `${s.ad} ${s.soyad}`}</span>
                </button>
              ))}
            </div>
          )}
          {form.ders_turu === 'NORMAL' && form.ogrenci_id && (
            <div className="od-banner-success">
              <IconCheckCircle size={15} /> Seçildi: {form.ogrenci_ad}
            </div>
          )}

          {form.ders_turu === 'NORMAL' && (
            <>
              <div className="od-form-group">
                <label>
                  Ders <span className="req">*</span>
                </label>
                <AuraSelect
                  ariaLabel="Ders"
                  placeholder="Seçin"
                  value={form.ders_id}
                  onChange={(val) => setForm((f) => ({ ...f, ders_id: val }))}
                  options={[
                    { value: '', label: 'Seçin' },
                    ...createDersOptions.map((d) => ({
                      value: String(d.id),
                      label: resolveDersLabel({ ders_ad: d.ad, ders_kisa_ad: d.kisa_ad }, useKisaAd),
                    })),
                  ]}
                />
              </div>
              <div className="od-form-group">
                <label>
                  Öğretmen <span className="req">*</span>
                </label>
                <AuraSelect
                  ariaLabel="Öğretmen"
                  placeholder="Seçin"
                  value={form.ogretmen_id}
                  onChange={(val) => setForm((f) => ({ ...f, ogretmen_id: val }))}
                  options={[
                    { value: '', label: 'Seçin' },
                    ...(meta?.teachers || []).map((t) => ({ value: String(t.id), label: t.name })),
                  ]}
                />
                {form.ogretmen_id && form.session_date && (
                  <div className="os-occupancy-strip">
                    <strong>
                      {dayjs(form.session_date).format('DD.MM.YYYY')} Öğretmen Programı
                    </strong>
                    {teacherBusyLoading ? (
                      <span className="od-cell-muted">Doluluk kontrol ediliyor…</span>
                    ) : teacherBusy.length === 0 ? (
                      <span className="od-cell-muted">Bu gün için kayıtlı özel/sınıf dersi yok (müsait).</span>
                    ) : (
                      <div className="os-occupancy-pills">
                        {teacherBusy.map((blk, i) => (
                          <span
                            key={`${blk.start_time}-${i}`}
                            className={`os-occupancy-pill${blk.kind === 'sinif' ? ' is-sinif' : ''}`}
                          >
                            {blk.start_time}–{blk.end_time} · {blk.kind === 'sinif' ? 'Sınıf' : 'Özel'}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
          {form.ders_turu === 'NORMAL' && (
            <div className="od-form-group">
              <label htmlFor={createNotesId}>Not</label>
              <textarea
                id={createNotesId}
                rows={2}
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Opsiyonel"
              />
            </div>
          )}
        </form>
      </Drawer>

      <Drawer
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.ogrenci_ad} · ${resolveDersLabel(detail, useKisaAd)}` : ''}
        description={
          detail
            ? `${dayjs(detail.session_date).format('DD.MM.YYYY')} ${detail.start_time.slice(0, 5)}–${detail.end_time.slice(0, 5)}`
            : ''
        }
        footer={
          <button type="button" className="od-btn od-btn-primary" onClick={() => setDetail(null)}>
            Kapat
          </button>
        }
      >
        {detail && (
          <div className="od-form">
            <div className="od-entity-card-meta">
              <Badge tone={oturumDurumTone(detail.durum)}>{detail.durum_display}</Badge>
              {detail.telafi_durumu && detail.telafi_durumu !== 'GEREKMIYOR' && (
                <Badge tone={telafiDurumTone(detail.telafi_durumu)}>
                  {detail.telafi_durumu_display || TELAFI_DURUM_LABEL[detail.telafi_durumu]}
                </Badge>
              )}
              <Badge tone={detail.oturum_turu === 'TELAFI' ? 'warning' : 'secondary'}>
                {detail.oturum_turu_display}
              </Badge>
              <Badge tone={feeStatus(detail).tone}>{feeStatus(detail).label}</Badge>
            </div>

            {(detail.sebep_display || detail.sebep_aciklama) && (
              <dl className="od-panel-kv">
                <dt>Sebep</dt>
                <dd>{detail.sebep_display || detail.sebep_aciklama || '—'}</dd>
              </dl>
            )}

            {detail.kaynak_oturum && (
              <dl className="od-panel-kv">
                <dt>Kaynak ders</dt>
                <dd>
                  Bu ders, {dayjs(detail.kaynak_oturum.session_date).format('DD.MM.YYYY')}{' '}
                  {detail.kaynak_oturum.start_time.slice(0, 5)} tarihli dersin telafisidir (
                  {detail.kaynak_oturum.ders_ad})
                </dd>
              </dl>
            )}

            {detail.telafi_oturum && (
              <dl className="od-panel-kv">
                <dt>Planlanan telafi</dt>
                <dd>
                  {dayjs(detail.telafi_oturum.session_date).format('DD.MM.YYYY')}{' '}
                  {detail.telafi_oturum.start_time.slice(0, 5)} · {detail.telafi_oturum.durum_display}
                </dd>
              </dl>
            )}

            {detail.bildirimler && detail.bildirimler.length > 0 && (
              <div className="od-panel-section">
                <div className="od-panel-section-title">Bildirimler</div>
                <div className="od-panel-list">
                  {detail.bildirimler.map((b) => (
                    <div key={b.id} className="od-panel-list-item">
                      <strong>{b.event_label}</strong>
                      <span className="od-cell-muted">
                        {b.gonderim_tarihi
                          ? dayjs(b.gonderim_tarihi).format('DD.MM.YYYY HH:mm')
                          : '—'}{' '}
                        · {b.status_display}
                        {b.failed_reason ? ` · ${b.failed_reason}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="od-panel-section">
              <div className="od-panel-section-title">Durum değiştir</div>
              {nextDurumlar.length === 0 ? (
                <span className="od-cell-muted">Bu durumdan geçiş yok.</span>
              ) : (
                <div className="od-attend-actions">
                  {nextDurumlar.map((d) => {
                    const m = ACTION_META[d];
                    const toneCls =
                      d === 'ISLENDI'
                        ? 'tone-success'
                        : d === 'IPTAL'
                          ? 'tone-danger'
                          : d === 'OGRETMEN_GELMEDI' || d === 'OGRENCI_GELMEDI'
                            ? 'tone-orange'
                            : 'tone-slate';
                    return (
                      <button
                        key={d}
                        type="button"
                        title={!canWrite ? 'Salt okuma yetkisi' : (OTURUM_DURUM_LABELS[d] || m?.label || d)}
                        className={`od-attend-btn ${toneCls}${detail.durum === d ? ' is-current' : ''}`}
                        disabled={!canWrite || detailBusy}
                        onClick={() => onSetDurum(d)}
                      >
                        {m?.icon(12)} {m?.label || OTURUM_DURUM_LABELS[d] || d}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {canWrite && canChangeTeacher && (
              <div className="od-panel-section">
                <div className="od-panel-section-title">Öğretmen</div>
                <div className="od-form-row">
                  <div className="od-form-group" style={{ flex: 1 }}>
                    <AuraSelect
                      ariaLabel="Öğretmen"
                      value={detailTeacher}
                      onChange={setDetailTeacher}
                      options={(meta?.teachers || []).map((t) => ({ value: String(t.id), label: t.name }))}
                    />
                  </div>
                  <button
                    type="button"
                    className="od-btn od-btn-primary od-btn-sm"
                    disabled={detailBusy || detailTeacher === String(detail.ogretmen)}
                    onClick={onChangeTeacher}
                  >
                    Kaydet
                  </button>
                </div>
              </div>
            )}

            <div className="od-form-group">
              <label htmlFor={detailNotesId}>Not</label>
              <textarea
                id={detailNotesId}
                rows={2}
                value={detailNotes}
                onChange={(e) => setDetailNotes(e.target.value)}
                placeholder="Durum değişiminde kaydedilir"
              />
            </div>
            {detail.oda_ad && (
              <dl className="od-panel-kv">
                <dt>Derslik</dt>
                <dd>{detail.oda_ad}</dd>
              </dl>
            )}
          </div>
        )}
      </Drawer>

      <Drawer
        open={todayOpen}
        onClose={() => setTodayOpen(false)}
        wide
        title="Bugünün Yoklaması"
        description={dayjs().locale('tr').format('D MMMM YYYY, dddd')}
        footer={
          <>
            <button
              type="button"
              className="od-btn od-btn-secondary"
              disabled={pdfBusy || todayRows.length === 0}
              onClick={() => void exportYoklamaPdf(todayRows)}
            >
              <IconFileText size={15} /> {pdfBusy ? 'PDF hazırlanıyor…' : 'Yoklama listesi'}
            </button>
            <button type="button" className="od-btn od-btn-primary" onClick={() => setTodayOpen(false)}>
              Kapat
            </button>
          </>
        }
      >
        {todayHoliday && !todayHoliday.ozel_ders_aktif && (
          <div className="od-banner-warning" role="status">
            <IconAlertTriangle size={15} />
            Bugün tatil: <strong>{todayHoliday.title}</strong>. Yoklama beklenmeyebilir.
          </div>
        )}
        {todayHoliday?.ozel_ders_aktif && (
          <div className="od-banner-success" role="status">
            Resmi tatil ({todayHoliday.title}) — kurum kararıyla özel ders devam ediyor.
          </div>
        )}

        {todayLoading ? (
          <PageLoadingCard variant="inline" label="Günün oturumları yükleniyor…" />
        ) : todayRows.length === 0 ? (
          <EmptyState
            icon={<IconCalendar size={24} />}
            title="Bugün oturum yok"
            description="Önce şablondan oturum üretin veya tek seferlik ders oluşturun."
          />
        ) : (
          <>
            {todayPending.length > 0 && (
              <div className="od-attend-group">
                <span className="od-attend-group-label">Bekleyen Yoklama ({todayPending.length})</span>
                {todayPending.map(renderTodayCard)}
              </div>
            )}
            {todayDone.length > 0 && (
              <div className="od-attend-group">
                <span className="od-attend-group-label">İşlenmiş ({todayDone.length})</span>
                {todayDone.map(renderTodayCard)}
              </div>
            )}
          </>
        )}
      </Drawer>

      <YoklamaDurumDrawer
        open={Boolean(yoklamaTarget)}
        onClose={() => setYoklamaTarget(null)}
        durum={yoklamaTarget?.durum || ''}
        description={yoklamaTarget?.description}
        notes={yoklamaTarget?.notes}
        preview={
          yoklamaTarget?.oturum
            ? {
                ogrenci_ad: yoklamaTarget.oturum.ogrenci_ad,
                ders_tarihi: formatOzelDersTarihi(yoklamaTarget.oturum.session_date),
                ders_saati: formatOzelDersSaati(yoklamaTarget.oturum.start_time),
                ders_adi: resolveDersLabel(yoklamaTarget.oturum, useKisaAd),
                ogretmen_ad: yoklamaTarget.oturum.ogretmen_ad,
              }
            : undefined
        }
        busy={detailBusy || todayBusyId != null}
        onConfirm={(payload) =>
          yoklamaTarget
            ? applyDurumChange(yoklamaTarget.oturumId, payload, yoklamaTarget.onDone)
            : Promise.resolve()
        }
      />

      <EtkilenenDerslerDrawer
        open={Boolean(etkilenenDay)}
        date={etkilenenDay?.date || null}
        title={etkilenenDay?.title}
        ozelDersAktif={etkilenenDay?.ozel_ders_aktif}
        onClose={() => setEtkilenenDay(null)}
      />

      <ConfirmDialog
        open={Boolean(bulkModalOpen)}
        busy={bulkBusy}
        title="Bekleyen oturumları toplu onayla"
        confirmLabel={`İşlendi Onayla (${bulkEligibleSessions.length})`}
        cancelLabel="Vazgeç"
        description={`Seçili aralıkta saati geçmiş ${bulkEligibleSessions.length} bekleyen oturum toplu olarak İşlendi durumuna alınacaktır.`}
        onCancel={() => {
          if (!bulkBusy) setBulkModalOpen(false);
        }}
        onConfirm={() => void executeBulkConfirmPresent()}
      >
        <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--od-muted)' }}>
          Gelmedi veya iptal olan dersler varsa işlemden sonra ilgili satırdan tekil olarak güncelleyebilirsiniz.
        </p>
      </ConfirmDialog>
    </div>
  );
}
