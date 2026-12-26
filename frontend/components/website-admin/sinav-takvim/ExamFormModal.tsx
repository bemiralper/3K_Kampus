'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Copy,
  Eye,
  Info,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import AppDatePicker from '@/components/ui/AppDatePicker';
import { WEBSITE_IMAGE_GUIDELINES } from '@/lib/website-image-guidelines';
import type { SinavTakvim } from '@/lib/website-api';
import { checkExamConsistency, type ConsistencyFix } from './consistency';
import s from '@/components/olcme/deneme/denemeTakvim.module.css';

export type GunForm = {
  key: string;
  id?: number;
  tarih: string;
  saat: string;
  saat_bitis: string;
};

export type FormState = {
  tur: string;
  kapsam: string;
  baslik: string;
  yayin_adi: string;
  aciklama: string;
  aktif: boolean;
  gunler: GunForm[];
};

function clock(value?: string | null) {
  return value ? value.slice(0, 5) : '';
}

type ExamFormModalProps = {
  open: boolean;
  editId: number;
  whenLabel: string;
  form: FormState;
  turOptions: { value: string; label: string }[];
  allExams: SinavTakvim[];
  editingGrupId?: string | null;
  displayImage: string | null;
  hasDraftImage: boolean;
  hasSavedImage: boolean;
  saving: boolean;
  removingImage: boolean;
  copying: boolean;
  canWrite: boolean;
  suppressEscape: boolean;
  onChange: (patch: Partial<FormState>) => void;
  onUpdateGun: (key: string, patch: Partial<Pick<GunForm, 'tarih' | 'saat' | 'saat_bitis'>>) => void;
  onAddGun: () => void;
  onRemoveGun: (key: string) => void;
  onOpenPicker: () => void;
  onOpenPreview: () => void;
  onClearDraftImage: () => void;
  onRequestRemoveSavedImage: () => void;
  onRequestDeleteExam: () => void;
  onCopyToDate: (targetDate: string) => void;
  onSave: () => void;
  onRequestClose: () => void;
};

