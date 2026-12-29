'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import dayjs from 'dayjs';
import { AppDatePicker } from '@/components/ui';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  createProgram,
  createSlot,
  fetchTeacherDayOccupancy,
  type BirebirProgram,
  type OzelDersMeta,
  type TeacherOccupancyBlock,
} from '@/lib/ozel-ders-api';
import { searchKutuphaneStudents, type KutuphaneStudentOption } from '@/lib/kutuphane-student-search';
import {
  AppModal,
  QuickTimePicker,
  avatarGradient,
  initials,
} from './ozelDersUi';
import { filterTeachersForDers } from './teacherFilter';
import {
  IconAlertTriangle,
  IconBookOpen,
  IconCalendar,
  IconCheckCircle,
  IconClock,
  IconClose,
  IconSearch,
} from './icons';

const GUN_CHIPS = [
  { value: '1', short: 'Pzt', full: 'Pazartesi' },
  { value: '2', short: 'Sal', full: 'Salı' },
  { value: '3', short: 'Çar', full: 'Çarşamba' },
  { value: '4', short: 'Per', full: 'Perşembe' },
  { value: '5', short: 'Cum', full: 'Cuma' },
  { value: '6', short: 'Cmt', full: 'Cumartesi' },
  { value: '7', short: 'Paz', full: 'Pazar' },
] as const;

const DURATION_PRESETS = [40, 50, 60, 80] as const;

