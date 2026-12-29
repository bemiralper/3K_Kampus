'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Alert, App, Button, Drawer, Empty, Input, Spin } from 'antd';
import {
  CalendarOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  FileTextOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { AppDatePicker } from '@/components/ui';
import {
  cellKey,
  deleteTemporaryAvailability,
  fetchCalendarGridStructure,
  fetchTeacherAvailability,
  saveTeacherAvailability,
  type AvailabilitySetPayload,
  type CalendarGridStructure,
  type ContractSummary,
  type SlotAvailabilityStatus,
  type WorkCalendar,
} from '@/lib/academic-api';
import SlotAvailabilityGrid from './SlotAvailabilityGrid';
import type { ProgramToastTone } from './ProgramToast';

const DAY_LABELS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const isoToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' });

function fmtTrDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}.${m}.${y}`;
}

function contractDaysLabel(contract: ContractSummary | null): string {
  if (!contract?.working_days_academic?.length) return '—';
  return contract.working_days_academic.map((d) => DAY_LABELS[d] || String(d)).join(', ');
}

function tempStatusMeta(set: AvailabilitySetPayload, today: string): { label: string; cls: string } {
  if (set.valid_until && set.valid_until < today) return { label: 'Geçmiş', cls: 'is-past' };
  if (set.valid_from && set.valid_from > today) return { label: 'Gelecek', cls: 'is-future' };
  return { label: 'Aktif', cls: 'is-active' };
}

function countCalendarSlots(
  cells: Record<string, SlotAvailabilityStatus>,
  calendarId: number,
): number {
  const prefix = `${calendarId}:`;
  return Object.entries(cells).filter(
    ([k, v]) => k.startsWith(prefix) && v !== 'UNAVAILABLE',
  ).length;
}

type Props = {
  open: boolean;
  teacherId: number | null;
  teacherName: string;
  calendar: WorkCalendar | null;
  canWrite: boolean;
  onClose: () => void;
  onNotify?: (tone: ProgramToastTone, title: string, description?: string) => void;
};

/**
 * Varsayılan yaklaşım: tüm öğretmenler müsaittir.
 * Bu çekmece haftalık kapalı saatleri, tarih aralıklı geçici istisnaları
 * ve sözleşme özetini tek yerde yönetir.
 */
export default function TeacherOffHoursDrawer({
  open,
  teacherId,
  teacherName,
  calendar,
  canWrite,
  onClose,
  onNotify,
}: Props) {
  const { modal } = App.useApp();
  const today = useMemo(() => isoToday.format(new Date()), []);

  const [activeTab, setActiveTab] = useState<'default' | 'temporary'>('default');
  const [contractOpen, setContractOpen] = useState(false);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [structure, setStructure] = useState<CalendarGridStructure | null>(null);
  const [contract, setContract] = useState<ContractSummary | null>(null);
  const [defaultCells, setDefaultCells] = useState<Record<string, SlotAvailabilityStatus>>({});
  const [existingCalendarIds, setExistingCalendarIds] = useState<number[]>([]);
  const [defaultWarnings, setDefaultWarnings] = useState<string[]>([]);

  // Geçici istisna state
  const [tempSets, setTempSets] = useState<AvailabilitySetPayload[]>([]);
  const [editingTemp, setEditingTemp] = useState<boolean>(false);
  const [tempSetId, setTempSetId] = useState<number | null>(null);
  const [tempTitle, setTempTitle] = useState('');
  const [tempFrom, setTempFrom] = useState('');
  const [tempTo, setTempTo] = useState('');
  const [tempCells, setTempCells] = useState<Record<string, SlotAvailabilityStatus>>({});
  const [tempCalendarIds, setTempCalendarIds] = useState<number[]>([]);
  const [tempError, setTempError] = useState<string | null>(null);
  const [tempWarnings, setTempWarnings] = useState<string[]>([]);
  const [deletingTempId, setDeletingTempId] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!open || !teacherId || !calendar) return;
    setLoading(true);
    setError(null);
    setDefaultWarnings([]);
    setTempWarnings([]);
    setTempError(null);
    try {
      const [detail, grid] = await Promise.all([
        fetchTeacherAvailability(teacherId),
        fetchCalendarGridStructure(teacherId, calendar.id),
      ]);
      setStructure(grid);
      setContract(detail.contract || null);
      setTempSets(detail.temporary_sets || []);
      const baseCells = { ...(detail.default_set?.cells || {}) };
      const baseIds = [...(detail.default_set?.calendar_ids || [])];
      if (!baseIds.includes(calendar.id)) {
        grid.days.forEach((day) => {
          day.slots.forEach((slot) => {
            const key = cellKey(calendar.id, day.day_of_week, slot.timeslot_id);
            if (!baseCells[key]) baseCells[key] = 'AVAILABLE';
          });
        });
      }
      setDefaultCells(baseCells);
      setExistingCalendarIds(baseIds);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Uygunluk bilgisi yüklenemedi');
    } finally {
      setLoading(false);
    }
  }, [open, teacherId, calendar]);

  useEffect(() => {
    if (open) {
      setActiveTab('default');
      setContractOpen(false);
      setEditingTemp(false);
      void load();
    }
  }, [open, load]);

  const fillCalendarCells = (
    source: Record<string, SlotAvailabilityStatus>,
    targetStatus: 'AVAILABLE' | 'UNAVAILABLE',
  ) => {
    if (!calendar || !structure) return source;
    const next = { ...source };
    structure.days.forEach((day) => {
      day.slots.forEach((slot) => {
        const k = cellKey(calendar.id, day.day_of_week, slot.timeslot_id);
        if (targetStatus === 'AVAILABLE') next[k] = 'AVAILABLE';
        else delete next[k];
      });
    });
    return next;
  };

  const handleSaveDefault = async (forceSave = false) => {
    if (!teacherId || !calendar) return;
    setSaving(true);
    setDefaultWarnings([]);
    try {
      const mergedIds = Array.from(new Set([...existingCalendarIds, calendar.id]));
      const result = await saveTeacherAvailability(teacherId, {
        kind: 'DEFAULT',
        calendar_ids: mergedIds,
        cells: defaultCells,
        force_save: forceSave,
      });
      setExistingCalendarIds(mergedIds);
      if (result.warnings?.length) {
        onNotify?.('warning', 'Uygunluk kaydedildi', `${result.warnings.length} sözleşme uyarısı mevcut.`);
      } else {
        onNotify?.('success', 'Uygunluk kaydedildi', `${teacherName} · ${calendar.name}`);
      }
      onClose();
    } catch (e) {
      const err = e as Error & { warnings?: { message: string }[]; isConflict?: boolean };
      if (err.isConflict && err.warnings?.length && !forceSave) {
        setDefaultWarnings(err.warnings.map((w) => w.message));
      } else {
        onNotify?.('error', 'Kaydedilemedi', err.message || 'Uygunluk kaydedilemedi.');
      }
    } finally {
      setSaving(false);
    }
  };

  const openNewTempForm = () => {
    setTempSetId(null);
    setTempTitle('');
    setTempFrom(today);
    setTempTo(today);
    setTempCalendarIds(calendar ? [calendar.id] : []);
    setTempCells(fillCalendarCells({}, 'UNAVAILABLE'));
    setTempError(null);
    setTempWarnings([]);
    setEditingTemp(true);
  };

  const openEditTempForm = (set: AvailabilitySetPayload) => {
    setTempSetId(set.id);
    setTempTitle(set.title || '');
    setTempFrom(set.valid_from || '');
    setTempTo(set.valid_until || '');
    setTempCalendarIds([...(set.calendar_ids || [])]);
    setTempCells({ ...(set.cells || {}) });
    setTempError(null);
    setTempWarnings([]);
    setEditingTemp(true);
  };

  const handleSaveTemp = async (forceSave = false) => {
    if (!teacherId || !calendar) return;
    const trimmedTitle = tempTitle.trim();
    if (!trimmedTitle) {
      setTempError('Başlık zorunludur (ör. Sınav haftası veya izin).');
      return;
    }
    if (!tempFrom || !tempTo) {
      setTempError('Başlangıç ve bitiş tarihini seçin.');
      return;
    }
    if (tempTo < tempFrom) {
      setTempError('Bitiş tarihi başlangıç tarihinden önce olamaz.');
      return;
    }
    setSaving(true);
    setTempError(null);
    setTempWarnings([]);
    try {
      const mergedIds = Array.from(new Set([...tempCalendarIds, calendar.id]));
      const result = await saveTeacherAvailability(teacherId, {
        kind: 'TEMPORARY',
        set_id: tempSetId ?? undefined,
        title: trimmedTitle,
        valid_from: tempFrom,
        valid_until: tempTo,
        calendar_ids: mergedIds,
        cells: tempCells,
        force_save: forceSave,
      });
      setEditingTemp(false);
      await load();
      if (result.warnings?.length) {
        onNotify?.('warning', 'Geçici istisna kaydedildi', `${result.warnings.length} sözleşme uyarısı mevcut.`);
      } else {
        onNotify?.('success', 'Geçici istisna kaydedildi', `${trimmedTitle} · ${fmtTrDate(tempFrom)} – ${fmtTrDate(tempTo)}`);
      }
    } catch (e) {
      const err = e as Error & { warnings?: { message: string }[]; isConflict?: boolean };
      if (err.isConflict && err.warnings?.length && !forceSave) {
        setTempWarnings(err.warnings.map((w) => w.message));
      } else {
        setTempError(err.message || 'Geçici istisna kaydedilemedi.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTemp = (set: AvailabilitySetPayload) => {
    if (!teacherId) return;
    modal.confirm({
      rootClassName: 'pk-portal',
      title: 'Geçici istisna silinsin mi?',
      content: `${set.title} (${fmtTrDate(set.valid_from)} – ${fmtTrDate(set.valid_until)})`,
      okText: 'Sil',
      okButtonProps: { danger: true },
      cancelText: 'Vazgeç',
      onOk: async () => {
        setDeletingTempId(set.id);
        try {
          await deleteTemporaryAvailability(teacherId, set.id);
          await load();
          onNotify?.('info', 'Geçici istisna silindi', set.title);
        } catch (e) {
          onNotify?.('error', 'Silinemedi', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
        } finally {
          setDeletingTempId(null);
        }
      },
    });
  };

  const activeMesaiRows = useMemo(
    () => (contract?.mesai_saatleri || []).filter((m) => m.aktif && m.baslangic && m.bitis),
    [contract],
  );

  return (
    <Drawer
      rootClassName="pk-portal pk-board-drawer"
      title={null}
      closable={false}
      open={open}
      onClose={() => !saving && onClose()}
      width="min(880px, 100vw)"
      styles={{
        wrapper: { maxWidth: '100vw' },
        body: { padding: 0, overflowX: 'hidden' },
      }}
      destroyOnHidden
    >
      <div className="pk-bd-shell">
        <header className="pk-bd-header">
          <div className="pk-bd-header-left">
            <div className="pk-bd-header-icon" aria-hidden="true">
              <ClockCircleOutlined />
            </div>
            <div className="pk-bd-header-text">
              <h2 className="pk-bd-title">{teacherName || 'Öğretmen'} — Uygunluk</h2>
              <div className="pk-bd-summary">
                <span className="pk-bd-stat">
                  {calendar ? calendar.name : 'Program seçilmedi'}
                </span>
                <span className={`pk-bd-stat${contract ? '' : ' is-warn'}`}>
                  {contract ? contract.sozlesme_no : 'Sözleşmesiz'}
                </span>
              </div>
            </div>
          </div>

          <div className="pk-bd-header-actions">
            <button
              type="button"
              className="pk-aura-btn pk-aura-btn-ghost"
              disabled={saving}
              onClick={onClose}
            >
              Kapat
            </button>
            {activeTab === 'default' && (
              <button
                type="button"
                className="pk-aura-btn pk-aura-btn-primary"
                disabled={!canWrite || !calendar || loading || saving}
                onClick={() => void handleSaveDefault(false)}
              >
                {saving ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            )}
            <button
              type="button"
              className="pk-bd-close"
              aria-label="Kapat"
              disabled={saving}
              onClick={onClose}
            >
              <CloseOutlined />
            </button>
          </div>
        </header>

        <div className="pk-bd-body">
          {!calendar ? (
            <section className="pk-bd-card">
              <Empty description="Önce bu sınıfı bir saat programına bağlayın veya 1. adımda bir program seçin." />
            </section>
          ) : loading ? (
            <div className="pk-bd-loading">
              <Spin size="large" />
            </div>
          ) : error ? (
            <Alert type="error" showIcon message={error} />
          ) : (
            <div className="pk-board-shell">
              {/* Sekmeler */}
              <div className="pk-off-tabs-row">
                <div className="pk-pill-tabs" role="tablist" aria-label="Uygunluk bölümü">
                  <button
                    type="button"
                    role="tab"
                    className={activeTab === 'default' ? 'is-on' : ''}
                    aria-selected={activeTab === 'default'}
                    onClick={() => {
                      setActiveTab('default');
                      setEditingTemp(false);
                    }}
                  >
                    Haftalık Saatler
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className={activeTab === 'temporary' ? 'is-on' : ''}
                    aria-selected={activeTab === 'temporary'}
                    onClick={() => setActiveTab('temporary')}
                  >
                    Geçici İstisnalar
                    {tempSets.length > 0 && <span className="pk-seg-count">{tempSets.length}</span>}
                  </button>
                </div>
              </div>

              {/* Daraltılabilir Sözleşme Özeti (varsayılan kapalı) */}
              <section className="pk-off-contract">
                {contract ? (
                  <>
                    <button
                      type="button"
                      className="pk-off-contract-toggle"
                      aria-expanded={contractOpen}
                      onClick={() => setContractOpen((prev) => !prev)}
                    >
                      <span className="pk-off-contract-left">
                        <FileTextOutlined className="pk-off-contract-ico" />
                        <strong>Sözleşme Özeti</strong>
                        <span className="pk-off-contract-meta">
                          {contract.sozlesme_no} · {contract.haftalik_sozlesme_saati} sa/hafta ·{' '}
                          {contractDaysLabel(contract)}
                          {contract.haftalik_izin_gunleri_labels?.length
                            ? ` · İzin: ${contract.haftalik_izin_gunleri_labels.join(', ')}`
                            : ''}
                        </span>
                      </span>
                      <DownOutlined className={contractOpen ? 'pk-rot-180' : ''} />
                    </button>

                    {contractOpen && (
                      <div className="pk-off-contract-body">
                        <div className="pk-off-contract-grid">
                          <div>
                            <label>Sözleşme Türü</label>
                            <span>{contract.sozlesme_turu_display || '—'}</span>
                          </div>
                          <div>
                            <label>Eğitim Yılı</label>
                            <span>{contract.egitim_yili_display || '—'}</span>
                          </div>
                          <div>
                            <label>Tarih Aralığı</label>
                            <span>
                              {fmtTrDate(contract.baslangic_tarihi)} – {fmtTrDate(contract.bitis_tarihi)}
                            </span>
                          </div>
                          <div>
                            <label>Branş / Görev</label>
                            <span>
                              {[contract.brans_snapshot, contract.rol_ad].filter(Boolean).join(' / ') || '—'}
                            </span>
                          </div>
                        </div>

                        {activeMesaiRows.length > 0 && (
                          <div className="pk-off-mesai-chips">
                            {activeMesaiRows.map((m) => (
                              <span key={m.gun} className="pk-off-mesai-chip">
                                <strong>{m.gun_label.slice(0, 3)}</strong> {m.baslangic}–{m.bitis}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="pk-off-contract-foot">
                          <Link
                            href={`/admin/personel/sozlesmeler/${contract.id}`}
                            className="pk-info-strip-link"
                          >
                            Sözleşme detayını aç
                          </Link>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="pk-off-contract-empty">
                    <span className="pk-off-contract-left">
                      <FileTextOutlined className="pk-off-contract-ico" />
                      <span className="pk-off-contract-meta">
                        Bu öğretmenin aktif sözleşme kaydı yok.
                      </span>
                    </span>
                    <Link href="/admin/personel/sozlesmeler" className="pk-info-strip-link">
                      Sözleşmelere git
                    </Link>
                  </div>
                )}
              </section>

              {activeTab === 'default' ? (
                <section className="pk-bd-card">
                  <div className="pk-s2-off-toolbar">
                    <span className="pk-s2-off-hint">
                      <strong>{calendar.name}</strong> için kapalı veya tercih edilen saatleri
                      işaretleyin. Hücreye tıklayarak geçiş yapın (✔ Uygun · ★ Tercih · ✖ Kapalı).
                    </span>
                    <div className="pk-actions">
                      <button
                        type="button"
                        className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-ghost"
                        disabled={!canWrite}
                        onClick={() => setDefaultCells(fillCalendarCells(defaultCells, 'AVAILABLE'))}
                      >
                        Tümünü Müsait Yap
                      </button>
                      <button
                        type="button"
                        className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-ghost"
                        disabled={!canWrite}
                        onClick={() => setDefaultCells(fillCalendarCells(defaultCells, 'UNAVAILABLE'))}
                      >
                        Tümünü Kapalı Yap
                      </button>
                    </div>
                  </div>

                  {defaultWarnings.length > 0 && (
                    <Alert
                      type="warning"
                      showIcon
                      message="Sözleşme / mesai saati uyarısı"
                      description={
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <ul style={{ margin: 0, paddingLeft: 18 }}>
                            {defaultWarnings.map((w, i) => (
                              <li key={i}>{w}</li>
                            ))}
                          </ul>
                          <div>
                            <Button
                              size="small"
                              type="primary"
                              loading={saving}
                              onClick={() => void handleSaveDefault(true)}
                            >
                              Yine de Kaydet
                            </Button>
                          </div>
                        </div>
                      }
                    />
                  )}

                  <div className="pk-s2-off-grid-wrap">
                    <SlotAvailabilityGrid
                      calendarId={calendar.id}
                      structure={structure}
                      cells={defaultCells}
                      disabled={!canWrite}
                      onChange={setDefaultCells}
                    />
                  </div>
                </section>
              ) : (
                <section className="pk-bd-card">
                  <div className="pk-s2-off-toolbar">
                    <span className="pk-s2-off-hint">
                      Sınav haftası, izin veya kongre gibi belirli tarih aralıklarında geçerli özel
                      uygunluklar.
                    </span>
                    {canWrite && !editingTemp && (
                      <button
                        type="button"
                        className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-primary"
                        onClick={openNewTempForm}
                      >
                        <PlusOutlined />
                        <span>Yeni İstisna</span>
                      </button>
                    )}
                  </div>

                  {editingTemp ? (
                    <div className="pk-off-temp-form">
                      <div className="pk-off-temp-fields">
                        <div className="pk-field pk-off-temp-title">
                          <label htmlFor="off-temp-title">Başlık</label>
                          <Input
                            id="off-temp-title"
                            placeholder="Örn: Sınav haftası, kongre"
                            value={tempTitle}
                            disabled={saving}
                            onChange={(e) => setTempTitle(e.target.value)}
                          />
                        </div>
                        <div className="pk-field">
                          <label htmlFor="off-temp-from">Başlangıç</label>
                          <AppDatePicker
                            id="off-temp-from"
                            value={tempFrom}
                            disabled={saving}
                            onChange={setTempFrom}
                          />
                        </div>
                        <div className="pk-field">
                          <label htmlFor="off-temp-to">Bitiş</label>
                          <AppDatePicker
                            id="off-temp-to"
                            value={tempTo}
                            disabled={saving}
                            onChange={setTempTo}
                          />
                        </div>
                      </div>

                      <div className="pk-s2-off-toolbar">
                        <span className="pk-s2-off-hint">
                          <strong>{calendar.name}</strong> için bu tarih aralığındaki saatleri
                          işaretleyin.
                        </span>
                        <div className="pk-actions">
                          <button
                            type="button"
                            className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-ghost"
                            disabled={!canWrite || saving}
                            onClick={() => setTempCells(fillCalendarCells(tempCells, 'AVAILABLE'))}
                          >
                            Tümünü Müsait Yap
                          </button>
                          <button
                            type="button"
                            className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-ghost"
                            disabled={!canWrite || saving}
                            onClick={() => setTempCells(fillCalendarCells(tempCells, 'UNAVAILABLE'))}
                          >
                            Tümünü Kapalı Yap
                          </button>
                        </div>
                      </div>

                      {tempError && <Alert type="error" showIcon message={tempError} />}

                      {tempWarnings.length > 0 && (
                        <Alert
                          type="warning"
                          showIcon
                          message="Sözleşme / mesai saati uyarısı"
                          description={
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              <ul style={{ margin: 0, paddingLeft: 18 }}>
                                {tempWarnings.map((w, i) => (
                                  <li key={i}>{w}</li>
                                ))}
                              </ul>
                              <div>
                                <Button
                                  size="small"
                                  type="primary"
                                  loading={saving}
                                  onClick={() => void handleSaveTemp(true)}
                                >
                                  Yine de Kaydet
                                </Button>
                              </div>
                            </div>
                          }
                        />
                      )}

                      <div className="pk-s2-off-grid-wrap">
                        <SlotAvailabilityGrid
                          calendarId={calendar.id}
                          structure={structure}
                          cells={tempCells}
                          disabled={!canWrite || saving}
                          onChange={setTempCells}
                        />
                      </div>

                      <div className="pk-off-temp-actions">
                        <button
                          type="button"
                          className="pk-aura-btn pk-aura-btn-ghost"
                          disabled={saving}
                          onClick={() => setEditingTemp(false)}
                        >
                          Vazgeç
                        </button>
                        <button
                          type="button"
                          className="pk-aura-btn pk-aura-btn-primary"
                          disabled={!canWrite || saving}
                          onClick={() => void handleSaveTemp(false)}
                        >
                          {saving ? 'Kaydediliyor…' : 'İstisnayı Kaydet'}
                        </button>
                      </div>
                    </div>
                  ) : tempSets.length === 0 ? (
                    <div className="pk-sheet--empty">
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description="Bu öğretmen için geçici istisna tanımlı değil."
                      />
                    </div>
                  ) : (
                    <div className="pk-off-temp-list" role="list">
                      {tempSets.map((set) => {
                        const status = tempStatusMeta(set, today);
                        const slotCount = countCalendarSlots(set.cells || {}, calendar.id);
                        return (
                          <div key={set.id} className="pk-off-temp-item" role="listitem">
                            <div className="pk-off-temp-item-meta">
                              <div className="pk-off-temp-item-head">
                                <strong>{set.title}</strong>
                                <span className={`pk-off-temp-badge ${status.cls}`}>
                                  {status.label}
                                </span>
                              </div>
                              <span className="pk-off-temp-item-sub">
                                <CalendarOutlined /> {fmtTrDate(set.valid_from)} –{' '}
                                {fmtTrDate(set.valid_until)} · {slotCount} işaretli saat
                              </span>
                            </div>
                            <div className="pk-row-actions">
                              <button
                                type="button"
                                className="pk-s2-icon-btn"
                                aria-label={`${set.title} düzenle`}
                                disabled={!canWrite || deletingTempId === set.id}
                                onClick={() => openEditTempForm(set)}
                              >
                                <EditOutlined />
                              </button>
                              <button
                                type="button"
                                className="pk-s2-icon-btn is-danger"
                                aria-label={`${set.title} sil`}
                                disabled={!canWrite || deletingTempId === set.id}
                                onClick={() => handleDeleteTemp(set)}
                              >
                                <DeleteOutlined />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
}
