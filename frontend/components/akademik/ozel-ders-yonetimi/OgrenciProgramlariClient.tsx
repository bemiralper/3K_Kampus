'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  fetchProgramlar,
  resolveDersLabel,
  syncProgramlar,
  updateProgram,
  type BirebirProgram,
  type BirebirProgramOgretmen,
  type BirebirProgramSlotOzet,
  type PaketDersi,
} from '@/lib/ozel-ders-api';
import { trIncludes } from '@/lib/text-format';
import { akademikTabHref, resolveAkademikBase } from '@/lib/akademik-routes';
import { useOzelDersMeta } from './useOzelDersMeta';
import { useOzelDersToast } from './OzelDersToast';
import { useDersDisplayPref } from './useDersDisplayPref';
import { useAkademikWrite } from '../AkademikAccessContext';
import ManuelProgramModal from './ManuelProgramModal';
import {
  ActionMenu,
  ConfirmDialog,
  EmptyState,
  initials,
} from './ozelDersUi';
import {
  IconAlertTriangle,
  IconCalendar,
  IconCheckCircle,
  IconChevronRight,
  IconClock,
  IconClose,
  IconGrid,
  IconList,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconUser,
  IconUsers,
  IconXCircle,
} from './icons';
import './ozel-ders.css';
import './ogrenci-programlari.css';

dayjs.locale('tr');

const GUN_SHORT = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] as const;

const VIEW_STORAGE_KEY = 'od:plan-view-mode';

type ViewMode = 'table' | 'cards';
type ListStatusFilter = 'ALL' | 'READY' | 'GAP';
type SortMode = 'gap_first' | 'name_asc' | 'done_desc';

type StudentProgramGroup = {
  ogrenci: number;
  ogrenci_ad: string;
  ogrenci_sinif_ad: string | null;
  programs: BirebirProgram[];
  primary: BirebirProgram;
  paketAds: string[];
  paketDersleri: PaketDersi[];
  ogretmenler: BirebirProgramOgretmen[];
  slotOzeti: BirebirProgramSlotOzet[];
  slotCount: number;
  expectedHaftalik: number;
  eksikAtama: number;
  needsSablon: boolean;
  islenenDers: number;
  islenenDakika: number;
  hedefDakikaToplam: number;
  durum: string;
  durum_display: string;
  baslangic_tarihi: string;
  notlar: string;
};

