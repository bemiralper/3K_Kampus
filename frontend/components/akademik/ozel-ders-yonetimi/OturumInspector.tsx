'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { AppDatePicker } from '@/components/ui';
import { WhatsAppPreviewBubble } from '@/components/communication';
import '@/components/communication/communication.css';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCheck,
  Clock,
  Download,
  Lock,
  MessageSquare,
  Repeat2,
  Send,
  Sparkles,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import {
  fetchTelafiOnerileri,
  resolveDersLabel,
  type BirebirOturum,
  type OturumOzetSayac,
  type OzelDersMeta,
  type OzelDersTatil,
  type SetOturumDurumPayload,
  type TelafiSlotOneri,
  type UpdateOturumPayload,
} from '@/lib/ozel-ders-api';
import { fetchEtkilenenDersler, type EtkilenenDers } from '@/lib/takvim-api';
import {
  formatOzelDersSaati,
  formatOzelDersTarihi,
  OZEL_DERS_WHATSAPP_TEMPLATES,
  ozelDersEventKey,
  resolveOzelDersTemplate,
} from '@/lib/ozel-ders-whatsapp-templates';
import { QuickTimePicker, feeStatus } from './ozelDersUi';
import {
  defaultSendWhatsapp,
  isFutureSession,
  isHakedisLocked,
  needsSebep,
  needsTelafiChoice,
  OTURUM_DURUM_LABELS,
  SEBEP_OPTIONS,
  TELAFI_DURUM_LABEL,
  yoklamaActionButtons,
} from './oturumDurum';
import { getSessionPhase, phaseDotClass } from './oturumUtils';
import { filterTeachersForDers } from './teacherFilter';

dayjs.locale('tr');

type Props = {
  mode: 'overview' | 'detail' | 'bulk' | 'holiday';
  inDrawer?: boolean;
  detail: BirebirOturum | null;
  detailLoading: boolean;
  initialPendingDurum?: string | null;
  onClearPendingDurum?: () => void;
  checkedSessions: BirebirOturum[];
  onUncheckOne: (id: number) => void;
  onClearChecked: () => void;
  holiday: OzelDersTatil | null;
  onCloseFocus: () => void;
  ozet: OturumOzetSayac | null;
  rows: BirebirOturum[];
  meta: OzelDersMeta | null;
  useKisaAd: boolean;
  waOnIslendi: boolean;
  onToggleWaOnIslendi: () => void;
  canWrite: boolean;
  busy: boolean;
  pdfBusy: boolean;
  onSetDurum: (id: number, payload: SetOturumDurumPayload) => Promise<void>;
  onSendWhatsappNow: (oturum: BirebirOturum, veliNotu?: string) => Promise<void>;
  onUpdateOturum: (id: number, payload: UpdateOturumPayload) => Promise<void>;
  onQuickCreateTelafi: (
    kaynakId: number,
    slot: { session_date: string; start_time: string; end_time: string; send_whatsapp: boolean },
  ) => Promise<void>;
  onBulkApprove: (ids: number[], sendWhatsapp: boolean) => Promise<void>;
  onBulkTeacher: (ids: number[], teacherId: number) => Promise<void>;
  onExportSelectedPdf: (sessions: BirebirOturum[]) => void;
  onJumpOturum: (id: number) => void;
  onJumpOverdue: () => void;
  onJumpToday: () => void;
  onOpenQuickClose: () => void;
  onOpenTelafiFilter: () => void;
};

function sebepText(kod: string, aciklama: string): string {
  const opt = SEBEP_OPTIONS.find((o) => o.value === kod);
  if (kod === 'DIGER' && aciklama.trim()) return aciklama.trim();
  if (opt && aciklama.trim()) return `${opt.label} — ${aciklama.trim()}`;
  return aciklama.trim() || opt?.label || '';
}

const DURUM_CHOICES = [
  { key: 'ISLENDI', label: 'İşlendi', cls: 'is-done' },
  { key: 'OGRENCI_GELMEDI', label: 'Öğrenci Gelmedi', cls: 'is-miss' },
  { key: 'OGRETMEN_GELMEDI', label: 'Öğretmen Gelmedi', cls: 'is-miss' },
  { key: 'IPTAL', label: 'İptal', cls: 'is-cancel' },
  { key: 'PLANLANDI', label: 'Planlandıya Al', cls: 'is-reset' },
] as const;