export default function ExamFormModal({
  open,
  editId,
  whenLabel,
  form,
  turOptions,
  allExams,
  editingGrupId,
  displayImage,
  hasDraftImage,
  hasSavedImage,
  saving,
  removingImage,
  copying,
  canWrite,
  suppressEscape,
  onChange,
  onUpdateGun,
  onAddGun,
  onRemoveGun,
  onOpenPicker,
  onOpenPreview,
  onClearDraftImage,
  onRequestRemoveSavedImage,
  onRequestDeleteExam,
  onCopyToDate,
  onSave,
  onRequestClose,
}: ExamFormModalProps) {
  const [showCopyBox, setShowCopyBox] = useState(false);
  const [copyDate, setCopyDate] = useState('');
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setShowCopyBox(false);
      setCopyDate('');
      return undefined;
    }
    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => titleInputRef.current?.focus(), 40);
    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open || suppressEscape) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onRequestClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, suppressEscape, onRequestClose]);

  const warnings = useMemo(
    () =>
      checkExamConsistency({
        tur: form.tur,
        kapsam: form.kapsam,
        baslik: form.baslik,
        gunler: form.gunler,
        allExams,
        editingExamId: editId > 0 ? editId : null,
        editingGrupId: editingGrupId ?? null,
        isCreate: editId === 0,
        allowedTypes: turOptions.map(t => t.value),
      }),
    [form.tur, form.kapsam, form.baslik, form.gunler, allExams, editId, editingGrupId, turOptions],
  );

  const applyFix = (fix: ConsistencyFix) => {
    if (!canWrite) return;
    if (fix.kind === 'set_tur') onChange({ tur: fix.value });
    else if (fix.kind === 'set_kapsam') onChange({ kapsam: fix.value });
    else if (fix.kind === 'replace_title') onChange({ baslik: fix.value });
  };

  if (!open || typeof document === 'undefined') return null;

  const g = WEBSITE_IMAGE_GUIDELINES.sinav;
  const busy = saving || removingImage || copying;

  return createPortal(
    <div
      className={s.backdrop}
      onClick={() => {
        if (!busy) onRequestClose();
      }}
    >
      <div
        className={s.dialog}
        onClick={event => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="deneme-form-title"
      >
        <div className={s.dialogHead}>
          <div style={{ minWidth: 0 }}>
            <h3 id="deneme-form-title">
              {editId === 0 ? 'Yeni sınav' : canWrite ? 'Sınavı düzenle' : 'Sınav detayı'}
            </h3>
            <p>
              {whenLabel}
              {!form.aktif ? ' · Taslak (anasayfada gizli)' : ''}
            </p>
          </div>
          <button
            type="button"
            className={s.iconBtn}
            onClick={onRequestClose}
            aria-label="Formu kapat"
            disabled={busy}
          >
            <X size={16} />
          </button>
        </div>

        <div className={s.dialogScroll}>
          {warnings.length > 0 && (
            <div className={s.warnStack} role="status" aria-live="polite">
              {warnings.map(warn => (
                <div
                  key={warn.id}
                  className={warn.severity === 'warn' ? s.warnBanner : s.infoBanner}
                >
                  <div className={s.warnRow}>
                    {warn.severity === 'warn' ? (
                      <AlertTriangle size={15} aria-hidden="true" />
                    ) : (
                      <Info size={15} aria-hidden="true" />
                    )}
                    <span>{warn.message}</span>
                  </div>
                  {canWrite && warn.fixes && warn.fixes.length > 0 && (
                    <div className={s.warnFixes}>
                      {warn.fixes.map(fix => (
                        <button
                          key={`${warn.id}-${fix.kind}-${fix.value}`}
                          type="button"
                          className={s.warnFixBtn}
                          onClick={() => applyFix(fix)}
                        >
                          {fix.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className={s.dialogBody}>
            <div className={s.stack}>
              <div className={s.fields}>
                <div className={s.field}>
                  <span>Tür</span>
                  <AuraSelect
                    ariaLabel="Sınav türü"
                    value={form.tur}
                    options={turOptions}
                    disabled={!canWrite || busy}
                    onChange={val => onChange({ tur: val })}
                  />
                </div>
                <div className={s.field}>
                  <span>Kapsam</span>
                  <AuraSelect
                    ariaLabel="Sınav kapsamı"
                    value={form.kapsam}
                    options={[
                      { value: 'turkiye_geneli', label: 'Türkiye Geneli' },
                      { value: 'yerel', label: 'Kurum İçi' },
                    ]}
                    disabled={!canWrite || busy}
                    onChange={val => onChange({ kapsam: val })}
                  />
                </div>
                <label className={s.field}>
                  <span>Başlık</span>
                  <input
                    ref={titleInputRef}
                    value={form.baslik}
                    onChange={event => onChange({ baslik: event.target.value })}
                    placeholder="TYT Deneme 3"
                    disabled={!canWrite || busy}
                  />
                </label>
                <label className={s.field}>
                  <span>Yayın</span>
                  <input
                    value={form.yayin_adi}
                    onChange={event => onChange({ yayin_adi: event.target.value })}
                    placeholder="Bilgi Sarmalı"
                    disabled={!canWrite || busy}
                  />
                </label>
              </div>

              <label className={s.field}>
                <span>Açıklama</span>
                <textarea
                  value={form.aciklama}
                  onChange={event => onChange({ aciklama: event.target.value })}
                  placeholder="İsteğe bağlı kısa not"
                  disabled={!canWrite || busy}
                />
              </label>

              <label className={s.publishRow}>
                <span className={s.publishMeta}>
                  <strong>Anasayfada yayınla</strong>
                  <small>
                    {form.aktif
                      ? 'Yayında — kurumsal anasayfa takviminde görünür.'
                      : 'Taslak — yalnızca yönetim panelinde görünür.'}
                  </small>
                </span>
                <input
                  type="checkbox"
                  className={s.toggleInput}
                  checked={form.aktif}
                  disabled={!canWrite || busy}
                  onChange={event => onChange({ aktif: event.target.checked })}
                />
              </label>

              <div className={s.gunHead}>
                <strong>Uygulama günleri</strong>
                {canWrite && (
                  <button type="button" className={s.linkish} onClick={onAddGun} disabled={busy}>
                    <Plus size={14} /> Gün ekle
                  </button>
                )}
              </div>

              {form.gunler.map((gun, index) => (
                <div key={gun.key} className={s.gunRow}>
                  <div className={s.field}>
                    <span>Gün {index + 1}</span>
                    <AppDatePicker
                      value={gun.tarih}
                      onChange={(iso: string) => onUpdateGun(gun.key, { tarih: iso })}
                      placeholder="GG.AA.YYYY"
                      disabled={!canWrite || busy}
                      allowClear={false}
                    />
                  </div>
                  <label className={s.field}>
                    <span>Başlangıç</span>
                    <input
                      type="time"
                      value={clock(gun.saat)}
                      onChange={event => onUpdateGun(gun.key, { saat: event.target.value })}
                      disabled={!canWrite || busy}
                    />
                  </label>
                  <label className={s.field}>
                    <span>Bitiş</span>
                    <input
                      type="time"
                      value={clock(gun.saat_bitis)}
                      onChange={event => onUpdateGun(gun.key, { saat_bitis: event.target.value })}
                      disabled={!canWrite || busy}
                    />
                  </label>
                  {canWrite && form.gunler.length > 1 ? (
                    <button
                      type="button"
                      className={s.iconBtn}
                      onClick={() => onRemoveGun(gun.key)}
                      aria-label={`Gün ${index + 1} kaldır`}
                      disabled={busy}
                    >
                      <Trash2 size={15} />
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              ))}
              <p className={s.hint}>
                Eklenen her gün anasayfa takviminde ayrı görünür. Bir günü kaldırmak diğerlerini silmez.
              </p>

              {canWrite && editId > 0 && showCopyBox && (
                <div className={s.copyBox}>
                  <span className={s.copyTitle}>Başka güne kopyala</span>
                  <div className={s.copyRow}>
                    <AppDatePicker
                      value={copyDate}
                      onChange={(iso: string) => setCopyDate(iso)}
                      placeholder="Yeni tarih seçin"
                      disabled={busy}
                    />
                    <button
                      type="button"
                      className={s.primary}
                      disabled={!copyDate || busy}
                      onClick={() => {
                        if (copyDate) onCopyToDate(copyDate);
                      }}
                    >
                      {copying ? 'Kopyalanıyor…' : 'Kopyala'}
                    </button>
                    <button
                      type="button"
                      className={s.ghost}
                      onClick={() => setShowCopyBox(false)}
                      disabled={busy}
                    >
                      Kapat
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className={s.stack}>
              <button
                type="button"
                className={s.poster}
                onClick={onOpenPicker}
                disabled={!canWrite || busy}
                aria-label="Görsel seç"
              >
                {displayImage ? (
                  <img src={displayImage} alt={form.baslik || 'Sınav afişi'} />
                ) : (
                  <span>{canWrite ? 'Görsel seç' : 'Görsel yok'}</span>
                )}
              </button>
              <p className={s.hint}>
                Arşivden seçin. Yeni logo önce arşive, isim ve etiketle eklenir. {g.size}. En fazla {g.maxMb} MB.
              </p>
              <div className={s.actions} style={{ marginTop: 0, flexWrap: 'wrap' }}>
                {displayImage && (
                  <button type="button" className={s.ghost} onClick={onOpenPreview}>
                    <Eye size={14} /> Önizleme
                  </button>
                )}
                {canWrite && hasDraftImage && (
                  <button type="button" className={s.linkish} onClick={onClearDraftImage}>
                    Seçimi kaldır
                  </button>
                )}
                {canWrite && hasSavedImage && (
                  <button
                    type="button"
                    className={s.quietDanger}
                    onClick={onRequestRemoveSavedImage}
                    disabled={busy}
                  >
                    {removingImage ? 'Siliniyor…' : 'Görseli sil'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className={s.dialogFoot}>
          <div className={s.footLeft}>
            {canWrite && editId > 0 && (
              <>
                <button type="button" className={s.danger} onClick={onRequestDeleteExam} disabled={busy}>
                  <Trash2 size={14} /> Sınavı sil
                </button>
                <button
                  type="button"
                  className={s.ghost}
                  onClick={() => setShowCopyBox(v => !v)}
                  disabled={busy}
                >
                  <Copy size={14} /> Kopyala
                </button>
              </>
            )}
          </div>
          <div className={s.footRight}>
            <button type="button" className={s.ghost} onClick={onRequestClose} disabled={busy}>
              {canWrite ? 'İptal' : 'Kapat'}
            </button>
            {canWrite && (
              <button type="button" className={s.primary} onClick={onSave} disabled={busy}>
                {saving ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