function mergePaketDersleri(programs: BirebirProgram[]): PaketDersi[] {
  const map = new Map<number, PaketDersi>();
  for (const p of programs) {
    for (const d of p.paket_dersleri || []) {
      const prev = map.get(d.id);
      if (!prev) {
        map.set(d.id, { ...d });
      } else if ((d.haftalik_adet || 0) > (prev.haftalik_adet || 0)) {
        map.set(d.id, { ...prev, haftalik_adet: d.haftalik_adet });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
}

function mergeTeachers(programs: BirebirProgram[]): BirebirProgramOgretmen[] {
  const map = new Map<number, BirebirProgramOgretmen>();
  for (const p of programs) {
    for (const t of p.ogretmenler || []) {
      if (t.id && !map.has(t.id)) map.set(t.id, t);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
}

function mergeSlotOzeti(programs: BirebirProgram[]): BirebirProgramSlotOzet[] {
  const seen = new Set<number>();
  const out: BirebirProgramSlotOzet[] = [];
  for (const p of programs) {
    for (const s of p.slot_ozeti || []) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
    }
  }
  return out.sort((a, b) => a.gun - b.gun || a.baslangic.localeCompare(b.baslangic) || a.id - b.id);
}

function groupProgramsByStudent(programs: BirebirProgram[]): StudentProgramGroup[] {
  const byStudent = new Map<number, BirebirProgram[]>();
  for (const p of programs) {
    const list = byStudent.get(p.ogrenci) || [];
    list.push(p);
    byStudent.set(p.ogrenci, list);
  }
  const groups: StudentProgramGroup[] = [];
  for (const [, list] of byStudent) {
    const sorted = [...list].sort((a, b) => {
      if (a.durum !== b.durum) return a.durum === 'AKTIF' ? -1 : 1;
      return (b.slot_count || 0) - (a.slot_count || 0);
    });
    const primary = sorted[0];
    const paketAds = Array.from(
      new Set(
        sorted
          .map((p) => p.premium_paket_ad || p.ozel_ders_paket_ad)
          .filter((v): v is string => Boolean(v)),
      ),
    );
    const hasAktif = sorted.some((p) => p.durum === 'AKTIF');
    const paketDersleri = mergePaketDersleri(sorted);
    const ogretmenler = mergeTeachers(sorted);
    const slotOzeti = mergeSlotOzeti(sorted);
    const expectedHaftalik = paketDersleri.reduce((s, d) => s + (d.haftalik_adet || 1), 0);
    const slotCount = sorted.reduce((s, p) => s + (p.slot_count || 0), 0);
    const islenenDers = sorted.reduce((s, p) => s + (p.islenen_ders || 0), 0);
    const islenenDakika = sorted.reduce((s, p) => s + (p.islenen_dakika || 0), 0);
    const hedefDakikaToplam = sorted.reduce((s, p) => s + (p.hedef_dakika_toplam || 0), 0);
    const hasDersCounts = sorted.some((p) => p.guncel_slot_dersleri != null);
    let eksikAtama: number;
    if (hasDersCounts) {
      const atanan = new Map<string, number>();
      for (const p of sorted) {
        for (const [dersId, n] of Object.entries(p.guncel_slot_dersleri || {})) {
          atanan.set(dersId, (atanan.get(dersId) || 0) + n);
        }
      }
      eksikAtama = paketDersleri.reduce(
        (s, d) => s + Math.max((d.haftalik_adet || 1) - (atanan.get(String(d.id)) || 0), 0),
        0,
      );
    } else {
      eksikAtama = Math.max(expectedHaftalik - slotCount, 0);
    }
    const sinifAd = sorted.map((p) => p.ogrenci_sinif_ad).find(Boolean) || null;
    groups.push({
      ogrenci: primary.ogrenci,
      ogrenci_ad: primary.ogrenci_ad,
      ogrenci_sinif_ad: sinifAd,
      programs: sorted,
      primary,
      paketAds,
      paketDersleri,
      ogretmenler,
      slotOzeti,
      slotCount,
      expectedHaftalik,
      eksikAtama,
      needsSablon: slotCount === 0 || eksikAtama > 0,
      islenenDers,
      islenenDakika,
      hedefDakikaToplam,
      durum: hasAktif ? 'AKTIF' : primary.durum,
      durum_display: hasAktif ? 'Aktif' : primary.durum_display,
      baslangic_tarihi: sorted.map((p) => p.baslangic_tarihi).sort()[0],
      notlar: sorted.map((p) => p.notlar).filter(Boolean).join(' · '),
    });
  }
  return groups.sort((a, b) => (a.ogrenci_ad || '').localeCompare(b.ogrenci_ad || '', 'tr'));
}

type CardTag = {
  key: string;
  label: string;
  kind: 'pack' | 'ders';
  count: number;
};

function foldLabel(value: string) {
  return value.trim().toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');
}

function subjectKey(value: string) {
  return foldLabel(value)
    .replace(/^(tyt|ayt|ydt|lgs|kpss)\s+/, '')
    .replace(/\s+(premium\s+)?(paketi|paket)$/i, '')
    .replace(/\s+(özel ders|ozel ders)$/i, '')
    .replace(/[-–]\s*\d+$/, '')
    .replace(/\s+\d+$/, '')
    .trim();
}

function buildSubjectTags(group: StudentProgramGroup, useKisaAd: boolean): CardTag[] {
  const courses: CardTag[] = [];
  const byLabel = new Map<string, CardTag>();

  for (const ders of group.paketDersleri) {
    const label = resolveDersLabel(ders, useKisaAd).trim();
    if (!label || label === '—') continue;
    const key = foldLabel(label);
    const prev = byLabel.get(key);
    if (prev) {
      prev.count += ders.haftalik_adet || 0;
      continue;
    }
    const tag: CardTag = { key, label, kind: 'ders', count: ders.haftalik_adet || 0 };
    byLabel.set(key, tag);
    courses.push(tag);
  }

  for (const s of group.slotOzeti) {
    const label = resolveDersLabel({ ders_ad: s.ders_ad, ders_kisa_ad: s.ders_kisa_ad }, useKisaAd).trim();
    if (!label || label === '—') continue;
    const key = foldLabel(label);
    if (!byLabel.has(key)) {
      const tag: CardTag = { key, label, kind: 'ders', count: 0 };
      byLabel.set(key, tag);
      courses.push(tag);
    }
  }

  const courseSubjects = new Set(courses.map((t) => subjectKey(t.label)));
  const packs: CardTag[] = [];
  const seenPacks = new Set<string>();
  for (const ad of group.paketAds) {
    const label = ad.trim();
    const key = foldLabel(label);
    if (!label || !key || seenPacks.has(key) || courseSubjects.has(subjectKey(label))) continue;
    seenPacks.add(key);
    packs.push({ key: `pack:${key}`, label, kind: 'pack', count: 0 });
  }

  return [...packs, ...courses];
}

function formatSlotLabel(s: BirebirProgramSlotOzet): string {
  const g = GUN_SHORT[s.gun] || `G${s.gun}`;
  return `${g} ${s.baslangic}`;
}

function formatTeachersSummary(teachers: BirebirProgramOgretmen[]): { text: string; title: string } {
  if (!teachers.length) return { text: '', title: '' };
  const names = teachers.map((t) => t.ad);
  const full = names.join(', ');
  if (names.length <= 2) return { text: full, title: full };
  return { text: `${names[0]}, ${names[1]} +${names.length - 2}`, title: full };
}

function formatHours(minutes: number): string {
  if (!minutes) return '0 sa';
  const hrs = Math.round((minutes / 60) * 10) / 10;
  return `${hrs} sa`;
}

function getGroupMeta(group: StudentProgramGroup, useKisaAd: boolean) {
  const tags = buildSubjectTags(group, useKisaAd);
  const courseTags = tags.filter((t) => t.kind === 'ders');
  const packTags = tags.filter((t) => t.kind === 'pack');
  // Avoid repeating lesson names inside the subtitle when course chips are already displayed.
  const subMeta = [
    group.ogrenci_sinif_ad,
    packTags.length > 0
      ? packTags[0].label
      : courseTags.length === 0
        ? 'Paketsiz / Manuel'
        : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const isOverQuota = group.expectedHaftalik > 0 && group.slotCount > group.expectedHaftalik;
  const quotaText =
    group.expectedHaftalik > 0
      ? isOverQuota
        ? `${group.slotCount}/${group.expectedHaftalik} (+${group.slotCount - group.expectedHaftalik})`
        : `${group.slotCount}/${group.expectedHaftalik}`
      : `${group.slotCount} slot`;
  const pct =
    group.hedefDakikaToplam > 0
      ? Math.min(100, Math.round((group.islenenDakika / group.hedefDakikaToplam) * 100))
      : 0;
  const statusKind: 'passive' | 'pending' | 'partial' | 'ready' =
    group.durum !== 'AKTIF'
      ? 'passive'
      : group.slotCount === 0
        ? 'pending'
        : group.eksikAtama > 0
          ? 'partial'
          : 'ready';
  const statusLabel =
    statusKind === 'passive'
      ? 'Pasif'
      : statusKind === 'pending'
        ? 'Bekliyor'
        : statusKind === 'partial'
          ? `${group.eksikAtama} eksik`
          : 'Hazır';
  const fullStatusLabel =
    statusKind === 'pending'
      ? 'Atama bekliyor'
      : statusKind === 'partial'
        ? `${group.eksikAtama} ders eksik`
        : statusLabel;
  return {
    courseTags,
    packTags,
    subMeta,
    isOverQuota,
    quotaText,
    pct,
    statusKind,
    statusLabel,
    fullStatusLabel,
  };
}

function StudentPlanCard({
  group,
  href,
  useKisaAd,
  canWrite,
  closingId,
  onOpen,
  onCloseRequest,
}: {
  group: StudentProgramGroup;
  href: string;
  useKisaAd: boolean;
  canWrite: boolean;
  closingId: number | null;
  onOpen: () => void;
  onCloseRequest: () => void;
}) {
  const { courseTags, subMeta, isOverQuota, quotaText, pct, statusKind, statusLabel } =
    getGroupMeta(group, useKisaAd);
  const displayName = group.ogrenci_ad || `Öğrenci #${group.ogrenci}`;
  const visibleCourses = courseTags.slice(0, 3);
  const extraCourses = courseTags.length - visibleCourses.length;
  const teacherInfo = formatTeachersSummary(group.ogretmenler);
  const visibleSlots = group.slotOzeti.slice(0, 2);
  const extraSlots = group.slotOzeti.length - visibleSlots.length;
  const tone = Math.abs(group.ogrenci) % 6;

  const menuItems = [
    {
      key: 'open',
      label: 'Programı Aç & Düzenle',
      icon: <IconCalendar size={14} />,
      tone: 'primary' as const,
      onSelect: onOpen,
    },
    ...(group.durum === 'AKTIF' && canWrite
      ? [
          {
            key: 'close',
            label: closingId === group.ogrenci ? 'Kapatılıyor…' : 'Programı Kapat',
            icon: <IconXCircle size={14} />,
            tone: 'danger' as const,
            disabled: closingId === group.ogrenci,
            onSelect: onCloseRequest,
          },
        ]
      : []),
  ];

  return (
    <article
      className={`op-card${group.durum !== 'AKTIF' ? ' is-passive' : ''}`}
      data-status={statusKind}
    >
      <div className="op-card-main">
        <div className="op-card-top">
          <span className={`op-avatar-soft is-tone-${tone}`} aria-hidden="true">
            {initials(group.ogrenci_ad)}
          </span>
          <div className="op-card-ident">
            <Link href={href} className="op-card-name" title={displayName}>
              {displayName}
            </Link>
            {subMeta ? (
              <span className="op-card-sub" title={subMeta}>
                {subMeta}
              </span>
            ) : (
              <span className="op-card-sub is-muted">Sınıf belirtilmemiş</span>
            )}
          </div>
          <div className="op-card-top-end">
            <span className={`op-pill is-${statusKind}`}>
              <i className="op-pill-dot" aria-hidden="true" />
              {statusLabel}
            </span>
            <ActionMenu
              label={`${displayName} plan seçenekleri`}
              items={menuItems}
              buttonClassName="op-icon-more"
            />
          </div>
        </div>

        <div className="op-card-lessons">
          {visibleCourses.length > 0 ? (
            <>
              {visibleCourses.map((tag) => (
                <span key={tag.key} className="op-lesson-chip">
                  {tag.label}
                </span>
              ))}
              {extraCourses > 0 && (
                <span className="op-lesson-chip is-count">+{extraCourses}</span>
              )}
            </>
          ) : (
            <span className="op-card-empty">Ders tanımlı değil</span>
          )}
        </div>

        <div className="op-card-meta">
          <span
            className={`op-meta-item${teacherInfo.text ? ' is-set' : ''}`}
            title={teacherInfo.title || undefined}
          >
            <IconUser size={12.5} aria-hidden="true" />
            <span>{teacherInfo.text || 'Öğretmen yok'}</span>
          </span>

          <span className="op-meta-slots">
            {visibleSlots.length > 0 ? (
              <>
                {visibleSlots.map((s) => (
                  <span key={s.id} className="op-slot-tag">
                    {formatSlotLabel(s)}
                  </span>
                ))}
                {extraSlots > 0 && <span className="op-slot-tag is-count">+{extraSlots}</span>}
              </>
            ) : (
              <span className="op-meta-item">
                <IconClock size={12} aria-hidden="true" />
                <span>Saat yok</span>
              </span>
            )}
          </span>
        </div>
      </div>

      <div className="op-card-bar">
        <div className="op-card-prog">
          <span
            className={`op-quota-pill${isOverQuota ? ' is-over' : group.needsSablon ? ' is-gap' : ''}`}
          >
            {quotaText}
          </span>
          {group.islenenDers > 0 || group.hedefDakikaToplam > 0 ? (
            <span className="op-prog-summary">
              <strong>{group.islenenDers}</strong> ders · {formatHours(group.islenenDakika)}
              {group.hedefDakikaToplam > 0 ? ` · %${pct}` : ''}
            </span>
          ) : (
            <span className="op-prog-summary is-muted">
              {group.durum !== 'AKTIF' ? 'Pasif kayıt' : 'Henüz işlenmedi'}
            </span>
          )}
        </div>

        <Link href={href} className="op-card-open">
          <span>Planı aç</span>
          <IconChevronRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}

export default function OgrenciProgramlariClient() {
  const pathname = usePathname();
  const basePath = resolveAkademikBase(pathname);
  const router = useRouter();
  const canWrite = useAkademikWrite();
  const { meta, ready, egitimYiliId, error: metaError } = useOzelDersMeta();
  const { show, node: toastNode } = useOzelDersToast();
  const { useKisaAd, setUseKisaAd } = useDersDisplayPref();

  const uid = useId();
  const searchInputId = `${uid}-search`;

  const [rows, setRows] = useState<BirebirProgram[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [durumFilter, setDurumFilter] = useState<'AKTIF' | 'PASIF' | ''>('AKTIF');
  const [listFilter, setListFilter] = useState<ListStatusFilter>('ALL');
  const [teacherFilter, setTeacherFilter] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('gap_first');
  const [viewMode, setViewMode] = useState<ViewMode>('table');

  const [closeTarget, setCloseTarget] = useState<StudentProgramGroup | null>(null);
  const [closingId, setClosingId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const didAutoSync = useRef(false);
  const loadSeq = useRef(0);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
      if (saved === 'cards' || saved === 'table') setViewMode(saved);
    } catch {
      /* ignore */
    }
  }, []);

  const changeViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, mode);
    } catch {
      /* ignore */
    }
  };

  const load = useCallback(async () => {
    if (!ready) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    setError('');
    try {
      const data = await fetchProgramlar({
        egitim_yili_id: egitimYiliId || undefined,
        durum: durumFilter || undefined,
      });
      if (seq === loadSeq.current) {
        setRows(data);
        if (data.length === 0 && durumFilter === 'AKTIF' && canWrite && !didAutoSync.current) {
          didAutoSync.current = true;
          try {
            const syncRes = await syncProgramlar(egitimYiliId);
            if ((syncRes.created || 0) + (syncRes.updated || 0) > 0 && seq === loadSeq.current) {
              const refreshed = await fetchProgramlar({
                egitim_yili_id: egitimYiliId || undefined,
                durum: durumFilter || undefined,
              });
              if (seq === loadSeq.current) setRows(refreshed);
            }
          } catch {
            /* opsiyonel */
          }
        }
      }
    } catch (e) {
      if (seq === loadSeq.current) setError(e instanceof Error ? e.message : 'Yüklenemedi');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [ready, egitimYiliId, durumFilter, canWrite]);

  useEffect(() => {
    void load();
  }, [load]);

  const allGroups = useMemo(() => groupProgramsByStudent(rows), [rows]);

  const kpiMetrics = useMemo(() => {
    let readyCount = 0;
    let gapCount = 0;
    let weeklySlots = 0;
    const teacherIds = new Set<number>();
    let totalPackages = 0;

    for (const g of allGroups) {
      totalPackages += g.programs.length;
      weeklySlots += g.slotCount;
      if (g.needsSablon) gapCount += 1;
      else readyCount += 1;
      for (const t of g.ogretmenler) teacherIds.add(t.id);
    }

    return {
      totalStudents: allGroups.length,
      readyCount,
      gapCount,
      readyPct: allGroups.length ? Math.round((readyCount / allGroups.length) * 100) : 0,
      weeklySlots,
      teacherCount: teacherIds.size,
      totalPackages,
    };
  }, [allGroups]);

  const teacherOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const g of allGroups) {
      for (const t of g.ogretmenler) {
        if (!map.has(t.id)) map.set(t.id, t.ad);
      }
    }
    const list = Array.from(map.entries())
      .sort((a, b) => a[1].localeCompare(b[1], 'tr'))
      .map(([id, ad]) => ({ value: String(id), label: ad }));
    return [
      { value: '', label: 'Tüm öğretmenler' },
      { value: '__none__', label: 'Öğretmeni atanmamış' },
      ...list,
    ];
  }, [allGroups]);

  const studentGroups = useMemo(() => {
    const q = search.trim();
    let list = allGroups;

    if (listFilter === 'READY') {
      list = list.filter((g) => !g.needsSablon);
    } else if (listFilter === 'GAP') {
      list = list.filter((g) => g.needsSablon);
    }

    if (teacherFilter === '__none__') {
      list = list.filter((g) => g.ogretmenler.length === 0);
    } else if (teacherFilter) {
      const tid = Number(teacherFilter);
      list = list.filter((g) => g.ogretmenler.some((t) => t.id === tid));
    }

    if (q) {
      list = list.filter((g) => {
        const haystack = [
          g.ogrenci_ad,
          g.ogrenci_sinif_ad,
          g.notlar,
          ...g.paketAds,
          ...g.ogretmenler.map((t) => t.ad),
          ...g.paketDersleri.map((d) => resolveDersLabel(d, useKisaAd)),
          ...g.paketDersleri.map((d) => d.ad),
          ...g.slotOzeti.map((s) => `${s.ders_ad} ${formatSlotLabel(s)}`),
        ]
          .filter(Boolean)
          .join(' ');
        return trIncludes(haystack, q);
      });
    }

    const sorted = [...list];
    if (sortMode === 'gap_first') {
      sorted.sort((a, b) => {
        if (a.needsSablon !== b.needsSablon) return a.needsSablon ? -1 : 1;
        if (a.slotCount === 0 && b.slotCount > 0) return -1;
        if (b.slotCount === 0 && a.slotCount > 0) return 1;
        return (a.ogrenci_ad || '').localeCompare(b.ogrenci_ad || '', 'tr');
      });
    } else if (sortMode === 'done_desc') {
      sorted.sort(
        (a, b) =>
          b.islenenDers - a.islenenDers ||
          b.islenenDakika - a.islenenDakika ||
          (a.ogrenci_ad || '').localeCompare(b.ogrenci_ad || '', 'tr'),
      );
    } else {
      sorted.sort((a, b) => (a.ogrenci_ad || '').localeCompare(b.ogrenci_ad || '', 'tr'));
    }
    return sorted;
  }, [allGroups, listFilter, teacherFilter, search, useKisaAd, sortMode]);

  const hasActiveFilter = Boolean(search.trim() || listFilter !== 'ALL' || teacherFilter);

  const existingByStudent = useMemo(() => {
    const map = new Map<number, { ogrenci: number; ogrenci_ad: string; slotCount: number }>();
    for (const g of allGroups) {
      if (g.durum === 'AKTIF') {
        map.set(g.ogrenci, { ogrenci: g.ogrenci, ogrenci_ad: g.ogrenci_ad, slotCount: g.slotCount });
      }
    }
    return map;
  }, [allGroups]);

  const studentProgramHref = useCallback(
    (ogrenciId: number) => `${akademikTabHref('ozel-ders-yonetimi', 'ogrenci-ozel-ders', basePath)}?ogrenci_id=${ogrenciId}`,
    [basePath],
  );

  function clearFilters() {
    setSearch('');
    setListFilter('ALL');
    setTeacherFilter('');
  }

  async function confirmClosePrograms() {
    const group = closeTarget;
    if (!group || closingId != null) return;
    const active = group.programs.filter((p) => p.durum === 'AKTIF');
    if (!active.length) {
      setCloseTarget(null);
      return;
    }
    const name = group.ogrenci_ad || 'Bu öğrenci';
    const today = dayjs().format('YYYY-MM-DD');
    setClosingId(group.ogrenci);
    try {
      await Promise.all(
        active.map((p) =>
          updateProgram(p.id, {
            durum: 'PASIF',
            bitis_tarihi: p.bitis_tarihi && p.bitis_tarihi < today ? p.bitis_tarihi : today,
          }),
        ),
      );
      setCloseTarget(null);
      show(`${name} kapatıldı. Pasif sekmesinden görülebilir.`);
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Program kapatılamadı', 'error');
    } finally {
      setClosingId(null);
    }
  }

  async function onSync() {
    if (syncing) return;
    setSyncing(true);
    try {
      const r = await syncProgramlar(egitimYiliId);
      const added = (r.created || 0) + (r.updated || 0);
      show(
        added > 0
          ? `Sözleşme taraması tamam: ${r.created} yeni, ${r.updated} güncellendi.`
          : 'Tüm aktif özel ders sözleşmeleri zaten güncel.',
      );
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Tarama başarısız', 'error');
    } finally {
      setSyncing(false);
    }
  }

  const scopeTitle =
    durumFilter === 'PASIF' ? 'Pasif Öğrenci' : durumFilter === '' ? 'Toplam Öğrenci' : 'Aktif Öğrenci';

  const toolMenuItems = [
    {
      key: 'sync',
      label: syncing ? 'Sözleşmeler Taranıyor…' : 'Sözleşmelerden Eksikleri Tara',
      icon: <IconRefresh size={14} />,
      disabled: syncing || !ready || !canWrite,
      title: 'Kayıt veya sözleşmeden programa düşmemiş öğrenci varsa ekler',
      onSelect: () => void onSync(),
    },
    {
      key: 'label-pref',
      label: useKisaAd ? 'Ders Adları: Tam Adı Göster' : 'Ders Adları: Kısa Kod Göster',
      icon: <IconClock size={14} />,
      onSelect: () => setUseKisaAd(!useKisaAd),
    },
    ...(hasActiveFilter
      ? [
          {
            key: 'clear-filters',
            label: 'Filtreleri Temizle',
            icon: <IconClose size={14} />,
            onSelect: clearFilters,
          },
        ]
      : []),
  ];

  return (
    <div className="od-scope">
      {toastNode}
      <div className="op-hub">

      {/* 1. 4'lü Tıklanabilir KPI Şeridi */}
      <section className="op-kpi-grid" aria-label="Öğrenci planları özeti">
        <button
          type="button"
          className={`op-kpi-card${listFilter === 'ALL' && hasActiveFilter ? ' is-clickable' : ''}${listFilter === 'ALL' && !hasActiveFilter ? ' is-selected' : ''}`}
          onClick={() => setListFilter('ALL')}
          aria-pressed={listFilter === 'ALL'}
        >
          <span className="op-kpi-ico is-blue" aria-hidden="true">
            <IconUsers size={18} />
          </span>
          <span className="op-kpi-body">
            <span className="op-kpi-val">{kpiMetrics.totalStudents}</span>
            <span className="op-kpi-lbl">{scopeTitle}</span>
            <span className="op-kpi-sub">{kpiMetrics.totalPackages} paket / program</span>
          </span>
        </button>

        <button
          type="button"
          className={`op-kpi-card${listFilter === 'READY' ? ' is-selected' : ''}`}
          onClick={() => setListFilter((v) => (v === 'READY' ? 'ALL' : 'READY'))}
          aria-pressed={listFilter === 'READY'}
        >
          <span className="op-kpi-ico is-green" aria-hidden="true">
            <IconCheckCircle size={18} />
          </span>
          <span className="op-kpi-body">
            <span className="op-kpi-val">{kpiMetrics.readyCount}</span>
            <span className="op-kpi-lbl">Programı Hazır</span>
            <span className="op-kpi-sub">%{kpiMetrics.readyPct} ataması tamam</span>
          </span>
        </button>

        <button
          type="button"
          className={`op-kpi-card${kpiMetrics.gapCount > 0 ? ' is-has-gap' : ''}${listFilter === 'GAP' ? ' is-selected' : ''}`}
          onClick={() => setListFilter((v) => (v === 'GAP' ? 'ALL' : 'GAP'))}
          aria-pressed={listFilter === 'GAP'}
        >
          <span className="op-kpi-ico is-amber" aria-hidden="true">
            <IconAlertTriangle size={18} />
          </span>
          <span className="op-kpi-body">
            <span className="op-kpi-val">{kpiMetrics.gapCount}</span>
            <span className="op-kpi-lbl">Atama Bekleyen</span>
            <span className="op-kpi-sub">
              {kpiMetrics.gapCount > 0 ? 'Öğretmen veya saat eksik' : 'Eksik atama yok'}
            </span>
          </span>
        </button>

        <div className="op-kpi-card is-static">
          <span className="op-kpi-ico is-cyan" aria-hidden="true">
            <IconCalendar size={18} />
          </span>
          <span className="op-kpi-body">
            <span className="op-kpi-val">{kpiMetrics.weeklySlots} ders</span>
            <span className="op-kpi-lbl">Haftalık Ders Yükü</span>
            <span className="op-kpi-sub">{kpiMetrics.teacherCount} aktif öğretmen</span>
          </span>
        </div>
      </section>

      {/* 2. Modern Tek Katmanlı Komut & Filtre Barı */}
      <section className="op-bar" aria-label="Arama, filtre ve görünüm kontrolleri">
        <div className="op-command-row">
          <div className="op-bar-row-top">
            <div className="op-search">
              <IconSearch size={15} aria-hidden="true" />
              <input
                id={searchInputId}
                type="search"
                placeholder="Öğrenci, öğretmen veya ders ara…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Öğrenci, öğretmen veya ders ara"
              />
              {search && (
                <button type="button" onClick={() => setSearch('')} aria-label="Aramayı temizle">
                  <IconClose size={14} />
                </button>
              )}
            </div>

            <div className="op-bar-cta">
              <button
                type="button"
                className="op-btn op-btn-primary"
                onClick={() => setCreateOpen(true)}
                disabled={!canWrite}
                title={
                  !canWrite
                    ? 'Salt okuma yetkisi'
                    : 'Sözleşme/paket dışında manuel birebir program oluştur'
                }
              >
                <IconPlus size={15} />
                <span>Manuel Plan</span>
              </button>

              <ActionMenu
                label="Plan araçları"
                items={toolMenuItems}
                buttonClassName="op-icon-more is-bordered"
              />
            </div>
          </div>

          <div className="op-bar-row-controls">
            <div className="op-segmented op-status-seg" role="tablist" aria-label="Program durumu">
              {(
                [
                  { v: 'AKTIF', l: 'Aktif' },
                  { v: 'PASIF', l: 'Pasif' },
                  { v: '', l: 'Tümü' },
                ] as const
              ).map((o) => (
                <button
                  key={o.l}
                  type="button"
                  role="tab"
                  aria-selected={durumFilter === o.v}
                  className={durumFilter === o.v ? 'is-on' : ''}
                  onClick={() => setDurumFilter(o.v)}
                >
                  {o.l}
                </button>
              ))}
            </div>

            <div className="op-filter-pair">
              <div className="op-filter-select">
                <AuraSelect
                  ariaLabel="Öğretmen filtresi"
                  size="sm"
                  value={teacherFilter}
                  options={teacherOptions}
                  onChange={setTeacherFilter}
                />
              </div>

              <div className="op-sort-select">
                <AuraSelect
                  ariaLabel="Sıralama"
                  size="sm"
                  value={sortMode}
                  options={[
                    { value: 'gap_first', label: 'Eksikler Önce' },
                    { value: 'name_asc', label: 'Ad Soyad (A–Z)' },
                    { value: 'done_desc', label: 'İşlenen (Çoktan Aza)' },
                  ]}
                  onChange={(v) => setSortMode(v as SortMode)}
                />
              </div>
            </div>

            <div className="op-segmented op-view-switch" role="group" aria-label="Görünüm seçimi">
              <button
                type="button"
                className={viewMode === 'table' ? 'is-on' : ''}
                aria-pressed={viewMode === 'table'}
                onClick={() => changeViewMode('table')}
              >
                <IconList size={14} />
                <span>Liste</span>
              </button>
              <button
                type="button"
                className={viewMode === 'cards' ? 'is-on' : ''}
                aria-pressed={viewMode === 'cards'}
                onClick={() => changeViewMode('cards')}
              >
                <IconGrid size={14} />
                <span>Kart</span>
              </button>
            </div>
          </div>
        </div>

        {hasActiveFilter && (
          <div className="op-active-bar">
            <span className="op-active-count" aria-live="polite">
              <strong>{studentGroups.length}</strong> / {allGroups.length} öğrenci listeleniyor
            </span>
            {listFilter !== 'ALL' && (
              <button
                type="button"
                className="op-active-chip"
                onClick={() => setListFilter('ALL')}
              >
                {listFilter === 'GAP' ? 'Atama Bekleyen' : 'Programı Hazır'}
                <IconClose size={12} />
              </button>
            )}
            {teacherFilter && (
              <button
                type="button"
                className="op-active-chip"
                onClick={() => setTeacherFilter('')}
              >
                {teacherFilter === '__none__'
                  ? 'Öğretmeni atanmamış'
                  : `Öğretmen: ${teacherOptions.find((o) => o.value === teacherFilter)?.label || ''}`}
                <IconClose size={12} />
              </button>
            )}
            <button type="button" className="op-clear-link" onClick={clearFilters}>
              Filtreleri temizle
            </button>
          </div>
        )}
      </section>

      {(error || metaError) && <div className="od-banner-error">{error || metaError}</div>}

      {/* 3. İçerik: Yükleme / Boş Durum / Liste (Tablo) / Kart */}
      {!ready || loading ? (
        <PageLoadingCard label="Öğrenci programları yükleniyor…" />
      ) : studentGroups.length === 0 ? (
        <EmptyState
          icon={<IconUsers size={24} />}
          title={hasActiveFilter ? 'Filtrelerle eşleşen öğrenci yok' : 'Henüz öğrenci programı yok'}
          description={
            hasActiveFilter
              ? 'Aramayı, öğretmen seçimini veya durum filtresini temizleyerek tüm öğrencileri görebilirsiniz.'
              : 'Kayıt veya sözleşmeden özel ders tanımlandığında öğrenciler otomatik olarak burada listelenir.'
          }
          action={
            hasActiveFilter ? (
              <button type="button" className="op-btn" onClick={clearFilters}>
                Filtreleri Temizle
              </button>
            ) : (
              <button
                type="button"
                className="op-btn op-btn-primary"
                onClick={() => void onSync()}
                disabled={!canWrite || syncing}
              >
                <IconRefresh size={14} /> Sözleşmelerden Eksikleri Tara
              </button>
            )
          }
        />
      ) : (
        <div className={`op-results is-${viewMode}`}>
          {viewMode === 'table' && (
            <div className="op-table-card op-desktop-only">
              <div className="op-table-scroll">
                <table className="op-table" data-no-cards>
                  <thead>
                    <tr>
                      <th>Öğrenci</th>
                      <th>Dersler &amp; Öğretmen</th>
                      <th>Haftalık Plan</th>
                      <th>İlerleme</th>
                      <th>Durum</th>
                      <th className="is-right">İşlem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {studentGroups.map((g) => {
                      const href = studentProgramHref(g.ogrenci);
                      const displayName = g.ogrenci_ad || `Öğrenci #${g.ogrenci}`;
                      const { courseTags, subMeta, isOverQuota, quotaText, pct, statusKind, fullStatusLabel } =
                        getGroupMeta(g, useKisaAd);
                      const visibleCourses = courseTags.slice(0, 3);
                      const extraCourses = courseTags.length - visibleCourses.length;
                      const teacherInfo = formatTeachersSummary(g.ogretmenler);
                      const visibleSlots = g.slotOzeti.slice(0, 2);
                      const extraSlots = g.slotOzeti.length - visibleSlots.length;
                      const slotsTitle = g.slotOzeti
                        .map(
                          (s) =>
                            `${formatSlotLabel(s)} · ${resolveDersLabel({ ders_ad: s.ders_ad, ders_kisa_ad: s.ders_kisa_ad }, useKisaAd)} (${s.ogretmen_ad})`,
                        )
                        .join('\n');
                      const tone = Math.abs(g.ogrenci) % 6;

                      const menuItems = [
                        {
                          key: 'open',
                          label: 'Programı Aç & Düzenle',
                          icon: <IconCalendar size={14} />,
                          tone: 'primary' as const,
                          onSelect: () => router.push(href),
                        },
                        ...(g.durum === 'AKTIF' && canWrite
                          ? [
                              {
                                key: 'close',
                                label: closingId === g.ogrenci ? 'Kapatılıyor…' : 'Programı Kapat',
                                icon: <IconXCircle size={14} />,
                                tone: 'danger' as const,
                                disabled: closingId === g.ogrenci,
                                onSelect: () => setCloseTarget(g),
                              },
                            ]
                          : []),
                      ];

                      return (
                        <tr
                          key={g.ogrenci}
                          className={`op-row${g.needsSablon ? ' is-gap' : ''}${g.durum !== 'AKTIF' ? ' is-passive' : ''}`}
                          onClick={() => router.push(href)}
                        >
                          <td className="op-cell-student">
                            <div className="op-cell-who">
                              <span className={`op-avatar-soft is-tone-${tone}`} aria-hidden="true">
                                {initials(g.ogrenci_ad)}
                              </span>
                              <div className="op-who-text">
                                <Link
                                  href={href}
                                  className="op-row-link"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {displayName}
                                </Link>
                                <span className="op-row-sub" title={subMeta || undefined}>
                                  {subMeta || 'Sınıf belirtilmemiş'}
                                </span>
                              </div>
                            </div>
                          </td>

                          <td className="op-cell-subjects">
                            <div className="op-cell-stack">
                              <div className="op-chip-row">
                                {visibleCourses.length > 0 ? (
                                  <>
                                    {visibleCourses.map((tag) => (
                                      <span key={tag.key} className="op-lesson-chip">
                                        {tag.label}
                                      </span>
                                    ))}
                                    {extraCourses > 0 && (
                                      <span className="op-lesson-chip is-count">+{extraCourses}</span>
                                    )}
                                  </>
                                ) : (
                                  <span className="op-muted-text">Ders tanımlı değil</span>
                                )}
                              </div>
                              {teacherInfo.text ? (
                                <span className="op-teacher-line" title={teacherInfo.title}>
                                  <IconUser size={12} aria-hidden="true" />
                                  <span>{teacherInfo.text}</span>
                                </span>
                              ) : (
                                <span className="op-teacher-missing">Öğretmen atanmadı</span>
                              )}
                            </div>
                          </td>

                          <td className="op-cell-schedule">
                            <div className="op-schedule-wrap" title={slotsTitle || undefined}>
                              {visibleSlots.length > 0 ? (
                                <div className="op-slot-chips">
                                  {visibleSlots.map((s) => (
                                    <span key={s.id} className="op-slot-tag">
                                      {formatSlotLabel(s)}
                                    </span>
                                  ))}
                                  {extraSlots > 0 && (
                                    <span className="op-slot-tag is-count">+{extraSlots}</span>
                                  )}
                                </div>
                              ) : (
                                <span className="op-slot-empty">Saat yok</span>
                              )}
                              <span
                                className={`op-quota-pill${isOverQuota ? ' is-over' : g.needsSablon ? ' is-gap' : ''}`}
                              >
                                {quotaText}
                              </span>
                            </div>
                          </td>

                          <td className="op-cell-progress">
                            {g.islenenDers > 0 || g.hedefDakikaToplam > 0 ? (
                              <div className="op-tbl-prog">
                                <div className="op-tbl-prog-text">
                                  <strong>{g.islenenDers} ders</strong>
                                  <span>{formatHours(g.islenenDakika)}</span>
                                  {g.hedefDakikaToplam > 0 && <span>· %{pct}</span>}
                                </div>
                                {g.hedefDakikaToplam > 0 && (
                                  <div className="op-progress-track" aria-hidden="true">
                                    <div
                                      className={`op-progress-fill${g.islenenDakika >= g.hedefDakikaToplam ? ' is-done' : ''}`}
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="op-muted-text">Henüz işlenmedi</span>
                            )}
                          </td>

                          <td className="op-cell-status">
                            <span className={`op-pill is-${statusKind}`}>
                              <i className="op-pill-dot" aria-hidden="true" />
                              {fullStatusLabel}
                            </span>
                          </td>

                          <td className="op-cell-action is-right" onClick={(e) => e.stopPropagation()}>
                            <div className="op-row-actions">
                              <Link
                                href={href}
                                className="op-row-open-icon"
                                aria-label={`${displayName} programını aç`}
                                title="Programı aç"
                              >
                                <IconChevronRight size={16} />
                              </Link>
                              <ActionMenu
                                label={`${displayName} plan seçenekleri`}
                                items={menuItems}
                                buttonClassName="op-icon-more"
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className={`op-cards-grid${viewMode === 'table' ? ' op-narrow-only' : ''}`}>
            {studentGroups.map((g) => (
              <StudentPlanCard
                key={g.ogrenci}
                group={g}
                href={studentProgramHref(g.ogrenci)}
                useKisaAd={useKisaAd}
                canWrite={canWrite}
                closingId={closingId}
                onOpen={() => router.push(studentProgramHref(g.ogrenci))}
                onCloseRequest={() => setCloseTarget(g)}
              />
            ))}
          </div>
        </div>
      )}

      <ManuelProgramModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        egitimYiliId={egitimYiliId}
        meta={meta}
        existingByStudent={existingByStudent}
        studentHref={studentProgramHref}
        onToast={show}
        onCreated={load}
      />

      {/* Program Kapat Onay Modalı */}
      <ConfirmDialog
        open={Boolean(closeTarget)}
        danger
        busy={closingId != null}
        title="Programı kapat"
        confirmLabel="Programı Kapat"
        cancelLabel="Vazgeç"
        description={
          closeTarget
            ? closeTarget.slotCount
              ? `${closeTarget.ogrenci_ad || 'Bu öğrenci'} aktif listeden kapatılacak. İşlenmiş dersler korunur; bugünden sonraki planlı dersler kapatılır.`
              : `${closeTarget.ogrenci_ad || 'Bu öğrenci'} için açılmış boş program kapatılacak ve aktif listeden kaldırılacak.`
            : ''
        }
        onCancel={() => {
          if (closingId == null) setCloseTarget(null);
        }}
        onConfirm={() => void confirmClosePrograms()}
      />
      </div>
    </div>
  );
}
