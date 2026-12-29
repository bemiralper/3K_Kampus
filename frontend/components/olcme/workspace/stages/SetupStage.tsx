'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileText,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Save,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { examApi, puanAyarlariApi } from '../../api';
import { useOlcmePermissions } from '../../useOlcmePath';
import {
  BOOKLET_TYPES,
  EXAM_TYPES,
  SCHEDULE_PREFERENCES,
  defaultExamDuration,
  defaultWrongAnswerCount,
  examSupportsOptionalPhilosophy,
  optionalPhilosophyHint,
} from '../../types';
import type {
  ExamDetail,
  ExamSection,
  ExamSessionItem,
  ExamTypeValue,
  LookupItem,
  SchedulePreference,
  SessionCreateForm,
} from '../../types';
import { isManualSectionExamType } from '../../manual-sections';
import AudiencePicker from '../../roster/AudiencePicker';
import SectionsPanel from './SectionsPanel';
import { WsDatePicker, WsSegmented, WsSelect, WsSwitch } from '../controls/WsControls';
import type { StageKey } from '../hooks/useExamReadiness';
import w from '../theme.module.css';

const labelOf = (list: readonly { readonly value: string; readonly label: string }[], v: string) =>
  list.find(x => x.value === v)?.label ?? v;

const fmtDate = (d: string | null) =>
  d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }) : '—';

const fmtTime = (t: string | null) => (t ? t.slice(0, 5) : '');

