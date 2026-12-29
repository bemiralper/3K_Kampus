'use client';

import { useMemo, useState } from 'react';
import { App, Button, Dropdown, Empty, Popover, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import {
  ArrowRightOutlined,
  CheckOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  MoreOutlined,
  PlusOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import {
  copyWorkCalendar,
  deleteWorkCalendar,
  updateWorkCalendar,
  type ClassLessonPlanClassroom,
  type WorkCalendar,
} from '@/lib/academic-api';
import { programTipiMeta } from '@/components/akademik/program-tipi';
import { useProgramToast } from './ProgramToast';
import ZamanYapisiBoardDrawer from './ZamanYapisiBoardDrawer';

const DAYS: { dow: number; short: string; label: string }[] = [
  { dow: 0, short: 'Pzt', label: 'Pazartesi' },
  { dow: 1, short: 'Sal', label: 'Salı' },
  { dow: 2, short: 'Çar', label: 'Çarşamba' },
  { dow: 3, short: 'Per', label: 'Perşembe' },
  { dow: 4, short: 'Cum', label: 'Cuma' },
  { dow: 5, short: 'Cmt', label: 'Cumartesi' },
  { dow: 6, short: 'Paz', label: 'Pazar' },
];

type Props = {
  calendars: WorkCalendar[];
  termId: number | null;
  classrooms: ClassLessonPlanClassroom[];
  selectedCalendarId: number | null;
  canWrite: boolean;
  onSelectCalendar: (id: number) => void;
  onRefresh: (selectId?: number) => Promise<void>;
  onRefreshContext: () => Promise<void>;
  onNext: () => void;
};

export default function StepZamanYapisi({
  calendars,
  termId,
  classrooms,
  selectedCalendarId,
  canWrite,
  onSelectCalendar,
  onRefresh,
  onRefreshContext,
  onNext,
}: Props) {
  const { modal } = App.useApp();
  const toast = useProgramToast();

  const [viewMode, setViewMode] = useState<'active' | 'passive'>('active');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [openPopId, setOpenPopId] = useState<number | null>(null);
  const [drawerFocus, setDrawerFocus] = useState<'hours' | 'classes'>('hours');
  const [editing, setEditing] = useState<WorkCalendar | null>(null);

  const activeCalendars = useMemo(() => calendars.filter((c) => c.is_active), [calendars]);
  const passiveCalendars = useMemo(() => calendars.filter((c) => !c.is_active), [calendars]);
  const visibleCalendars = viewMode === 'active' ? activeCalendars : passiveCalendars;

  const selectedCalendar = useMemo(
    () => activeCalendars.find((c) => c.id === selectedCalendarId) || null,
    [activeCalendars, selectedCalendarId],
  );
  const selectedBoundCount = useMemo(
    () =>
      selectedCalendar
        ? classrooms.filter((c) => (c.weekly_cycle_ids || []).includes(selectedCalendar.id)).length
        : 0,
    [classrooms, selectedCalendar],
  );

  const openCreate = () => {
    setEditing(null);
    setDrawerFocus('hours');
    setDrawerOpen(true);
  };

  const openEdit = (cal: WorkCalendar, focus: 'hours' | 'classes' = 'hours') => {
    setEditing(cal);
    setDrawerFocus(focus);
    setDrawerOpen(true);
  };

  const handleCopy = async (cal: WorkCalendar) => {
    try {
      const copied = await copyWorkCalendar(cal.id, `${cal.name} (Kopya)`);
      toast.show('success', 'Program kopyalandı', `${copied.name} oluşturuldu.`);
      await onRefresh(copied.id);
    } catch (e) {
      toast.show('error', 'Kopyalanamadı', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    }
  };

  const handleRestore = async (cal: WorkCalendar) => {
    try {
      await updateWorkCalendar(cal.id, { is_active: true });
      toast.show('success', `${cal.name} aktife alındı`, 'Saatlerini kontrol edip kaydedebilirsiniz.');
      setViewMode('active');
      await onRefresh(cal.id);
    } catch (e) {
      toast.show('error', 'Aktife alınamadı', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    }
  };

  const handleDeactivate = (cal: WorkCalendar) => {
    modal.confirm({
      rootClassName: 'pk-portal',
      title: 'Program pasife alınsın mı?',
      content: `${cal.name} Pasif sekmesine taşınır; isterseniz oradan tekrar aktife alabilir veya kalıcı olarak silebilirsiniz.`,
      okText: 'Pasife al',
      okButtonProps: { danger: true },
      cancelText: 'Vazgeç',
      onOk: async () => {
        try {
          await deleteWorkCalendar(cal.id);
          toast.show('info', 'Program pasife alındı', `${cal.name} Pasif sekmesine taşındı.`);
          await onRefresh();
        } catch (e) {
          toast.show('error', 'Pasife alınamadı', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
        }
      },
    });
  };

  const handlePermanentDelete = (cal: WorkCalendar) => {
    modal.confirm({
      rootClassName: 'pk-portal',
      title: 'Program kalıcı olarak silinsin mi?',
      content: `${cal.name} veritabanından kalıcı olarak silinecek. Bu işlem geri alınamaz.`,
      okText: 'Kalıcı sil',
      okButtonProps: { danger: true },
      cancelText: 'Vazgeç',
      onOk: async () => {
        try {
          await deleteWorkCalendar(cal.id);
          toast.show('success', 'Kalıcı olarak silindi', `${cal.name} kaldırıldı.`);
          await onRefresh();
        } catch (e) {
          toast.show('error', 'Kalıcı silinemedi', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
        }
      },
    });
  };

  const menuFor = (cal: WorkCalendar): MenuProps['items'] =>
    cal.is_active
      ? [
          {
            key: 'edit',
            icon: (
              <span className="pk-menu-ico is-blue" aria-hidden="true">
                <EditOutlined />
              </span>
            ),
            label: 'Saatleri & Sınıfları Düzenle',
            disabled: !canWrite,
            onClick: () => openEdit(cal),
          },
          {
            key: 'copy',
            icon: (
              <span className="pk-menu-ico is-slate" aria-hidden="true">
                <CopyOutlined />
              </span>
            ),
            label: 'Kopyala',
            disabled: !canWrite,
            onClick: () => void handleCopy(cal),
          },
          { type: 'divider' },
          {
            key: 'deactivate',
            icon: (
              <span className="pk-menu-ico is-danger" aria-hidden="true">
                <DeleteOutlined />
              </span>
            ),
            danger: true,
            label: 'Pasife al',
            disabled: !canWrite,
            onClick: () => handleDeactivate(cal),
          },
        ]
      : [
          {
            key: 'restore',
            icon: (
              <span className="pk-menu-ico is-blue" aria-hidden="true">
                <UndoOutlined />
              </span>
            ),
            label: 'Aktife al',
            disabled: !canWrite,
            onClick: () => void handleRestore(cal),
          },
          { type: 'divider' },
          {
            key: 'delete',
            icon: (
              <span className="pk-menu-ico is-danger" aria-hidden="true">
                <DeleteOutlined />
              </span>
            ),
            danger: true,
            label: 'Kalıcı sil',
            disabled: !canWrite,
            onClick: () => handlePermanentDelete(cal),
          },
        ];

  return (
    <>
      <section className="pk-aura-panel" aria-label="Haftalık Saat Programları">
        <div className="pk-panel-toolbar">
          <div className="pk-panel-heading">
            <h2 className="pk-section-title">Haftalık Saat Programları</h2>
            <p className="pk-section-sub">
              Günleri ve ders saatlerini yönetin, kullanacak sınıfları seçin.
            </p>
          </div>
          <div className="pk-panel-actions">
            <div className="pk-pill-tabs" role="group" aria-label="Program durumu">
              <button
                type="button"
                className={viewMode === 'active' ? 'is-on' : ''}
                aria-pressed={viewMode === 'active'}
                onClick={() => setViewMode('active')}
              >
                Aktif <span className="pk-seg-count">{activeCalendars.length}</span>
              </button>
              <button
                type="button"
                className={viewMode === 'passive' ? 'is-on' : ''}
                aria-pressed={viewMode === 'passive'}
                onClick={() => setViewMode('passive')}
              >
                Pasif <span className="pk-seg-count">{passiveCalendars.length}</span>
              </button>
            </div>
            <button
              type="button"
              className="pk-aura-btn pk-aura-btn-primary"
              disabled={!canWrite}
              onClick={openCreate}
            >
              <PlusOutlined />
              <span>Yeni Program</span>
            </button>
          </div>
        </div>

        {visibleCalendars.length === 0 ? (
          <div className="pk-sheet--empty">
            {viewMode === 'passive' ? (
              <Empty description="Pasife alınmış saat programı yok." />
            ) : (
              <Empty description="Henüz bir saat programı yok. İlk haftalık tablonuzu oluşturarak başlayın.">
                <button
                  type="button"
                  className="pk-aura-btn pk-aura-btn-primary"
                  disabled={!canWrite}
                  onClick={openCreate}
                >
                  <PlusOutlined />
                  <span>İlk Programı Oluştur</span>
                </button>
              </Empty>
            )}
          </div>
        ) : viewMode === 'passive' ? (
          <div className="pk-sheet" role="list" aria-label="Pasif saat programları">
            <div className="pk-sheet-head pk-sheet-head--passive" aria-hidden>
              <span>Program</span>
              <span>Bağlantı Durumu</span>
              <span style={{ textAlign: 'right' }}>İşlemler</span>
            </div>
            {visibleCalendars.map((cal) => {
              const tip = programTipiMeta(cal.program_tipi);
              return (
                <article key={cal.id} className="pk-row pk-row--passive" role="listitem">
                  <div className="pk-row-identity">
                    <span className="pk-row-radio is-passive" aria-hidden />
                    <div className="pk-row-meta">
                      <h3 className="pk-row-name">{cal.name}</h3>
                      <span className="pk-row-sub">{tip.label} · Pasif</span>
                    </div>
                  </div>

                  <div className="pk-row-passive-info">
                    {cal.usage_count > 0
                      ? `${cal.usage_count} geçmiş program bağlı`
                      : 'Kalıcı olarak silinebilir'}
                  </div>

                  <div className="pk-row-actions">
                    <Button
                      size="small"
                      type="text"
                      icon={<UndoOutlined />}
                      disabled={!canWrite}
                      onClick={() => void handleRestore(cal)}
                    >
                      Aktife al
                    </Button>
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      disabled={!canWrite}
                      onClick={() => handlePermanentDelete(cal)}
                    >
                      Kalıcı sil
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="pk-sheet" role="list" aria-label="Aktif saat programları">
            <div className="pk-sheet-head" aria-hidden>
              <span>Program</span>
              <span>Haftalık Dağılım</span>
              <span>Sınıflar</span>
              <span style={{ textAlign: 'right' }}>Toplam</span>
              <span style={{ textAlign: 'right' }}>İşlem</span>
            </div>
            {visibleCalendars.map((cal) => {
              const selected = cal.id === selectedCalendarId;
              const tip = programTipiMeta(cal.program_tipi);
              const tplInfoMap = new Map<
                number,
                { lesson_count?: number; start_time?: string | null; end_time?: string | null }
              >();
              for (const t of cal.used_templates || []) {
                tplInfoMap.set(t.id, t);
              }
              const dayByDow = new Map<
                number,
                { active: boolean; lessons: number | null; range: string | null }
              >();
              const uniqueRanges: string[] = [];
              let activeDayCount = 0;
              for (const d of cal.days || []) {
                if (d.is_active) {
                  activeDayCount += 1;
                  const meta = d.schedule_template != null ? tplInfoMap.get(d.schedule_template) : undefined;
                  const count = typeof meta?.lesson_count === 'number' ? meta.lesson_count : null;
                  const range =
                    meta?.start_time && meta?.end_time
                      ? `${meta.start_time}–${meta.end_time}`
                      : null;
                  if (range && !uniqueRanges.includes(range)) uniqueRanges.push(range);
                  dayByDow.set(d.day_of_week, { active: true, lessons: count, range });
                }
              }
              const lessonSlots = cal.total_lesson_count ?? 0;
              const boundClasses = classrooms
                .filter((c) => (c.weekly_cycle_ids || []).includes(cal.id))
                .sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
              const shownClasses = boundClasses.slice(0, 2);
              const extraClassCount = Math.max(0, boundClasses.length - shownClasses.length);
              const timeRangeSummary = uniqueRanges.slice(0, 2).join(' · ');

              return (
                <article
                  key={cal.id}
                  role="listitem"
                  className={`pk-row${selected ? ' is-selected' : ''}`}
                >
                  <div className="pk-row-identity">
                    <button
                      type="button"
                      className="pk-row-hit"
                      aria-pressed={selected}
                      aria-label={`${cal.name} programını seç`}
                      onClick={() => onSelectCalendar(cal.id)}
                    >
                      <span className={`pk-row-radio${selected ? ' is-on' : ''}`} aria-hidden>
                        {selected && <CheckOutlined />}
                      </span>
                      <span className="pk-row-meta">
                        <span className="pk-row-name-line">
                          <span className="pk-row-name">{cal.name}</span>
                          {cal.is_default && <span className="pk-row-tag">Varsayılan</span>}
                        </span>
                        <span className="pk-row-sub">
                          {tip.label}
                          {timeRangeSummary ? ` · ${timeRangeSummary}` : ''}
                        </span>
                      </span>
                    </button>
                  </div>

                  <div
                    className="pk-week-strip"
                    aria-label="Haftalık ders dağılımı"
                    onClick={() => onSelectCalendar(cal.id)}
                  >
                    {DAYS.map((d) => {
                      const info = dayByDow.get(d.dow);
                      const on = Boolean(info?.active);
                      const cnt = info?.lessons;
                      const tipText = on
                        ? [d.label, cnt != null ? `${cnt} ders` : 'Açık', info?.range]
                            .filter(Boolean)
                            .join(' · ')
                        : `${d.label} · Kapalı`;
                      return (
                        <Tooltip key={d.dow} title={tipText} mouseEnterDelay={0.18}>
                          <span className={`pk-week-cell${on ? ' is-on' : ''}`}>
                            <span className="pk-week-day">{d.short}</span>
                            <span className="pk-week-val">{on ? (cnt != null ? cnt : '•') : '—'}</span>
                          </span>
                        </Tooltip>
                      );
                    })}
                  </div>

                  <div className="pk-row-classes">
                    {boundClasses.length === 0 ? (
                      <button
                        type="button"
                        className="pk-row-classes-empty-btn"
                        disabled={!canWrite}
                        onClick={() => openEdit(cal, 'classes')}
                      >
                        Bağlı sınıf yok · Seç
                      </button>
                    ) : (
                      <>
                        <span className="pk-row-classes-text">
                          {shownClasses.map((c) => c.ad).join(', ')}
                        </span>
                        {extraClassCount > 0 && (
                          <Popover
                            trigger="click"
                            placement="bottom"
                            open={openPopId === cal.id}
                            onOpenChange={(next) => setOpenPopId(next ? cal.id : null)}
                            rootClassName="pk-portal pk-classes-popover"
                            content={
                              <div className="pk-pop-card">
                                <div className="pk-pop-head">
                                  <strong>{cal.name}</strong>
                                  <span className="pk-pop-count">{boundClasses.length} sınıf</span>
                                </div>
                                <div className="pk-pop-grid">
                                  {boundClasses.map((c) => (
                                    <div key={c.id} className="pk-pop-item">
                                      <span className="pk-pop-dot" aria-hidden />
                                      <span className="pk-pop-item-name">{c.ad}</span>
                                    </div>
                                  ))}
                                </div>
                                {canWrite && (
                                  <button
                                    type="button"
                                    className="pk-pop-foot-btn"
                                    onClick={() => {
                                      setOpenPopId(null);
                                      openEdit(cal, 'classes');
                                    }}
                                  >
                                    <EditOutlined />
                                    <span>Sınıfları düzenle</span>
                                  </button>
                                )}
                              </div>
                            }
                          >
                            <button
                              type="button"
                              className="pk-row-classes-more"
                              aria-label={`${cal.name} bağlı ${boundClasses.length} sınıfın tamamını göster`}
                            >
                              +{extraClassCount}
                            </button>
                          </Popover>
                        )}
                      </>
                    )}
                  </div>

                  <div className="pk-row-load">
                    {lessonSlots > 0 ? (
                      <>
                        <strong>{lessonSlots} ders</strong>
                        <span>{activeDayCount} gün / hf</span>
                      </>
                    ) : (
                      <strong className="is-warn">Saat eksik</strong>
                    )}
                  </div>

                  <div className="pk-row-actions">
                    <Button
                      size="small"
                      type="text"
                      className="pk-row-edit-btn"
                      icon={<EditOutlined />}
                      aria-label={`${cal.name} saatlerini düzenle`}
                      disabled={!canWrite}
                      onClick={() => openEdit(cal)}
                    >
                      Düzenle
                    </Button>
                    <Dropdown
                      menu={{ items: menuFor(cal) }}
                      trigger={['click']}
                      placement="bottomRight"
                      overlayClassName="pk-row-dropdown"
                    >
                      <Button
                        size="small"
                        type="text"
                        className="pk-row-more-btn"
                        icon={<MoreOutlined />}
                        aria-label={`${cal.name} işlemleri`}
                      />
                    </Dropdown>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="pk-panel-footer">
          <span className="pk-footer-hint">
            {selectedCalendar ? (
              selectedBoundCount === 0 ? (
                <>
                  Seçili: <strong>{selectedCalendar.name}</strong> ·{' '}
                  <span className="pk-footer-warn">henüz sınıf bağlı değil</span> (3. adımda veya
                  Düzenle’den seçebilirsiniz).
                </>
              ) : (
                <>
                  Seçili: <strong>{selectedCalendar.name}</strong> · sonraki adımda sınıfların ders
                  ve öğretmenlerini tanımlayın.
                </>
              )
            ) : (
              'Devam etmek için bir saat programı seçin veya oluşturun.'
            )}
          </span>
          <button
            type="button"
            className="pk-aura-btn pk-aura-btn-primary"
            disabled={!selectedCalendarId}
            onClick={onNext}
          >
            <span>Sınıf &amp; Öğretmen</span>
            <ArrowRightOutlined />
          </button>
        </div>
      </section>

      <ZamanYapisiBoardDrawer
        open={drawerOpen}
        editing={editing}
        focusSection={drawerFocus}
        calendars={calendars}
        termId={termId}
        classrooms={classrooms}
        canWrite={canWrite}
        onClose={() => setDrawerOpen(false)}
        onNotify={toast.show}
        onSaved={async (calendarId) => {
          await onRefresh(calendarId);
          await onRefreshContext();
        }}
      />
      {toast.node}
    </>
  );
}
