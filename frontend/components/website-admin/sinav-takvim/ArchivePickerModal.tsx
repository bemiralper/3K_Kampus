'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Edit2, Plus, Search, Trash2, X } from 'lucide-react';
import type { SinavGorselArsiv } from '@/lib/website-api';
import { resolveMediaUrl } from '@/lib/website-api';
import s from '@/components/olcme/deneme/denemeTakvim.module.css';

type ArchivePickerModalProps = {
  open: boolean;
  archive: SinavGorselArsiv[];
  visibleArchive: SinavGorselArsiv[];
  selectedArsivId: number | null;
  archiveQuery: string;
  onQueryChange: (val: string) => void;
  showArchiveForm: boolean;
  editingArsivId: number | null;
  archiveAd: string;
  archiveEtiket: string;
  archiveSaving: boolean;
  removingLibraryId: number | null;
  fileRef: React.RefObject<HTMLInputElement>;
  onAdChange: (val: string) => void;
  onEtiketChange: (val: string) => void;
  onFileChange: (file: File | null) => void;
  onOpenForm: (item?: SinavGorselArsiv) => void;
  onResetForm: () => void;
  onSaveItem: () => void;
  onSelect: (id: number) => void;
  onRemoveItem: (item: SinavGorselArsiv) => void;
  onClose: () => void;
};

export default function ArchivePickerModal({
  open,
  archive,
  visibleArchive,
  selectedArsivId,
  archiveQuery,
  onQueryChange,
  showArchiveForm,
  editingArsivId,
  archiveAd,
  archiveEtiket,
  archiveSaving,
  removingLibraryId,
  fileRef,
  onAdChange,
  onEtiketChange,
  onFileChange,
  onOpenForm,
  onResetForm,
  onSaveItem,
  onSelect,
  onRemoveItem,
  onClose,
}: ArchivePickerModalProps) {
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const prevFocus = document.activeElement as HTMLElement | null;
    searchRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !archiveSaving && removingLibraryId === null) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prevFocus?.focus();
    };
  }, [open, archiveSaving, removingLibraryId, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.backdrop}
      style={{ zIndex: 1180 }}
      onClick={() => {
        if (!archiveSaving && removingLibraryId === null) onClose();
      }}
    >
      <div
        className={s.picker}
        role="dialog"
        aria-modal="true"
        aria-labelledby="gorsel-sec-title"
        onClick={event => event.stopPropagation()}
      >
        <div className={s.dialogHead}>
          <div>
            <h3 id="gorsel-sec-title">Görsel arşivi</h3>
            <p>Arşivden seçin. Yeni görsel bir kez eklenir; sonraki sınavlar aynı kaydı kullanır.</p>
          </div>
          <button
            type="button"
            className={s.iconBtn}
            onClick={onClose}
            aria-label="Görsel arşivini kapat"
          >
            <X size={16} />
          </button>
        </div>

        <div className={s.pickerBody}>
          <div className={s.archiveTools}>
            <div className={s.searchWrap}>
              <Search size={14} className={s.searchIcon} aria-hidden="true" />
              <input
                ref={searchRef}
                className={s.archiveSearch}
                value={archiveQuery}
                onChange={event => onQueryChange(event.target.value)}
                placeholder="Ad veya etiket ara…"
                aria-label="Arşivde ara"
              />
            </div>
            <button
              type="button"
              className={s.ghost}
              onClick={() => (showArchiveForm && !editingArsivId ? onResetForm() : onOpenForm())}
            >
              <Plus size={14} /> Arşive ekle
            </button>
          </div>

          {showArchiveForm && (
            <div className={s.archiveForm}>
              <label className={s.field}>
                <span>Ad</span>
                <input
                  value={archiveAd}
                  onChange={event => onAdChange(event.target.value)}
                  placeholder="ÜçDörtBeş"
                />
              </label>
              <label className={s.field}>
                <span>Etiketler</span>
                <input
                  value={archiveEtiket}
                  onChange={event => onEtiketChange(event.target.value)}
                  placeholder="TYT, AYT, deneme"
                />
              </label>
              {!editingArsivId && (
                <label className={s.field}>
                  <span>Dosya</span>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={event => onFileChange(event.target.files?.[0] ?? null)}
                  />
                </label>
              )}
              <div className={s.actions} style={{ marginTop: 0 }}>
                <button type="button" className={s.primary} onClick={onSaveItem} disabled={archiveSaving}>
                  {archiveSaving ? 'Kaydediliyor…' : editingArsivId ? 'Adı güncelle' : 'Arşive kaydet'}
                </button>
                <button type="button" className={s.ghost} onClick={onResetForm}>
                  Vazgeç
                </button>
              </div>
            </div>
          )}

          {visibleArchive.length > 0 ? (
            <div className={s.library}>
              {visibleArchive.map(item => (
                <div
                  key={item.id}
                  className={selectedArsivId === item.id ? `${s.libItem} ${s.libOn}` : s.libItem}
                >
                  <button
                    type="button"
                    className={s.libPick}
                    onClick={() => onSelect(item.id)}
                  >
                    <img src={resolveMediaUrl(item.gorsel_url) || ''} alt={item.ad} loading="lazy" />
                    <span className={s.libName}>{item.ad}</span>
                    {item.etiketler && <small className={s.libTags}>{item.etiketler}</small>}
                  </button>
                  <div className={s.libActions}>
                    <button
                      type="button"
                      className={s.libActionBtn}
                      aria-label={`${item.ad} adını düzenle`}
                      title="Düzenle"
                      onClick={() => onOpenForm(item)}
                    >
                      <Edit2 size={11} />
                    </button>
                    <span className={s.libUsage} title={`${item.kullanim} sınavda kullanılıyor`}>
                      {item.kullanim}
                    </span>
                    <button
                      type="button"
                      className={`${s.libActionBtn} ${s.libActionDanger}`}
                      aria-label={`${item.ad} görselini arşivden sil`}
                      title="Arşivden sil"
                      disabled={removingLibraryId === item.id}
                      onClick={() => onRemoveItem(item)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className={s.hint}>
              {archive.length ? 'Bu aramaya uygun görsel yok.' : 'Arşiv boş. Önce bir görsel ekleyin.'}
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
