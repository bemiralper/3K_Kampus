'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  fetchTeacherDayOccupancy,
  GUN_LABELS,
  resolveDersLabel,
  type BirebirOturum,
  type BirebirSlot,
  type OzelDersTeacher,
  type TeacherOccupancyBlock,
} from '@/lib/ozel-ders-api';
import { filterTeachersForDers } from './teacherFilter';
import {
  durationBetween,
  formatDateTr,
  formatDurationDk,
  timeToMinutes,
  type PeriodRow,
} from './haftalikGridUtils';
import {
  isFutureSession,
  isHakedisLocked,
  OTURUM_DURUM_LABEL,
  TELAFI_DURUM_LABEL,
  yoklamaActionButtons,
} from './oturumDurum';
import {
  EMPTY_SLOT_SURE,
  slotSureFromLesson,
  slotSurePayload,
  type SlotSureForm,
} from './slotSure';
import SlotClockFields from './SlotClockFields';
import SlotSureFields from './SlotSureFields';
import {
  avatarGradient,
  Badge,
  Drawer,
  feeStatus,
  initials,
  oturumDurumTone,
  Segmented,
  telafiDurumTone,
} from './ozelDersUi';
import {
  IconBookOpen,
  IconCalendar,
  IconCheck,
  IconCheckCircle,
  IconClock,
  IconRefresh,
  IconRotateCcw,
  IconSend,
  IconStickyNote,
  IconTrash,
  IconUser,
  IconUsers,
  IconXCircle,
} from './icons';

type DrawerTab = 'session' | 'template';

type Props = {
  oturum: BirebirOturum | null;
  linkedSlot?: BirebirSlot;
  initialTab?: DrawerTab;
  directTemplate?: BirebirSlot | null;
  useKisaAd: boolean;
  teachers: OzelDersTeacher[];
  dersOptions: { id: number; ad: string; kisa_ad?: string }[];
  periods: PeriodRow[];
  defaultSureDk: number;
  programStart?: string | null;
  programEnd?: string | null;
  busyOturumId: number | null;
  savingEdit: boolean;
  deleting: boolean;
  endingEarly: boolean;
  onClose: () => void;
  onDurumChange: (oturum: BirebirOturum, durum: string) => void;
  onChangeTeacher: (oturum: BirebirOturum, ogretmenId: number) => Promise<void>;
  onSaveNote: (oturum: BirebirOturum, notes: string) => Promise<void>;
  onOpenTelafi: (oturum: BirebirOturum) => void;
  onWaiveTelafi: (oturum: BirebirOturum) => void;
  onSaveSlot: (slotId: number, payload: Record<string, unknown>) => Promise<void>;
  onEndSlotEarly: (slot: BirebirSlot, fromDate: string) => void;
  onDeleteSlot: (slot: BirebirSlot) => void;
};

