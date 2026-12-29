'use client';

import { CheckCircle2, ClipboardList, Upload } from 'lucide-react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import type { SubjectItem } from '@/components/olcme/types';
import styles from './kazanimlar.module.css';

export interface NewSubjectFormState {
  code: string;
  name: string;
  display_name: string;
  exam_type_filter: string;
}

export interface BulkImportResultState {
  message: string;
  stats: { topics: number; outcomes: number; sub_outcomes: number };
}

export function NewSubjectModal({
  open,
  mutating,
  form,
  onChange,
  onClose,
  onSubmit,
}: {
  open: boolean;
  mutating: boolean;
  form: NewSubjectFormState;
  onChange: (updater: (prev: NewSubjectFormState) => NewSubjectFormState) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  if (!open) return null;
  return (
    <div className={styles.modalOverlay} onClick={() => { if (!mutating) onClose(); }}>
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-subject-title"
        onClick={e => e.stopPropagation()}
      >
        <h3 id="new-subject-title" className={styles.modalTitle}>Yeni Ders Oluştur</h3>
        <div className={styles.formGroup}>
          <label htmlFor="new-subj-code">Ders Kodu *</label>
          <input
            id="new-subj-code"
            className={styles.formInput}
            placeholder="Örn. MAT_TYT, FIZ_AYT"
            value={form.code}
            onChange={e => onChange(p => ({ ...p, code: e.target.value }))}
          />
        </div>
        <div className={styles.formGroup}>
          <label htmlFor="new-subj-name">Ders Adı *</label>
          <input
            id="new-subj-name"
            className={styles.formInput}
            placeholder="Örn. Matematik"
            value={form.name}
            onChange={e => onChange(p => ({ ...p, name: e.target.value }))}
          />
        </div>
        <div className={styles.formGroup}>
          <label htmlFor="new-subj-display">Görünen Ad</label>
          <input
            id="new-subj-display"
            className={styles.formInput}
            placeholder="Örn. Matematik (TYT)"
            value={form.display_name}
            onChange={e => onChange(p => ({ ...p, display_name: e.target.value }))}
          />
        </div>
        <div className={styles.formGroup}>
          <label htmlFor="new-subj-exam-type">Sınav Türü</label>
          <AuraSelect
            id="new-subj-exam-type"
            size="sm"
            value={form.exam_type_filter}
            options={[
              { value: 'ALL', label: 'Tüm Sınav Türleri' },
              { value: 'YKS_TYT', label: 'YKS – TYT' },
              { value: 'YKS_AYT', label: 'YKS – AYT' },
              { value: 'LGS', label: 'LGS' },
            ]}
            onChange={val => onChange(p => ({ ...p, exam_type_filter: val }))}
          />
        </div>
        <div className={styles.modalFooter}>
          <button type="button" className={styles.btnOutline} onClick={onClose}>İptal</button>
          <button type="button" className={styles.btnPrimary} onClick={onSubmit} disabled={mutating}>
            {mutating ? 'Oluşturuluyor…' : 'Oluştur'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function BulkImportModal({
  open,
  subject,
  bulkText,
  bulkLoading,
  bulkResult,
  onTextChange,
  onClose,
  onSubmit,
}: {
  open: boolean;
  subject: SubjectItem | null;
  bulkText: string;
  bulkLoading: boolean;
  bulkResult: BulkImportResultState | null;
  onTextChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  if (!open || !subject) return null;
  return (
    <div className={styles.modalOverlay} onClick={() => { if (!bulkLoading) onClose(); }}>
      <div
        className={`${styles.modal} ${styles.modalWide}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-import-title"
        onClick={e => e.stopPropagation()}
      >
        <h3 id="bulk-import-title" className={styles.modalTitle}>
          <ClipboardList size={18} aria-hidden="true" />
          Toplu Kazanım Ekle — {subject.display_name || subject.name}
        </h3>
        <p className={styles.modalHint}>
          Her satırda bir kod ve metin yapıştırın.
        </p>
        <div className={styles.formatExample}>
          <strong>Format:</strong><br />
          <code>9.1. KONU ADI</code> → Konu<br />
          <code>9.1.1. Kazanım metni...</code> → Kazanım<br />
          <code>9.1.1.1 Alt kazanım metni...</code> → Alt Kazanım<br />
          <code>9.21.1.1 Kazanım metni...</code> → Maarif kazanımı<br />
          <code>9.21.1.1.5 Açıklama metni...</code> → Maarif açıklaması
        </div>
        <textarea
          aria-label="Toplu kazanım metni"
          className={styles.bulkTextarea}
          placeholder="Kazanım metnini buraya yapıştırın..."
          rows={9}
          value={bulkText}
          onChange={e => onTextChange(e.target.value)}
        />
        {bulkResult && (
          <div className={styles.bulkResult}>
            <CheckCircle2 size={15} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />
            {bulkResult.message}
            <div className={styles.bulkStats}>
              {bulkResult.stats.topics} konu &nbsp;|&nbsp;
              {bulkResult.stats.outcomes} kazanım &nbsp;|&nbsp;
              {bulkResult.stats.sub_outcomes} alt kazanım
            </div>
          </div>
        )}
        <div className={styles.modalFooter}>
          <button type="button" className={styles.btnOutline} onClick={onClose}>
            {bulkResult ? 'Kapat' : 'İptal'}
          </button>
          {!bulkResult && (
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={onSubmit}
              disabled={bulkLoading || !bulkText.trim()}
            >
              <Upload size={14} />
              {bulkLoading ? 'Yükleniyor…' : 'İçe Aktar'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
