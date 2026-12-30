'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { AppDatePicker } from '@/components/ui';
import { WhatsAppPreviewBubble } from '@/components/communication';
import '@/components/communication/communication.css';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarPlus,
  Check,
  Copy,
  Download,
  MessageSquare,
  Phone,
  Repeat2,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import {
  fetchTatiller,
  fetchTeacherDayOccupancy,
  fetchTelafiOnerileri,
  resolveDersLabel,
  type BirebirOturum,
  type OzelDersMeta,
  type OzelDersTatil,
  type TeacherOccupancyBlock,
  type TelafiSlotOneri,
  type UpdateOturumPayload,
} from '@/lib/ozel-ders-api';
import {
  formatOzelDersSaati,
  formatOzelDersTarihi,
  OZEL_DERS_WHATSAPP_TEMPLATES,
  resolveOzelDersTemplate,
} from '@/lib/ozel-ders-whatsapp-templates';
import { formatPhone } from '@/lib/phone-format';
import { QuickTimePicker } from './ozelDersUi';
import { filterTeachersForDers } from './teacherFilter';
import {
  AGE_BUCKET_META,
  daysSinceSession,
  getAgeBucket,
  isInstitutionDebt,
  telafiSourceLabel,
  telHref,
  type TelafiTab,
} from './telafiUtils';

dayjs.locale('tr');

type Props = {
  tab: TelafiTab;
  inDrawer?: boolean;
  detail: BirebirOturum | null;
  detailLoading: boolean;
  checkedSessions: BirebirOturum[];
  onUncheckOne: (id: number) => void;
  onClearChecked: () => void;
  queueRows: BirebirOturum[];
  meta: OzelDersMeta | null;
  useKisaAd: boolean;
  canWrite: boolean;
  busy: boolean;
  pdfBusy: boolean;
  oturumHrefBase: string;
  initialWaiveOpen?: boolean;
  onClearInitialWaive?: () => void;
  onCloseFocus: () => void;
  onCopyPhone: (phone: string) => void;
  onPickStudentFilter: (name: string) => void;
  onPickTeacherFilter: (teacherId: number) => void;
  onCreateTelafi: (
    sourceId: number,
    payload: {
      session_date: string;
      start_time: string;
      end_time: string;
      ogretmen_id: number;
      oda_id: number | null;
      send_whatsapp: boolean;
      veli_notu: string;
    },
  ) => Promise<void>;
  onWaiveOne: (oturum: BirebirOturum, gerekce: string) => Promise<void>;
  onWaiveBulk: (sessions: BirebirOturum[], gerekce: string) => Promise<void>;
  onRestoreWaived: (oturum: BirebirOturum) => Promise<void>;
  onUpdatePlanned: (id: number, payload: UpdateOturumPayload) => Promise<void>;
  onMarkPlannedStatus: (id: number, durum: 'ISLENDI' | 'IPTAL') => Promise<void>;
  onExportSelectedPdf: (sessions: BirebirOturum[]) => void;
};

