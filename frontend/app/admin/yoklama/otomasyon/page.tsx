'use client';

import Link from 'next/link';
import { ArrowLeft, Bell, BellRing, CalendarDays, Clock, MessageCircle, Plus, Save, Trash2, TriangleAlert, UserRound } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import AppDatePicker from '@/components/ui/AppDatePicker';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import UnsavedChangesModal from '@/components/UnsavedChangesModal';
import TimeStepper from '@/components/attendance/TimeStepper';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { apiFetch } from '@/lib/api';
import { useKurum } from '@/lib/contexts/KurumContext';
import styles from '@/components/attendance/AttendanceAutomation.module.css';
import local from './otomasyon.module.css';

type Audience = 'manager' | 'coach' | 'parent';
type Kind = 'daily' | 'weekly' | 'monthly';
type MonthDay = number | 'last';
type Slot = { enabled: boolean; time: string; days?: number[]; weekday?: number; month_day?: MonthDay };
type ReportRange = { id: string; enabled: boolean; start: string; end: string; send_on: string; time: string };
type Schedule = {
  manager: Record<Kind, Slot> & { recipients: number[] };
  coach: Record<Kind, Slot>;
  parent: Record<Kind, Slot> & { include_student: boolean; ranges?: ReportRange[] };
};
type RunInfo = {
  date: string; manual?: boolean; queued?: number; skipped?: number; notified?: number;
  failed?: number; already_sent?: number; start?: string; end?: string;
};
type Settings = {
  sube: string;
  schedule: Schedule;
  schedule_active: boolean;
  manager_candidates: Array<{ id: number; name: string; username: string }>;
  missed: Array<{ key: string; date: string }>;
  last_runs: Record<string, RunInfo>;
  run_result?: RunInfo;
};
type Preview = {
  key: string;
  start?: string;
  end?: string;
  messages?: Array<{ user_id: number; name: string; title: string; body: string }>;
  parents?: Array<{ id: number; student: string; guardian: string; body: string; blocked: string }>;
  students?: Array<{ student: string; absent: number; late: number; recipients: number; blocked: string }>;
  already_sent?: number;
};

const endpoint = '/api/academic/attendance-automation/';
const KINDS: Kind[] = ['daily', 'weekly', 'monthly'];
const KIND_LABEL: Record<Kind, string> = { daily: 'Günlük', weekly: 'Haftalık', monthly: 'Aylık' };
const DAY_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const DAY_LONG = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const AUDIENCES: Array<{ key: Audience; title: string; detail: string; icon: ReactNode }> = [
  { key: 'manager', title: 'Yönetici raporları', detail: 'Uygulama bildirimi · seçtiğiniz yöneticilere', icon: <CalendarDays size={20} aria-hidden /> },
  { key: 'coach', title: 'Koç raporları', detail: 'Uygulama bildirimi · her koça yalnız kendi öğrencileri', icon: <UserRound size={20} aria-hidden /> },
  { key: 'parent', title: 'Veli bildirimleri', detail: 'WhatsApp · yalnız devamsızlığı, geç kalması veya çıkışı olan öğrenci', icon: <MessageCircle size={20} aria-hidden /> },
];

function isMorning(time: string) {
  return time < '12:00';
}

function windowText(audience: Audience, kind: Kind, slot: Slot) {
  const morning = isMorning(slot.time);
  if (kind === 'daily') {
    const scope = morning ? 'Önceki okul günü' : 'O gün';
    return audience === 'parent' ? `${scope} · sınıf periyotlarında gelmeyenler` : scope;
  }
  if (kind === 'weekly') {
    const scope = morning ? 'Gönderimden önceki 7 gün' : 'Gönderim günüyle biten 7 gün';
    return audience === 'parent' ? `${scope} · devamsızlık takvimi PDF` : scope;
  }
  let scope = morning ? 'Ay başından önceki güne kadar' : 'Ay başından gönderim gününe kadar';
  if (slot.month_day === 1 && morning) scope = 'Önceki ayın tamamı';
  if (slot.month_day === 'last' && !morning) scope = 'Bu ayın tamamı';
  return audience === 'parent' ? `${scope} · devamsızlık takvimi PDF` : scope;
}