export default function OturumInspector(props: Props) {
  const {
    mode,
    inDrawer = false,
    detail,
    detailLoading,
    initialPendingDurum,
    onClearPendingDurum,
    checkedSessions,
    onUncheckOne,
    onClearChecked,
    holiday,
    onCloseFocus,
    ozet,
    rows,
    meta,
    useKisaAd,
    waOnIslendi,
    onToggleWaOnIslendi,
    canWrite,
    busy,
    pdfBusy,
    onSetDurum,
    onSendWhatsappNow,
    onUpdateOturum,
    onQuickCreateTelafi,
    onBulkApprove,
    onBulkTeacher,
    onExportSelectedPdf,
    onJumpOturum,
    onJumpOverdue,
    onJumpToday,
    onOpenQuickClose,
    onOpenTelafiFilter,
  } = props;

  const uid = useId();
  const [pendingDurum, setPendingDurum] = useState<string | null>(null);
  const [sebepKodu, setSebepKodu] = useState('');
  const [sebepAciklama, setSebepAciklama] = useState('');
  const [telafiChoice, setTelafiChoice] = useState<'BEKLENIYOR' | 'GEREKMIYOR'>('BEKLENIYOR');
  const [sendWa, setSendWa] = useState(false);
  const [veliNotu, setVeliNotu] = useState('');
  const [showWaPreview, setShowWaPreview] = useState(false);
  const [showCurrentWaPreview, setShowCurrentWaPreview] = useState(false);
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
  const [retroVeliNotu, setRetroVeliNotu] = useState('');

  const [editDate, setEditDate] = useState('');
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editTeacher, setEditTeacher] = useState('');
  const [editOda, setEditOda] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [showScheduleEdit, setShowScheduleEdit] = useState(false);

  const [suggestions, setSuggestions] = useState<TelafiSlotOneri[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [telafiSendWa, setTelafiSendWa] = useState(true);

  const [bulkWa, setBulkWa] = useState(false);
  const [bulkTeacherId, setBulkTeacherId] = useState('');
  const [showAllBulkTeachers, setShowAllBulkTeachers] = useState(false);
  const [showAllEditTeachers, setShowAllEditTeachers] = useState(false);

  const [holidayItems, setHolidayItems] = useState<EtkilenenDers[]>([]);
  const [holidayLoading, setHolidayLoading] = useState(false);

  const detailId = detail?.id ?? null;
  const detailDurum = detail?.durum ?? '';
  const detailDate = detail?.session_date ?? '';
  const detailStart = detail?.start_time ?? '';
  const detailEnd = detail?.end_time ?? '';
  const detailOgretmen = detail?.ogretmen ?? null;
  const detailOda = detail?.oda ?? null;
  const detailNotes = detail?.notes ?? '';
  const detailSebepKodu = detail?.sebep_kodu ?? '';
  const detailSebepAciklama = detail?.sebep_aciklama ?? '';
  const detailTelafiDurumu = detail?.telafi_durumu ?? '';

  // Sync detail fields on selection change
  useEffect(() => {
    if (!detailId) return;
    setEditDate(detailDate.slice(0, 10));
    setEditStart(detailStart.slice(0, 5));
    setEditEnd(detailEnd.slice(0, 5));
    setEditTeacher(String(detailOgretmen || ''));
    setEditOda(detailOda ? String(detailOda) : '');
    setEditNotes(detailNotes);
    setShowScheduleEdit(false);
    setShowWaPreview(false);
    setShowCurrentWaPreview(false);
    setExpandedLogId(null);
    setRetroVeliNotu('');
    setVeliNotu('');
    setSebepKodu(detailSebepKodu);
    setSebepAciklama(detailSebepAciklama);
    setTelafiChoice(detailTelafiDurumu === 'GEREKMIYOR' ? 'GEREKMIYOR' : 'BEKLENIYOR');
    setPendingDurum(null);
  }, [detailId, detailDurum, detailDate, detailStart, detailEnd, detailOgretmen, detailOda, detailNotes, detailSebepKodu, detailSebepAciklama, detailTelafiDurumu]);

  // Honour quick-absent trigger from agenda row
  useEffect(() => {
    if (initialPendingDurum && detail) {
      setPendingDurum(initialPendingDurum);
      setSendWa(defaultSendWhatsapp(initialPendingDurum));
      setSebepKodu(detail.sebep_kodu || '');
      setSebepAciklama(detail.sebep_aciklama || '');
      setTelafiChoice('BEKLENIYOR');
      onClearPendingDurum?.();
    }
  }, [initialPendingDurum, detail, onClearPendingDurum]);

  // Load smart free-slot suggestions when makeup is pending
  useEffect(() => {
    if (mode !== 'detail' || !detailId || !canWrite || detailTelafiDurumu !== 'BEKLENIYOR') {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    setSuggestionsLoading(true);
    fetchTelafiOnerileri(detailId, 5)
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
  }, [mode, detailId, detailTelafiDurumu, canWrite]);

  // Load affected holiday sessions without changing active date filter
  useEffect(() => {
    if (mode !== 'holiday' || !holiday?.date) return;
    let cancelled = false;
    setHolidayLoading(true);
    fetchEtkilenenDersler(holiday.date)
      .then((res) => {
        if (!cancelled) {
          setHolidayItems(res.success && res.data ? res.data.items || [] : []);
        }
      })
      .catch(() => {
        if (!cancelled) setHolidayItems([]);
      })
      .finally(() => {
        if (!cancelled) setHolidayLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, holiday?.date]);

  const activeTargetDurum = pendingDurum || '';
  const eventKey = activeTargetDurum ? ozelDersEventKey(activeTargetDurum, telafiChoice) : undefined;
  const waTemplate = eventKey ? OZEL_DERS_WHATSAPP_TEMPLATES[eventKey] : undefined;

  const waPreviewText = useMemo(() => {
    if (!waTemplate || !detail) return '';
    return resolveOzelDersTemplate(waTemplate.body, {
      ogrenci_ad: detail.ogrenci_ad || '…',
      ders_tarihi: formatOzelDersTarihi(detail.session_date),
      ders_saati: formatOzelDersSaati(detail.start_time),
      ders_adi: resolveDersLabel(detail, useKisaAd),
      ogretmen_ad: detail.ogretmen_ad || '',
      sebep: sebepText(sebepKodu, sebepAciklama) || '…',
      ek_bilgi: veliNotu.trim(),
      telafi_tarihi: '',
      telafi_saati: '',
    });
  }, [waTemplate, detail, useKisaAd, sebepKodu, sebepAciklama, veliNotu]);

  // Ortak ders varsa (örn. tümü Matematik-2) sadece o branş öğretmenlerini getir;
  // aksi halde sadece branşı/ders havuzu tanımlı gerçek öğretmenleri göster.
  const commonBulkDersId = useMemo(() => {
    const planli = checkedSessions.filter((r) => r.durum === 'PLANLANDI');
    if (planli.length === 0) return null;
    const first = planli[0].ders;
    return planli.every((r) => r.ders === first) ? first : null;
  }, [checkedSessions]);

  const bulkTeacherChoices = useMemo(
    () =>
      filterTeachersForDers(meta?.teachers || [], commonBulkDersId, {
        showAll: showAllBulkTeachers,
        emptyLabel: 'Öğretmen seçin',
      }),
    [meta?.teachers, commonBulkDersId, showAllBulkTeachers],
  );

  const editTeacherChoices = useMemo(
    () =>
      filterTeachersForDers(meta?.teachers || [], detail?.ders, {
        showAll: showAllEditTeachers,
        currentTeacherId: detail?.ogretmen,
      }),
    [meta?.teachers, detail?.ders, detail?.ogretmen, showAllEditTeachers],
  );

  const todayPendingList = useMemo(() => {
    const today = dayjs().format('YYYY-MM-DD');
    return rows
      .filter((r) => r.session_date.slice(0, 10) === today && r.durum === 'PLANLANDI')
      .slice(0, 5);
  }, [rows]);

  // ---------- MODE: BULK ----------
  if (mode === 'bulk') {
    const approvableIds = checkedSessions
      .filter((r) => r.durum === 'PLANLANDI' && !isFutureSession(r) && !isHakedisLocked(r) && !(r.telafi_oturum && r.telafi_oturum.durum !== 'IPTAL'))
      .map((r) => r.id);
    const reassignableIds = checkedSessions
      .filter((r) => r.durum === 'PLANLANDI' && !isHakedisLocked(r))
      .map((r) => r.id);

    return (
      <aside className="owb-insp" aria-label="Toplu işlem paneli">
        {!inDrawer ? (
          <div className="owb-insp-head">
            <div>
              <h2>{checkedSessions.length} oturum seçili</h2>
              <p className="owb-insp-sub">Onaylamadan önce istisnaları çıkarabilirsiniz</p>
            </div>
            <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onClearChecked}>
              <X size={14} /> Temizle
            </button>
          </div>
        ) : (
          <div className="owb-insp-section" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--owb-muted)' }}>
              Onaylamadan önce istisnaları çıkarabilirsiniz
            </span>
            <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onClearChecked}>
              <X size={13} /> Temizle
            </button>
          </div>
        )}

        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>Seçilen dersler</span>
            <span className="owb-tnum">{checkedSessions.length}</span>
          </div>
          <div className="owb-mini-list" style={{ maxHeight: 240, overflowY: 'auto' }}>
            {checkedSessions.map((r) => (
              <div key={r.id} className="owb-mini-row">
                <div className="owb-mini-row-info">
                  <strong>{r.ogrenci_ad}</strong>
                  <span>
                    {dayjs(r.session_date).format('D MMM')} {(r.start_time || '').slice(0, 5)} · {resolveDersLabel(r, useKisaAd)}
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
          <>
            <div className="owb-insp-section">
              <div className="owb-insp-label">
                <span>Toplu İşlendi Onayı</span>
                <span className="owb-tnum">{approvableIds.length} uygun</span>
              </div>
              <label className="owb-check-line">
                <input
                  type="checkbox"
                  checked={bulkWa}
                  onChange={(e) => setBulkWa(e.target.checked)}
                />
                Velilere WhatsApp bildirimi gönder
              </label>
              <button
                type="button"
                className="owb-btn owb-btn-done"
                disabled={busy || approvableIds.length === 0}
                onClick={() => void onBulkApprove(approvableIds, bulkWa)}
              >
                <CheckCheck size={14} strokeWidth={2.2} />
                İşlendi Onayla ({approvableIds.length})
              </button>
              {approvableIds.length < checkedSessions.length && (
                <span style={{ fontSize: '0.72rem', color: 'var(--owb-muted)' }}>
                  Gelecek tarihli, kilitli veya zaten işlenmiş {checkedSessions.length - approvableIds.length} ders otomatik atlanır.
                </span>
              )}
            </div>

            <div className="owb-insp-section">
              <div className="owb-insp-label">
                <span>Toplu Öğretmen Devret</span>
                <span className="owb-tnum">{reassignableIds.length} planlı</span>
              </div>
              <AuraSelect
                size="sm"
                ariaLabel="Yeni öğretmen"
                placeholder="Öğretmen seçin"
                value={bulkTeacherId}
                onChange={setBulkTeacherId}
                options={bulkTeacherChoices.options}
              />
              {bulkTeacherChoices.hasCatalog && (
                <button
                  type="button"
                  className="owb-link-btn"
                  style={{ color: 'var(--owb-muted)', alignSelf: 'flex-start', paddingLeft: 0, fontSize: '0.71rem' }}
                  onClick={() => setShowAllBulkTeachers((v) => !v)}
                >
                  {showAllBulkTeachers
                    ? commonBulkDersId
                      ? 'Sadece bu dersin öğretmenlerini göster'
                      : 'Sadece öğretmenleri göster'
                    : `Diğer personeli de göster (${bulkTeacherChoices.totalCount})`}
                </button>
              )}
              <button
                type="button"
                className="owb-btn"
                disabled={busy || !bulkTeacherId || reassignableIds.length === 0}
                onClick={() => void onBulkTeacher(reassignableIds, Number(bulkTeacherId))}
              >
                <UserCheck size={14} strokeWidth={2} />
                Devret ({reassignableIds.length})
              </button>
            </div>
          </>
        )}

        <div className="owb-insp-section">
          <button
            type="button"
            className="owb-btn"
            disabled={pdfBusy || checkedSessions.length === 0}
            onClick={() => onExportSelectedPdf(checkedSessions)}
          >
            <Download size={14} strokeWidth={2} />
            {pdfBusy ? 'PDF hazırlanıyor…' : 'Seçilenler için Yoklama PDF'}
          </button>
        </div>
      </aside>
    );
  }

  // ---------- MODE: HOLIDAY ----------
  if (mode === 'holiday' && holiday) {
    return (
      <aside className="owb-insp" aria-label="Tatil etkisi paneli">
        <div className="owb-insp-head">
          <div>
            <h2>{holiday.title}</h2>
            <p className="owb-insp-sub">
              {dayjs(holiday.date).format('D MMMM YYYY, dddd')} ·{' '}
              {holiday.ozel_ders_aktif ? 'Özel ders devam ediyor' : 'Özel ders tatil'}
            </p>
          </div>
          <button type="button" className="owb-btn owb-btn-sm owb-btn-ghost" onClick={onCloseFocus} aria-label="Özete dön">
            <X size={14} />
          </button>
        </div>

        <div className="owb-insp-section">
          <div className={`owb-note-box ${holiday.ozel_ders_aktif ? 'is-done' : 'is-overdue'}`}>
            <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              {holiday.ozel_ders_aktif
                ? 'Kurum kararıyla bu tatil gününde özel dersler işlenmeye devam eder.'
                : 'Tarih filtreniz bozulmadan etkilenen dersleri aşağıda inceleyebilirsiniz. Devam kararı için Resmi Tatiller ekranını kullanın.'}
            </span>
          </div>
        </div>

        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>Etkilenen dersler</span>
            <span className="owb-tnum">{holidayItems.length}</span>
          </div>
          {holidayLoading ? (
            <div className="owb-mini-list">
              {[0, 1, 2].map((i) => (
                <div key={i} className="owb-skel" style={{ height: 42, borderRadius: 7 }} />
              ))}
            </div>
          ) : holidayItems.length === 0 ? (
            <span style={{ fontSize: '0.78rem', color: 'var(--owb-muted)' }}>
              Bu güne denk gelen aktif ders veya slot bulunamadı.
            </span>
          ) : (
            <div className="owb-mini-list" style={{ maxHeight: 380, overflowY: 'auto' }}>
              {holidayItems.map((item) => {
                const key = item.oturum_id ? `o-${item.oturum_id}` : `s-${item.slot_id}-${item.program_id}`;
                return (
                  <div key={key} className="owb-mini-row">
                    <div className="owb-mini-row-info">
                      <strong>{item.ogrenci_ad}</strong>
                      <span>
                        {item.start_time}–{item.end_time} · {item.ders_kisa_ad || item.ders_ad} · {item.ogretmen_ad}
                      </span>
                    </div>
                    {item.oturum_id ? (
                      <button
                        type="button"
                        className="owb-link-btn"
                        style={{ color: 'var(--owb-accent-ink)', flexShrink: 0 }}
                        onClick={() => onJumpOturum(item.oturum_id!)}
                      >
                        Aç <ArrowRight size={11} />
                      </button>
                    ) : (
                      <span className="owb-tag">Slot</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    );
  }

  // ---------- MODE: DETAIL ----------
  if (mode === 'detail' && detail) {
    const phase = getSessionPhase(detail);
    const locked = isHakedisLocked(detail);
    const future = isFutureSession(detail);
    const allowedSet = new Set(yoklamaActionButtons(detail));
    const fee = feeStatus(detail);
    const canEditSchedule = canWrite && detail.durum === 'PLANLANDI' && !locked;
    const sebepRequired = Boolean(pendingDurum && needsSebep(pendingDurum));
    const sebepInvalid =
      sebepRequired && (!sebepKodu || (sebepKodu === 'DIGER' && !sebepAciklama.trim()));
    const telafiRequired = Boolean(pendingDurum && needsTelafiChoice(pendingDurum));
    const showWaField = Boolean(
      pendingDurum &&
        ['ISLENDI', 'ONLINE', 'OGRETMEN_GELMEDI', 'OGRENCI_GELMEDI', 'IPTAL'].includes(pendingDurum),
    );
    const scheduleDirty =
      editDate !== detail.session_date.slice(0, 10) ||
      editStart !== (detail.start_time || '').slice(0, 5) ||
      editEnd !== (detail.end_time || '').slice(0, 5) ||
      editTeacher !== String(detail.ogretmen || '') ||
      editOda !== (detail.oda ? String(detail.oda) : '');
    const notesDirty = editNotes !== (detail.notes || '');

    const handleDurumClick = (key: string) => {
      if (!canWrite || busy) return;
      if (key === 'PLANLANDI') {
        void onSetDurum(detail.id, { durum: 'PLANLANDI' });
        return;
      }
      if (key === 'ISLENDI' && !pendingDurum) {
        if (detail.durum === 'ISLENDI') return;
        void onSetDurum(detail.id, { durum: 'ISLENDI', send_whatsapp: waOnIslendi });
        return;
      }
      setPendingDurum(key);
      setSendWa(defaultSendWhatsapp(key));
      setVeliNotu('');
      setShowWaPreview(false);
    };

    const currentEventKey = ozelDersEventKey(detail.durum, detail.telafi_durumu);
    const currentWaTemplate = currentEventKey
      ? OZEL_DERS_WHATSAPP_TEMPLATES[currentEventKey]
      : undefined;
    const currentWaPreviewText = currentWaTemplate
      ? resolveOzelDersTemplate(currentWaTemplate.body, {
          ogrenci_ad: detail.ogrenci_ad || '…',
          ders_tarihi: formatOzelDersTarihi(detail.session_date),
          ders_saati: formatOzelDersSaati(detail.start_time),
          ders_adi: resolveDersLabel(detail, useKisaAd),
          ogretmen_ad: detail.ogretmen_ad || '',
          sebep: sebepText(detail.sebep_kodu, detail.sebep_aciklama) || '…',
          ek_bilgi: retroVeliNotu.trim(),
          telafi_tarihi: '',
          telafi_saati: '',
        })
      : '';
    const hasCurrentEventLog = Boolean(
      currentEventKey && (detail.bildirimler || []).some((b) => b.event_key === currentEventKey),
    );
    const islendiPreviewText = resolveOzelDersTemplate(
      OZEL_DERS_WHATSAPP_TEMPLATES['ozel_ders.islendi'].body,
      {
        ogrenci_ad: detail.ogrenci_ad || '…',
        ders_tarihi: formatOzelDersTarihi(detail.session_date),
        ders_saati: formatOzelDersSaati(detail.start_time),
        ders_adi: resolveDersLabel(detail, useKisaAd),
        ogretmen_ad: detail.ogretmen_ad || '',
      },
    );

    const submitPendingDurum = async () => {
      if (!pendingDurum || sebepInvalid) return;
      const payload: SetOturumDurumPayload = {
        durum: pendingDurum,
        notes: editNotes.trim(),
        send_whatsapp: sendWa,
      };
      if (sebepRequired) {
        payload.sebep_kodu = sebepKodu;
        if (sebepAciklama.trim()) payload.sebep_aciklama = sebepAciklama.trim();
      }
      if (telafiRequired) payload.telafi_durumu = telafiChoice;
      if (sendWa && veliNotu.trim() && eventKey === 'ozel_ders.iptal') {
        payload.veli_notu = veliNotu.trim();
      }
      await onSetDurum(detail.id, payload);
      setPendingDurum(null);
    };

    return (
      <aside className="owb-insp" aria-label="Oturum detayı">
        {!inDrawer ? (
          <div className="owb-insp-head">
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 2 }}>
                <span className={`owb-dot ${phaseDotClass(phase, detail.oturum_turu)}`} />
                <span style={{ fontSize: '0.73rem', fontWeight: 680, color: 'var(--owb-muted)' }}>
                  {phase === 'overdue' ? 'Gecikmiş onay' : phase === 'live' ? 'Şu an devam ediyor' : detail.durum_display}
                </span>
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <span className={`owb-dot ${phaseDotClass(phase, detail.oturum_turu)}`} />
              <span style={{ fontSize: '0.75rem', fontWeight: 680, color: 'var(--owb-muted)' }}>
                {phase === 'overdue' ? 'Gecikmiş onay' : phase === 'live' ? 'Şu an devam ediyor' : detail.durum_display}
              </span>
            </div>
            <p className="owb-insp-sub" style={{ margin: 0 }}>
              {resolveDersLabel(detail, useKisaAd)} · {dayjs(detail.session_date).format('D MMM ddd')}{' '}
              {(detail.start_time || '').slice(0, 5)}–{(detail.end_time || '').slice(0, 5)}
            </p>
          </div>
        )}

        {/* Status controls */}
        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>Yoklama durumu</span>
            <span className="owb-tag">{fee.label}</span>
          </div>

          {locked && (
            <div className="owb-note-box is-overdue">
              <Lock size={13} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>Hakedişi onaylı veya bordroya işlenmiş. Değişiklik için önce Hakediş & Bordro sekmesinden onayı geri alın.</span>
            </div>
          )}

          {!locked && future && detail.durum === 'PLANLANDI' && (
            <div className="owb-note-box">
              <Clock size={13} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>Gelecek tarihli derste yoklama günü gelince açılır. İptal veya plan değişikliği yapabilirsiniz.</span>
            </div>
          )}

          <div className="owb-status-grid">
            {DURUM_CHOICES.map((c) => {
              const isCurrent = detail.durum === c.key;
              const isAllowed = allowedSet.has(c.key);
              const isPicked = pendingDurum === c.key;
              if (!isCurrent && !isAllowed && c.key !== 'PLANLANDI') return null;
              if (c.key === 'PLANLANDI' && detail.durum === 'PLANLANDI') return null;
              return (
                <button
                  key={c.key}
                  type="button"
                  disabled={!canWrite || busy || (!isAllowed && !isCurrent) || (isCurrent && c.key === 'PLANLANDI')}
                  className={`owb-status-btn ${c.cls}${isPicked || isCurrent ? ' is-active' : ''}`}
                  onClick={() => handleDurumClick(c.key)}
                >
                  {c.key === 'ISLENDI' && <Check size={13} strokeWidth={2.3} />}
                  {c.key === 'IPTAL' && <X size={13} strokeWidth={2.2} />}
                  {c.label}
                </button>
              );
            })}
          </div>

          {!pendingDurum && canWrite && detail.durum === 'PLANLANDI' && !locked && !future && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 2 }}>
              <label className="owb-check-line" style={{ fontSize: '0.75rem' }}>
                <input
                  type="checkbox"
                  checked={waOnIslendi}
                  onChange={onToggleWaOnIslendi}
                />
                İşlendi onayında veliye WhatsApp gönder
              </label>
              <button
                type="button"
                className="owb-link-btn"
                style={{ color: 'var(--owb-accent-ink)', paddingLeft: 0, alignSelf: 'flex-start' }}
                onClick={() => setShowCurrentWaPreview((v) => !v)}
              >
                <MessageSquare size={12} /> {showCurrentWaPreview ? 'İşlendi mesajını gizle' : 'İşlendi mesajını önizle'}
              </button>
              {showCurrentWaPreview && (
                <WhatsAppPreviewBubble text={islendiPreviewText} className="od-wa-preview" />
              )}
            </div>
          )}

          {/* Inline Sebep + Telafi + WhatsApp (No second drawer!) */}
          {pendingDurum && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 9,
                padding: 11,
                borderRadius: 8,
                border: '1px solid var(--owb-line-strong)',
                background: 'var(--owb-surface)',
                marginTop: 4,
              }}
            >
              <div className="owb-insp-label">
                <span>Kaydet: {OTURUM_DURUM_LABELS[pendingDurum] || pendingDurum}</span>
                <button
                  type="button"
                  className="owb-link-btn"
                  style={{ color: 'var(--owb-muted)' }}
                  onClick={() => setPendingDurum(null)}
                >
                  Vazgeç
                </button>
              </div>

              {sebepRequired && (
                <>
                  <div className="owb-chip-row" role="radiogroup" aria-label="Sebep">
                    {SEBEP_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`owb-choice-chip${sebepKodu === opt.value ? ' is-active' : ''}`}
                        onClick={() => setSebepKodu(opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {sebepKodu === 'DIGER' && (
                    <textarea
                      className="owb-textarea"
                      rows={2}
                      placeholder="Kısa sebep açıklaması (zorunlu)"
                      value={sebepAciklama}
                      onChange={(e) => setSebepAciklama(e.target.value)}
                    />
                  )}
                </>
              )}

              {telafiRequired && (
                <div className="owb-chip-row" role="radiogroup" aria-label="Telafi kararı">
                  <button
                    type="button"
                    className={`owb-choice-chip${telafiChoice === 'BEKLENIYOR' ? ' is-active' : ''}`}
                    onClick={() => setTelafiChoice('BEKLENIYOR')}
                  >
                    {TELAFI_DURUM_LABEL.BEKLENIYOR}
                  </button>
                  <button
                    type="button"
                    className={`owb-choice-chip${telafiChoice === 'GEREKMIYOR' ? ' is-active' : ''}`}
                    onClick={() => setTelafiChoice('GEREKMIYOR')}
                  >
                    {TELAFI_DURUM_LABEL.GEREKMIYOR}
                  </button>
                </div>
              )}

              {showWaField && (
                <>
                  <label className="owb-check-line">
                    <input
                      type="checkbox"
                      checked={sendWa}
                      onChange={(e) => setSendWa(e.target.checked)}
                    />
                    Veliye WhatsApp bildirimi gönder
                  </label>
                  {sendWa && eventKey === 'ozel_ders.iptal' && (
                    <textarea
                      className="owb-textarea"
                      rows={2}
                      placeholder="Veliye ek bilgi (isteğe bağlı)"
                      value={veliNotu}
                      onChange={(e) => setVeliNotu(e.target.value)}
                    />
                  )}
                  {sendWa && waTemplate && (
                    <div>
                      <button
                        type="button"
                        className="owb-link-btn"
                        style={{ color: 'var(--owb-accent-ink)', paddingLeft: 0 }}
                        onClick={() => setShowWaPreview((v) => !v)}
                      >
                        <MessageSquare size={12} /> {showWaPreview ? 'Önizlemeyi gizle' : 'WhatsApp mesajını önizle'}
                      </button>
                      {showWaPreview && (
                        <div style={{ marginTop: 6 }}>
                          <WhatsAppPreviewBubble text={waPreviewText} className="od-wa-preview" />
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              <button
                type="button"
                className="owb-btn owb-btn-sm owb-btn-primary"
                disabled={busy || sebepInvalid}
                onClick={() => void submitPendingDurum()}
              >
                {busy ? 'Kaydediliyor…' : 'Durumu Kaydet'}
              </button>
            </div>
          )}
        </div>

        {/* Smart Makeup Suggestions */}
        {canWrite && detail.telafi_durumu === 'BEKLENIYOR' && (
          <div className="owb-insp-section">
            <div className="owb-insp-label">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Repeat2 size={13} strokeWidth={2} /> Boş saat önerileri (Telafi)
              </span>
            </div>
            <label className="owb-check-line" style={{ fontSize: '0.74rem' }}>
              <input
                type="checkbox"
                checked={telafiSendWa}
                onChange={(e) => setTelafiSendWa(e.target.checked)}
              />
              Planlanınca veliye WhatsApp bildir
            </label>
            {suggestionsLoading ? (
              <div className="owb-skel" style={{ height: 34, borderRadius: 7 }} />
            ) : suggestions.length === 0 ? (
              <span style={{ fontSize: '0.75rem', color: 'var(--owb-muted)' }}>
                Önümüzdeki 10 günde ortak boş saat bulunamadı; Ders Ekle içinden manuel seçebilirsiniz.
              </span>
            ) : (
              <div className="owb-suggest-list">
                {suggestions.map((slot) => (
                  <button
                    key={`${slot.session_date}-${slot.start_time}`}
                    type="button"
                    className="owb-suggest-btn"
                    disabled={busy}
                    onClick={() =>
                      void onQuickCreateTelafi(detail.id, {
                        session_date: slot.session_date,
                        start_time: slot.start_time,
                        end_time: slot.end_time,
                        send_whatsapp: telafiSendWa,
                      })
                    }
                  >
                    <span>
                      {dayjs(slot.session_date).format('ddd D MMM')} · {slot.start_time}–{slot.end_time}
                    </span>
                    <span className="owb-suggest-cta">Planla</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Metadata & Schedule Edit */}
        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>Ders bilgileri</span>
            {canEditSchedule && (
              <button
                type="button"
                className="owb-link-btn"
                style={{ color: 'var(--owb-accent-ink)' }}
                onClick={() => setShowScheduleEdit((v) => !v)}
              >
                {showScheduleEdit ? 'Vazgeç' : 'Düzenle'}
              </button>
            )}
          </div>

          {!showScheduleEdit ? (
            <dl className="owb-inline-kv">
              <dt>Öğretmen</dt>
              <dd>{detail.ogretmen_ad || '—'}</dd>
              <dt>Derslik</dt>
              <dd>{detail.oda_ad || 'Atanmadı'}</dd>
              <dt>Süre / Tür</dt>
              <dd>
                {detail.sure_dk} dk · {detail.oturum_turu_display}
              </dd>
              {(detail.sebep_display || detail.sebep_aciklama) && (
                <>
                  <dt>Sebep</dt>
                  <dd>{detail.sebep_display || detail.sebep_aciklama}</dd>
                </>
              )}
              {detail.telafi_durumu && detail.telafi_durumu !== 'GEREKMIYOR' && (
                <>
                  <dt>Telafi</dt>
                  <dd>{detail.telafi_durumu_display || TELAFI_DURUM_LABEL[detail.telafi_durumu]}</dd>
                </>
              )}
            </dl>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <div className="owb-field">
                <label htmlFor={`${uid}-date`}>Tarih</label>
                <AppDatePicker
                  id={`${uid}-date`}
                  ariaLabel="Ders tarihi"
                  allowClear={false}
                  value={editDate}
                  onChange={setEditDate}
                />
              </div>
              <div className="owb-field-grid">
                <div className="owb-field">
                  <label htmlFor={`${uid}-st`}>Başlangıç</label>
                  <QuickTimePicker
                    id={`${uid}-st`}
                    ariaLabel="Başlangıç saati"
                    value={editStart}
                    onChange={setEditStart}
                  />
                </div>
                <div className="owb-field">
                  <label htmlFor={`${uid}-et`}>Bitiş</label>
                  <QuickTimePicker
                    id={`${uid}-et`}
                    ariaLabel="Bitiş saati"
                    value={editEnd}
                    onChange={setEditEnd}
                  />
                </div>
              </div>
              <div className="owb-field">
                <label>Öğretmen</label>
                <AuraSelect
                  size="sm"
                  ariaLabel="Öğretmen"
                  value={editTeacher}
                  onChange={setEditTeacher}
                  options={editTeacherChoices.options}
                />
                {editTeacherChoices.hasCatalog && (
                  <button
                    type="button"
                    className="owb-link-btn"
                    style={{ color: 'var(--owb-muted)', alignSelf: 'flex-start', paddingLeft: 0, fontSize: '0.7rem' }}
                    onClick={() => setShowAllEditTeachers((v) => !v)}
                  >
                    {showAllEditTeachers
                      ? 'Sadece bu dersin öğretmenleri'
                      : `Diğer personeli de göster (${editTeacherChoices.totalCount})`}
                  </button>
                )}
              </div>
              <div className="owb-field">
                <label>Derslik</label>
                <AuraSelect
                  size="sm"
                  ariaLabel="Derslik"
                  placeholder="Derslik yok"
                  value={editOda}
                  onChange={setEditOda}
                  options={[
                    { value: '', label: 'Derslik atanmamış' },
                    ...(meta?.odalar || []).map((o) => ({ value: String(o.id), label: o.ad })),
                  ]}
                />
              </div>
              <button
                type="button"
                className="owb-btn owb-btn-sm owb-btn-primary"
                disabled={busy || !scheduleDirty || !editDate || editEnd <= editStart}
                onClick={async () => {
                  await onUpdateOturum(detail.id, {
                    session_date: editDate,
                    start_time: editStart,
                    end_time: editEnd,
                    ogretmen_id: editTeacher ? Number(editTeacher) : undefined,
                    oda_id: editOda ? Number(editOda) : null,
                  });
                  setShowScheduleEdit(false);
                }}
              >
                {busy ? 'Kaydediliyor…' : 'Değişiklikleri Kaydet'}
              </button>
            </div>
          )}
        </div>

        {/* Linked Makeup Chain */}
        {(detail.kaynak_oturum || detail.telafi_oturum) && (
          <div className="owb-insp-section">
            <div className="owb-insp-label">Telafi bağlantısı</div>
            <div className="owb-mini-list">
              {detail.kaynak_oturum && (
                <button
                  type="button"
                  className="owb-mini-row owb-mini-row-btn"
                  onClick={() => onJumpOturum(detail.kaynak_oturum!.id)}
                >
                  <div className="owb-mini-row-info">
                    <strong>Kaynak ders</strong>
                    <span>
                      {dayjs(detail.kaynak_oturum.session_date).format('D MMM YYYY')}{' '}
                      {detail.kaynak_oturum.start_time.slice(0, 5)} · {detail.kaynak_oturum.ders_ad}
                    </span>
                  </div>
                  <ArrowRight size={13} />
                </button>
              )}
              {detail.telafi_oturum && (
                <button
                  type="button"
                  className="owb-mini-row owb-mini-row-btn"
                  onClick={() => onJumpOturum(detail.telafi_oturum!.id)}
                >
                  <div className="owb-mini-row-info">
                    <strong>Planlanan telafi</strong>
                    <span>
                      {dayjs(detail.telafi_oturum.session_date).format('D MMM YYYY')}{' '}
                      {detail.telafi_oturum.start_time.slice(0, 5)} · {detail.telafi_oturum.durum_display}
                    </span>
                  </div>
                  <ArrowRight size={13} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Standalone Notes (PATCH without changing status!) */}
        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span>İç not (veliye gitmez)</span>
          </div>
          <textarea
            className="owb-textarea"
            rows={2}
            disabled={!canWrite}
            placeholder="Ders hakkında kısa not ekleyin…"
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
          />
          {canWrite && notesDirty && (
            <button
              type="button"
              className="owb-btn owb-btn-sm owb-btn-primary"
              style={{ alignSelf: 'flex-end' }}
              disabled={busy}
              onClick={() => void onUpdateOturum(detail.id, { notes: editNotes })}
            >
              Notu Kaydet
            </button>
          )}
        </div>

        {/* WhatsApp Message & Notification History */}
        <div className="owb-insp-section">
          <div className="owb-insp-label">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <MessageSquare size={13} strokeWidth={2} /> WhatsApp & Bildirim
            </span>
            {detailLoading && <span style={{ fontWeight: 500, color: 'var(--owb-muted)' }}>yükleniyor…</span>}
          </div>

          {currentWaTemplate && !hasCurrentEventLog && !detailLoading && (
            <div className="owb-wa-box">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontSize: '0.73rem', fontWeight: 650, color: 'var(--owb-ink-2)' }}>
                  {detail.durum === 'ISLENDI' || detail.durum === 'ONLINE'
                    ? 'İşlendi mesajı henüz gönderilmedi'
                    : `${detail.durum_display} bildirimi gönderilmedi`}
                </span>
                <button
                  type="button"
                  className="owb-link-btn"
                  style={{ color: 'var(--owb-accent-ink)', padding: '1px 4px', fontSize: '0.71rem' }}
                  onClick={() => setShowCurrentWaPreview((v) => !v)}
                >
                  {showCurrentWaPreview ? 'Gizle' : 'Mesajı gör'}
                </button>
              </div>
              {showCurrentWaPreview && (
                <WhatsAppPreviewBubble text={currentWaPreviewText} className="od-wa-preview" />
              )}
              {currentEventKey === 'ozel_ders.iptal' && canWrite && (
                <textarea
                  className="owb-textarea"
                  rows={2}
                  placeholder="Veliye ek bilgi (isteğe bağlı)"
                  value={retroVeliNotu}
                  onChange={(e) => setRetroVeliNotu(e.target.value)}
                />
              )}
              {canWrite && (
                <button
                  type="button"
                  className="owb-btn owb-btn-sm owb-btn-done"
                  disabled={busy}
                  onClick={() => void onSendWhatsappNow(detail, retroVeliNotu.trim() || undefined)}
                >
                  <Send size={13} strokeWidth={2.1} />
                  {busy ? 'Gönderiliyor…' : 'Veliye WhatsApp Gönder'}
                </button>
              )}
            </div>
          )}

          {!detail.bildirimler || detail.bildirimler.length === 0 ? (
            !currentWaTemplate && (
              <span style={{ fontSize: '0.75rem', color: 'var(--owb-muted)' }}>
                Henüz gönderilmiş bildirim yok.
              </span>
            )
          ) : (
            <div className="owb-mini-list">
              {detail.bildirimler.map((b) => {
                const isOpen = expandedLogId === b.id;
                return (
                  <div
                    key={b.id}
                    className="owb-mini-row"
                    style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div className="owb-mini-row-info">
                        <strong>{b.event_label}</strong>
                        <span>
                          {b.gonderim_tarihi ? dayjs(b.gonderim_tarihi).format('DD.MM.YYYY HH:mm') : '—'} · {b.status_display}
                          {b.failed_reason ? ` · ${b.failed_reason}` : ''}
                        </span>
                      </div>
                      <span className={`owb-dot ${b.gonderildi ? 'is-done' : 'is-miss'}`} />
                    </div>
                    {b.body && (
                      <>
                        <button
                          type="button"
                          className="owb-link-btn"
                          style={{ color: 'var(--owb-accent-ink)', alignSelf: 'flex-start', paddingLeft: 0, fontSize: '0.71rem' }}
                          onClick={() => setExpandedLogId(isOpen ? null : b.id)}
                        >
                          {isOpen ? 'Mesajı gizle' : 'Gönderilen mesajı gör'}
                        </button>
                        {isOpen && <p className="owb-wa-body-text">{b.body}</p>}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    );
  }

  // ---------- MODE: OVERVIEW (Default idle panel) ----------
  const overdueGlobal = ozet?.overdue_pending_count ?? 0;

  return (
    <aside className="owb-insp" aria-label="Gün özeti ve hızlı aksiyonlar">
      <div className="owb-insp-head">
        <div>
          <h2>Günlük Özet</h2>
          <p className="owb-insp-sub">{dayjs().format('D MMMM YYYY, dddd')}</p>
        </div>
      </div>

      <div className="owb-insp-section">
        <div className="owb-kpi-grid">
          <button type="button" className="owb-kpi-cell" onClick={onJumpOverdue}>
            <span className={`owb-kpi-val${overdueGlobal > 0 ? ' is-overdue' : ''}`}>
              {overdueGlobal}
            </span>
            <span className="owb-kpi-lbl">Gecikmiş onay</span>
          </button>
          <button type="button" className="owb-kpi-cell" onClick={onJumpToday}>
            <span className="owb-kpi-val is-live">{ozet?.today_pending_count ?? 0}</span>
            <span className="owb-kpi-lbl">Bugün bekleyen</span>
          </button>
          <button type="button" className="owb-kpi-cell" onClick={onJumpToday}>
            <span className="owb-kpi-val is-done">{ozet?.today_done_count ?? 0}</span>
            <span className="owb-kpi-lbl">Bugün işlenen</span>
          </button>
          <button type="button" className="owb-kpi-cell" onClick={onOpenTelafiFilter}>
            <span className="owb-kpi-val is-makeup">{ozet?.telafi_pending_count ?? 0}</span>
            <span className="owb-kpi-lbl">Telafi bekleyen</span>
          </button>
        </div>

        {canWrite && overdueGlobal > 0 && (
          <button
            type="button"
            className="owb-btn owb-btn-amber"
            style={{ width: '100%' }}
            onClick={onOpenQuickClose}
          >
            <Zap size={14} strokeWidth={2.2} />
            Hızlı Kapat Modu ({overdueGlobal} gecikmiş)
          </button>
        )}
      </div>

      <div className="owb-insp-section">
        <div className="owb-insp-label">
          <span>Bugün sıradaki dersler</span>
          <span className="owb-tnum">{todayPendingList.length}</span>
        </div>
        {todayPendingList.length === 0 ? (
          <div className="owb-note-box">
            <Sparkles size={13} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>Bugün bekleyen ders görünmüyor. Soldan herhangi bir satıra tıklayarak detay veya düzenleme açabilirsiniz.</span>
          </div>
        ) : (
          <div className="owb-mini-list">
            {todayPendingList.map((r) => (
              <button
                key={r.id}
                type="button"
                className="owb-mini-row owb-mini-row-btn"
                onClick={() => onJumpOturum(r.id)}
              >
                <div className="owb-mini-row-info">
                  <strong>{r.ogrenci_ad}</strong>
                  <span>
                    {(r.start_time || '').slice(0, 5)}–{(r.end_time || '').slice(0, 5)} · {resolveDersLabel(r, useKisaAd)}
                  </span>
                </div>
                <ArrowRight size={13} style={{ color: 'var(--owb-muted)' }} />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="owb-insp-section">
        <div className="owb-insp-label">Hızlı ipucu</div>
        <span style={{ fontSize: '0.75rem', lineHeight: 1.45, color: 'var(--owb-muted)' }}>
          Satırdaki <strong>İşlendi</strong> butonu onay penceresi açmadan anında kaydeder ve 5 saniyelik <strong>Geri Al</strong> seçeneği sunar.
          Detay, sebep, WhatsApp önizleme ve saat/derslik düzenleme için satıra tıklamanız yeterli.
        </span>
      </div>
    </aside>
  );
}
