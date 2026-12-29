'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { AlertTriangle, Download, Info, Loader2, Printer, X } from 'lucide-react';
import { daireSablonApi } from '../daire-dizisi/api';
import { useModalScrollLock } from '@/hooks/useModalScrollLock';
import { useOlcmePath } from '../useOlcmePath';
import type { DaireSablonOzet } from '../daire-dizisi/types';
import { WsSegmented, WsSelect } from '../workspace/controls/WsControls';
import s from './optikYazdir.module.css';

interface Props {
  examId: number;
  participantIds: number[];
  selectionLabel: string;
  onClose: () => void;
}

type BookletMode = 'none' | 'fixed' | 'alternating_ab';
type BookletLetter = 'A' | 'B' | 'C' | 'D';

const BOOKLET_MODE_OPTIONS: readonly { value: BookletMode; label: string }[] = [
  { value: 'none', label: 'Kitapçık kodlaması yok' },
  { value: 'fixed', label: 'Tüm öğrencilere aynı kitapçık' },
  { value: 'alternating_ab', label: 'A-B dönüşümlü' },
];

const BOOKLET_LETTERS: readonly { value: BookletLetter; label: string }[] = [
  { value: 'A', label: 'A' },
  { value: 'B', label: 'B' },
  { value: 'C', label: 'C' },
  { value: 'D', label: 'D' },
];

export default function OptikYazdirModal({ examId, participantIds, selectionLabel, onClose }: Props) {
  const { isCoach, href } = useOlcmePath();
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [daireForms, setDaireForms] = useState<DaireSablonOzet[]>([]);
  const [daireId, setDaireId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [bookletMode, setBookletMode] = useState<BookletMode>('none');
  const [booklet, setBooklet] = useState<BookletLetter>('A');

  useEffect(() => { setRoot(document.body); }, []);
  useModalScrollLock(Boolean(root));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    daireSablonApi.list()
      .then(rows => {
        const active = rows.filter(row => row.aktif);
        setDaireForms(active);
        if (active[0]) setDaireId(String(active[0].id));
      })
      .catch(err => setError(err instanceof Error ? err.message : 'Şablonlar yüklenemedi.'))
      .finally(() => setLoading(false));
  }, []);

  const templateOptions = useMemo(
    () => daireForms.map(form => ({ value: String(form.id), label: form.ad })),
    [daireForms],
  );

  const print = async () => {
    if (!daireId) {
      setError('Optik form şablonu seçin.');
      return;
    }
    if (participantIds.length === 0) {
      setError('Basılacak öğrenci yok.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const notes = await daireSablonApi.yazdir(examId, Number(daireId), participantIds, bookletMode, booklet);
      if (notes.length) {
        setError(`PDF indirildi. Kontrol edin: ${notes.join(' ')}`);
        return;
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Optik form basılamadı.');
    } finally {
      setBusy(false);
    }
  };

  if (!root) return null;

  return createPortal(
    <div className={s.backdrop} onClick={onClose} role="presentation">
      <div
        className={s.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="optik-yazdir-title"
        onClick={e => e.stopPropagation()}
      >
        <div className={s.head}>
          <div className={s.headLeft}>
            <span className={s.iconTile} aria-hidden>
              <Printer size={18} />
            </span>
            <div className={s.titleBlock}>
              <h2 id="optik-yazdir-title" className={s.title}>Optik Form Yazdır</h2>
              <span className={s.scopePill}>{selectionLabel}</span>
            </div>
          </div>
          <button type="button" className={s.closeBtn} onClick={onClose} aria-label="Kapat">
            <X size={16} />
          </button>
        </div>

        <div className={s.body}>
          <div className={s.tipCard}>
            <Info size={15} className={s.tipIcon} />
            <div>
              Hazır optik formları yazıcıya yerleştirin. PDF yalnız{' '}
              <span className={s.tipStrong}>ad, T.C., numara, sınıf/şube ve salon-sıra</span> bilgisini basar.
              <div className={s.tipTags}>
                <span className={s.tipTag}>Kâğıt: A4</span>
                <span className={s.tipTag}>Ölçek: %100</span>
                <span className={s.tipTag}>Sığdırma: Kapalı</span>
              </div>
            </div>
          </div>

          {loading ? (
            <div className={s.loadingBox}>
              <Loader2 size={15} className="animate-spin" style={{ color: 'var(--ws-primary)' }} />
              <span>Optik şablonlar yükleniyor…</span>
            </div>
          ) : daireForms.length === 0 ? (
            <div className={s.emptyBox}>
              Kayıtlı optik form şablonu bulunamadı.
              {!isCoach && (
                <>
                  {' '}
                  <Link className={s.emptyLink} href={href('daire-dizisi')}>
                    Optik Form Editörü&apos;nde oluşturun
                  </Link>
                </>
              )}
            </div>
          ) : (
            <>
              <div className={s.field}>
                <label className={s.label}>Optik Form Şablonu</label>
                <WsSelect
                  ariaLabel="Optik Form Şablonu"
                  value={daireId}
                  options={templateOptions}
                  onChange={setDaireId}
                />
              </div>

              <div className={s.field}>
                <label className={s.label}>Kitapçık Dağıtımı</label>
                <WsSelect
                  ariaLabel="Kitapçık Dağıtımı"
                  value={bookletMode}
                  options={BOOKLET_MODE_OPTIONS}
                  onChange={val => setBookletMode(val as BookletMode)}
                />
              </div>

              {bookletMode === 'fixed' && (
                <div className={s.field}>
                  <label className={s.label}>Kitapçık Türü</label>
                  <WsSegmented
                    ariaLabel="Kitapçık Türü"
                    value={booklet}
                    options={BOOKLET_LETTERS}
                    onChange={setBooklet}
                  />
                </div>
              )}
            </>
          )}

          {error && (
            <div className={s.errorBox} role="alert">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className={s.foot}>
          <button type="button" className={s.btnGhost} onClick={onClose}>
            Vazgeç
          </button>
          <button
            type="button"
            className={s.btnPrimary}
            onClick={print}
            disabled={busy || loading || daireForms.length === 0}
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            {busy ? 'Hazırlanıyor…' : 'PDF İndir'}
          </button>
        </div>
      </div>
    </div>,
    root,
  );
}