function runText(run?: RunInfo) {
  if (!run) return 'Henüz gönderilmedi';
  const parts = [run.date + (run.manual ? ' (elle)' : '')];
  if (run.notified !== undefined) parts.push(`${run.notified} bildirim`);
  if (run.queued !== undefined) parts.push(`${run.queued} kuyruğa alındı`);
  if (run.skipped) parts.push(`${run.skipped} atlandı`);
  if (run.already_sent) parts.push(`${run.already_sent} daha önce gönderilmiş`);
  if (run.failed) parts.push(`${run.failed} hatalı`);
  return parts.join(' · ');
}

const RANGE_PREFIX = 'parent_range_';
const RANGE_GRACE_DAYS = 2;
const MAX_RANGES = 12;

function rangeKey(item: ReportRange) {
  return `${RANGE_PREFIX}${item.id}`;
}

function rangeSpan(item: Pick<ReportRange, 'start' | 'end'>) {
  return `${formatDate(item.start)} – ${formatDate(item.end)}`;
}

import { istanbulToday, shiftISO } from '@/components/attendance/attendance-utils';

const MONTH_DAY_SUFFIX: Record<number, string> = {
  1: 'i', 2: 'si', 3: 'ü', 4: 'ü', 5: 'i', 6: 'sı', 7: 'si', 8: 'i', 9: 'u', 10: 'u',
  11: 'i', 12: 'si', 13: 'ü', 14: 'ü', 15: 'i', 16: 'sı', 17: 'si', 18: 'i', 19: 'u', 20: 'si',
  21: 'i', 22: 'si', 23: 'ü', 24: 'ü', 25: 'i', 26: 'sı', 27: 'si', 28: 'i',
};

function monthDayLabel(d: number) {
  return `Ayın ${d}’${MONTH_DAY_SUFFIX[d] || 'i'}`;
}

function localToday() {
  return istanbulToday();
}

function shiftDay(iso: string, days: number) {
  return shiftISO(iso, days);
}

function newRange(): ReportRange {
  const today = localToday();
  return {
    id: Math.random().toString(36).slice(2, 12).replace(/[^a-z0-9]/g, '') || String(Date.now()),
    enabled: true,
    start: shiftDay(today, -13),
    end: today,
    send_on: today,
    time: '18:30',
  };
}

function rangeStatus(item: ReportRange, run?: RunInfo) {
  if (run && run.start === item.start && run.end === item.end) return runText(run);
  if (!item.enabled) return 'Kapalı · otomatik gönderilmez';
  if (shiftDay(item.send_on, RANGE_GRACE_DAYS) < localToday()) return 'Gönderim günü geçti, gönderilmedi';
  return `Bekliyor · ${formatDate(item.send_on)} ${item.time}`;
}

function slotLabel(key: string, ranges: ReportRange[] = []) {
  if (key.startsWith(RANGE_PREFIX)) {
    const item = ranges.find((r) => rangeKey(r) === key);
    return item ? `Veli aralık raporu (${rangeSpan(item)})` : 'Veli aralık raporu';
  }
  const [audience, kind] = key.split('_') as [Audience, Kind];
  return `${AUDIENCES.find((a) => a.key === audience)?.title.split(' ')[0] || audience} ${KIND_LABEL[kind]?.toLocaleLowerCase('tr-TR') || kind}`;
}

function formatDate(iso?: string) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

export default function AttendanceAutomationPage() {
  const { activeSube } = useKurum();
  return <AutomationForm key={activeSube?.id ?? 'none'} />;
}

