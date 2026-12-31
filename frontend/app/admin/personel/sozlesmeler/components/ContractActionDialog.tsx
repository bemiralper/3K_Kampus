'use client';

import { useEffect, useState } from 'react';
import { Alert, Checkbox, Input, Modal } from 'antd';
import AppDatePicker from '@/components/ui/AppDatePicker';
import {
  changeSozlesmeDurum,
  deleteSozlesme,
  fetchSozlesmeFesihEtkisi,
} from '../services/api';
import type { FesihEtkisi, FesihMeta } from '../types';
import { fmtTarih } from '../lib/contractCalc';
import styles from './ContractActionDialog.module.css';

export interface ContractActionItem {
  id: number;
  personel_ad: string;
  sozlesme_no?: string;
  baslangic_tarihi: string | null;
  bitis_tarihi: string | null;
}

export type ContractActionType = 'delete' | 'activate' | 'pause' | 'terminate';

export interface ContractAction {
  item: ContractActionItem;
  type: ContractActionType;
}

const actionTitles: Record<ContractActionType, string> = {
  delete: 'Sözleşmeyi sil',
  activate: 'Sözleşmeyi aktifleştir',
  pause: 'Sözleşmeyi pasife al',
  terminate: 'Sözleşmeyi feshet',
};

const targetStatus = {
  activate: 'AKTIF',
  pause: 'PASIF',
  terminate: 'FESHEDILDI',
} as const;