export default function OgrenciOzelDersDetayDrawer({
  oturum,
  linkedSlot,
  initialTab = 'session',
  directTemplate,
  useKisaAd,
  teachers,
  dersOptions,
  periods,
  defaultSureDk,
  programStart,
  programEnd,
  busyOturumId,
  savingEdit,
  deleting,
  endingEarly,
  onClose,
  onDurumChange,
  onChangeTeacher,
  onSaveNote,
  onOpenTelafi,
  onWaiveTelafi,
  onSaveSlot,
  onEndSlotEarly,
  onDeleteSlot,
}: Props) {
  const uid = useId();
  const noteInputId = `${uid}-session-note`;

  const activeSlot = directTemplate || linkedSlot;
  const open = Boolean(oturum || directTemplate);
  const [innerTab, setInnerTab] = useState<DrawerTab>(
    directTemplate ? 'template' : initialTab,
  );

  // Session states
  const [teacherId, setTeacherId] = useState('');
  const [teacherBusy, setTeacherBusy] = useState(false);
  const [showAllSessionTeachers, setShowAllSessionTeachers] = useState(false);
  const [sessionOcc, setSessionOcc] = useState<TeacherOccupancyBlock[]>([]);
  const [sessionOccLoading, setSessionOccLoading] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);

  // Template edit states
  const [editError, setEditError] = useState('');
  const [showAllSlotTeachers, setShowAllSlotTeachers] = useState(false);
  const [editForm, setEditForm] = useState<
    {
      gun: string;
      baslangic: string;
      bitis: string;
      sure_dk: string;
      ders_id: string;
      ogretmen_id: string;
    } & SlotSureForm
  >({
    gun: '1',
    baslangic: '09:00',
    bitis: '09:50',
    sure_dk: '50',
    ders_id: '',
    ogretmen_id: '',
    ...EMPTY_SLOT_SURE,
  });
  const [editOcc, setEditOcc] = useState<TeacherOccupancyBlock[]>([]);
  const [editOccLoading, setEditOccLoading] = useState(false);

  useEffect(() => {
    if (directTemplate) {
      setInnerTab('template');
    } else if (oturum) {
      setInnerTab(initialTab);
    }
  }, [directTemplate, oturum, initialTab]);

  useEffect(() => {
    if (!oturum) return;
    setTeacherId(String(oturum.ogretmen));
    setNoteDraft(oturum.notes || '');
    setShowAllSessionTeachers(false);
  }, [oturum]);

  useEffect(() => {
    if (!activeSlot) return;
    setEditError('');
    setShowAllSlotTeachers(false);
    const sure =
      activeSlot.sure_dk ||
      timeToMinutes(activeSlot.bitis) - timeToMinutes(activeSlot.baslangic);
    setEditForm({
      gun: String(activeSlot.gun),
      baslangic: activeSlot.baslangic.slice(0, 5),
      bitis: activeSlot.bitis.slice(0, 5),
      sure_dk: String(sure),
      ders_id: String(activeSlot.ders),
      ogretmen_id: String(activeSlot.ogretmen),
      ...slotSureFromLesson(activeSlot),
    });
  }, [activeSlot]);

  // Live teacher occupancy for single session
  useEffect(() => {
    if (!oturum || innerTab !== 'session' || !teacherId || oturum.durum !== 'PLANLANDI') {
      setSessionOcc([]);
      return;
    }
    let cancelled = false;
    setSessionOccLoading(true);
    fetchTeacherDayOccupancy({
      ogretmen_id: Number(teacherId),
      date: oturum.session_date,
    })
      .then((blocks) => {
        if (!cancelled) setSessionOcc(blocks);
      })
      .catch(() => {
        if (!cancelled) setSessionOcc([]);
      })
      .finally(() => {
        if (!cancelled) setSessionOccLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [oturum, innerTab, teacherId]);

  // Live teacher occupancy for recurring template
  useEffect(() => {
    if (!activeSlot || innerTab !== 'template' || !editForm.ogretmen_id || !editForm.gun) {
      setEditOcc([]);
      return;
    }
    let cancelled = false;
    setEditOccLoading(true);
    fetchTeacherDayOccupancy({
      ogretmen_id: Number(editForm.ogretmen_id),
      gun: Number(editForm.gun),
    })
      .then((blocks) => {
        if (!cancelled) setEditOcc(blocks);
      })
      .catch(() => {
        if (!cancelled) setEditOcc([]);
      })
      .finally(() => {
        if (!cancelled) setEditOccLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSlot, innerTab, editForm.ogretmen_id, editForm.gun]);

  const subjectLabel = useMemo(() => {
    if (oturum) return resolveDersLabel(oturum, useKisaAd);
    if (activeSlot) return resolveDersLabel(activeSlot, useKisaAd);
    return '';
  }, [oturum, activeSlot, useKisaAd]);

  const durationLabel = useMemo(() => {
    if (!oturum) return '';
    const dk =
      oturum.sure_dk ||
      timeToMinutes(oturum.end_time) - timeToMinutes(oturum.start_time);
    return formatDurationDk(dk);
  }, [oturum]);

  const description = useMemo(() => {
    if (innerTab === 'template' && activeSlot) {
      return `Her ${GUN_LABELS[activeSlot.gun] || ''} · ${activeSlot.baslangic.slice(0, 5)}–${activeSlot.bitis.slice(0, 5)} tekrarlayan şablon`;
    }
    if (oturum) {
      return `${formatDateTr(oturum.session_date)} · ${oturum.start_time.slice(0, 5)}–${oturum.end_time.slice(0, 5)} (${durationLabel})`;
    }
    return '';
  }, [innerTab, activeSlot, oturum, durationLabel]);

  const headerBadge = useMemo(() => {
    if (innerTab === 'template') return <Badge tone="primary">Haftalık Şablon</Badge>;
    if (!oturum) return null;
    if (oturum.oturum_turu === 'TELAFI') return <Badge tone="info">Telafi</Badge>;
    if (oturum.oturum_turu === 'EK') return <Badge tone="primary">Ek Ders</Badge>;
    return <Badge tone={oturumDurumTone(oturum.durum)}>{oturum.durum_display || 'Planlandı'}</Badge>;
  }, [innerTab, oturum]);

  const canChangeTeacher = Boolean(
    oturum && oturum.durum === 'PLANLANDI' && !isHakedisLocked(oturum),
  );
  const canTelafi = Boolean(
    oturum && oturum.telafi_durumu === 'BEKLENIYOR' && oturum.oturum_turu !== 'TELAFI',
  );
  const sessionTeacherChoices = useMemo(
    () =>
      filterTeachersForDers(teachers, oturum?.ders, {
        showAll: showAllSessionTeachers,
        currentTeacherId: oturum?.ogretmen,
      }),
    [teachers, oturum?.ders, oturum?.ogretmen, showAllSessionTeachers],
  );
  const slotTeacherChoices = useMemo(
    () =>
      filterTeachersForDers(teachers, editForm.ders_id, {
        showAll: showAllSlotTeachers,
        currentTeacherId: activeSlot?.ogretmen,
      }),
    [teachers, editForm.ders_id, activeSlot?.ogretmen, showAllSlotTeachers],
  );
  const allowedActions = oturum ? yoklamaActionButtons(oturum) : [];
  const isFuture = oturum ? isFutureSession(oturum) : false;
  const showHakedisBadge = Boolean(oturum && (oturum.has_hakedis || oturum.hakedis_durum));
  const noteChanged = oturum ? noteDraft.trim() !== (oturum.notes || '').trim() : false;

  async function submitTeacher() {
    if (!oturum || !teacherId || Number(teacherId) === oturum.ogretmen || teacherBusy) return;
    setTeacherBusy(true);
    try {
      await onChangeTeacher(oturum, Number(teacherId));
    } finally {
      setTeacherBusy(false);
    }
  }

  async function submitNote() {
    if (!oturum || !noteChanged || noteSaving) return;
    setNoteSaving(true);
    try {
      await onSaveNote(oturum, noteDraft.trim());
    } finally {
      setNoteSaving(false);
    }
  }

  async function submitSlotEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSlot) return;
    if (durationBetween(editForm.baslangic, editForm.bitis) == null) {
      setEditError('Bitiş saati başlangıçtan sonra olmalı.');
      return;
    }
    setEditError('');
    await onSaveSlot(activeSlot.id, {
      gun: Number(editForm.gun),
      baslangic: editForm.baslangic,
      bitis: editForm.bitis,
      sure_dk: Number(editForm.sure_dk || defaultSureDk),
      ders_id: Number(editForm.ders_id),
      ogretmen_id: Number(editForm.ogretmen_id),
      ...slotSurePayload(editForm),
    });
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      icon={<IconBookOpen size={19} />}
      title={subjectLabel}
      headerBadge={headerBadge}
      description={description}
      footer={
        innerTab === 'template' && activeSlot ? (
          <>
            <button
              type="button"
              className="od-btn od-btn-danger"
              onClick={() => onDeleteSlot(activeSlot)}
              disabled={deleting}
            >
              <IconTrash size={14} /> {deleting ? '…' : 'Pasifleştir'}
            </button>
            <div style={{ flex: 1 }} />
            <button type="button" className="od-btn od-btn-secondary" onClick={onClose}>
              Kapat
            </button>
            <button
              type="submit"
              form="od-ops-edit-inline"
              className="od-btn od-btn-primary"
              disabled={savingEdit}
            >
              {savingEdit ? 'Kaydediliyor…' : 'Şablonu Kaydet'}
            </button>
          </>
        ) : undefined
      }
    >
      {oturum && activeSlot && !directTemplate && (
        <div className="od-drw-switch">
          <Segmented
            value={innerTab}
            onChange={(v) => setInnerTab(v as DrawerTab)}
            options={[
              { value: 'session', label: `Bu Ders (${formatDateTr(oturum.session_date)})` },
              {
                value: 'template',
                label: `Haftalık Şablon (${GUN_LABELS[activeSlot.gun] || ''})`,
              },
            ]}
          />
        </div>
      )}

      {innerTab === 'session' && oturum && (
        <div className="od-drw-stack">
          {/* 1. Durum & Yoklama */}
          <section className="od-drw-card">
            <div className="od-drw-card-head">
              <h3>
                <IconCheckCircle size={14} /> Yoklama & Durum
              </h3>
              <div className="od-drw-badges">
                <Badge tone={oturumDurumTone(oturum.durum)}>
                  {oturum.durum_display || OTURUM_DURUM_LABEL[oturum.durum] || oturum.durum}
                </Badge>
                {oturum.telafi_durumu && oturum.telafi_durumu !== 'GEREKMIYOR' && (
                  <Badge tone={telafiDurumTone(oturum.telafi_durumu)}>
                    {oturum.telafi_durumu_display || TELAFI_DURUM_LABEL[oturum.telafi_durumu]}
                  </Badge>
                )}
                {showHakedisBadge && (
                  <Badge tone={feeStatus(oturum).tone}>{feeStatus(oturum).label}</Badge>
                )}
              </div>
            </div>

            {isFuture && (
              <p className="od-drw-info-note">
                Gelecek tarihli ders — yoklama işlemleri ders günü ({formatDateTr(oturum.session_date)})
                geldiğinde aktif olur.
              </p>
            )}

            <div className="od-drw-action-grid">
              {allowedActions.map((durum) => {
                const label =
                  durum === 'OGRETMEN_GELMEDI'
                    ? 'Öğretmen Gelmedi'
                    : durum === 'OGRENCI_GELMEDI'
                      ? 'Öğrenci Gelmedi'
                      : OTURUM_DURUM_LABEL[durum] || durum;
                const tone =
                  durum === 'ISLENDI'
                    ? 'is-primary'
                    : durum === 'IPTAL'
                      ? 'is-danger'
                      : 'is-neutral';
                return (
                  <button
                    key={durum}
                    type="button"
                    className={`od-drw-action-btn ${tone}`}
                    disabled={busyOturumId === oturum.id}
                    onClick={() => onDurumChange(oturum, durum)}
                  >
                    {durum === 'ISLENDI' && <IconCheckCircle size={15} />}
                    {durum === 'OGRETMEN_GELMEDI' && <IconUsers size={15} />}
                    {durum === 'OGRENCI_GELMEDI' && <IconUser size={15} />}
                    {durum === 'IPTAL' && <IconXCircle size={15} />}
                    {durum === 'PLANLANDI' && <IconRefresh size={15} />}
                    <span>{label}</span>
                  </button>
                );
              })}

              {canTelafi && (
                <>
                  <button
                    type="button"
                    className="od-drw-action-btn is-primary"
                    disabled={busyOturumId === oturum.id}
                    onClick={() => onOpenTelafi(oturum)}
                  >
                    <IconRotateCcw size={15} />
                    <span>Telafi Dersi Planla</span>
                  </button>
                  <button
                    type="button"
                    className="od-drw-action-btn is-danger"
                    disabled={busyOturumId === oturum.id}
                    onClick={() => onWaiveTelafi(oturum)}
                  >
                    <IconXCircle size={15} />
                    <span>Telafiden Vazgeç</span>
                  </button>
                </>
              )}
            </div>
          </section>

          {/* 2. Öğretmen, Derslik & Bağlantılı Kayıtlar */}
          <section className="od-drw-card">
            <div className="od-drw-card-head">
              <h3>
                <IconUser size={14} /> Öğretmen & Derslik
              </h3>
              {oturum.oda_ad && <Badge tone="secondary">{oturum.oda_ad}</Badge>}
            </div>

            <div className="od-drw-teacher-row">
              <div
                className="od-avatar sm"
                style={{ background: avatarGradient(oturum.ogretmen || oturum.ogretmen_ad) }}
                aria-hidden="true"
              >
                {initials(oturum.ogretmen_ad)}
              </div>
              <div className="od-drw-teacher-copy">
                <strong>{oturum.ogretmen_ad || 'Öğretmen atanmadı'}</strong>
                <span>
                  {canChangeTeacher
                    ? 'Bu oturum için öğretmen değiştirilebilir'
                    : 'Öğretmen yalnızca planlı oturumlarda değiştirilir'}
                </span>
              </div>
            </div>

            {canChangeTeacher && (
              <div className="od-drw-teacher-edit">
                {sessionTeacherChoices.hasCatalog &&
                  sessionTeacherChoices.totalCount > sessionTeacherChoices.matchCount && (
                    <div className="od-teacher-scope-hint">
                      <span>
                        {showAllSessionTeachers
                          ? `Tüm personel (${sessionTeacherChoices.totalCount})`
                          : `Branştan ${sessionTeacherChoices.matchCount} kişi`}
                      </span>
                      <button
                        type="button"
                        className="od-teacher-scope-btn"
                        onClick={() => setShowAllSessionTeachers((v) => !v)}
                      >
                        {showAllSessionTeachers ? 'Sadece branş' : 'Tüm personeli göster'}
                      </button>
                    </div>
                  )}
                <div className="od-drw-teacher-select-row">
                  <div style={{ flex: 1 }}>
                    <AuraSelect
                      ariaLabel="Oturum öğretmeni"
                      value={teacherId}
                      onChange={setTeacherId}
                      options={sessionTeacherChoices.options}
                    />
                  </div>
                  <button
                    type="button"
                    className="od-btn od-btn-primary od-btn-sm"
                    disabled={
                      teacherBusy || !teacherId || Number(teacherId) === oturum.ogretmen
                    }
                    onClick={() => void submitTeacher()}
                  >
                    {teacherBusy ? 'Kaydediliyor…' : 'Değiştir'}
                  </button>
                </div>

                {teacherId && (
                  <div className="os-occupancy-strip">
                    <strong>{formatDateTr(oturum.session_date)} Öğretmen Doluluğu</strong>
                    {sessionOccLoading ? (
                      <span className="od-cell-muted">Doluluk kontrol ediliyor…</span>
                    ) : sessionOcc.length === 0 ? (
                      <span className="od-cell-muted">Bu gün için başka aktif dersi görünmüyor.</span>
                    ) : (
                      <div className="os-occupancy-pills">
                        {sessionOcc.map((blk, i) => (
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
            )}

            {(oturum.kaynak_oturum || oturum.telafi_oturum) && (
              <div className="od-drw-links">
                {oturum.kaynak_oturum && (
                  <div className="od-drw-link-item">
                    <span>Kaynak Ders:</span>
                    <strong>
                      {formatDateTr(oturum.kaynak_oturum.session_date)} ·{' '}
                      {oturum.kaynak_oturum.start_time.slice(0, 5)} (
                      {oturum.kaynak_oturum.ders_ad})
                    </strong>
                  </div>
                )}
                {oturum.telafi_oturum && (
                  <div className="od-drw-link-item">
                    <span>Planlanan Telafi:</span>
                    <strong>
                      {formatDateTr(oturum.telafi_oturum.session_date)} ·{' '}
                      {oturum.telafi_oturum.start_time.slice(0, 5)} ·{' '}
                      {oturum.telafi_oturum.durum_display}
                    </strong>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 3. İç Not & Sebep */}
          <section className="od-drw-card">
            <div className="od-drw-card-head">
              <h3>
                <IconStickyNote size={14} /> İç Not & Sebep
              </h3>
              <span className="od-cell-muted">Veliye gitmez</span>
            </div>

            {oturum.sebep_display && (
              <div className="od-drw-reason-pill">
                <strong>Sebep:</strong> {oturum.sebep_display}
              </div>
            )}

            <div className="od-form-group">
              <label htmlFor={noteInputId} className="od-sr-only">
                Oturum iç notu
              </label>
              <textarea
                id={noteInputId}
                className="od-drw-textarea"
                rows={2}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Bu derse özel kısa not yazın (konu eksiği, ödev hatırlatması…)"
              />
            </div>

            {noteChanged && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="od-btn od-btn-primary od-btn-sm"
                  disabled={noteSaving}
                  onClick={() => void submitNote()}
                >
                  <IconCheck size={13} /> {noteSaving ? 'Kaydediliyor…' : 'Notu Kaydet'}
                </button>
              </div>
            )}
          </section>

          {/* 4. Veli Bildirimleri */}
          <section className="od-drw-card">
            <div className="od-drw-card-head">
              <h3>
                <IconSend size={14} /> Veli WhatsApp Bildirimleri
              </h3>
              <Badge tone="secondary">{(oturum.bildirimler || []).length}</Badge>
            </div>
            {(oturum.bildirimler || []).length === 0 ? (
              <p className="od-cell-muted" style={{ margin: 0 }}>
                Bu oturum için gönderilmiş veli bildirimi yok.
              </p>
            ) : (
              <ul className="od-drw-notify-list">
                {(oturum.bildirimler || []).map((b) => (
                  <li key={b.id} className="od-drw-notify-item">
                    <div>
                      <strong>{b.event_label}</strong>
                      <span>
                        {b.gonderim_tarihi ? formatDateTr(b.gonderim_tarihi) : '—'}
                        {b.failed_reason ? ` · ${b.failed_reason}` : ''}
                      </span>
                    </div>
                    <Badge tone={b.gonderildi ? 'success' : 'danger'}>
                      {b.status_display}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {innerTab === 'template' && activeSlot && (
        <form id="od-ops-edit-inline" className="od-drw-stack" onSubmit={submitSlotEdit}>
          {editError && (
            <div className="od-banner-error" role="alert">
              {editError}
            </div>
          )}
          <section className="od-drw-card">
            <div className="od-drw-card-head">
              <h3>
                <IconCalendar size={14} /> Gün & Saat
              </h3>
            </div>
            <div className="od-form">
              <div className="od-form-group">
                <label>Gün</label>
                <AuraSelect
                  ariaLabel="Gün"
                  value={editForm.gun}
                  onChange={(val) => setEditForm((f) => ({ ...f, gun: val }))}
                  options={GUN_LABELS.slice(1).map((g, i) => ({
                    value: String(i + 1),
                    label: g,
                  }))}
                />
              </div>
              <SlotClockFields
                value={editForm}
                onChange={(next) => {
                  setEditError('');
                  setEditForm((f) => ({ ...f, ...next }));
                }}
                periods={periods}
                defaultSureDk={defaultSureDk}
              />
            </div>
          </section>

          <section className="od-drw-card">
            <div className="od-drw-card-head">
              <h3>
                <IconUser size={14} /> Ders & Öğretmen
              </h3>
            </div>
            <div className="od-form">
              <div className="od-form-group">
                <label>Ders</label>
                <AuraSelect
                  ariaLabel="Ders"
                  value={editForm.ders_id}
                  onChange={(val) => {
                    setShowAllSlotTeachers(false);
                    const nextChoice = filterTeachersForDers(teachers, val);
                    setEditForm((f) => ({
                      ...f,
                      ders_id: val,
                      ogretmen_id: nextChoice.options.some((o) => o.value === f.ogretmen_id)
                        ? f.ogretmen_id
                        : '',
                    }));
                  }}
                  options={dersOptions.map((d) => ({
                    value: String(d.id),
                    label: resolveDersLabel(
                      { ders_ad: d.ad, ders_kisa_ad: d.kisa_ad },
                      useKisaAd,
                    ),
                  }))}
                />
              </div>
              <div className="od-form-group">
                <div className="od-field-label-row">
                  <label>Öğretmen</label>
                  {slotTeacherChoices.hasCatalog &&
                    editForm.ders_id &&
                    slotTeacherChoices.totalCount > slotTeacherChoices.matchCount && (
                      <div className="od-teacher-scope-hint">
                        <span>
                          {showAllSlotTeachers
                            ? `Tüm personel (${slotTeacherChoices.totalCount})`
                            : slotTeacherChoices.matchCount > 0
                              ? `Branştan ${slotTeacherChoices.matchCount} kişi`
                              : 'Eşleşen öğretmen yok'}
                        </span>
                        <button
                          type="button"
                          className="od-teacher-scope-btn"
                          onClick={() => setShowAllSlotTeachers((v) => !v)}
                        >
                          {showAllSlotTeachers ? 'Sadece branş' : 'Tüm personeli göster'}
                        </button>
                      </div>
                    )}
                </div>
                <AuraSelect
                  ariaLabel="Öğretmen"
                  value={editForm.ogretmen_id}
                  onChange={(val) => setEditForm((f) => ({ ...f, ogretmen_id: val }))}
                  options={slotTeacherChoices.options}
                />
                {editForm.ogretmen_id && editForm.gun && (
                  <div className="os-occupancy-strip">
                    <strong>{GUN_LABELS[Number(editForm.gun)] || ''} Günü Öğretmen Doluluğu</strong>
                    {editOccLoading ? (
                      <span className="od-cell-muted">Doluluk kontrol ediliyor…</span>
                    ) : editOcc.length === 0 ? (
                      <span className="od-cell-muted">Bu gün için aktif ders görünmüyor.</span>
                    ) : (
                      <div className="os-occupancy-pills">
                        {editOcc.map((blk, i) => (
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
                <IconClock size={14} /> Süre & Kota
              </h3>
            </div>
            <div className="od-form">
              <SlotSureFields
                value={editForm}
                onChange={(next) => setEditForm((f) => ({ ...f, ...next }))}
                programStart={programStart}
                programEnd={programEnd}
                gunLabel={GUN_LABELS[Number(editForm.gun)] || ''}
                saatLabel={`${editForm.baslangic}–${editForm.bitis}`}
                onEndEarly={() => {
                  const fromDate = oturum?.session_date || '';
                  onEndSlotEarly(activeSlot, fromDate);
                }}
                endingEarly={endingEarly}
              />
            </div>
          </section>
        </form>
      )}
    </Drawer>
  );
}
