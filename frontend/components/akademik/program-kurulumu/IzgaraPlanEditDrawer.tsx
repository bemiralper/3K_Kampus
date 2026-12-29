'use client';

import type { Dispatch, SetStateAction } from 'react';
import { Drawer, Input } from 'antd';
import { CloseOutlined, EditOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons';
import type { ClassLessonPlan } from '@/lib/academic-api';
import { AuraTeacherPicker, type AuraTeacherOption } from './AuraPicker';
import { teacherWarningLabel } from './izgaraHelpers';
import { stripTrailingLessonNumber } from './lessonDisplay';

type Props = {
  editingPlan: ClassLessonPlan | null;
  selectedClassroomName: string;
  editDisplayName: string;
  editTeacherId: number | null;
  editHours: number;
  editSaving: boolean;
  editTeacherOptions: AuraTeacherOption[];
  onChangeDisplayName: (value: string) => void;
  onChangeTeacherId: (value: number | null) => void;
  onChangeHours: Dispatch<SetStateAction<number>>;
  onClose: () => void;
  onSave: () => void;
};

/** Aura Soft Glass Hızlı Ders Düzenleme Çekmecesi (Step 3). */
export default function IzgaraPlanEditDrawer({
  editingPlan,
  selectedClassroomName,
  editDisplayName,
  editTeacherId,
  editHours,
  editSaving,
  editTeacherOptions,
  onChangeDisplayName,
  onChangeTeacherId,
  onChangeHours,
  onClose,
  onSave,
}: Props) {
  return (
    <Drawer
      rootClassName="pk-portal pk-board-drawer"
      title={null}
      closable={false}
      open={Boolean(editingPlan)}
      onClose={() => !editSaving && onClose()}
      width="min(460px, 100vw)"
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
              <EditOutlined />
            </div>
            <div className="pk-bd-header-text">
              <h2 className="pk-bd-title">
                {editingPlan?.ders_gorunen_ad || editingPlan?.ders_ad || 'Ders'}
              </h2>
              <div className="pk-bd-summary">
                <span className="pk-bd-stat">{selectedClassroomName || 'Sınıf'}</span>
                <span className="pk-bd-stat">Hızlı düzenle</span>
              </div>
            </div>
          </div>
          <div className="pk-bd-header-actions">
            <button
              type="button"
              className="pk-aura-btn pk-aura-btn-ghost"
              disabled={editSaving}
              onClick={onClose}
            >
              Vazgeç
            </button>
            <button
              type="button"
              className="pk-aura-btn pk-aura-btn-primary"
              disabled={editSaving}
              onClick={onSave}
            >
              {editSaving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
            <button
              type="button"
              className="pk-bd-close"
              aria-label="Kapat"
              disabled={editSaving}
              onClick={onClose}
            >
              <CloseOutlined />
            </button>
          </div>
        </header>

        <div className="pk-bd-body">
          <section className="pk-bd-card">
            <div className="pk-field">
              <label>Görünen Ad (Tablo ve PDF)</label>
              <Input
                value={editDisplayName}
                maxLength={80}
                allowClear
                disabled={editSaving}
                placeholder={editingPlan?.ders_ad || 'Asıl ders adı kullanılır'}
                onChange={(e) => onChangeDisplayName(e.target.value)}
              />
              {editingPlan && (() => {
                const stripped = stripTrailingLessonNumber(editingPlan.ders_ad);
                const hasCustom = Boolean(editDisplayName.trim());
                if (!stripped.suffix && !hasCustom) return null;
                return (
                  <div className="pk-s3-field-shortcuts">
                    <span>Asıl ders: <strong>{editingPlan.ders_ad}</strong></span>
                    {stripped.suffix && editDisplayName.trim() !== stripped.base && (
                      <button
                        type="button"
                        onClick={() => onChangeDisplayName(stripped.base)}
                      >
                        &ldquo;{stripped.base}&rdquo; yap
                      </button>
                    )}
                    {hasCustom && (
                      <button type="button" onClick={() => onChangeDisplayName('')}>
                        Sıfırla
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="pk-field" style={{ marginTop: 14 }}>
              <label>Öğretmen</label>
              <AuraTeacherPicker
                variant="field"
                value={editTeacherId}
                fallbackName={editingPlan?.ogretmen_ad}
                warningLabel={teacherWarningLabel(editingPlan?.ogretmen_uyari)}
                options={editTeacherOptions}
                placeholder="Öğretmen seçin"
                disabled={editSaving}
                ariaLabel="Ders öğretmeni"
                onChange={onChangeTeacherId}
              />
            </div>

            <div className="pk-field" style={{ marginTop: 14 }}>
              <label>Haftalık Saat</label>
              <div className="pk-s2-hours-combo">
                <div className="pk-s2-stepper">
                  <button
                    type="button"
                    aria-label="Saati azalt"
                    disabled={editSaving || editHours <= 1}
                    onClick={() => onChangeHours((h) => Math.max(1, h - 1))}
                  >
                    <MinusOutlined />
                  </button>
                  <span>{editHours}</span>
                  <button
                    type="button"
                    aria-label="Saati artır"
                    disabled={editSaving || editHours >= 40}
                    onClick={() => onChangeHours((h) => Math.min(40, h + 1))}
                  >
                    <PlusOutlined />
                  </button>
                </div>
                <div className="pk-s2-q-chips">
                  {[2, 3, 4, 5].map((h) => (
                    <button
                      key={h}
                      type="button"
                      className={editHours === h ? 'is-on' : ''}
                      disabled={editSaving}
                      onClick={() => onChangeHours(h)}
                    >
                      {h}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </Drawer>
  );
}
