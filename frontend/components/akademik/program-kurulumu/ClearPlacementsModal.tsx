'use client';

import { useEffect, useMemo, useState } from 'react';
import { Input, Modal } from 'antd';
import {
  CheckOutlined,
  ClearOutlined,
  CloseOutlined,
  LoadingOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import {
  clearSchedulePlacements,
  type ClassLessonPlanClassroom,
  type ClassroomFillCount,
  type ClearPlacementsResult,
} from '@/lib/academic-api';
import { trIncludes } from '@/lib/text-format';
import '@/components/akademik/ders-programi/schedule-modals.css';

type ClearScope = 'current' | 'selected' | 'all';

type Props = {
  open: boolean;
  termId: number | null;
  weeklyCycleId: number | null;
  calendarName: string;
  versionId: number | null;
  selectedClassroom: ClassLessonPlanClassroom | null;
  linkedClasses: ClassLessonPlanClassroom[];
  fillCounts: Record<string, ClassroomFillCount>;
  onClose: () => void;
  onSuccess: (
    result: ClearPlacementsResult,
    scopeLabel: string,
    clearedClassroomIds?: number[],
  ) => Promise<void>;
  onError: (msg: string) => void;
};

export default function ClearPlacementsModal({
  open,
  termId,
  weeklyCycleId,
  calendarName,
  versionId,
  selectedClassroom,
  linkedClasses,
  fillCounts,
  onClose,
  onSuccess,
  onError,
}: Props) {
  const filledClasses = useMemo(
    () =>
      linkedClasses.filter((c) => {
        const cnt = fillCounts[String(c.id)];
        return cnt ? cnt.filled > 0 : false;
      }),
    [fillCounts, linkedClasses],
  );

  const currentCnt = selectedClassroom ? fillCounts[String(selectedClassroom.id)] : undefined;
  const currentFilledCount = currentCnt?.filled ?? 0;
  const currentTotalCount = currentCnt?.total ?? 0;

  const totalFilledCount = useMemo(
    () =>
      filledClasses.reduce((sum, c) => sum + (fillCounts[String(c.id)]?.filled ?? 0), 0),
    [fillCounts, filledClasses],
  );

  const [scope, setScope] = useState<ClearScope>('current');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [classSearch, setClassSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setClassSearch('');
    if (currentFilledCount > 0) {
      setScope('current');
      setSelectedIds(selectedClassroom ? [selectedClassroom.id] : []);
    } else {
      setScope('all');
      setSelectedIds(filledClasses.map((c) => c.id));
    }
  }, [open, selectedClassroom, currentFilledCount, filledClasses]);

  const filteredClasses = useMemo(() => {
    const q = classSearch.trim();
    if (!q) return filledClasses;
    return filledClasses.filter((c) =>
      trIncludes([c.ad, c.alan_ad].filter(Boolean).join(' '), q),
    );
  }, [classSearch, filledClasses]);

  const targetCount = useMemo(() => {
    if (scope === 'current') {
      return selectedClassroom && currentFilledCount > 0
        ? { classes: 1, cells: currentFilledCount }
        : { classes: 0, cells: 0 };
    }
    if (scope === 'all') {
      return { classes: filledClasses.length, cells: totalFilledCount };
    }
    const idSet = new Set(selectedIds);
    let cells = 0;
    let classes = 0;
    for (const c of filledClasses) {
      if (!idSet.has(c.id)) continue;
      classes += 1;
      cells += fillCounts[String(c.id)]?.filled ?? 0;
    }
    return { classes, cells };
  }, [
    scope,
    selectedIds,
    selectedClassroom,
    currentFilledCount,
    filledClasses,
    totalFilledCount,
    fillCounts,
  ]);

  const scopeOptions = useMemo(() => {
    const opts: { value: ClearScope; label: string }[] = [];
    if (selectedClassroom && currentFilledCount > 0) {
      opts.push({ value: 'current', label: selectedClassroom.ad });
    }
    if (filledClasses.length > 1) {
      opts.push({ value: 'selected', label: 'Seçili sınıflar' });
    }
    if (filledClasses.length > 1 || currentFilledCount === 0) {
      opts.push({ value: 'all', label: `Tümü (${filledClasses.length} sınıf)` });
    }
    return opts;
  }, [selectedClassroom, currentFilledCount, filledClasses.length]);

  const toggleClass = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleConfirm = async () => {
    if (!termId || !weeklyCycleId || !versionId) return;
    if (scope === 'current' && (!selectedClassroom || currentFilledCount === 0)) return;
    if (scope === 'selected' && selectedIds.length === 0) return;

    const classroomIdsToSend =
      scope === 'current' && selectedClassroom
        ? [selectedClassroom.id]
        : scope === 'selected'
          ? selectedIds
          : undefined;

    setSubmitting(true);
    try {
      const result = await clearSchedulePlacements({
        term_id: termId,
        weekly_cycle_id: weeklyCycleId,
        version_id: versionId,
        ...(classroomIdsToSend ? { classroom_ids: classroomIdsToSend } : {}),
      });
      const label =
        scope === 'current' && selectedClassroom
          ? selectedClassroom.ad
          : scope === 'all'
            ? `${calendarName || 'Program'} (${result.cleared_classrooms} sınıf)`
            : `${selectedIds.length} sınıf`;
      onClose();
      await onSuccess(result, label, classroomIdsToSend);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Yerleşimler temizlenemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  const subtitle =
    targetCount.cells > 0
      ? `${calendarName || 'Saat programı'} · ${targetCount.classes} sınıf, ${targetCount.cells} ders`
      : calendarName || 'Saat programı';

  return (
    <Modal
      rootClassName="smod-modal"
      title={null}
      closable={false}
      footer={null}
      open={open}
      onCancel={() => !submitting && onClose()}
      destroyOnHidden
      centered
      width="min(520px, calc(100vw - 24px))"
    >
      <header className="smod-head">
        <div className="smod-head-left">
          <div className="smod-head-ico is-rose" aria-hidden>
            <ClearOutlined />
          </div>
          <div className="smod-head-text">
            <h2>Yerleşimleri Temizle</h2>
            <p>{subtitle}</p>
          </div>
        </div>
        <button
          type="button"
          className="smod-close"
          aria-label="Kapat"
          disabled={submitting}
          onClick={onClose}
        >
          <CloseOutlined />
        </button>
      </header>

      <div className="smod-body">
        {filledClasses.length === 0 ? (
          <p className="smod-note">
            Bu saat programında temizlenecek dolu ders bulunmuyor.
          </p>
        ) : (
          <>
            {scopeOptions.length > 1 && (
              <section className="smod-section">
                <div className="smod-section-head">
                  <span className="smod-label">Kapsam</span>
                  {scope === 'selected' && (
                    <span className="smod-badge">
                      {selectedIds.length}/{filledClasses.length}
                    </span>
                  )}
                </div>
                <div className="smod-seg" role="tablist" aria-label="Temizleme kapsamı">
                  {scopeOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="tab"
                      aria-selected={scope === opt.value}
                      className={scope === opt.value ? 'is-on' : ''}
                      onClick={() => setScope(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {scope === 'current' && selectedClassroom && (
              <div className="smod-summary-card">
                <div className="smod-summary-top">
                  <strong>{selectedClassroom.ad}</strong>
                  <span className="smod-stat-pill">
                    {currentFilledCount}/{currentTotalCount || currentFilledCount} saat dolu
                  </span>
                </div>
                <p className="smod-summary-sub">
                  Yalnızca bu sınıfın yerleşimleri sol havuza geri alınır; diğer sınıflara dokunulmaz.
                </p>
              </div>
            )}

            {scope === 'all' && (
              <div className="smod-summary-card">
                <div className="smod-summary-top">
                  <strong>Programdaki tüm sınıflar boşaltılacak</strong>
                  <span className="smod-stat-pill">
                    {filledClasses.length} sınıf · {totalFilledCount} ders
                  </span>
                </div>
                <div className="smod-summary-pills">
                  {filledClasses.map((c) => (
                    <span key={c.id} className="smod-stat-pill">
                      {c.ad} · {fillCounts[String(c.id)]?.filled ?? 0}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {scope === 'selected' && (
              <div className="smod-class-box">
                <div className="smod-section-head">
                  {filledClasses.length > 6 ? (
                    <Input
                      size="small"
                      allowClear
                      prefix={<SearchOutlined />}
                      placeholder="Sınıf ara…"
                      value={classSearch}
                      onChange={(e) => setClassSearch(e.target.value)}
                      style={{ flex: '1 1 160px' }}
                    />
                  ) : (
                    <span className="smod-label" style={{ fontSize: '0.7rem' }}>
                      Sınıflar
                    </span>
                  )}
                  <div className="smod-link-row">
                    <button
                      type="button"
                      className="smod-text-btn"
                      onClick={() => setSelectedIds(filledClasses.map((c) => c.id))}
                    >
                      Tümü
                    </button>
                    <button
                      type="button"
                      className="smod-text-btn is-muted"
                      onClick={() => setSelectedIds([])}
                    >
                      Temizle
                    </button>
                  </div>
                </div>
                <div className="smod-class-grid">
                  {filteredClasses.map((c) => {
                    const active = selectedIds.includes(c.id);
                    const cnt = fillCounts[String(c.id)];
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`smod-class-chip${active ? ' is-on' : ''}`}
                        aria-pressed={active}
                        onClick={() => toggleClass(c.id)}
                      >
                        <span className="smod-class-chip-text">
                          <strong>{c.ad}</strong>
                          {cnt && (
                            <small>
                              {cnt.filled}/{cnt.total} ders
                            </small>
                          )}
                        </span>
                        <span className="smod-chip-check" aria-hidden>
                          <CheckOutlined />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <p className="smod-note">
              Sınıf ders planları ve öğretmen atamaları korunur; işlemden sonra bildirimdeki{' '}
              <strong>Geri Al</strong> ile tek tıkla geri yükleyebilirsiniz.
            </p>
          </>
        )}
      </div>

      <footer className="smod-foot">
        <button
          type="button"
          className="smod-btn smod-btn-ghost"
          disabled={submitting}
          onClick={onClose}
        >
          Vazgeç
        </button>
        <button
          type="button"
          className="smod-btn smod-btn-danger"
          disabled={submitting || targetCount.classes === 0 || targetCount.cells === 0}
          onClick={() => void handleConfirm()}
        >
          {submitting ? <LoadingOutlined /> : <ClearOutlined />}
          <span>
            {submitting
              ? 'Temizleniyor…'
              : targetCount.cells > 0
                ? `Temizle (${targetCount.cells} ders)`
                : 'Temizle'}
          </span>
        </button>
      </footer>
    </Modal>
  );
}