function addMinutesToHm(hm: string, minutes: number): string {
  const m = /^(\d{2}):(\d{2})$/.exec((hm || '').trim());
  if (!m) return hm;
  const total = Number(m[1]) * 60 + Number(m[2]) + minutes;
  const clamped = Math.max(0, Math.min(23 * 60 + 59, total));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function diffMinutesHm(start: string, end: string): number {
  const s = /^(\d{2}):(\d{2})$/.exec((start || '').trim());
  const e = /^(\d{2}):(\d{2})$/.exec((end || '').trim());
  if (!s || !e) return 0;
  return Number(e[1]) * 60 + Number(e[2]) - (Number(s[1]) * 60 + Number(s[2]));
}

function timeOverlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export type ExistingStudentSummary = {
  ogrenci: number;
  ogrenci_ad: string;
  slotCount: number;
};

type Props = {
  open: boolean;
  onClose: () => void;
  egitimYiliId: number | null;
  meta: OzelDersMeta | null;
  existingByStudent: Map<number, ExistingStudentSummary>;
  studentHref: (ogrenciId: number) => string;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
  onCreated: () => Promise<void>;
};

export default function ManuelProgramModal({
  open,
  onClose,
  egitimYiliId,
  meta,
  existingByStudent,
  studentHref,
  onToast,
  onCreated,
}: Props) {
  const uid = useId();
  const studentSearchId = `${uid}-stu`;
  const startDateId = `${uid}-start`;
  const endDateId = `${uid}-end`;
  const dersId = `${uid}-ders`;
  const teacherId = `${uid}-teacher`;
  const startTimeId = `${uid}-tstart`;
  const endTimeId = `${uid}-tend`;
  const noteId = `${uid}-note`;

  const [studentQ, setStudentQ] = useState('');
  const [students, setStudents] = useState<KutuphaneStudentOption[]>([]);
  const [searchingStudents, setSearchingStudents] = useState(false);

  const [selectedStudent, setSelectedStudent] = useState<{
    id: number;
    ad: string;
    sinif_ad?: string | null;
  } | null>(null);

  const [mode, setMode] = useState<'with_slot' | 'empty'>('with_slot');
  const [baslangicTarihi, setBaslangicTarihi] = useState(() => dayjs().format('YYYY-MM-DD'));
  const [bitisTarihi, setBitisTarihi] = useState('');
  const [notlar, setNotlar] = useState('');

  const [dersVal, setDersVal] = useState('');
  const [teacherVal, setTeacherVal] = useState('');
  const [showAllTeachers, setShowAllTeachers] = useState(false);
  const [selectedDays, setSelectedDays] = useState<string[]>(['1']);
  const [startTime, setStartTime] = useState('15:00');
  const [endTime, setEndTime] = useState('15:50');
  const [durationPreset, setDurationPreset] = useState<number | null>(50);

  const [occupancyDay, setOccupancyDay] = useState('1');
  const [occupancy, setOccupancy] = useState<TeacherOccupancyBlock[]>([]);
  const [loadingOccupancy, setLoadingOccupancy] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStudentQ('');
    setStudents([]);
    setSelectedStudent(null);
    setMode('with_slot');
    setBaslangicTarihi(dayjs().format('YYYY-MM-DD'));
    setBitisTarihi('');
    setNotlar('');
    setDersVal('');
    setTeacherVal('');
    setSelectedDays(['1']);
    setOccupancyDay('1');
    setStartTime('15:00');
    setEndTime('15:50');
    setDurationPreset(50);
    setOccupancy([]);
  }, [open]);

  useEffect(() => {
    if (!open || selectedStudent) return;
    const q = studentQ.trim();
    if (q.length < 2) {
      setStudents([]);
      setSearchingStudents(false);
      return;
    }
    setSearchingStudents(true);
    const t = setTimeout(() => {
      searchKutuphaneStudents(q)
        .then(setStudents)
        .catch(() => setStudents([]))
        .finally(() => setSearchingStudents(false));
    }, 220);
    return () => clearTimeout(t);
  }, [studentQ, open, selectedStudent]);

  useEffect(() => {
    if (!open || mode !== 'with_slot' || !teacherVal || !occupancyDay) {
      setOccupancy([]);
      return;
    }
    let cancelled = false;
    setLoadingOccupancy(true);
    fetchTeacherDayOccupancy({
      ogretmen_id: Number(teacherVal),
      gun: Number(occupancyDay),
    })
      .then((blocks) => {
        if (!cancelled) setOccupancy(blocks);
      })
      .catch(() => {
        if (!cancelled) setOccupancy([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingOccupancy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, mode, teacherVal, occupancyDay]);

  const dersOptions = useMemo(
    () => [
      { value: '', label: 'Ders seçin…' },
      ...(meta?.dersler || []).map((d) => ({ value: String(d.id), label: d.ad })),
    ],
    [meta],
  );

  const teacherChoices = useMemo(
    () =>
      filterTeachersForDers(meta?.teachers || [], dersVal, {
        showAll: showAllTeachers,
        emptyLabel: 'Öğretmen seçin…',
      }),
    [meta?.teachers, dersVal, showAllTeachers],
  );
  const teacherOptions = teacherChoices.options;

  const existingActive = selectedStudent ? existingByStudent.get(selectedStudent.id) || null : null;

  const conflictBlocks = useMemo(() => {
    if (mode !== 'with_slot' || !startTime || !endTime || endTime <= startTime) return [];
    return occupancy.filter((b) =>
      timeOverlaps(startTime, endTime, b.start_time.slice(0, 5), b.end_time.slice(0, 5)),
    );
  }, [mode, startTime, endTime, occupancy]);

  const occupancyDayLabel = useMemo(
    () => GUN_CHIPS.find((g) => g.value === occupancyDay)?.full || '',
    [occupancyDay],
  );

  function toggleDay(dayVal: string) {
    setSelectedDays((prev) => {
      const exists = prev.includes(dayVal);
      if (exists) {
        if (prev.length === 1) return prev;
        const next = prev.filter((d) => d !== dayVal);
        setOccupancyDay(next[next.length - 1]);
        return next;
      }
      setOccupancyDay(dayVal);
      return [...prev, dayVal].sort((a, b) => Number(a) - Number(b));
    });
  }

  function applyDuration(mins: number) {
    setDurationPreset(mins);
    setEndTime(addMinutesToHm(startTime, mins));
  }

  function handleStartTimeChange(nextStart: string) {
    setStartTime(nextStart);
    if (durationPreset) {
      setEndTime(addMinutesToHm(nextStart, durationPreset));
    }
  }

  function handleEndTimeChange(nextEnd: string) {
    setEndTime(nextEnd);
    const diff = diffMinutesHm(startTime, nextEnd);
    setDurationPreset(DURATION_PRESETS.includes(diff as 40 | 50 | 60 | 80) ? diff : null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent || saving) return;

    if (mode === 'with_slot') {
      if (!dersVal || !teacherVal) {
        onToast('Lütfen ders ve öğretmen seçin.', 'error');
        return;
      }
      if (selectedDays.length === 0) {
        onToast('En az bir gün seçmelisiniz.', 'error');
        return;
      }
      if (endTime <= startTime) {
        onToast('Bitiş saati başlangıç saatinden sonra olmalı.', 'error');
        return;
      }
    }

    setSaving(true);
    let createdProgram: BirebirProgram | null = null;
    try {
      createdProgram = await createProgram({
        ogrenci_id: selectedStudent.id,
        egitim_yili_id: egitimYiliId,
        baslangic_tarihi: baslangicTarihi,
        bitis_tarihi: bitisTarihi || null,
        notlar,
      });

      if (mode === 'with_slot' && createdProgram?.id) {
        const results = await Promise.allSettled(
          selectedDays.map((gun) =>
            createSlot(createdProgram!.id, {
              ders_id: Number(dersVal),
              ogretmen_id: Number(teacherVal),
              gun: Number(gun),
              baslangic: startTime,
              bitis: endTime,
            }),
          ),
        );
        const okCount = results.filter((r) => r.status === 'fulfilled').length;
        const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (failed.length === 0) {
          onToast(
            okCount > 1
              ? `Özel ders programı ve ${okCount} haftalık ders oluşturuldu.`
              : 'Özel ders programı ve haftalık ders oluşturuldu.',
          );
        } else {
          const reason =
            failed[0].reason instanceof Error ? failed[0].reason.message : 'Saat eklenemedi';
          onToast(
            `Program açıldı (${okCount}/${selectedDays.length} gün eklendi). Eklenemeyen: ${reason}`,
            'error',
          );
        }
      } else {
        onToast('Boş özel ders programı oluşturuldu.');
      }

      onClose();
      await onCreated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kayıt başarısız';
      onToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  }

  const currentDuration = diffMinutesHm(startTime, endTime);
  const canSubmit =
    Boolean(selectedStudent) &&
    Boolean(baslangicTarihi) &&
    (mode === 'empty' || (Boolean(dersVal) && Boolean(teacherVal) && selectedDays.length > 0 && endTime > startTime));

  return (
    <AppModal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      size="lg"
      title={
        <span className="opm-title">
          <span className="opm-title-ico" aria-hidden="true">
            <IconBookOpen size={17} />
          </span>
          <span>Özel Ders Programı Oluştur</span>
        </span>
      }
      subtitle="Sözleşme veya paket dışı birebir program başlatın; dilerseniz haftalık ders gün ve saatini hemen tanımlayın."
      footer={
        <div className="opm-footer-inner">
          <span className="opm-footer-summary">
            {mode === 'with_slot' && selectedStudent
              ? `${selectedDays.length} gün/hf${currentDuration > 0 ? ` · ${currentDuration} dk` : ''}`
              : 'Sözleşme/paket öğrencileri kayıttan otomatik açılır'}
          </span>
          <div className="opm-footer-btns">
            <button
              type="button"
              className="od-btn od-btn-secondary"
              disabled={saving}
              onClick={onClose}
            >
              Vazgeç
            </button>
            <button
              type="submit"
              form="op-manuel-program-form"
              className="od-btn od-btn-primary"
              disabled={saving || !canSubmit}
            >
              {saving
                ? 'Kaydediliyor…'
                : mode === 'with_slot'
                  ? 'Programı ve Dersi Kaydet'
                  : 'Boş Planı Oluştur'}
            </button>
          </div>
        </div>
      }
    >
      <form id="op-manuel-program-form" className="od-form opm-form" onSubmit={handleSubmit}>
        {/* Bölüm 1: Öğrenci & Dönem */}
        <section className="opm-card" aria-label="Öğrenci ve tarih aralığı">
          <div className="opm-card-head">
            <span className="opm-step-num">1</span>
            <div>
              <h4>Öğrenci ve Dönem</h4>
            </div>
          </div>

          {!selectedStudent ? (
            <div className="opm-student-search-wrap">
              <label htmlFor={studentSearchId} className="opm-label">
                Öğrenci Seçimi <span className="req">*</span>
              </label>
              <div className="opm-search-box">
                <IconSearch size={16} aria-hidden="true" />
                <input
                  id={studentSearchId}
                  data-autofocus
                  placeholder="Ad veya soyad yazın (en az 2 karakter)…"
                  value={studentQ}
                  onChange={(e) => setStudentQ(e.target.value)}
                />
                {studentQ && (
                  <button
                    type="button"
                    className="opm-search-clear"
                    aria-label="Aramayı temizle"
                    onClick={() => {
                      setStudentQ('');
                      setStudents([]);
                    }}
                  >
                    <IconClose size={13} />
                  </button>
                )}
              </div>

              {searchingStudents && <div className="opm-search-hint">Öğrenciler aranıyor…</div>}

              {students.length > 0 && (
                <div className="opm-student-list" role="listbox" aria-label="Öğrenci sonuçları">
                  {students.map((s) => {
                    const fullName = s.tam_ad || `${s.ad} ${s.soyad}`;
                    const hasPlan = existingByStudent.has(s.id);
                    return (
                      <button
                        type="button"
                        key={s.id}
                        role="option"
                        aria-selected={false}
                        className="opm-student-option"
                        onClick={() => {
                          setSelectedStudent({
                            id: s.id,
                            ad: fullName,
                            sinif_ad: s.sinif_ad,
                          });
                          setStudents([]);
                        }}
                      >
                        <span
                          className="opm-stu-avatar"
                          style={{ background: avatarGradient(s.id) }}
                          aria-hidden="true"
                        >
                          {initials(fullName)}
                        </span>
                        <span className="opm-stu-meta">
                          <strong>{fullName}</strong>
                          <span>{s.sinif_ad || 'Sınıf atanmamış'}</span>
                        </span>
                        {hasPlan && <span className="opm-stu-exists">Aktif planı var</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="opm-selected-wrap">
              <div className="opm-selected-card">
                <span
                  className="opm-stu-avatar"
                  style={{ background: avatarGradient(selectedStudent.id) }}
                  aria-hidden="true"
                >
                  {initials(selectedStudent.ad)}
                </span>
                <div className="opm-stu-meta">
                  <strong>{selectedStudent.ad}</strong>
                  <span>{selectedStudent.sinif_ad || 'Kayıtlı öğrenci'}</span>
                </div>
                <button
                  type="button"
                  className="opm-change-btn"
                  onClick={() => {
                    setSelectedStudent(null);
                    setStudentQ('');
                    setStudents([]);
                  }}
                >
                  Değiştir
                </button>
              </div>

              {existingActive && (
                <div className="od-banner-warning opm-existing-banner">
                  <div className="opm-existing-text">
                    <IconAlertTriangle size={15} />
                    <span>
                      <strong>{selectedStudent.ad}</strong> için zaten aktif program var (
                      {existingActive.slotCount} haftalık slot).
                    </span>
                  </div>
                  <Link
                    href={studentHref(selectedStudent.id)}
                    className="op-existing-link"
                    onClick={onClose}
                  >
                    Mevcut Programa Git →
                  </Link>
                </div>
              )}
            </div>
          )}

          <div className="opm-date-grid">
            <div className="od-form-group">
              <label htmlFor={startDateId}>
                Başlangıç Tarihi <span className="req">*</span>
              </label>
              <AppDatePicker
                id={startDateId}
                ariaLabel="Başlangıç tarihi"
                value={baslangicTarihi}
                onChange={setBaslangicTarihi}
              />
            </div>
            <div className="od-form-group">
              <label htmlFor={endDateId}>
                Bitiş Tarihi <span className="opm-opt">(Boşsa yıl sonuna dek)</span>
              </label>
              <AppDatePicker
                id={endDateId}
                ariaLabel="Bitiş tarihi"
                value={bitisTarihi}
                minDate={baslangicTarihi || undefined}
                onChange={setBitisTarihi}
              />
            </div>
          </div>
        </section>

        {/* Bölüm 2: Haftalık Ders & Öğretmen */}
        <section className="opm-card" aria-label="Haftalık ders planı">
          <div className="opm-card-head is-split">
            <div className="opm-card-head-left">
              <span className="opm-step-num">2</span>
              <div>
                <h4>Haftalık Ders &amp; Saat</h4>
              </div>
            </div>

            <div className="op-segmented" role="tablist" aria-label="Plan oluşturma biçimi">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'with_slot'}
                className={mode === 'with_slot' ? 'is-on' : ''}
                onClick={() => setMode('with_slot')}
              >
                Dersle Başlat
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'empty'}
                className={mode === 'empty' ? 'is-on' : ''}
                onClick={() => setMode('empty')}
              >
                Boş Plan Aç
              </button>
            </div>
          </div>

          {mode === 'empty' ? (
            <div className="opm-empty-info">
              <IconCalendar size={16} />
              <span>
                Yalnızca öğrenci plan kaydı oluşturulur; dersleri, öğretmenleri ve haftalık saatleri
                sonra Öğrenci 360 ekranından ekleyebilirsiniz.
              </span>
            </div>
          ) : (
            <div className="opm-slot-fields">
              <div className="od-form-row">
                <div className="od-form-group">
                  <label htmlFor={dersId}>
                    Ders <span className="req">*</span>
                  </label>
                  <AuraSelect
                    id={dersId}
                    ariaLabel="Ders seçimi"
                    size="sm"
                    value={dersVal}
                    options={dersOptions}
                    onChange={(val) => {
                      setShowAllTeachers(false);
                      const nextChoice = filterTeachersForDers(meta?.teachers || [], val);
                      setDersVal(val);
                      if (teacherVal && !nextChoice.options.some((o) => o.value === teacherVal)) {
                        setTeacherVal('');
                      }
                    }}
                  />
                </div>
                <div className="od-form-group">
                  <label htmlFor={teacherId}>
                    Öğretmen <span className="req">*</span>
                  </label>
                  <AuraSelect
                    id={teacherId}
                    ariaLabel="Öğretmen seçimi"
                    size="sm"
                    value={teacherVal}
                    options={teacherOptions}
                    onChange={setTeacherVal}
                  />
                  {teacherChoices.hasCatalog &&
                    dersVal &&
                    teacherChoices.totalCount > teacherChoices.matchCount && (
                      <div className="od-teacher-scope-hint">
                        <span>
                          {showAllTeachers
                            ? `Tüm personel (${teacherChoices.totalCount})`
                            : `${teacherChoices.matchCount} öğretmen`}
                        </span>
                        <button
                          type="button"
                          className="od-teacher-scope-btn"
                          onClick={() => setShowAllTeachers((v) => !v)}
                        >
                          {showAllTeachers ? 'Branşı uyanlar' : 'Tümünü göster'}
                        </button>
                      </div>
                    )}
                </div>
              </div>

              <div className="od-form-group">
                <span className="opm-label">
                  Haftanın Günleri <span className="req">*</span>{' '}
                  <span className="opm-opt">(Birden fazla gün seçebilirsiniz)</span>
                </span>
                <div className="opm-day-chips" role="group" aria-label="Haftanın günleri">
                  {GUN_CHIPS.map((d) => {
                    const active = selectedDays.includes(d.value);
                    return (
                      <button
                        key={d.value}
                        type="button"
                        aria-pressed={active}
                        className={`opm-day-chip${active ? ' is-on' : ''}`}
                        onClick={() => toggleDay(d.value)}
                        title={d.full}
                      >
                        {d.short}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="opm-time-duration-row">
                <div className="od-form-group">
                  <label htmlFor={startTimeId}>Başlangıç – Bitiş Saati</label>
                  <div className="op-time-pair">
                    <QuickTimePicker
                      id={startTimeId}
                      ariaLabel="Ders başlangıç saati"
                      value={startTime}
                      onChange={handleStartTimeChange}
                    />
                    <span aria-hidden="true">–</span>
                    <QuickTimePicker
                      id={endTimeId}
                      ariaLabel="Ders bitiş saati"
                      value={endTime}
                      onChange={handleEndTimeChange}
                    />
                  </div>
                </div>

                <div className="od-form-group">
                  <span className="opm-label">Hızlı Süre</span>
                  <div className="opm-duration-chips" role="group" aria-label="Hızlı ders süresi">
                    {DURATION_PRESETS.map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        className={`opm-dur-chip${durationPreset === mins ? ' is-on' : ''}`}
                        onClick={() => applyDuration(mins)}
                      >
                        {mins} dk
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {teacherVal && (
                <div
                  className={`opm-occupancy-strip${
                    conflictBlocks.length > 0 ? ' is-warn' : occupancy.length === 0 && !loadingOccupancy ? ' is-ok' : ''
                  }`}
                >
                  <IconClock size={14} aria-hidden="true" />
                  {loadingOccupancy ? (
                    <span>{occupancyDayLabel} öğretmen programı kontrol ediliyor…</span>
                  ) : conflictBlocks.length > 0 ? (
                    <span>
                      <strong>Çakışma uyarısı ({occupancyDayLabel}):</strong>{' '}
                      {conflictBlocks
                        .map((b) => `${b.start_time.slice(0, 5)}–${b.end_time.slice(0, 5)} (${b.title})`)
                        .join(' · ')}
                    </span>
                  ) : occupancy.length > 0 ? (
                    <span>
                      <strong>{occupancyDayLabel} dolu saatler:</strong>{' '}
                      {occupancy
                        .map((b) => `${b.start_time.slice(0, 5)}–${b.end_time.slice(0, 5)}`)
                        .join(' · ')}
                    </span>
                  ) : (
                    <span>
                      <IconCheckCircle size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      {occupancyDayLabel} öğretmenin başka dersi yok — saat müsait
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Not alanı */}
        <div className="od-form-group">
          <label htmlFor={noteId}>
            Not <span className="opm-opt">(İsteğe bağlı)</span>
          </label>
          <input
            id={noteId}
            type="text"
            className="opm-note-input"
            placeholder="Örn. Burslu ek destek veya sınav hazırlık notu…"
            value={notlar}
            onChange={(e) => setNotlar(e.target.value)}
          />
        </div>
      </form>
    </AppModal>
  );
}