function addMinutesToTime(startTime: string, minutesStr: string): string {
  const m = Number(minutesStr);
  if (!startTime || !/^\d{2}:\d{2}/.test(startTime) || !Number.isFinite(m) || m <= 0) return '';
  const [hh, mm] = startTime.slice(0, 5).split(':').map(Number);
  const total = (hh * 60 + mm + Math.round(m)) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

const errText = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

const uniqueIds = (ids: number[]) => [...new Set(ids)];

function sameIdSet(a: number[], b: number[]) {
  if (a.length !== b.length) return false;
  const sa = [...a].sort((x, y) => x - y);
  const sb = [...b].sort((x, y) => x - y);
  return sa.every((v, i) => v === sb[i]);
}

function lookupNamesList(options: LookupItem[], ids: number[]) {
  if (!ids.length) return [];
  const byId = new Map(options.map(op => [op.id, op.ad]));
  return ids.map(id => byId.get(id) ?? `#${id}`);
}

const PENALTY_OPTIONS = [
  { value: '0', label: 'Yok' },
  { value: '3', label: '3Y → 1D' },
  { value: '4', label: '4Y → 1D' },
] as const;

const BOOKLET_OPTIONS = [
  { value: 'NONE', label: 'Yok' },
  { value: 'AB', label: 'A–B' },
  { value: 'ABCD', label: 'A–D' },
] as const;

const EMPTY_SESSION: SessionCreateForm = {
  name: '',
  order: 0,
  session_date: '',
  start_time: '',
  end_time: '',
  duration_minutes: '',
  schedule_preference: 'FARKETMEZ',
  description: '',
  section_ids: [],
};

export default function SetupStage({
  exam,
  onRefresh,
  onExamUpdate,
  onSelectStage,
}: {
  exam: ExamDetail;
  onRefresh: () => void;
  onExamUpdate: (e: ExamDetail) => void;
  onSelectStage: (stage: StageKey) => void;
}) {
  const { canWrite } = useOlcmePermissions();
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [subSaving, setSubSaving] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [confirmTypeRebuild, setConfirmTypeRebuild] = useState(false);
  const [confirmPhilOff, setConfirmPhilOff] = useState(false);
  const [error, setError] = useState('');

  const [siniflar, setSiniflar] = useState<LookupItem[]>([]);
  const [sinifSeviyeleri, setSinifSeviyeleri] = useState<LookupItem[]>([]);
  const [paketler, setPaketler] = useState<LookupItem[]>([]);
  const [lookupsLoaded, setLookupsLoaded] = useState(false);
  const [kurumDefaultYear, setKurumDefaultYear] = useState(2026);
  const [managedYears, setManagedYears] = useState<number[]>([2024, 2025, 2026]);

  const [showSessionForm, setShowSessionForm] = useState(false);
  const [sessionForm, setSessionForm] = useState<SessionCreateForm>({ ...EMPTY_SESSION });
  const [sessionErr, setSessionErr] = useState('');

  const isAyt = exam.exam_type === 'YKS_AYT';
  const sessions = exam.exam_sessions ?? [];

  useEffect(() => {
    puanAyarlariApi
      .get()
      .then(d => {
        setKurumDefaultYear(d.default_puan_yili);
        setManagedYears(d.managed_years);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    Promise.all([
      examApi.siniflar().catch(() => [] as LookupItem[]),
      examApi.sinifSeviyeleri().catch(() => [] as LookupItem[]),
      examApi.denemePaketleri().catch(() => [] as LookupItem[]),
    ]).then(([sf, sv, pk]) => {
      setSiniflar(Array.isArray(sf) ? sf : []);
      setSinifSeviyeleri(Array.isArray(sv) ? sv : []);
      setPaketler(Array.isArray(pk) ? pk : []);
      setLookupsLoaded(true);
    });
  }, []);

  const buildForm = () => ({
    name: exam.name,
    exam_type: exam.exam_type,
    description: exam.description || '',
    duration_minutes: exam.duration_minutes?.toString() || '',
    wrong_answer_count: exam.wrong_answer_count?.toString() || defaultWrongAnswerCount(exam.exam_type),
    per_section_penalty: exam.per_section_penalty,
    booklet_type: exam.booklet_type,
    booklet_auto_detect: exam.booklet_auto_detect,
    puan_yili: exam.puan_yili ?? ('' as number | ''),
    sinif_ids: exam.sinif_ids ?? [],
    sinif_seviyesi_ids: exam.sinif_seviyesi_ids ?? [],
    deneme_paketi_ids: exam.deneme_paketi_ids ?? [],
  });
  const [ef, setEditForm] = useState(buildForm);
  const setEf = (patch: Partial<typeof ef>) => setEditForm(prev => ({ ...prev, ...patch }));
  const typeLocked = exam.is_locked || exam.status === 'RESULTS_UPLOADED' || (exam.answer_count ?? 0) > 0;

  const toggleAudience = (key: 'sinif_ids' | 'sinif_seviyesi_ids' | 'deneme_paketi_ids', id: number) => {
    setEditForm(prev => ({
      ...prev,
      [key]: prev[key].includes(id) ? prev[key].filter(x => x !== id) : [...prev[key], id],
    }));
  };

  /* Düzenleme modunda canlı kitle sayacı */
  const audReq = useRef(0);
  const [audCount, setAudCount] = useState<number | null>(null);
  const [audLoading, setAudLoading] = useState(false);
  const hasAud = ef.sinif_ids.length + ef.sinif_seviyesi_ids.length + ef.deneme_paketi_ids.length > 0;

  useEffect(() => {
    if (!editing) return;
    const req = ++audReq.current;
    if (!hasAud) {
      setAudCount(0);
      setAudLoading(false);
      return;
    }
    setAudLoading(true);
    const t = window.setTimeout(() => {
      examApi
        .previewParticipants({
          sinif_ids: ef.sinif_ids,
          sinif_seviyesi_ids: ef.sinif_seviyesi_ids,
          deneme_paketi_ids: ef.deneme_paketi_ids,
        })
        .then(data => { if (req === audReq.current) setAudCount(data.count); })
        .catch(() => { if (req === audReq.current) setAudCount(null); })
        .finally(() => { if (req === audReq.current) setAudLoading(false); });
    }, 200);
    return () => window.clearTimeout(t);
  }, [editing, hasAud, ef.sinif_ids, ef.sinif_seviyesi_ids, ef.deneme_paketi_ids]);

  const handleExamTypeChange = (next: ExamTypeValue) => {
    const patch: Partial<typeof ef> = { exam_type: next };
    if (ef.wrong_answer_count === defaultWrongAnswerCount(ef.exam_type)) {
      patch.wrong_answer_count = defaultWrongAnswerCount(next);
    }
    if (ef.duration_minutes === String(defaultExamDuration(ef.exam_type))) {
      patch.duration_minutes = String(defaultExamDuration(next));
    }
    setConfirmTypeRebuild(false);
    setEf(patch);
  };

  const commitSave = async () => {
    setSaving(true);
    setError('');
    setConfirmTypeRebuild(false);
    try {
      const audChanged =
        !sameIdSet(ef.sinif_ids, exam.sinif_ids ?? []) ||
        !sameIdSet(ef.sinif_seviyesi_ids, exam.sinif_seviyesi_ids ?? []) ||
        !sameIdSet(ef.deneme_paketi_ids, exam.deneme_paketi_ids ?? []);
      await examApi.update(exam.id, {
        name: ef.name.trim(),
        exam_type: ef.exam_type,
        description: ef.description,
        duration_minutes: ef.duration_minutes ? Number(ef.duration_minutes) : null,
        wrong_answer_count: Number(ef.wrong_answer_count),
        per_section_penalty: ef.per_section_penalty,
        booklet_type: ef.booklet_type,
        booklet_auto_detect: ef.booklet_auto_detect,
        puan_yili: ef.puan_yili === '' ? null : Number(ef.puan_yili),
        sinif_ids: ef.sinif_ids,
        deneme_paketi: ef.deneme_paketi_ids[0] ?? null,
        ...(audChanged ? {
          sinif_seviyesi_ids: ef.sinif_seviyesi_ids,
          deneme_paketi_ids: ef.deneme_paketi_ids,
        } : {}),
      } as Partial<ExamDetail>);
      setEditing(false);
      onRefresh();
    } catch (err) {
      setError(errText(err, 'Değişiklikler kaydedilemedi.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = () => {
    if (!ef.name.trim()) {
      setError('Sınav adı boş olamaz.');
      return;
    }
    const typeChanged = ef.exam_type !== exam.exam_type;
    const rebuilds = typeChanged && !isManualSectionExamType(ef.exam_type);
    if (rebuilds && ((exam.section_count ?? 0) > 0 || exam.status === 'ANSWER_KEY_READY') && !confirmTypeRebuild) {
      setConfirmTypeRebuild(true);
      return;
    }
    void commitSave();
  };

  const handleOptionalPhil = async (include: boolean) => {
    if (!include && !confirmPhilOff) {
      setConfirmPhilOff(true);
      return;
    }
    setConfirmPhilOff(false);
    setError('');
    try {
      onExamUpdate(await examApi.setOptionalPhilosophy(exam.id, include));
    } catch (err) {
      setError(errText(err, 'Felsefe (Seçmeli) tercihi kaydedilemedi.'));
    }
  };

  const handleAddSession = async () => {
    if (!sessionForm.name.trim()) {
      setSessionErr('Oturum adı zorunludur.');
      return;
    }
    if (sessionForm.start_time && sessionForm.end_time && sessionForm.end_time <= sessionForm.start_time) {
      setSessionErr('Bitiş saati başlangıçtan sonra olmalıdır.');
      return;
    }
    setSessionErr('');
    try {
      await examApi.addSession(exam.id, sessionForm);
      setShowSessionForm(false);
      setSessionForm({ ...EMPTY_SESSION });
      onRefresh();
    } catch (err) {
      setSessionErr(errText(err, 'Oturum eklenemedi.'));
    }
  };

  const handleRemoveSession = async (sid: number) => {
    setError('');
    try {
      await examApi.removeSession(exam.id, sid);
      onRefresh();
    } catch (err) {
      setError(errText(err, 'Oturum kaldırılamadı.'));
    }
  };

  const handleUpdateSession = async (sid: number, data: Record<string, unknown>) => {
    setError('');
    try {
      await examApi.updateSession(exam.id, sid, data);
      onRefresh();
      return true;
    } catch (err) {
      setError(errText(err, 'Oturum güncellenemedi.'));
      return false;
    }
  };

  const handleEnsureSub = async () => {
    setSubSaving(true);
    setError('');
    try {
      onExamUpdate((await examApi.ensureSubSections(exam.id)).data);
    } catch (err) {
      setError(errText(err, 'Alt dersler eklenemedi.'));
    } finally {
      setSubSaving(false);
    }
  };

  const hasSubSections = (exam.sections || []).some(sec => sec.is_sub_section);
  const hasMainSections = (exam.sections || []).some(sec => !sec.is_sub_section);
  const showEnsureSubBtn = hasMainSections && !hasSubSections;

  const seviyeList = lookupsLoaded ? lookupNamesList(sinifSeviyeleri, exam.sinif_seviyesi_ids ?? []) : [];
  const sinifList = lookupsLoaded ? lookupNamesList(siniflar, exam.sinif_ids ?? []) : [];
  const paketList = lookupsLoaded
    ? lookupNamesList(
        paketler,
        uniqueIds([...(exam.deneme_paketi_ids ?? []), exam.deneme_paketi].filter((x): x is number => x != null)),
      )
    : [];

  const yearOptions = [
    { value: '', label: `Kurum varsayılanı (${kurumDefaultYear})` },
    ...managedYears.map(y => ({ value: String(y), label: `${y} YKS` })),
  ];
  const examTypeOptions = EXAM_TYPES.map(t => ({ value: t.value, label: t.label }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && (
        <div className={`${w.toast} mobile-above-nav`} role="alert">
          <AlertTriangle size={16} />
          <span style={{ flex: 1 }}>{error}</span>
          <button
            type="button"
            onClick={() => setError('')}
            aria-label="Kapat"
            style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', display: 'inline-flex' }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* ── 2 Sütunlu Bento: Sınav Yapısı & Oturumlar ───────────────────── */}
      <div className={w.grid2}>
        <section className={w.card}>
          <div className={w.cardHead}>
            <div className={w.cardTitleGroup}>
              <span className={w.cardIcon}><SlidersHorizontal size={16} /></span>
              <div>
                <h2 className={w.cardTitle}>Sınav Yapısı &amp; Puanlama</h2>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {!editing ? (
                <button
                  type="button"
                  className={`${w.btnPrimary} ${w.btnSm}`}
                  disabled={!canWrite}
                  title={!canWrite ? 'Salt okunur yetki — düzenleme yapılamaz.' : undefined}
                  onClick={() => {
                    if (!canWrite) return;
                    setEditForm(buildForm());
                    setConfirmTypeRebuild(false);
                    setError('');
                    setEditing(true);
                  }}
                >
                  <Pencil size={13} />
                  Düzenle
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className={`${w.btn} ${w.btnSm}`}
                    disabled={saving}
                    onClick={() => {
                      setEditing(false);
                      setConfirmTypeRebuild(false);
                      setError('');
                    }}
                  >
                    İptal
                  </button>
                  <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} disabled={saving} onClick={handleSave}>
                    <Save size={13} />
                    {saving ? 'Kaydediliyor…' : 'Kaydet'}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className={w.cardBody}>
            {!editing ? (
              <>
                <div className={w.kvList}>
                  <div className={w.kvRow}>
                    <span className={w.kvLabel}>Sınav türü</span>
                    <span className={w.kvVal}>{labelOf(EXAM_TYPES, exam.exam_type)}</span>
                  </div>
                  <div className={w.kvRow}>
                    <span className={w.kvLabel}>Süre</span>
                    <span className={w.kvVal}>{exam.duration_minutes ? `${exam.duration_minutes} dk` : '—'}</span>
                  </div>
                  <div className={w.kvRow}>
                    <span className={w.kvLabel}>Kitapçık</span>
                    <span className={w.kvVal}>{labelOf(BOOKLET_TYPES, exam.booklet_type)}</span>
                  </div>
                  <div className={w.kvRow}>
                    <span className={w.kvLabel}>Yanlış düzeltme</span>
                    <span className={w.kvVal}>
                      {exam.wrong_answer_count === 0 ? 'Ceza yok' : `${exam.wrong_answer_count} yanlış → 1 doğru`}
                    </span>
                  </div>
                  <div className={w.kvRow}>
                    <span className={w.kvLabel}>Puan yılı</span>
                    <span className={w.kvVal}>
                      {exam.puan_yili ? `${exam.puan_yili} YKS` : `Kurum varsayılanı (${kurumDefaultYear})`}
                    </span>
                  </div>
                </div>

                {examSupportsOptionalPhilosophy(exam.exam_type) && (
                  <div className={w.softBoxBlue}>
                    <WsSwitch
                      checked={exam.include_optional_philosophy !== false}
                      onChange={handleOptionalPhil}
                      disabled={exam.is_locked || !canWrite}
                      label="Felsefe (Seçmeli)"
                      hint={optionalPhilosophyHint(exam.exam_type)}
                    />
                    {confirmPhilOff && (
                      <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <span className={w.hintWarn}>Seçmeli Felsefe soruları kaldırılsın mı?</span>
                        <div className={w.confirmBar}>
                          <button type="button" className={w.confirmYes} onClick={() => handleOptionalPhil(false)}>
                            Kaldır
                          </button>
                          <button type="button" className={w.confirmNo} onClick={() => setConfirmPhilOff(false)}>
                            Vazgeç
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {exam.description && (
                  <div className={w.softBox} style={{ fontSize: 12.5, lineHeight: 1.55, color: 'var(--ws-muted)', whiteSpace: 'pre-wrap' }}>
                    {exam.description}
                  </div>
                )}
              </>
            ) : (
              <div className={w.formGrid}>
                <div className={`${w.field} ${w.fieldFull}`}>
                  <label className={w.label} htmlFor={`${uid}-exam-name`}>Sınav adı</label>
                  <input id={`${uid}-exam-name`} className={w.input} value={ef.name} onChange={e => setEf({ name: e.target.value })} />
                </div>

                <div className={`${w.field} ${w.fieldFull}`}>
                  <span className={w.label}>Sınav türü</span>
                  <WsSelect
                    ariaLabel="Sınav türü"
                    value={ef.exam_type}
                    options={examTypeOptions}
                    disabled={typeLocked}
                    onChange={v => handleExamTypeChange(v as ExamTypeValue)}
                  />
                  {typeLocked ? (
                    <p className={w.hint}>
                      {exam.is_locked ? 'Kilitli sınavın türü değiştirilemez.' : 'Sonuç yüklenmiş sınavın türü değiştirilemez.'}
                    </p>
                  ) : ef.exam_type !== exam.exam_type && !isManualSectionExamType(ef.exam_type) ? (
                    <p className={w.hintWarn}>Tür değişirse bölümler yeniden kurulur ve cevap anahtarı sıfırlanır.</p>
                  ) : null}
                </div>

                <div className={w.field}>
                  <label className={w.label} htmlFor={`${uid}-exam-duration`}>Süre (dk)</label>
                  <input
                    id={`${uid}-exam-duration`}
                    type="number"
                    min={1}
                    className={w.input}
                    value={ef.duration_minutes}
                    onChange={e => setEf({ duration_minutes: e.target.value })}
                  />
                </div>

                <div className={w.field}>
                  <span className={w.label}>Puan yılı</span>
                  <WsSelect
                    ariaLabel="Puan yılı"
                    value={ef.puan_yili === '' ? '' : String(ef.puan_yili)}
                    options={yearOptions}
                    onChange={v => setEf({ puan_yili: v === '' ? '' : Number(v) })}
                  />
                </div>

                <div className={w.field}>
                  <span className={w.label}>Kitapçık</span>
                  <WsSegmented
                    ariaLabel="Kitapçık türü"
                    value={ef.booklet_type}
                    options={BOOKLET_OPTIONS}
                    onChange={v => setEf({ booklet_type: v })}
                  />
                </div>

                <div className={w.field}>
                  <span className={w.label}>Yanlış düzeltme</span>
                  <WsSegmented
                    ariaLabel="Yanlış düzeltme"
                    value={PENALTY_OPTIONS.some(op => op.value === ef.wrong_answer_count) ? ef.wrong_answer_count : '4'}
                    options={PENALTY_OPTIONS}
                    disabled={exam.is_locked}
                    onChange={v => setEf({ wrong_answer_count: v })}
                  />
                </div>

                <div className={`${w.field} ${w.fieldFull}`}>
                  <label className={w.label} htmlFor={`${uid}-exam-desc`}>Açıklama</label>
                  <textarea
                    id={`${uid}-exam-desc`}
                    className={w.textarea}
                    value={ef.description}
                    placeholder="İsteğe bağlı sınav notu…"
                    onChange={e => setEf({ description: e.target.value })}
                  />
                </div>

                {examSupportsOptionalPhilosophy(ef.exam_type) && (
                  <div className={`${w.field} ${w.fieldFull}`}>
                    <div className={w.softBoxBlue} style={{ marginTop: 0 }}>
                      <WsSwitch
                        checked={exam.include_optional_philosophy !== false}
                        onChange={handleOptionalPhil}
                        disabled={exam.is_locked || !canWrite}
                        label="Felsefe (Seçmeli) dahil"
                        hint={optionalPhilosophyHint(ef.exam_type)}
                      />
                    </div>
                  </div>
                )}

                <div className={`${w.field} ${w.fieldFull}`}>
                  <button type="button" className={w.advToggle} onClick={() => setShowAdvanced(v => !v)}>
                    <ChevronDown
                      size={14}
                      style={{ transform: showAdvanced ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }}
                    />
                    Gelişmiş puanlama ayarları
                  </button>
                  {showAdvanced && (
                    <div className={w.softBox} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <WsSwitch
                        checked={ef.per_section_penalty}
                        onChange={v => setEf({ per_section_penalty: v })}
                        disabled={exam.is_locked}
                        label="Bölüm bazlı ceza"
                        hint="Yanlış düzeltmesi her ders bölümünde ayrı uygulanır."
                      />
                      <WsSwitch
                        checked={ef.booklet_auto_detect}
                        onChange={v => setEf({ booklet_auto_detect: v })}
                        label="Kitapçık otomatik tespit"
                        hint="Optik formdan kitapçık türünü otomatik algılar."
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Oturumlar Kartı */}
        <section className={w.card}>
          <div className={w.cardHead}>
            <div className={w.cardTitleGroup}>
              <span className={w.cardIcon}><CalendarClock size={16} /></span>
              <div>
                <h2 className={w.cardTitle}>Oturumlar ({sessions.length})</h2>
              </div>
            </div>
            <button
              type="button"
              className={showSessionForm ? `${w.btn} ${w.btnSm}` : `${w.btnPrimary} ${w.btnSm}`}
              disabled={!canWrite || exam.is_locked}
              title={!canWrite ? 'Salt okunur yetki — oturum eklenemez.' : exam.is_locked ? 'Kilitli sınava oturum eklenemez.' : undefined}
              onClick={() => {
                setShowSessionForm(v => !v);
                setSessionErr('');
              }}
            >
              {showSessionForm ? <X size={13} /> : <Plus size={13} />}
              {showSessionForm ? 'Vazgeç' : 'Oturum ekle'}
            </button>
          </div>

          <div className={w.cardBody}>
            {showSessionForm && (
              <div className={w.softBoxBlue} style={{ marginTop: 0, marginBottom: 12 }}>
                {sessionErr && <p className={w.errInline} role="alert">{sessionErr}</p>}
                <div className={w.formGrid}>
                  <div className={w.field}>
                    <label className={w.label} htmlFor={`${uid}-new-sess-name`}>Oturum adı</label>
                    <input
                      id={`${uid}-new-sess-name`}
                      className={w.input}
                      value={sessionForm.name}
                      placeholder="1. Oturum"
                      onChange={e => setSessionForm(p => ({ ...p, name: e.target.value }))}
                    />
                  </div>
                  <div className={w.field}>
                    <span className={w.label}>Tarih</span>
                    <WsDatePicker
                      ariaLabel="Oturum tarihi"
                      value={sessionForm.session_date}
                      onChange={v => setSessionForm(p => ({ ...p, session_date: v }))}
                    />
                  </div>
                  <div className={w.field}>
                    <label className={w.label} htmlFor={`${uid}-new-sess-start`}>Başlangıç</label>
                    <input
                      id={`${uid}-new-sess-start`}
                      type="time"
                      className={w.input}
                      value={sessionForm.start_time}
                      onChange={e => {
                        const start = e.target.value;
                        const auto = addMinutesToTime(start, sessionForm.duration_minutes);
                        setSessionForm(p => ({ ...p, start_time: start, end_time: auto || p.end_time }));
                      }}
                    />
                  </div>
                  <div className={w.field}>
                    <label className={w.label} htmlFor={`${uid}-new-sess-dur`}>Süre (dk)</label>
                    <input
                      id={`${uid}-new-sess-dur`}
                      type="number"
                      min={1}
                      className={w.input}
                      placeholder="75"
                      value={sessionForm.duration_minutes}
                      onChange={e => {
                        const dur = e.target.value;
                        const auto = addMinutesToTime(sessionForm.start_time, dur);
                        setSessionForm(p => ({ ...p, duration_minutes: dur, end_time: auto || p.end_time }));
                      }}
                    />
                  </div>
                  <div className={w.field}>
                    <label className={w.label} htmlFor={`${uid}-new-sess-end`}>Bitiş (otomatik)</label>
                    <input
                      id={`${uid}-new-sess-end`}
                      type="time"
                      className={w.input}
                      value={sessionForm.end_time}
                      onChange={e => setSessionForm(p => ({ ...p, end_time: e.target.value }))}
                    />
                  </div>
                  <div className={w.field}>
                    <span className={w.label}>Gün tercihi</span>
                    <WsSegmented
                      ariaLabel="Gün tercihi"
                      value={sessionForm.schedule_preference}
                      options={SCHEDULE_PREFERENCES}
                      onChange={v => setSessionForm(p => ({ ...p, schedule_preference: v as SchedulePreference }))}
                    />
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                  <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={() => setShowSessionForm(false)}>İptal</button>
                  <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} onClick={handleAddSession}>
                    <Plus size={13} />
                    Ekle
                  </button>
                </div>
              </div>
            )}

            {sessions.length === 0 && !showSessionForm ? (
              <div className={w.emptyBox}>
                Henüz oturum tanımlı değil. Yukarıdan tarih ve saat ekleyebilirsiniz.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {sessions.map((sess, idx) => (
                  <SessionItemCard
                    key={sess.id}
                    session={sess}
                    index={idx}
                    disabled={!canWrite || exam.is_locked}
                    onRemove={handleRemoveSession}
                    onUpdate={handleUpdateSession}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* ── Hedef Kitle (Kimler Girecek) ─────────────────────────────────── */}
      <section className={w.card}>
        <div className={w.cardHead}>
          <div className={w.cardTitleGroup}>
            <span className={w.cardIcon}><Users size={16} /></span>
            <div>
              <h2 className={w.cardTitle}>Hedef Kitle</h2>
              <span className={w.cardSub}>Kayıtlı katılımcı: {exam.participant_count ?? 0} öğrenci</span>
            </div>
          </div>
          {!editing && (
            <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={() => onSelectStage('katilim')}>
              Katılım aşamasına git
              <ArrowRight size={13} />
            </button>
          )}
        </div>
        <div className={w.cardBody}>
          {!editing ? (
            <div className={w.audGrid}>
              <div className={w.audBox}>
                <div className={w.audTitle}>Sınıf seviyeleri</div>
                <div className={w.chipList}>
                  {!lookupsLoaded && (exam.sinif_seviyesi_ids ?? []).length > 0
                    ? <span className={w.hint}>Yükleniyor…</span>
                    : seviyeList.length > 0
                      ? seviyeList.map(x => <span key={x} className={`${w.chip} ${w.chipBlue}`}>{x}</span>)
                      : <span className={w.hint}>Seçilmedi</span>}
                </div>
              </div>
              <div className={w.audBox}>
                <div className={w.audTitle}>Sınıflar</div>
                <div className={w.chipList}>
                  {!lookupsLoaded && (exam.sinif_ids ?? []).length > 0
                    ? <span className={w.hint}>Yükleniyor…</span>
                    : sinifList.length > 0
                      ? sinifList.map(x => <span key={x} className={`${w.chip} ${w.chipBlue}`}>{x}</span>)
                      : <span className={w.hint}>{exam.sinif_display || 'Seçilmedi'}</span>}
                </div>
              </div>
              <div className={w.audBox}>
                <div className={w.audTitle}>Deneme paketleri</div>
                <div className={w.chipList}>
                  {!lookupsLoaded && ((exam.deneme_paketi_ids ?? []).length > 0 || exam.deneme_paketi != null)
                    ? <span className={w.hint}>Yükleniyor…</span>
                    : paketList.length > 0
                      ? paketList.map(x => <span key={x} className={`${w.chip} ${w.chipBlue}`}>{x}</span>)
                      : <span className={w.hint}>Seçilmedi</span>}
                </div>
              </div>
            </div>
          ) : (
            <AudiencePicker
              sinifSeviyeleri={sinifSeviyeleri}
              siniflar={siniflar}
              denemePaketleri={paketler}
              sinifSeviyesiIds={ef.sinif_seviyesi_ids}
              sinifIds={ef.sinif_ids}
              denemePaketiIds={ef.deneme_paketi_ids}
              onToggleSeviye={id => toggleAudience('sinif_seviyesi_ids', id)}
              onToggleSinif={id => toggleAudience('sinif_ids', id)}
              onTogglePaket={id => toggleAudience('deneme_paketi_ids', id)}
              examType={ef.exam_type}
              totalCount={audCount ?? 0}
              previewLoading={audLoading}
              onClearAll={() => setEf({ sinif_seviyesi_ids: [], sinif_ids: [], deneme_paketi_ids: [] })}
              onApplyPreset={(seviyeIds, paketIds = [], sinifIds = []) =>
                setEf({ sinif_seviyesi_ids: seviyeIds, deneme_paketi_ids: paketIds, sinif_ids: sinifIds })
              }
            />
          )}
        </div>
      </section>

      {/* ── TYT-AYT Bağlantısı (Yalnız AYT) ──────────────────────────────── */}
      {isAyt && <TytLinkBox exam={exam} canWrite={canWrite} onExamUpdate={onExamUpdate} />}

      {/* ── Bölümler & Ders Yapısı (Katlanır) ────────────────────────────── */}
      <SectionsPanel exam={exam} onExamUpdate={onExamUpdate} />
      {showEnsureSubBtn && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: -8 }}>
          <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} onClick={handleEnsureSub} disabled={subSaving || !canWrite || exam.is_locked}>
            {subSaving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            {subSaving ? 'Ekleniyor…' : 'Alt dersleri ekle'}
          </button>
        </div>
      )}

      {editing && (
        <div className={w.stickyBar} role="region" aria-label="Düzenleme eylemleri">
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            {confirmTypeRebuild
              ? 'Sınav türü değişecek: bölümler yeniden kurulur ve cevap anahtarı sıfırlanır. Emin misiniz?'
              : 'Düzenleme modu açık — değişikliklerinizi kaydetmeyi unutmayın.'}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={`${w.btn} ${w.btnSm}`}
              disabled={saving}
              onClick={() => {
                if (confirmTypeRebuild) setConfirmTypeRebuild(false);
                else {
                  setEditing(false);
                  setError('');
                }
              }}
            >
              İptal
            </button>
            <button
              type="button"
              className={`${w.btnPrimary} ${w.btnSm}`}
              disabled={saving}
              onClick={confirmTypeRebuild ? commitSave : handleSave}
            >
              <Save size={13} />
              {saving ? 'Kaydediliyor…' : confirmTypeRebuild ? 'Onayla ve Kaydet' : 'Kaydet'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Oturum Kartı ──────────────────────────────────────────────────────── */

function SessionItemCard({
  session,
  index,
  disabled = false,
  onRemove,
  onUpdate,
}: {
  session: ExamSessionItem;
  index: number;
  disabled?: boolean;
  onRemove: (id: number) => void;
  onUpdate: (id: number, data: Record<string, unknown>) => Promise<boolean>;
}) {
  const sessUid = useId();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [err, setErr] = useState('');
  const [form, setForm] = useState({
    name: session.name,
    session_date: session.session_date || '',
    start_time: session.start_time || '',
    end_time: session.end_time || '',
    duration_minutes: session.duration_minutes?.toString() || '',
    schedule_preference: session.schedule_preference || 'FARKETMEZ',
  });

  const saveEdit = async () => {
    if (!form.name.trim()) {
      setErr('Oturum adı zorunludur.');
      return;
    }
    if (form.start_time && form.end_time && form.end_time <= form.start_time) {
      setErr('Bitiş saati başlangıçtan sonra olmalıdır.');
      return;
    }
    setErr('');
    setSaving(true);
    const ok = await onUpdate(session.id, {
      name: form.name.trim(),
      session_date: form.session_date || null,
      start_time: form.start_time || null,
      end_time: form.end_time || null,
      duration_minutes: form.duration_minutes ? Number(form.duration_minutes) : null,
      schedule_preference: form.schedule_preference,
    });
    setSaving(false);
    if (ok) setEditing(false);
  };

  if (editing) {
    return (
      <div className={w.softBoxBlue} style={{ marginTop: 0 }}>
        {err && <p className={w.errInline} role="alert">{err}</p>}
        <div className={w.formGrid}>
          <div className={w.field}>
            <label className={w.label} htmlFor={`${sessUid}-name`}>Oturum adı</label>
            <input id={`${sessUid}-name`} className={w.input} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} />
          </div>
          <div className={w.field}>
            <span className={w.label}>Tarih</span>
            <WsDatePicker ariaLabel="Oturum tarihi" value={form.session_date} onChange={v => setForm(p => ({ ...p, session_date: v }))} />
          </div>
          <div className={w.field}>
            <label className={w.label} htmlFor={`${sessUid}-start`}>Başlangıç</label>
            <input
              id={`${sessUid}-start`}
              type="time"
              className={w.input}
              value={form.start_time}
              onChange={e => {
                const start = e.target.value;
                const auto = addMinutesToTime(start, form.duration_minutes);
                setForm(p => ({ ...p, start_time: start, end_time: auto || p.end_time }));
              }}
            />
          </div>
          <div className={w.field}>
            <label className={w.label} htmlFor={`${sessUid}-dur`}>Süre (dk)</label>
            <input
              id={`${sessUid}-dur`}
              type="number"
              min={1}
              className={w.input}
              value={form.duration_minutes}
              onChange={e => {
                const dur = e.target.value;
                const auto = addMinutesToTime(form.start_time, dur);
                setForm(p => ({ ...p, duration_minutes: dur, end_time: auto || p.end_time }));
              }}
            />
          </div>
          <div className={w.field}>
            <label className={w.label} htmlFor={`${sessUid}-end`}>Bitiş (otomatik)</label>
            <input id={`${sessUid}-end`} type="time" className={w.input} value={form.end_time} onChange={e => setForm(p => ({ ...p, end_time: e.target.value }))} />
          </div>
          <div className={w.field}>
            <span className={w.label}>Gün tercihi</span>
            <WsSegmented
              ariaLabel="Gün tercihi"
              value={form.schedule_preference}
              options={SCHEDULE_PREFERENCES}
              onChange={v => setForm(p => ({ ...p, schedule_preference: v as SchedulePreference }))}
            />
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <button type="button" className={`${w.btn} ${w.btnSm}`} disabled={saving} onClick={() => setEditing(false)}>İptal</button>
          <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} disabled={saving} onClick={saveEdit}>
            {saving ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={w.sessionCard}>
      <div className={w.sessionHead}>
        <div style={{ display: 'flex', gap: 11, minWidth: 0, alignItems: 'flex-start' }}>
          <span className={w.sessionNum}>{index + 1}</span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700 }}>{session.name}</div>
            <div className={w.chipList} style={{ marginTop: 6 }}>
              <span className={w.chip}>
                <Calendar size={11} />
                {session.session_date ? fmtDate(session.session_date) : 'Tarihsiz'}
              </span>
              {session.start_time && (
                <span className={w.chip}>
                  <Clock size={11} />
                  {fmtTime(session.start_time)}
                  {session.end_time ? ` – ${fmtTime(session.end_time)}` : ''}
                </span>
              )}
              {session.duration_minutes ? <span className={w.chip}>{session.duration_minutes} dk</span> : null}
              {session.schedule_preference && session.schedule_preference !== 'FARKETMEZ' && (
                <span className={`${w.chip} ${session.schedule_preference === 'HAFTA_ICI' ? w.chipBlue : w.chipWarn}`}>
                  {session.schedule_preference_display}
                </span>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {confirmDel ? (
            <div className={w.confirmBar}>
              <button type="button" className={w.confirmYes} onClick={() => { setConfirmDel(false); onRemove(session.id); }}>
                Sil
              </button>
              <button type="button" className={w.confirmNo} onClick={() => setConfirmDel(false)}>
                İptal
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className={`${w.btn} ${w.btnSm}`}
                disabled={disabled}
                onClick={() => {
                  setForm({
                    name: session.name,
                    session_date: session.session_date || '',
                    start_time: session.start_time || '',
                    end_time: session.end_time || '',
                    duration_minutes: session.duration_minutes?.toString() || '',
                    schedule_preference: session.schedule_preference || 'FARKETMEZ',
                  });
                  setErr('');
                  setEditing(true);
                }}
              >
                <Pencil size={12} />
                Düzenle
              </button>
              <button
                type="button"
                className={w.btnGhostIcon}
                disabled={disabled}
                aria-label={`${session.name} oturumunu kaldır`}
                onClick={() => setConfirmDel(true)}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
        </div>
      </div>

      {session.sections_detail && session.sections_detail.length > 0 && (
        <div className={w.chipList} style={{ paddingTop: 6, borderTop: '1px solid var(--ws-border)' }}>
          {session.sections_detail.map((sec: ExamSection) => (
            <span key={sec.id} className={`${w.chip} ${w.chipBlue}`}>{sec.name}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── TYT-AYT Bağlantı Kartı ────────────────────────────────────────────── */

function TytLinkBox({
  exam,
  canWrite,
  onExamUpdate,
}: {
  exam: ExamDetail;
  canWrite: boolean;
  onExamUpdate: (e: ExamDetail) => void;
}) {
  const [tytExams, setTytExams] = useState<
    { id: number; name: string; exam_date: string | null; status: string; already_linked: boolean }[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let cancel = false;
    setLoading(true);
    examApi
      .tytExams()
      .then(d => { if (!cancel) setTytExams(d); })
      .catch(e => { if (!cancel) setErr(errText(e, 'TYT sınav listesi yüklenemedi.')); })
      .finally(() => { if (!cancel) setLoading(false); });
    return () => { cancel = true; };
  }, [exam.id]);

  const link = async (tytId: number | null) => {
    setBusy(true);
    setErr('');
    try {
      onExamUpdate((await examApi.linkTyt(exam.id, tytId)).data);
      setOpen(false);
      setConfirmUnlink(false);
    } catch (e) {
      setErr(errText(e, tytId ? 'TYT sınavı bağlanamadı.' : 'Bağlantı kaldırılamadı.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={w.card}>
      <div className={w.cardHead}>
        <div className={w.cardTitleGroup}>
          <span className={w.cardIcon}><Link2 size={16} /></span>
          <div>
            <h2 className={w.cardTitle}>TYT–AYT Bağlantısı</h2>
            <span className={w.cardSub}>AYT puan hesabına dahil edilecek TYT sınavı</span>
          </div>
        </div>
      </div>

      <div className={w.cardBody}>
        {err && <p className={w.errInline} role="alert">{err}</p>}

        {exam.linked_tyt_exam ? (
          <div className={w.bannerOk}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <CheckCircle2 size={19} />
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>Bağlı TYT: {exam.linked_tyt_exam_name}</div>
                <div style={{ fontSize: 12, opacity: 0.85 }}>AYT puanları bu TYT netleriyle hesaplanır.</div>
              </div>
            </div>
            {confirmUnlink ? (
              <div className={w.confirmBar}>
                <button type="button" className={w.confirmYes} disabled={busy} onClick={() => link(null)}>Kaldır</button>
                <button type="button" className={w.confirmNo} disabled={busy} onClick={() => setConfirmUnlink(false)}>İptal</button>
              </div>
            ) : (
              <button type="button" className={`${w.btn} ${w.btnSm}`} disabled={busy || !canWrite || exam.is_locked} onClick={() => setConfirmUnlink(true)}>
                <X size={13} />
                Bağlantıyı kaldır
              </button>
            )}
          </div>
        ) : (
          <>
            <div className={w.bannerWarn}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <AlertTriangle size={19} />
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 700 }}>TYT bağlantısı yok</div>
                  <div style={{ fontSize: 12, opacity: 0.85 }}>Puan hesaplaması şimdilik yalnız AYT netleriyle yapılır.</div>
                </div>
              </div>
              <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} disabled={!canWrite || exam.is_locked} onClick={() => setOpen(v => !v)}>
                {open ? <X size={13} /> : <Link2 size={13} />}
                {open ? 'Kapat' : 'TYT sınavı bağla'}
              </button>
            </div>

            {open && (
              <div className={w.tytList}>
                {loading ? (
                  <div style={{ padding: 20, textAlign: 'center', fontSize: 13, color: 'var(--ws-muted)' }}>Yükleniyor…</div>
                ) : tytExams.length === 0 ? (
                  <div style={{ padding: 20, textAlign: 'center', fontSize: 13, color: 'var(--ws-muted)' }}>
                    Bu kurum/eğitim yılında sonuç yüklenmiş TYT sınavı bulunamadı.
                  </div>
                ) : (
                  tytExams.map(tyt => (
                    <div key={tyt.id} className={w.tytRow} style={tyt.already_linked ? { opacity: 0.6 } : undefined}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <FileText size={13} />
                          {tyt.name}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ws-muted)', marginTop: 2 }}>
                          {tyt.exam_date ? fmtDate(tyt.exam_date) : 'Tarihsiz'}
                          {tyt.already_linked ? ' · Başka AYT’ye bağlı' : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`${w.btnPrimary} ${w.btnSm}`}
                        disabled={busy || tyt.already_linked}
                        onClick={() => link(tyt.id)}
                      >
                        <Link2 size={12} />
                        Bağla
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