function ContactBlock({
  detail,
  onCopy,
}: {
  detail: BirebirOturum;
  onCopy: (p: string) => void;
}) {
  const veliler = detail.veli_iletisim || [];
  const ogrenciTel = (detail.ogrenci_tel || '').trim();
  if (veliler.length === 0 && !ogrenciTel) {
    return (
      <div className="owb-insp-section">
        <div className="owb-insp-label"><span>Veli / Öğrenci iletişim</span></div>
        <span style={{ fontSize: '0.76rem', color: 'var(--owb-muted)' }}>
          Kayıtlı telefon numarası bulunamadı.
        </span>
      </div>
    );
  }
  return (
    <div className="owb-insp-section">
      <div className="owb-insp-label">
        <span>Veli / Öğrenci iletişim</span>
      </div>
      <div className="tfw-contact-card">
        {veliler.map((v) => {
          const pretty = formatPhone(v.phone);
          return (
            <div key={`v-${v.id}`} className="tfw-contact-row">
              <div className="tfw-contact-info">
                <strong>{v.ad}{v.yakinlik ? ` · ${v.yakinlik}` : ''}</strong>
                <span>{pretty}</span>
              </div>
              <div className="tfw-contact-actions">
                <a className="tfw-phone-btn is-call" href={telHref(v.phone)} aria-label={`${v.ad} ara`}>
                  <Phone size={12} strokeWidth={2.2} /> Ara
                </a>
                <button
                  type="button"
                  className="tfw-phone-btn"
                  aria-label={`${v.ad} numarasını kopyala`}
                  onClick={() => onCopy(pretty)}
                >
                  <Copy size={12} strokeWidth={2} />
                </button>
              </div>
            </div>
          );
        })}
        {ogrenciTel && (
          <div className="tfw-contact-row">
            <div className="tfw-contact-info">
              <strong>{detail.ogrenci_ad} · Öğrenci</strong>
              <span>{formatPhone(ogrenciTel)}</span>
            </div>
            <div className="tfw-contact-actions">
              <a className="tfw-phone-btn is-call" href={telHref(ogrenciTel)} aria-label="Öğrenciyi ara">
                <Phone size={12} strokeWidth={2.2} /> Ara
              </a>
              <button
                type="button"
                className="tfw-phone-btn"
                aria-label="Öğrenci numarasını kopyala"
                onClick={() => onCopy(formatPhone(ogrenciTel))}
              >
                <Copy size={12} strokeWidth={2} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function TelafiInspector(props: Props) {
  const {
    tab,
    inDrawer = false,
    detail,
    detailLoading,
    checkedSessions,
    onUncheckOne,
    onClearChecked,
    queueRows,
    meta,
    useKisaAd,
    canWrite,
    busy,
    pdfBusy,
    oturumHrefBase,
    initialWaiveOpen,
    onClearInitialWaive,
    onCloseFocus,
    onCopyPhone,
    onPickStudentFilter,
    onPickTeacherFilter,
    onCreateTelafi,
    onWaiveOne,
    onWaiveBulk,
    onRestoreWaived,
    onUpdatePlanned,
    onMarkPlannedStatus,
    onExportSelectedPdf,
  } = props;

  const uid = useId();
  const [planDate, setPlanDate] = useState(() => dayjs().add(1, 'day').format('YYYY-MM-DD'));
  const [planStart, setPlanStart] = useState('16:00');
  const [planEnd, setPlanEnd] = useState('17:00');
  const [planTeacher, setPlanTeacher] = useState('');
  const [hydratedId, setHydratedId] = useState<number | null>(null);
  const [planOda, setPlanOda] = useState('');
  const [showAllTeachers, setShowAllTeachers] = useState(false);
  const [sendWa, setSendWa] = useState(true);
  const [veliNotu, setVeliNotu] = useState('');
  const [showWaPreview, setShowWaPreview] = useState(false);
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);

  const [suggestions, setSuggestions] = useState<TelafiSlotOneri[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [holiday, setHoliday] = useState<OzelDersTatil | null>(null);
  const [occupancy, setOccupancy] = useState<TeacherOccupancyBlock[]>([]);
  const [occupancyLoading, setOccupancyLoading] = useState(false);

  const [waiveOpen, setWaiveOpen] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');
  const [bulkReason, setBulkReason] = useState('');

  const detailId = detail?.id ?? null;
  const detailTelafiDurumu = detail?.telafi_durumu ?? '';

  useEffect(() => {
    if (!detailId || !detail) return;
    setPlanDate(
      tab === 'planlanan'
        ? detail.session_date.slice(0, 10)
        : dayjs().add(1, 'day').format('YYYY-MM-DD'),
    );
    setPlanStart((detail.start_time || '16:00').slice(0, 5));
    setPlanEnd((detail.end_time || '17:00').slice(0, 5));
    setPlanTeacher(String(detail.ogretmen || ''));
    setHydratedId(detailId);
    setPlanOda(detail.oda ? String(detail.oda) : '');
    setShowAllTeachers(false);
    setSendWa(true);
    setVeliNotu('');
    setShowWaPreview(false);
    setExpandedLogId(null);
    setWaiveOpen(false);
    setWaiveReason('');
  }, [detailId, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (checkedSessions.length === 0) setBulkReason('');
  }, [checkedSessions.length]);

  useEffect(() => {
    if (initialWaiveOpen && detail && detailTelafiDurumu === 'BEKLENIYOR') {
      setWaiveOpen(true);
      onClearInitialWaive?.();
    }
  }, [initialWaiveOpen, detail, detailTelafiDurumu, onClearInitialWaive]);

  // Smart slot suggestions for pending queue items (refreshes when substitute teacher changes)
  const effectiveSuggestTeacherId =
    hydratedId === detailId && planTeacher
      ? Number(planTeacher)
      : (detail?.ogretmen ?? null);
  useEffect(() => {
    if (!detailId || tab !== 'kuyruk' || !canWrite || detailTelafiDurumu !== 'BEKLENIYOR') {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    setSuggestionsLoading(true);
    fetchTelafiOnerileri(detailId, 5, effectiveSuggestTeacherId)
      .then((list) => {
        if (!cancelled) setSuggestions(list);
      })
      .catch(() => {
        if (!cancelled) setSuggestions([]);
      })
      .finally(() => {
        if (!cancelled) setSuggestionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [detailId, tab, canWrite, detailTelafiDurumu, effectiveSuggestTeacherId]);

  // Holiday check on selected date
  useEffect(() => {
    if (!detailId || !planDate || (tab !== 'kuyruk' && tab !== 'planlanan')) {
      setHoliday(null);
      return;
    }
    let cancelled = false;
    fetchTatiller(planDate, planDate)
      .then((list) => {
        if (!cancelled) setHoliday(list[0] || null);
      })
      .catch(() => {
        if (!cancelled) setHoliday(null);
      });
    return () => {
      cancelled = true;
    };
  }, [detailId, planDate, tab]);

  // Teacher daily occupancy strip
  useEffect(() => {
    if (!detailId || !planTeacher || !planDate || (tab !== 'kuyruk' && tab !== 'planlanan')) {
      setOccupancy([]);
      return;
    }
    let cancelled = false;
    setOccupancyLoading(true);
    fetchTeacherDayOccupancy({ ogretmen_id: Number(planTeacher), date: planDate })
      .then((list) => {
        if (!cancelled) setOccupancy(list);
      })
      .catch(() => {
        if (!cancelled) setOccupancy([]);
      })
      .finally(() => {
        if (!cancelled) setOccupancyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [detailId, planTeacher, planDate, tab]);

  const teacherChoices = useMemo(
    () =>
      filterTeachersForDers(meta?.teachers || [], detail?.ders, {
        showAll: showAllTeachers,
        currentTeacherId: planTeacher || detail?.ogretmen,
        emptyLabel: 'Öğretmen seçin',
      }),
    [meta?.teachers, detail?.ders, detail?.ogretmen, planTeacher, showAllTeachers],
  );

  const waPreviewText = useMemo(() => {
    if (!detail) return '';
    return resolveOzelDersTemplate(OZEL_DERS_WHATSAPP_TEMPLATES['ozel_ders.telafi_planlandi'].body, {
      ogrenci_ad: detail.ogrenci_ad || '…',
      ders_tarihi: formatOzelDersTarihi(detail.session_date),
      ders_saati: formatOzelDersSaati(detail.start_time),
      ders_adi: resolveDersLabel(detail, useKisaAd),
      telafi_tarihi: formatOzelDersTarihi(planDate),
      telafi_saati: formatOzelDersSaati(planStart),
      ek_bilgi: veliNotu.trim(),
    });
  }, [detail, useKisaAd, planDate, planStart, veliNotu]);

  // Overview aggregates
  const overviewStats = useMemo(() => {
    let kurum = 0;
    let ogrenci = 0;
    let stale60 = 0;
    let ageSum = 0;
    const byStudent = new Map<string, number>();
    const byTeacher = new Map<number, { name: string; count: number }>();
    for (const r of queueRows) {
      if (r.durum === 'OGRETMEN_GELMEDI') kurum += 1;
      else if (r.durum === 'OGRENCI_GELMEDI') ogrenci += 1;
      const age = daysSinceSession(r.session_date);
      ageSum += age;
      if (age >= 60) stale60 += 1;
      byStudent.set(r.ogrenci_ad, (byStudent.get(r.ogrenci_ad) || 0) + 1);
      const t = byTeacher.get(r.ogretmen);
      if (t) t.count += 1;
      else byTeacher.set(r.ogretmen, { name: r.ogretmen_ad, count: 1 });
    }
    return {
      kurum,
      ogrenci,
      stale60,
      avgAge: queueRows.length ? Math.round(ageSum / queueRows.length) : 0,
      topStudents: [...byStudent.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
      topTeachers: [...byTeacher.entries()]
        .map(([id, v]) => ({ id, ...v }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
    };
  }, [queueRows]);

  // ---------- MODE: BULK ----------
  if (tab === 'kuyruk' && checkedSessions.length >= 2) {
    const teacherDebtCount = checkedSessions.filter(isInstitutionDebt).length;
    const needReason = teacherDebtCount > 0;
    const reasonMissing = needReason && !bulkReason.trim();

    return (
      <aside className="owb-insp" aria-label="Toplu telafi işlemleri">
        {!inDrawer ? (
          <div className="owb-insp-head">
            <div>
              <h2>{checkedSessions.length} telafi seçili</h2>
              <p className="owb-insp-sub">Seçilen kayıtlar için toplu vazgeçme veya PDF</p>
            </div>
            <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onClearChecked}>
              <X size={14} /> Temizle
            </button>
          </div>
        ) : (
          <div className="owb-insp-section" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--owb-muted)' }}>
              {checkedSessions.length} kayıt seçili
            </span>
            <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onClearChecked}>
              <X size={13} /> Temizle
            </button>
          </div>
        )}

        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>Seçilen kayıtlar</span>
            <span className="owb-tnum">{checkedSessions.length}</span>
          </div>
          <div className="owb-mini-list" style={{ maxHeight: 220, overflowY: 'auto' }}>
            {checkedSessions.map((r) => (
              <div key={r.id} className="owb-mini-row">
                <div className="owb-mini-row-info">
                  <strong>{r.ogrenci_ad}</strong>
                  <span>
                    {dayjs(r.session_date).format('D MMM')} · {resolveDersLabel(r, useKisaAd)} · {telafiSourceLabel(r)}
                  </span>
                </div>
                <button
                  type="button"
                  className="owb-btn owb-btn-sm owb-btn-ghost"
                  style={{ padding: '0 5px', height: 24 }}
                  aria-label={`${r.ogrenci_ad} seçimden çıkar`}
                  onClick={() => onUncheckOne(r.id)}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {canWrite && (
          <div className="owb-insp-section">
            <div className={`tfw-waive-box${needReason ? '' : ' is-warn'}`}>
              <div className="tfw-waive-head">
                <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  {needReason
                    ? `Seçimde ${teacherDebtCount} kurum kaynaklı (Öğretmen Gelmedi) ders var. Vazgeçmek için gerekçe zorunludur.`
                    : 'Seçilen öğrenci kaynaklı telafi borçları kapatılacak; yoklama kayıtları korunur.'}
                </span>
              </div>
              <textarea
                id={`${uid}-bulk-reason`}
                name="toplu-vazgecme-gerekce"
                aria-label={needReason ? 'Toplu vazgeçme gerekçesi (zorunlu)' : 'Toplu vazgeçme gerekçesi (isteğe bağlı)'}
                className="owb-textarea"
                rows={2}
                placeholder={needReason ? 'Kısa gerekçe (zorunlu, örn: Veli istemedi / Mezun oldu)…' : 'İsteğe bağlı gerekçe…'}
                value={bulkReason}
                onChange={(e) => setBulkReason(e.target.value)}
              />
              <button
                type="button"
                className="owb-btn owb-btn-miss"
                disabled={busy || reasonMissing}
                onClick={async () => {
                  const reason = bulkReason.trim();
                  await onWaiveBulk(checkedSessions, reason);
                  setBulkReason('');
                }}
              >
                <X size={14} strokeWidth={2.2} />
                Seçilenlerden Vazgeç ({checkedSessions.length})
              </button>
            </div>
          </div>
        )}

        <div className="owb-insp-section">
          <button
            type="button"
            className="owb-btn"
            disabled={pdfBusy}
            onClick={() => onExportSelectedPdf(checkedSessions)}
          >
            <Download size={14} strokeWidth={2} />
            Seçilenler için Takip PDF
          </button>
        </div>
      </aside>
    );
  }

  // ---------- MODE: DETAIL ----------
  if (detail) {
    const ageDays = daysSinceSession(detail.session_date);
    const ageMeta = AGE_BUCKET_META[getAgeBucket(ageDays)];
    const blockedHoliday = Boolean(holiday && !holiday.ozel_ders_aktif);
    const timeInvalid = !planDate || !planStart || !planEnd || planEnd <= planStart;
    const isTeacherDebt = isInstitutionDebt(detail);
    const waiveInvalid = isTeacherDebt && !waiveReason.trim();
    const oturumUrl = `${oturumHrefBase}?date=${detail.session_date.slice(0, 10)}&oturum_id=${detail.id}`;
    const logs = detail.bildirimler || [];

    return (
      <aside className="owb-insp" aria-label="Telafi çözüm paneli">
        {!inDrawer ? (
          <div className="owb-insp-head">
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3, flexWrap: 'wrap' }}>
                <span className={`owb-dot ${isTeacherDebt ? 'is-miss' : detail.oturum_turu === 'TELAFI' ? 'is-makeup' : 'is-overdue'}`} />
                <span style={{ fontSize: '0.73rem', fontWeight: 680, color: 'var(--owb-muted)' }}>
                  {tab === 'kuyruk'
                    ? telafiSourceLabel(detail)
                    : detail.durum_display}
                </span>
                {tab === 'kuyruk' && (
                  <span className={`tfw-age-badge is-${ageMeta.tone}`}>{ageDays} gün</span>
                )}
              </div>
              <h2>{detail.ogrenci_ad}</h2>
              <p className="owb-insp-sub">
                {resolveDersLabel(detail, useKisaAd)} · {dayjs(detail.session_date).format('D MMM ddd')}{' '}
                {(detail.start_time || '').slice(0, 5)}–{(detail.end_time || '').slice(0, 5)}
              </p>
            </div>
            <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onCloseFocus} aria-label="Özete dön">
              <X size={14} />
            </button>
          </div>
        ) : (
          <div className="owb-insp-section" style={{ paddingTop: 4, gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className={`owb-dot ${isTeacherDebt ? 'is-miss' : detail.oturum_turu === 'TELAFI' ? 'is-makeup' : 'is-overdue'}`} />
              <span style={{ fontSize: '0.74rem', fontWeight: 680, color: 'var(--owb-muted)' }}>
                {tab === 'kuyruk' ? telafiSourceLabel(detail) : detail.durum_display}
              </span>
              {tab === 'kuyruk' && (
                <span className={`tfw-age-badge is-${ageMeta.tone}`}>{ageDays} gün</span>
              )}
            </div>
            <p className="owb-insp-sub" style={{ margin: 0 }}>
              {resolveDersLabel(detail, useKisaAd)} · {dayjs(detail.session_date).format('D MMM ddd')}{' '}
              {(detail.start_time || '').slice(0, 5)}–{(detail.end_time || '').slice(0, 5)}
            </p>
          </div>
        )}

        {/* Linked source/makeup info & jump link */}
        <div className="owb-insp-section" style={{ gap: 6 }}>
          <dl className="owb-inline-kv">
            <dt>Öğretmen</dt>
            <dd>{detail.ogretmen_ad}</dd>
            <dt>Derslik</dt>
            <dd>{detail.oda_ad || 'Atanmadı'}</dd>
            {detail.sebep_display && (
              <>
                <dt>Sebep</dt>
                <dd>{detail.sebep_display}</dd>
              </>
            )}
          </dl>
          {detail.kaynak_oturum && (
            <div className="tfw-chain-card">
              <span>
                <Repeat2 size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
                Kaynak: {dayjs(detail.kaynak_oturum.session_date).format('DD.MM.YYYY')} {detail.kaynak_oturum.start_time}
              </span>
              <Link
                href={`${oturumHrefBase}?date=${detail.kaynak_oturum.session_date.slice(0, 10)}&oturum_id=${detail.kaynak_oturum.id}`}
                className="tfw-row-link"
              >
                Aç <ArrowUpRight size={12} />
              </Link>
            </div>
          )}
          <Link href={oturumUrl} className="tfw-row-link" style={{ alignSelf: 'flex-start' }}>
            Oturum &amp; Yoklama ekranında aç <ArrowUpRight size={12} />
          </Link>
        </div>

        {/* Direct phone call / copy (User decision #3) */}
        <ContactBlock detail={detail} onCopy={onCopyPhone} />

        {/* ---------- QUEUE: Inline smart scheduling ---------- */}
        {tab === 'kuyruk' && canWrite && detail.telafi_durumu === 'BEKLENIYOR' && (
          <>
            <div className="owb-insp-section">
              <div className="owb-insp-label">
                <span><Sparkles size={12} style={{ verticalAlign: -2, marginRight: 4 }} />Önerilen boş saatler</span>
                {suggestionsLoading && <span style={{ fontWeight: 500 }}>taranıyor…</span>}
              </div>
              {suggestionsLoading ? (
                <div className="owb-mini-list">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="owb-skel" style={{ height: 32, borderRadius: 7 }} />
                  ))}
                </div>
              ) : suggestions.length === 0 ? (
                <span style={{ fontSize: '0.74rem', color: 'var(--owb-muted)' }}>
                  Önümüzdeki 10 günde bu öğretmen ve öğrenci için uygun boş saat bulunamadı (izin, mesai, sınıf ve birebir dersler kontrol edildi).
                </span>
              ) : (
                <div className="owb-suggest-list">
                  {suggestions.map((s) => (
                    <button
                      key={`${s.session_date}-${s.start_time}`}
                      type="button"
                      className="owb-suggest-btn"
                      onClick={() => {
                        setPlanDate(s.session_date);
                        setPlanStart(s.start_time);
                        setPlanEnd(s.end_time);
                      }}
                    >
                      <span>{dayjs(s.session_date).format('D MMM ddd')} · {s.start_time}–{s.end_time}</span>
                      <span className="owb-suggest-cta">Seç</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="owb-insp-section">
              <div className="owb-insp-label"><span>Telafi planlama</span></div>

              <div className="owb-field">
                <label htmlFor={`${uid}-date`}>Tarih</label>
                <AppDatePicker
                  id={`${uid}-date`}
                  ariaLabel="Telafi tarihi"
                  allowClear={false}
                  value={planDate}
                  onChange={setPlanDate}
                />
              </div>

              {blockedHoliday && holiday && (
                <div className="owb-note-box is-overdue">
                  <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>Resmi tatil: <strong>{holiday.title}</strong>. Başka bir tarih seçin.</span>
                </div>
              )}

              <div className="owb-field-grid">
                <div className="owb-field">
                  <label htmlFor={`${uid}-st`}>Başlangıç</label>
                  <QuickTimePicker
                    id={`${uid}-st`}
                    ariaLabel="Telafi başlangıç saati"
                    required
                    value={planStart}
                    onChange={setPlanStart}
                  />
                </div>
                <div className="owb-field">
                  <label htmlFor={`${uid}-et`}>Bitiş</label>
                  <QuickTimePicker
                    id={`${uid}-et`}
                    ariaLabel="Telafi bitiş saati"
                    required
                    value={planEnd}
                    onChange={setPlanEnd}
                  />
                </div>
              </div>

              <div className="owb-field">
                <span className="owb-field-label" id={`${uid}-tlbl`}>Öğretmen (ikame seçebilirsiniz)</span>
                <AuraSelect
                  size="sm"
                  ariaLabel="Telafi öğretmeni"
                  value={planTeacher}
                  onChange={setPlanTeacher}
                  options={teacherChoices.options}
                />
                {teacherChoices.hasCatalog && (
                  <button
                    type="button"
                    className="owb-link-btn"
                    style={{ color: 'var(--owb-muted)', paddingLeft: 0, alignSelf: 'flex-start', fontSize: '0.7rem' }}
                    onClick={() => setShowAllTeachers((v) => !v)}
                  >
                    {showAllTeachers
                      ? 'Sadece bu dersin öğretmenlerini göster'
                      : `Diğer personeli de göster (${teacherChoices.totalCount})`}
                  </button>
                )}
              </div>

              {planTeacher && planDate && (
                <div className="tfw-occupancy">
                  <strong>{dayjs(planDate).format('DD.MM.YYYY')} Öğretmen Doluluğu</strong>
                  {occupancyLoading ? (
                    <span>Kontrol ediliyor…</span>
                  ) : occupancy.length === 0 ? (
                    <span>Bu gün kayıtlı dersi yok (müsait).</span>
                  ) : (
                    <div className="tfw-occupancy-pills">
                      {occupancy.map((blk, i) => (
                        <span key={`${blk.start_time}-${i}`} className={`tfw-occ-pill${blk.kind === 'sinif' ? ' is-sinif' : ''}`}>
                          {blk.start_time}–{blk.end_time} · {blk.kind === 'sinif' ? 'Sınıf' : 'Özel'}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="owb-field">
                <span className="owb-field-label">Derslik</span>
                <AuraSelect
                  size="sm"
                  ariaLabel="Telafi dersliği"
                  value={planOda}
                  onChange={setPlanOda}
                  options={[
                    { value: '', label: 'Atanmadı' },
                    ...(meta?.odalar || []).map((o) => ({ value: String(o.id), label: o.ad })),
                  ]}
                />
              </div>

              <label className="owb-check-line" htmlFor={`${uid}-send-wa`} style={{ fontSize: '0.76rem' }}>
                <input
                  id={`${uid}-send-wa`}
                  name="send-whatsapp"
                  type="checkbox"
                  checked={sendWa}
                  onChange={(e) => setSendWa(e.target.checked)}
                />
                Veliye WhatsApp bilgilendirmesi gönder
              </label>

              {sendWa && (
                <>
                  <textarea
                    id={`${uid}-veli-notu`}
                    name="veli-ek-bilgi"
                    aria-label="Veliye ek bilgi (isteğe bağlı)"
                    className="owb-textarea"
                    rows={2}
                    placeholder="Veliye ek bilgi (isteğe bağlı)…"
                    value={veliNotu}
                    onChange={(e) => setVeliNotu(e.target.value)}
                  />
                  <button
                    type="button"
                    className="owb-link-btn"
                    style={{ color: 'var(--owb-accent-ink)', paddingLeft: 0, alignSelf: 'flex-start' }}
                    onClick={() => setShowWaPreview((v) => !v)}
                  >
                    <MessageSquare size={12} /> {showWaPreview ? 'Önizlemeyi gizle' : 'WhatsApp mesajını önizle'}
                  </button>
                  {showWaPreview && (
                    <WhatsAppPreviewBubble text={waPreviewText} className="od-wa-preview" />
                  )}
                </>
              )}

              <button
                type="button"
                className="owb-btn owb-btn-primary"
                disabled={busy || blockedHoliday || timeInvalid || !planTeacher}
                onClick={() =>
                  void onCreateTelafi(detail.id, {
                    session_date: planDate,
                    start_time: planStart,
                    end_time: planEnd,
                    ogretmen_id: Number(planTeacher),
                    oda_id: planOda ? Number(planOda) : null,
                    send_whatsapp: sendWa,
                    veli_notu: sendWa ? veliNotu.trim() : '',
                  })
                }
              >
                <CalendarPlus size={14} strokeWidth={2.2} />
                {busy ? 'Planlanıyor…' : 'Telafiyi Planla'}
              </button>
            </div>

            {/* Waive section (User decision #2: reason required for teacher-caused debt) */}
            <div className="owb-insp-section">
              {!waiveOpen ? (
                <button
                  type="button"
                  className="owb-btn owb-btn-sm owb-btn-ghost"
                  style={{ alignSelf: 'flex-start', color: 'var(--owb-miss-ink)' }}
                  onClick={() => setWaiveOpen(true)}
                >
                  <X size={13} /> Telafiden Vazgeç
                </button>
              ) : (
                <div className={`tfw-waive-box${isTeacherDebt ? '' : ' is-warn'}`}>
                  <div className="tfw-waive-head">
                    <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>
                      {isTeacherDebt
                        ? 'Dikkat: Öğretmen kaynaklı (kurum borcu) bir dersten vazgeçiyorsunuz. Kısa gerekçe zorunludur.'
                        : 'Telafi beklentisi kapatılacak; kaynak yoklama kaydı korunur.'}
                    </span>
                  </div>
                  <textarea
                    id={`${uid}-waive-reason`}
                    name="vazgecme-gerekce"
                    aria-label={isTeacherDebt ? 'Vazgeçme gerekçesi (zorunlu)' : 'Vazgeçme gerekçesi (isteğe bağlı)'}
                    className="owb-textarea"
                    rows={2}
                    placeholder={isTeacherDebt ? 'Gerekçe yazın (zorunlu)…' : 'Gerekçe (isteğe bağlı)…'}
                    value={waiveReason}
                    onChange={(e) => setWaiveReason(e.target.value)}
                  />
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="owb-btn owb-btn-sm"
                      onClick={() => setWaiveOpen(false)}
                    >
                      İptal
                    </button>
                    <button
                      type="button"
                      className="owb-btn owb-btn-sm owb-btn-miss"
                      disabled={busy || waiveInvalid}
                      onClick={() => void onWaiveOne(detail, waiveReason.trim())}
                    >
                      Vazgeçmeyi Onayla
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* ---------- PLANNED: Quick actions + Reschedule ---------- */}
        {tab === 'planlanan' && canWrite && detail.durum === 'PLANLANDI' && (
          <div className="owb-insp-section">
            <div className="owb-insp-label"><span>Telafi işlemleri</span></div>
            <div className="owb-field-grid">
              <button
                type="button"
                className="owb-btn owb-btn-done"
                disabled={busy}
                onClick={() => void onMarkPlannedStatus(detail.id, 'ISLENDI')}
              >
                <Check size={14} strokeWidth={2.3} /> İşlendi
              </button>
              <button
                type="button"
                className="owb-btn owb-btn-miss"
                disabled={busy}
                onClick={() => void onMarkPlannedStatus(detail.id, 'IPTAL')}
              >
                <X size={14} strokeWidth={2.2} /> İptal (Borca Dön)
              </button>
            </div>

            <div className="owb-insp-label" style={{ marginTop: 6 }}><span>Yeniden planla</span></div>
            <AppDatePicker
              id={`${uid}-rdate`}
              ariaLabel="Yeni telafi tarihi"
              allowClear={false}
              value={planDate}
              onChange={setPlanDate}
            />
            {blockedHoliday && holiday && (
              <div className="owb-note-box is-overdue">
                <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>Resmi tatil: <strong>{holiday.title}</strong>. Başka bir tarih seçin.</span>
              </div>
            )}
            <div className="owb-field-grid">
              <QuickTimePicker id={`${uid}-rst`} ariaLabel="Yeni başlangıç saati" required value={planStart} onChange={setPlanStart} />
              <QuickTimePicker id={`${uid}-ret`} ariaLabel="Yeni bitiş saati" required value={planEnd} onChange={setPlanEnd} />
            </div>
            <AuraSelect
              size="sm"
              ariaLabel="Yeni öğretmen"
              value={planTeacher}
              onChange={setPlanTeacher}
              options={teacherChoices.options}
            />
            <AuraSelect
              size="sm"
              ariaLabel="Yeni derslik"
              value={planOda}
              onChange={setPlanOda}
              options={[
                { value: '', label: 'Atanmadı' },
                ...(meta?.odalar || []).map((o) => ({ value: String(o.id), label: o.ad })),
              ]}
            />
            <button
              type="button"
              className="owb-btn owb-btn-sm owb-btn-primary"
              disabled={busy || timeInvalid || blockedHoliday}
              onClick={() =>
                void onUpdatePlanned(detail.id, {
                  session_date: planDate,
                  start_time: planStart,
                  end_time: planEnd,
                  ogretmen_id: Number(planTeacher),
                  oda_id: planOda ? Number(planOda) : null,
                })
              }
            >
              Değişiklikleri Kaydet
            </button>
          </div>
        )}

        {/* ---------- WAIVED: Audit note + Restore ---------- */}
        {tab === 'vazgecilen' && (
          <div className="owb-insp-section">
            <div className="owb-insp-label"><span>Vazgeçme / işlem geçmişi</span></div>
            <pre className="tfw-audit-pre">{detail.notes || 'Ek not bulunmuyor.'}</pre>
            {canWrite && (
              <button
                type="button"
                className="owb-btn owb-btn-primary"
                disabled={busy}
                onClick={() => void onRestoreWaived(detail)}
              >
                <Undo2 size={14} strokeWidth={2.2} /> Kuyruğa Geri Al
              </button>
            )}
          </div>
        )}

        {/* Notification history */}
        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>WhatsApp &amp; Bildirim geçmişi</span>
            <span className="owb-tnum">{detailLoading ? '…' : logs.length}</span>
          </div>
          {logs.length === 0 ? (
            <span style={{ fontSize: '0.75rem', color: 'var(--owb-muted)' }}>
              Henüz gönderilmiş bildirim yok.
            </span>
          ) : (
            <div className="owb-mini-list">
              {logs.map((b) => {
                const open = expandedLogId === b.id;
                return (
                  <div key={b.id} className="owb-wa-box">
                    <button
                      type="button"
                      className="owb-link-btn"
                      style={{ justifyContent: 'space-between', width: '100%', padding: 0 }}
                      onClick={() => setExpandedLogId(open ? null : b.id)}
                    >
                      <span style={{ fontSize: '0.75rem', fontWeight: 650, color: 'var(--owb-ink)' }}>
                        {b.event_label || b.event_key}
                      </span>
                      <span className={`owb-tag${b.status === 'FAILED' ? ' is-miss' : b.status === 'READ' ? ' is-live' : ' is-done'}`}>
                        {b.status_display || b.status}
                      </span>
                    </button>
                    {open && b.body && <p className="owb-wa-body-text">{b.body}</p>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    );
  }

  // ---------- MODE: OVERVIEW (Idle) ----------
  return (
    <aside className="owb-insp" aria-label="Telafi özeti">
      {!inDrawer && (
        <div className="owb-insp-head">
          <div>
            <h2>Telafi Özeti</h2>
            <p className="owb-insp-sub">Kayıt seçip önerilen boş saatten tek tıkla planlayın</p>
          </div>
        </div>
      )}

      <div className="owb-insp-section">
        <div className="owb-kpi-grid">
          <div className="owb-kpi-cell" style={{ cursor: 'default' }}>
            <span className={`owb-kpi-val${overviewStats.kurum > 0 ? ' is-miss' : ''}`}>
              {overviewStats.kurum}
            </span>
            <span className="owb-kpi-lbl">Kurum borcu (Öğrt.)</span>
          </div>
          <div className="owb-kpi-cell" style={{ cursor: 'default' }}>
            <span className="owb-kpi-val is-overdue">{overviewStats.ogrenci}</span>
            <span className="owb-kpi-lbl">Öğrenci kaynaklı</span>
          </div>
          <div className="owb-kpi-cell" style={{ cursor: 'default' }}>
            <span className={`owb-kpi-val${overviewStats.stale60 > 0 ? ' is-miss' : ''}`}>
              {overviewStats.stale60}
            </span>
            <span className="owb-kpi-lbl">60+ gün bekleyen</span>
          </div>
          <div className="owb-kpi-cell" style={{ cursor: 'default' }}>
            <span className="owb-kpi-val is-live">{overviewStats.avgAge}g</span>
            <span className="owb-kpi-lbl">Ort. bekleme</span>
          </div>
        </div>
      </div>

      {overviewStats.topStudents.length > 0 && (
        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>En çok bekleyen öğrenciler</span>
            <span>filtrele</span>
          </div>
          <div className="owb-mini-list">
            {overviewStats.topStudents.map(([name, cnt]) => (
              <button
                key={name}
                type="button"
                className="tfw-top-item"
                onClick={() => onPickStudentFilter(name)}
              >
                <strong>{name}</strong>
                <span>{cnt} ders</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {overviewStats.topTeachers.length > 0 && (
        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>Öğretmen yoğunluğu</span>
            <span>filtrele</span>
          </div>
          <div className="owb-mini-list">
            {overviewStats.topTeachers.map((t) => (
              <button
                key={t.id}
                type="button"
                className="tfw-top-item"
                onClick={() => onPickTeacherFilter(t.id)}
              >
                <strong>{t.name}</strong>
                <span>{t.count} ders</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="owb-insp-section">
        <span style={{ fontSize: '0.73rem', color: 'var(--owb-muted)', lineHeight: 1.45 }}>
          <RotateCcw size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
          Öğretmen kaynaklı derslerden vazgeçmek için kısa gerekçe zorunludur. Vazgeçilen borçlar <strong>Vazgeçilen</strong> sekmesinden geri alınabilir.
        </span>
      </div>
    </aside>
  );
}