export default function ContractActionDialog({
  action,
  today,
  onClose,
  onSuccess,
}: {
  action: ContractAction;
  today: string;
  onClose: () => void;
  onSuccess: (message: string, noticeType?: 'success' | 'warning') => void;
}) {
  const { item, type } = action;
  const [terminationDate, setTerminationDate] = useState(
    item.bitis_tarihi && item.bitis_tarihi < today ? item.bitis_tarihi : today,
  );
  const [reason, setReason] = useState('');
  const [impact, setImpact] = useState<FesihEtkisi | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [closeAssignment, setCloseAssignment] = useState(true);
  const [deactivatePersonel, setDeactivatePersonel] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dangerous = type === 'delete' || type === 'terminate';
  const invalidDate = !terminationDate || terminationDate > today
    || Boolean(item.baslangic_tarihi && terminationDate < item.baslangic_tarihi)
    || Boolean(item.bitis_tarihi && terminationDate > item.bitis_tarihi);

  useEffect(() => {
    if (type !== 'terminate') return;
    const ctrl = new AbortController();
    setImpactLoading(true);
    fetchSozlesmeFesihEtkisi(item.id, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        if (res.success && res.data) {
          setImpact(res.data);
          setCloseAssignment(res.data.matching_assignments.length > 0);
          setDeactivatePersonel(false);
        }
      })
      .catch(() => {
        // Etki özeti yüklenemese de temel fesih işlemi çalışabilir.
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setImpactLoading(false);
      });
    return () => ctrl.abort();
  }, [item.id, type]);

  const hasMatchingAssignment = Boolean(impact && impact.matching_assignments.length > 0);
  const deactivateDisabled = saving || !impact?.can_deactivate_personel || (hasMatchingAssignment && !closeAssignment);

  async function save() {
    if (saving) return;
    if (type === 'terminate' && (invalidDate || !reason.trim())) {
      setError('Sözleşme aralığında, gelecekte olmayan bir fesih tarihi ve gerekçe girin.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (type === 'delete') {
        const result = await deleteSozlesme(item.id);
        if (!result.success) {
          setError(result.error || 'İşlem tamamlanamadı.');
          return;
        }
        onSuccess('Sözleşme silindi.');
        return;
      }
      const result = await changeSozlesmeDurum(
        item.id,
        targetStatus[type],
        type === 'terminate'
          ? {
              fesih_tarihi: terminationDate,
              fesih_sebebi: reason.trim(),
              gorevlendirmeyi_kapat: hasMatchingAssignment ? closeAssignment : false,
              personeli_pasife_al: !deactivateDisabled && deactivatePersonel,
            }
          : undefined,
      );
      if (!result.success) {
        setError(result.error || 'İşlem tamamlanamadı.');
        return;
      }
      if (type === 'terminate') {
        const meta: FesihMeta | undefined = result.meta;
        if (meta?.uyari) {
          onSuccess(meta.uyari, 'warning');
          return;
        }
        const parts = ['Sözleşme feshedildi'];
        if (meta?.kapatilan_gorevlendirme_sayisi) {
          parts.push(`${meta.kapatilan_gorevlendirme_sayisi} görevlendirme kapatıldı`);
        }
        if (meta?.personel_pasife_alindi) {
          parts.push('personel pasife alındı');
        }
        const academicNote = meta && (meta.aktif_ders_plani_sayisi > 0 || meta.aktif_program_hucresi_sayisi > 0)
          ? ` (${meta.aktif_ders_plani_sayisi} ders planı ve ${meta.aktif_program_hucresi_sayisi} program hücresi mevcut; öğretmen atamalarını güncelleyin.)`
          : '.';
        onSuccess(`${parts.join(', ')}${academicNote}`, academicNote.length > 1 ? 'warning' : 'success');
        return;
      }
      const messages = {
        activate: 'Sözleşme aktifleştirildi.',
        pause: 'Sözleşme pasife alındı.',
      };
      onSuccess(messages[type]);
    } catch {
      setError('İşlem tamamlanamadı.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      title={actionTitles[type]}
      onCancel={() => { if (!saving) onClose(); }}
      onOk={save}
      cancelText="Vazgeç"
      okText={type === 'delete' ? 'Sil' : type === 'terminate' ? 'Feshet' : 'Onayla'}
      confirmLoading={saving}
      closable={!saving}
      keyboard={!saving}
      maskClosable={false}
      cancelButtonProps={{ disabled: saving }}
      okButtonProps={{ danger: dangerous, disabled: type === 'terminate' && (invalidDate || !reason.trim()) }}
    >
      <div className={styles.dialogBody}>
        <p><strong>{item.personel_ad}</strong>{item.sozlesme_no && ` · ${item.sozlesme_no}`}</p>
        {type === 'delete' && <p>Sözleşme kalıcı olarak silinecek.</p>}
        {type === 'terminate' && (
          <>
            <p>{fmtTarih(item.baslangic_tarihi)} – {fmtTarih(item.bitis_tarihi)}</p>
            <label htmlFor="contract-termination-date">Fesih tarihi</label>
            <AppDatePicker
              id="contract-termination-date"
              value={terminationDate}
              onChange={setTerminationDate}
              disableFuture
              disabled={saving}
            />
            <label htmlFor="contract-termination-reason">Fesih gerekçesi</label>
            <Input.TextArea
              id="contract-termination-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              disabled={saving}
            />
            {invalidDate && <p className={styles.warning}>Sözleşme aralığında bir tarih seçin.</p>}
            {impactLoading ? (
              <p className={styles.impactMeta}>Bağlı görevlendirme ve ders planları kontrol ediliyor…</p>
            ) : impact && (
              <div className={styles.impactBox}>
                {hasMatchingAssignment && (
                  <Checkbox
                    checked={closeAssignment}
                    disabled={saving}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setCloseAssignment(checked);
                      if (!checked) setDeactivatePersonel(false);
                    }}
                  >
                    İlgili görevlendirmeyi de kapat (
                    {impact.matching_assignments
                      .map((g) => [g.rol_ad, g.brans_ad].filter(Boolean).join(' · ') || 'Görevlendirme')
                      .join(', ')}
                    )
                  </Checkbox>
                )}
                {impact.personel_aktif_mi ? (
                  <Checkbox
                    checked={!deactivateDisabled && deactivatePersonel}
                    disabled={deactivateDisabled}
                    onChange={(e) => setDeactivatePersonel(e.target.checked)}
                  >
                    Personeli pasife al{impact.has_user_account ? ' (giriş hesabı da kapanır)' : ''}
                  </Checkbox>
                ) : (
                  <p className={styles.impactMeta}>Bu personel zaten pasif durumda.</p>
                )}
                {impact.personel_aktif_mi && !impact.can_deactivate_personel && (
                  <p className={styles.impactMeta}>
                    Diğer aktif kayıtlar nedeniyle personel otomatik pasife alınamaz ({impact.other_active_contracts_count} diğer sözleşme, {impact.other_active_assignments_count} diğer görevlendirme).
                  </p>
                )}
                {(impact.active_lesson_plans_count > 0 || impact.active_grid_cells_count > 0) && (
                  <Alert
                    type="warning"
                    showIcon
                    message={`${impact.active_lesson_plans_count} aktif ders planı ve ${impact.active_grid_cells_count} program hücresi bağlı`}
                    description={(
                      <>
                        <span>Mevcut dersler silinmez; Akademik ekranda pasif/feshedilmiş uyarısıyla görünür ve yeni öğretmen atayabilirsiniz.</span>
                        {impact.active_lesson_plan_samples.length > 0 && (
                          <ul className={styles.impactPlans}>
                            {impact.active_lesson_plan_samples.map((pl) => (
                              <li key={pl.id}>{pl.sinif_ad} · {pl.ders_ad} ({pl.weekly_hours}s)</li>
                            ))}
                          </ul>
                        )}
                      </>
                    )}
                  />
                )}
              </div>
            )}
          </>
        )}
        {error && <Alert type="error" showIcon message={error} />}
      </div>
    </Modal>
  );
}
