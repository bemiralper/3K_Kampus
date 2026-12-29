'use client';

import { useEffect, useMemo, useState } from 'react';
import { Modal, Radio } from 'antd';
import {
  copyClassroomPlacements,
  type ClassLessonPlanClassroom,
  type ClassroomFillCount,
  type CopyClassroomPlacementsResult,
} from '@/lib/academic-api';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';

type Props = {
  open: boolean;
  termId: number | null;
  weeklyCycleId: number | null;
  targetClassroom: ClassLessonPlanClassroom | null;
  linkedClasses: ClassLessonPlanClassroom[];
  fillCounts: Record<string, ClassroomFillCount>;
  onClose: () => void;
  onSuccess: (result: CopyClassroomPlacementsResult, sourceName: string) => Promise<void>;
  onError: (msg: string) => void;
};

export default function CopyPlacementsModal({
  open,
  termId,
  weeklyCycleId,
  targetClassroom,
  linkedClasses,
  fillCounts,
  onClose,
  onSuccess,
  onError,
}: Props) {
  const candidates = useMemo(
    () =>
      linkedClasses.filter((c) => {
        if (!targetClassroom || c.id === targetClassroom.id) return false;
        const cnt = fillCounts[String(c.id)];
        return !cnt || cnt.filled > 0;
      }),
    [fillCounts, linkedClasses, targetClassroom],
  );

  const [sourceId, setSourceId] = useState<number | null>(null);
  const [mode, setMode] = useState<'fill_empty' | 'replace'>('fill_empty');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSourceId(candidates[0]?.id ?? null);
    setMode('fill_empty');
  }, [open, candidates]);

  const handleConfirm = async () => {
    if (!termId || !weeklyCycleId || !targetClassroom || !sourceId) return;
    const src = candidates.find((c) => c.id === sourceId);
    setSubmitting(true);
    try {
      const result = await copyClassroomPlacements({
        source_classroom_id: sourceId,
        target_classroom_id: targetClassroom.id,
        term_id: termId,
        weekly_cycle_id: weeklyCycleId,
        mode,
      });
      onClose();
      await onSuccess(result, src?.ad || 'Sınıf');
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Yerleşimler kopyalanamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      rootClassName="pk-portal"
      title={`Yerleşimleri Kopyala → ${targetClassroom?.ad || ''}`}
      open={open}
      onCancel={() => !submitting && onClose()}
      onOk={() => void handleConfirm()}
      okText="Kopyala"
      cancelText="Vazgeç"
      confirmLoading={submitting}
      okButtonProps={{ disabled: !sourceId || !candidates.length }}
      destroyOnHidden
      centered
      width={460}
    >
      <div className="pk-copy-modal-body">
        <p className="pk-copy-modal-desc">
          Kaynak sınıfın gün/saat düzenini <strong>{targetClassroom?.ad}</strong> sınıfına
          uygular. Yalnızca hedef sınıfta tanımlı dersler eşleştirilir; öğretmen çakışmaları
          atlanır.
        </p>

        <div className="pk-field">
          <label>Kaynak Sınıf</label>
          <AuraSelect
            ariaLabel="Kaynak sınıf seçin"
            value={sourceId != null ? String(sourceId) : ''}
            placeholder={candidates.length ? 'Sınıf seçin' : 'Dolu sınıf yok'}
            disabled={!candidates.length || submitting}
            onChange={(val: string) => setSourceId(val ? Number(val) : null)}
            options={candidates.map((c) => {
              const cnt = fillCounts[String(c.id)];
              const suffix = cnt ? ` (${cnt.filled}/${cnt.total})` : '';
              return { value: String(c.id), label: `${c.ad}${suffix}` };
            })}
          />
        </div>

        <div className="pk-field" style={{ marginTop: 14 }}>
          <label>Kopyalama Modu</label>
          <Radio.Group
            style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            options={[
              {
                value: 'fill_empty',
                label: 'Yalnızca boş saatleri doldur (mevcut derslere dokunma)',
              },
              {
                value: 'replace',
                label: 'Mevcut yerleşimleri temizle ve baştan uygula',
              },
            ]}
          />
        </div>
      </div>
    </Modal>
  );
}