function AutomationForm() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewKey, setPreviewKey] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [dirty, setDirty] = useState(false);

  function accept(data: Settings) {
    setSettings(data);
    setSchedule(data.schedule);
    setDirty(false);
  }

  useEffect(() => {
    let current = true;
    apiFetch<Settings>(endpoint).then((response) => {
      if (!current) return;
      if (response.success && response.data) accept(response.data);
      else setError('Otomasyon ayarları yüklenemedi. Bağlam menüsünden şubeyi kontrol edip tekrar deneyin.');
    }).catch(() => { if (current) setError('Otomasyon ayarları yüklenemedi.'); });
    return () => { current = false; };
  }, [attempt]);

  function editSlot(audience: Audience, kind: Kind, patch: Partial<Slot>) {
    setSchedule((current) => current ? {
      ...current,
      [audience]: { ...current[audience], [kind]: { ...current[audience][kind], ...patch } },
    } : current);
    setDirty(true);
    setStatus('');
  }

  function editSection(audience: Audience, patch: Record<string, unknown>) {
    setSchedule((current) => current ? { ...current, [audience]: { ...current[audience], ...patch } } : current);
    setDirty(true);
    setStatus('');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!schedule) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await apiFetch<Settings>(endpoint, { method: 'PUT', body: JSON.stringify({ schedule }) });
      if (!result.success || !result.data) throw new Error(result.error || 'Ayarlar kaydedilemedi.');
      accept(result.data);
      setStatus('Gönderim planı kaydedildi.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ayarlar kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  }

  const previewSeq = useRef(0);
  const [confirmRun, setConfirmRun] = useState<{ key: string; date?: string; label: string } | null>(null);

  const { leaveDialogProps } = useUnsavedChangesGuard({
    isDirty: dirty,
    title: 'Kaydedilmemiş Değişiklikler',
    message: 'Kaydedilmemiş otomasyon değişiklikleriniz var. Sayfadan ayrılırsanız bu değişiklikler kaybolabilir.',
  });

  async function loadPreview(key: string) {
    const seq = ++previewSeq.current;
    setBusy(true);
    setError('');
    setPreview(null);
    setPreviewKey(key);
    try {
      const result = await apiFetch<{ preview: Preview }>(`${endpoint}?preview=${key}`);
      if (seq !== previewSeq.current) return;
      if (!result.success || !result.data) throw new Error(result.error || 'Önizleme yüklenemedi.');
      setPreview(result.data.preview);
    } catch (reason) {
      if (seq !== previewSeq.current) return;
      setPreviewKey('');
      setError(reason instanceof Error ? reason.message : 'Önizleme yüklenemedi.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      if (seq === previewSeq.current) setBusy(false);
    }
  }

  const ranges = schedule?.parent.ranges || [];
  const savedRanges = settings?.schedule.parent.ranges || [];

  function previewFor(key: string) {
    if (previewKey !== key) return null;
    if (!preview) return <p className={local.previewLoading} role="status">Önizleme hazırlanıyor…</p>;
    return (
      <PreviewPanel
        preview={preview}
        label={slotLabel(key, savedRanges)}
        onClose={() => { setPreview(null); setPreviewKey(''); }}
      />
    );
  }

  function editRanges(next: ReportRange[]) {
    editSection('parent', { ranges: next });
  }

  function runNow(key: string, date?: string) {
    const label = slotLabel(key, savedRanges);
    const noun = key.startsWith(RANGE_PREFIX) ? '' : ' raporu';
    setConfirmRun({ key, date, label: `${label}${noun}${date ? ` (${formatDate(date)})` : ''}` });
  }

  async function executeRunNow() {
    if (!confirmRun) return;
    const { key, date } = confirmRun;
    setConfirmRun(null);
    const label = slotLabel(key, savedRanges);
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await apiFetch<Settings>(endpoint, { method: 'POST', body: JSON.stringify({ run: key, date }) });
      if (!result.success || !result.data) throw new Error(result.error || 'Gönderilemedi.');
      accept(result.data);
      setStatus(`${label}: ${runText(result.data.run_result ? { ...result.data.run_result, date: date || 'bugün' } : undefined)}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Gönderilemedi.');
    } finally {
      setBusy(false);
    }
  }

  const enabled = schedule
    ? AUDIENCES.reduce((n, a) => n + KINDS.filter((k) => schedule[a.key][k].enabled).length, 0)
    : 0;

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <div className={styles.heroLeft}>
            <span className={styles.heroIcon} aria-hidden><BellRing size={20} /></span>
            <div className={styles.heroText}>
              <h1 className={styles.heroTitle}>Devam raporları</h1>
              <p className={styles.heroSub}>Yönetici, koç ve veli raporlarının gün ve saatlerini belirleyin.</p>
            </div>
          </div>
          <div className={styles.heroActions}>
            <span className={styles.contextTag}><Clock size={15} aria-hidden /> {settings?.sube || 'Seçili şube'} · İstanbul saati</span>
            <Link className={styles.secondary} href="/admin/yoklama"><ArrowLeft size={15} aria-hidden /> Günlük Yoklama</Link>
          </div>
        </div>
      </header>

      {error && (
        <div role="alert" className={styles.notice} data-tone="error">
          <TriangleAlert size={20} aria-hidden />
          <div><strong>{settings ? 'İşlem tamamlanamadı' : 'Ayarlar şu anda açılamıyor'}</strong><p>{error}</p></div>
          {!settings && <button type="button" className={styles.secondary} onClick={() => {
            setError('');
            setAttempt((value) => value + 1);
          }}>Tekrar dene</button>}
        </div>
      )}
      {!settings && !error && <PageLoadingCard label="Otomasyon ayarları yükleniyor…" />}

      {settings && settings.missed.length > 0 && (
        <section className={local.missed} aria-label="Kaçan gönderimler">
          <strong>Gönderilmemiş raporlar</strong>
          <ul>
            {settings.missed.map((item) => (
              <li key={item.key}>
                <span>{slotLabel(item.key, savedRanges)} · {formatDate(item.date)}</span>
                <button type="button" className={local.linkButton} disabled={busy || dirty}
                  onClick={() => void runNow(item.key, item.key.startsWith(RANGE_PREFIX) ? undefined : item.date)}>
                  Şimdi gönder
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {settings && schedule && (
        <form className={styles.automationGrid} data-dirty={dirty} onSubmit={save}>
          <div className={styles.stack}>
            {!settings.schedule_active && (
              <div className={styles.notice}>
                <Bell size={18} aria-hidden />
                <div><strong>Eski ayarlar gösteriliyor</strong>
                  <p>Bu şube önceki tek saatli düzenle çalışıyor. Kaydettiğinizde aşağıdaki gün ve saat planı geçerli olur.</p></div>
              </div>
            )}
            {AUDIENCES.map((audience) => (
              <section className={styles.settingsCard} key={audience.key}>
                <header className={styles.cardHeader}>
                  <span className={styles.iconTile}>{audience.icon}</span>
                  <div><h2>{audience.title}</h2><p>{audience.detail}</p></div>
                </header>
                {KINDS.map((kind) => (
                  <Fragment key={kind}>
                  <SlotRow
                    audience={audience.key}
                    kind={kind}
                    slot={schedule[audience.key][kind]}
                    lastRun={settings.last_runs[`${audience.key}_${kind}`]}
                    canPreview={!dirty && !busy}
                    canRun={settings.schedule_active && !dirty && !busy}
                    onChange={(patch) => editSlot(audience.key, kind, patch)}
                    onPreview={() => void loadPreview(`${audience.key}_${kind}`)}
                    onRun={() => void runNow(`${audience.key}_${kind}`)}
                  />
                  {previewFor(`${audience.key}_${kind}`)}
                  </Fragment>
                ))}
                {audience.key === 'manager' && (
                  <fieldset className={local.people} style={{ border: 0, margin: 0 }}>
                    <legend className={local.legend}>Alıcılar</legend>
                    {settings.manager_candidates.length === 0 && <small>Bu şubeye rapor alabilecek yönetici bulunamadı.</small>}
                    {settings.manager_candidates.map((person) => (
                      <label key={person.id}>
                        <input
                          type="checkbox"
                          checked={schedule.manager.recipients.includes(person.id)}
                          onChange={(event) => editSection('manager', {
                            recipients: event.target.checked
                              ? [...schedule.manager.recipients, person.id]
                              : schedule.manager.recipients.filter((id) => id !== person.id),
                          })}
                        />
                        {person.name} <small>{person.username}</small>
                      </label>
                    ))}
                  </fieldset>
                )}
                {audience.key === 'parent' && (
                  <>
                    <div className={local.ranges} role="group" aria-label="Belirli tarih aralıkları">
                      <div className={local.slotHead}>
                        <div>
                          <strong>Belirli tarih aralığı</strong>
                          <small>Seçtiğiniz aralığın devamsızlık takvimi PDF’i, belirlediğiniz gün ve saatte bir kez gider.</small>
                        </div>
                        <button type="button" className={styles.secondary} disabled={ranges.length >= MAX_RANGES}
                          onClick={() => editRanges([...ranges, newRange()])}>
                          <Plus size={15} aria-hidden /> Aralık ekle
                        </button>
                      </div>
                      {ranges.map((item, index) => (
                        <Fragment key={item.id}>
                        <RangeRow
                          index={index + 1}
                          item={item}
                          lastRun={settings.last_runs[rangeKey(item)]}
                          saved={savedRanges.some((r) => r.id === item.id)}
                          canAct={settings.schedule_active && !dirty && !busy}
                          onChange={(patch) => editRanges(ranges.map((r) => (r.id === item.id ? { ...r, ...patch } : r)))}
                          onRemove={() => editRanges(ranges.filter((r) => r.id !== item.id))}
                          onPreview={() => void loadPreview(rangeKey(item))}
                          onRun={() => void runNow(rangeKey(item))}
                        />
                        {previewFor(rangeKey(item))}
                        </Fragment>
                      ))}
                    </div>
                    <label className={styles.settingRow}>
                      <div><strong>Öğrenciye de gönder</strong><small>Haftalık, aylık ve aralık PDF’i telefonu kayıtlı öğrenciye de gider.</small></div>
                      <input className={styles.switch} role="switch" type="checkbox" checked={schedule.parent.include_student}
                        onChange={(event) => editSection('parent', { include_student: event.target.checked })} />
                    </label>
                    <div className={styles.cardFooter}>
                      <p>Gönderim için onaylı WhatsApp şablonu gerekir; şablon yoksa mesaj kuyruğa girmez. Aynı aralığın PDF’i daha önce elle gönderildiyse tekrar gitmez. İzni kapalı veliye gönderilmez.</p>
                    </div>
                  </>
                )}
              </section>
            ))}
          </div>

          <aside className={styles.stack}>
            <section className={styles.panel}>
              <div className={styles.toolbar}><h2>Gönderim özeti</h2><Bell size={18} aria-hidden /></div>
              <p>
                <strong>{enabled} / 9</strong> rapor açık
                {savedRanges.length ? ` · ${savedRanges.filter((r) => r.enabled).length} / ${savedRanges.length} tarih aralığı açık` : ''}
              </p>
              <ul className={styles.history}>
                {AUDIENCES.flatMap((a) => KINDS.map((k) => `${a.key}_${k}`)).map((key) => (
                  <li key={key}><strong>{slotLabel(key)}</strong><small>{runText(settings.last_runs[key])}</small></li>
                ))}
                {savedRanges.map((item) => (
                  <li key={item.id}>
                    <strong>{slotLabel(rangeKey(item), savedRanges)}</strong>
                    <small>{rangeStatus(item, settings.last_runs[rangeKey(item)])}</small>
                  </li>
                ))}
              </ul>
            </section>
            <div className={styles.saveBar}>
              <span role="status">{status || (dirty ? 'Kaydedilmemiş değişiklikler var' : 'Ayarlar güncel')}</span>
              <button className={styles.primary} type="submit" disabled={busy || !dirty}><Save size={16} aria-hidden /> Planı kaydet</button>
            </div>
          </aside>
        </form>
      )}
      <UnsavedChangesModal {...leaveDialogProps} />
      <UnsavedChangesModal
        open={Boolean(confirmRun)}
        title="Raporu Şimdi Gönder"
        message={confirmRun ? `${confirmRun.label} şimdi gönderilsin mi?` : ''}
        confirmLabel="Şimdi Gönder"
        cancelLabel="Vazgeç"
        onCancel={() => setConfirmRun(null)}
        onConfirm={() => void executeRunNow()}
      />
    </main>
  );
}

function SlotRow({ audience, kind, slot, lastRun, canPreview, canRun, onChange, onPreview, onRun }: {
  audience: Audience;
  kind: Kind;
  slot: Slot;
  lastRun?: RunInfo;
  canPreview: boolean;
  canRun: boolean;
  onChange: (patch: Partial<Slot>) => void;
  onPreview: () => void;
  onRun: () => void;
}) {
  const label = `${KIND_LABEL[kind]} ${{ manager: 'yönetici raporu', coach: 'koç raporu', parent: 'veli bildirimi' }[audience]}`;
  const days = slot.days || [];
  const parentLate = audience === 'parent' && slot.enabled && (slot.time < '08:00' || slot.time > '21:30');
  return (
    <div className={local.slot}>
      <div className={local.slotHead}>
        <div>
          <strong>{label}</strong>
          <small>{windowText(audience, kind, slot)}</small>
        </div>
        <div className={local.slotControls}>
          <input className={styles.switch} role="switch" type="checkbox" aria-label={label}
            checked={slot.enabled} onChange={(event) => onChange({ enabled: event.target.checked })} />
          {slot.enabled && (
            <>
              {kind === 'weekly' && (
                <div className={local.selectWrap}>
                  <AuraSelect
                    size="sm"
                    ariaLabel={`${label} günü`}
                    value={String(slot.weekday ?? 0)}
                    options={DAY_LONG.map((day, index) => ({ value: String(index), label: day }))}
                    onChange={(next) => onChange({ weekday: Number(next) })}
                  />
                </div>
              )}
              {kind === 'monthly' && (
                <div className={local.selectWrap}>
                  <AuraSelect
                    size="sm"
                    ariaLabel={`${label} günü`}
                    value={String(slot.month_day ?? 1)}
                    options={[
                      ...Array.from({ length: 28 }, (_, i) => i + 1).map((d) => ({ value: String(d), label: monthDayLabel(d) })),
                      { value: 'last', label: 'Ayın son günü' },
                    ]}
                    onChange={(next) => onChange({ month_day: next === 'last' ? 'last' : Number(next) })}
                  />
                </div>
              )}
              <div className={local.timeWrap}>
                <TimeStepper
                  label={`${label} saati`}
                  value={slot.time}
                  showNow={false}
                  onChange={(next) => { if (next) onChange({ time: next }); }}
                />
              </div>
            </>
          )}
        </div>
      </div>
      {slot.enabled && kind === 'daily' && (
        <div className={local.days} role="group" aria-label={`${label} günleri`}>
          {DAY_SHORT.map((day, index) => (
            <button key={day} type="button" aria-pressed={days.includes(index)}
              onClick={() => onChange({ days: days.includes(index) ? days.filter((d) => d !== index) : [...days, index].sort() })}>
              {day}
            </button>
          ))}
        </div>
      )}
      {parentLate && <p className={local.warn}>Veliye 08:00’den önce veya 21:30’dan sonra mesaj gidecek.</p>}
      <div className={local.slotActions}>
        <small>{slot.enabled ? runText(lastRun) : 'Kapalı · otomatik gönderilmez'}</small>
        <button type="button" className={local.linkButton} disabled={!canPreview} onClick={onPreview}
          aria-label={`${label} önizle`} title={canPreview ? undefined : 'Önce değişiklikleri kaydedin'}>Önizle</button>
        {slot.enabled && (
          <button type="button" className={local.linkButton} disabled={!canRun} onClick={onRun}
            aria-label={`${label} şimdi gönder`} title={canRun ? undefined : 'Önce planı kaydedin'}>Şimdi gönder</button>
        )}
      </div>
    </div>
  );
}

function RangeRow({ index, item, lastRun, saved, canAct, onChange, onRemove, onPreview, onRun }: {
  index: number;
  item: ReportRange;
  lastRun?: RunInfo;
  saved: boolean;
  canAct: boolean;
  onChange: (patch: Partial<ReportRange>) => void;
  onRemove: () => void;
  onPreview: () => void;
  onRun: () => void;
}) {
  const label = `Aralık ${index}`;
  const finished = item.end <= localToday();
  const parentLate = item.enabled && (item.time < '08:00' || item.time > '21:30');
  return (
    <div className={local.slot}>
      <div className={local.slotHead}>
        <div>
          <strong>{label}</strong>
          <small>{rangeSpan(item)} · devamsızlık takvimi PDF</small>
        </div>
        <div className={local.slotControls}>
          <input className={styles.switch} role="switch" type="checkbox" aria-label={`${label} açık`}
            checked={item.enabled} onChange={(event) => onChange({ enabled: event.target.checked })} />
          <button type="button" className={local.iconButton} onClick={onRemove} aria-label={`${label} sil`} title="Aralığı sil">
            <Trash2 size={15} aria-hidden />
          </button>
        </div>
      </div>
      <div className={local.rangeFields}>
        <div>
          <span>Başlangıç</span>
          <AppDatePicker
            size="small"
            ariaLabel={`${label} başlangıç`}
            allowClear={false}
            value={item.start}
            onChange={(start) => {
              if (!start) return;
              const end = item.end < start ? start : item.end;
              onChange({ start, end, send_on: item.send_on < end ? end : item.send_on });
            }}
          />
        </div>
        <div>
          <span>Bitiş</span>
          <AppDatePicker
            size="small"
            ariaLabel={`${label} bitiş`}
            allowClear={false}
            minDate={item.start}
            value={item.end}
            onChange={(end) => {
              if (!end) return;
              onChange({ end, send_on: item.send_on < end ? end : item.send_on });
            }}
          />
        </div>
        <div>
          <span>Gönderim günü</span>
          <AppDatePicker
            size="small"
            ariaLabel={`${label} gönderim günü`}
            allowClear={false}
            minDate={item.end}
            value={item.send_on}
            onChange={(iso) => { if (iso) onChange({ send_on: iso }); }}
          />
        </div>
        <div>
          <TimeStepper
            label={`${label} saati`}
            value={item.time}
            showNow={false}
            onChange={(next) => { if (next) onChange({ time: next }); }}
          />
        </div>
      </div>
      {parentLate && <p className={local.warn}>Veliye 08:00’den önce veya 21:30’dan sonra mesaj gidecek.</p>}
      <div className={local.slotActions}>
        <small>{saved ? rangeStatus(item, lastRun) : 'Yeni · kaydedince plana girer'}</small>
        <button type="button" className={local.linkButton} disabled={!canAct || !saved} onClick={onPreview}
          aria-label={`${label} önizle`} title={canAct && saved ? undefined : 'Önce planı kaydedin'}>Önizle</button>
        {saved && finished && (
          <button type="button" className={local.linkButton} disabled={!canAct} onClick={onRun}
            aria-label={`${label} şimdi gönder`} title={canAct ? undefined : 'Önce planı kaydedin'}>Şimdi gönder</button>
        )}
      </div>
    </div>
  );
}

function PreviewPanel({ preview, label, onClose }: { preview: Preview; label: string; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [preview]);
  const range = preview.start && preview.end
    ? (preview.start === preview.end ? formatDate(preview.end) : `${formatDate(preview.start)} – ${formatDate(preview.end)}`)
    : '';
  return (
    <section ref={ref} className={`${styles.panel} ${local.previewPanel}`} aria-label={`${label} önizlemesi`}>
      <div className={styles.toolbar}>
        <h2>{label} önizlemesi</h2>
        <button type="button" className={styles.secondary} onClick={onClose}>Kapat</button>
      </div>
      <p role="status">{range} · Bugün gönderilseydi. Gönderim yapılmadı.</p>
      {preview.messages && (
        preview.messages.length === 0 ? <p>Alıcı yok.</p> : (
          <ul className={styles.rows}>
            {preview.messages.map((m) => (
              <li key={m.user_id}>
                <div><strong>{m.name}</strong><small>{m.title}</small></div>
                <span className={local.previewBody}>{m.body}</span>
                <small />
              </li>
            ))}
          </ul>
        )
      )}
      {preview.parents && (
        preview.parents.length === 0 ? <p>Bildirim için uygun kayıt yok.</p> : (
          <ul className={styles.rows}>
            {preview.parents.map((p) => (
              <li key={p.id}>
                <div><strong>{p.student}</strong><small>{p.guardian}</small></div>
                <span>{p.body}</span>
                <small>{p.blocked || 'Gönderime uygun'}</small>
              </li>
            ))}
          </ul>
        )
      )}
      {preview.students && (
        <>
          {preview.already_sent ? <p>{preview.already_sent} öğrencinin bu aralık PDF’i daha önce gönderilmiş, tekrar gitmez.</p> : null}
          {preview.students.length === 0 ? <p>Gönderilecek öğrenci yok.</p> : (
            <ul className={styles.rows}>
              {preview.students.map((s, idx) => (
                <li key={`${s.student}-${idx}`}>
                  <div><strong>{s.student}</strong><small>{s.absent} gün gelmedi · {s.late} gün geç</small></div>
                  <span>{s.recipients} alıcı</span>
                  <small>{s.blocked || 'Gönderime uygun'}</small>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
